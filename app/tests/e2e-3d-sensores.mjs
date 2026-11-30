// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Prueba E2E de los sensores anclados en el modo «Armar» de la Planta 3D
// (scene3d-armar.js, anchorSensor), sobre tests/projects/planta-3d:
//   CINTA     una fotocelda soltada sobre la cinta C1 toma un punto libre (A o B)
//             en ese lugar de la cinta y detecta C1.sensorA/B
//   TANQUE    un sensor de nivel soltado sobre el tanque T1 detecta T1.nivel
//             desde la altura donde se soltó
//   CILINDRO  un final de carrera sobre el cilindro Y1 es un sensor magnético
//             (sensor-cylinder) en el extremo libre
//   PISO      un sensor soltado en el piso no crea nada y explica dónde va
//   FLUJO     cinta nueva con un alimentador antes de su inicio y una caja de
//             llegada tras su final: quedan unidos por lugar; una fotocelda
//             en la caja detecta «caja llena»
//   TUBERIA   «Tubería con bomba» de T1 a un tanque nuevo: el destino recibe de
//             T1 con una bomba nueva y T1 descuenta lo bombeado
//   CLASIFICAR tope y desviador soltados sobre C1 (lejos del panel lateral) quedan en ese punto con su
//             cilindro; una caja al costado del desviador recibe C1.desviadas
//   ENCADENAR una cinta nueva con su inicio en el final de C1 recibe sus
//             piezas («Recibe de» = C1, sacado de la geometría)
//   CATALOGO  equipos de campo nuevos del catálogo (fermentador, PC, motor de
//             2 velocidades, PT100) quedan en 3D donde se sueltan
//   DIBUJO    los sensores nuevos aparecen en 3D sobre su equipo
//   SIN_ERRORES ningún error en la consola
// Capturas en build/gates/3d-sensores/.
// En Linux sin pantalla: xvfb-run -a node app/tests/e2e-3d-sensores.mjs
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { _electron as electron } from "playwright";

const APP = resolve(import.meta.dirname, "..");
const ROOT = resolve(APP, "..");
const OUT = join(ROOT, "build", "gates", "3d-sensores");
mkdirSync(OUT, { recursive: true });
const workspace = mkdtempSync(join(tmpdir(), "jwsim-ws-"));
const userData = mkdtempSync(join(tmpdir(), "jwsim-ud-"));
const projDir = join(workspace, "planta-3d");
cpSync(join(ROOT, "tests", "projects", "planta-3d"), projDir, { recursive: true });
const log = (m) => console.log(`[e2e] ${m}`);
const criteria = {};
const errors = [];
let stage = "inicio";

