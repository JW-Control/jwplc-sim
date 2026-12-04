// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Transformador de mando y chispero de quemador (secadora / lavandería).
import assert from "node:assert/strict";
import { test } from "node:test";
import { faults, ms, scene } from "./helpers.mjs";

// Red 230 VAC → diferencial → termomagnético 2P → primario del transformador.
// Secundario X1 → guardamotor (polo 1-2) → pulsador → bobina KM → X2.
// Polo 1-2 del contactor → chispero L; chispero N → X2. Carcasas a la barra PE.
const trafo = (sec, extra = {}) => ({ id: "T1", type: "jwsim/transformer", params: { secondary: sec, ...extra } });
const devs = ({ sec = "110VAC", coil = "110VAC", ig = "110VAC" } = {}) => [
  "L:power-230vac",
  "Q1:rcd",
  { id: "Q2", type: "jwsim/breaker", params: { poles: "2P" } },
  trafo(sec),
  { id: "QM", type: "jwsim/motor-protector", params: { start: "cerrado (I)", range: "0.63-1 A", ajuste: 1 } },
  { id: "KM", type: "jwsim/contactor", params: { coil } },
  "S1:pushbutton-no",
  { id: "IG", type: "jwsim/igniter", params: { rating: ig } },
  "PE:earth-bar",
];
const red = ["L.L - Q1.1", "L.N - Q1.3", "Q1.2 - Q2.1", "Q1.4 - Q2.3", "Q2.2 - T1.H1", "Q2.4 - T1.H2"];
const mando = ["T1.X1 - QM.1", "QM.2 - S1.13", "S1.14 - KM.A1", "KM.A2 - T1.X2", "QM.2 - KM.1", "KM.2 - IG.L", "IG.N - T1.X2"];
const tierra = ["T1.PE - PE.PE1", "IG.PE - PE.PE2"];
// Pulsa (o suelta) y deja pasar el atraque del contactor.
const press = (s, id, on, t) => {
  s.act(id, "press", on, ms(t));
  s.advanceTo(ms(t + 50));
};

test("quemador: 220 → transformador 110 VAC → guardamotor → contactor → chispero: chispa al pulsar", () => {
  const s = scene(devs(), [...red, ...mando, ...tierra]);
  assert.deepEqual(s.findings.filter((f) => f.type === "no-earth"), [], "carcasas aterradas");
  assert.equal(s.output("T1", "on"), true, "el secundario tiene tensión");
  assert.equal(s.output("T1", "vsec"), 110);
  assert.equal(s.output("IG", "spark"), false, "en reposo no chispea");
  press(s, "S1", true, 10);
  assert.equal(s.output("KM", "closed"), true, "la bobina de 110 VAC atrae");
  assert.equal(s.output("IG", "spark"), true, "chispa");
  assert.equal(s.output("IG", "kv"), 15);
  press(s, "S1", false, 100);
  assert.equal(s.output("IG", "spark"), false, "sin pulsar (sin enclavamiento) se apaga");
  assert.deepEqual(faults(s), []);
});

test("quemador: sin tensión en el primario no hay secundario (palanca de la red o del termomagnético)", () => {
  const s = scene(devs(), [...red, ...mando, ...tierra]);
  press(s, "S1", true, 10);
  assert.equal(s.output("IG", "spark"), true);
  s.act("Q2", "lever", true, ms(100));
  s.advanceTo(ms(150));
  assert.equal(s.output("T1", "on"), false, "termomagnético abierto: sin primario");
  assert.equal(s.output("T1", "primario"), false);
  assert.equal(s.output("KM", "closed"), false);
  assert.equal(s.output("IG", "spark"), false);
});

test("quemador: transformador con el primario sin cablear no entrega tensión", () => {
  const s = scene(devs(), [...mando, ...tierra]);
  press(s, "S1", true, 10);
  assert.equal(s.output("T1", "on"), false);
  assert.equal(s.output("IG", "energized"), false);
});

