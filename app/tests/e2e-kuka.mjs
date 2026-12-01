// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Prueba E2E del robot KUKA KR 60-3 (arquitectura 05, Electron + Playwright):
//   ARCH_OPEN    la arquitectura 05 abre con el robot R1 y la placa
//   ONLINE       compila y corre: el JWPLC se conecta al KR C4 (KUKAVARPROXY) y enciende H1
//   PALLET       con S1 el robot toma cajas de la cinta y las deja en el pallet
//   MOVES_3D     la Planta 3D muestra el robot y sus ejes cambian mientras trabaja
//   COLISION     con giro 0 la pinza baja sobre el tope: falla 7; Acusar la borra y el robot
//                sube y vuelve a reposo solo
//   POINT        en punto a punto (SA1 = 1), S1 recorre el cuadrado y termina en X 900, Y -300
//   SYMBOL       el esquema dibuja el robot con su símbolo propio
//   FEED         el cargador con empujador está pegado al inicio de la cinta y el robot
//                levanta las cajas de la cinta (contra el tope, B2), no de una mesa aparte
//   SMOOTH       el TCP dibujado avanza sin saltos cuadro a cuadro mientras el robot se mueve
//   MINI_DEV     junto a la Planta 3D flota el frente del KR C4 con su estado
//   DOOR         la puerta del tablero se cierra y se abre girando (pasa por ángulos intermedios)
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
const EXPECTED = ["ARCH_OPEN", "SYMBOL", "ONLINE", "MINI_DEV", "PALLET", "FEED", "SMOOTH", "MOVES_3D", "POINT", "TCP_3D", "DOOR", "COLISION"];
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
  const lay = await t(() => ({ f: window.Jwsim3D.objectAt("F1"), c: window.Jwsim3D.objectAt("C1"), r: window.Jwsim3D.objectAt("R1") }));
  const mini = await t(() => ({ visible: !document.getElementById("mini-dev").hidden, text: document.getElementById("mini-dev-svg").textContent }));
  criteria.MINI_DEV = { ok: mini.visible && /KR C4/.test(mini.text) && /AUT/.test(mini.text), visible: mini.visible };
  log(`MINI_DEV ${JSON.stringify(criteria.MINI_DEV)}`);
  await press("S1");
  // Empujador a medio camino: captura del cargador.
  const fed = await waitFor(async () => {
    const y = await out("Y1");
    const pos = Number(y.position?.value ?? y.position ?? 0);
    return { ok: pos > 0.3 && pos < 0.8, pos };
  }, 40000);
  if (fed?.ok) {
    await win.click("#btn-pause");
    await t(([f]) => window.Jwsim3D.camera([f[0] + 1.4, 2.0, f[2] + 2.2], [f[0] + 0.8, 0.9, f[2]]), [lay.f]);
    await win.waitForTimeout(600);
    await win.screenshot({ path: join(OUT, "02b-empujador.png") });
    await win.click("#btn-pause");
  }
  // De cerca, en la toma: la cámara ya mira el tope y la página misma pausa
  // en el cuadro en que el TCP llega abajo con la pinza cerrada (sin la
  // demora de ida y vuelta del sondeo): mordazas por los costados de la caja.
  await t(([c]) => window.Jwsim3D.camera([c[0] + 3.3, 1.7, c[2] + 1.3], [c[0] + 2.65, 1.0, c[2]]), [lay.c]);
  const enToma = await t(
    () =>
      new Promise((res) => {
        const end = performance.now() + 60000;
        const f = () => {
          const o = window.jwsimTest.scene.snapshot()?.devices.find((d) => d.id === "R1")?.outputs ?? {};
          const v = (k) => Number(o[k]?.value ?? o[k]);
          if (o.pinza && Math.abs(v("y") + 1500) < 30 && Math.abs(v("x")) < 30 && v("z") <= 470) {
            document.getElementById("btn-pause").click();
            return res({ ok: true, x: v("x"), y: v("y"), z: v("z") });
          }
          if (performance.now() > end) return res({ ok: false });
          requestAnimationFrame(f);
        };
        f();
      }),
  );
  if (enToma.ok) {
    await win.waitForTimeout(900);
    await win.screenshot({ path: join(OUT, "03b-pinza-toma.png") });
    await win.click("#btn-pause");
  }
  log(`en la toma: ${JSON.stringify(enToma)}`);
  const a1s = new Set();
  let shot = 0;
  criteria.PALLET = await waitFor(async () => {
    const o = await out("R1");
    a1s.add(Math.round(Number(o.a1?.value ?? o.a1 ?? 0)));
    if (o.conCaja && o.z <= 460 && shot < 1) {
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
  const r1 = await out("R1");
  const fw = Math.abs(lay.c[0] - lay.f[0]);
  criteria.FEED = { ok: !!fed?.ok && fw > 0.5 && fw < 1.6 && Number(r1.tomadas) >= 2 && !!r1.conSensor, feederToBelt: +fw.toFixed(2), tomadas: r1.tomadas };
  log(`FEED ${JSON.stringify(criteria.FEED)}`);
  // Suavidad: 240 cuadros seguidos del TCP dibujado (varios tramos, con sus
  // arranques y paradas). Un brinco es un paso mucho mayor que los de sus
  // dos vecinos (el perfil cambia de a poco entre cuadros).
  await waitFor(async () => ({ ok: !!(await out("R1")).tramo }), 30000);
  const steps = await win.evaluate(
    () =>
      new Promise((res) => {
        const pts = [];
        const f = () => {
          pts.push([...window.Jwsim3D.tcpDrawn("R1"), performance.now(), Number(window.jwsimTest.scene.snapshot()?.t_ms ?? 0)]);
          if (pts.length < 240) requestAnimationFrame(f);
          else res(pts.slice(1).map((p, i) => ({ d: Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1], p[2] - pts[i][2]), dt: (p[3] - pts[i][3]) / 1000, snap: p[4] })));
        };
        requestAnimationFrame(f);
      }),
  );
  // Velocidad de cada cuadro (m/s de pantalla): no depende de cuánto tardó el cuadro.
  const v = steps.map((q) => q.d / Math.max(1e-3, q.dt));
  // Un cuadro que el navegador tardó mucho más que lo normal (GC, captura; en la
  // nube con GL por software) ya es un tirón de la página, no del robot: no se juzga.
  const dts = steps.map((q) => q.dt).sort((a, b) => a - b);
  const dtMed = dts[Math.floor(dts.length / 2)];
  const spikes = [];
  v.forEach((x, i) => {
    if (i > 0 && i < v.length - 1 && steps[i].dt <= 3 * dtMed && steps[i].d > 0.03 && x > 2.5 * Math.max(v[i - 1], v[i + 1])) spikes.push({ i, v: +x.toFixed(2), antes: +v[i - 1].toFixed(2), despues: +v[i + 1].toFixed(2), dt: +steps[i].dt.toFixed(3), snap: steps[i].snap });
  });
  const moving = steps.filter((q) => q.d > 1e-4);
  criteria.SMOOTH = { ok: moving.length > 40 && spikes.length === 0, brincos: spikes, enMovimiento: moving.length, cuadros: steps.length, vMax: +Math.max(...v).toFixed(2) };
  log(`SMOOTH ${JSON.stringify(criteria.SMOOTH)}`);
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
  // Puerta del tablero: se cierra girando y se vuelve a abrir.
  const p0 = await t(() => window.Jwsim3D.door(false));
  await win.waitForTimeout(350);
  const mid = await t(() => window.Jwsim3D.door());
  await win.waitForTimeout(1800);
  const closed = await t(() => window.Jwsim3D.door());
  await t(() => {
    const [x, , z] = window.Jwsim3D.panelAt?.() ?? [0, 0, 0];
    window.Jwsim3D.camera([x + 1.2, 1.8, z + 2.6], [x, 1.1, z]);
  });
  await win.waitForTimeout(500);
  await win.screenshot({ path: join(OUT, "06-tablero-cerrado.png") });
  await t(() => window.Jwsim3D.door(true));
  await win.waitForTimeout(1800);
  const reopened = await t(() => window.Jwsim3D.door());
  criteria.DOOR = { ok: p0 < -1.6 && mid < -0.05 && mid > -1.65 && Math.abs(closed) < 1e-6 && reopened < -1.6, desde: p0, medio: mid, cerrada: closed, abierta: reopened };
  log(`DOOR ${JSON.stringify(criteria.DOOR)}`);
  // Colisión: con la pinza en giro 0 la mordaza delantera baja sobre el tope
  // (zona de obstáculo del R1): el robot frena con falla 7, la zona se ve en
  // rojo y Acusar en el KR C4 la borra.
  await win.click("#btn-stop");
  await waitFor(async () => ({ ok: (await t(() => window.jwsimTest.status())) !== "running" }), 20000);
  await t(() => window.jwsimTest.scene.setParam("R1", "giro", 0));
  await win.click("#btn-run");
  await waitFor(async () => ({ ok: (await t(() => window.jwsimTest.status())) === "running" }), 300000);
  await t(() => window.jwsimTest.scene.view("3d"));
  await waitFor(async () => ({ ok: !!(await out("R1")).celda }), 30000);
  // De vuelta a programas (POINT dejó SA1 en 1). Con la simulación detenida act() no hace nada.
  await t(() => window.jwsimTest.scene.act("SA1", "position", 0));
  await win.waitForTimeout(500);
  await press("S1");
  const golpe = await waitFor(async () => {
    const o = await out("R1");
    return { ok: Number(o.falla) === 7, falla: o.falla, fallaTxt: o.fallaTxt, zona: o.zonaChoque, x: o.x, y: o.y, z: o.z, ciclos: o.ciclos, tomadas: o.tomadas, cargas: o.cargas, prog: o.programa, celda: o.celda };
  }, 120000);
  if (golpe?.ok) {
    await t(([c]) => window.Jwsim3D.camera([c[0] + 3.3, 1.7, c[2] + 1.3], [c[0] + 2.65, 1.0, c[2]]), [lay.c]);
    await win.waitForTimeout(1200);
    await win.screenshot({ path: join(OUT, "07-colision.png") });
  }
  // S2 (paro del ciclo): el PLC no manda otro programa mientras se comprueba la recuperación.
  await press("S2");
  await t(() => window.jwsimTest.scene.act("R1", "acusar", true));
  await win.waitForTimeout(400);
  await t(() => window.jwsimTest.scene.act("R1", "acusar", false));
  const acusada = await waitFor(async () => ({ ok: Number((await out("R1")).falla) === 0 }), 10000);
  // Al acusar sube y vuelve a reposo solo (sin volver a chocar mientras se retira).
  const reposo = await waitFor(async () => {
    const o = await out("R1");
    return { ok: !!o.enReposo && Number(o.falla) !== 7 && !o.ocupado };
  }, 40000);
  criteria.COLISION = { ok: !!golpe?.ok && golpe.fallaTxt === "colisión" && golpe.zona === 0 && !!acusada?.ok && !!reposo?.ok, ...golpe, acusada: !!acusada?.ok, reposo: !!reposo?.ok };
  log(`COLISION ${JSON.stringify(criteria.COLISION)}`);
  await win.click("#btn-stop");
} catch (err) {
  console.error(`[e2e] ERROR: ${err?.stack ?? err}`);
  process.exitCode = 1;
} finally {
  // Todos los criterios deben haberse medido: si la prueba se corta antes
  // (p. ej. no compila), los que faltan cuentan como fallidos.
  const faltan = EXPECTED.filter((k) => !(k in criteria));
  for (const k of faltan) criteria[k] = { ok: false, motivo: "no se llegó a medir" };
  const ok = EXPECTED.every((k) => criteria[k]?.ok);
  writeFileSync(join(ROOT, "build", "gates", "JWSIM_KUKA_E2E.json"), JSON.stringify({ ok, criteria }, null, 2));
  log(ok ? "PASS" : "FAIL");
  if (!ok) process.exitCode = 1;
  await app.close();
}
