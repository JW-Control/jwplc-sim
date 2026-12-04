// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Robot KUKA KR 60-3 con KR C4: cinemática, KUKAVARPROXY por la red de la
// escena, programas de JW_CELDA y Automático externo por E/S.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HOME, forward, inverse, kvpAnswer, parseZonas, toolBoxes } from "../devices/robot.mjs";
import { VirtualNet } from "../network.mjs";
import { ms, scene } from "./helpers.mjs";

const close = (a, b, tol = 0.5) => Math.abs(a - b) <= tol;

test("KR 60-3: HOME deja la brida a 1,37 m adelante y 1,8 m de alto (cotas de la ficha)", () => {
  const p = forward(HOME);
  // 350 + 820 + 170 + pinza adelante; 815 + 850 + 145 de alto.
  assert.ok(close(p.x, 350 + 820 + 170 + 230), `x ${p.x}`);
  assert.ok(close(p.y, 0), `y ${p.y}`);
  assert.ok(close(p.z, 815 + 850 + 145), `z ${p.z}`);
});

test("KR 60-3: la inversa con la pinza vertical vuelve al mismo punto", () => {
  for (const q of [
    { x: 1200, y: 0, z: 400, a: 0 },
    { x: 0, y: -1500, z: 480, a: 0 },
    { x: 0, y: 1500, z: -110, a: 30 },
    { x: 900, y: 900, z: 1000, a: -45 },
  ]) {
    const j = inverse(q);
    assert.ok(j, `alcanza ${JSON.stringify(q)}`);
    const p = forward(/** @type {number[]} */ (j));
    assert.ok(close(p.x, q.x) && close(p.y, q.y) && close(p.z, q.z), `${JSON.stringify(q)} → ${JSON.stringify(p)}`);
    assert.ok(close(p.b, 90), `pinza vertical (B ${p.b})`);
    assert.ok(close(p.a, q.a), `giro A ${p.a} ≠ ${q.a}`);
  }
  assert.equal(inverse({ x: 3000, y: 0, z: 500 }), null, "fuera del alcance de 2033 mm");
});

// ----------------------------------------------------------- KUKAVARPROXY
const enc = (id, name, value) => {
  const n = Buffer.from(name, "latin1");
  const body = value === undefined ? [0, n.length >> 8, n.length & 255, ...n] : [1, n.length >> 8, n.length & 255, ...n, Buffer.byteLength(value) >> 8, Buffer.byteLength(value) & 255, ...Buffer.from(value, "latin1")];
  return [id >> 8, id & 255, body.length >> 8, body.length & 255, ...body];
};
const dec = (bytes) => {
  const vl = (bytes[5] << 8) | bytes[6];
  return { id: (bytes[0] << 8) | bytes[1], value: Buffer.from(bytes.slice(7, 7 + vl)).toString("latin1"), ok: bytes.at(-1) === 1 };
};

test("KUKAVARPROXY: formato de la trama (como py_openshowvar)", () => {
  const rep = kvpAnswer(enc(7, "$OV_PRO"), () => "30");
  assert.deepEqual(rep, [0, 7, 0, 8, 0, 0, 2, 0x33, 0x30, 0, 1, 1]);
  assert.equal(dec(kvpAnswer(enc(8, "NO_EXISTE"), () => null)).ok, false);
});

/** Celda: alimentador → cinta → robot, y la red de la escena con el PLC como cliente. */
function cell(params = {}) {
  const s = scene(
    [
      { id: "F1", type: "jwsim/feeder", params: { periodo: 0 } },
      { id: "C1", type: "jwsim/conveyor", params: { motor: "", desde: "F1" } },
      { id: "R1", type: "jwsim/kuka-kr60", params: { ov: 100, ...params } },
    ],
    [],
  );
  /** @type {any[]} */
  const rx = [];
  const net = new VirtualNet(s, { send: (m) => rx.push(m) });
  let id = 0;
  const S = 3;
  const io = (name, value, t) => {
    net.onNet({ type: "net", op: "send", s: S, hex: Buffer.from(enc(++id, name, value)).toString("hex") }, t);
    const m = rx.filter((x) => x.op === "data").at(-1);
    return dec([...Buffer.from(m.hex, "hex")]);
  };
  const connect = (t = 0n) => {
    const m = { type: "net", op: "connect", s: S, ip: "192.168.250.30", port: 7000 };
    assert.ok(net.claims(m), "la red reclama la IP del KR C4");
    net.onNet(m, t);
    return rx.at(-1);
  };
  return { s, net, io, connect, rx };
}

