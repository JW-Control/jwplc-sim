// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Espejo del KUKA real (arquitectura 05): el JWPLC conectado por USB imprime
// «Ejes: {E6AXIS: …}» y el robot de la Planta 3D copia esos ejes.
//   BOTON     la tarjeta del KR C4 tiene «Robot real» con puerto y Conectar
//   CONECTA   abre el COM (aquí un pty, como el USB del JWPLC)
//   SIGUE     los ejes que llegan por el COM mueven el robot dibujado
//   SALE      Desconectar suelta el COM y el robot vuelve a la simulación
// Capturas en build/gates/kuka-espejo/. Solo Linux.
//   xvfb-run -a node app/tests/e2e-kuka-espejo.mjs
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { _electron as electron } from "playwright";

const APP = resolve(import.meta.dirname, "..");
const ROOT = resolve(APP, "..");
const OUT = join(ROOT, "build", "gates", "kuka-espejo");
mkdirSync(OUT, { recursive: true });
const criteria = {};
const log = (m) => console.log(`[e2e] ${m}`);

// El «USB del JWPLC»: un par de pty; lo que se escribe aquí lo lee el Sim.
const pty = spawn("python3", [join(APP, "tests", "helpers", "pty-pair.py")], { stdio: ["pipe", "pipe", "inherit"] });
const tty = await new Promise((ok) => createInterface({ input: pty.stdout }).once("line", (l) => ok(l.split(" ")[1])));
const jwplc = (txt) => pty.stdin.write(`W ${Buffer.from(txt, "latin1").toString("hex")}\n`);
const linea = (e) => `19:08:49.531 -> Ejes: {E6AXIS: A1 ${e[0]}, A2 ${e[1]}, A3 ${e[2]}, A4 ${e[3]}, A5 ${e[4]}, A6 ${e[5]}, E1 0.0, E2 0.0, E3 0.0, E4 0.0, E5 0.0, E6 0.0}\r\n`;

createRequire(import.meta.url)("electron");
const args = [APP];
if (process.platform === "linux" && process.getuid?.() === 0) args.unshift("--no-sandbox");
const env = { ...process.env, JWSIM_WORKSPACE: mkdtempSync(join(tmpdir(), "jwsim-ws-")), JWSIM_HOME: join(ROOT, ".jwsim") };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: [...args, `--user-data-dir=${mkdtempSync(join(tmpdir(), "jwsim-ud-"))}`], env });
const win = await app.firstWindow();
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1600, 1000));
const t = (fn, ...a) => win.evaluate(fn, ...a);
try {
  await win.waitForSelector(".monaco-editor .view-lines", { timeout: 60000 });
  await win.waitForFunction(() => window.jwsimTest.archs().length > 0, null, { timeout: 20000 });
  await t(() => window.jwsimTest.pickArch("05-celda-robot-kuka"));
  await win.waitForTimeout(2000);
  await t(() => window.jwsimTest.scene.view("3d"));
  await win.waitForFunction(() => !document.getElementById("mini-dev").hidden, null, { timeout: 20000 });
  await win.click("#mini-dev-real");
  const boton = await t(() => !document.getElementById("mini-dev-espejo").hidden && !!document.getElementById("espejo-go"));
  criteria.BOTON = { ok: boton };
  // En el contenedor no hay lista de puertos (sin udev): el pty se agrega a mano.
  await t((p) => {
    const s = document.getElementById("espejo-port");
    s.innerHTML = `<option value="${p}">${p} · JWPLC Basic</option>`;
  }, tty);
  const antes = await t(() => window.Jwsim3D.tcpDrawn("R1"));
  await win.click("#espejo-go");
  await win.waitForFunction(() => /esperando/.test(document.getElementById("espejo-state").textContent), null, { timeout: 10000 });
  criteria.CONECTA = { ok: true, port: tty };
  const real = [-92.0929794, -48.26, 77.59, -0.94, 35.7, -0.0012];
  for (let k = 0; k < 6; k++) {
    jwplc(linea(real));
    await win.waitForTimeout(150);
  }
  await win.waitForTimeout(1200);
  const ejes = await t(() => window.Jwsim3D.espejo());
  const despues = await t(() => window.Jwsim3D.tcpDrawn("R1"));
  const estado = await t(() => document.getElementById("espejo-state").textContent);
  const movio = Math.hypot(despues[0] - antes[0], despues[1] - antes[1], despues[2] - antes[2]);
  criteria.SIGUE = { ok: !!ejes && Math.abs(ejes[0] - real[0]) < 1e-6 && movio > 0.3 && /A1 -92\.1/.test(estado), movio: +movio.toFixed(2), estado };
  await t(() => {
    const r = window.Jwsim3D.objectAt("R1");
    window.Jwsim3D.camera([r[0] + 3.2, 3.0, r[2] + 4.2], [r[0] + 1.4, 1.2, r[2]]);
  });
  await win.waitForTimeout(800);
  await win.screenshot({ path: join(OUT, "01-espejo-robot-real.png") });
  await win.click("#espejo-go");
  await win.waitForTimeout(600);
  criteria.SALE = { ok: (await t(() => window.Jwsim3D.espejo())) === null && /Desconectado/.test(await t(() => document.getElementById("espejo-state").textContent)) };
} catch (err) {
  console.error(`[e2e] ERROR: ${err?.stack ?? err}`);
  process.exitCode = 1;
} finally {
  for (const [k, v] of Object.entries(criteria)) log(`${k} ${JSON.stringify(v)}`);
  const ok = ["BOTON", "CONECTA", "SIGUE", "SALE"].every((k) => criteria[k]?.ok);
  writeFileSync(join(ROOT, "build", "gates", "JWSIM_KUKA_ESPEJO_E2E.json"), JSON.stringify({ ok, criteria }, null, 2));
  log(ok ? "PASS" : "FAIL");
  if (!ok) process.exitCode = 1;
  await app.close();
  pty.kill();
}
