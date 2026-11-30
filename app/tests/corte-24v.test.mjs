// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Corte de los 24 VDC del PLC en la co-simulación de la app: al bajar la red,
// la fuente se queda sin entrada, el ESP32 se apaga (el runner termina) y la
// escena sigue sola; al subirla, el firmware arranca en frío y vuelve a mandar.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { buildSketch } from "../../cli/lib/build.mjs";
import { SceneSession } from "../lib/scene-session.mjs";
import { RunnerProcess } from "../lib/sim-port.mjs";
import { Scene } from "../../scene/scene.mjs";

const practica = fileURLToPath(new URL("../../JWPLC_Aprende/extras/practicas/curso-27/", import.meta.url));
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

test("sin 24 VDC el JWPLC se apaga y al volver arranca en frío", { timeout: 600_000 }, async () => {
  const { exe } = await buildSketch(`${practica}sketch/Campos_HMI`, { target: "native", log: () => {} });
  const scene = new Scene(JSON.parse(readFileSync(`${practica}curso-27.jwsim`, "utf8")).scene);
  const r = new RunnerProcess();
  const ev = [];
  r.on("message", (m) => (m.type === "restart" || m.type === "hello") && ev.push(m.cold ? "corte" : m.type));
  r.on("poweroff", () => ev.push("apagado"));
  const s = new SceneSession(r, scene);
  s.on("error", (err) => assert.fail(err));
  try {
    r.start(exe, ["--no-eth"]);
    r.send({ type: "run", speed: 1 });
    await sleep(800);
    assert.equal(scene.output("plc", "powered"), true);
    s.act("L1", "lever", true);
    await sleep(800);
    assert.equal(scene.output("PS1", "on"), false, "sin red, la fuente no da 24 V");
    assert.equal(r.unpowered, true, "el ESP32 se apagó");
    const tOff = scene.t;
    await sleep(500);
    assert.ok(scene.t > tOff, "la escena sigue corriendo con el PLC apagado");
    s.act("L1", "lever", false);
    await sleep(800);
    assert.equal(r.unpowered, false);
    assert.equal(r.running, true, "volvió a arrancar");
    assert.deepEqual(ev, ["hello", "corte", "apagado", "hello"]);
  } finally {
    s.stop();
    r.stop();
    await sleep(300);
  }
});
