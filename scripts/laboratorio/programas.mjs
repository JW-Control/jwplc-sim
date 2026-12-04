#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Programas en Ladder de los bancos del laboratorio virtual
// (JWPLC_Aprende/extras/laboratorio/<id>/programa/LD), con el mismo
// generador que la ruta IEC (scripts/iec/proyecto.mjs): proyectos del
// OpenPLC Editor que el Sim compila con su cadena.
//
//   node scripts/laboratorio/programas.mjs
//
// En OpenPLC el JWPLC Basic expone solo sus 8 entradas (%IX0.0-0.7) y 8
// salidas (%QX0.0-0.7); las teclas del frente no tienen dirección IEC. Por
// eso el banco electroneumático usa los cilindros A, B y C con la botonera
// (marcha y paro) y deja el D libre.
import { join, resolve } from "node:path";

import { ldProgram, writeProject } from "../iec/proyecto.mjs";

const LAB = resolve(import.meta.dirname, "..", "..", "JWPLC_Aprende", "extras", "laboratorio");
const K8 = [0, 1, 2, 3, 4, 5, 6, 7];

// ---------------------------------------------------------------- 01 · Tablero de mando
// Prueba de E/S: cada salida sigue a su entrada (Q0.k = I0.k).
const tablero = {
  vars: [
    ...K8.map((k) => ({ name: `E${k}`, type: "BOOL", at: `%IX0.${k}`, doc: `entrada I0.${k}` })),
    ...K8.map((k) => ({ name: `S${k}`, type: "BOOL", at: `%QX0.${k}`, doc: `salida Q0.${k}` })),
  ],
  rungs: K8.map((k) => ({ comment: `Q0.${k} sigue a I0.${k}`, elements: [`E${k}`, `=S${k}`] })),
};

