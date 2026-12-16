// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Prueba E2E del tablero 3D con la biblioteca de piezas JW Panel (Electron +
// Playwright). La biblioteca no viene con el Sim: con su carpeta en
// JWSIM_BIBLIOTECA se prueban todos los criterios; sin ella, solo que el
// gabinete mural sigue con los modelos genéricos (SIN_BIBLIOTECA) y CABLEADO.
//   CARGA      la biblioteca se lee y sus modelos se abren
//   PIEZAS     en el gabinete mural, cada equipo con ficha usa su modelo y su
//              medida (ancho × alto de la ficha), y el riel y la canaleta
//   PUERTA_Y_GABINETE  piloto y zumbador con su modelo, bornes del selector de
//              su ficha, y cuerpo y puerta del gabinete de su ficha
//   BORNES     cada cable sale del borne de la ficha (misma X, Y y Z)
//   SIN_FICHA  lo que no tiene ficha sigue con el modelo genérico
//   SECCION    la sección automática sale de la protección del tramo; una
//              sección puesta a mano que es chica para su protección o que no
//              entra en el borne (rango de la ficha) da aviso, y se guarda
//   PLANOS     los planos traen la hoja «Lista de cables»
//   CABLEADO   cada cable tiene su largo por la red de canaletas y cada
//              canaleta su llenado
// Capturas en build/gates/3d-biblioteca/.
// En Linux sin pantalla: xvfb-run -a node app/tests/e2e-3d-biblioteca.mjs
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { _electron as electron } from "playwright";

const APP = resolve(import.meta.dirname, "..");
const ROOT = resolve(APP, "..");
const LIBDIR = process.env.JWSIM_BIBLIOTECA;
const log = (m) => console.log(`[e2e] ${m}`);
const CON = !!LIBDIR && existsSync(join(LIBDIR, "indice.json"));
if (!CON) log("Sin JWSIM_BIBLIOTECA: se prueba solo el gabinete mural con modelos genéricos");
const OUT = join(ROOT, "build", "gates", CON ? "3d-biblioteca" : "3d-biblioteca-sin");
mkdirSync(OUT, { recursive: true });
const workspace = mkdtempSync(join(tmpdir(), "jwsim-ws-"));
const userData = mkdtempSync(join(tmpdir(), "jwsim-ud-"));
const criteria = {};
const ficha = (id) => JSON.parse(readFileSync(join(LIBDIR, "piezas", `${id}.json`), "utf8"));

createRequire(import.meta.url)("electron");
const args = [APP, `--user-data-dir=${userData}`];
if (process.platform === "linux" && process.getuid?.() === 0) args.unshift("--no-sandbox");
const errores = [];
const app = await electron.launch({ args, env: { ...process.env, JWSIM_BIBLIOTECA: CON ? LIBDIR : "", JWSIM_WORKSPACE: workspace, JWSIM_HOME: join(ROOT, ".jwsim") } });
const win = await app.firstWindow();
win.on("pageerror", (e) => errores.push(String(e?.message ?? e)));
await win.setViewportSize?.({ width: 1500, height: 950 }).catch(() => {});
await win.waitForSelector(".monaco-editor .view-lines", { timeout: 60000 });
await win.waitForFunction(() => window.jwsimTest.archs().length > 0, null, { timeout: 20000 });
const t = (fn, ...a) => win.evaluate(fn, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return true;
    await sleep(150);
  }
  return false;
};

