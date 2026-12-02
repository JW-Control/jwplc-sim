// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Espejo del KUKA real: lectura de $AXIS_ACT que el JWPLC imprime por el USB.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { abrirEspejo, parseEjes } from "../../app/lib/kuka-espejo.mjs";

// Línea tal cual la imprimió el JWPLC con el KR C4 de la UPC (01/12/2026).
const REAL = "19:08:49.531 -> Ejes: {E6AXIS: A1 -92.0929794, A2 -88.2626495, A3 87.5974045, A4 -0.944906414, A5 -0.729155, A6 -0.00128599361, E1 0.0, E2 0.0, E3 0.0, E4 0.0, E5 0.0, E6 0.0}";

test("espejo: lee los 6 ejes de un E6AXIS real (con exponentes)", () => {
  assert.deepEqual(parseEjes(REAL), [-92.0929794, -88.2626495, 87.5974045, -0.944906414, -0.729155, -0.00128599361]);
  assert.deepEqual(parseEjes("Ejes: {E6AXIS: A1 5.22445662E-05, A2 -90.0003357, A3 89.9998398, A4 0.00252536, A5 8.71776720E-05, A6 -0.000448879058, E1 0.0}"), [5.22445662e-5, -90.0003357, 89.9998398, 0.00252536, 8.7177672e-5, -0.000448879058]);
  assert.equal(parseEjes("TCP:  {E6POS: X -53.6913, Y 1368.40796, Z 1598.354}"), null, "una posición no son ejes");
  assert.equal(parseEjes("Ejes: "), null, "lectura vacía");
});

test("espejo: arma líneas que llegan en pedazos por el COM", async () => {
  const port = Object.assign(new EventEmitter(), { isOpen: true, close: (cb) => cb() });
  const got = [];
  const e = await abrirEspejo({ path: "COM8", openPort: async () => port, onEjes: (x) => got.push(x), onClose: () => {} });
  port.emit("data", Buffer.from(REAL.slice(0, 40)));
  port.emit("data", Buffer.from(REAL.slice(40) + "\r\nModo: #T1\r\n"));
  assert.equal(got.length, 1);
  assert.equal(got[0][0], -92.0929794);
  await e.close();
});