test("quemador: sin PE el chispero se energiza pero no hay chispa", () => {
  const s = scene(devs(), [...red, ...mando, "T1.PE - PE.PE1"]);
  assert.ok(s.findings.some((f) => f.type === "no-earth" && f.load === "IG"), "validación: IG sin tierra");
  press(s, "S1", true, 10);
  assert.equal(s.output("IG", "energized"), true);
  assert.equal(s.output("IG", "spark"), false);
  assert.equal(s.output("IG", "sinTierra"), true);
});

test("quemador: chispero de 24 VAC en un secundario de 110 VAC se quema", () => {
  const s = scene(devs({ ig: "24VAC" }), [...red, ...mando, ...tierra]);
  press(s, "S1", true, 10);
  assert.ok(faults(s).includes("overvoltage:IG"));
  assert.equal(s.output("IG", "spark"), false);
});

test("quemador: todo a 24 VAC (transformador, bobina y chispero) funciona", () => {
  const s = scene(devs({ sec: "24VAC", coil: "24VAC", ig: "24VAC" }), [...red, ...mando, ...tierra]);
  press(s, "S1", true, 10);
  assert.equal(s.output("KM", "closed"), true);
  assert.equal(s.output("IG", "spark"), true);
});

test("quemador: bobina de 24 VDC o de 230 VAC en 24 VAC no atrae (aviso); en 110 VAC la de 24 VAC se quema", () => {
  for (const coil of ["24VDC", "230VAC"]) {
    const s = scene(devs({ sec: "24VAC", coil, ig: "24VAC" }), [...red, ...mando, ...tierra]);
    press(s, "S1", true, 10);
    assert.equal(s.output("KM", "closed"), false, coil);
    assert.ok(s.warnings.some((w) => w.type === "undervoltage" && w.load === "KM.coil"), coil);
  }
  const s = scene(devs({ sec: "110VAC", coil: "24VAC" }), [...red, ...mando, ...tierra]);
  press(s, "S1", true, 10);
  assert.ok(faults(s).includes("overvoltage:KM"));
});

test("quemador: cortocircuito en el secundario dispara la protección del transformador y se rearma", () => {
  const s = scene([...devs(), "S9:pushbutton-no"], [...red, ...mando, ...tierra, "T1.X1 - S9.13", "S9.14 - T1.X2"]);
  press(s, "S9", true, 10);
  assert.ok(faults(s).includes("short:T1"));
  assert.equal(s.output("T1", "tripped"), true);
  assert.equal(s.output("T1", "on"), false);
  press(s, "S9", false, 100);
  s.rearm(ms(200));
  assert.equal(s.output("T1", "on"), true);
});

test("quemador: el primario entre dos fases de la red trifásica de 220 V", () => {
  const s = scene(
    ["R:power-3ph", trafo("24VAC"), { id: "IG", type: "jwsim/igniter", params: { rating: "24VAC" } }, "PE:earth-bar"],
    ["R.L1 - T1.H1", "R.L2 - T1.H2", "T1.X1 - IG.L", "T1.X2 - IG.N", "T1.PE - PE.PE1", "IG.PE - PE.PE2"],
  );
  assert.equal(s.output("T1", "on"), true);
  assert.equal(s.output("IG", "spark"), true);
});

test("quemador: unir X1 a la fase de la red es un cruce; X2 al neutro (secundario referido) no", () => {
  const s = scene(devs(), [...red, ...mando, ...tierra, "T1.X1 - L.L"]);
  assert.ok(faults(s).some((f) => f.startsWith("cross:")));
  const ok = scene(devs(), [...red, ...mando, ...tierra, "T1.X2 - PE.PE3"]);
  press(ok, "S1", true, 10);
  assert.equal(ok.output("IG", "spark"), true);
  assert.deepEqual(faults(ok), []);
});

test("quemador: el guardamotor y el termomagnético ven la corriente del chispero", () => {
  const s = scene(devs(), [...red, ...mando, ...tierra]);
  press(s, "S1", true, 10);
  assert.equal(s.output("QM", "corriente"), 0.27, "30 VA en 110 VAC");
  assert.ok(s.output("Q2", "corriente") > 0.1, "el primario refleja la carga del secundario");
});
