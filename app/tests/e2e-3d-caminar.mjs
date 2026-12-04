// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Prueba E2E de la vista «Caminar» de la Planta 3D (Electron + Playwright),
// con la arquitectura 01 (bombeo de edificio):
//   BOTON        el botón «Caminar» aparece con el edificio y no en un ejercicio sin él
//   RECORRIDO    caminando de verdad (con choques) se va de la calle, por la
//                puerta y los 5 pisos de escalera, hasta la azotea
//   MUROS        no se atraviesa la fachada ni la baranda de la azotea
//   SALIR        «Salir» devuelve la cámara de órbita donde estaba
//   MANDO        (con la simulación en marcha) en la azotea, el clic con el
//                mouse capturado acciona el selector S1 que está en la mira
// Capturas en build/gates/3d-caminar/.
// En Linux sin pantalla: xvfb-run -a node app/tests/e2e-3d-caminar.mjs [--sin-marcha]
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { _electron as electron } from "playwright";

const APP = resolve(import.meta.dirname, "..");
const ROOT = resolve(APP, "..");
const OUT = join(ROOT, "build", "gates", "3d-caminar");
mkdirSync(OUT, { recursive: true });
const workspace = mkdtempSync(join(tmpdir(), "jwsim-ws-"));
const userData = mkdtempSync(join(tmpdir(), "jwsim-ud-"));
if (process.env.JWSIM_PACKAGE) writeFileSync(join(userData, "preferencias.json"), JSON.stringify({ paquete: process.env.JWSIM_PACKAGE }));
const log = (m) => console.log(`[e2e] ${m}`);
const criteria = {};
const conMarcha = !process.argv.includes("--sin-marcha");

createRequire(import.meta.url)("electron");
const args = [APP, `--user-data-dir=${userData}`];
if (process.platform === "linux" && process.getuid?.() === 0) args.unshift("--no-sandbox");
const app = await electron.launch({ args, env: { ...process.env, JWSIM_WORKSPACE: workspace, JWSIM_HOME: join(ROOT, ".jwsim") } });
const win = await app.firstWindow();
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
const shot = (name) => win.locator("#view3d").screenshot({ path: join(OUT, `${name}.png`) });

