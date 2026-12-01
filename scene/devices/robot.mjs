// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// @ts-check
// Robot industrial KUKA KR 60-3 con su controlador KR C4 (alpha.20).
//
// Medidas, rangos y velocidades de los ejes según la ficha del fabricante
// (KR 60-3: carga 60 kg, alcance 2033 mm, A1 ±185°, A2 +35/-135°,
// A3 +158/-120°, A4 ±350°, A5 ±119°, A6 ±350°; 128, 102, 128, 260, 245 y
// 322 °/s; cotas 815, 350, 850, 145, 820 y 170 mm).
//
// Como en una celda real, las trayectorias las calcula el controlador del
// robot; el PLC elige qué hacer y cuándo. Dos maneras de mandarlo:
//
//  - Ethernet (KUKAVARPROXY, TCP 7000): el JWPLC lee y escribe variables
//    globales de KRL. El programa JW_CELDA del robot (docs/robot/KRL) espera
//    JW_START y corre JW_PROG (1 paletizar, 2 dejar en la salida, 3 reposo),
//    o mueve al punto JW_DESTINO con JW_MOVER (punto a punto).
//  - E/S de 24 V en Automático externo: $MOVE_ENABLE, $DRIVES_OFF,
//    $DRIVES_ON, $CONF_MESS, $EXT_START, PGNO_VALID y PGNO (3 bits) del PLC;
//    $RC_RDY1, $ALARM_STOP, $PERI_RDY, $STOPMESS, $PRO_ACT, $IN_HOME,
//    PGNO_REQ, APPL_RUN y FIN ($OUT[2]) hacia el PLC.
//
// Simplificaciones: los movimientos son PTP con velocidad constante por eje
// (sin rampas), la herramienta trabaja siempre vertical (pinza hacia abajo)
// y la acometida 3×400 VAC del KR C4 no se cablea.

import { earliest, ms } from "../device-kit.mjs";

/** Cotas del KR 60-3 (m). */
export const KR60 = { h: 0.815, a1: 0.35, a2: 0.85, a3: 0.145, d4: 0.82, d6: 0.17 };
/** Largo de la pinza desde la brida hasta el TCP (m). */
export const TOOL = 0.23;
/** Rangos de los ejes (°). */
export const LIMITS = [
  [-185, 185], [-135, 35], [-120, 158], [-350, 350], [-119, 119], [-350, 350],
];
/** Velocidades máximas de los ejes con carga nominal (°/s). */
export const VMAX = [128, 102, 128, 260, 245, 322];
/** Posición de reposo (HOME de KUKA). */
export const HOME = [0, -90, 90, 0, 0, 0];

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;
const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
const r1 = (v) => (Math.round(v * 10) / 10 || 0).toFixed(1);
const fromOut = (d) => (String(d).includes(".") ? String(d) : `${String(d)}.salidas`);

// ------------------------------------------------------------- cinemática
// Marco del robot como en KUKA: X adelante, Y a la izquierda, Z arriba (mm).
// A1 positivo gira en sentido horario visto desde arriba; A2 = -90 deja el
// brazo vertical; A3 = 90 deja el antebrazo horizontal; A5 = 90 apunta la
// brida hacia abajo con el antebrazo horizontal.

/** Matriz 4×4 en filas (16 números). */
const mul = (a, b) => {
  const r = new Array(16).fill(0);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) r[i * 4 + j] += a[i * 4 + k] * b[k * 4 + j];
  return r;
};
const tr = (x, y, z) => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z, 0, 0, 0, 1];
const rx = (d) => { const c = Math.cos(d * D2R), s = Math.sin(d * D2R); return [1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0, 0, 0, 0, 1]; };
const ry = (d) => { const c = Math.cos(d * D2R), s = Math.sin(d * D2R); return [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, 0, 0, 0, 1]; };
const rz = (d) => { const c = Math.cos(d * D2R), s = Math.sin(d * D2R); return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; };

/**
 * Cinemática directa: posición del TCP (mm) y orientación A, B, C (°, ZYX de KUKA).
 * @param {number[]} j ejes A1..A6 (°)
 */
export function forward(j) {
  const K = KR60;
  let T = rz(-j[0]);
  T = mul(T, tr(K.a1, 0, K.h));
  T = mul(T, ry(j[1]));
  T = mul(T, tr(K.a2, 0, 0));
  T = mul(T, ry(j[2]));
  T = mul(T, tr(K.d4, 0, K.a3));
  T = mul(T, rx(j[3]));
  T = mul(T, ry(j[4]));
  T = mul(T, tr(K.d6 + TOOL, 0, 0));
  T = mul(T, rx(j[5]));
  const B = Math.atan2(-T[8], Math.hypot(T[0], T[4]));
  let A, C;
  if (Math.abs(Math.cos(B)) < 1e-6) {
    // Herramienta vertical (B = ±90): A y C se confunden; KUKA informa C = 0.
    C = 0;
    A = Math.atan2(-T[1], T[5]);
  } else {
    A = Math.atan2(T[4], T[0]);
    C = Math.atan2(T[9], T[10]);
  }
  return { x: T[3] * 1000, y: T[7] * 1000, z: T[11] * 1000, a: A * R2D, b: B * R2D, c: C * R2D };
}

/**
 * Cinemática inversa con la herramienta vertical (B = 90) y giro A.
 * @param {{ x: number, y: number, z: number, a?: number }} p mm y °
 * @returns {number[] | null} ejes, o null si queda fuera de alcance o de los rangos
 */
