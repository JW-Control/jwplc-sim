// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// @ts-check
// Biblioteca de dispositivos de la escena (propuesta v0.1, gate
// JWSIM_G7_DEVICE_LIBRARY) y registro por tipo y versión.

import { compressor, serviceUnit } from "./pneumatics.mjs";
import { buildingWater, pressureRs485 } from "./water.mjs";
import { lift } from "./lift.mjs";
import { chlorinator, chlorineRs485, sandFilter } from "./treatment.mjs";
import { buzzer, contactor, lamp, motor, motor1ph, motor3ph, relay, relay4, solenoidValve, solenoidValve2 } from "./loads.mjs";
import { emergencyStop, limitSwitch, pushbuttonLit, pushbuttonNC, pushbuttonNO, pushbuttonLatch, pushbuttonNONC, pushbuttonNONO, selector2, selector3, selectorKey } from "./controls.mjs";
import { jwplcBasic } from "./jwplc-basic.mjs";
import { power230, power24, power3ph, transformer } from "./supplies.mjs";
import { igniter } from "./burner.mjs";
import { kukaKr60 } from "./robot.mjs";
import { sensorCapacitive, sensorCylinder, sensorInductive, sensorPhotoelectric } from "./sensors.mjs";
import { fermenter, phRs485, pt100Rs485, waterValve } from "./process.mjs";
import { motor2v, overloadRelay } from "./drives.mjs";
import { vfdEl } from "./vfd-el.mjs";
import { potentiometer, signalSource } from "./analog.mjs";
import { bin, conveyor, door, feeder, tank } from "./plant.mjs";
import { conveyorPhysics } from "./conveyor-physics.mjs";
import { breaker, earthBar, fuse, feedthrough, motorProtector, rcd, ssr, stackLight, timerCyclic, timerRelay } from "./panel.mjs";
import { energyMeter, remoteIo, tempController } from "./fieldbus.mjs";
import { usbPc, usbRs485 } from "./comms.mjs";
import { dwinHmi } from "./dwin.mjs";
import { pcModbusTcp, remoteIoTcp } from "./network.mjs";
import { ammeter, floatSwitch, levelElectrodes, levelRelay, pressureSwitch, thermostat, voltmeter } from "./instruments.mjs";

export const builtinDevices = [
  jwplcBasic,
  remoteIo,
  dwinHmi,
  remoteIoTcp,
  pcModbusTcp,
  power24,
  power230,
  power3ph,
  transformer,
  pushbuttonNO,
  pushbuttonNC,
  pushbuttonNONO,
  pushbuttonNONC,
  pushbuttonLit,
  pushbuttonLatch,
  emergencyStop,
  selector2,
  selector3,
  selectorKey,
  limitSwitch,
  sensorInductive,
  sensorCapacitive,
  sensorPhotoelectric,
  sensorCylinder,
  floatSwitch,
  levelElectrodes,
  pressureSwitch,
  thermostat,
  lamp,
  stackLight,
  buzzer,
  relay,
  relay4,
  timerRelay,
  timerCyclic,
  contactor,
  ssr,
  levelRelay,
  solenoidValve,
  solenoidValve2,
  igniter,
  kukaKr60,
  compressor,
  serviceUnit,
  buildingWater,
  lift,
  sandFilter,
  chlorinator,
  chlorineRs485,
  pressureRs485,
  motor,
  motor1ph,
  motor3ph,
  motor2v,
  overloadRelay,
  breaker,
  fuse,
  rcd,
  earthBar,
  feedthrough,
  motorProtector,
  vfdEl,
  potentiometer,
  signalSource,
  voltmeter,
  ammeter,
  energyMeter,
  tempController,
  usbRs485,
  usbPc,
  pt100Rs485,
  phRs485,
  fermenter,
  waterValve,
  conveyor,
  feeder,
  bin,
  conveyorPhysics,
  tank,
  door,
];

/** Compara versiones x.y.z. */
export function compareVersions(a, b) {
  const pa = String(a).split(".").map(Number);
  const pb = String(b).split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
}

export class Registry {
  /** @type {Map<string, import("../../sdk/jwsim-device.js").DeviceDefinition[]>} */
  #byType = new Map();

  constructor(defs = builtinDevices) {
    for (const d of defs) this.add(d);
  }

  /** @param {import("../../sdk/jwsim-device.js").DeviceDefinition} def */
  add(def) {
    for (const k of ["type", "version", "name", "terminals", "create"]) {
      if (!(k in def)) throw new Error(`dispositivo sin "${k}": ${def.type ?? "(sin tipo)"}`);
    }
    if (!/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/.test(def.type)) throw new Error(`tipo inválido: ${def.type} (formato autor/nombre)`);
    if (!/^\d+\.\d+\.\d+$/.test(def.version)) throw new Error(`versión inválida en ${def.type}: ${def.version}`);
    const list = this.#byType.get(def.type) ?? [];
    if (list.some((d) => d.version === def.version)) throw new Error(`${def.type}@${def.version} ya está registrado`);
    list.push(def);
    list.sort((x, y) => compareVersions(y.version, x.version));
    this.#byType.set(def.type, list);
  }

  /**
   * Definición por tipo; con versión pide la misma versión mayor y toma la
   * más nueva compatible (semver: un cambio de versión mayor rompe la escena).
   */
  get(type, version) {
    const list = this.#byType.get(type);
    if (!list) throw new Error(`dispositivo desconocido: ${type}`);
    if (!version) return list[0];
    const major = String(version).split(".")[0];
    const ok = list.find((d) => d.version.split(".")[0] === major && compareVersions(d.version, version) >= 0);
    if (!ok) throw new Error(`${type}@${version} no está instalado (hay ${list.map((d) => d.version).join(", ")})`);
    return ok;
  }

  list() {
    return [...this.#byType.values()].map((l) => l[0]);
  }

  /** Reemplaza una definición ya registrada (mismo tipo y versión). */
  replace(def) {
    const list = this.#byType.get(def.type) ?? [];
    const i = list.findIndex((d) => d.version === def.version);
    if (i < 0) throw new Error(`${def.type}@${def.version} no está registrado`);
    list[i] = def;
  }
}
