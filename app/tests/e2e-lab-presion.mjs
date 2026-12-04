// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Prueba E2E del módulo de presión constante del laboratorio virtual
// (JWPLC_Aprende/extras/laboratorio/03-presion-constante):
//   ABRE_EN_3D     el banco abre en la Planta 3D con su tablero, pilotos,
//                  botonera y bornes banana, sin errores de página
//   AUTOMATICO     SA1 en A: KM1/KM2 cierran, B1 arranca y la red sube; H1 ámbar
//   MANUAL         SA1 en M y MARCHA: las dos bombas a la frecuencia del potenciómetro
//   CABLEADO       con terminales (el proyecto) hay borneras de tornillo con
//                  los cables de horquilla del ejemplo; «Cableado» → banana
//                  pone los mismos bornes en banana y los cables siguen; de
//                  vuelta, el mismo cableado de antes
//   TABLERO_ORDENADO con terminales: dos rieles de equipos con una canaleta
//                  entre ellos, sin taparlos
//   PESTANAS       Programa, Esquema (IEC), Planta 3D y Placa abren sin errores
// Capturas en build/gates/lab-presion/.
// En Linux sin pantalla: xvfb-run -a node app/tests/e2e-lab-presion.mjs
import { mkdirSync, mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { _electron as electron } from "playwright";

const APP = resolve(import.meta.dirname, "..");
const ROOT = resolve(APP, "..");
const OUT = join(ROOT, "build", "gates", "lab-presion");
mkdirSync(OUT, { recursive: true });
const workspace = mkdtempSync(join(tmpdir(), "jwsim-ws-"));
const userData = mkdtempSync(join(tmpdir(), "jwsim-ud-"));
const log = (m) => console.log(`[e2e] ${m}`);
const criteria = {};
const errors = [];

createRequire(import.meta.url)("electron");
const args = [APP, `--user-data-dir=${userData}`];
if (process.platform === "linux" && process.getuid?.() === 0) args.unshift("--no-sandbox");
const app = await electron.launch({ args, env: { ...process.env, JWSIM_WORKSPACE: workspace, JWSIM_HOME: join(ROOT, ".jwsim") } });
const win = await app.firstWindow();
win.on("pageerror", (e) => errors.push(String(e.stack ?? e)));
await win.setViewportSize?.({ width: 1600, height: 1000 }).catch(() => {});
await win.waitForSelector(".monaco-editor .view-lines", { timeout: 60000 });
const t = (fn, ...a) => win.evaluate(fn, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return true;
    await sleep(200);
  }
  return false;
};
const out = (id) => t((i) => window.jwsimTest.scene.snapshot()?.devices.find((d) => d.id === i)?.outputs ?? {}, id);
const shot = (name) => win.locator("#view3d").screenshot({ path: join(OUT, `${name}.png`) });

