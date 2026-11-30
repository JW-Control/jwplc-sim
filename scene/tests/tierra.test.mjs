// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Tierra (PE): barra de tierra, falla de aislamiento, diferencial y validación.
import assert from "node:assert/strict";
import { test } from "node:test";
import { faults, ms, scene } from "./helpers.mjs";

// Red → diferencial → termomagnético → fuente de 24 V (carcasa con PE).
const base = ["L.L - Q1.1", "L.N - Q1.3", "Q1.2 - Q2.1", "Q1.4 - Q2.3", "Q2.2 - PS.L", "Q2.4 - PS.N"];
const devs = (extra = []) => [
  "L:power-230vac",
  "Q1:rcd",
  { id: "Q2", type: "jwsim/breaker", params: { poles: "2P" } },
  "PS:power-24vdc",
  "PE:earth-bar",
  ...extra,
];

test("tierra: con la carcasa aterrada, la falla de aislamiento dispara el diferencial", () => {
  const s = scene(devs(), [...base, "PS.PE - PE.PE1"]);
  assert.deepEqual(s.findings.filter((f) => f.type === "no-earth"), [], "todo aterrado");
  assert.equal(s.output("Q1", "on"), true);
  s.inject({ kind: "insulation", device: "PS" }, ms(10));
  assert.equal(s.output("Q1", "tripped"), true, "el diferencial ve la fuga por el PE");
  assert.equal(s.output("PS", "on") ?? false, false, "la fuente queda sin 230 VAC");
  // Con la falla puesta, rearmar vuelve a disparar.
  s.act("Q1", "lever", true, ms(20));
  assert.equal(s.output("Q1", "tripped"), true);
  // Reparada, se rearma.
  s.clearFault("insulation:PS", ms(30));
  s.act("Q1", "lever", false, ms(40));
  assert.deepEqual([s.output("Q1", "on"), s.output("Q1", "tripped")], [true, false]);
});

test("tierra: sin PE la carcasa queda con 230 V y el diferencial no dispara hasta que alguien la toca", () => {
  const s = scene(devs(), base);
  assert.ok(s.findings.some((f) => f.type === "no-earth" && f.load === "PS"), "validación: PS sin tierra");
  s.inject({ kind: "insulation", device: "PS" }, ms(10));
  assert.equal(s.output("Q1", "on"), true, "nadie corta la fuga");
  assert.ok(s.warnings.some((w) => w.type === "live-enclosure" && w.load === "PS"));
  assert.equal(s.measure("PS.PE", "PE.PE1", "VAC").value, 230, "carcasa a tierra: 230 V");
  const r = s.touch("PS", ms(20));
  assert.deepEqual(r, { shock: true, cutBy: ["Q1"] });
  assert.equal(s.output("Q1", "tripped"), true);
  assert.ok(faults(s).includes("shock:PS"));
  assert.equal(s.measure("PS.PE", "PE.PE1", "VAC").value, 0, "disparado: sin tensión");
});

test("tierra: sin diferencial ni PE, tocar la carcasa es una electrocución", () => {
  const s = scene(
    ["L:power-230vac", { id: "Q2", type: "jwsim/breaker", params: { poles: "2P" } }, "PS:power-24vdc", "PE:earth-bar"],
    ["L.L - Q2.1", "L.N - Q2.3", "Q2.2 - PS.L", "Q2.4 - PS.N"],
  );
  s.inject({ kind: "insulation", device: "PS" }, ms(10));
  assert.deepEqual(s.touch("PS", ms(20)), { shock: true, cutBy: [] });
  assert.ok(faults(s).includes("electrocution:PS"));
});

test("tierra: aterrada pero sin diferencial, la fuga sigue y avisa", () => {
  const s = scene(
    ["L:power-230vac", { id: "Q2", type: "jwsim/breaker", params: { poles: "2P" } }, "PS:power-24vdc", "PE:earth-bar"],
    ["L.L - Q2.1", "L.N - Q2.3", "Q2.2 - PS.L", "Q2.4 - PS.N", "PS.PE - PE.PE5"],
  );
  s.inject({ kind: "insulation", device: "PS" }, ms(10));
  assert.ok(s.warnings.some((w) => w.type === "earth-leak" && w.load === "PS"));
  assert.deepEqual(s.touch("PS", ms(20)), { shock: false, cutBy: [] }, "aterrada: la carcasa no tiene tensión");
});

test("tierra: medir continuidad del PE y aislamiento con el multímetro", () => {
  const s = scene(devs(), [...base, "PS.PE - PE.PE1"]);
  s.lockout(true, ms(1));
  assert.equal(s.measure("PS.PE", "PE.PE8", "OHM").value, 0, "continuidad del PE hasta la barra");
  assert.equal(s.measure("PS.L", "PS.PE", "OHM").value, Infinity, "aislamiento sano: OL");
  s.inject({ kind: "insulation", device: "PS" }, ms(2));
  assert.equal(s.measure("PS.L", "PS.PE", "OHM").value, 2000, "aislamiento dañado: 2 kΩ");
});

test("tierra: una fase respecto a tierra en la red trifásica de 220 V lee 127 V", () => {
  const s = scene(["R:power-3ph", "PE:earth-bar"], []);
  assert.equal(s.measure("R.L1", "PE.PE1", "VAC").value, 127);
});

test("tierra: diferencial sin barra de tierra avisa en la validación", () => {
  const s = scene(["L:power-230vac", "Q1:rcd", "PS:power-24vdc"], ["L.L - Q1.1", "L.N - Q1.3", "Q1.2 - PS.L", "Q1.4 - PS.N"]);
  assert.ok(s.findings.some((f) => f.type === "no-earth" && !f.load), "falta la barra de tierra");
});

test("tierra: motor con variador, la fuga del motor la corta el diferencial de la entrada del variador", () => {
  const s = scene(
    ["L:power-230vac", "Q1:rcd", { id: "VF", type: "jwsim/vfd-el", params: { "02-05": "0: deshabilitado", "02-00": "4: potenciómetro del teclado", "02-01": "1: bornes, STOP/RESET del teclado habilitado", pot: 100 } }, "M:motor-3ph", "S1:pushbutton-no", "PE:earth-bar"],
    ["L.L - Q1.1", "L.N - Q1.3", "Q1.2 - VF.R", "Q1.4 - VF.S", "VF.U - M.U1", "VF.V - M.V1", "VF.W - M.W1", "M.PE - PE.PE1", "VF.PE - PE.PE2", "VF.DCM - S1.13", "S1.14 - VF.MI1"],
  );
  s.inject({ kind: "insulation", device: "M" }, ms(1));
  assert.equal(s.output("Q1", "on"), true, "motor parado: sin tensión no hay fuga");
  s.act("S1", "press", true, ms(2));
  s.advanceTo(ms(3000));
  assert.ok(s.output("Q1", "tripped") || s.output("M", "running"), "arrancó");
  assert.equal(s.output("Q1", "tripped"), true, "en marcha: la fuga del motor vuelve por tierra y dispara");
});

test("bornes de paso: cada borne une arriba con abajo y el puente une vecinos", () => {
  const s = scene([{ id: "X2", type: "jwsim/feedthrough", params: { puente: "1-2-3" } }], []);
  s.lockout(true, ms(1));
  assert.equal(s.measure("X2.1A", "X2.1B", "OHM").value, 0, "borne 1: paso");
  assert.equal(s.measure("X2.1A", "X2.3B", "OHM").value, 0, "puente 1-2-3");
  assert.equal(s.measure("X2.1A", "X2.4A", "OHM").value, Infinity, "el 4 queda aparte");
});
