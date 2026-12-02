// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Placas externas (modo desarrollador). Solo para el desarrollo de JW
// Control: la variable de entorno JWSIM_PLACAS_EXTERNAS lista carpetas
// (separadas por «;») con un placa.json que describe una placa virtual que
// no vive en este repositorio (su board.h/board.cpp, librerías, defines y el
// sketch que la usa). Sin la variable no se carga nada: el instalador
// público no trae placas externas ni sabe de ellas.
//
// placa.json (rutas relativas a su carpeta):
//   { "id", "nombre", "packageBoard": "esp32", "simBoardDir": "placa",
//     "sketch": "../../MiSketch", "libraries": [...], "defines": [...] }
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

export function externalBoards(env = process.env) {
  const list = (env.JWSIM_PLACAS_EXTERNAS ?? "").split(";").map((s) => s.trim()).filter(Boolean);
  const out = [];
  for (const dir of list) {
    const file = join(dir, "placa.json");
    if (!existsSync(file)) continue;
    try {
      const cfg = JSON.parse(readFileSync(file, "utf8"));
      out.push({
        id: cfg.id,
        nombre: cfg.nombre ?? cfg.id,
        sketch: resolve(dir, cfg.sketch),
        options: {
          board: cfg.packageBoard,
          simBoardDir: resolve(dir, cfg.simBoardDir),
          libraries: (cfg.libraries ?? []).map((d) => resolve(dir, d)),
          defines: cfg.defines ?? [],
        },
      });
    } catch {
      // placa.json inválido: se ignora (el modo desarrollador no debe romper la app)
    }
  }
  return out;
}

// La placa externa que corresponde a la carpeta del sketch, o null.
export function externalBoardFor(sketchDir, env = process.env) {
  const dir = resolve(sketchDir).toLowerCase();
  return externalBoards(env).find((b) => b.sketch.toLowerCase() === dir) ?? null;
}
