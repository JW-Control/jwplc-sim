// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Banco de prueba por consola de la escena del invernadero ventilado.
//
// Uso (desde la raíz de jwplc-sim, con los dos componentes enlazados):
//   node sdk/examples/invernadero-ventilado/probar-escena.mjs
//   node sdk/examples/invernadero-ventilado/probar-escena.mjs --dia   (24 h en Auto, tarda ~20 min)
//
// Recorre Auto, disparo de un guardamotor, 0 y Manual, y revisa que ningún
// contactor dé un pulso corto (< 1 s): el mismo tipo de golpe que el Sim
// encontró en el lavado del JWPLC Laundry (DER 44 ms).

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { Scene } from "../../../scene/scene.mjs";
import { registryWithInstalled } from "../../../cli/lib/device.mjs";

const AQUI = dirname(fileURLToPath(import.meta.url));
const proj = JSON.parse(readFileSync(join(AQUI, "escena", "invernadero_ventilado.jwsim"), "utf8"));
const reg = await registryWithInstalled();
const S = 1_000_000_000n;
const fallas = [];
const verificar = (ok, msg) => { if (!ok) fallas.push(msg); };

/** Escena con registro de pulsos de los contactores. */
function nueva() {
  const sc = new Scene(proj.scene, { registry: reg });
  const est = { t: 0n, on: { KM1: null, KM2: null }, arranques: { KM1: 0, KM2: 0 }, pulsos: [] };
  sc.evaluate(0n);
  const mirar = () => {
    for (const k of ["KM1", "KM2"]) {
      const e = !!sc.output(k, "energized");
      if (e && est.on[k] === null) { est.on[k] = est.t; est.arranques[k]++; }
      if (!e && est.on[k] !== null) {
        if (est.t - est.on[k] < S) est.pulsos.push(`${k} ${Number(est.t - est.on[k]) / 1e6} ms a los ${Number(est.t / S)} s`);
        est.on[k] = null;
      }
    }
  };
  // Pasos de 0,5 s para ver pulsos cortos sin recorrer cada evento.
  const avanzar = (seg) => { const fin = est.t + BigInt(Math.round(seg * 1000)) * 1_000_000n; while (est.t < fin) { est.t += 500_000_000n; sc.advanceTo(est.t); mirar(); } };
  const accion = (id, a, v) => { sc.act(id, a, v, est.t); mirar(); };
  return { sc, est, avanzar, accion, o: (id, k) => sc.output(id, k) };
}

const r1 = (x) => Math.round(x * 10) / 10;
function linea(e, tag) {
  const { o, est } = e;
  console.log(`${tag.padEnd(26)} ${String(Number(est.t / S)).padStart(5)} s  hora ${o("INV1", "hora").toFixed(2)}  B2 ${r1(o("INV1", "t2"))} °C  KM1 ${o("KM1", "energized") ? 1 : 0} KM2 ${o("KM2", "energized") ? 1 : 0}  M ${[1, 2, 3, 4, 5].map((i) => (o("M" + i, "running") ? 1 : 0)).join("")}  H3 ${o("H3", "lit") ? 1 : 0} HA ${o("HA1", "sounding") ? 1 : 0}`);
}

// 1. Recorrido de mando (desde las 8:00)
{
  const e = nueva();
  const { o, avanzar, accion } = e;
  accion("SA1", "position", -1); accion("SA2", "position", -1);
  for (let m = 1; m <= 20; m++) { avanzar(60); if (m % 4 === 0) linea(e, `Auto ${m} min`); }
  verificar(o("KM1", "energized"), "en Auto con sol el grupo 1 debería estar encendido");
  accion("QM3", "test", true); avanzar(1); linea(e, "QM3 disparado");
  verificar(o("H3", "lit") && o("HA1", "sounding"), "el disparo de QM3 debería dar alarma");
  accion("QM3", "test", false); accion("QM3", "knob", true); avanzar(1); accion("QM3", "knob", false); avanzar(1);
  linea(e, "QM3 rearmado");
  verificar(!o("H3", "lit"), "la alarma debería apagarse al rearmar QM3");
  accion("SA1", "position", 0); accion("SA2", "position", 0); avanzar(5); linea(e, "Selectores en 0");
  verificar(!o("KM1", "energized") && !o("KM2", "energized"), "en 0 ambos contactores deberían caer");
  accion("SA1", "position", 1); accion("SA2", "position", 1);
  let on = 0, off = 0;
  for (let m = 1; m <= 20; m++) { avanzar(60); o("KM1", "energized") ? on++ : off++; if (m % 5 === 0) linea(e, `Manual ${m} min`); }
  verificar(on > 0 && off > 0, "en Manual el temporizador debería ciclar");
  verificar(e.est.pulsos.length === 0, `pulsos cortos de contactor: ${e.est.pulsos.join("; ")}`);
}

// 2. Día completo en Auto (opcional, lento)
if (process.argv.includes("--dia")) {
  const e = nueva();
  const { o, avanzar, accion, est } = e;
  accion("SA1", "position", -1); accion("SA2", "position", -1);
  let max = -1e9;
  console.log("\nDía completo en Auto");
  for (let m = 1; m <= 24 * 60; m++) {
    avanzar(60);
    max = Math.max(max, o("INV1", "t2"));
    if (m % 60 === 0) linea(e, `  ${m / 60} h`);
  }
  console.log(`  Arranques en 24 h: KM1 ${est.arranques.KM1}, KM2 ${est.arranques.KM2}; B2 máxima ${r1(max)} °C`);
  verificar(max < 33, "con ventilación la B2 no debería pasar de 33 °C");
  verificar(est.pulsos.length === 0, `pulsos cortos de contactor: ${est.pulsos.join("; ")}`);
}

console.log(fallas.length ? `\nFALLAS:\n- ${fallas.join("\n- ")}` : "\nOK: todas las verificaciones pasaron");
process.exit(fallas.length ? 1 : 0);
