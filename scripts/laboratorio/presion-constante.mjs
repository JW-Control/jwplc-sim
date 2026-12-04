#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Proyecto del módulo de presión constante del laboratorio virtual
// (JWPLC_Aprende/extras/laboratorio/03-presion-constante): los equipos y los
// cables de fábrica salen del catálogo (app/renderer/lab-kits.js) y se le
// suman los cables banana del programa de ejemplo, ya tendidos.
//
//   node scripts/laboratorio/presion-constante.mjs [--banana]
//
// E/S del JWPLC Basic:
//   I0.0 SA1 en M (manual)      Q0.0 K1 → KM1 (contactor de línea de VF1)
//   I0.1 SA1 en A (automático)  Q0.1 K2 → KM2 (contactor de línea de VF2)
//   I0.2 SB1 marcha (NA)        Q0.2 H1 ámbar, automático
//   I0.3 SB2 paro (NC)          Q0.3 H2 verde, B1 en marcha
//   I0.4 VF1 RA-RC (falla)      Q0.4 H3 rojo, falla de B1
//   I0.5 VF2 RA-RC (falla)      Q0.5 H4 verde, B2 en marcha
//   I0.6 KM1 13-14              Q0.6 H5 rojo, falla de B2
//   I0.7 KM2 13-14              Q0.7 H6 rojo, alarma (presión)
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import vm from "node:vm";

const ROOT = resolve(import.meta.dirname, "..", "..");
const OUT = join(ROOT, "JWPLC_Aprende", "extras", "laboratorio", "03-presion-constante", "03-presion-constante.jwsim");

const ctx = { window: {} };
vm.runInNewContext(readFileSync(join(ROOT, "app", "renderer", "lab-kits.js"), "utf8"), ctx);
// Con terminales (como el tablero real): el mando completo viene de fábrica
// por las borneras X1/X2/X3. Con «--banana», los bornes banana con los cables
// del ejemplo ya tendidos.
const CABLEADO = process.argv.includes("--banana") ? "banana" : "terminales";
const kit = ctx.window.JwsimLab.compose("presion-constante", { cableado: CABLEADO });

// Cables banana: + de la barra de 24 V (rojo), 0 V (azul), entradas (naranja), salidas (negro).
const P = "PS1.+V1";
const N = "PS1.-V1";
const banana = [];
const cable = (from, to, color, lab) => banana.push({ from, to, color, ...(lab ? { lab } : {}) });
// Entradas: +24 V a un borne de cada contacto y el otro a su entrada.
const entradas = [
  ["SA1.13", "SA1.14"],
  ["SA1.23", "SA1.24"],
  ["SB1.13", "SB1.14"],
  ["SB2.11", "SB2.12"],
  ["VF1.RC", "VF1.RA"],
  ["VF2.RC", "VF2.RA"],
  ["KM1.13", "KM1.14"],
  ["KM2.13", "KM2.14"],
];
// +24 V en guirnalda: barra → primer contacto → siguiente…
entradas.forEach(([a], k) => cable(k === 0 ? P : entradas[k - 1][0], a, "rojo", k === 0 ? [1, 1] : null));
entradas.forEach(([, b], k) => cable(b, `plc.I0_${k}`, "naranja"));
// Salidas: común de cada relé desde la barra (guirnalda) y la carga a 0 V.
const cargas = ["K1.A1", "K2.A1", "H1.X1", "H2.X1", "H3.X1", "H4.X1", "H5.X1", "H6.X1"];
const retornos = ["K1.A2", "K2.A2", "H1.X2", "H2.X2", "H3.X2", "H4.X2", "H5.X2", "H6.X2"];
cargas.forEach((_, k) => cable(k === 0 ? P : `plc.Q0_${k - 1}.1`, `plc.Q0_${k}.1`, "rojo", k === 0 ? [2, 1] : null));
cargas.forEach((c, k) => cable(`plc.Q0_${k}.2`, c, "negro"));
retornos.forEach((r, k) => cable(k === 0 ? N : retornos[k - 1], r, "azul", k === 0 ? [1, 1] : null));

const spec = {
  $schema: "https://jw-control.github.io/jwplc-sim/schema/jwsim-1.json",
  format: "jwsim",
  version: 1,
  name: "Laboratorio · Módulo de presión constante",
  board: { id: "jwplcbasic", package: { minRef: "v2.1.0-alpha.13" } },
  program: { kind: "arduino", sketch: "./sketch/presion_constante/presion_constante.ino" },
  simulation: { seed: 1, realtimeFactor: 1 },
  scene: {
    devices: JSON.parse(JSON.stringify(kit.devices)),
    wiring: [...JSON.parse(JSON.stringify(kit.wiring)), ...(CABLEADO === "banana" ? banana : [])],
    // Con terminales por canaleta, como el tablero real; en la Planta 3D
    // «Cableado» vuelve a los bornes banana.
    plant3d: { lab: { kind: kit.kind, cableado: CABLEADO } },
  },
};
// Lugar de cada símbolo en el esquema: el del normalizador (que no guarda
// plant3d ni el borne de barra de los cables banana: se copian solo x, y).
const tmp = join(mkdtempSync(join(tmpdir(), "jwsim-lab-")), "n.jwsim");
writeFileSync(OUT, `${JSON.stringify(spec, null, 2)}\n`);
execFileSync(process.execPath, [join(ROOT, "cli", "jwsim-cli.mjs"), "scene", "normalize", OUT, "-o", tmp]);
const norm = JSON.parse(readFileSync(tmp, "utf8"));
for (const d of spec.scene.devices) {
  const n = norm.scene.devices.find((m) => m.id === d.id);
  if (n) Object.assign(d, { x: n.x, y: n.y });
}
writeFileSync(OUT, `${JSON.stringify(spec, null, 2)}\n`);
console.log(`${OUT}: ${CABLEADO}, ${spec.scene.devices.length} equipos, ${spec.scene.wiring.length} cables`);
