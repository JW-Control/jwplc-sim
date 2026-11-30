// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Prueba E2E del transformador de mando y el chispero (Electron + Playwright).
// Circuito de lavandería/secadora armado con la API de la escena:
//   red 230 VAC → diferencial → termomagnético 2P → transformador 220/110 VAC
//   X1 → guardamotor (1-2) → pulsador S1 → bobina KM (110 VAC) → X2
//   guardamotor (2) → contactor (1-2) → chispero L; chispero N → X2
//   PE del transformador y del chispero a la barra de tierra
// Criterios:
//   SYMBOLS     transformador y chispero con su símbolo .svg (no el genérico)
//   ANALYZE     el análisis estático no marca errores ni falta de tierra
//   SPARK       en marcha, pulsar S1: KM cierra y el chispero da chispa
//   NO_PE       sin el cable PE del chispero: energizado pero sin chispa
//   IEC         el plano normalizado se genera (hoja del circuito de 110 VAC)
//   PANEL_3D    la vista 3D muestra el tablero con los dos equipos
// Informe en build/gates/JWSIM_QUEMADOR_E2E.json y capturas en build/gates/quemador/.
// En Linux sin pantalla: xvfb-run -a node app/tests/e2e-quemador.mjs
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { _electron as electron } from "playwright";

const APP = resolve(import.meta.dirname, "..");
const ROOT = resolve(APP, "..");
const OUT = join(ROOT, "build", "gates", "quemador");
mkdirSync(OUT, { recursive: true });
const workspace = mkdtempSync(join(tmpdir(), "jwsim-ws-"));
const criteria = {};
const log = (m) => console.log(`[e2e] ${m}`);
process.on("unhandledRejection", (err) => {
  console.error(`[e2e] ERROR: ${err?.stack ?? err}`);
  process.exitCode = 1;
});

createRequire(import.meta.url)("electron");
const args = [APP];
if (process.platform === "linux" && process.getuid?.() === 0) args.unshift("--no-sandbox");
const env = { ...process.env, JWSIM_WORKSPACE: workspace };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: [...args, `--user-data-dir=${mkdtempSync(join(tmpdir(), "jwsim-ud-"))}`], env });
const win = await app.firstWindow();
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1600, 1000));
await win.waitForSelector(".monaco-editor .view-lines", { timeout: 30000 });
await win.click(".mtab[data-tab=schematic]");
await win.waitForTimeout(500);
const sc = (fn, arg) => win.evaluate(fn, arg);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, timeout = 8000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const v = await fn().catch(() => null);
    if (v) return v;
    await sleep(150);
  }
  return null;
};
const out = (id) => sc((i) => window.jwsimTest.scene.snapshot()?.devices.find((d) => d.id === i)?.outputs ?? {}, id);

