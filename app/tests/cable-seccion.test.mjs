// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Sección de los cables: automática según la protección del tramo, aviso si
// es chica para su protección o si no entra en el borne.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const { SECCIONES, admisible, revisar, seccionPara } = createRequire(import.meta.url)("../lib/cable-seccion.cjs");

const ESCENA = {
  devices: [
    { id: "Q0", type: "jwsim/breaker", params: { poles: "2P", In: "16" } },
    { id: "Q1", type: "jwsim/rcd" },
    { id: "Q4", type: "jwsim/breaker", params: { poles: "2P", In: "4" } },
    { id: "KM1", type: "jwsim/contactor" },
    { id: "S1", type: "jwsim/selector-2" },
    { id: "M1", type: "jwsim/motor-1ph" },
    { id: "PS1", type: "jwsim/power-24vdc", params: { model: "MDR-20" } },
    { id: "K1", type: "jwsim/relay" },
  ],
  wiring: [
    { from: "Q0.2", to: "Q1.1" }, // 0: tras Q0 (16 A)
    { from: "Q1.2", to: "Q4.1" }, // 1: pasa el diferencial: sigue siendo de Q0
    { from: "Q1.2", to: "KM1.1" }, // 2
    { from: "KM1.2", to: "M1.U1" }, // 3: pasa el contactor: sigue siendo de Q0
    { from: "Q4.2", to: "S1.13" }, // 4: tras Q4 (4 A)
    { from: "S1.14", to: "KM1.A1" }, // 5: pasa el selector: de Q4
    { from: "PS1.+V1", to: "K1.A1" }, // 6: tras la fuente (1 A)
    { from: "M1.PE", to: "K1.A2" }, // 7: sin protección identificada
  ],
};

test("tabla de corriente admisible", () => {
  assert.equal(admisible(1.5), 13.5);
  assert.equal(admisible(2.5), 18.3);
  assert.equal(admisible(3), null);
  assert.equal(seccionPara(16), 2.5);
  assert.equal(seccionPara(4), 1);
  assert.equal(seccionPara(4, 0.5), 0.5);
  assert.ok(SECCIONES.includes(0.75));
});

test("sección automática: la menor que cumple con la protección del tramo", () => {
  const r = revisar(ESCENA);
  assert.deepEqual(r.map((x) => x.seccion), [2.5, 2.5, 2.5, 2.5, 1, 1, 1, 1.5]);
  assert.deepEqual(r.map((x) => x.proteccion?.id ?? null), ["Q0", "Q0", "Q0", "Q0", "Q4", "Q4", "PS1", null]);
  assert.ok(r.every((x) => x.auto && x.avisos.length === 0));
});

test("avisa si la sección puesta es chica para su protección", () => {
  const sp = structuredClone(ESCENA);
  sp.wiring[3].seccion = 1.5; // 13,5 A tras un C16
  sp.wiring[4].seccion = 0.75; // 8,6 A tras un C4: bien
  const r = revisar(sp);
  assert.equal(r[3].auto, false);
  assert.equal(r[3].avisos[0].tipo, "chica");
  assert.match(r[3].avisos[0].texto, /Q0.*16 A.*2[.,]5 mm²/);
  assert.deepEqual(r[4].avisos, []);
});

test("avisa si no entra en el borne o es muy delgado para él", () => {
  const sp = structuredClone(ESCENA);
  sp.wiring[5].seccion = 6;
  sp.wiring[6].seccion = 0.5;
  const rango = (end) => (end === "KM1.A1" ? [1, 4] : end === "K1.A1" ? [0.75, 2.5] : null);
  const r = revisar(sp, { rangoBorne: rango });
  assert.deepEqual(r[5].avisos.map((a) => a.tipo), ["no-entra"]);
  assert.match(r[5].avisos[0].texto, /KM1\.A1.*4 mm²/);
  assert.deepEqual(r[6].avisos.map((a) => a.tipo), ["delgada"]);
});