try {
  // El botón «Caminar» también aparece en plantas sin edificio (como montacargas o neumática).
  await t(() => window.jwsimTest.pickArch("02-montacargas"));
  await sleep(2000);
  await t(() => window.jwsimTest.scene.view("3d"));
  await until(() => t(() => !!window.Jwsim3D?.panelAt?.()), 8000);
  await until(() => t(() => document.getElementById("view3d-walk")?.hidden === false), 4000);
  const sinEdificio = await t(() => document.getElementById("view3d-walk")?.hidden === false);

  await t(() => window.jwsimTest.pickArch("01-bombeo-edificio"));
  await sleep(2000);
  await t(() => window.jwsimTest.scene.view("3d"));
  await until(() => t(() => !!window.Jwsim3D?.panelAt?.()), 8000);
  await until(() => t(() => document.getElementById("view3d-walk")?.hidden === false), 4000);
  const conBoton = await t(() => document.getElementById("view3d-walk")?.hidden === false);
  // Botones de la barra de la Planta 3D: ninguno encima de otro.
  const solapes = await t(() => {
    const bs = [...document.querySelectorAll("#view3d button")].filter((b) => b.offsetParent && getComputedStyle(b).position === "absolute");
    const out = [];
    const r = bs.map((b) => b.getBoundingClientRect());
    for (let i = 0; i < bs.length; i++)
      for (let j = i + 1; j < bs.length; j++)
        if (r[i].left < r[j].right - 1 && r[j].left < r[i].right - 1 && r[i].top < r[j].bottom - 1 && r[j].top < r[i].bottom - 1) out.push(`${bs[i].textContent.trim()} / ${bs[j].textContent.trim()}`);
    return out;
  });
  criteria.SIN_TRASLAPE = { pass: solapes.length === 0, detail: solapes.length ? solapes.join(", ") : "botones sin traslape" };
  criteria.BOTON = { pass: sinEdificio && conBoton, detail: `montacargas ${sinEdificio ? "con" : "sin"} botón · bombeo ${conBoton ? "con" : "sin"} botón` };
  await shot("00-orbita");
  const orbita = await t(() => window.Jwsim3D.cameraPos?.() ?? null);

  // Entrar: la calle, mirando la puerta.
  await win.click("#view3d-walk");
  await sleep(700);
  await shot("01-calle");

  // Muro: de frente a la fachada de los departamentos (a la izquierda de la puerta) no se pasa.
  await t(() => window.Jwsim3D.walk.put(2, 5, 0, 0));
  const choque = await t(() => {
    const w = window.Jwsim3D.walk;
    // Camina 6 m hacia −z (hacia la fachada) con pasos de 1/30 s.
    const s0 = w.state();
    for (let i = 0; i < 180; i++) w.__paso?.(1 / 30, ["KeyW"]);
    return { antes: s0, despues: w.state() };
  });

  // Recorrido completo de la calle a la azotea, caminando con choques.
  const res = await t(() => {
    const w = window.Jwsim3D.walk;
    w.stop();
    w.start();
    return w.followRoute(300);
  });
  criteria.RECORRIDO = { pass: !!res.ok && Math.abs(res.y - res.roofY) < 0.1, detail: `${res.ok ? "llegó" : "se trabó en el punto " + res.punto} · y = ${res.y?.toFixed(2)} m (azotea ${res.roofY?.toFixed(2)}) · ${res.t?.toFixed(0)} s caminando · ${res.donde ?? ""}` };
  // Altura libre: en todo el recorrido la losa o el tramo de arriba quedan sobre la cabeza.
  criteria.CABEZA = { pass: (res.libre?.h ?? 0) >= 2.0, detail: `altura libre mínima ${res.libre?.h} m en x ${res.libre?.x}, y ${res.libre?.y}, z ${res.libre?.z} (mínimo 2,0 m) · escalera ${res.libreEsc?.h} m en y ${res.libreEsc?.y}, z ${res.libreEsc?.z}` };
  await sleep(400);
  await shot("04-azotea-llegada");

  // Baranda de la azotea: hacia la calle (+z) desde el borde no se cae.
  const baranda = await t(() => {
    const w = window.Jwsim3D.walk;
    const s = w.state();
    for (let i = 0; i < 300; i++) w.__paso?.(1 / 30, ["KeyS"]);
    return { antes: s, despues: w.state() };
  });
  criteria.MUROS = {
    pass: choque.despues.z > 3 && Math.abs(baranda.despues.y - baranda.antes.y) < 0.05,
    detail: `fachada: z ${choque.antes.z.toFixed(2)} → ${choque.despues.z.toFixed(2)} · azotea: y ${baranda.antes.y.toFixed(2)} → ${baranda.despues.y.toFixed(2)}`,
  };

  // Rueda del mouse: aleja la cámara y vuelve a primera persona.
  const rueda = await t(() => {
    const c = document.getElementById("view3d-canvas");
    const w = window.Jwsim3D.walk;
    const d0 = w.state().dist;
    c.dispatchEvent(new WheelEvent("wheel", { deltaY: 600, bubbles: true, cancelable: true }));
    const dOut = w.state().dist;
    c.dispatchEvent(new WheelEvent("wheel", { deltaY: -1000, bubbles: true, cancelable: true }));
    const dIn = w.state().dist;
    return { d0, dOut, dIn };
  });
  criteria.RUEDA = {
    pass: rueda.d0 === 0 && rueda.dOut > 1.5 && rueda.dOut <= 2.4 && rueda.dIn === 0,
    detail: `dist ${rueda.d0} → ${rueda.dOut.toFixed(2)} m → ${rueda.dIn}`,
  };

  // Doble Espacio: activa el vuelo libre, sube, vuelve a doble Espacio y cae a la azotea.
  const dobleEspacio = () =>
    t(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { code: "Space", key: " ", bubbles: true }));
      window.dispatchEvent(new KeyboardEvent("keyup", { code: "Space", key: " ", bubbles: true }));
      await new Promise((r) => setTimeout(r, 80));
      window.dispatchEvent(new KeyboardEvent("keydown", { code: "Space", key: " ", bubbles: true }));
      window.dispatchEvent(new KeyboardEvent("keyup", { code: "Space", key: " ", bubbles: true }));
      return window.Jwsim3D.walk.state().fly;
    });
  const flyOn = await dobleEspacio();
  const ySubio = await t(() => {
    const w = window.Jwsim3D.walk;
    for (let i = 0; i < 30; i++) w.__paso(1 / 30, ["Space", "KeyW"]);
    return w.state().y;
  });
  const flyOff = await dobleEspacio();
  const yCayo = await t(() => {
    const w = window.Jwsim3D.walk;
    for (let i = 0; i < 60; i++) w.__paso(1 / 30, []);
    return w.state();
  });
  criteria.VOLAR = {
    pass: flyOn === true && ySubio > res.roofY + 3 && flyOff === false && Math.abs(yCayo.y - res.roofY) < 0.1,
    detail: `fly ${flyOn} → y=${ySubio.toFixed(2)} m → doble Espacio (${flyOff}) → cayó a y=${yCayo.y.toFixed(2)} m`,
  };

  // Borde de resaltado: al apuntar a la puerta del tablero se sombrea con borde, y al mirar a otro lado se quita.
  await t(() => window.Jwsim3D.walk.apuntar("Tablero"));
  await sleep(150);
  const hiDoor = await t(() => window.Jwsim3D.highlighted());
  await t(() => window.Jwsim3D.walk.put(2, 10, 0, 0, 0));
  await sleep(150);
  const hiNada = await t(() => window.Jwsim3D.highlighted());
  criteria.BORDE = {
    pass: !!hiDoor && hiDoor.startsWith("door|") && hiNada === null,
    detail: `puerta=${hiDoor ?? "null"} · sin mira=${hiNada ?? "null"}`,
  };

  // Salir.
  await win.click("#vw-exit");
  await sleep(500);
  const despues = await t(() => window.Jwsim3D.cameraPos?.() ?? null);
  criteria.SALIR = { pass: !!orbita && !!despues && orbita.every((v, i) => Math.abs(v - despues[i]) < 0.05) && (await t(() => !window.Jwsim3D.walk.active)), detail: `${JSON.stringify(orbita)} → ${JSON.stringify(despues)}` };

  // En vista órbita, pasar el mouse sobre la manija del tablero cerrado la resalta con borde.
  await t(() => window.Jwsim3D.door(false));
  await sleep(1400);
  const ptTablero = await t(() => window.Jwsim3D.screenOf("Tablero"));
  if (ptTablero) await win.mouse.move(ptTablero[0], ptTablero[1]);
  await sleep(150);
  const hiHover = await t(() => window.Jwsim3D.highlighted());
  await win.mouse.move(10, 10);
  await sleep(150);
  const hiLeave = await t(() => window.Jwsim3D.highlighted());
  await t(() => window.Jwsim3D.door(true));
  await sleep(1400);
  criteria.BORDE_ORBITA = {
    pass: !!hiHover && hiHover.startsWith("door|") && hiLeave === null,
    detail: `hover=${hiHover ?? "null"} · fuera=${hiLeave ?? "null"}`,
  };

  // Escenas para mirar: ingreso, escalera, caseta, azotea mirando el tablero.
  for (const [name, x, z, yaw, pitch, y] of await t(() => window.Jwsim3D.walk.vistas())) {
    await t(([a, b, c, d, e]) => window.Jwsim3D.walk.put(a, b, c, d, e), [x, z, yaw, pitch, y]);
    await sleep(500);
    await shot(name);
  }
  await t(() => window.Jwsim3D.walk.stop());

  if (conMarcha) {
    await win.click("#btn-run");
    const ok = await until(() => t(() => window.jwsimTest.status() === "running"), 300000);
    if (!ok) throw new Error("la simulación no arrancó");
    await t(() => window.jwsimTest.scene.view("3d"));
    await sleep(1500);
    // En la azotea, frente al tablero, apuntando al selector S1.
    const apunto = await t(() => window.Jwsim3D.walk.apuntar("S1"));
    const before = await t(() => window.jwsimTest.scene.snapshot()?.devices.find((d) => d.id === "S1")?.actions?.position ?? 0);
    // Captura del mouse simulada: el clic con la mira en S1 lo acciona.
    await t(() => window.Jwsim3D.walk.clicMira());
    const turned = await until(async () => Number(await t(() => window.jwsimTest.scene.snapshot()?.devices.find((d) => d.id === "S1")?.actions?.position ?? 0)) !== Number(before), 4000);
    await sleep(600);
    await shot("08-azotea-mando-s1");
    // La puerta del tablero se abre o cierra con la mira puesta en ella (no hay botón aparte).
    await t(() => window.Jwsim3D.door(true));
    await sleep(1500);
    const enPuerta = await t(() => window.Jwsim3D.walk.apuntar("Tablero"));
    await t(() => window.Jwsim3D.walk.clicMira());
    await sleep(1600);
    const cerrada = await t(() => window.Jwsim3D.door());
    await shot("09-puerta-cerrada");
    // Cerrada, la hoja quedó en otro lugar: se vuelve a poner en la mira.
    const enCerrada = await t(() => window.Jwsim3D.walk.apuntar("Tablero"));
    await t(() => window.Jwsim3D.walk.clicMira());
    await sleep(1600);
    const abierta = await t(() => window.Jwsim3D.door());
    const sinBotonPuerta = await t(() => !document.getElementById("view3d-door"));
    criteria.PUERTA = { pass: enPuerta === "Tablero" && enCerrada === "Tablero" && cerrada === 0 && abierta < -1.5 && sinBotonPuerta, detail: `mira en ${enPuerta ?? "nada"} · clic → ${cerrada} · clic → ${abierta} · ${sinBotonPuerta ? "sin" : "con"} botón aparte` };
    criteria.MANDO = { pass: apunto === "S1" && turned, detail: `mira en ${apunto ?? "nada"} · S1 ${before} → ${turned ? "cambió" : "sin cambio"}` };
  }
} catch (e) {
  criteria.ERROR = { pass: false, detail: String(e?.stack ?? e) };
} finally {
  await app.close();
}
const ok = Object.values(criteria).every((c) => c.pass);
for (const [k, c] of Object.entries(criteria)) log(`${c.pass ? "OK  " : "FAIL"} ${k}: ${c.detail}`);
console.log(`JWSIM_3D_CAMINAR_E2E=${ok ? "PASS" : "FAIL"}`);
process.exit(ok ? 0 : 1);