export function inverse(p) {
  const K = KR60;
  const x = p.x / 1000, y = p.y / 1000, z = p.z / 1000;
  const A1 = -Math.atan2(y, x) * R2D;
  const r = Math.hypot(x, y);
  const wz = z + K.d6 + TOOL; // centro de la muñeca, sobre el TCP
  const dx = r - K.a1, dz = wz - K.h;
  const L2 = K.a2, L3 = Math.hypot(K.d4, K.a3), phi = Math.atan2(K.a3, K.d4);
  const D2 = dx * dx + dz * dz;
  const cq = (D2 - L2 * L2 - L3 * L3) / (2 * L2 * L3);
  if (cq < -1 || cq > 1) return null;
  const q = Math.acos(cq);
  const e2 = Math.atan2(dz, dx) + Math.atan2(L3 * Math.sin(q), L2 + L3 * Math.cos(q));
  const e3 = e2 - q - phi;
  const A2 = -e2 * R2D;
  const A3 = (e2 - e3) * R2D;
  const A5 = 90 + e3 * R2D;
  // Giro de la pinza: con B = 90, A = -A1 - A6 (ver forward()).
  const A6 = -num(p.a, 0) - A1;
  const j = [A1, A2, A3, 0, A5, A6];
  return j.every((v, i) => v >= LIMITS[i][0] - 1e-6 && v <= LIMITS[i][1] + 1e-6) ? j : null;
}

/** Fracción del PTP que se usa en acelerar (y la misma en frenar). */
export const RAMPA = 0.2;
/**
 * Perfil trapezoidal de velocidad, como el PTP sincronizado del KR C4: todos
 * los ejes arrancan, aceleran, frenan y llegan juntos. u = tiempo
 * normalizado (0 a 1); devuelve la fracción del recorrido (0 a 1).
 */
export function perfil(u) {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  const f = RAMPA, v = 1 / (1 - f);
  if (u < f) return (v * u * u) / (2 * f);
  if (u > 1 - f) return 1 - (v * (1 - u) * (1 - u)) / (2 * f);
  return v * (u - f / 2);
}

/** Duración de un PTP (s) con la velocidad de programa ov (0-1): el eje que guía llega a su velocidad máxima en el tramo constante. */
export function ptpTime(from, to, ov) {
  let t = 0;
  for (let i = 0; i < 6; i++) t = Math.max(t, Math.abs(to[i] - from[i]) / (VMAX[i] * Math.max(0.01, ov)));
  return Math.max(0.2, t / (1 - RAMPA));
}

