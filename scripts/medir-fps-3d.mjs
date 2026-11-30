// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Mide los FPS de la Planta 3D en ESTA PC (no sirve en la nube: allí el GL es
// por software). Abre la app, recorre las tres arquitecturas y mide con
// sombras del sol y en modo Presentación; dice si la calidad se bajó sola.
// Uso (Windows): node scripts/medir-fps-3d.mjs
import { mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const APP = join(ROOT, "app");
const req = createRequire(join(APP, "package.json"));
const { _electron: electron } = req("playwright");
req("electron");
const args = [APP, `--user-data-dir=${mkdtempSync(join(tmpdir(), "jwsim-fps-"))}`];
if (process.platform === "linux" && process.getuid?.() === 0) args.unshift("--no-sandbox");
const app = await electron.launch({ args, env: { ...process.env, JWSIM_WORKSPACE: mkdtempSync(join(tmpdir(), "jwsim-ws-")), JWSIM_HOME: join(ROOT, ".jwsim") } });
const win = await app.firstWindow();
// Ventana real maximizada (sin emular un viewport): mide con la resolución y la
// escala de pantalla del equipo, como la ve el usuario.
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.maximize()).catch(() => {});
await win.waitForSelector(".monaco-editor .view-lines", { timeout: 90000 });
await win.waitForFunction(() => window.jwsimTest.archs().length > 0, null, { timeout: 30000 });
const t = (fn, ...a) => win.evaluate(fn, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fps = async (n = 5) => {
  const xs = [];
  for (let i = 0; i < n; i++) {
    await sleep(1000);
    xs.push(await t(() => window.Jwsim3D.fps()));
  }
  return Math.round(xs.reduce((a, b) => a + b, 0) / xs.length);
};
const rows = [];
for (const id of ["01-bombeo-edificio", "02-montacargas", "03-tratamiento-agua"]) {
  await t((i) => window.jwsimTest.pickArch(i), id);
  await sleep(2500);
  await t(() => window.jwsimTest.scene.view("3d"));
  await sleep(4000);
  const vista = await fps();
  const info = await t(() => ({ baja: window.Jwsim3D.lowQuality(), sombras: !!window.Jwsim3D.shadowInfo?.().on }));
  await t(() => window.Jwsim3D.showcase(true));
  const presentacion = await fps();
  await t(() => window.Jwsim3D.showcase(false));
  rows.push({ planta: id, fps_vista: vista, fps_presentacion: presentacion, calidad_reducida: info.baja, sombras_activas: info.sombras });
}
const gpu = await t(() => {
  const gl = document.createElement("canvas").getContext("webgl");
  const ext = gl?.getExtension("WEBGL_debug_renderer_info");
  return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "desconocida";
});
const pantalla = await t(() => `${innerWidth}x${innerHeight} a escala ${devicePixelRatio}`);
await app.close().catch(() => {});
console.log(`GPU: ${gpu}`);
console.log(`Ventana: ${pantalla}`);
console.table(rows);
console.log(`JWSIM_FPS_3D=${JSON.stringify(rows)}`);
process.exit(0);
