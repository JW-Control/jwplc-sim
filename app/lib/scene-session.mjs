// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Co-simulación interactiva placa ↔ escena en la app (G7). Mismo lazo de
// horizontes que cli/lib/cosim.mjs (ARCHITECTURE §6.6), pero dirigido por
// los mensajes del runner y con las acciones del usuario: un clic en un
// pulsador se aplica en el próximo horizonte, fechado en ese instante. Los
// horizontes miden `stepNs` de tiempo virtual a ×1 y se alargan con la
// velocidad (cada uno es una ida y vuelta con el runner, que en la app cuesta
// milisegundos de pared); una acción del usuario corta el horizonte en curso
// ("yield") para aplicarse enseguida. Las entradas que la escena manda
// a la placa pasan por "set", así quedan en la grabación de la sesión (G3) y
// la reproducción da el mismo hash sin la escena.
import { EventEmitter } from "node:events";

import { watchedSignals } from "../../cli/lib/cosim.mjs";
import { ModbusLink, uartRxMessage } from "../../scene/modbus.mjs";
import { VirtualNet } from "../../scene/network.mjs";

/** Instantánea de la escena para la interfaz (sin bigint). */
export function wireSnapshot(snap) {
  const ms = (t) => Number(t) / 1e6;
  return {
    t_ms: ms(snap.t),
    devices: snap.devices,
    poles: snap.poles,
    inputs: snap.inputs,
    warnings: snap.warnings,
    findings: snap.findings,
    faults: snap.faults.map((f) => ({ t_ms: ms(f.t), type: f.type, device: f.device, message: f.message })),
    injected: snap.injected ?? [],
    lockedOut: !!snap.lockedOut,
  };
}

export class SceneSession extends EventEmitter {
  #queue = [];
  #timer = null;
  #started = false;
  #speed = 1;
  #running = false;   // horizonte pedido y sin respuesta del runner
  #yielded = false;
  #off = null;        // PLC sin 24 VDC: temporizador que avanza la escena sola

  /**
   * @param {import("./sim-port.mjs").RunnerProcess} runner
   * @param {import("../../scene/scene.mjs").Scene} scene
   */
  constructor(runner, scene, { stepNs = 10_000_000n, snapshotMs = 40, hostNet = false } = {}) {
    super();
    this.runner = runner;
    this.scene = scene;
    this.stepNs = stepNs;
    this.snapshotMs = snapshotMs;
    this.watch = watchedSignals(scene);
    // Esclavos Modbus de la escena en el bus RS-485 (G9, emulación de planta).
    this.link = scene.hasModbus() ? new ModbusLink(scene) : null;
    // Red Ethernet de la escena (HMI, E/S remotas TCP). hostNet: el puente
    // de la PC (app/lib/net-bridge.mjs) ya entrega DHCP y lo demás.
    this.vnet = scene.hasNetwork() ? new VirtualNet(scene, { send: (m) => runner.send(m), dhcp: !hostNet }) : null;
    this.onMessage = (m) => this.#onMessage(m);
    runner.on("message", this.onMessage);
    // Alimentación del PLC: con 24VDC/M0 cableados, sin tensión el ESP32 se
    // apaga (el runner termina) y la escena sigue sola hasta que vuelve.
    this.plc = [...scene.devices.values()].find((d) => d.def.type === "jwsim/jwplc-basic" && d.params?.requirePower !== false && (d.wired.has("24VDC") || d.wired.has("M0")))?.id ?? null;
    this.onPowerOff = () => this.#startOff();
    if (typeof runner.powerOff === "function") runner.on("poweroff", this.onPowerOff);
  }

  /** false si el PLC tiene la alimentación cableada y le faltan los 24 VDC. */
  plcPowered() {
    return !this.plc || this.scene.output(this.plc, "powered") !== false;
  }