// ---------------------------------------------------------------- 02 · Banco electroneumático
// Secuencia A+ B+ C+ C- B- A- por etapas (un bit por etapa, como la lección
// IEC 09): X0 reposo, X1 A+, X2 B+, X3 C+, X4 C-, X5 B-, X6 A-. Cada etapa da
// tensión a su bobina hasta que llega su final de carrera. Marcha arranca un
// ciclo con los tres cilindros adentro; paro (NC) vuelve al reposo y retrae.
const neumatico = {
  vars: [
    { name: "A0", type: "BOOL", at: "%IX0.0", doc: "a0, cilindro A adentro" },
    { name: "A1", type: "BOOL", at: "%IX0.1", doc: "a1, cilindro A afuera" },
    { name: "B0", type: "BOOL", at: "%IX0.2", doc: "b0, cilindro B adentro" },
    { name: "B1", type: "BOOL", at: "%IX0.3", doc: "b1, cilindro B afuera" },
    { name: "C0", type: "BOOL", at: "%IX0.4", doc: "c0, cilindro C adentro" },
    { name: "C1", type: "BOOL", at: "%IX0.5", doc: "c1, cilindro C afuera" },
    { name: "MARCHA", type: "BOOL", at: "%IX0.6", doc: "SB1, pulsador NA" },
    { name: "PARO", type: "BOOL", at: "%IX0.7", doc: "SB2, pulsador NC: activa en reposo" },
    { name: "A_MAS", type: "BOOL", at: "%QX0.0", doc: "bobina A+ (Y1)" },
    { name: "A_MENOS", type: "BOOL", at: "%QX0.1", doc: "bobina A- (Y1)" },
    { name: "B_MAS", type: "BOOL", at: "%QX0.2", doc: "bobina B+ (Y2)" },
    { name: "B_MENOS", type: "BOOL", at: "%QX0.3", doc: "bobina B- (Y2)" },
    { name: "C_MAS", type: "BOOL", at: "%QX0.4", doc: "bobina C+ (Y3)" },
    { name: "C_MENOS", type: "BOOL", at: "%QX0.5", doc: "bobina C- (Y3)" },
    { name: "PILOTO", type: "BOOL", at: "%QX0.6", doc: "H1, ciclo en marcha" },
    { name: "ARRANQUE", type: "BOOL", doc: "solo en la primera vuelta" },
    { name: "INICIADO", type: "BOOL" },
    { name: "DETENER", type: "BOOL", doc: "paro pulsado" },
    ...[0, 1, 2, 3, 4, 5, 6].map((k) => ({ name: `X${k}`, type: "BOOL", doc: ["etapa reposo", "etapa A+", "etapa B+", "etapa C+", "etapa C-", "etapa B-", "etapa A-"][k] })),
    ...[0, 1, 2, 3, 4, 5, 6].map((k) => ({ name: `T${k}`, type: "BOOL", doc: `transición de X${k}` })),
  ],
  rungs: [
    { comment: "Arranque: solo en la primera vuelta", elements: ["!INICIADO", "=ARRANQUE"] },
    { comment: "", elements: ["ARRANQUE", "S=INICIADO"] },
    { comment: "Paro (SB2 es NC: al pulsarlo se abre)", elements: ["!PARO", "=DETENER"] },
    { comment: "T0: marcha con los tres cilindros adentro", elements: ["X0", "MARCHA", "A0", "B0", "C0", "PARO", "=T0"] },
    { comment: "T1: A llegó afuera (a1)", elements: ["X1", "A1", "=T1"] },
    { comment: "T2: B llegó afuera (b1)", elements: ["X2", "B1", "=T2"] },
    { comment: "T3: C llegó afuera (c1)", elements: ["X3", "C1", "=T3"] },
    { comment: "T4: C llegó adentro (c0)", elements: ["X4", "C0", "=T4"] },
    { comment: "T5: B llegó adentro (b0)", elements: ["X5", "B0", "=T5"] },
    { comment: "T6: A llegó adentro (a0): fin del ciclo", elements: ["X6", "A0", "=T6"] },
    { comment: "Etapa reposo (al encender, al terminar el ciclo o con paro)", elements: ["X0", "!T0", "=X0"], branches: [{ at: 0, elements: ["T6"] }, { at: 0, elements: ["ARRANQUE"] }, { at: 0, elements: ["DETENER"] }] },
    { comment: "Etapa A+", elements: ["X1", "!T1", "!DETENER", "=X1"], branches: [{ at: 0, elements: ["T0"] }] },
    { comment: "Etapa B+", elements: ["X2", "!T2", "!DETENER", "=X2"], branches: [{ at: 0, elements: ["T1"] }] },
    { comment: "Etapa C+", elements: ["X3", "!T3", "!DETENER", "=X3"], branches: [{ at: 0, elements: ["T2"] }] },
    { comment: "Etapa C-", elements: ["X4", "!T4", "!DETENER", "=X4"], branches: [{ at: 0, elements: ["T3"] }] },
    { comment: "Etapa B-", elements: ["X5", "!T5", "!DETENER", "=X5"], branches: [{ at: 0, elements: ["T4"] }] },
    { comment: "Etapa A-", elements: ["X6", "!T6", "!DETENER", "=X6"], branches: [{ at: 0, elements: ["T5"] }] },
    { comment: "Bobina A+", elements: ["X1", "=A_MAS"] },
    { comment: "Bobina B+", elements: ["X2", "=B_MAS"] },
    { comment: "Bobina C+", elements: ["X3", "=C_MAS"] },
    { comment: "Bobina C-: en su etapa o con paro (retrae)", elements: ["X4", "=C_MENOS"], branches: [{ at: 0, elements: ["DETENER"] }] },
    { comment: "Bobina B-: en su etapa o con paro", elements: ["X5", "=B_MENOS"], branches: [{ at: 0, elements: ["DETENER"] }] },
    { comment: "Bobina A-: en su etapa o con paro", elements: ["X6", "=A_MENOS"], branches: [{ at: 0, elements: ["DETENER"] }] },
    { comment: "Piloto: ciclo en marcha", elements: ["!X0", "=PILOTO"] },
  ],
};

for (const [id, name, p] of [
  ["01-tablero-mando", "tablero_mando_ld", tablero],
  ["02-electroneumatico", "electroneumatico_ld", neumatico],
]) {
  const dir = join(LAB, id, "programa", "LD");
  writeProject(dir, { name, lang: "ld", program: await ldProgram({ vars: p.vars, rungs: p.rungs }) });
  console.log(`[laboratorio] ${id}: ${p.rungs.length} peldaños -> ${dir}`);
}
