// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Prueba E2E del robot KUKA KR 60-3 (arquitectura 05, Electron + Playwright):
//   ARCH_OPEN    la arquitectura 05 abre con el robot R1 y la placa
//   ONLINE       compila y corre: el JWPLC se conecta al KR C4 (KUKAVARPROXY) y enciende H1
//   PALLET       con S1 el robot toma cajas de la cinta y las deja en el pallet
//   MOVES_3D     la Planta 3D muestra el robot y sus ejes cambian mientras trabaja
//   POINT        en punto a punto (SA1 = 1), S1 recorre el cuadrado y termina en X 900, Y -300
//   SYMBOL       el esquema dibuja el robot con su símbolo propio
// Informe en build/gates/JWSIM_KUKA_E2E.json y capturas en build/gates/kuka/.
// En Linux sin pantalla: xvfb-run -a node app/tests/e2e-kuka.mjs
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { _electron as electron } from "playwright";

const APP = resolve(import.meta.dirname, "..");
const ROOT = resolve(APP, "..");
const OUT = join(ROOT, "build", "gates", "kuka");
mkdirSync(OUT, { recursive: true });
const workspace = mkdtempSync(join(tmpdir(), "jwsim-ws-"));
const criteria = {};
const log = (m) => console.log(`[e2e] ${m}`);

