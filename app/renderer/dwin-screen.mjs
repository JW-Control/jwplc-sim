// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Vista de la pieza «Pantalla DWIN» (scene/devices/dwin.mjs): carga el paquete
// de pantalla de JW DWIN (lo lee el proceso principal), decodifica sus
// imágenes y dibuja la página que informa la escena (salida `pantalla`) con
// el núcleo de JW DWIN (third_party/jw-dwin-emu). Los toques vuelven a la
// escena como la acción `toque`. La usan el símbolo 2D (scene-symbols.js,
// scene.js) y la Planta 3D (scene3d.js) por window.JwDwinScreen.

import { packageFonts, paintScreen, parseScreenPackage, repeatsWhileHeld, touchAt } from "../../third_party/jw-dwin-emu/index.js";

/** @type {Map<string, { state: "loading" | "ready" | "error", error?: string, pkg?: any, fonts?: Map<number, Uint8Array>, images?: Map<string, ImageBitmap> }>} */
const packages = new Map();
/** Última imagen 2D por paquete: { key, url }. */
const shots = new Map();
let seq = 0;

const b64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

async function load(file) {
  const entry = { state: "loading" };
  packages.set(file, entry);
  try {
    const text = await window.jwsim.dwinPackage(file, window.JwsimProjectFile?.() ?? null);
    const pkg = parseScreenPackage(text);
    const images = new Map();
    await Promise.all(
      Object.entries(pkg.images).map(async ([key, img]) => {
        try {
          images.set(key, await createImageBitmap(new Blob([b64(img.data)], { type: img.mime })));
        } catch {
          // Imagen dañada: no se dibuja.
        }
      }),
    );
    Object.assign(entry, { state: "ready", pkg, fonts: packageFonts(pkg), images });
  } catch (e) {
    Object.assign(entry, { state: "error", error: String(e?.message ?? e) });
  }
  window.dispatchEvent(new CustomEvent("jwdwin-ready", { detail: { file } }));
}

/** Paquete listo, o null (lo empieza a cargar). */
function ready(file) {
  if (!file) return null;
  const e = packages.get(file);
  if (!e) {
    load(file);
    return null;
  }
  return e.state === "ready" ? e : null;
}

function parseView(json) {
  if (!json) return null;
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

/** Dibuja la vista en un lienzo del tamaño que tenga (escala la pantalla). */
function paintInto(canvas, file, json, opts = {}) {
  const e = ready(file);
  const view = parseView(json);
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (!e || !view) {
    ctx.fillStyle = "#0b0d10";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    return false;
  }
  const { width, height } = e.pkg.screen;
  ctx.scale(canvas.width / width, canvas.height / height);
  const page = e.pkg.pages.find((p) => p.id === view.page);
  paintScreen(ctx, page, view, e.pkg.screen, { image: (k) => e.images.get(k) ?? null, fonts: e.fonts }, opts);
  return true;
}

/** Imagen de la pantalla para el símbolo 2D (data URL), o null mientras carga. */
function image(file, json) {
  if (!ready(file) || !json) return null;
  const key = `${file}\n${json}`;
  const hit = shots.get(file);
  if (hit?.key === key) return hit.url;
  const e = packages.get(file);
  const c = document.createElement("canvas");
  c.width = e.pkg.screen.width;
  c.height = e.pkg.screen.height;
  paintInto(c, file, json);
  const url = c.toDataURL("image/jpeg", 0.85);
  shots.set(file, { key, url });
  return url;
}

/** Tamaño de la pantalla del paquete (o 800 × 480 mientras carga). */
function size(file) {
  const e = ready(file);
  return e ? e.pkg.screen : { width: 800, height: 480 };
}

/** Estado del paquete para avisos: "", "Cargando…" o el error. */
function status(file) {
  if (!file) return "Sin paquete de pantalla";
  const e = packages.get(file);
  if (!e) {
    load(file);
    return "Cargando…";
  }
  return e.state === "error" ? e.error : e.state === "loading" ? "Cargando…" : "";
}

// --- teclado de la entrada de dato ---

function askValue(control) {
  return new Promise((done) => {
    const box = document.createElement("div");
    box.setAttribute("role", "dialog");
    box.style.cssText =
      "position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.35)";
    const dots = Number(control.config?.N_Dot) || 0;
    const lim = Number(control.config?.Limits_En) ? ` (${control.config.V_min / 10 ** dots} a ${control.config.V_max / 10 ** dots})` : "";
    box.innerHTML =
      `<form style="background:var(--panel,#fff);color:var(--txt,#111);padding:16px;border-radius:10px;min-width:260px;box-shadow:0 8px 30px rgba(0,0,0,.35);font:14px system-ui,sans-serif;display:flex;flex-direction:column;gap:10px">` +
      `<label>${(control.name || "Entrada de dato").replace(/[<>&]/g, "")}${lim}</label>` +
      `<input type="number" step="${dots ? 1 / 10 ** dots : 1}" style="font-size:18px;padding:6px 8px" required>` +
      `<div style="display:flex;gap:8px;justify-content:flex-end"><button type="button">Cancelar</button><button type="submit">Aceptar</button></div></form>`;
    const input = box.querySelector("input");
    const close = (v) => {
      box.remove();
      done(v);
    };
    box.querySelector("button[type=button]").addEventListener("click", () => close(undefined));
    box.addEventListener("keydown", (e) => e.key === "Escape" && close(undefined));
    box.querySelector("form").addEventListener("submit", (e) => {
      e.preventDefault();
      close(Number(input.value));
    });
    document.body.appendChild(box);
    input.focus();
  });
}

/**
 * Toque en (x, y) de la pantalla (píxeles del paquete). `act(value)` manda la
 * acción `toque` a la escena. Con un ajuste que repite, sigue mientras el
 * puntero esté presionado. Devuelve el nombre del control tocado, o "".
 */
async function touch(file, json, x, y, act) {
  const e = ready(file);
  const view = parseView(json);
  if (!e || !view) return "";
  const page = e.pkg.pages.find((p) => p.id === view.page);
  const i = touchAt(page, x, y);
  if (i < 0) return "";
  const c = page.controls[i];
  const send = (value) => act(`${++seq}:${view.page}:${i}${value === undefined ? "" : `:${value}`}`);
  if (c.kind === "data_input") {
    const v = await askValue(c);
    if (v !== undefined && Number.isFinite(v)) send(v);
    return c.name;
  }
  send();
  if (repeatsWhileHeld(c)) {
    let timer = setTimeout(function tick() {
      send();
      timer = setTimeout(tick, 120);
    }, 450);
    const stop = () => {
      clearTimeout(timer);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  }
  return c.name;
}

window.JwDwinScreen = { image, paintInto, touch, size, status, reload: (file) => packages.delete(file) };
window.dispatchEvent(new CustomEvent("jwdwin-ready", { detail: {} }));
