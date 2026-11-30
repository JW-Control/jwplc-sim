// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Prueba E2E del tablero armable a mano en la Planta 3D («Armar el tablero»):
//   BORNES     los bornes de paso (bloque de 4, 2,5 cm) se montan en el riel
//   ENTRAR     «Armar» → «Armar el tablero» muestra la malla de 5 cm sobre la
//              placa de montaje, con la cámara de frente
//   MOVER      arrastrar un equipo sobre la placa lo deja con su esquina en la
//              malla de 5 cm; el lugar queda en plant3d.panel.layout
//   CRUCE      soltar un equipo encima de otro lo devuelve a su lugar y avisa
//   RIEL_DIN   un equipo de riel DIN a menos de 1,5 cm de su vecino se pega a él
//   PUERTA     los mandos y pilotos de la puerta se mueven en una malla de 2,5 cm
//   MALLA_25   con la malla de 2,5 cm los lugares caen cada 2,5 cm
//   MEDIDA     cambiar el ancho del tablero (múltiplo de 5 cm) lo agranda y
//              los equipos guardan su lugar
//   RIELES     con el tablero armado a mano, cada fila de equipos tiene su
//              riel DIN y canaletas
//   AUTO       «Acomodo automático del tablero» vuelve al acomodo de siempre
//   GUARDAR    lo armado viaja en specForSave y vuelve igual al cargar
//   SIN_ERRORES ningún error en la consola
// Capturas en build/gates/3d-tablero-armar/.
// En Linux sin pantalla: xvfb-run -a node app/tests/e2e-3d-tablero-armar.mjs
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { _electron as electron } from "playwright";

