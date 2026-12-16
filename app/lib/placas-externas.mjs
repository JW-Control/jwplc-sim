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
// teclas que no estén se ocultan; sin #tft no se muestra la pantalla de la
// placa). Las entradas I0 van en una tira aparte. Con #dwin [data-dwin=HMI1]
// la pantalla táctil DWIN de la escena se ve en vivo y se toca en ese hueco.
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
//   #dwin [data-dwin=HMI1]                pantalla táctil DWIN de la escena
//                                         (pieza «Pantalla DWIN») en vivo y
//                                         tocable en ese hueco
//   [data-senal=Q0_0|I0_1|…]              recibe data-on="1"/"0" con la señal
//   [data-texto=nombre]                   recibe el valor de esa variable
// "controladores" (opcional): variantes del controlador de la escena (el
// equipo jwsim/jwplc-basic, parámetro «Controlador»), privadas de la placa:
//   { "<nombre>": { "tarjeta": "….svg", "dibujo": "….svg", "tapa": "….png",
//                   "comunes": [[0,1,2,3], [4,5,6,7]], "pt100": 2 } }
// tarjeta y dibujo reemplazan a los de la placa cuando la escena usa esa
// variante; tapa es la imagen de su frente para la puerta del tablero en la
// Planta 3D (el controlador va en la tapa); comunes y pt100: ver
// conVariantes en scene/devices/jwplc-basic.mjs. Se leen de cualquier placa
// externa configurada; sin la variable de entorno solo existe el JWPLC Basic.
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
        controladores: controladores(dir, cfg.controladores),
        buzzer: Number.isInteger(cfg.buzzer) && cfg.buzzer >= 0 && cfg.buzzer < 40 ? cfg.buzzer : null,
      });
    } catch {
      // placa.json inválido: se ignora (el modo desarrollador no debe romper la app)
    }
  }
  return out;
}

function controladores(dir, raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  const file = (v, ext) => (typeof v === "string" && ext.test(v) ? resolve(dir, v) : null);
  for (const [nombre, c] of Object.entries(raw)) {
    if (!c || typeof c !== "object" || !/^[\w .()-]{1,40}$/.test(nombre)) continue;
    const comunes = Array.isArray(c.comunes) ? c.comunes.filter((g) => Array.isArray(g) && g.length && g.every((k) => Number.isInteger(k) && k >= 0 && k < 8)) : [];
    out[nombre] = {
      tarjeta: file(c.tarjeta, /\.svg$/i),
      dibujo: file(c.dibujo, /\.svg$/i),
      tapa: file(c.tapa, /\.png$/i),
      comunes,
      pt100: Number.isInteger(c.pt100) && c.pt100 > 0 && c.pt100 <= 4 ? c.pt100 : 0,
      bornes3d: bornes3d(c.bornes3d),
    };
  }
  return out;
}

// Bornes 3D del controlador en la tapa (opcional): regletas por el canto del
// cuerpo, visto desde el frente (desde afuera de la puerta).
//   { "estado": "estimado", "nota": "…",
//     "regletas": [ { "lado": "arriba" | "abajo" | "izquierda" | "derecha",
//                     "desde_mm": 12.5,  // del borde izquierdo (arriba/abajo) o
//                                         // de arriba (izquierda/derecha) del
//                                         // frente al primer tornillo
//                     "paso_mm": 5.08,
//                     "bornes": ["24VDC", "M0", null] } ] }  // null: sin uso
export function bornes3d(raw) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.regletas)) return null;
  const LADOS = new Set(["arriba", "abajo", "izquierda", "derecha"]);
  const regletas = [];
  for (const r of raw.regletas.slice(0, 16)) {
    if (!r || !LADOS.has(r.lado) || !Array.isArray(r.bornes) || !r.bornes.length || r.bornes.length > 24) continue;
    const desde = Number(r.desde_mm);
    const paso = Number(r.paso_mm ?? 5.08);
    if (!Number.isFinite(desde) || desde < 0 || desde > 200 || !(paso >= 2 && paso <= 15)) continue;
    const bornes = r.bornes.map((b) => (typeof b === "string" && /^[\w.+-]{1,24}$/.test(b) ? b : null));
    regletas.push({ lado: r.lado, desde_mm: desde, paso_mm: paso, bornes });
  }
  if (!regletas.length) return null;
  const txt = (v) => (typeof v === "string" ? v.slice(0, 200) : null);
  return { estado: txt(raw.estado) ?? "estimado", nota: txt(raw.nota), regletas };
}

// Variantes de controlador de todas las placas externas ({ nombre: {...} }).
export function externalControllers(env = process.env) {
  const out = {};
  for (const b of externalBoards(env)) for (const [k, v] of Object.entries(b.controladores)) out[k] ??= v;
  return out;
}

// La placa externa que corresponde a la carpeta del sketch, o null.
export function externalBoardFor(sketchDir, env = process.env) {
  const dir = resolve(sketchDir).toLowerCase();
  return externalBoards(env).find((b) => b.sketch.toLowerCase() === dir) ?? null;
}