createRequire(import.meta.url)("electron");
const args = [APP, `--user-data-dir=${userData}`];
if (process.platform === "linux" && process.getuid?.() === 0) args.unshift("--no-sandbox");
const app = await electron.launch({ args, env: { ...process.env, JWSIM_WORKSPACE: workspace, JWSIM_HOME: join(ROOT, ".jwsim") } });
const win = await app.firstWindow();
win.on("console", (m) => m.type() === "error" && errors.push(`[${stage}] ${m.text()}`));
win.on("pageerror", (e) => errors.push(`[${stage}] ${e.stack ?? e}`));
await win.setViewportSize?.({ width: 1500, height: 950 }).catch(() => {});
await win.waitForSelector(".monaco-editor .view-lines", { timeout: 60000 });
const t = (fn, ...a) => win.evaluate(fn, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = (n) => win.locator("#view3d").screenshot({ path: join(OUT, n) });
const spec = () => t(() => JSON.parse(JSON.stringify(window.JwsimScene.specForSave())));
const newOnes = (before, after) => after.devices.filter((d) => !before.devices.some((q) => q.id === d.id));
/** Clic en el ítem del catálogo y luego clic en un punto local del equipo (o del piso). */
const drop = async (name, at) => {
  const before = await spec();
  await win.click(`#vb-list .vb-item:has-text("${name}")`);
  await sleep(150);
  const xy = Array.isArray(at) ? at : await t(([id, p]) => window.Jwsim3D.localScreen(id, p), [at.id, at.p]);
  await win.mouse.click(xy[0], xy[1]);
  await sleep(1200);
  const after = await spec();
  const msg = await t(() => document.querySelector("#vb-props .vb-hint")?.textContent ?? "");
  return { before, after, added: newOnes(before, after), msg };
};

try {
  await t((f) => window.jwsimTest.openProjectFile(f), join(projDir, "planta-3d.jwsim"));
  await t(() => window.jwsimTest.scene.view("3d"));
  await sleep(2500);
  const beacons0 = Object.fromEntries((await t(() => window.jwsimTest.scene.view3d())).map((o) => [o.id, o.beacons]));
  await t(() => window.Jwsim3D.armar(true));
  await sleep(400);
  await shot("antes.png");

  stage = "CINTA";
  const L = (await t(() => window.Jwsim3D.modelSize("C1"))).L;
  const c = await drop("Fotocelda", { id: "C1", p: [L * 0.75, 0.72, 0] });
  const ps = c.added[0];
  const key = String(ps?.params?.source ?? "").split(".")[1];
  const pos = c.after.devices.find((d) => d.id === "C1")?.params?.[key];
  criteria.CINTA = { ok: c.added.length === 1 && ps.type === "jwsim/sensor-photoelectric" && /^C1\.sensor[AB]$/.test(ps.params.source) && Math.abs(pos - L * 0.75) < 0.2, sensor: ps, punto: key, pos, L, msg: c.msg };
  log(`CINTA ${JSON.stringify(criteria.CINTA)}`);

  stage = "TANQUE";
  const H = (await t(() => window.Jwsim3D.modelSize("T1"))).H;
  const k = await drop("Sensor de nivel", { id: "T1", p: [0, 0.2 + 0.6 * H, 0] });
  const lv = k.added[0];
  criteria.TANQUE = { ok: k.added.length === 1 && lv.params.source === "T1.nivel" && lv.params.min > 0.4 && lv.params.min < 0.8, sensor: lv, H, msg: k.msg };
  log(`TANQUE ${JSON.stringify(criteria.TANQUE)}`);

  stage = "CILINDRO";
  const y = await drop("Final de carrera", { id: "Y1", p: [0.4, 1.0, 0.1] });
  const cs = y.added[0];
  criteria.CILINDRO = { ok: y.added.length === 1 && cs.type === "jwsim/sensor-cylinder" && cs.params.cylinder === "Y1" && ["retraído", "extendido"].includes(cs.params.end), sensor: cs, msg: y.msg };
  log(`CILINDRO ${JSON.stringify(criteria.CILINDRO)}`);

  stage = "PISO";
  const vp = await win.locator("#view3d").boundingBox();
  const f = await drop("Sensor inductivo", [vp.x + vp.width - 40, vp.y + vp.height - 30]);
  criteria.PISO = { ok: f.added.length === 0 && /Suelte el sensor|no admite/.test(f.msg), msg: f.msg };
  log(`PISO ${JSON.stringify(criteria.PISO)}`);

  stage = "ENCADENAR";
  // Una cinta nueva puesta con su inicio en el final de C1 recibe sus piezas.
  const endC1 = await t((L) => { const [x, y, z] = window.Jwsim3D.objectAt("C1"); return [x + L, z]; }, L);
  const gs = await t(([x, z]) => window.Jwsim3D.groundScreen(x, z), endC1);
  const before = await spec();
  await win.click('#vb-list .vb-item:has-text("Cinta transportadora")');
  await sleep(150);
  await win.mouse.click(gs[0], gs[1]);
  await sleep(1500);
  const after = await spec();
  const c2 = newOnes(before, after).find((d) => d.type === "jwsim/conveyor");
  const c2At = c2 ? await t((id) => window.Jwsim3D.objectAt(id), c2.id) : null;
  criteria.ENCADENAR = { ok: !!c2 && c2.params?.desde === "C1", c2, finC1: endC1, inicioC2: c2At };
  log(`ENCADENAR ${JSON.stringify(criteria.ENCADENAR)}`);

  stage = "FLUJO";
  // Alimentador antes del inicio de C1 y caja de llegada al final de la cinta
  // nueva: Armar les pone «Recibe de» por su lugar.
  const putAt = async (name, x, z) => {
    const b0 = await spec();
    const xy = await t(([x, z]) => window.Jwsim3D.groundScreen(x, z), [x, z]);
    await win.click(`#vb-list .vb-item:has-text("${name}")`);
    await sleep(150);
    await win.mouse.click(xy[0], xy[1]);
    await sleep(1500);
    const a = await spec();
    return { nd: newOnes(b0, a)[0], a };
  };
  // Línea propia en un lugar libre: cinta, alimentador antes de su inicio y
  // caja después de su final (se mide dónde quedó cada uno).
  const cv = await putAt("Cinta transportadora", 6, 2);
  const cvAt = cv.nd ? await t((id) => window.Jwsim3D.objectAt(id), cv.nd.id) : [6, 0, 2];
  const cvL = cv.nd ? (await t((id) => window.Jwsim3D.modelSize(id), cv.nd.id)).L : 2;
  const fe = await putAt("Alimentador de piezas", cvAt[0] - 0.45, cvAt[2]);
  const bi = await putAt("Caja de llegada", cvAt[0] + cvL + 0.05, cvAt[2]);
  const cvNow = bi.a.devices.find((d) => d.id === cv.nd?.id);
  const biNow = bi.nd && bi.a.devices.find((d) => d.id === bi.nd.id);
  criteria.FLUJO = { ok: fe.nd?.type === "jwsim/feeder" && cvNow?.params?.desde === fe.nd.id && biNow?.type === "jwsim/bin" && biNow.params?.desde === cv.nd?.id, cinta: cv.nd?.id, alimentador: fe.nd?.id, cintaDesde: cvNow?.params?.desde, caja: biNow?.id, cajaDesde: biNow?.params?.desde };
  if (biNow) {
    const fx = await drop("Fotocelda", { id: biNow.id, p: [0.25, 0.45, 0] });
    criteria.FLUJO.sensorCaja = fx.added[0]?.params?.source ?? fx.msg;
    criteria.FLUJO.ok &&= fx.added[0]?.params?.source === `${biNow.id}.llena`;
  }
  log(`FLUJO ${JSON.stringify(criteria.FLUJO)}`);

  stage = "TUBERIA";
  // Tanque nuevo y «Tubería con bomba» de T1 a ese tanque: clic en el origen
  // y en el destino; la bomba nueva pasa el agua.
  const tq = await putAt("Tanque", 9, -3);
  const p0 = await spec();
  const clickOn = async (id, p) => {
    const xy = await t(([id, p]) => window.Jwsim3D.localScreen(id, p), [id, p]);
    await win.mouse.click(xy[0], xy[1]);
    await sleep(1200);
  };
  await win.click('#vb-list .vb-item:has-text("Tubería con bomba")');
  await sleep(150);
  await clickOn("T1", [0, 1.0, 0]);
  const msg1 = await t(() => document.querySelector("#vb-props .vb-hint")?.textContent ?? "");
  if (tq.nd) await clickOn(tq.nd.id, [0, 1.0, 0]);
  const p1 = await spec();
  const t2 = tq.nd && p1.devices.find((d) => d.id === tq.nd.id);
  const t1 = p1.devices.find((d) => d.id === "T1");
  const mot = newOnes(p0, p1).find((d) => /motor/.test(d.type));
  criteria.TUBERIA = {
    ok: !!t2 && t2.params?.desde === "T1" && !!mot && t2.params?.bomba === `${mot.id}.running` && t1?.params?.extraccion === `${t2.id}.caudalEntrada` && /Origen: T1/.test(msg1),
    destino: t2?.id, bomba: mot?.id, t2: t2?.params, t1Extraccion: t1?.params?.extraccion, msg1,
  };
  log(`TUBERIA ${JSON.stringify(criteria.TUBERIA)}`);

  stage = "CLASIFICAR";
  // Tope y desviador soltados sobre C1; una caja al costado del desviador
  // recibe las desviadas.
  await win.keyboard.press("Escape");
  await sleep(300);
  const dv = await drop("Desviador neumático", { id: "C1", p: [1.6, 0.72, 0] });
  const tp = await drop("Tope neumático", { id: "C1", p: [1.0, 0.72, 0] });
  const c1p = tp.after.devices.find((d) => d.id === "C1")?.params ?? {};
  const c1o = await t(() => window.Jwsim3D.objectAt("C1"));
  const side = await putAt("Caja de llegada", c1o[0] + Number(c1p.puntoDesvio ?? 1.6), c1o[2] + 0.55);
  const sideNow = side.nd && side.a.devices.find((d) => d.id === side.nd.id);
  criteria.CLASIFICAR = {
    ok: /^Y\d+\.position$/.test(c1p.tope ?? "") && /^Y\d+\.position$/.test(c1p.desvio ?? "") && Math.abs(Number(c1p.puntoTope) - 1.0) < 0.15 && Math.abs(Number(c1p.puntoDesvio) - 1.6) < 0.15 && sideNow?.params?.desde === "C1.desviadas",
    tope: c1p.tope, puntoTope: c1p.puntoTope, desvio: c1p.desvio, puntoDesvio: c1p.puntoDesvio, caja: sideNow?.id, cajaDesde: sideNow?.params?.desde, msgs: [tp.msg, dv.msg],
  };
  log(`CLASIFICAR ${JSON.stringify(criteria.CLASIFICAR)}`);

  stage = "CATALOGO";
  // Equipos de campo nuevos en el catálogo: quedan donde se sueltan.
  const puestos = [];
  for (const [name, x, z] of [["PC con JW Modbus Tool", 5, 4], ["Motor de 2 velocidades", 8, 4], ["Transmisor PT100 RS-485", 10, 4], ["Fermentador", 12, 4]]) {
    const b0 = await spec();
    const xy = await t(([x, z]) => window.Jwsim3D.groundScreen(x, z), [x, z]);
    await win.click(`#vb-list .vb-item:has-text("${name}")`);
    await sleep(150);
    await win.mouse.click(xy[0], xy[1]);
    await sleep(1200);
    const nd = newOnes(b0, await spec())[0];
    const at = nd ? await t((id) => window.Jwsim3D.armAt(`dev:${id}`), nd.id) : null;
    puestos.push({ name, id: nd?.id, type: nd?.type, p3: nd?.p3, en3d: !!at });
  }
  criteria.CATALOGO = { ok: puestos.every((q) => q.id && q.en3d && q.p3), puestos };
  log(`CATALOGO ${JSON.stringify(criteria.CATALOGO)}`);

  stage = "DIBUJO";
  await t(() => window.Jwsim3D.armar(false));
  await sleep(800);
  const b1 = Object.fromEntries((await t(() => window.jwsimTest.scene.view3d())).map((o) => [o.id, o.beacons]));
  criteria.DIBUJO = { ok: b1.C1 === beacons0.C1 + 1 && b1.T1 === beacons0.T1 + 1, antes: beacons0, despues: b1 };
  log(`DIBUJO ${JSON.stringify(criteria.DIBUJO)}`);
  await shot("despues.png");
} catch (e) {
  errors.push(`excepción: ${e.stack ?? e}`);
} finally {
  criteria.SIN_ERRORES = { ok: errors.length === 0, errors: errors.slice(0, 8) };
  log(`SIN_ERRORES ${JSON.stringify(criteria.SIN_ERRORES)}`);
  await app.close().catch(() => {});
}
const ok = ["CINTA", "TANQUE", "CILINDRO", "PISO", "ENCADENAR", "CATALOGO", "DIBUJO", "SIN_ERRORES"].every((k) => criteria[k]?.ok);
writeFileSync(join(ROOT, "build", "gates", "JWSIM_3D_SENSORES_E2E.json"), JSON.stringify({ ok, criteria }, null, 2));
console.log(`JWSIM_3D_SENSORES_E2E=${ok ? "PASS" : "FAIL"}`);
process.exit(ok ? 0 : 1);
