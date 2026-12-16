// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Biblioteca de piezas JW Panel: lectura de la carpeta (sin ella no hay nada,
// y nada se lee fuera de ella) y elección de ficha y bornes por equipo.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { carpetaBiblioteca, leerBiblioteca } from "../lib/biblioteca.mjs";
import { bornesPara, cajaDe, piezaPara } from "../renderer/biblioteca-piezas.mjs";

const GLB = Buffer.concat([Buffer.from("glTF"), Buffer.alloc(16)]);
const pieza = (id, tipo, extra = {}) => ({ esquema: "jwpanel-pieza/2", id, tipo, medidas_mm: { ancho: 36, alto: 80, fondo: 70 }, modelo: { glb: `modelos/${id}.glb` }, bornes: [], ...extra });
function carpeta(piezas, indice = {}) {
  const dir = mkdtempSync(join(tmpdir(), "jwsim-bib-"));
  mkdirSync(join(dir, "piezas"));
  mkdirSync(join(dir, "modelos"));
  for (const p of piezas) {
    writeFileSync(join(dir, "piezas", `${p.id}.json`), JSON.stringify(p));
    if (p.modelo?.glb?.startsWith("modelos/")) writeFileSync(join(dir, p.modelo.glb), GLB);
  }
  writeFileSync(join(dir, "indice.json"), JSON.stringify({ esquema: "jwpanel-indice/2", version: "9.9", piezas: piezas.map((p) => ({ id: p.id, ficha: `piezas/${p.id}.json` })), ...indice }));
  return dir;
}

test("sin carpeta de biblioteca no se carga nada", () => {
  assert.equal(carpetaBiblioteca({}), null);
  assert.equal(carpetaBiblioteca({ JWSIM_BIBLIOTECA: join(tmpdir(), "no-existe-jwsim") }), null);
  assert.equal(leerBiblioteca(null), null);
});

test("lee fichas y modelos; JWSIM_BIBLIOTECA manda sobre JWSIM_HOME", () => {
  const dir = carpeta([pieza("a", "breaker"), pieza("b", "rcd")]);
  assert.equal(carpetaBiblioteca({ JWSIM_BIBLIOTECA: dir, JWSIM_HOME: tmpdir() }), dir);
  const lib = leerBiblioteca(dir);
  assert.equal(lib.version, "9.9");
  assert.deepEqual(lib.piezas.map((p) => p.id), ["a", "b"]);
  assert.equal(Buffer.from(lib.modelos["modelos/a.glb"], "base64").subarray(0, 4).toString(), "glTF");
  assert.deepEqual(lib.avisos, []);
});

test("una ficha que apunta fuera de la carpeta se salta y queda anotada", () => {
  const dir = carpeta([pieza("a", "breaker"), pieza("mala", "breaker", { modelo: { glb: "../../etc/passwd" } })]);
  const lib = leerBiblioteca(dir);
  assert.deepEqual(lib.piezas.map((p) => p.id), ["a"]);
  assert.equal(lib.avisos.length, 1);
  assert.match(lib.avisos[0], /^mala:/);
});

test("un índice de otro formato no se usa", () => {
  const dir = carpeta([pieza("a", "breaker")], { esquema: "otro/1" });
  assert.equal(leerBiblioteca(dir), null);
});

const FICHAS = [
  pieza("tm-2p-c16", "breaker", { electrico: { polos: 2, in_a: 16, curva: "C" }, bornes: [{ nombre: "1", pos_mm: [-9, 39, 21], dir: [0, -1, 0] }, { nombre: "2", pos_mm: [-9, -39, 21], dir: [0, 1, 0] }, { nombre: "4", pos_mm: [9, -39, 21], dir: [0, 1, 0] }] }),
  pieza("tm-2p-c4", "breaker", { electrico: { polos: 2, in_a: 4, curva: "C" } }),
  pieza("km", "contactor", { bornes: [{ nombre: "1L1", pos_mm: [-16.5, 37.5, 43], dir: [0, -1, 0] }, { nombre: "13NO", pos_mm: [16.5, 37.5, 43], dir: [0, -1, 0] }, { nombre: "14NO", pos_mm: [16.5, -37.5, 43], dir: [0, 1, 0] }, { nombre: "A1", pos_mm: [-17, 37.5, 22], dir: [0, -1, 0] }] }),
  pieza("fuente", "power-24vdc", { electrico: { salida_a: 1 }, bornes: [{ nombre: "+V", pos_mm: [-5, 45, 92], dir: [0, -1, 0] }] }),
];

test("elige la ficha del mismo cuerpo y, si hay, del mismo calibre", () => {
  assert.equal(piezaPara({ type: "jwsim/breaker", params: { poles: "2P", In: "4", curve: "C" } }, FICHAS).id, "tm-2p-c4");
  assert.equal(piezaPara({ type: "jwsim/breaker", params: { poles: "2P", In: "16" } }, FICHAS).id, "tm-2p-c16");
  // Otro calibre de la misma serie: mismo cuerpo.
  assert.ok(piezaPara({ type: "jwsim/breaker", params: { poles: "2P", In: "10" } }, FICHAS));
  // Otro número de polos: no hay ficha, va el genérico.
  assert.equal(piezaPara({ type: "jwsim/breaker", params: { poles: "3P" } }, FICHAS), null);
  assert.equal(piezaPara({ type: "jwsim/power-24vdc", params: { model: "MDR-60" } }, FICHAS), null);
  assert.equal(piezaPara({ type: "jwsim/power-24vdc", params: { model: "MDR-20" } }, FICHAS).id, "fuente");
  assert.equal(piezaPara({ type: "jwsim/contactor", conTermico: true }, FICHAS), null);
  assert.equal(piezaPara({ type: "jwsim/relay" }, FICHAS), null);
  assert.equal(piezaPara({ type: "jwsim/relay", params: { pieza: "km" } }, FICHAS).id, "km");
  assert.equal(piezaPara({ type: "jwsim/breaker" }, []), null);
});

test("los bornes del Sim se buscan por nombre, por comienzo o por tabla", () => {
  const km = bornesPara({ type: "jwsim/contactor" }, FICHAS[2], ["1", "13", "14", "A1", "99"]);
  assert.deepEqual(Object.keys(km), ["1", "13", "14", "A1"]);
  assert.equal(km["1"].nombre, "1L1");
  assert.equal(km["13"].nombre, "13NO");
  assert.deepEqual(km["13"].pos, [0.0165, 0.0375, 0.043]);
  assert.equal(km["13"].arriba, true);
  assert.equal(km["14"].arriba, false);
  // «1» no debe tomar «13NO» ni «14NO».
  assert.equal(bornesPara({ type: "jwsim/contactor" }, { bornes: FICHAS[2].bornes.slice(1) }, ["1"])["1"], undefined);
  assert.equal(bornesPara({ type: "jwsim/power-230vac" }, FICHAS[0], ["L", "N"]).N.nombre, "4");
  assert.equal(bornesPara({ type: "jwsim/power-24vdc" }, FICHAS[3], ["+V2"])["+V2"].nombre, "+V");
});

test("la caja sale de la envolvente estática", () => {
  assert.deepEqual(cajaDe({ envolvente_mm: { estatica: { min: [-18, -40, 0], max: [18, 46, 73] } } }), { w: 0.036, h: 0.086, d: 0.073, cx: 0, cy: 0.003 });
  assert.deepEqual(cajaDe(FICHAS[0]), { w: 0.036, h: 0.08, d: 0.07, cx: 0, cy: 0 });
});
