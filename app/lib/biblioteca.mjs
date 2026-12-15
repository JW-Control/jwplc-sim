// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Biblioteca de piezas JW Panel (formato jwpanel-indice/2 y jwpanel-pieza/2):
// fichas .json con medidas, bornes y montaje de cada pieza, y su modelo .glb.
// La biblioteca NO viene con el Sim: es una carpeta aparte que se descarga.
// Sin ella el tablero 3D usa los modelos genéricos de siempre.
//
// Dónde se busca, en este orden:
//   1. la variable de entorno JWSIM_BIBLIOTECA (carpeta con indice.json);
//   2. la carpeta «biblioteca» dentro de JWSIM_HOME.
//
// Lo que se lee de la carpeta es dato, no código: cada ruta del índice debe
// quedar dentro de la carpeta y cada archivo tiene un tamaño máximo.
import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";

const MAX_FICHA = 512 * 1024;
const MAX_GLB = 4 * 1024 * 1024;
const MAX_PIEZAS = 2000;

/** Carpeta de la biblioteca instalada, o null. */
export function carpetaBiblioteca(env = process.env) {
  const cand = [env.JWSIM_BIBLIOTECA, env.JWSIM_HOME ? join(env.JWSIM_HOME, "biblioteca") : null];
  for (const c of cand) {
    const dir = typeof c === "string" && c.trim() ? resolve(c.trim()) : null;
    if (dir && existsSync(join(dir, "indice.json"))) return dir;
  }
  return null;
}

/** Ruta del índice llevada a la carpeta; null si se sale de ella. */
function dentro(dir, rel) {
  if (typeof rel !== "string" || !rel || isAbsolute(rel)) return null;
  const abs = resolve(dir, rel);
  const r = relative(dir, abs);
  return r && !r.startsWith("..") && !isAbsolute(r) ? abs : null;
}

function leer(file, max) {
  if (!file || !existsSync(file)) return null;
  const st = statSync(file);
  return st.isFile() && st.size <= max ? readFileSync(file) : null;
}

/**
 * Lee la biblioteca: { dir, version, nota, piezas: [ficha…], modelos:
 * { "modelos/x.glb": base64 }, avisos: [texto…] }. null si no hay carpeta o
 * el índice no es de este formato. Una pieza con la ficha o el modelo mal se
 * salta y queda anotada en avisos; no detiene a las demás.
 */
export function leerBiblioteca(dir) {
  if (!dir) return null;
  let indice;
  try {
    indice = JSON.parse(readFileSync(join(dir, "indice.json"), "utf8"));
  } catch {
    return null;
  }
  if (!String(indice?.esquema ?? "").startsWith("jwpanel-indice/2") || !Array.isArray(indice.piezas)) return null;
  const piezas = [];
  const modelos = {};
  const avisos = [];
  for (const e of indice.piezas.slice(0, MAX_PIEZAS)) {
    const id = String(e?.id ?? "");
    try {
      const raw = leer(dentro(dir, e?.ficha), MAX_FICHA);
      if (!raw) throw new Error("no se encuentra la ficha");
      const ficha = JSON.parse(raw.toString("utf8"));
      if (!String(ficha?.esquema ?? "").startsWith("jwpanel-pieza/2")) throw new Error("la ficha no es jwpanel-pieza/2");
      if (ficha.id !== id) throw new Error("el id de la ficha no coincide con el índice");
      const glb = ficha.modelo?.glb;
      if (glb && !(glb in modelos)) {
        const bin = leer(dentro(dir, glb), MAX_GLB);
        if (!bin) throw new Error(`no se encuentra el modelo ${glb}`);
        if (bin.subarray(0, 4).toString("latin1") !== "glTF") throw new Error(`${glb} no es un .glb`);
        modelos[glb] = bin.toString("base64");
      }
      piezas.push(ficha);
    } catch (err) {
      avisos.push(`${id || "(sin id)"}: ${err?.message ?? err}`);
    }
  }
  return { dir, version: String(indice.version ?? ""), nota: String(indice.nota ?? ""), piezas, modelos, avisos };
}