// Tablero de mando de un motor monofásico, con piezas de la biblioteca y una
// (el relé K1) que no tiene ficha.
const ESCENA = {
  devices: [
    { id: "Q0", type: "jwsim/breaker", x: 40, y: 40, params: { poles: "2P", In: "16", curve: "C" } },
    { id: "Q1", type: "jwsim/rcd", x: 140, y: 40, params: {} },
    { id: "Q4", type: "jwsim/breaker", x: 240, y: 40, params: { poles: "2P", In: "4", curve: "C" } },
    { id: "QM1", type: "jwsim/motor-protector", x: 340, y: 40, params: {} },
    { id: "KM1", type: "jwsim/contactor", x: 340, y: 200, params: { coil: "230VAC" } },
    { id: "PS1", type: "jwsim/power-24vdc", x: 480, y: 40, params: { model: "MDR-20" } },
    { id: "KT1", type: "jwsim/timer-cyclic", x: 480, y: 200, params: {} },
    { id: "K1", type: "jwsim/relay", x: 600, y: 200, params: {} },
    { id: "K2", type: "jwsim/relay", x: 700, y: 200, params: { coil: "230VAC" } },
    { id: "H1", type: "jwsim/lamp", x: 700, y: 200, params: {} },
    { id: "HA1", type: "jwsim/buzzer", x: 760, y: 200, params: {} },
    { id: "S1", type: "jwsim/selector-3", x: 820, y: 200, params: {} },
    { id: "plc", type: "jwsim/jwplc-basic", x: 40, y: 400, params: {} },
    { id: "M1", type: "jwsim/motor-1ph", x: 340, y: 400, params: {} },
  ],
  wiring: [
    { from: "Q0.2", to: "Q1.1" },
    { from: "Q0.4", to: "Q1.3" },
    { from: "Q1.2", to: "Q4.1" },
    { from: "Q1.4", to: "Q4.3" },
    { from: "Q1.2", to: "QM1.1" },
    { from: "QM1.2", to: "KM1.1" },
    { from: "Q4.2", to: "PS1.L" },
    { from: "Q4.4", to: "PS1.N" },
    { from: "Q4.2", to: "KT1.A1" },
    { from: "KT1.18", to: "KM1.A1" },
    { from: "KM1.A2", to: "Q4.4" },
    { from: "KT1.A2", to: "Q4.4" },
    { from: "KM1.13", to: "H1.X1" },
    { from: "PS1.+V1", to: "K1.A1" },
    { from: "KM1.2", to: "M1.U1" },
    { from: "H1.X2", to: "Q4.4" },
    { from: "Q4.2", to: "S1.13" },
    { from: "S1.14", to: "HA1.+" },
    { from: "HA1.-", to: "Q4.4" },
  ],
  plant3d: { panel: { size: [0.4, 0.6, 0.2] } },
};
try {
  await t(() => window.jwsimTest.pickExercise("01-marcha-parada"));
  await sleep(1500);
  await t((sc) => {
    window.JwsimScene.load(sc);
    window.jwsimTest.scene.view("3d");
  }, ESCENA);
  if (!CON) {
    await until(() => t(() => !!window.Jwsim3D.boardDev("Q0")), 15000);
    await sleep(1500);
    const lib = await t(() => window.Jwsim3D.biblioteca());
    const q0 = await t(() => window.Jwsim3D.boardDev("Q0"));
    criteria.SIN_BIBLIOTECA = { pass: !lib.lista && !lib.tablero && !!q0 && Math.abs(q0.w - 0.036) < 1e-6 && Math.abs(q0.h - 0.085) < 1e-6, detail: `Q0 genérico de ${q0?.w} × ${q0?.h} m` };
  }
  const loaded = !CON || await until(() => t(() => window.Jwsim3D.biblioteca().lista && !!window.Jwsim3D.biblioteca().tablero), 20000);
  const lib = await t(() => window.Jwsim3D.biblioteca());
  if (CON) {
  criteria.CARGA = { pass: loaded && lib.fichas > 0, detail: `versión ${lib.version}, ${lib.fichas} fichas` };
  await sleep(1200);
  const usadas = Object.fromEntries((lib.tablero?.piezas ?? []).map((p) => [p.id, p.pieza]));
  const ESPERA = { Q0: "termomagnetico-2p-c16", Q1: "diferencial-2p-25a-30ma", Q4: "termomagnetico-2p-c4", QM1: "guardamotor-1-1.6a", KM1: "contactor-9a-220vac", PS1: "fuente-24vdc-1a", KT1: "temporizador-ciclico-asimetrico" };
  const mal = [];
  for (const [id, pz] of Object.entries(ESPERA)) {
    if (usadas[id] !== pz) mal.push(`${id}: ${usadas[id] ?? "genérico"} en vez de ${pz}`);
    const e = ficha(pz).envolvente_mm.estatica;
    const d = await t((i) => window.Jwsim3D.boardDev(i), id);
    const w = (e.max[0] - e.min[0]) / 1000;
    const h = (e.max[1] - e.min[1]) / 1000;
    if (!d || Math.abs(d.w - w) > 0.0006 || Math.abs(d.h - h) > 0.0006) mal.push(`${id}: mide ${d?.w}×${d?.h}, la ficha ${w}×${h}`);
  }
  if (!lib.tablero?.riel || !lib.tablero?.canaleta) mal.push("riel o canaleta genéricos");
  criteria.PIEZAS = { pass: mal.length === 0, detail: mal.join("; ") || `${Object.keys(ESPERA).length} equipos, riel ${lib.tablero?.riel}, canaleta ${lib.tablero?.canaleta}` };
  const puerta = { H1: "piloto-22mm-verde-220vac", HA1: "zumbador-22mm-220vac", S1: "selector-22mm-3pos-2na" };
  const malP = Object.entries(puerta).filter(([id, pz]) => usadas[id] !== pz).map(([id]) => `${id}: ${usadas[id] ?? "genérico"}`);
  if (lib.tablero?.gabinete !== "gabinete-600x400x200") malP.push(`gabinete ${lib.tablero?.gabinete ?? "genérico"}`);
  criteria.PUERTA_Y_GABINETE = { pass: malP.length === 0, detail: malP.join("; ") || `piloto, zumbador y bornes del selector de sus fichas; ${lib.tablero.gabinete}` };
  // Selector y temporizador: modelo de la ficha con sus partes móviles (v0.6.1+).
  const solo = Object.fromEntries((lib.tablero?.piezas ?? []).filter((q) => q.soloBornes).map((q) => [q.id, true]));
  const moviles = ["S1", "KT1"].filter((id) => usadas[id] && ficha(usadas[id]).partes_moviles?.length);
  const malM = moviles.filter((id) => solo[id]);
  // Equipos del riel (v0.6.3+): cada parte móvil de su ficha llega como nodo.
  const delRiel = (lib.tablero?.piezas ?? []).filter((q) => q.nodos && !q.de && ficha(q.pieza).partes_moviles?.length);
  for (const q of delRiel) {
    const falta = ficha(q.pieza).partes_moviles.map((pm) => pm.nodo).filter((n) => !q.nodos.includes(n));
    if (falta.length) malM.push(`${q.id} sin ${falta.join(", ")}`);
    else moviles.push(`${q.id} (${q.nodos.join(", ")})`);
  }
  criteria.MOVILES = { pass: malM.length === 0, detail: malM.length ? `solo bornes o sin nodo: ${malM.join(", ")}` : `modelo de ficha con partes móviles: ${moviles.join(", ") || "ninguno (biblioteca sin partes móviles)"}` };
  // Relé: K1 (24 VDC) con la ficha del relé de interfaz si la biblioteca la trae (v0.6.2+);
  // K2 (bobina 230 VAC) no tiene ficha y sigue con el modelo genérico.
  const hayRele = existsSync(join(LIBDIR, "piezas", "rele-interfaz-2co-24vdc.json"));
  criteria.RELE = { pass: hayRele ? usadas.K1 === "rele-interfaz-2co-24vdc" : !("K1" in usadas), detail: `K1: ${usadas.K1 ?? "genérico"}` };
  criteria.SIN_FICHA = { pass: !("K2" in usadas) && !!(await t(() => window.Jwsim3D.boardDev("K2"))), detail: "K2 (relé de 230 VAC) con su modelo genérico" };

  // Bornes: el punto donde llega cada cable frente al borne de la ficha.
  const malB = [];
  const AP = ficha(lib.tablero.riel).apoyo_aparatos.plano_z_mm;
  for (const [end, pz, nombre] of [["Q0.2", ESPERA.Q0, "2"], ["Q1.3", ESPERA.Q1, "N1"], ["QM1.1", ESPERA.QM1, "1L1"], ["KM1.A1", ESPERA.KM1, "A1"], ["KM1.13", ESPERA.KM1, "13NO"], ["PS1.L", ESPERA.PS1, "L"], ["PS1.+V1", ESPERA.PS1, "+V"], ["KT1.18", ESPERA.KT1, "18"]]) {
    const f = ficha(pz);
    const b = f.bornes.find((x) => x.nombre === nombre);
    const e = f.envolvente_mm.estatica;
    const got = await t((x) => window.Jwsim3D.bornePlaca(x), end);
    const d = await t((i) => window.Jwsim3D.boardDev(i), end.split(".")[0]);
    if (!got || !d) {
      malB.push(`${end}: sin punto`);
      continue;
    }
    // En milímetros desde el origen de la pieza (eje del riel, plano de apoyo).
    const mm = [(got[0] - (d.x + d.w / 2)) * 1000 + (e.max[0] + e.min[0]) / 2, (got[1] - (d.y + d.h / 2)) * 1000 + (e.max[1] + e.min[1]) / 2, got[2] * 1000 - AP];
    const err = Math.max(...mm.map((v, i) => Math.abs(v - b.pos_mm[i])));
    if (err > 0.6) malB.push(`${end}: ${mm.map((v) => v.toFixed(1))} en vez de ${b.pos_mm}`);
  }
  criteria.BORNES = { pass: malB.length === 0, detail: malB.join("; ") || "8 bornes en el lugar de su ficha" };
  }
  const cab = await t(() => window.Jwsim3D.cableado());
  const sinLargo = (cab?.cables ?? []).filter((c) => !(c.largo > 0.03 && c.largo < 3));
  const puente = cab?.cables.find((c) => c.de === "Q0.2" && c.a === "Q1.1");
  const llenos = Object.entries(cab?.canaletas ?? {});
  criteria.CABLEADO = {
    pass: !!cab && cab.cables.length === ESCENA.wiring.length && sinLargo.length <= (CON ? 0 : 2) && puente?.largo < 0.6 && llenos.length > 0 && llenos.every(([, f]) => f.llenado > 0 && f.llenado < 1),
    detail: cab ? `${cab.cables.length} cables, ${cab.total} m; Q0.2→Q1.1 ${puente?.largo} m; llenado ${llenos.map(([id, f]) => `${id} ${Math.round(f.llenado * 100)} %`).join(", ")}${sinLargo.length ? `; sin largo: ${sinLargo.map((c) => `${c.de}→${c.a}`).join(", ")}` : ""}` : "sin datos",
  };
  // Sección: automática por protección; a mano, con avisos.
  const rv0 = await t(() => window.JwsimScene.revisarCables());
  const iTr = ESCENA.wiring.findIndex((w) => w.from === "Q0.2");
  const iMo = ESCENA.wiring.findIndex((w) => w.to === "Q4.1");
  const iBo = ESCENA.wiring.findIndex((w) => w.to === "KM1.A1");
  const ESC2 = structuredClone(ESCENA);
  ESC2.wiring[iMo].seccion = 1.5;
  ESC2.wiring[iBo].seccion = 6;
  await t((sc) => {
    window.JwsimScene.load(sc);
    window.Jwsim3D.onSpec?.();
    window.jwsimTest.scene.view("3d");
  }, ESC2);
  await until(() => t((i) => window.Jwsim3D.cableado()?.cables?.[i]?.seccion === 6, iBo), 8000);
  const rv = await t(() => window.JwsimScene.revisarCables());
  const cab2 = await t(() => window.Jwsim3D.cableado());
  const guard = await t(() => window.jwsimTest.scene.spec().wiring.map((w) => w.seccion ?? null));
  const tipos = (r) => (r?.avisos ?? []).map((a) => a.tipo).join(",");
  criteria.SECCION = {
    pass: rv0[iTr]?.auto && rv0[iTr].seccion === 2.5 && rv0[iTr].proteccion?.id === "Q0" && tipos(rv[iMo]) === "chica" && (CON ? tipos(rv[iBo]).startsWith("no-entra") : true) && cab2?.cables[iMo]?.avisos?.length > 0 && guard[iMo] === 1.5 && guard[iBo] === 6 && guard[iTr] === null,
    detail: `Q0.2→Q1.1 automática ${rv0[iTr]?.seccion} mm² por ${rv0[iTr]?.proteccion?.id}; Q1.2→Q4.1 a 1,5: ${tipos(rv[iMo]) || "sin aviso"}; …→KM1.A1 a 6: ${tipos(rv[iBo]) || "sin aviso"}`,
  };
  const modelo = await t((sc) => window.jwsim.sceneIec(sc, "Prueba", window.Jwsim3D.panelLayoutLive()), ESC2);
  const hojas = (modelo?.sheets ?? []).map((s) => s.title);
  const hc = (modelo?.sheets ?? []).find((s) => /^Lista de cables/.test(s.title));
  criteria.PLANOS = { pass: !!hc && hc.tables?.[0]?.rows?.length === ESCENA.wiring.length && hc.tables.some((x) => x.title === "Llenado de canaletas"), detail: hc ? `hoja «${hc.title}» con ${hc.tables[0].rows.length} cables` : `sin hoja de cables: ${hojas.join(", ")}` };
  await win.locator("#view3d-canvas").screenshot({ path: join(OUT, "tablero.png") });
  const pa = await t(() => window.Jwsim3D.panelAt());
  if (pa) {
    const [x, y, z, , , b] = pa;
    await t(([p, q]) => window.Jwsim3D.camera(p, q), [[x + 0.1, y + b + 0.33, z + 0.75], [x + 0.02, y + b + 0.3, z]]);
    await sleep(900);
    await win.locator("#view3d-canvas").screenshot({ path: join(OUT, "placa.png") });
    await t(([p, q]) => window.Jwsim3D.camera(p, q), [[x - 0.02, y + b + 0.52, z + 0.2], [x - 0.07, y + b + 0.47, z - 0.08]]);
    await sleep(900);
    await win.locator("#view3d-canvas").screenshot({ path: join(OUT, "detalle.png") });
    await t(([p, q]) => window.Jwsim3D.camera(p, q), [[x - 0.95, y + b + 0.4, z + 0.45], [x - 0.25, y + b + 0.33, z + 0.25]]);
    await sleep(900);
    await win.locator("#view3d-canvas").screenshot({ path: join(OUT, "puerta.png") });
    await t(([p, q]) => window.Jwsim3D.camera(p, q), [[x + 0.25, y + b + 0.45, z + 1.0], [x - 0.1, y + b + 0.3, z + 0.1]]);
    await sleep(900);
    await win.locator("#view3d-canvas").screenshot({ path: join(OUT, "conjunto.png") });
    await t(([p, q]) => window.Jwsim3D.camera(p, q), [[x - 0.05, y + b + 0.3, z + 0.65], [x - 0.3, y + b + 0.28, z + 0.15]]);
    await sleep(900);
    await win.locator("#view3d-canvas").screenshot({ path: join(OUT, "mazo.png") });
    await t(([p, q]) => window.Jwsim3D.camera(p, q), [[x + 0.05, y + b + 0.12, z + 0.45], [x + 0.05, y + b + 0.1, z - 0.05]]);
    await sleep(900);
    await win.locator("#view3d-canvas").screenshot({ path: join(OUT, "bornera.png") });
    // De cerca: perillas del temporizador y manija del selector (en I).
    const kt = await t(() => window.Jwsim3D.puntoDe("KT1"));
    if (kt) {
      await t(([p, q]) => window.Jwsim3D.camera(p, q), [[kt[0] + 0.06, kt[1] + 0.03, kt[2] + 0.2], [kt[0], kt[1], kt[2] + 0.04]]);
      await sleep(900);
      await win.locator("#view3d-canvas").screenshot({ path: join(OUT, "temporizador.png") });
    }
    await t(() => window.JwsimScene.act?.("S1", "position", -1));
    await sleep(600);
    const s1 = await t(() => window.Jwsim3D.puntoDe("S1"));
    if (s1) {
      await t(([p, q]) => window.Jwsim3D.camera(p, q), [[s1[0] - 0.12, s1[1] + 0.05, s1[2] + 0.22], [s1[0], s1[1], s1[2]]]);
      await sleep(900);
      await win.locator("#view3d-canvas").screenshot({ path: join(OUT, "selector.png") });
    }
  }
  // Enfocar al caminar: zoom ×4 con transición y vuelta a la vista normal.
  const z0 = await t(() => (window.Jwsim3D.walk.start(), window.Jwsim3D.walk.state()));
  await t(() => window.Jwsim3D.walk.enfocar(true, 4));
  await sleep(150);
  const zMid = await t(() => window.Jwsim3D.walk.state().zoom);
  // La transición va por cuadros: con pocos FPS (xvfb) tarda más.
  await until(() => t(() => Math.abs(window.Jwsim3D.walk.state().zoom - 4) < 0.02), 4000);
  const zIn = await t(() => window.Jwsim3D.walk.state());
  await win.locator("#view3d-canvas").screenshot({ path: join(OUT, "enfocar.png") });
  await t(() => window.Jwsim3D.walk.enfocar(false));
  await until(() => t((f) => Math.abs(window.Jwsim3D.walk.state().fov - f) < 0.05, z0.fov), 4000);
  const zOut = await t(() => window.Jwsim3D.walk.state());
  await t(() => window.Jwsim3D.walk.stop());
  criteria.ENFOCAR = { pass: zMid > 1.05 && zMid < 3.95 && Math.abs(zIn.zoom - 4) < 0.02 && zIn.fov < z0.fov / 3 && Math.abs(zOut.fov - z0.fov) < 0.05, detail: `fov ${z0.fov.toFixed(1)}° → ${zIn.fov.toFixed(1)}° (×${zIn.zoom.toFixed(2)}, a mitad ×${zMid.toFixed(2)}) → ${zOut.fov.toFixed(1)}°` };
  criteria.SIN_ERRORES = { pass: errores.length === 0, detail: errores.join("; ") || "sin errores en la página" };
} catch (e) {
  criteria.ERROR = { pass: false, detail: String(e?.stack ?? e) };
} finally {
  await app.close();
}
const ok = Object.values(criteria).every((c) => c.pass);
for (const [k, c] of Object.entries(criteria)) log(`${c.pass ? "OK  " : "FAIL"} ${k}: ${c.detail}`);
process.exit(ok ? 0 : 1);
