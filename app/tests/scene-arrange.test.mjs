// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// «Ordenar como tablero» (app/lib/scene-arrange.cjs) con el montacargas.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";

import { iecModel } from "../../scene/iec.mjs";
import { Scene } from "../../scene/scene.mjs";

const { arrange } = createRequire(import.meta.url)("../lib/scene-arrange.cjs");
// Montacargas con el mando a 24 VDC (antes del mando de 220 VAC): reglas de entradas y salidas.
const spec = JSON.parse(readFileSync(new URL("../../scene/tests/fixtures/montacargas-mando-24v.json", import.meta.url), "utf8")).scene;
const spec220 = JSON.parse(readFileSync(new URL("../../JWPLC_Aprende/extras/arquitecturas/02-montacargas/02-montacargas.jwsim", import.meta.url), "utf8")).scene;

// Geometría simplificada: bornes "t" arriba y "b" abajo; los del PLC en orden.
function geometry(sp = spec) {
  const sc = new Scene(sp);
  return [...sc.devices.values()].map((d) => {
    const ids = [...d.terms];
    const isPlc = d.def.type === "jwsim/jwplc-basic";
    const [w, h] = isPlc ? [620, 400] : d.def.type === "jwsim/contactor" ? [160, 160] : [80, 100];
    const terms = {};
    ids.forEach((t, i) => {
      const bottom = isPlc ? /^Q/.test(t) : /^(1?4|2?2|1?2|2|4|6|14|22|A2|X2|96|98)$/.test(t);
      terms[t] = [Math.round(((i + 1) / (ids.length + 1)) * w), bottom ? h : 0, bottom ? "b" : "t"];
    });
    return { id: d.id, type: d.def.type, w, h, mount: sp.devices.find((x) => x.id === d.id).mount, terms };
  });
}

test("ordenar: entradas arriba del PLC en el orden de I0.x, salidas abajo en el de Q0.x", () => {
  const devs = geometry();
  const r = arrange(iecModel(new Scene(spec)), devs, spec.wiring, { mountDy: { "jwsim/overload-relay": 340 } });
  const P = r.pos;
  const plc = P.plc;
  const box = (id) => ({ ...P[id], ...devs.find((d) => d.id === id) });
  for (const id of ["SQ0", "SQ1", "SQ2", "SB0", "SB1", "SB2", "SP0", "SP1", "SP2", "BW"]) assert.ok(box(id).y + box(id).h <= plc.y, `${id} arriba del PLC`);
  for (const id of ["SQS", "SQI", "KM1", "KM2", "H1", "H2", "ES"]) assert.ok(box(id).y >= plc.y + 400, `${id} abajo del PLC`);
  // Orden de columnas = orden de los bornes.
  const xs = ["SQ0", "SQ1", "SQ2", "SB0", "SB1", "SB2"].map((id) => P[id].x);
  assert.deepEqual(xs, [...xs].sort((a, b) => a - b));
  assert.ok(P.KM1.x < P.KM2.x && P.KM2.x < P.H1.x && P.H1.x < P.H2.x, "KM1 (Q0.0), KM2 (Q0.1), H1, H2");
  // Las puertas en serie, en una sola columna.
  assert.equal(P.SP0.x, P.SP1.x);
  assert.equal(P.SP1.x, P.SP2.x);
  // Cargas en la misma fila; SQS sobre KM1.
  assert.equal(P.KM1.y, P.H1.y);
  assert.ok(P.SQS.y < P.KM1.y && Math.abs(P.SQS.x + 40 - (P.KM1.x + 80)) <= 20);
  // Emergencia a la izquierda de las salidas; motor bajo su contactor con el térmico; fuente al lado del PLC.
  assert.ok(P.ES.x + 80 <= P.KM1.x);
  assert.ok(!("F1" in P), "el térmico sigue acoplado");
  assert.ok(P.M1.y > P.KM1.y + 340 + 100);
  assert.ok(P.PS1.x + 80 < plc.x);
  assert.ok(P.CAB1.x > Math.max(P.H2.x, P.R.x), "planta a la derecha");
  // Sin encimarse.
  const ids = Object.keys(P);
  for (let i = 0; i < ids.length; i++)
    for (let j = i + 1; j < ids.length; j++) {
      const a = box(ids[i]);
      const b = box(ids[j]);
      const ha = a.id === "KM1" ? 500 : a.h;
      const hb = b.id === "KM1" ? 500 : b.h;
      assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + ha <= b.y || b.y + hb <= a.y, `${a.id} y ${b.id} se enciman`);
    }
  // Referencias: el +24 V repartido a las entradas sí; la alimentación y las E/S del PLC, no.
  const refs = r.refs.map((i) => `${spec.wiring[i].from} ${spec.wiring[i].to}`);
  assert.ok(refs.some((w) => w.startsWith("PS1.+V1 S")), refs.join(" | "));
  assert.ok(!refs.some((w) => w.includes("plc.")), "nada del PLC");
});

