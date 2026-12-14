// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Placas externas (modo desarrollador): sin la variable no hay nada; con
// ella se lee placa.json, y "dibujo" es opcional.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

import { externalBoardFor, externalBoards, externalFront } from "../lib/placas-externas.mjs";

function placa(cfg) {
  const dir = mkdtempSync(join(tmpdir(), "jwsim-placa-"));
  mkdirSync(join(dir, "sk"));
  writeFileSync(join(dir, "placa.json"), JSON.stringify({ id: "x", packageBoard: "esp32", simBoardDir: "p", sketch: "sk", ...cfg }));
  return dir;
}

test("sin JWSIM_PLACAS_EXTERNAS no se carga nada", () => {
  assert.deepEqual(externalBoards({}), []);
});

test("dibujo opcional, con ruta relativa a la carpeta de la placa", () => {
  const con = placa({ nombre: "Con dibujo", dibujo: "escena/maquina.svg" });
  const sin = placa({ nombre: "Sin dibujo" });
  const env = { JWSIM_PLACAS_EXTERNAS: `${con};${sin}` };
  const [a, b] = externalBoards(env);
  assert.equal(a.dibujo, resolve(con, "escena/maquina.svg"));
  assert.equal(b.dibujo, null);
  assert.equal(externalBoardFor(join(con, "sk"), env)?.nombre, "Con dibujo");
});

test("frentes privados: solo PNG, de cualquier placa configurada y nada sin la variable", () => {
  const dir = placa({ frentes: { "jwplc-laundry": "escena/mascara.png", "otro": "x.svg", "Malo/..": "y.png" } });
  const env = { JWSIM_PLACAS_EXTERNAS: dir };
  assert.equal(externalFront("jwplc-laundry", env), resolve(dir, "escena/mascara.png"));
  assert.equal(externalFront("otro", env), null);
  assert.equal(externalFront("jwplc-laundry", {}), null);
});