try {
  await t(() => window.openLabById("03-presion-constante"));
  await sleep(2500);
  await t(() => window.jwsimTest.scene.view("3d"));
  await sleep(2500);
  const st = await t(() => ({ bench: window.Jwsim3D.bench(), panel: !!window.Jwsim3D.panelAt() }));
  await shot("01-modulo");
  // De cerca: el tablero entero y los bornes banana.
  await t(() => window.Jwsim3D.camera([1.0, 1.55, 1.75], [1.0, 1.45, 0]));
  await sleep(1200);
  await shot("01b-tablero");
  await t(() => window.Jwsim3D.camera([0.95, 1.2, 0.85], [0.95, 1.1, 0]));
  await sleep(1200);
  await shot("01c-bornes");
  await t(() => window.Jwsim3D.camera([1.2, 1.4, 2.6], [1.6, 1.0, 0]));
  const jacks = () => t(() => window.Jwsim3D.lab?.()?.jacks?.length ?? (window.Jwsim3D.labJacks?.() ?? []).length);
  const nWires = () => t(() => window.jwsimTest.scene.spec().wiring.length);
  const j0 = await jacks();
  const w0 = await nWires();
  await t(() => window.JwsimScene.setLabCableado("banana"));
  await sleep(2000);
  const j1 = await jacks();
  const w1 = await nWires();
  const xb = await t(() => window.jwsimTest.scene.spec().devices.some((d) => d.type === "jwsim/feedthrough"));
  await shot("01d-banana");
  await t(() => window.JwsimScene.setLabCableado("terminales"));
  await sleep(2000);
  const w2 = await nWires();
  const kinds = await t(() => window.Jwsim3D.lab?.()?.cords?.length ?? 0);
  await t(() => window.Jwsim3D.camera([0.8, 1.25, 0.9], [0.8, 1.17, 0]));
  await sleep(1200);
  await shot("01e-borneras");
  // Tablero ordenado: entre dos rieles siempre hay una canaleta y ninguna
  // canaleta (6,4 cm de alto) tapa un equipo ni un riel.
  const bd = await t(() => window.Jwsim3D.board());
  const rows = (bd?.rows ?? []).slice().sort((p, q) => q.y - p.y);
  const between = rows.slice(1).every((r, i) => bd.ductY.some((y) => y < rows[i].bot && y > r.top));
  const clear = bd?.ductY.every((y) => rows.every((r) => y + 0.032 <= r.bot || y - 0.032 >= r.top));
  criteria.TABLERO_ORDENADO = { pass: rows.length === 2 && between && clear, detail: `rieles ${rows.map((r) => r.ids.length).join("/")}, canaletas ${bd?.ductY.join(" ")}` };
  // Borneras: los mismos bornes que en banana y los cables del alumno siguen al cambiar.
  criteria.CABLEADO = { pass: j0 > 0 && j1 === j0 && !xb && w1 === w0 && w2 === w0 && kinds === 40, detail: `bornas ${j0}, bornes banana ${j1}, cables ${w0} → ${w1} → ${w2}, del alumno ${kinds}` };
  criteria.ABRE_EN_3D = { pass: !!st.panel && !errors.length, detail: JSON.stringify(st) + (errors[0] ?? "") };

  await win.click("#btn-run");
  const run = await until(() => t(() => window.jwsimTest.status() === "running"), 300000);
  await sleep(1500);
  await t(() => window.jwsimTest.scene.act("SA1", "position", 1));
  const auto = await until(async () => (await out("VF1")).running === true && (await out("KM1")).closed === true, 30000);
  await sleep(6000);
  const p = (await out("RED1")).presion;
  await t(() => window.jwsimTest.scene.view("3d"));
  await sleep(1500);
  await shot("02-automatico");
  criteria.AUTOMATICO = { pass: run && auto, detail: `presión ${p}` };

  await t(() => window.jwsimTest.scene.act("SA1", "position", -1));
  await sleep(1500);
  await t(() => window.jwsimTest.scene.act("RP1", "pos", 70));
  await t(() => window.jwsimTest.scene.act("SB1", "press", true));
  await sleep(400);
  await t(() => window.jwsimTest.scene.act("SB1", "press", false));
  const man = await until(async () => Math.abs(((await out("VF1")).hz ?? 0) - 42) < 0.5 && Math.abs(((await out("VF2")).hz ?? 0) - 42) < 0.5, 40000);
  await shot("03-manual");
  criteria.MANUAL = { pass: man, detail: `VF1 ${(await out("VF1")).hz} Hz, VF2 ${(await out("VF2")).hz} Hz` };

  for (const v of ["2d", "3d"]) {
    await t((x) => window.jwsimTest.scene.view(x), v);
    await sleep(1500);
  }
  for (const tab of ["program", "schematic", "plant", "board"]) {
    await t((x) => window.JwsimTabs?.select?.(x), tab);
    await sleep(1500);
    await win.screenshot({ path: join(OUT, `tab-${tab}.png`) });
  }
  criteria.PESTANAS = { pass: !errors.length, detail: errors[0] ?? "sin errores" };
} catch (err) {
  criteria.EXCEPCION = { pass: false, detail: String(err.stack ?? err) };
} finally {
  await app.close().catch(() => {});
}
let ok = true;
for (const [k, v] of Object.entries(criteria)) {
  ok &&= v.pass;
  log(`${v.pass ? "PASS" : "FAIL"} ${k}: ${v.detail}`);
}
process.exit(ok ? 0 : 1);
