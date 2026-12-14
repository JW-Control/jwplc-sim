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
//     "sketch": "../../MiSketch", "libraries": [...], "defines": [...],
//     "dibujo": "escena/maquina.svg", "tarjeta": "escena/tarjeta.svg" }
//
// "tarjeta" (opcional): frente de la placa para la pestaña Placa, en vez del
// JWPLC Basic: un SVG con #tft [data-recorte] y .tecla[data-btn] > rect (las
// teclas que no estén se ocultan). Las entradas I0 van en una tira aparte.
//
// "buzzer" (opcional): GPIO del buzzer de la placa (el JWPLC Basic usa el 26);
// la interfaz hace sonar ese pin y prende el LED BUZ.
//
// "dibujo" (opcional): SVG propio de la placa para las vistas Escena y 3D
// (por ejemplo, la máquina con la placa en su frente). Vive en la carpeta de
// la placa, fuera de este repositorio. La pestaña Placa sigue con el JWPLC
// Basic. Lo que la app lee del dibujo:
//   <svg viewBox data-grid data-nombre>  data-nombre: rótulo en la Escena
//   data-maquina="ancho alto fondo"       en 3D va de pie en el piso como un
//                                         equipo (medidas en m), no en el riel
//   #tft [data-recorte="x y w h"]         pantalla en vivo (recorte opcional
//                                         del canvas de 320×170 de la app)
//   .tecla[data-btn=BTN_…] > rect         teclas (clic = tecla de la placa)
//   [data-senal=Q0_0|I0_1|…]              recibe data-on="1"/"0" con la señal
//   [data-texto=nombre]                   recibe el valor de esa variable
// "frentes" (opcional): imágenes privadas de frentes de equipos para la
// Planta 3D, { "<tipo>": "ruta.png" } (p. ej. "jwplc-laundry"). Se leen de
// cualquier placa externa configurada, no solo de la que corre el sketch;
// sin la variable de entorno, el Sim usa un frente genérico.
//
// Variables: el firmware simulado (la placa) escribe por cualquier UART
// líneas «@escena nombre=valor …»; cada una queda como propiedad CSS
// --nombre en el <svg> (para transform/opacity con calc()) y en data-texto.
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
        dibujo: typeof cfg.dibujo === "string" && cfg.dibujo ? resolve(dir, cfg.dibujo) : null,
        tarjeta: typeof cfg.tarjeta === "string" && cfg.tarjeta ? resolve(dir, cfg.tarjeta) : null,
        frentes: Object.fromEntries(
          Object.entries(cfg.frentes && typeof cfg.frentes === "object" ? cfg.frentes : {})
            .filter(([k, v]) => /^[a-z0-9-]+$/.test(k) && typeof v === "string" && /\.png$/i.test(v))
            .map(([k, v]) => [k, resolve(dir, v)]),
        ),
        buzzer: Number.isInteger(cfg.buzzer) && cfg.buzzer >= 0 && cfg.buzzer < 40 ? cfg.buzzer : null,
      });
    } catch {
      // placa.json inválido: se ignora (el modo desarrollador no debe romper la app)
    }
  }
  return out;
}

// Frente privado de un equipo (PNG) que traiga alguna placa externa, o null.
export function externalFront(tipo, env = process.env) {
  for (const b of externalBoards(env)) if (b.frentes[tipo]) return b.frentes[tipo];
  return null;
}

// La placa externa que corresponde a la carpeta del sketch, o null.
export function externalBoardFor(sketchDir, env = process.env) {
  const dir = resolve(sketchDir).toLowerCase();
  return externalBoards(env).find((b) => b.sketch.toLowerCase() === dir) ?? null;
}