createRequire(import.meta.url)("electron");
const args = [APP];
if (process.platform === "linux" && process.getuid?.() === 0) args.unshift("--no-sandbox");
const env = { ...process.env, JWSIM_WORKSPACE: workspace, JWSIM_HOME: join(ROOT, ".jwsim") };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: [...args, `--user-data-dir=${mkdtempSync(join(tmpdir(), "jwsim-ud-"))}`], env });
const win = await app.firstWindow();
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1600, 1000));
const t = (fn, ...a) => win.evaluate(fn, ...a);
const out = (id) => t((i) => window.jwsimTest.scene.snapshot()?.devices.find((d) => d.id === i)?.outputs ?? {}, id);
const waitFor = async (fn, ms) => {
  const end = Date.now() + ms;
  let v = null;
  while (Date.now() < end) {
    v = await fn().catch(() => null);
    if (v?.ok) return v;
    await win.waitForTimeout(400);
  }
  return v;
};
const press = async (id) => {
  await t((i) => window.jwsimTest.scene.act(i, "press", true), id);
  await win.waitForTimeout(400);
  await t((i) => window.jwsimTest.scene.act(i, "press", false), id);
};
try {
  await win.waitForSelector(".monaco-editor .view-lines", { timeout: 60000 });
  await win.waitForFunction(() => window.jwsimTest.archs().length > 0, null, { timeout: 20000 });
  await t(() => window.jwsimTest.pickArch("05-celda-robot-kuka"));
  await win.waitForTimeout(2500);
  await t(() => window.JwsimTabs.select("schematic"));
  await win.waitForTimeout(1000);
  const opened = await t(() => ({ devices: document.querySelectorAll("#scene-root .dev").length, robot: !!window.jwsimTest.scene.spec().devices.find((d) => d.id === "R1") }));
  criteria.ARCH_OPEN = { ok: opened.robot && opened.devices >= 10, ...opened };
  log(`ARCH_OPEN ${JSON.stringify(criteria.ARCH_OPEN)}`);
  const tpl = await t(() => window.jwsimTest.scene.templateOf("R1"));
  criteria.SYMBOL = { ok: tpl === "jwsim/kuka-kr60", tpl };
  log(`SYMBOL ${JSON.stringify(criteria.SYMBOL)}`);
  await win.click("#scene-fit").catch(() => {});
  await win.waitForTimeout(500);
  await win.screenshot({ path: join(OUT, "01-esquema.png") });

  await win.click("#btn-run");
  await win.waitForFunction(() => window.jwsimTest.status() === "running", null, { timeout: 300000 });
  criteria.ONLINE = await waitFor(async () => {
    const plc = await out("H1");
    return { ok: !!(plc.on ?? plc.lit), h1: plc };
  }, 40000);
  log(`ONLINE ${JSON.stringify(criteria.ONLINE)}`);

  await t(() => window.jwsimTest.scene.view("3d"));
  await win.waitForTimeout(1500);
  const cam = (dx, dy, dz, tx, ty, tz) =>
    t(([a, b]) => {
      const [x, y, z] = window.Jwsim3D.objectAt("R1");
      window.Jwsim3D.camera([x + a[0], y + a[1], z + a[2]], [x + b[0], y + b[1], z + b[2]]);
    }, [[dx, dy, dz], [tx, ty, tz]]);
  await cam(0.2, 3.2, 5.6, 1.4, 1.0, 0);
  await win.waitForTimeout(800);
  await win.screenshot({ path: join(OUT, "02-celda-reposo.png") });
  await press("S1");
  const a1s = new Set();
  let shot = 0;
  criteria.PALLET = await waitFor(async () => {
    const o = await out("R1");
    a1s.add(Math.round(Number(o.a1?.value ?? o.a1 ?? 0)));
    if (o.conCaja && shot < 1) {
      await win.click("#btn-pause");
      await cam(-1.2, 2.4, 3.6, 1.0, 1.1, 0);
      await win.waitForTimeout(600);
      shot++;
      await win.screenshot({ path: join(OUT, "03-con-caja.png") });
      log(`con caja: ${JSON.stringify({ x: o.x, y: o.y, z: o.z })}`);
      await win.click("#btn-pause");
    }
    return { ok: Number(o.enPallet) >= 2, enPallet: o.enPallet, ciclos: o.ciclos, falla: o.falla };
  }, 120000);
  log(`PALLET ${JSON.stringify(criteria.PALLET)}`);
  await cam(-2.2, 2.2, 4.4, 1.2, 1.0, -0.2);
  await win.waitForTimeout(800);
  await win.screenshot({ path: join(OUT, "04-pallet.png") });
  const objs = await t(() => window.jwsimTest.scene.view3d());
  criteria.MOVES_3D = { ok: objs.some((o) => o.type === "jwsim/kuka-kr60") && a1s.size > 3, a1: [...a1s].slice(0, 12) };
  log(`MOVES_3D ${JSON.stringify(criteria.MOVES_3D)}`);

  await t(() => window.jwsimTest.scene.act("SA1", "position", 1));
  await waitFor(async () => ({ ok: !(await out("R1")).ocupado }), 30000);
  await press("S1");
  criteria.POINT = await waitFor(async () => {
    const o = await out("R1");
    return { ok: o.x === 900 && o.y === -300 && o.z === 700 && o.enPos, x: o.x, y: o.y, z: o.z, enPos: o.enPos };
  }, 60000);
  log(`POINT ${JSON.stringify(criteria.POINT)}`);
  // El TCP dibujado coincide con el del modelo (cinemática del 3D = la de scene/devices/robot.mjs).
  const tcp = await t(() => window.Jwsim3D.robotTcp("R1"));
  criteria.TCP_3D = { ok: !!tcp && tcp.dist < 0.01, ...tcp };
  log(`TCP_3D ${JSON.stringify(criteria.TCP_3D)}`);
  await cam(-1.6, 2.6, 4.2, 1.6, 1.2, 0.3);
  await win.waitForTimeout(800);
  await win.screenshot({ path: join(OUT, "05-punto-a-punto.png") });
  await win.click("#btn-stop");
} catch (err) {
  console.error(`[e2e] ERROR: ${err?.stack ?? err}`);
  process.exitCode = 1;
} finally {
  const ok = Object.values(criteria).every((c) => c?.ok);
  writeFileSync(join(ROOT, "build", "gates", "JWSIM_KUKA_E2E.json"), JSON.stringify({ ok, criteria }, null, 2));
  log(ok ? "PASS" : "FAIL");
  if (!ok) process.exitCode = 1;
  await app.close();
}