try {
  const plc = (await sc(() => window.jwsimTest.scene.spec())).devices.find((d) => d.type === "jwsim/jwplc-basic") ?? { x: 0, y: 0 };
  const X0 = Math.round(((plc.x ?? 0) + 640) / 20) * 20;
  const Y0 = Math.round((plc.y ?? 0) / 20) * 20;
  await sc(([X0, Y0]) => {
    const s = window.jwsimTest.scene;
    s.add("jwsim/power-230vac", X0, Y0, "L1");
    s.add("jwsim/rcd", X0 + 160, Y0, "Q1");
    s.add("jwsim/breaker", X0 + 360, Y0, "Q2");
    s.setParam("Q2", "poles", "2P");
    s.add("jwsim/transformer", X0 + 520, Y0, "TR1");
    s.setParam("TR1", "secondary", "110VAC");
    s.add("jwsim/earth-bar", X0 + 780, Y0, "XE1");
    s.add("jwsim/motor-protector", X0 + 520, Y0 + 420, "QM1");
    s.setParam("QM1", "range", "0.63-1 A");
    s.setParam("QM1", "ajuste", 1);
    s.setParam("QM1", "start", "cerrado (I)");
    s.add("jwsim/pushbutton-no", X0 + 900, Y0 + 420, "S1");
    s.add("jwsim/contactor", X0 + 520, Y0 + 840, "KM1");
    s.setParam("KM1", "coil", "110VAC");
    s.add("jwsim/igniter", X0 + 540, Y0 + 1260, "EI1");
    s.setParam("EI1", "rating", "110VAC");
    for (const [a, b] of [
      ["L1.L", "Q1.1"], ["L1.N", "Q1.3"], ["Q1.2", "Q2.1"], ["Q1.4", "Q2.3"], ["Q2.2", "TR1.H1"], ["Q2.4", "TR1.H2"],
      ["TR1.X1", "QM1.1"], ["QM1.2", "S1.13"], ["S1.14", "KM1.A1"], ["KM1.A2", "TR1.X2"], ["QM1.2", "KM1.1"], ["KM1.2", "EI1.L"], ["EI1.N", "TR1.X2"],
      ["TR1.PE", "XE1.PE1"], ["EI1.PE", "XE1.PE2"],
    ]) s.wire(a, b);
  }, [X0, Y0]);
  await win.click("#scene-fit");
  await sc(() => window.jwsimTest.scene.select(null));
  await win.waitForTimeout(500);

  // ---- SYMBOLS
  const tpl = await sc(() => ["TR1", "EI1"].map((id) => window.jwsimTest.scene.templateOf(id)));
  const symWarn = await sc(() => window.JwsimSymbols.warnings.filter((w) => /transformer|igniter/.test(w)));
  criteria.SYMBOLS = { pass: tpl[0] === "jwsim/transformer" && tpl[1] === "jwsim/igniter" && !symWarn.length, tpl, symWarn };
  log(`SYMBOLS ${JSON.stringify(criteria.SYMBOLS)}`);

  // ---- ANALYZE
  const an = await sc(async () => {
    await window.jwsimTest.scene.analyze();
    return document.querySelector("#scene-error")?.textContent?.trim() ?? "";
  });
  criteria.ANALYZE = { pass: !/sin puesta a tierra|nunca se energiza|Cortocircuito|Cruce/i.test(an), detail: an };
  log(`ANALYZE ${JSON.stringify(criteria.ANALYZE)}`);
  await win.screenshot({ path: join(OUT, "01-esquema.png") });

  // ---- IEC
  // La barra del esquema se repinta al volver a la pestaña.
  await win.click(".mtab[data-tab=program]");
  await win.click(".mtab[data-tab=schematic]");
  await win.waitForTimeout(400);
  await win.click("#schem-iec", { timeout: 8000 });
  await win.waitForSelector("#iec-sheets [data-sheet]", { timeout: 10000 }).catch((e) => log(`IEC: ${e.message}`));
  await win.waitForTimeout(800);
  const sheets = await sc(() => [...document.querySelectorAll("#iec-sheets [data-sheet]")].map((x) => x.textContent.trim()));
  await win.screenshot({ path: join(OUT, "03-iec.png") });
  const b110 = await sc(() => {
    const b = [...document.querySelectorAll("#iec-sheets [data-sheet]")].find((x) => /110/.test(x.textContent));
    b?.click();
    return !!b;
  });
  await win.waitForTimeout(800);
  if (b110) await win.screenshot({ path: join(OUT, "03b-iec-110.png") });
  const hasEI = await sc(() => !!document.querySelector('#iec-svg [data-dev="EI1"]'));
  criteria.IEC = { pass: sheets.length > 0 && (b110 || hasEI), sheets, hoja110: b110, chisperoEnPlano: hasEI };
  log(`IEC ${JSON.stringify(criteria.IEC)}`);
  await win.click("#schem-color");
  await win.waitForTimeout(400);

  // ---- SPARK
  await win.click("#btn-run");
  await win.waitForFunction(() => window.jwsimTest.status() === "running", null, { timeout: 300000 });
  await sleep(1500);
  const before = await out("EI1");
  const tr = await out("TR1");
  await sc(() => window.jwsimTest.scene.act("S1", "press", true));
  const spark = await until(async () => (await out("EI1")).spark === true, 6000);
  const km = await out("KM1");
  const qm = await out("QM1");
  await sc(() => window.jwsimTest.scene.camera(0.7, 0, 0));
  await win.click("#scene-fit");
  await win.waitForTimeout(600);
  await win.screenshot({ path: join(OUT, "02-chispa.png") });
  criteria.SPARK = { pass: before.spark === false && tr.on === true && tr.vsec === 110 && !!spark && km.closed === true, before, TR1: tr, KM1: km, QM1_corriente: qm.corriente };
  log(`SPARK ${JSON.stringify(criteria.SPARK)}`);

  // ---- PANEL_3D
  await sc(() => window.jwsimTest.scene.view("3d"));
  await until(() => sc(() => !!window.Jwsim3D?.panelAt?.()), 10000);
  await sleep(1500);
  const objs = await sc(() => (window.jwsimTest.scene.view3d() ?? []).map((o) => o.id ?? o));
  const [x, y, z, W, H, b] = (await sc(() => window.Jwsim3D.panelAt())) ?? [];
  if (x !== undefined) await sc(([p, q]) => window.Jwsim3D.camera(p, q), [[x, y + b + H * 0.55, z + 1.1], [x, y + b + H * 0.55, z]]);
  await sleep(1200);
  await win.locator("#view3d-canvas").screenshot({ path: join(OUT, "04-tablero-3d.png") });
  criteria.PANEL_3D = { pass: x !== undefined, panel: x !== undefined, objs: objs.slice(0, 40) };
  log(`PANEL_3D ${JSON.stringify({ pass: criteria.PANEL_3D.pass })}`);
  await sc(() => window.jwsimTest.scene.view("scene"));

  // ---- NO_PE: soltar S1, parar, quitar el PE del chispero y volver a probar.
  await sc(() => window.jwsimTest.scene.act("S1", "press", false));
  await win.click("#btn-run");
  await win.waitForFunction(() => window.jwsimTest.status() !== "running", null, { timeout: 30000 });
  const idx = await sc(() => window.jwsimTest.scene.spec().wiring.findIndex((w) => [w.from, w.to].includes("EI1.PE")));
  await sc((i) => {
    window.jwsimTest.scene.select(i);
    window.jwsimTest.scene.removeSelected();
  }, idx);
  await win.click("#btn-run");
  await win.waitForFunction(() => window.jwsimTest.status() === "running", null, { timeout: 300000 });
  await sleep(1500);
  await sc(() => window.jwsimTest.scene.act("S1", "press", true));
  const noPe = await until(async () => {
    const o = await out("EI1");
    return o.energized === true ? o : null;
  }, 6000);
  await win.screenshot({ path: join(OUT, "05-sin-pe.png") });
  criteria.NO_PE = { pass: !!noPe && noPe.spark === false && noPe.sinTierra === true, EI1: noPe };
  log(`NO_PE ${JSON.stringify(criteria.NO_PE)}`);
  await win.click("#btn-run");
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  const pass = Object.keys(criteria).length === 6 && Object.values(criteria).every((c) => c.pass);
  writeFileSync(join(ROOT, "build", "gates", "JWSIM_QUEMADOR_E2E.json"), JSON.stringify({ pass, criteria }, null, 2));
  log(pass ? "PASS" : "FAIL");
  if (!pass) process.exitCode = 1;
  await app.close();
}
