// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Placas externas (modo desarrollador): sin la variable no hay nada; con
// ella se lee placa.json, y "dibujo" es opcional.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

import { externalBoardFor, externalBoards, externalControllers } from "../lib/placas-externas.mjs";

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

test("controladores privados: archivos por tipo, comunes y PT100 validados; nada sin la variable", () => {
  const dir = placa({
    controladores: {
      "Ctl 7P": { tarjeta: "t.svg", dibujo: "d.svg", tapa: "m.png", comunes: [[0, 1], [2, 9]], pt100: 2 },
      "Ctl malo": { tarjeta: "t.png", tapa: "m.svg", pt100: 9 },
      "Malo/..": { tapa: "y.png" },
    },
  });
  const ctl = externalControllers({ JWSIM_PLACAS_EXTERNAS: dir });
  assert.deepEqual(Object.keys(ctl), ["Ctl 7P", "Ctl malo"]);
  assert.equal(ctl["Ctl 7P"].tapa, resolve(dir, "m.png"));
  assert.deepEqual(ctl["Ctl 7P"].comunes, [[0, 1]]);
  assert.equal(ctl["Ctl 7P"].pt100, 2);
  assert.deepEqual([ctl["Ctl malo"].tarjeta, ctl["Ctl malo"].tapa, ctl["Ctl malo"].pt100], [null, null, 0]);
  assert.deepEqual(externalControllers({}), {});
});