test("ordenar: red → diferencial → termomagnético → fuente en una fila (riel) sobre el PLC", () => {
  const devs = geometry(spec220);
  const r = arrange(iecModel(new Scene(spec220)), devs, spec220.wiring, { mountDy: { "jwsim/overload-relay": 340 } });
  const P = r.pos;
  const h = (id) => devs.find((d) => d.id === id).h;
  const w = (id) => devs.find((d) => d.id === id).w;
  assert.deepEqual(r.bands.rail.slice(0, 3), ["R", "Q2", "Q3"], "riel en el orden de la energía");
  assert.equal(r.bands.rail.at(-1), "PS1", "la fuente cierra el riel");
  const rail = r.bands.rail;
  for (let i = 1; i < rail.length; i++) {
    assert.equal(P[rail[i]].y, P[rail[0]].y, `${rail[i]} alineado con el riel`);
    assert.ok(P[rail[i]].x >= P[rail[i - 1]].x + w(rail[i - 1]), `${rail[i]} a la derecha de ${rail[i - 1]}`);
  }
  assert.ok(P.PS1.y + h("PS1") <= P.plc.y, "el riel termina sobre el PLC");
  // Los cables del reparto entre protecciones no se cortan en referencias.
  for (const i of r.refs) {
    const ends = [spec220.wiring[i].from, spec220.wiring[i].to].map((e) => e.split(".")[0]);
    assert.ok(!ends.every((id) => rail.includes(id)), `cable del riel cortado: ${ends.join(" – ")}`);
  }
});

test("ordenar: los finales de carrera de un cilindro permanecen acoplados encima de su émbolo", () => {
  const pneum = {
    devices: [
      { id: "PS1", type: "jwsim/power-24vdc", x: 0, y: 0 },
      { id: "plc", type: "jwsim/jwplc-basic", x: 240, y: 0 },
      { id: "S1", type: "jwsim/pushbutton-no", x: 0, y: 600 },
      { id: "Y1", type: "jwsim/solenoid-valve-2", x: 760, y: 440 },
      { id: "A0", type: "jwsim/limit-switch", params: { model: "compacto", orientacion: "abajo", source: "Y1.position", min: 0, max: 0 }, x: 1040, y: 280 },
      { id: "A1", type: "jwsim/limit-switch", params: { model: "compacto", orientacion: "abajo", source: "Y1.position", min: 1, max: 1 }, x: 1180, y: 280 },
      { id: "Y2", type: "jwsim/solenoid-valve-2", x: 1520, y: 440 },
      { id: "B0", type: "jwsim/limit-switch", params: { model: "compacto", orientacion: "abajo", source: "Y2.position", min: 0, max: 0 }, x: 1800, y: 280 },
      { id: "B1", type: "jwsim/limit-switch", params: { model: "compacto", orientacion: "abajo", source: "Y2.position", min: 1, max: 1 }, x: 1940, y: 280 },
    ],
    wiring: [
      { from: "PS1.+V1", to: "plc.24VDC" },
      { from: "PS1.-V1", to: "plc.M0" },
      { from: "PS1.-V1", to: "plc.M1" },
      { from: "PS1.+V1", to: "S1.13" },
      { from: "S1.14", to: "plc.I0_0" },
      { from: "PS1.+V1", to: "A0.13" },
      { from: "A0.14", to: "plc.I0_1" },
      { from: "PS1.+V1", to: "A1.13" },
      { from: "A1.14", to: "plc.I0_2" },
      { from: "PS1.+V1", to: "B0.13" },
      { from: "B0.14", to: "plc.I0_3" },
      { from: "PS1.+V1", to: "B1.13" },
      { from: "B1.14", to: "plc.I0_4" },
      { from: "PS1.+V2", to: "plc.Q0_0.1" },
      { from: "plc.Q0_0.2", to: "Y1.A+1" },
      { from: "Y1.A+2", to: "PS1.-V2" },
      { from: "PS1.+V2", to: "plc.Q0_1.1" },
      { from: "plc.Q0_1.2", to: "Y1.A-1" },
      { from: "Y1.A-2", to: "PS1.-V2" },
      { from: "PS1.+V2", to: "plc.Q0_2.1" },
      { from: "plc.Q0_2.2", to: "Y2.A+1" },
      { from: "Y2.A+2", to: "PS1.-V2" },
      { from: "PS1.+V2", to: "plc.Q0_3.1" },
      { from: "plc.Q0_3.2", to: "Y2.A-1" },
      { from: "Y2.A-2", to: "PS1.-V2" },
    ],
  };
  const sc = new Scene(pneum);
  const devs = geometry(pneum).map((d) => {
    const raw = pneum.devices.find((x) => x.id === d.id);
    const sz = /solenoid-valve/.test(d.type) ? [520, 220] : /limit-switch/.test(d.type) ? [120, 200] : [d.w, d.h];
    return { ...d, w: sz[0], h: sz[1], params: raw.params };
  });
  const r = arrange(iecModel(sc), devs, pneum.wiring, { mountDy: { "jwsim/overload-relay": 340 } });
  const P = r.pos;
  assert.ok(!r.bands.above.includes("A0") && !r.bands.above.includes("B1"), "los finales de carrera no suben al grupo above");
  assert.equal(P.A0.y, P.Y1.y - 160);
  assert.equal(P.A1.y, P.Y1.y - 160);
  assert.equal(P.A0.x, P.Y1.x + 280);
  assert.equal(P.A1.x, P.Y1.x + 420);
  assert.equal(P.B0.y, P.Y2.y - 160);
  assert.equal(P.B1.y, P.Y2.y - 160);
  assert.equal(P.B0.x, P.Y2.x + 280);
  assert.equal(P.B1.x, P.Y2.x + 420);
  // Sin colisión entre los finales de carrera y el PLC ni entre Y1 y Y2.
  assert.ok(P.A0.y >= P.plc.y + 400, "A0/A1 quedan libres debajo del PLC");
  assert.ok(P.Y1.x + 540 < P.Y2.x, "Y1+A1 no se enciman con Y2");
});