  /** Tras un horizonte: si el PLC se quedó sin 24 VDC, se apaga. */
  #checkPower() {
    if (typeof this.runner.powerOff !== "function" || this.plcPowered()) return false;
    this.runner.powerOff();
    return true;
  }

  #startOff() {
    clearInterval(this.#off);
    this.#running = false;
    this.#snapshot(true);
    // Sin firmware no hay horizontes: la escena avanza con el reloj de pared
    // (a la velocidad pedida; en pausa no avanza).
    const TICK_MS = 20;
    this.#off = setInterval(() => {
      if (this.runner.lastRun?.type === "pause") return;
      const k = this.#speed > 0 ? this.#speed : 50;
      const at = this.scene.t + BigInt(Math.round(TICK_MS * 1e6 * k));
      try {
        this.scene.advanceTo(at);
        this.#applyOps(at);
        this.scene.takeInputChanges();
      } catch (err) {
        this.emit("error", err);
      }
      this.#snapshot();
      if (this.plcPowered()) {
        clearInterval(this.#off);
        this.#off = null;
        this.#poweringOn = true;
        this.runner.powerOn(this.scene.t);
      }
    }, TICK_MS);
  }
  #poweringOn = false;

  #applyOps(at) {
    const ops = this.#queue.splice(0);
    for (const op of ops) {
      try {
        if (op.rearm) this.scene.rearm(at);
        else if (op.inject) this.scene.inject(op.inject, at);
        else if (op.clear) this.scene.clearFault(op.clear, at);
        else if (op.lockout !== undefined) this.scene.lockout(op.lockout, at);
        else if (op.touch) this.scene.touch(op.touch, at);
        else this.scene.act(op.device, op.action, op.value, at);
      } catch (err) {
        this.emit("error", err);
      }
    }
    return ops;
  }

  /** Velocidad pedida al runner (0 = la máxima): fija el largo de los horizontes. */
  setSpeed(speed) {
    this.#speed = Number(speed) >= 0 ? Number(speed) : 1;
  }

  /** Largo del horizonte: `stepNs` a ×1 o menos, proporcional por encima y 1 s virtual a la máxima. */
  spanNs() {
    const k = this.#speed > 0 ? Math.max(1, this.#speed) : 100;
    return this.stepNs * BigInt(Math.round(k));
  }

  /** Acción del usuario (se aplica en el próximo horizonte). */
  act(device, action, value) {
    this.#enqueue({ device, action, value });
  }

  rearm() {
    this.#enqueue({ rearm: true });
  }

  /** Falla inyectada (G9): stuck, welded, burnt u open (ver Scene.inject). */
  inject(fault) {
    this.#enqueue({ inject: fault });
  }

  clearFault(key) {
    this.#enqueue({ clear: key });
  }

  /** Una persona toca la carcasa de un equipo (falla de aislamiento sin tierra). */
  touch(id) {
    this.#enqueue({ touch: id });
  }

  /** Bloqueo y etiquetado (modo Diagnóstico): ninguna fuente da tensión mientras dure. */
  lockout(on) {
    this.#enqueue({ lockout: !!on });
  }

  #enqueue(op) {
    this.#queue.push(op);
    // Con horizontes largos, el runner corta el actual en el instante en que
    // recibe el pedido; a ×1 el próximo horizonte llega en ≤ stepNs.
    if (this.#running && !this.#yielded && this.spanNs() > this.stepNs) {
      this.#yielded = true;
      this.runner.send({ type: "yield" });
    }
  }

  stop() {
    this.runner.off("message", this.onMessage);
    this.runner.off?.("poweroff", this.onPowerOff);
    clearTimeout(this.#timer);
    clearInterval(this.#off);
    this.#off = null;
  }

  #send(changes, at) {
    for (const [signal, value] of Object.entries(changes)) {
      // Valor analógico (PT100 cableada a una variante de controlador): «value».
      if (this.scene.isBoardValue(signal)) this.runner.send({ type: "value", name: signal, value: String(value), at_ns: String(at) });
      else this.runner.send({ type: "set", signal, value, at_ns: String(at) });
    }
  }

  #next() {
    let h = this.scene.t + this.spanNs();
    const ne = this.scene.nextEvent();
    if (ne !== undefined && ne < h) h = ne;
    const le = this.link?.nextEvent();
    if (le !== undefined && le > this.scene.t && le < h) h = le;
    this.#running = true;
    this.#yielded = false;
    this.runner.send({ type: "horizon", until_ns: String(h) });
  }

  #snapshot(now = false) {
    if (now) {
      clearTimeout(this.#timer);
      this.#timer = null;
      this.emit("snapshot", wireSnapshot(this.scene.snapshot()));
      return;
    }
    if (this.#timer) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      this.emit("snapshot", wireSnapshot(this.scene.snapshot()));
    }, this.snapshotMs);
  }

  #onMessage(m) {
    if (m.type === "net") {
      if (this.vnet?.claims(m)) {
        this.vnet.onNet(m, m.t_ns !== undefined ? BigInt(m.t_ns) : this.scene.t);
        this.#snapshot();
      }
      return;
    }
    if (m.type === "hello") {
      const t = BigInt(m.t_ns);
      const levels = Object.fromEntries((m.signals ?? []).filter(([n]) => this.watch.includes(n)));
      this.scene.setSignals(levels, t);
      if (!this.#started) {
        this.#started = true;
        this.runner.send({ type: "scene", on: 1, watch: this.watch.join(",") });
        if (this.link) this.runner.send({ type: "rs485", port: 2, on: 1 });
        if (this.vnet) this.runner.send({ type: "net", on: 1 });
        this.#send(this.scene.boardInputs(), t);
        this.scene.takeInputChanges();
        // Arranca sin 24 VDC (p. ej. la red ya estaba baja): se apaga enseguida.
        if (!this.#checkPower()) this.#next();
      } else {
        // Reinicio (esp_restart): el proceso nuevo recibe todas las entradas.
        if (this.link) this.runner.send({ type: "rs485", port: 2, on: 1 });
        this.#send(this.scene.boardInputs(), t);
        // Vuelta de los 24 VDC: el horizonte anterior se descartó.
        if (this.#poweringOn) {
          this.#poweringOn = false;
          this.scene.takeInputChanges();
          this.#next();
        }
      }
      this.#snapshot(true);
      return;
    }
    if (m.type === "uart_tx") {
      this.link?.onTx(m.bytes);
      return;
    }
    if (m.type !== "horizon") return;
    this.#running = false;
    const at = BigInt(m.t_ns);
    if (m.reason === "output") this.scene.setSignals(Object.fromEntries(m.changes), at);
    else this.scene.advanceTo(at);
    const ops = this.#applyOps(at);
    if (this.#checkPower()) {
      this.#snapshot(true);
      return;
    }
    this.#send(this.scene.takeInputChanges(), at);
    const reply = this.link?.poll(at) ?? [];
    if (reply.length) this.runner.send(uartRxMessage(2, reply));
    this.vnet?.tick(at);
    this.#snapshot(ops.length > 0);
    this.#next();
  }
}