test("KUKAVARPROXY: el JWPLC se conecta al puerto 7000, lee $AXIS_ACT y escribe $OV_PRO", () => {
  const c = cell();
  c.s.advanceTo(ms(10));
  assert.equal(c.connect(ms(10)).op, "connected");
  const ax = c.io("$AXIS_ACT", undefined, ms(11));
  assert.ok(ax.ok);
  assert.match(ax.value, /^\{E6AXIS: A1 0\.0, A2 -90\.0, A3 90\.0, A4 0\.0, A5 0\.0, A6 0\.0/);
  assert.equal(c.io("$IN_HOME", undefined, ms(12)).value, "TRUE");
  assert.equal(c.io("$OV_PRO", "50", ms(13)).value, "50");
  assert.equal(c.io("$OV_PRO", undefined, ms(14)).value, "50");
  assert.equal(c.io("$MODE_OP", undefined, ms(15)).value, "#AUT");
  assert.equal(c.io("NADA", undefined, ms(16)).ok, false, "variable inexistente: estado de error");
});

test("JW_CELDA: programa 1 toma la caja de la cinta y la deja en el pallet; JW_FIN al terminar", () => {
  const c = cell();
  c.s.advanceTo(ms(10));
  c.connect(ms(10));
  c.s.act("R1", "pieza", true, ms(20));
  c.s.act("R1", "pieza", false, ms(30));
  c.s.advanceTo(ms(40));
  assert.equal(c.io("JW_TOMA", undefined, ms(40)).value, "TRUE", "hay caja en la toma");
  c.io("JW_PROG", "1", ms(41));
  c.io("JW_START", "TRUE", ms(42));
  c.s.advanceTo(ms(60));
  assert.equal(c.io("JW_OCUPADO", undefined, ms(60)).value, "TRUE");
  assert.equal(c.io("JW_START", undefined, ms(61)).value, "FALSE", "JW_CELDA consume el arranque");
  c.s.advanceTo(ms(20000));
  assert.equal(c.s.output("R1", "enPallet"), 1, "una caja en el pallet");
  assert.equal(c.s.output("R1", "enToma"), 0);
  assert.equal(c.io("JW_FIN", undefined, ms(20000)).value, "TRUE");
  assert.equal(c.io("JW_OCUPADO", undefined, ms(20001)).value, "FALSE");
  assert.equal(c.io("$IN_HOME", undefined, ms(20002)).value, "TRUE", "vuelve a reposo");
  assert.equal(c.io("JW_FALLA", undefined, ms(20003)).value, "0");
});

test("JW_CELDA: sin caja el robot espera sobre la toma; la caja de la cinta la recibe", () => {
  const c = cell();
  c.s.advanceTo(ms(10));
  c.connect(ms(10));
  c.io("JW_PROG", "2", ms(11));
  c.io("JW_START", "TRUE", ms(12));
  c.s.advanceTo(ms(8000));
  assert.equal(c.s.output("R1", "ocupado"), true, "espera la caja");
  // Toma a 480 mm y caja de 240 mm: se acerca a max(500, 240 + 300) = 540 mm sobre la toma.
  assert.ok(Math.abs(c.s.output("R1", "z") - (480 + 540)) < 2, "sobre la toma, más alto que la fila de cajas");
  c.s.act("R1", "pieza", true, ms(8000));
  c.s.act("R1", "pieza", false, ms(8010));
  c.s.advanceTo(ms(30000));
  assert.equal(c.s.output("R1", "salidas"), 1, "dejada en la salida");
  assert.equal(c.s.output("R1", "fin"), true);
});

test("JW_CELDA: programa inexistente y pallet lleno dan JW_FALLA; JW_ACUSAR la borra", () => {
  const c = cell({ filas: 1, columnas: 1, capas: 1 });
  c.s.advanceTo(ms(10));
  c.connect(ms(10));
  c.io("JW_PROG", "7", ms(11));
  c.io("JW_START", "TRUE", ms(12));
  c.s.advanceTo(ms(20));
  assert.equal(c.io("JW_FALLA", undefined, ms(20)).value, "1");
  c.io("JW_ACUSAR", "TRUE", ms(21));
  c.s.advanceTo(ms(30));
  assert.equal(c.io("JW_FALLA", undefined, ms(30)).value, "0");
  c.io("JW_PALLET", "1", ms(31));
  c.io("JW_PROG", "1", ms(32));
  c.io("JW_START", "TRUE", ms(33));
  c.s.advanceTo(ms(40));
  assert.equal(c.io("JW_FALLA", undefined, ms(40)).value, "2", "pallet lleno");
});

test("Punto a punto: JW_DESTINO + JW_MOVER lleva el TCP al punto y responde JW_EN_POS", () => {
  const c = cell();
  c.s.advanceTo(ms(10));
  c.connect(ms(10));
  const d = c.io("JW_DESTINO", "{X 1200, Y 300, Z 600, A 0}", ms(11));
  assert.match(d.value, /^\{E6POS: X 1200\.0, Y 300\.0, Z 600\.0/);
  c.io("JW_MOVER", "TRUE", ms(12));
  c.s.advanceTo(ms(20));
  assert.equal(c.io("JW_EN_POS", undefined, ms(20)).value, "FALSE", "en camino");
  c.s.advanceTo(ms(5000));
  assert.equal(c.io("JW_EN_POS", undefined, ms(5000)).value, "TRUE");
  const p = c.io("$POS_ACT", undefined, ms(5001)).value;
  assert.match(p, /X 1200\.0, Y 300\.0, Z 600\.0/);
  c.io("JW_DESTINO", "{X 5000, Y 0, Z 0}", ms(5002));
  c.io("JW_MOVER", "TRUE", ms(5003));
  c.s.advanceTo(ms(5010));
  assert.equal(c.io("JW_FALLA", undefined, ms(5010)).value, "3", "fuera de alcance");
});

test("Paro de emergencia del smartPAD: se detiene en seco, falla 4, y vuelve con acusar", () => {
  const c = cell();
  c.s.advanceTo(ms(10));
  c.connect(ms(10));
  c.io("JW_PROG", "2", ms(11));
  c.io("JW_START", "TRUE", ms(12));
  c.s.advanceTo(ms(600));
  c.s.act("R1", "emergencia", true, ms(600));
  c.s.advanceTo(ms(610));
  const a1 = c.s.output("R1", "a1").value;
  c.s.advanceTo(ms(3000));
  assert.equal(c.s.output("R1", "a1").value, a1, "quieto");
  assert.equal(c.s.output("R1", "falla"), 4);
  assert.equal(c.s.output("R1", "q_ALARM_STOP"), false);
  c.s.act("R1", "emergencia", false, ms(3100));
  c.s.act("R1", "acusar", true, ms(3200));
  c.s.act("R1", "acusar", false, ms(3300));
  c.s.advanceTo(ms(3400));
  assert.equal(c.s.output("R1", "falla"), 0);
  assert.equal(c.s.output("R1", "accionamientos"), true);
});

test("Colisión: la pinza que entra en un obstáculo frena el robot en seco con falla 7 hasta acusar", () => {
  // Una caja de 200 mm justo bajo el destino: las mordazas (160 mm bajo el TCP) la tocan al llegar.
  // La primera zona queda lejos: la vista 3D debe marcar solo la segunda (zonaChoque 1).
  const c = cell({ obstaculos: "3000 3100 3000 3100 0 100; 1100 1300 200 400 300 520" });
  c.s.advanceTo(ms(10));
  c.connect(ms(10));
  c.io("JW_DESTINO", "{X 1200, Y 300, Z 600, A 0}", ms(11));
  c.io("JW_MOVER", "TRUE", ms(12));
  c.s.advanceTo(ms(6000));
  assert.equal(c.s.output("R1", "falla"), 7);
  assert.equal(c.s.output("R1", "fallaTxt"), "colisión");
  assert.equal(c.s.output("R1", "zonaChoque"), 1, "informa qué zona tocó");
  assert.equal(c.io("JW_FALLA", undefined, ms(6000)).value, "7");
  assert.equal(c.io("JW_EN_POS", undefined, ms(6001)).value, "FALSE", "no llegó: frenó al tocar");
  const z = Number(c.s.output("R1", "z")?.value ?? c.s.output("R1", "z"));
  assert.ok(z > 600 + 1, `quedó encima del destino (z ${z})`);
  const a1 = c.s.output("R1", "a1").value;
  c.s.advanceTo(ms(8000));
  assert.equal(c.s.output("R1", "a1").value, a1, "quieto en falla");
  assert.equal(c.io("$STOPMESS", undefined, ms(8000)).value, "TRUE");
  c.s.act("R1", "acusar", true, ms(8100));
  c.s.act("R1", "acusar", false, ms(8200));
  c.s.advanceTo(ms(8300));
  assert.equal(c.s.output("R1", "falla"), 0, "Acusar la borra");
  assert.equal(c.s.output("R1", "zonaChoque"), -1, "sin falla no marca zona");
  // Sin obstáculos, el mismo movimiento llega.
  const libre = cell();
  libre.s.advanceTo(ms(10));
  libre.connect(ms(10));
  libre.io("JW_DESTINO", "{X 1200, Y 300, Z 600, A 0}", ms(11));
  libre.io("JW_MOVER", "TRUE", ms(12));
  libre.s.advanceTo(ms(6000));
  assert.equal(libre.s.output("R1", "falla"), 0);
});

test("Colisión: en la toma contra el tope, con giro 90 las mordazas no lo tocan y con giro 0 sí", () => {
  // Tope de la celda 05 (cinta de 0,6 m; 40 mm de espesor; de la banda a 140 mm sobre ella).
  const [tope] = parseZonas("-330 330 -1350 -1310 250 390");
  const hit = (a, pinza) => toolBoxes({ x: 0, y: -1500, z: 450, a }, { pinza, conCaja: false, caja: 200 }).some((b) => b.x0 < tope.x1 && tope.x0 < b.x1 && b.y0 < tope.y1 && tope.y0 < b.y1 && b.z0 < tope.z1 && tope.z0 < b.z1);
  assert.equal(hit(90, false), false, "giro 90, abierta: mordazas por los costados");
  assert.equal(hit(0, false), true, "giro 0, abierta: la mordaza delantera entra en el tope");
  assert.deepEqual(parseZonas("1 2 3; x"), [], "zonas mal escritas se ignoran");
});

test("Colisión: al acusar, el robot sube 300 mm, vuelve a HOME sin volver a chocar y da JW_FIN", () => {
  const c = cell({ obstaculos: "1100 1300 200 400 300 520" });
  c.s.advanceTo(ms(10));
  c.connect(ms(10));
  c.io("JW_DESTINO", "{X 1200, Y 300, Z 600, A 0}", ms(11));
  c.io("JW_MOVER", "TRUE", ms(12));
  c.s.advanceTo(ms(6000));
  assert.equal(c.s.output("R1", "falla"), 7);
  const z0 = Number(c.s.output("R1", "z"));
  c.s.act("R1", "acusar", true, ms(6100));
  c.s.act("R1", "acusar", false, ms(6200));
  c.s.advanceTo(ms(6300));
  assert.equal(c.s.output("R1", "falla"), 0, "Acusar la borra");
  assert.equal(c.io("JW_OCUPADO", undefined, ms(6300)).value, "TRUE", "se retira: ocupado");
  // Primero sube en vertical: pasa por encima del obstáculo sin tocarlo.
  let maxZ = z0;
  for (let t = 6400; t <= 20000; t += 100) {
    c.s.advanceTo(ms(t));
    maxZ = Math.max(maxZ, Number(c.s.output("R1", "z")));
    assert.equal(c.s.output("R1", "falla"), 0, `sin nueva colisión (t ${t} ms)`);
  }
  assert.ok(maxZ >= z0 + 299, `subió 300 mm (de ${z0} a ${maxZ})`);
  assert.equal(c.io("$IN_HOME", undefined, ms(20000)).value, "TRUE", "termina en HOME");
  assert.equal(c.io("JW_FIN", undefined, ms(20001)).value, "TRUE", "JW_FIN: el PLC puede seguir");
  assert.equal(c.io("JW_OCUPADO", undefined, ms(20002)).value, "FALSE");
});

test("Dos pallets: lleno el 1, sigue en el 2; con los dos llenos falla 2 y «Cambiar pallet» repone los llenos", () => {
  const c = cell({ filas: 1, columnas: 1, capas: 1, pallets: 2 });
  c.s.advanceTo(ms(10));
  c.connect(ms(10));
  let t = 20;
  const ciclo = () => {
    c.s.act("R1", "pieza", true, ms(t));
    c.s.act("R1", "pieza", false, ms(t + 10));
    c.s.advanceTo(ms(t + 20));
    c.io("JW_FIN", "FALSE", ms(t + 20));
    c.io("JW_PROG", "1", ms(t + 21));
    c.io("JW_START", "TRUE", ms(t + 22));
    t += 25000;
    c.s.advanceTo(ms(t));
  };
  const pals = c.s.output("R1", "pallets");
  assert.equal(pals.length, 2, "dos pallets");
  assert.deepEqual(pals[1].centro, [-1000, -1000, -350], "el 2 atrás, del lado de la toma");
  ciclo();
  assert.deepEqual(c.s.output("R1", "cargas"), [1, 0]);
  assert.equal(c.s.output("R1", "palletActual"), 2, "lleno el 1: pasa al 2");
  assert.equal(c.io("JW_N_PALLET", undefined, ms(t)).value, "2");
  assert.equal(c.s.output("R1", "falla"), 0);
  ciclo();
  assert.deepEqual(c.s.output("R1", "cargas"), [1, 1], "la segunda caja va al pallet 2");
  assert.equal(c.s.output("R1", "palletLleno"), true);
  ciclo();
  assert.equal(c.s.output("R1", "falla"), 2, "los dos llenos: Cambiar pallet");
  assert.equal(c.io("$IN_HOME", undefined, ms(t)).value, "TRUE", "espera en HOME");
  c.s.act("R1", "pallet", true, ms(t + 100));
  c.s.act("R1", "pallet", false, ms(t + 200));
  c.s.advanceTo(ms(t + 300));
  assert.deepEqual(c.s.output("R1", "cargas"), [0, 0], "repuestos los dos");
  // Con un solo pallet (por defecto) no cambia nada: un pallet y su lista de lugares.
  const uno = cell();
  uno.s.advanceTo(ms(10));
  assert.equal(uno.s.output("R1", "pallets").length, 1);
});

test("Sin colisión: el agarre va siempre a lo ancho; un «giro» 0 de escenas viejas se ignora y el tope no se toca", () => {
  // Celda 05: tope como zona de obstáculo, caja de 200 mm y toma a 450 mm.
  const c = cell({ giro: 0, pieza: 200, tomaZ: 450, obstaculos: "-330 330 -1350 -1310 250 390" });
  c.s.advanceTo(ms(10));
  c.connect(ms(10));
  c.s.act("R1", "pieza", true, ms(20));
  c.s.act("R1", "pieza", false, ms(30));
  c.s.advanceTo(ms(40));
  c.io("JW_PROG", "1", ms(41));
  c.io("JW_START", "TRUE", ms(42));
  c.s.advanceTo(ms(25000));
  assert.equal(c.s.output("R1", "falla"), 0, "sin colisión");
  assert.equal(c.s.output("R1", "enPallet"), 1, "la caja llegó al pallet");
});

test("Pallet lleno: tras la última caja el robot queda en HOME y el siguiente pedido da JW_FALLA 2 sin moverse", () => {
  const c = cell({ filas: 1, columnas: 1, capas: 1 });
  c.s.advanceTo(ms(10));
  c.connect(ms(10));
  c.s.act("R1", "pieza", true, ms(20));
  c.s.act("R1", "pieza", false, ms(30));
  c.s.advanceTo(ms(40));
  c.io("JW_PROG", "1", ms(41));
  c.io("JW_START", "TRUE", ms(42));
  c.s.advanceTo(ms(25000));
  assert.equal(c.s.output("R1", "enPallet"), 1);
  assert.equal(c.s.output("R1", "palletLleno"), true);
  assert.equal(c.io("$IN_HOME", undefined, ms(25000)).value, "TRUE", "lleno: vuelve a HOME");
  c.io("JW_FIN", "FALSE", ms(25001));
  c.io("JW_PROG", "1", ms(25002));
  c.io("JW_START", "TRUE", ms(25003));
  c.s.advanceTo(ms(26000));
  assert.equal(c.io("JW_FALLA", undefined, ms(26000)).value, "2", "Cambiar pallet");
  assert.equal(c.io("$IN_HOME", undefined, ms(26001)).value, "TRUE", "sigue en HOME");
  assert.equal(c.io("JW_OCUPADO", undefined, ms(26002)).value, "FALSE");
  // Cambiar pallet y acusar: vuelve a trabajar.
  c.s.act("R1", "pallet", true, ms(26100));
  c.s.act("R1", "pallet", false, ms(26200));
  c.io("JW_ACUSAR", "TRUE", ms(26300));
  c.s.advanceTo(ms(26400));
  assert.equal(c.s.output("R1", "enPallet"), 0);
  assert.equal(c.s.output("R1", "falla"), 0);
});

test("KRL del robot real: los puntos de JW_CELDA.dat son los de la celda 05 del Sim (agarre a lo ancho)", () => {
  const dat = readFileSync(join(import.meta.dirname, "..", "..", "docs", "robot", "KRL", "JW_CELDA.dat"), "utf8");
  const punto = (n) => {
    const m = dat.match(new RegExp(`DECL E6POS ${n}=\\{X ([-\\d.]+),Y ([-\\d.]+),Z ([-\\d.]+),A ([-\\d.]+),B ([-\\d.]+)`));
    assert.ok(m, `${n} en JW_CELDA.dat`);
    return m.slice(1).map(Number);
  };
  const real = (n) => Number(dat.match(new RegExp(`DECL REAL ${n}=([-\\d.]+)`))?.[1]);
  // Parámetros del R1 de la arquitectura 05.
  const c = cell({ pieza: 200, tomaZ: 450 });
  c.s.advanceTo(ms(10));
  const o = (k) => c.s.output("R1", k);
  const [tx, ty, tz, ta, tb] = punto("XP_TOMA");
  assert.deepEqual([tx, ty, tz], o("toma"), "XP_TOMA");
  assert.equal(ta, 90, "XP_TOMA a lo ancho (A 90)");
  assert.equal(tb, 90, "pinza vertical (B 90)");
  const slots = o("slots");
  const [px, py, pz, pa] = punto("XP_PALLET");
  assert.deepEqual([px, py, pz], slots[0], "XP_PALLET = primer lugar del pallet");
  assert.equal(pa, 90, "XP_PALLET a lo ancho");
  assert.equal(real("JW_PASO_COL"), slots[1][1] - slots[0][1], "JW_PASO_COL entre columnas (Y)");
  assert.equal(real("JW_PASO_FILA"), slots[3][0] - slots[0][0], "JW_PASO_FILA entre filas (X)");
  assert.equal(real("JW_ALTO"), o("caja"), "JW_ALTO = alto de la caja");
  assert.equal(real("JW_SUBIR_TOMA"), Math.max(500, o("caja") + 300), "JW_SUBIR_TOMA = subida en la toma del Sim");
  const [sx, sy, sz, sa] = punto("XP_SALIDA");
  assert.deepEqual([sx, sy, sz], o("salida"), "XP_SALIDA");
  assert.equal(sa, 90);
});

test("JW_TOMA_LIBRE: falso mientras la pinza está en la toma; verdadero cuando la caja ya subió 250 mm sobre las de la cinta", () => {
  const c = cell({ pieza: 200, tomaZ: 450 });
  c.s.advanceTo(ms(10));
  c.connect(ms(10));
  assert.equal(c.io("JW_TOMA_LIBRE", undefined, ms(10)).value, "TRUE", "en HOME la toma está libre");
  c.s.act("R1", "pieza", true, ms(20));
  c.s.act("R1", "pieza", false, ms(30));
  c.s.advanceTo(ms(40));
  c.io("JW_PROG", "1", ms(41));
  c.io("JW_START", "TRUE", ms(42));
  let tomada = null, libreOtraVez = null;
  for (let t = 50; t <= 20000; t += 10) {
    c.s.advanceTo(ms(t));
    const conCaja = c.s.output("R1", "conCaja"), libre = c.s.output("R1", "tomaLibre"), z = Number(c.s.output("R1", "z"));
    if (conCaja && tomada === null) {
      tomada = t;
      assert.equal(libre, false, "recién tomada: la caja sigue a la altura de la cinta");
    }
    if (tomada !== null && libre && libreOtraVez === null) {
      libreOtraVez = t;
      assert.ok(z - 200 >= 450 + 250, `libre recién con la caja 250 mm sobre las de la cinta (fondo ${z - 200})`);
    }
  }
  assert.ok(tomada !== null && libreOtraVez !== null && libreOtraVez > tomada + 300, `primero toma (${tomada} ms) y después libera la toma (${libreOtraVez} ms)`);
});

test("Cable de red suelto: el KR C4 no responde (timeout)", () => {
  const c = cell({ cable: false });
  c.s.advanceTo(ms(10));
  assert.equal(c.connect(ms(10)).op, "timeout");
});

test("Automático externo por E/S: DRIVES_ON, EXT_START, PGNO = 3 con PGNO_VALID → a reposo y FIN", () => {
  const s = scene(
    [
      { id: "R1", type: "jwsim/kuka-kr60", params: { interfaz: "E/S Automático externo", ov: 100 } },
      "S1:pushbutton-no", "S2:pushbutton-no", "S3:pushbutton-no", "S4:pushbutton-no", "S5:pushbutton-no",
    ],
    [
      // $MOVE_ENABLE y $DRIVES_OFF puenteados a +24 V; el resto por pulsadores.
      "R1.+24V - R1.MOVE_ENABLE", "R1.+24V - R1.DRIVES_OFF",
      "R1.+24V - S1.13", "S1.14 - R1.DRIVES_ON",
      "R1.+24V - S2.13", "S2.14 - R1.EXT_START",
      "R1.+24V - R1.PGNO1", "R1.+24V - R1.PGNO2",
      "R1.+24V - S3.13", "S3.14 - R1.PGNO_VALID",
    ],
  );
  const pulse = (id, t) => {
    s.act(id, "press", true, ms(t));
    s.advanceTo(ms(t + 30));
    s.act(id, "press", false, ms(t + 30));
    s.advanceTo(ms(t + 60));
  };
  s.advanceTo(ms(10));
  assert.equal(s.output("R1", "accionamientos"), false, "en EXT arranca con los accionamientos apagados");
  pulse("S1", 20);
  assert.equal(s.output("R1", "q_PERI_RDY"), true, "$PERI_RDY");
  pulse("S2", 100);
  assert.equal(s.output("R1", "q_PRO_ACT"), true, "$PRO_ACT: CELL en marcha");
  assert.equal(s.output("R1", "q_PGNO_REQ"), true, "pide número de programa");
  pulse("S3", 200);
  s.advanceTo(ms(3000));
  assert.equal(s.output("R1", "q_FIN"), true, "programa 3 (reposo) terminado");
  assert.equal(s.output("R1", "q_IN_HOME"), true);
});