// ------------------------------------------------------------ texto de KRL
/** Valor de KRL a texto, como lo devuelve KUKAVARPROXY. */
function krlText(v) {
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : v.toFixed(3);
  return String(v);
}
/** Texto de KRL a valor (BOOL, INT/REAL o agregado). */
function krlParse(s) {
  const t = String(s).trim();
  if (/^true$/i.test(t)) return true;
  if (/^false$/i.test(t)) return false;
  if (t.startsWith("{")) {
    /** @type {Record<string, number>} */
    const o = {};
    for (const m of t.replace(/^\{\s*\w+\s*:/, "{").matchAll(/([A-Za-z]\w*)\s+(-?[\d.]+(?:e-?\d+)?)/g)) o[m[1].toUpperCase()] = Number(m[2]);
    return o;
  }
  if (t.startsWith("#")) return t;
  const n = Number(t);
  return Number.isFinite(n) ? n : t;
}
const pos6 = (p) => `{E6POS: X ${r1(p.x)}, Y ${r1(p.y)}, Z ${r1(p.z)}, A ${r1(p.a)}, B ${r1(p.b)}, C ${r1(p.c)}, S 2, T 2, E1 0.0, E2 0.0, E3 0.0, E4 0.0, E5 0.0, E6 0.0}`;
const axis6 = (j) => `{E6AXIS: A1 ${r1(j[0])}, A2 ${r1(j[1])}, A3 ${r1(j[2])}, A4 ${r1(j[3])}, A5 ${r1(j[4])}, A6 ${r1(j[5])}, E1 0.0, E2 0.0, E3 0.0, E4 0.0, E5 0.0, E6 0.0}`;

/**
 * Respuesta de KUKAVARPROXY a una trama completa del cliente.
 * Pedido:   [id 2][largo 2][modo 1: 0 leer, 1 escribir][largo nombre 2][nombre][largo valor 2][valor] (escritura)
 * Respuesta: [id 2][largo 2][modo 1][largo valor 2][valor][estado 3: 00 01 01 = correcto]
 * @param {number[]} frame
 * @param {(name: string, value?: string) => string | null} access null = variable inexistente
 */
export function kvpAnswer(frame, access) {
  const id = [frame[0], frame[1]];
  const mode = frame[4];
  const nl = (frame[5] << 8) | frame[6];
  const name = Buffer.from(frame.slice(7, 7 + nl)).toString("latin1");
  let value;
  if (mode === 1) {
    const o = 7 + nl;
    const vl = (frame[o] << 8) | frame[o + 1];
    value = Buffer.from(frame.slice(o + 2, o + 2 + vl)).toString("latin1");
  }
  const res = access(name, value);
  const body = Buffer.from(res ?? "", "latin1");
  const ok = res !== null;
  const len = 1 + 2 + body.length + 3;
  return [...id, (len >> 8) & 255, len & 255, mode, (body.length >> 8) & 255, body.length & 255, ...body, 0, ok ? 1 : 0, ok ? 1 : 0];
}

/** Códigos de JW_FALLA. */
export const FALLAS = {
  0: "sin falla",
  1: "programa inexistente",
  2: "pallet lleno",
  3: "punto fuera de alcance",
  4: "paro de emergencia",
  5: "accionamientos apagados",
  6: "pieza soltada fuera de lugar",
  7: "colisión",
};

/**
 * Zonas de obstáculo: «x0 x1 y0 y1 z0 z1; …» en mm, en la base del robot.
 * @param {unknown} txt
 * @returns {{ x0: number, x1: number, y0: number, y1: number, z0: number, z1: number }[]}
 */
export function parseZonas(txt) {
  return String(txt ?? "")
    .split(";")
    .map((z) => z.trim().split(/[\s,]+/).map(Number))
    .filter((v) => v.length === 6 && v.every(Number.isFinite))
    .map(([a, b, c, d, e, f]) => ({ x0: Math.min(a, b), x1: Math.max(a, b), y0: Math.min(c, d), y1: Math.max(c, d), z0: Math.min(e, f), z1: Math.max(e, f) }));
}

/**
 * Volumen de la pinza (y de la caja que lleva) con el TCP en p: cajas alineadas a los ejes, en mm.
 * Mordazas de 200 mm (de 40 mm sobre el TCP a 160 mm bajo él) que cierran a lo
 * largo de (sen A, cos A); abiertas 160 mm por lado.
 */
export function toolBoxes(p, { pinza, conCaja, caja }) {
  const a = p.a * D2R;
  const s = Math.abs(Math.sin(a)), c = Math.abs(Math.cos(a));
  const half = (pinza ? (conCaja ? caja / 2 + 11 : 40) : 160) + 10;
  const w = 50;
  const out = [{ x0: p.x - (s * half + c * w), x1: p.x + (s * half + c * w), y0: p.y - (c * half + s * w), y1: p.y + (c * half + s * w), z0: p.z - 160, z1: p.z + 40 }];
  if (conCaja) {
    // La caja (300 mm de largo) cuelga con su cara superior en el TCP.
    const hb = caja / 2, L = 150;
    out.push({ x0: p.x - (s * hb + c * L), x1: p.x + (s * hb + c * L), y0: p.y - (c * hb + s * L), y1: p.y + (c * hb + s * L), z0: p.z - caja, z1: p.z });
  }
  return out;
}
const overlap = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1 && a.z0 < b.z1 && b.z0 < a.z1;

const IN_EXT = ["MOVE_ENABLE", "DRIVES_OFF", "DRIVES_ON", "CONF_MESS", "EXT_START", "PGNO_VALID", "PGNO1", "PGNO2", "PGNO3"];
const OUT_EXT = ["RC_RDY1", "ALARM_STOP", "PERI_RDY", "STOPMESS", "PRO_ACT", "IN_HOME", "PGNO_REQ", "APPL_RUN", "FIN"];
const ETH = "Ethernet (KUKAVARPROXY)";
const EXT = "E/S Automático externo";

/** @type {import("../../sdk/jwsim-device.js").DeviceDefinition} */
export const kukaKr60 = {
  type: "jwsim/kuka-kr60",
  version: "1.0.0",
  name: "Robot KUKA KR 60-3 con KR C4",
  category: "Robótica",
  description:
    "Robot industrial de 6 ejes KUKA KR 60-3 (60 kg, alcance 2033 mm, rangos y velocidades de la ficha) con su controlador KR C4 y pinza. Toma las cajas que caen al final de una cinta («Recibe de», p. ej. C1) y las paletiza o las deja en la salida (otra cinta recibe de R1). Se manda por Ethernet con KUKAVARPROXY (TCP 7000 en su IP): JW_PROG (1 paletizar, 2 dejar en la salida, 3 reposo) y JW_START; responde JW_OCUPADO, JW_FIN y JW_FALLA, y JW_TOMA_LIBRE (la pinza salió de la toma: la cinta ya puede traer la caja siguiente). Punto a punto: JW_DESTINO = {X, Y, Z, A} en mm y JW_MOVER; responde JW_EN_POS; JW_PINZA abre y cierra. Se leen también $AXIS_ACT, $POS_ACT, $IN_HOME, $PRO_ACT y se escribe $OV_PRO (velocidad %). O por E/S de 24 V en Automático externo ($MOVE_ENABLE, $DRIVES_OFF, $DRIVES_ON, $CONF_MESS, $EXT_START, PGNO_VALID, PGNO1-3; salidas $RC_RDY1 … APPL_RUN y FIN en DOC).",
  parameters: [
    { id: "interfaz", label: "Mando desde el PLC", type: "enum", options: [ETH, EXT], default: ETH },
    { id: "ip", label: "IP del KR C4", type: "string", default: "192.168.250.30", group: "Ethernet" },
    { id: "port", label: "Puerto KUKAVARPROXY", type: "number", default: 7000, group: "Ethernet" },
    { id: "cable", label: "Cable de red conectado", type: "boolean", default: true, group: "Ethernet" },
    { id: "arranque", label: "JW_CELDA en marcha al energizar", type: "boolean", default: true, group: "Ethernet", hint: "como si el operador ya dio Marcha en el smartPAD (modo AUT)" },
    { id: "ov", label: "Velocidad de programa ($OV_PRO)", type: "number", default: 30, unit: "%" },
    { id: "desde", label: "Recibe de", type: "string", default: "", hint: "cinta cuyo final cae en la toma (p. ej. C1)" },
    { id: "sensor", label: "Sensor de caja en la toma", type: "string", default: "", hint: "con la toma sobre la cinta (tope): fotocelda que ve la caja, p. ej. C1.sensorB; la cinta la retira con «Retira» = R1.tomadas" },
    { id: "pieza", label: "Alto de la caja", type: "number", default: 240, unit: "mm" },
    { id: "obstaculos", label: "Obstáculos (detección de colisión)", type: "string", default: "", hint: "cajas «x0 x1 y0 y1 z0 z1» en mm desde la base del robot, separadas por «;». Si la pinza o la caja entra en una, el robot frena en seco y queda en falla 7 (colisión) hasta Acusar, como la detección de colisión del KR C4" },
    { id: "tomaX", label: "Toma X", type: "number", default: 0, unit: "mm", group: "Puntos" },
    { id: "tomaY", label: "Toma Y", type: "number", default: -1500, unit: "mm", group: "Puntos" },
    { id: "tomaZ", label: "Toma Z (cara de la caja)", type: "number", default: 480, unit: "mm", group: "Puntos" },
    { id: "palletX", label: "Pallet X (centro)", type: "number", default: 0, unit: "mm", group: "Puntos" },
    { id: "palletY", label: "Pallet Y (centro)", type: "number", default: 1500, unit: "mm", group: "Puntos" },
    { id: "palletZ", label: "Pallet Z (superficie)", type: "number", default: -350, unit: "mm", group: "Puntos" },
    { id: "filas", label: "Pallet: filas", type: "number", default: 2, group: "Puntos" },
    { id: "columnas", label: "Pallet: columnas", type: "number", default: 3, group: "Puntos" },
    { id: "capas", label: "Pallet: capas", type: "number", default: 2, group: "Puntos" },
    { id: "pallets", label: "Número de pallets", type: "number", default: 1, group: "Puntos", hint: "1 o 2. Con 2, al llenarse uno el robot sigue en el otro sin parar; solo pide «Cambiar pallet» cuando los dos están llenos" },
    // Pallet 2 atrás, del lado de la toma: todos sus lugares quedan con A1 entre 120° y 155°,
    // sin cruzar el tope de A1 (±185°), así el robot no da la vuelta larga.
    { id: "pallet2X", label: "Pallet 2 X (centro)", type: "number", default: -1000, unit: "mm", group: "Puntos" },
    { id: "pallet2Y", label: "Pallet 2 Y (centro)", type: "number", default: -1000, unit: "mm", group: "Puntos" },
    { id: "salidaX", label: "Salida X", type: "number", default: 1500, unit: "mm", group: "Puntos" },
    { id: "salidaY", label: "Salida Y", type: "number", default: 0, unit: "mm", group: "Puntos" },
    { id: "salidaZ", label: "Salida Z", type: "number", default: 480, unit: "mm", group: "Puntos" },
  ],
  terminals: [
    { id: "+24V", label: "+24V (fuente interna de E/S)" },
    { id: "0V", label: "0V (común de entradas)" },
    ...IN_EXT.map((id) => ({ id, label: id.startsWith("PGNO") || id === "FIN" ? id : `$${id}` })),
    { id: "DOC", label: "DOC (común de salidas)" },
    ...OUT_EXT.map((id) => ({ id: `Q_${id}`, label: id === "FIN" ? "FIN ($OUT[2])" : id.startsWith("PGNO") || id === "APPL_RUN" ? id : `$${id}` })),
  ],
  actions: [
    { id: "emergencia", label: "Paro de emergencia (smartPAD)", kind: "toggle" },
    { id: "acusar", label: "Acusar mensajes", kind: "momentary" },
    { id: "marcha", label: "Marcha (smartPAD, modo AUT)", kind: "momentary" },
    { id: "pallet", label: "Cambiar pallet", kind: "momentary" },
    { id: "pieza", label: "Poner caja en la toma", kind: "momentary" },
  ],
  electrical: () => ({
    sources: [{ id: "dc", pos: "+24V", neg: "0V", kind: "DC", volts: 24, controlled: true }],
    loads: IN_EXT.map((id) => ({ id, a: id, b: "0V", rating: "24VDC", polar: true })),
    contacts: Object.fromEntries(OUT_EXT.map((id) => [id, ["DOC", `Q_${id}`]])),
  }),
  net: (p) => ({ role: "server", protocol: "kvp", ip: String(p.ip), port: Number(p.port) || 7000 }),
  reads: (p) => [
    ...(p.desde ? [{ id: "entrada", source: fromOut(p.desde) }] : []),
    ...(p.sensor ? [{ id: "sensor", source: String(p.sensor) }] : []),
  ],
  create(ctx) {
    const P = ctx.params;
    const ext = P.interfaz === EXT;
    const box = Math.max(50, num(P.pieza, 240));
    // Giro de la pinza (A, °) en la toma, el pallet y la salida: fijo en 90.
    // Las mordazas toman la caja a lo ancho, por sus caras largas y cruzadas
    // a la cinta, y no tocan el tope que hay delante de la caja. A lo largo
    // no se puede agarrar (la mordaza bajaría sobre el tope), por eso no es
    // un parámetro.
    const giro = 90;
    const toma = { x: num(P.tomaX, 0), y: num(P.tomaY, -1500), z: num(P.tomaZ, 480), a: giro };
    const salida = { x: num(P.salidaX, 1500), y: num(P.salidaY, 0), z: num(P.salidaZ, 480), a: giro };
    const pal = { x: num(P.palletX, 0), y: num(P.palletY, 1500), z: num(P.palletZ, -350) };
    // Pallets: el 1 en «Pallet X/Y/Z»; el 2 (opcional) en «Pallet 2 X/Y», a la misma altura.
    const pals = [pal, ...(Math.round(num(P.pallets, 1)) >= 2 ? [{ x: num(P.pallet2X, -1000), y: num(P.pallet2Y, -1000), z: pal.z }] : [])];
    const nf = Math.max(1, Math.round(num(P.filas, 2)));
    const nc = Math.max(1, Math.round(num(P.columnas, 3)));
    const nl = Math.max(1, Math.round(num(P.capas, 2)));
    // Paso entre cajas en el pallet. La caja mide 300 mm de largo (en Y, a lo
    // largo de la cinta) y «box» de ancho (en X). Las mordazas cierran en X y
    // al soltar se abren 160 mm desde el centro: entre filas queda lugar para
    // ellas (80 mm); entre columnas basta un juego de 20 mm.
    const LARGO = 300;
    const pasoFila = box + 80; // en X
    const pasoCol = LARGO + 20; // en Y
    /** Lugar n del pallet k (cara superior de la caja ya puesta). */
    const slot = (n, k = actual) => {
      const pk = pals[k] ?? pal;
      const capa = Math.floor(n / (nf * nc));
      const i = n % (nf * nc);
      const f = Math.floor(i / nc), c = i % nc;
      return { x: pk.x + (f - (nf - 1) / 2) * pasoFila, y: pk.y + (c - (nc - 1) / 2) * pasoCol, z: pk.z + (capa + 1) * box, a: giro };
    };
    const cap = nf * nc * nl;
    const up = (p, dz = 300) => ({ ...p, z: p.z + dz });
    // En la toma el robot se acerca y se va más alto (500 mm, o el alto de la
    // caja + 300): las cajas esperan en fila detrás de la que toma y el PTP
    // hacia el pallet baja un poco al arrancar. Así la caja que lleva pasa
    // con más de 200 mm sobre las de la cinta.
    const SUBIR_TOMA = Math.max(500, box + 300);
    const arribaToma = up(toma, SUBIR_TOMA);
    const zonas = parseZonas(P.obstaculos);
    let chk = 0n; // hasta dónde se revisó el tramo en curso
    let zonaChoque = -1; // zona tocada en la última colisión (para la vista 3D)
    /** Primer instante de [desde, hasta] en que la pinza toca un obstáculo (cada 10 ms) y qué zona, o null. */
    const choque = (desde, hasta) => {
      if (!zonas.length || hasta <= desde) return null;
      const dt = ms(10);
      for (let t = desde; ; t += dt) {
        const tt = t > hasta ? hasta : t;
        const bxs = toolBoxes(forward(jointsAt(tt)), { pinza, conCaja, caja: box });
        const i = zonas.findIndex((z) => bxs.some((b) => overlap(b, z)));
        if (i >= 0) return { t: tt, zona: i };
        if (tt === hasta) return null;
      }
    };
    // Estado del controlador.
    let powered = false;
    let drives = !ext; // accionamientos (en AUT los da el operador con Marcha; aquí al energizar)
    let celda = false; // JW_CELDA (o CELL.SRC en EXT) corriendo
    let falla = 0;
    let ov = Math.max(1, Math.min(100, num(P.ov, 30))) / 100;
    let joints = [...HOME];
    /** @type {{ from: number[], to: number[], t0: bigint, t1: bigint } | null} */
    let move = null;
    /** @type {any[]} pasos pendientes del programa en curso */
    let steps = [];
    let stepEnd = 0n;
    let prog = 0; // programa en curso (0 = ninguno)
    let ocupado = false, fin = false, enPos = false, pinza = false, conCaja = false;
    let enToma = 0, salidas = 0, soltadas = 0, ciclos = 0, tomadas = 0;
    // Cajas en cada pallet y el pallet en uso.
    const cargas = pals.map(() => 0);
    let actual = 0;
    /** Pasa al siguiente pallet con lugar (si el actual se llenó); false si todos están llenos. */
    const palletLibre = () => {
      for (let i = 0; i < pals.length; i++) {
        const k = (actual + i) % pals.length;
        if (cargas[k] < cap) {
          actual = k;
          return true;
        }
      }
      return false;
    };
    let recuperando = false; // tras acusar una colisión: sube y vuelve a HOME (sin revisar choques)
    const conSensor = !!P.sensor;
    /** @type {number | null} */
    let lastIn = null;
    // Variables globales de KRL que escribe el PLC por KUKAVARPROXY.
    const V = { JW_START: false, JW_PROG: 0, JW_MOVER: false, JW_PINZA: false, JW_ACUSAR: false };
    /** @type {{ x: number, y: number, z: number, a: number }} */
    let destino = { ...forward(HOME) };
    let pend = { start: false, mover: false, pinza: /** @type {boolean | null} */ (null), acusar: false };
    // Automático externo: flancos de las entradas.
    let prevIn = /** @type {Record<string, boolean>} */ ({});
    let pgnoReq = false;
    let finPulse = false;
    let tNow = 0n;
    let netDirty = false;

    /** Últimos tramos (aunque ya terminaron): la vista 3D no se pierde uno corto entre dos instantáneas. */
    const recientes = [];
    const jointsAt = (t) => {
      if (!move) return joints;
      if (t >= move.t1) return move.to;
      const k = perfil(Number(t - move.t0) / Number(move.t1 - move.t0));
      return move.from.map((v, i) => v + (move.to[i] - v) * k);
    };
    const near = (p, q, tol = 30) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) <= tol;
    const tcp = () => forward(jointsAt(tNow));
    const atHome = () => !move && jointsAt(tNow).every((v, i) => Math.abs(v - HOME[i]) < 0.5);
    /**
     * Zona de toma libre (JW_TOMA_LIBRE), como en JW_CELDA.src: ocupada desde
     * que la pinza empieza a bajar a la toma hasta que terminó de subir la
     * caja. Hasta entonces la cinta no debe mover la caja siguiente: la
     * empujaría contra la que el robot está levantando. Además, por las
     * dudas (punto a punto, paros), la pinza no puede estar cerca de la toma
     * y a menos de 60 mm sobre las cajas de la cinta.
     */
    let enZonaToma = false;
    const tomaLibreEn = (p) => !enZonaToma && (Math.hypot(p.x - toma.x, p.y - toma.y) > 450 || p.z >= toma.z + box + 60);

    /** Detiene en seco (paro): congela los ejes donde estén. */
    const halt = (t) => {
      joints = jointsAt(t);
      if (move && t < move.t1) {
        // Paro a mitad de un tramo: el tramo registrado termina aquí.
        recientes.push({ de: joints, a: joints, t0: Number(t) / 1e9, t1: Number(t) / 1e9 });
        if (recientes.length > 4) recientes.shift();
      }
      move = null;
      steps = [];
      ocupado = false;
      prog = 0;
      recuperando = false;
    };
    /**
     * Tras acusar una colisión: sube en vertical 300 mm desde donde frenó y
     * vuelve a HOME (como un programa de reposo, que termina con JW_FIN). Así
     * el PLC que esperaba el fin del programa cortado puede seguir.
     */
    const recuperar = (t) => {
      const p = forward(joints);
      const arriba = inverse(up(p));
      steps = [...(arriba ? [{ to: arriba, zona: "sale" }] : []), { to: HOME, zona: "sale" }];
      prog = 3;
      ocupado = true;
      fin = false;
      stepEnd = t;
      recuperando = true;
    };
    const fault = (t, code) => {
      falla = code;
      halt(t);
    };
    /** Cierra o abre la pinza donde esté el TCP: toma o deja una caja. */
    const grip = (close) => {
      const p = tcp();
      if (close && !pinza) {
        pinza = true;
        if (enToma > 0 && near(p, toma, 40)) {
          enToma--;
          conCaja = true;
          tomadas++;
        }
      } else if (!close && pinza) {
        pinza = false;
        if (!conCaja) return;
        conCaja = false;
        if (cargas[actual] < cap && near(p, slot(cargas[actual]), 40)) {
          cargas[actual]++;
          if (cargas[actual] >= cap) palletLibre(); // lleno: el siguiente ciclo va al otro pallet
        }
        else if (near(p, salida, 60)) salidas++;
        else if (near(p, toma, 40)) enToma++;
        else {
          soltadas++;
          return 6;
        }
      }
      return 0;
    };
    /** Programa de JW_CELDA como pasos (mover, pinza, esperar caja). */
    const program = (n) => {
      if (n === 3) return [{ to: HOME }];
      if (n !== 1 && n !== 2) return null;
      if (n === 1 && !palletLibre()) return "lleno";
      const dest = n === 1 ? slot(cargas[actual]) : salida;
      return [
        { to: arribaToma }, { wait: "caja" }, { to: toma, zona: "entra" }, { grip: true }, { dwell: 0.3 }, { to: arribaToma, zona: "sale" },
        { to: up(dest) }, { to: dest }, { grip: false }, { dwell: 0.3 }, { to: up(dest) }, { to: HOME },
      ];
    };
    const startProgram = (t, n) => {
      if (!drives || !celda || falla) return;
      const s = program(n);
      if (s === null) return fault(t, 1);
      if (s === "lleno") return fault(t, 2);
      // Los puntos fuera de alcance se detectan antes de mover.
      for (const st of s) if (st.to && st.to !== HOME && !inverse(st.to)) return fault(t, 3);
      steps = s;
      prog = n;
      ocupado = true;
      fin = false;
      stepEnd = t;
    };
    /** Ejecuta los pasos que vencen hasta t. */
    const run = (t) => {
      for (let guard = 0; guard < 50; guard++) {
        if (move && t >= move.t1) {
          joints = move.to;
          if (move.sale) enZonaToma = false; // terminó de subir la caja: la toma queda libre
          move = null;
        }
        if (move || t < stepEnd) return;
        const st = steps[0];
        if (!st) {
          if (ocupado) {
            ocupado = false;
            if (prog) {
              fin = true;
              finPulse = true;
              if (!recuperando) ciclos++;
            }
            prog = 0;
            recuperando = false;
          }
          return;
        }
        if (st.wait === "caja") {
          if (enToma <= 0) return; // espera la caja sobre la toma
          steps.shift();
          continue;
        }
        steps.shift();
        if (st.to) {
          const target = Array.isArray(st.to) ? st.to : inverse(st.to);
          if (!target) return fault(t, 3);
          const dur = ptpTime(joints, target, ov);
          move = { from: joints, to: target, t0: t, t1: t + BigInt(Math.round(dur * 1e9)), sale: st.zona === "sale" };
          if (st.zona === "entra") enZonaToma = true;
          recientes.push({ de: move.from, a: move.to, t0: Number(move.t0) / 1e9, t1: Number(move.t1) / 1e9 });
          if (recientes.length > 4) recientes.shift();
          stepEnd = move.t1;
        } else if (st.grip !== undefined) {
          const f = grip(st.grip);
          if (f) return fault(t, f);
        } else if (st.dwell) stepEnd = t + BigInt(Math.round(st.dwell * 1e9));
      }
    };

    /** Lectura y escritura de variables por KUKAVARPROXY. */
    const access = (name, value) => {
      const n = name.trim().toUpperCase();
      if (value !== undefined) {
        const v = krlParse(value);
        netDirty = true;
        switch (n) {
          case "JW_START": V.JW_START = !!v; if (v) pend.start = true; return krlText(V.JW_START);
          case "JW_PROG": V.JW_PROG = Math.round(num(v, 0)); return krlText(V.JW_PROG);
          case "JW_MOVER": V.JW_MOVER = !!v; if (v) pend.mover = true; return krlText(V.JW_MOVER);
          case "JW_PINZA": V.JW_PINZA = !!v; pend.pinza = !!v; return krlText(V.JW_PINZA);
          case "JW_ACUSAR": if (v) pend.acusar = true; return "FALSE";
          case "JW_FIN": fin = !!v; return krlText(fin);
          case "JW_PALLET": cargas[actual] = Math.max(0, Math.round(num(v, 0))); return krlText(cargas[actual]);
          case "$OV_PRO": ov = Math.max(1, Math.min(100, num(v, 30))) / 100; return krlText(Math.round(ov * 100));
          case "JW_DESTINO": {
            if (typeof v !== "object") return null;
            const o = /** @type {Record<string, number>} */ (v);
            destino = { x: o.X ?? destino.x, y: o.Y ?? destino.y, z: o.Z ?? destino.z, a: o.A ?? destino.a };
            return pos6({ ...destino, b: 90, c: 0 });
          }
          default: return null;
        }
      }
      const p = tcp();
      switch (n) {
        case "JW_START": return krlText(V.JW_START);
        case "JW_PROG": return krlText(V.JW_PROG);
        case "JW_MOVER": return krlText(V.JW_MOVER);
        case "JW_PINZA": return krlText(pinza);
        case "JW_OCUPADO": return krlText(ocupado || !!move);
        case "JW_FIN": return krlText(fin);
        case "JW_EN_POS": return krlText(enPos);
        case "JW_FALLA": return krlText(falla);
        case "JW_TOMA": return krlText(enToma > 0);
        case "JW_TOMA_LIBRE": return krlText(tomaLibreEn(tcp()));
        case "JW_PALLET": return krlText(cargas[actual]);
        case "JW_N_PALLET": return krlText(actual + 1);
        case "JW_CICLOS": return krlText(ciclos);
        case "JW_DESTINO": return pos6({ ...destino, b: 90, c: 0 });
        case "$OV_PRO": return krlText(Math.round(ov * 100));
        case "$AXIS_ACT": return axis6(jointsAt(tNow));
        case "$POS_ACT": return pos6(p);
        case "$IN_HOME": return krlText(atHome());
        case "$PRO_ACT": return krlText(celda && drives);
        case "$PERI_RDY": return krlText(drives);
        case "$STOPMESS": return krlText(falla === 4 || falla === 7 || !drives); // paro y colisión son mensajes de paro del sistema
        case "$MODE_OP": return ext ? "#EX" : "#AUT";
        case "$OUT[1]": return krlText(pinza);
        case "$OUT[2]": return krlText(fin);
        default: return null;
      }
    };

    const outputsOf = (t) => {
      const j = jointsAt(t);
      // Velocidad instantánea de cada eje (°/s) y el tramo en curso, para
      // que la vista 3D lo dibuje con el mismo perfil entre instantáneas.
      const T = move ? Number(move.t1 - move.t0) / 1e9 : 0;
      const u = move ? Number(t - move.t0) / 1e9 / T : 1;
      const dk = move && u < 1 ? (perfil(Math.min(1, u + 1e-3)) - perfil(u)) / (1e-3 * T) : 0;
      const rates = move ? move.to.map((v, i) => (v - move.from[i]) * dk) : [0, 0, 0, 0, 0, 0];
      const p = forward(j);
      const home = atHome();
      const extOut = {
        RC_RDY1: powered && !falla && drives,
        ALARM_STOP: powered && falla !== 4,
        PERI_RDY: powered && drives,
        STOPMESS: powered && (falla !== 0 || !drives),
        PRO_ACT: powered && celda && drives,
        IN_HOME: powered && home,
        PGNO_REQ: powered && pgnoReq && celda && !ocupado,
        APPL_RUN: powered && ocupado,
        FIN: powered && fin,
      };
      return {
        contacts: extOut,
        outputs: {
          powered,
          ...Object.fromEntries(j.map((v, i) => [`a${i + 1}`, { value: v, rate: rates[i] }])),
          tramo: move && t < move.t1 ? { de: move.from, a: move.to, t0: Number(move.t0) / 1e9, t1: Number(move.t1) / 1e9 } : null,
          tramos: recientes.slice(),
          x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z),
          pinza, conCaja, enToma, enPallet: cargas[actual], salidas, soltadas, ciclos, tomadas, conSensor,
          tomaLibre: tomaLibreEn(p),
          palletLleno: cargas.every((n) => n >= cap),
          cargas: cargas.slice(), palletActual: actual + 1,
          ocupado: ocupado || !!move, fin, enPos, falla, fallaTxt: FALLAS[falla] ?? "",
          programa: prog, accionamientos: drives, celda, enReposo: home,
          emergencia: falla === 4,
          modo: ext ? "EXT" : "AUT", ov: Math.round(ov * 100),
          // Geometría para la vista 3D.
          toma: [toma.x, toma.y, toma.z], salida: [salida.x, salida.y, salida.z], pallet: [pal.x, pal.y, pal.z],
          slots: Array.from({ length: cap }, (_, i) => { const s = slot(i, 0); return [s.x, s.y, s.z]; }),
          // Todos los pallets: centro y lugares (la vista 3D los dibuja con sus cajas).
          pallets: pals.map((q, k) => ({ centro: [q.x, q.y, q.z], slots: Array.from({ length: cap }, (_, i) => { const s = slot(i, k); return [s.x, s.y, s.z]; }) })),
          caja: box,
          zonas: zonas.map((z) => [z.x0, z.x1, z.y0, z.y1, z.z0, z.z1]),
          zonaChoque: falla === 7 ? zonaChoque : -1,
          ...Object.fromEntries(OUT_EXT.map((k) => [`q_${k}`, extOut[k]])),
        },
      };
    };

    return {
      update(t, inp) {
        tNow = t;
        const wasPowered = powered;
        powered = true; // KR C4 con su acometida propia
        if (!wasPowered && powered) {
          drives = !ext;
          celda = !ext && P.arranque !== false;
        }
        // Cajas que caen de la cinta a la toma.
        const inN = Math.max(0, Math.round(num(inp.values.entrada, 0)));
        if (lastIn !== null && inN > lastIn) enToma += inN - lastIn;
        lastIn = inN;
        // Toma sobre la cinta: la caja está si la ve el sensor (y no se tomó ya).
        if (conSensor) enToma = num(inp.values.sensor, 0) > 0 || inp.values.sensor === true ? 1 : 0;
        if (inp.actions.pieza && !prevIn.__pieza) enToma++;
        prevIn.__pieza = !!inp.actions.pieza;
        if (inp.actions.pallet && !prevIn.__pallet) {
          // Cambiar pallet: se reponen los llenos; si ninguno lo está, se vacía el que está en uso.
          const llenos = cargas.map((n, k) => (n >= cap ? k : -1)).filter((k) => k >= 0);
          for (const k of llenos.length ? llenos : [actual]) cargas[k] = 0;
          palletLibre();
        }
        prevIn.__pallet = !!inp.actions.pallet;

        // Detección de colisión: la pinza (o la caja) entró en un obstáculo durante el tramo.
        if (move && zonas.length && !recuperando) {
          const desde = chk > move.t0 ? chk : move.t0;
          const hasta = t < move.t1 ? t : move.t1;
          const hit = choque(desde, hasta);
          chk = hasta;
          if (hit !== null) {
            zonaChoque = hit.zona;
            fault(hit.t, 7);
          }
        }
        // Paro de emergencia (smartPAD): detiene en seco y apaga los accionamientos.
        if (inp.actions.emergencia) {
          if (falla !== 4) fault(t, 4);
          drives = false;
        }
        const acusar = (!!inp.actions.acusar && !prevIn.__acusar) || pend.acusar;
        prevIn.__acusar = !!inp.actions.acusar;
        pend.acusar = false;
        if (acusar && !inp.actions.emergencia) {
          const choco = falla === 7;
          falla = 0;
          if (!ext) drives = true;
          if (choco) recuperar(t);
        }
        if (inp.actions.marcha && !prevIn.__marcha && !ext && !falla) {
          drives = true;
          celda = true;
        }
        prevIn.__marcha = !!inp.actions.marcha;

        if (ext) {
          // Automático externo por E/S de 24 V.
          const I = Object.fromEntries(IN_EXT.map((id) => [id, !!inp.loads[id]?.on]));
          const rise = (id) => I[id] && !prevIn[id];
          if (!I.DRIVES_OFF || !I.MOVE_ENABLE) {
            // $DRIVES_OFF activo en bajo; sin $MOVE_ENABLE no hay movimiento.
            if (drives || ocupado) halt(t);
            drives = false;
            if (!I.MOVE_ENABLE) celda = false;
          } else if (I.DRIVES_ON && !inp.actions.emergencia) drives = true;
          if (rise("CONF_MESS") && !inp.actions.emergencia) {
            const choco = falla === 7;
            falla = 0;
            if (choco) recuperar(t);
          }
          if (rise("EXT_START") && drives && !falla) {
            celda = true;
            pgnoReq = true;
          }
          if (rise("PGNO_VALID") && celda && pgnoReq && !ocupado) {
            const n = (I.PGNO1 ? 1 : 0) + (I.PGNO2 ? 2 : 0) + (I.PGNO3 ? 4 : 0);
            fin = false;
            startProgram(t, n);
          }
          for (const id of IN_EXT) prevIn[id] = I[id];
        } else {
          // Ethernet: JW_CELDA atiende las variables que escribió el PLC.
          if (pend.start && celda && drives && !ocupado && !falla) {
            pend.start = false;
            V.JW_START = false; // el programa del robot la consume
            startProgram(t, V.JW_PROG);
          } else if (pend.start && (falla || !drives)) {
            pend.start = false;
            V.JW_START = false;
            if (!drives && !falla) falla = 5;
          }
          if (pend.mover && celda && drives && !ocupado && !falla) {
            pend.mover = false;
            V.JW_MOVER = false;
            enPos = false;
            const target = inverse(destino);
            if (!target) fault(t, 3);
            else {
              steps = [{ to: target }];
              ocupado = true;
              prog = 0;
              stepEnd = t;
            }
          }
          if (pend.pinza !== null && drives && !move) {
            const f = grip(pend.pinza);
            pend.pinza = null;
            if (f) falla = f;
          }
        }
        if (drives) run(t);
        else if (move) halt(t);
        // Punto a punto: en posición cuando llegó al destino.
        if (!ocupado && !move && !enPos && prog === 0 && near(forward(joints), destino, 2)) enPos = true;
        if (move) enPos = false;
        finPulse = false;
        netDirty = false;
        const o = outputsOf(t);
        for (const id of IN_EXT) o.outputs[`in_${id}`] = !!inp.loads[id]?.on;
        return {
          sources: { dc: { on: powered } },
          contacts: o.contacts,
          outputs: o.outputs,
          nextEventNs: earliest(move ? move.t1 : undefined, steps.length && !move && stepEnd > t ? stepEnd : undefined, move ? t + ms(50) : undefined),
        };
      },
      netOnline: () => powered && P.cable !== false,
      kvp: (frame, t) => {
        if (t !== undefined && t > tNow) tNow = t;
        return kvpAnswer(frame, access);
      },
    };
  },
};
