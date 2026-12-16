// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Trazado de cables del tablero: camino más corto por la red de canaletas,
// ranura de entrada, salida del borne y llenado.
import assert from "node:assert/strict";
import test from "node:test";

import { camino, diametroCable, entrada, esquinas, llenado, ranura, redCanaletas, salidaBorne, tramoRecto } from "../renderer/tablero-ruteo.mjs";

// Peine: tres canaletas horizontales de 30 cm unidas por una vertical a la izquierda.
const PEINE = [
  { id: "H1", x1: 0.04, x2: 0.34, y1: 0.5, y2: 0.5 },
  { id: "H2", x1: 0.04, x2: 0.34, y1: 0.3, y2: 0.3 },
  { id: "H3", x1: 0.04, x2: 0.34, y1: 0.1, y2: 0.1 },
  { id: "V1", x1: 0.02, x2: 0.02, y1: 0.08, y2: 0.52 },
];
const cerca = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b}`);

test("diámetro exterior por sección", () => {
  assert.equal(diametroCable(1.5), 0.0029);
  assert.equal(diametroCable(2.5), 0.0035);
  assert.equal(diametroCable(), 0.0029);
  assert.equal(diametroCable(50), 0.0073);
});

test("en la misma canaleta el camino es recto", () => {
  const red = redCanaletas(PEINE);
  const c = camino(red, entrada(red, 0.1, 0.31), entrada(red, 0.25, 0.29));
  cerca(c.largo, 0.15);
  assert.deepEqual(c.tramos.map((t) => t.id), ["H2"]);
});

test("de una canaleta a otra se pasa por la vertical", () => {
  const red = redCanaletas(PEINE);
  const c = camino(red, entrada(red, 0.1, 0.5), entrada(red, 0.3, 0.1));
  // 6 cm hasta la punta de H1, 2 cm de unión, 40 cm de bajada, 2 cm de unión y 26 cm por H3.
  cerca(c.largo, 0.06 + 0.02 + 0.4 + 0.02 + 0.26);
  assert.deepEqual(c.tramos.map((t) => t.id), ["H1", "V1", "H3"]);
  cerca(c.tramos[1].largo, 0.4);
});

test("canaletas sueltas: no hay camino", () => {
  const red = redCanaletas([PEINE[0], { id: "H9", x1: 0.04, x2: 0.34, y1: 0.1, y2: 0.1 }]);
  assert.equal(camino(red, entrada(red, 0.1, 0.5), entrada(red, 0.1, 0.1)), null);
});

test("la entrada es el punto más cercano de la red", () => {
  const red = redCanaletas(PEINE);
  const e = entrada(red, 0.5, 0.33);
  assert.equal(e.seg.id, "H2");
  cerca(e.x, 0.34);
  cerca(e.d, Math.hypot(0.16, 0.03));
});

test("ranura más cercana", () => {
  cerca(ranura(0.105, 0, 0.02), 0.11);
  cerca(ranura(0.119, 0, 0.02), 0.11);
  cerca(ranura(0.121, 0, 0.02), 0.13);
  assert.equal(ranura(0.123, 0, 0), 0.123);
});

test("el cable sale recto del borne y llega a la ranura", () => {
  const s = salidaBorne({ pos: [0, 0, 0.03], sale: [0, 1, 0], fin: [0.008, 0.06, 0.02], llega: [0, 1, 0], recto: 0.01 });
  assert.deepEqual(s.puntos[0], [0, 0, 0.03]);
  // Primer tramo: recto en la dirección del borne.
  cerca(s.puntos[1][0], 0);
  cerca(s.puntos[1][1], 0.01);
  cerca(s.puntos[1][2], 0.03);
  const fin = s.puntos.at(-1);
  cerca(fin[0], 0.008);
  cerca(fin[1], 0.06);
  cerca(fin[2], 0.02);
  // No retrocede y mide algo más que la recta.
  for (let i = 1; i < s.puntos.length; i++) assert.ok(s.puntos[i][1] >= s.puntos[i - 1][1] - 1e-9);
  assert.ok(s.largo > Math.hypot(0.008, 0.06, 0.01) && s.largo < 0.075);
});

test("llenado por canaleta", () => {
  const d = 0.0029;
  const f = llenado([{ d, tramos: [{ id: "H1" }, { id: "V1" }] }, { d, tramos: [{ id: "H1" }] }], 0.001369);
  assert.equal(f.H1.cables, 2);
  assert.equal(f.V1.cables, 1);
  cerca(f.H1.llenado, (2 * Math.PI * d * d) / 4 / 0.001369);
});

test("tramoRecto: salida y llegada paralelas se desvían con un quiebre a 45°", () => {
  const pts = tramoRecto([0, 0, 0], [0, 1, 0], [0.01, 0.05, 0], [0, 1, 0]);
  assert.deepEqual(pts.at(-1), [0.01, 0.05, 0]);
  // Recto, diagonal a 45° (avanza en y lo mismo que se corre en x) y recto.
  const [a, b] = pts;
  assert.ok(Math.abs(a[0]) < 1e-9);
  assert.ok(Math.abs(b[0] - a[0] - (b[1] - a[1])) < 1e-9);
});

test("tramoRecto: salida de costado dobla a 90° y sigue en la dirección de llegada", () => {
  const pts = tramoRecto([0, 0, 0], [1, 0, 0], [0.02, 0.03, 0], [0, 1, 0]);
  assert.deepEqual(pts[0], [0.02, 0, 0]);
  assert.deepEqual(pts.at(-1), [0.02, 0.03, 0]);
});

test("esquinas: redondea cada quiebre sin pasar la mitad del tramo y conserva las puntas", () => {
  const pts = esquinas([[0, 0, 0], [0, 0.05, 0], [0.05, 0.05, 0]], 0.006);
  assert.deepEqual(pts[0], [0, 0, 0]);
  assert.deepEqual(pts.at(-1), [0.05, 0.05, 0]);
  // Ningún punto se sale del ángulo y el doblez empieza 6 mm antes del quiebre.
  assert.ok(pts.every(([x, y]) => x >= -1e-9 && y <= 0.05 + 1e-9));
  assert.ok(pts.some(([x, y]) => Math.abs(y - 0.044) < 1e-9 && Math.abs(x) < 1e-9));
});