const APP = resolve(import.meta.dirname, "..");
const ROOT = resolve(APP, "..");
const OUT = join(ROOT, "build", "gates", "3d-tablero-armar");
mkdirSync(OUT, { recursive: true });
const workspace = mkdtempSync(join(tmpdir(), "jwsim-ws-"));
const userData = mkdtempSync(join(tmpdir(), "jwsim-ud-"));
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
await win.waitForFunction(() => window.jwsimTest.archs().length > 0, null, { timeout: 20000 });
const t = (fn, ...a) => win.evaluate(fn, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = (n) => win.locator("#view3d").screenshot({ path: join(OUT, n) });
const spec = () => t(() => JSON.parse(JSON.stringify(window.JwsimScene.specForSave())));
const onGrid = (v, g) => Math.abs(v / g - Math.round(v / g)) < 0.001;
const drag = async (a, b) => {
  await win.mouse.move(a[0], a[1]);
  await win.mouse.down();
  for (let i = 1; i <= 10; i++) await win.mouse.move(a[0] + ((b[0] - a[0]) * i) / 10, a[1] + ((b[1] - a[1]) * i) / 10);
  await win.mouse.up();
  await sleep(1500);
};

try {
  await t(() => window.jwsimTest.pickArch("01-bombeo-edificio"));
  await sleep(2000);
  await t(() => window.jwsimTest.scene.view("3d"));
  await sleep(2500);

  stage = "ENTRAR";
  await win.click("#view3d-armar");
  await sleep(300);
  await win.click("#vb-board");
  await sleep(800);
  const st = await t(() => window.Jwsim3D.armar());
  const ids = await t(() => window.Jwsim3D.boardIds());
  await shot("malla.png");
  criteria.ENTRAR = { ok: st.board === true && st.boardGrid === 0.05 && ids.length >= 5, st, ids };
  log(`ENTRAR ${JSON.stringify(criteria.ENTRAR)}`);

  stage = "MOVER";
  // El segundo variador, 23 cm a la derecha y 2 cm abajo: queda en la malla de 5 cm.
  const id = "VF2";
  const d0 = await t((i) => window.Jwsim3D.boardDev(i), id);
  const to = await t(([x, y]) => window.Jwsim3D.plateScreen(x, y), [d0.x + d0.w / 2 + 0.23, d0.y + d0.h / 2 - 0.02]);
  await drag(d0.screen, to);
  const d1 = await t((i) => window.Jwsim3D.boardDev(i), id);
  const pan = (await spec()).plant3d?.panel ?? {};
  const lay = pan.layout?.[id];
  criteria.MOVER = { ok: !!lay && onGrid(lay[0], 0.05) && onGrid(lay[1], 0.05) && Math.abs(lay[0] - d0.x - 0.25) < 0.051 && Math.abs(lay[0] - d1.x) < 0.001 && Array.isArray(pan.size), id, d0, d1, lay, size: pan.size };
  log(`MOVER ${JSON.stringify(criteria.MOVER)}`);
  await shot("movido.png");

  stage = "CRUCE";
  // El primer variador sobre el segundo: no se cruzan, vuelve a su lugar.
  const v0 = await t(() => window.Jwsim3D.boardDev("VF1"));
  const to3 = await t(([x, y]) => window.Jwsim3D.plateScreen(x, y), [lay[0] + d0.w / 2 + 0.02, lay[1] + d0.h / 2]);
  await drag(v0.screen, to3);
  const v1 = await t(() => window.Jwsim3D.boardDev("VF1"));
  const msg = await t(() => document.querySelector("#vb-props .vb-hint")?.textContent ?? "");
  const lay3 = (await spec()).plant3d?.panel?.layout?.VF1;
  criteria.CRUCE = { ok: Math.abs(v1.x - v0.x) < 0.001 && /Se cruza con VF2/.test(msg) && (!lay3 || Math.abs(lay3[0] - v0.x) < 0.001), v0: [v0.x, v0.y], v1: [v1.x, v1.y], msg };
  log(`CRUCE ${JSON.stringify(criteria.CRUCE)}`);

  stage = "RIEL_DIN";
  // Un termomagnético a 1 cm del vecino en el riel: se pega a él (sin hueco).
  const q3 = await t(() => window.Jwsim3D.boardDev("Q3"));
  const q4 = await t(() => window.Jwsim3D.boardDev("Q4"));
  const to4 = await t(([x, y]) => window.Jwsim3D.plateScreen(x, y), [q4.x + q4.w / 2 - 0.02, q4.y + q4.h / 2]);
  await drag(q4.screen, to4);
  const q4b = await t(() => window.Jwsim3D.boardDev("Q4"));
  const lq4 = (await spec()).plant3d?.panel?.layout?.Q4;
  criteria.RIEL_DIN = { ok: Math.abs(q4b.x - (q3.x + q3.w)) < 0.002 && Math.abs(q4b.y - q3.y) < 0.002 && !!lq4 && Math.abs(lq4[0] - q4b.x) < 0.001, q3: [q3.x, q3.w], q4: [q4.x, q4.y], q4b: [q4b.x, q4b.y], lq4 };
  log(`RIEL_DIN ${JSON.stringify(criteria.RIEL_DIN)}`);

  stage = "MALLA_25";
  await win.selectOption('#vb-props select[data-board="grid"]', "0.025");
  await sleep(1500);
  const e0 = await t((i) => window.Jwsim3D.boardDev(i), id);
  const to2 = await t(([x, y]) => window.Jwsim3D.plateScreen(x, y), [e0.x + e0.w / 2 + 0.026, e0.y + e0.h / 2]);
  await drag(e0.screen, to2);
  const pan2 = (await spec()).plant3d?.panel ?? {};
  const lay2 = pan2.layout?.[id];
  criteria.MALLA_25 = { ok: pan2.grid === 0.025 && !!lay2 && onGrid(lay2[0], 0.025) && !onGrid(lay2[0], 0.05), grid: pan2.grid, lay2 };
  log(`MALLA_25 ${JSON.stringify(criteria.MALLA_25)}`);

  stage = "MEDIDA";
  const w0 = pan2.size?.[0];
  const nw = Math.round((w0 + 0.2) * 20) / 20;
  await win.fill('#vb-props input[data-board="w"]', String(nw));
  await win.press('#vb-props input[data-board="w"]', "Tab");
  await sleep(1500);
  const pan3 = (await spec()).plant3d?.panel ?? {};
  const e1 = await t((i) => window.Jwsim3D.boardDev(i), id);
  criteria.MEDIDA = { ok: Math.abs(pan3.size?.[0] - nw) < 0.001 && Math.abs(e1.x - lay2[0]) < 0.001, w0, nw, size: pan3.size, at: [e1.x, e1.y] };
  log(`MEDIDA ${JSON.stringify(criteria.MEDIDA)}`);

  stage = "PUERTA";
  // El piloto H1 de la puerta, 11 cm a la derecha y 5 cm abajo: centro en la malla de 2,5 cm.
  await win.click('#vb-props button[data-act="board-door"]');
  await sleep(800);
  const h0 = await t(() => window.Jwsim3D.boardDev("H1"));
  const toH = await t(([x, y]) => window.Jwsim3D.doorScreen(x, y), [h0.x + 0.11, h0.y - 0.05]);
  await drag(h0.screen, toH);
  const h1 = await t(() => window.Jwsim3D.boardDev("H1"));
  const dl = (await spec()).plant3d?.panel?.door?.H1;
  await shot("puerta.png");
  // H2 encima de H1: no se cruzan.
  const g0 = await t(() => window.Jwsim3D.boardDev("H2"));
  const toG = await t(([x, y]) => window.Jwsim3D.doorScreen(x, y), [h1.x + 0.01, h1.y]);
  await drag(g0.screen, toG);
  const g1 = await t(() => window.Jwsim3D.boardDev("H2"));
  criteria.PUERTA = { ok: !!h1?.door && !!dl && onGrid(dl[0], 0.025) && onGrid(dl[1], 0.025) && Math.abs(dl[0] - h0.x - 0.11) < 0.013 && Math.abs(g1.x - g0.x) < 0.001 && Math.abs(g1.y - g0.y) < 0.001, h0: [h0.x, h0.y], dl, g0: [g0.x, g0.y], g1: [g1.x, g1.y] };
  log(`PUERTA ${JSON.stringify(criteria.PUERTA)}`);
  await win.click('#vb-props button[data-act="board-plate"]');
  await sleep(500);

  stage = "RIELES";
  const rr = await t(() => window.Jwsim3D.boardRails());
  criteria.RIELES = { ok: !!rr && rr.rails >= 1 && rr.ducts >= 2, rr };
  log(`RIELES ${JSON.stringify(criteria.RIELES)}`);
  await win.mouse.move(5, 5);
  await shot("armado-a-mano.png");

  stage = "GUARDAR";
  const saved = await spec();
  await t((sc) => window.JwsimScene.load(sc, { preserveView: true }), saved);
  await sleep(2000);
  const again = await spec();
  const e2 = await t((i) => window.Jwsim3D.boardDev(i), id);
  criteria.GUARDAR = { ok: JSON.stringify(again.plant3d?.panel) === JSON.stringify(saved.plant3d?.panel) && !!e2 && Math.abs(e2.x - lay2[0]) < 0.001, panel: again.plant3d?.panel };
  log(`GUARDAR ${JSON.stringify(criteria.GUARDAR)}`);

  stage = "AUTO";
  await t(() => window.Jwsim3D.armar(true));
  await sleep(200);
  const stB = await t(() => window.Jwsim3D.armar());
  if (!stB.board) await win.click("#vb-board");
  await sleep(500);
  await win.click('#vb-props button[data-act="board-auto"]');
  await sleep(1500);
  const pan4 = (await spec()).plant3d?.panel ?? {};
  const e3 = await t((i) => window.Jwsim3D.boardDev(i), id);
  criteria.AUTO = { ok: !pan4.layout && !pan4.size && !pan4.door && Math.abs(e3.x - d0.x) < 0.01, pan4, back: [e3.x, e3.y], d0: [d0.x, d0.y] };
  log(`AUTO ${JSON.stringify(criteria.AUTO)}`);
  await win.keyboard.press("Escape");

  stage = "BORNES";
  // Dos bloques de bornes de paso (uno con puente 1-2-3-4) se montan en el riel del tablero.
  const sp0 = await spec();
  sp0.devices.push({ id: "X1", type: "jwsim/feedthrough", params: { puente: "1-2-3-4", color: "azul" } }, { id: "X2", type: "jwsim/feedthrough", params: {} });
  await t((sc) => window.JwsimScene.load(sc, { preserveView: true }), sp0);
  await sleep(2500);
  const x1 = await t(() => window.Jwsim3D.boardDev("X1"));
  const x2 = await t(() => window.Jwsim3D.boardDev("X2"));
  criteria.BORNES = { ok: !!x1 && !!x2 && Math.abs(x1.w - 0.026) < 0.002 && x1.h < 0.07, x1, x2 };
  log(`BORNES ${JSON.stringify(criteria.BORNES)}`);
  await t(() => window.Jwsim3D.armar(true));
  await sleep(200);
  await win.click("#vb-board");
  await sleep(800);
  await shot("bornes.png");
} catch (e) {
  errors.push(`excepción: ${e.stack ?? e}`);
} finally {
  criteria.SIN_ERRORES = { ok: errors.length === 0, errors: errors.slice(0, 8) };
  log(`SIN_ERRORES ${JSON.stringify(criteria.SIN_ERRORES)}`);
  await app.close().catch(() => {});
}
const ok = ["BORNES", "ENTRAR", "MOVER", "CRUCE", "RIEL_DIN", "MALLA_25", "MEDIDA", "PUERTA", "RIELES", "GUARDAR", "AUTO", "SIN_ERRORES"].every((k) => criteria[k]?.ok);
writeFileSync(join(ROOT, "build", "gates", "JWSIM_3D_TABLERO_ARMAR_E2E.json"), JSON.stringify({ ok, criteria }, null, 2));
console.log(`JWSIM_3D_TABLERO_ARMAR_E2E=${ok ? "PASS" : "FAIL"}`);
