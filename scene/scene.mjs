// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// @ts-check
// Motor de escena: dispositivos, cableado y netlist en tiempo virtual
// (ARCHITECTURE §4.1 y §6.6). No conoce el runner: la co-simulación
// (cli/lib/cosim.mjs, app) le pasa las salidas de la placa y toma de aquí
// las entradas y el próximo evento propio de la escena.
//
// Evaluación en un instante t: con los contactos actuales se resuelve la
// netlist; cada dispositivo recibe sus cargas energizadas, enlaces
// mecánicos, acciones del usuario y señales de la placa, y devuelve sus
// contactos y salidas. Si algo cambió se vuelve a resolver (punto fijo, como
// el ciclo de un relé con retardo 0). Sin convergencia en 50 vueltas es una
// oscilación (p. ej. un relé que se corta a sí mismo sin retardo).
//
// Determinismo: sin reloj de pared ni aleatorios; los dispositivos se
// evalúan en el orden de la escena.

import { mountLinks } from "./mount.mjs";
import { crc16 } from "./modbus.mjs";
import { loadAmps, ohmsBetween, voltsBetween, windings, WINDING_OHMS } from "./meter.mjs";
import { analyze, solve } from "./netlist.mjs";
import { Registry } from "./devices/index.mjs";

const MAX_ITER = 50;

// Bornes renombrados entre versiones de un tipo: escenas guardadas antes del
// cambio se leen con los nombres nuevos (la app hace lo mismo al abrirlas).
const RENAMED = {
  // Fuente 24 VDC 1.x (L+/M) → 2.0 (Mean Well: +V1 +V2 −V1 −V2).
  "jwsim/power-24vdc": { "L+": "+V1", M: "-V1" },
};

/**
 * Escena con los nombres de bornes vigentes (no modifica la original).
 * @param {SceneSpec} spec
 * @returns {SceneSpec}
 */
export function migrateScene(spec) {
  const map = new Map();
  for (const d of spec.devices ?? []) if (RENAMED[d.type]) map.set(d.id, RENAMED[d.type]);
  if (!map.size) return spec;
  const end = (e) => {
    const i = e.indexOf(".");
    const ren = map.get(e.slice(0, i))?.[e.slice(i + 1)];
    return ren ? `${e.slice(0, i)}.${ren}` : e;
  };
  return {
    ...spec,
    devices: (spec.devices ?? []).map((d) => (RENAMED[d.type] && d.version && Number(String(d.version).split(".")[0]) < 2 ? { ...d, version: undefined } : d)),
    wiring: (spec.wiring ?? []).map((w) => ({ ...w, from: end(w.from), to: end(w.to) })),
  };
}
const MAX_EVENTS = 20000;

/**
 * @typedef {import("../sdk/jwsim-device.js").DeviceDefinition} DeviceDefinition
 * @typedef {import("../sdk/jwsim-device.js").DeviceStep} DeviceStep
 * @typedef {{ id: string, type: string, version?: string, params?: Record<string, unknown>, x?: number, y?: number, rotation?: number, mount?: string }} DeviceSpec
 * @typedef {{ devices: DeviceSpec[], wiring: { from: string, to: string }[] }} SceneSpec
 * @typedef {{ t: bigint, kind: "fault" | "output" | "action" | "signal" | "rearm" | "inject" | "clear", device?: string, key?: string, value?: unknown, message?: string, type?: string }} SceneEvent
 * @typedef {{ kind: "stuck", device: string, value?: boolean }
 *   | { kind: "welded", device: string }
 *   | { kind: "burnt", device: string }
 *   | { kind: "insulation", device: string }
 *   | { kind: "open", wire: string }} InjectedFault
 */

/**
 * Clave de una falla inyectada: "stuck:B0", "welded:KM1", "burnt:H1",
 * "open:A.x B.y" (los extremos del cable en orden alfabético).
 * @param {InjectedFault} f
 */
export function faultKey(f) {
  if (f.kind === "open") return `open:${wireKey(f.wire)}`;
  return `${f.kind}:${f.device}`;
}

/** Resistencia entre la fase y la carcasa con el aislamiento dañado (Ω). */
const INSULATION_FAULT_OHMS = 2000;

/** Borne de fase de un equipo que toca la carcasa en una falla de aislamiento. */
function livePart(dev) {
  for (const t of ["L", "R", "U1", "1U", "L1", "U"]) if (dev.terms.has(t)) return t;
  return [...dev.terms].find((t) => t !== "PE");
}

/** Cable por sus extremos ("PS1.+V1 KM1.13"), sin importar el orden. */
function wireKey(w) {
  const ends = String(w).trim().split(/\s+/);
  if (ends.length !== 2) throw new Error(`cable "${w}": se esperan sus dos extremos separados por un espacio`);
  return ends.sort().join(" ");
}

/** Parámetros con sus valores por defecto, validados contra la definición. */
export function resolveParams(def, given = {}) {
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const p of def.parameters ?? []) {
    const v = p.id in given ? given[p.id] : p.default;
    if (p.type === "enum" && !p.options.includes(v)) {
      throw new Error(`${def.type}: parámetro ${p.id}=${JSON.stringify(v)} fuera de ${JSON.stringify(p.options)}`);
    }
    if (p.type === "number" && !Number.isFinite(Number(v))) throw new Error(`${def.type}: parámetro ${p.id} no es un número`);
    out[p.id] = p.type === "number" ? Number(v) : p.type === "boolean" ? !!v : v;
  }
  for (const k of Object.keys(given)) if (!(k in out)) out[k] = given[k];
  return out;
}

/** Valor de una salida (número, booleano o segmento lineal) en t. */
function valueAt(v, t0, t) {
  if (v && typeof v === "object") return v.value + (v.rate * Number(t - t0)) / 1e9;
  return Number(v ?? 0);
}

/** Intervalo [desde, hasta] (ns, bigint) en que un segmento está dentro de [min, max]. */
function rangeWindow(seg, t0, min, max) {
  const a = t0 + BigInt(Math.ceil(((min - seg.value) / seg.rate) * 1e9));
  const b = t0 + BigInt(Math.ceil(((max - seg.value) / seg.rate) * 1e9));
  const lo = a < b ? a : b;
  const hi = (a < b ? b : a) - 1n;
  return { lo, hi };
}

function stable(v) {
  return JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x));
}

export class Scene {
  /** @type {Map<string, any>} */
  devices = new Map();
  /** @type {[string, string][]} */
  wires = [];
  /** @type {Set<string>} */
  wired = new Set();
  /** @type {Set<string>} fuentes disparadas (se rearman con rearm()) */
  tripped = new Set();
  /** @type {Set<string>} cargas quemadas por sobretensión */
  damaged = new Set();
  /** @type {Record<string, number>} señales de la placa (Q0_x) */
  signals = {};
  /** @type {SceneEvent[]} */
  events = [];
  /** @type {import("./netlist.mjs").Finding[]} */
  warnings = [];
  /** @type {import("./netlist.mjs").Finding[]} */
  findings = [];
  /** @type {Map<string, InjectedFault & { latched?: Record<string, boolean> }>} fallas inyectadas (G9) */
  injected = new Map();
  /** Energía bloqueada (bloqueo y etiquetado del modo Diagnóstico): ninguna fuente da tensión. */
  lockedOut = false;
  /** @type {Set<string>} fuentes apagadas con la palanca de su interruptor (equipos con `mainSwitch`) */
  switchedOff = new Set();
  t = 0n;
  #sent = {};
  /** @type {{ find: (x: string) => string } | null} conexiones por los cables activos (caché) */
  #conn = null;
  /** @type {Map<string, { dev: any, probe: import("../sdk/jwsim-device.js").ProbeSpec } | null>} sonda leída por cada entrada (caché) */
  #probeOf = new Map();
  /** @type {ReturnType<typeof solve> | null} */
  #sol = null;
  /** @type {[string, string][]} cables virtuales de las fallas de aislamiento sin tierra (fase → carcasa) */
  #leakWires = [];
  /** Equipo cuya carcasa toca una persona en este instante (Scene.touch). */
  #touching = "";

  /**
   * @param {SceneSpec} spec
   * @param {{ registry?: Registry, baseDir?: string }} [opts] baseDir: carpeta del proyecto (archivos que nombran los parámetros)
   */
  constructor(spec, opts = {}) {
    const registry = opts.registry ?? new Registry();
    spec = migrateScene(spec);
    this.spec = spec;
    for (const d of spec.devices ?? []) {
      if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(d.id)) throw new Error(`identificador de dispositivo inválido: ${d.id}`);
      if (this.devices.has(d.id)) throw new Error(`identificador repetido: ${d.id}`);
      const def = registry.get(d.type, d.version);
      const params = resolveParams(def, d.params);
      const el = def.electrical?.(params) ?? {};
      const inst = def.create({ id: d.id, params, ...(opts.baseDir ? { baseDir: opts.baseDir } : {}) });
      this.devices.set(d.id, {
        id: d.id,
        def,
        params,
        el,
        inst,
        terms: new Set(def.terminals.map((x) => x.id)),
        links: def.links?.(params) ?? [],
        reads: (def.reads?.(params) ?? []).filter((r) => r.source),
        modbus: def.modbus?.(params) ?? null,
        // Equipo de la red Ethernet de la escena (scene/network.mjs).
        net: def.net?.(params) ?? null,
        hostPort: def.hostPort?.(params) ?? null,
        probes: def.probes?.(params) ?? [],
        probeInputs: def.probeInputs?.(params) ?? [],
        currentSensors: def.currentSensors?.(params) ?? [],
        actions: {},
        wired: new Set(),
        step: /** @type {DeviceStep} */ ({}),
        stepT: 0n,
        sig: "",
        out: {},
      });
    }
    // Acoples (térmico bajo el contactor): uniones internas, como cables sin dibujo.
    const links = mountLinks(spec).map(([from, to]) => ({ from, to }));
    for (const w of [...(spec.wiring ?? []), ...links]) {
      const ends = [w.from, w.to].map((e) => this.#terminal(e));
      this.wires.push([ends[0], ends[1]]);
      for (const e of ends) {
        this.wired.add(e);
        const i = e.indexOf(".");
        this.devices.get(e.slice(0, i)).wired.add(e.slice(i + 1));
      }
    }
    for (const dev of this.devices.values()) {
      for (const l of [...dev.links, ...dev.reads]) {
        const i = l.source.indexOf(".");
        if (i < 0 || !this.devices.has(l.source.slice(0, i))) throw new Error(`${dev.id}: enlace a "${l.source}" inexistente`);
      }
      for (const pr of [...dev.probes, ...dev.probeInputs]) {
        for (const term of pr.terminals) if (!dev.terms.has(term)) throw new Error(`${dev.def.type}: la sonda ${pr.id} usa el borne inexistente "${term}"`);
      }
    }
    // Una carga se analiza si tiene cableado algún borne propio: un común
    // compartido (M1 de las entradas) no cuenta, así las entradas sin usar
    // no avisan.
    const own = new Set();
    for (const dev of this.devices.values()) {
      const uses = new Map();
      for (const l of dev.el.loads ?? []) for (const x of [l.a, l.b]) uses.set(x, (uses.get(x) ?? 0) + 1);
      for (const l of dev.el.loads ?? []) {
        if ([l.a, l.b].some((x) => uses.get(x) === 1 && dev.wired.has(x))) own.add(`${dev.id}.${l.id}`);
      }
    }
    this.findings = analyze(this.#netlist(true), this.wired, (l) => !own.has(l.id));
    this.findings.push(...this.#earthFindings());
    this.evaluate(0n);
  }

  #terminal(end) {
    const i = String(end).indexOf(".");
    const dev = i > 0 ? this.devices.get(end.slice(0, i)) : undefined;
    if (!dev) throw new Error(`cableado: dispositivo inexistente en "${end}"`);
    if (!dev.terms.has(end.slice(i + 1))) {
      throw new Error(`cableado: ${dev.id} (${dev.def.name}) no tiene el borne "${end.slice(i + 1)}"`);
    }
    return end;
  }

  /** Netlist global con los contactos cerrados (o todos, para el análisis estático). */
  #netlist(allContacts = false) {
    /** @type {import("./netlist.mjs").Source[]} */
    const sources = [];
    /** @type {import("./netlist.mjs").Load[]} */
    const loads = [];
    /** @type {import("./netlist.mjs").Switch[]} */
    const switches = [];
    for (const dev of this.devices.values()) {
      const g = (term) => `${dev.id}.${term}`;
      for (const s of dev.el.sources ?? []) {
        if (this.lockedOut && !allContacts) continue;
        const id = s.id ? `${dev.id}.${s.id}` : dev.id;
        // Fuente controlada (salida de un variador): el dispositivo la
        // enciende, le da frecuencia e invierte la secuencia (L2 <-> L3).
        const dyn = dev.step.sources?.[s.id ?? ""];
        // En el análisis estático (todos los contactos) cuenta como encendida.
        if (s.controlled && !dyn?.on && !allContacts) continue;
        if (s.phases) {
          const rev = !!dyn?.reverse;
          const hz = dyn?.hz;
          sources.push({
            ...s,
            id,
            phases: { L1: g(s.phases.L1), L2: g(rev ? s.phases.L3 : s.phases.L2), L3: g(rev ? s.phases.L2 : s.phases.L3) },
            ...(hz ? { hz: { value: valueAt(hz, dev.stepT, this.t), rate: hz.rate ?? 0, goal: hz.goal ?? valueAt(hz, dev.stepT, this.t) } } : {}),
          });
        } else sources.push({ ...s, id, pos: g(s.pos), neg: g(s.neg) });
      }
      const burnt = !allContacts && this.injected.has(`burnt:${dev.id}`);
      for (const l of dev.el.loads ?? []) {
        const id = `${dev.id}.${l.id}`;
        if (!allContacts && (this.damaged.has(id) || burnt)) continue;
        loads.push({ ...l, id, a: g(l.a), b: g(l.b) });
      }
      for (const [cid, [a, b]] of Object.entries(dev.el.contacts ?? {})) {
        if (allContacts || dev.step.contacts?.[cid]) switches.push({ a: g(a), b: g(b) });
      }
    }
    const wires = allContacts ? this.wires : this.wires.filter(([a, b]) => !this.injected.has(`open:${[a, b].sort().join(" ")}`));
    // Falla de aislamiento en un equipo sin tierra: la fase toca la carcasa
    // y la carcasa (su borne PE) queda con tensión.
    this.#leakWires = [];
    if (!allContacts) {
      for (const dev of this.#insulationFaults()) {
        if (this.#earthed(dev)) continue;
        this.#leakWires.push([`${dev.id}.${livePart(dev)}`, `${dev.id}.PE`]);
      }
    }
    return { wires: this.#leakWires.length ? [...wires, ...this.#leakWires] : wires, sources, loads, switches };
  }

  // ------------------------------------------------------------ tierra (PE)
  /** Bornes de las barras de tierra (unidas al pozo de tierra). */
  #earthTerms() {
    const out = [];
    for (const dev of this.devices.values()) if (dev.def.earth) for (const t of dev.terms) out.push(`${dev.id}.${t}`);
    return out;
  }

  /** ¿El borne PE del equipo llega a una barra de tierra por cables (sin cortar)? */
  #earthed(dev) {
    if (!dev.terms.has("PE")) return false;
    const earth = this.#earthTerms();
    if (!earth.length) return false;
    const parent = new Map();
    const find = (x) => {
      while (parent.has(x) && parent.get(x) !== x) x = parent.get(x);
      return x;
    };
    const join = (a, b) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent.set(ra, rb);
    };
    for (const [a, b] of this.wires) if (!this.injected.has(`open:${[a, b].sort().join(" ")}`)) join(a, b);
    for (const t of earth) join(t, earth[0]);
    return find(`${dev.id}.PE`) === find(earth[0]);
  }

  /** Equipos con una falla de aislamiento inyectada. */
  #insulationFaults() {
    const out = [];
    for (const [key, f] of this.injected) if (key.startsWith("insulation:")) out.push(this.devices.get(/** @type {any} */ (f).device));
    return out.filter(Boolean);
  }

  /**
   * Corriente de fuga (mA) que ve cada diferencial en este instante: la de
   * una carcasa con falla de aislamiento unida a la barra de tierra (o tocada
   * por una persona) cuya fase pasa por los polos del diferencial. Avisa si
   * la fuga no la corta nadie y si una carcasa queda con tensión.
   * @param {ReturnType<typeof solve>} sol
   * @param {{ sources: import("./netlist.mjs").Source[] }} net
   */
  #leaks(sol, net) {
    /** @type {Map<string, number>} */
    const leaks = new Map();
    /** @type {import("./netlist.mjs").Finding[]} */
    const warns = [];
    const srcById = new Map(net.sources.map((x) => [x.id, x]));
    // Fuente de alterna (red o salida de un variador) que llega a un borne.
    const acAt = (term) => {
      for (const m of sol.poles(term)) {
        const i = m.indexOf("~");
        const id = i >= 0 ? m.slice(0, i) : m.endsWith("+") ? m.slice(0, -1) : null;
        const src = id && srcById.get(id);
        if (src && src.kind !== "DC") return src;
      }
      return null;
    };
    const rcds = [...this.devices.values()].filter((d) => d.def.type === "jwsim/rcd");
    for (const dev of this.#insulationFaults()) {
      const earthed = this.#earthed(dev);
      const touched = this.#touching === dev.id;
      let src = null;
      let term = "";
      for (const t of dev.terms) {
        if (t === "PE") continue;
        src = acAt(`${dev.id}.${t}`);
        if (src) {
          term = `${dev.id}.${t}`;
          break;
        }
      }
      if (!src) continue; // sin tensión no hay fuga
      if (!earthed && !touched) {
        warns.push({
          type: "live-enclosure",
          load: dev.id,
          message: `Carcasa de ${dev.id} con tensión: falla de aislamiento y su PE no llega a la barra de tierra. El diferencial no la ve hasta que alguien la toca.`,
        });
        continue;
      }
      // La fuga sale de la fase que alimenta al equipo; si es la salida de
      // un variador (o de otra fuente), sale de la entrada de ese equipo.
      const groups = new Set([sol.groupOf(term)]);
      const owner = this.devices.get(src.id.split(".")[0]);
      if (owner && owner !== dev) {
        for (const t of owner.terms) {
          const up = acAt(`${owner.id}.${t}`);
          if (up && up.id !== src.id) groups.add(sol.groupOf(`${owner.id}.${t}`));
        }
      }
      const mA = touched && !earthed ? 230 : 5000; // por el cuerpo (≈ 1 kΩ) o franca por el PE
      let cut = false;
      for (const r of rcds) {
        if (!["2", "4"].some((t) => groups.has(sol.groupOf(`${r.id}.${t}`)))) continue;
        leaks.set(r.id, Math.max(leaks.get(r.id) ?? 0, mA));
        cut = true;
      }
      if (!cut && earthed) {
        warns.push({
          type: "earth-leak",
          load: dev.id,
          message: `Fuga a tierra en ${dev.id}: la carcasa está aterrada, pero ningún diferencial corta la fuga.`,
        });
      }
    }
    return { leaks, warns };
  }

  /**
   * Validación de puesta a tierra (análisis estático): con barra de tierra o
   * diferencial en la escena, cada equipo con borne PE que se alimenta debe
   * tener su PE unido a la barra.
   */
  #earthFindings() {
    const devs = [...this.devices.values()];
    if (!devs.some((d) => d.def.earth || d.def.type === "jwsim/rcd")) return [];
    const out = [];
    if (!devs.some((d) => d.def.earth)) {
      out.push({ type: "no-earth", message: "Hay diferencial pero no hay barra de tierra: sin tierra (PE) el diferencial no ve las fugas de las carcasas." });
    }
    for (const d of devs) {
      if (!d.terms.has("PE") || d.def.earth) continue;
      if (![...d.wired].some((t) => t !== "PE")) continue; // sin cablear
      if (this.#earthed(d)) continue;
      out.push({ type: "no-earth", load: d.id, terminals: [`${d.id}.PE`], message: `${d.id} sin puesta a tierra: su borne PE no llega a la barra de tierra.` });
    }
    return out;
  }

  #linkValue(link, t) {
    const i = link.source.indexOf(".");
    const src = this.devices.get(link.source.slice(0, i));
    const seg = src.step.outputs?.[link.source.slice(i + 1)];
    if (seg && typeof seg === "object" && seg.rate) {
      const w = rangeWindow(seg, src.stepT, link.min, link.max);
      return t >= w.lo && t <= w.hi;
    }
    const v = valueAt(seg, src.stepT, t);
    return v >= link.min && v <= link.max;
  }

  /** Valor numérico de la salida de otro dispositivo en t (booleanos como 0/1). */
  #readValue(source, t) {
    const i = source.indexOf(".");
    const src = this.devices.get(source.slice(0, i));
    const v = src.step.outputs?.[source.slice(i + 1)];
    return typeof v === "boolean" ? (v ? 1 : 0) : valueAt(v, src.stepT, t);
  }

  /**
   * Valor de la sonda cableada a una entrada de sonda: la de otro dispositivo
   * con el mismo tipo cuyos bornes estén unidos por cables activos a los de
   * la entrada, uno con uno y en orden. NaN si falta o se cortó algún cable,
   * o si los bornes no coinciden: el transmisor la ve abierta.
   */
  #probeValue(dev, input, t) {
    const key = `${dev.id}.${input.id}`;
    if (!this.#probeOf.has(key)) {
      const { find } = this.#connections();
      const nets = input.terminals.map((x) => find(`${dev.id}.${x}`));
      let hit = null;
      for (const src of this.devices.values()) {
        if (src === dev) continue;
        for (const probe of src.probes) {
          if (probe.kind !== input.kind || probe.terminals.length !== nets.length) continue;
          if (probe.terminals.every((x, k) => find(`${src.id}.${x}`) === nets[k])) hit = { dev: src, probe };
        }
      }
      this.#probeOf.set(key, hit);
    }
    const hit = this.#probeOf.get(key);
    return hit ? this.#readValue(`${hit.dev.id}.${hit.probe.output}`, t) : NaN;
  }

  /** Bornes unidos por los cables que no están cortados (unión-búsqueda, en caché hasta cortar o reparar un cable). */
  #connections() {
    if (this.#conn) return this.#conn;
    const parent = new Map();
    const find = (x) => {
      while (parent.has(x) && parent.get(x) !== x) x = parent.get(x);
      return x;
    };
    for (const [a, b] of this.wires) {
      if (this.injected.has(`open:${[a, b].sort().join(" ")}`)) continue;
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent.set(ra, rb);
    }
    this.#conn = { find };
    return this.#conn;
  }

  /**
   * Corriente (A) por cada borne de un sensor: la suma de las corrientes que
   * los dispositivos declaran en sus bornes (DeviceStep.currents) del mismo
   * nodo, con los cables sanos y los contactos cerrados, sin los contactos del
   * propio sensor: así cada polo ve solo lo que alimenta aguas abajo.
   */
  #sensedCurrents(sensor, terms) {
    const parent = new Map();
    const find = (x) => {
      while (parent.has(x) && parent.get(x) !== x) x = parent.get(x);
      return x;
    };
    const join = (a, b) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent.set(ra, rb);
    };
    for (const [a, b] of this.wires) if (!this.injected.has(`open:${[a, b].sort().join(" ")}`)) join(a, b);
    for (const dev of this.devices.values()) {
      if (dev === sensor) continue;
      for (const [cid, [a, b]] of Object.entries(dev.el.contacts ?? {})) if (dev.step.contacts?.[cid]) join(`${dev.id}.${a}`, `${dev.id}.${b}`);
    }
    // Corriente en el nodo de un borne y cuántos bornes de otros equipos hay
    // en él (0: el nodo es un puente que solo toca a este equipo).
    const at = (term) => {
      const net = find(`${sensor.id}.${term}`);
      let amps = 0;
      let n = 0;
      for (const dev of this.devices.values()) {
        if (dev === sensor) continue;
        for (const t of dev.def.terminals ?? []) if (find(`${dev.id}.${t.id}`) === net) n++;
        for (const [k, a] of Object.entries(dev.step.currents ?? {})) if (find(`${dev.id}.${k}`) === net) amps += Number(a) || 0;
      }
      return { net, amps, n };
    };
    // Polos del propio equipo (1-2, 3-4, 5-6) y los puentes entre ellos: un
    // guardamotor en monofásico lleva sus polos en serie (2→3, 4→5) o la
    // fase por 1-2 y el retorno por 3-4 y 5-6. En una cadena de polos en
    // serie pasa la misma corriente, y se lee en el extremo de la cadena que
    // da a una sola carga (el motor), no en el que da a una barra común
    // (L o N del tablero), donde se suman los demás circuitos.
    /** @type {[string, string][]} */
    const poles = Object.values(sensor.el.contacts ?? {}).filter(([a, b]) => /^\d+$/.test(a) && /^\d+$/.test(b) && Number(b) === Number(a) + 1 && Number(a) % 2 === 1);
    /** @type {Record<string, number>} */
    const out = {};
    for (const term of terms) {
      const pole = poles.find((p) => p.includes(term));
      if (!pole) {
        out[term] = Math.round(at(term).amps * 1000) / 1000;
        continue;
      }
      // Cadena de polos unidos por puentes que solo tocan a este equipo.
      const chain = [pole];
      for (let grew = true; grew; ) {
        grew = false;
        for (const p of poles) {
          if (chain.includes(p)) continue;
          const nets = chain.flat().map((t) => at(t).net);
          if (p.some((t) => nets.includes(at(t).net) && at(t).n === 0)) {
            chain.push(p);
            grew = true;
          }
        }
      }
      // Polo suelto: se lee en su borne, como siempre.
      if (chain.length === 1) {
        out[term] = Math.round(at(term).amps * 1000) / 1000;
        continue;
      }
      const ends = chain.flat().map((t) => ({ t, ...at(t), load: Number(t) % 2 === 0 })).filter((e) => e.n > 0);
      if (!ends.length) {
        out[term] = Math.round(at(term).amps * 1000) / 1000;
        continue;
      }
      // El extremo con menos equipos; a igualdad, el lado de carga.
      ends.sort((a, b) => a.n - b.n || Number(b.load) - Number(a.load));
      out[term] = Math.round(Math.abs(ends[0].amps) * 1000) / 1000;
    }
    return out;
  }

  /** Evalúa la escena en t hasta el punto fijo. */
  evaluate(t) {
    this.t = t;
    // Fusibles: «Reponer» (flanco) los vuelve a cerrar.
    for (const dev of this.devices.values()) {
      if (!dev.def.fuse) continue;
      const r = !!dev.actions?.reponer;
      if (r && !dev.reponerSeen) dev.blown = false;
      dev.reponerSeen = r;
    }
    let sol;
    for (let iter = 0; ; iter++) {
      if (iter >= MAX_ITER) {
        this.#log({ t, kind: "fault", type: "oscillation", message: "Oscilación: la escena no se estabiliza en el mismo instante (¿un relé que se corta a sí mismo sin retardo?)" });
        break;
      }
      const off = this.#mainSwitches();
      const net = this.#netlist();
      sol = solve(net, new Set([...this.tripped, ...off]));
      // Un corto que se va al abrir un fusible lo funde a él (no dispara la fuente).
      const fused = this.#fuseFor(sol, off);
      if (fused) {
        const f0 = sol.faults.find((f) => f.type === "short" || f.type === "cross");
        fused.blown = true;
        fused.step = { ...fused.step, contacts: { ...(fused.step.contacts ?? {}), "1-2": false }, outputs: { ...(fused.step.outputs ?? {}), blown: true } };
        this.#log({ t, kind: "fault", type: "fuse", device: fused.id, message: `Fusible ${fused.id} fundido por cortocircuito. ${f0?.message ?? ""}`.trim() });
        continue;
      }
      const earth = this.#insulationFaults().length ? this.#leaks(sol, net) : { leaks: new Map(), warns: [] };
      sol.warnings.push(...earth.warns);
      for (const f of sol.faults) {
        if (f.type === "overvoltage") this.damaged.add(f.load);
        this.#log({ t, kind: "fault", type: f.type, device: (f.load ?? f.source ?? "").split(".")[0], message: f.message });
      }
      // Apagada con la palanca no es disparada; disparada, la palanca cae (se rearma subiéndola).
      this.tripped = new Set([...sol.tripped].filter((id) => !off.has(id) || this.tripped.has(id)));
      for (const dev of this.devices.values()) if (dev.def.mainSwitch && this.#sourcesOf(dev).some((id) => this.tripped.has(id))) dev.mainOn = false;
      let changed = false;
      // Entrada AC de las fuentes (acInput): con L o N cableado, la fuente da
      // tensión solo si su entrada está energizada; si cambia, se resuelve otra vez.
      for (const dev of this.devices.values()) {
        const inId = dev.def.acInput;
        if (!inId) continue;
        const load = (dev.el.loads ?? []).find((l) => l.id === inId);
        // acInputRequired (transformador): sin cablear la entrada tampoco hay salida.
        const loose = !dev.def.acInputRequired && ![load?.a, load?.b].some((x) => dev.wired.has(x));
        const ok = !load || loose || !!sol.loads.get(`${dev.id}.${inId}`)?.on;
        if (ok !== (dev.acInputOk ?? true)) {
          dev.acInputOk = ok;
          changed = true;
        }
      }
      for (const dev of this.devices.values()) {
        /** @type {Record<string, any>} */
        const loads = {};
        const burnt = this.injected.has(`burnt:${dev.id}`);
        for (const l of dev.el.loads ?? []) {
          const id = `${dev.id}.${l.id}`;
          loads[l.id] = this.damaged.has(id) || burnt
            ? { on: false, polarity: 0, source: null, volts: 0, kind: null, issue: "damaged" }
            : sol.loads.get(id);
        }
        // Cargas trifásicas: fase y nodo de cada borne.
        /** @type {Record<string, any>} */
        const phases = {};
        for (const pl of dev.el.phaseLoads ?? []) {
          const terms = {};
          let volts = 0;
          let hz = null;
          let controlled = false;
          for (const term of pl.terminals) {
            const ph = burnt ? null : sol.phaseOf(`${dev.id}.${term}`);
            if (ph) {
              volts = ph.volts;
              hz = ph.hz ?? hz;
              controlled ||= ph.controlled;
            }
            terms[term] = { phase: ph ? ph.phase : null, net: sol.groupOf(`${dev.id}.${term}`) };
          }
          phases[pl.id] = burnt ? { terms, volts: 0, damaged: true } : { terms, volts, hz, controlled };
        }
        /** @type {Record<string, boolean>} */
        const links = {};
        for (const l of dev.links) links[l.id] = this.#linkValue(l, t);
        /** @type {Record<string, number>} */
        const values = {};
        for (const r of dev.reads) values[r.id] = this.#readValue(r.source, t);
        for (const pi of dev.probeInputs) values[pi.id] = this.#probeValue(dev, pi, t);
        // Corriente que pasa por los bornes de un sensor (polos de un térmico,
        // salida de un variador): la de las cargas aguas abajo.
        /** @type {Record<string, Record<string, number>>} */
        const currents = {};
        for (const cs of dev.currentSensors) currents[cs.id] = this.#sensedCurrents(dev, cs.terminals);
        // Pegado (sensor, final de carrera, pulsador): se comporta como
        // accionado (value = true) o en reposo, haga lo que haga el usuario o
        // el enlace mecánico.
        let actions = dev.actions;
        const stuck = /** @type {{ value?: boolean } | undefined} */ (this.injected.get(`stuck:${dev.id}`));
        if (stuck) {
          const on = stuck.value !== false;
          actions = { ...dev.actions };
          for (const a of dev.def.actions ?? []) {
            if (a.kind === "momentary" || a.kind === "toggle") actions[a.id] = on;
            else if (a.kind === "value") actions[a.id] = on ? a.min ?? 0 : a.max ?? 0;
          }
          for (const k of Object.keys(links)) links[k] = on;
        }
        /** @type {Record<string, number>} */
        const signals = {};
        for (const s of dev.def.signals?.in ?? []) signals[s] = this.signals[s] ? 1 : 0;
        const tripped = this.#sourcesOf(dev).some((id) => this.tripped.has(id) || this.switchedOff.has(id));
        const leak = earth.leaks.get(dev.id) ?? 0;
        // earthInput (chispero): ¿su borne PE llega a la barra de tierra?
        const earthed = dev.def.earthInput ? this.#earthed(dev) : undefined;
        const step = dev.inst.update(t, { loads, phases, links, values, actions, signals, wired: dev.wired, tripped, currents, leak, earthed, blown: !!dev.blown }) ?? {};
        // Soldado (relé, contactor): los contactos se pegan en la primera
        // vez que cierra y ya no abren aunque la bobina caiga.
        const welded = this.injected.get(`welded:${dev.id}`);
        if (welded) {
          if (!welded.latched && step.outputs?.closed) welded.latched = { ...(step.contacts ?? {}) };
          if (welded.latched) {
            // El indicador mecánico sigue a los contactos, no a la bobina.
            step.contacts = { ...welded.latched };
            step.outputs = { ...step.outputs, closed: true };
          }
        }
        const sig = stable([step.contacts ?? {}, step.outputs ?? {}, step.currents ?? {}]);
        if (sig !== dev.sig) changed = true;
        dev.sig = sig;
        dev.step = step;
        dev.stepT = t;
      }
      if (!changed) break;
    }
    this.warnings = sol.warnings;
    this.#sol = sol;
    // Cambios de salidas (booleanas y numéricas, no los segmentos en movimiento).
    for (const dev of this.devices.values()) {
      for (const [k, v] of Object.entries(dev.step.outputs ?? {})) {
        if (v !== null && typeof v === "object") continue;
        if (dev.out[k] !== v) {
          if (k in dev.out || v) this.#log({ t, kind: "output", device: dev.id, key: k, value: v });
          dev.out[k] = v;
        }
      }
    }
  }

  #log(e) {
    if (this.events.length < MAX_EVENTS) this.events.push(e);
  }

  /** Próximo evento propio de la escena después de this.t (o undefined). */
  nextEvent() {
    /** @type {bigint | undefined} */
    let n;
    const consider = (x) => {
      if (x !== undefined && x > this.t && (n === undefined || x < n)) n = x;
    };
    for (const dev of this.devices.values()) {
      consider(dev.step.nextEventNs);
      for (const l of dev.links) {
        const i = l.source.indexOf(".");
        const src = this.devices.get(l.source.slice(0, i));
        const seg = src.step.outputs?.[l.source.slice(i + 1)];
        if (seg && typeof seg === "object" && seg.rate) {
          const w = rangeWindow(seg, src.stepT, l.min, l.max);
          consider(w.lo);
          consider(w.hi + 1n);
        }
      }
    }
    return n;
  }

  /** Procesa los eventos propios hasta t inclusive. */
  advanceTo(t) {
    for (let n = this.nextEvent(); n !== undefined && n <= t; n = this.nextEvent()) this.evaluate(n);
    if (t > this.t) this.t = t;
  }

  /** Salidas de la placa (Q0_x) informadas por el runner en t. */
  setSignals(changes, t) {
    if (t < this.t) t = this.t;  // nunca hacia atrás
    this.advanceTo(t);
    for (const [k, v] of Object.entries(changes)) {
      if (!!this.signals[k] !== !!v) this.#log({ t, kind: "signal", key: k, value: v ? 1 : 0 });
      this.signals[k] = v ? 1 : 0;
    }
    this.evaluate(t);
  }

  /** Acción del usuario sobre un dispositivo (pulsar, girar un selector). */
  act(id, action, value, t) {
    if (t < this.t) t = this.t;  // nunca hacia atrás
    const dev = this.devices.get(id);
    if (!dev) throw new Error(`dispositivo inexistente: ${id}`);
    if (!(dev.def.actions ?? []).some((a) => a.id === action)) throw new Error(`${id} no tiene la acción "${action}"`);
    this.advanceTo(t);
    dev.actions[action] = value;
    this.#log({ t, kind: "action", device: id, key: action, value });
    this.evaluate(t);
  }

  /**
   * Inyecta una falla (G9): sensor o mando pegado, relé soldado, carga
   * quemada (bobina o lámpara abierta) o cable cortado. Queda hasta clearFault.
   * @param {InjectedFault} fault
   * @param {bigint} t
   * @returns {string} su clave
   */
  inject(fault, t) {
    if (t < this.t) t = this.t;  // nunca hacia atrás
    const key = faultKey(fault);
    if (fault.kind === "open") {
      const k = wireKey(fault.wire);
      if (!this.wires.some(([a, b]) => [a, b].sort().join(" ") === k)) throw new Error(`no hay un cable entre ${k.replace(" ", " y ")}`);
    } else {
      const dev = this.devices.get(fault.device);
      if (!dev) throw new Error(`dispositivo inexistente: ${fault.device}`);
      const kinds = ["stuck", "welded", "burnt", "insulation"];
      if (!kinds.includes(fault.kind)) throw new Error(`falla desconocida: ${fault.kind} (stuck, welded, burnt, insulation u open)`);
      if (fault.kind === "insulation" && (!dev.terms.has("PE") || dev.def.earth)) throw new Error(`${dev.id} no tiene carcasa con borne PE`);
      if (fault.kind === "stuck" && !(dev.def.actions ?? []).some((a) => a.kind !== "select") && !dev.links.length)
        throw new Error(`${dev.id} no tiene accionamiento que se pueda pegar`);
      if (fault.kind === "welded" && !("closed" in (dev.step.outputs ?? {}))) throw new Error(`${dev.id} no tiene contactos que se puedan soldar`);
      if (fault.kind === "burnt" && !(dev.el.loads ?? []).length && !(dev.el.phaseLoads ?? []).length) throw new Error(`${dev.id} no tiene una carga que se pueda quemar`);
    }
    this.advanceTo(t);
    this.injected.set(key, { ...fault });
    this.#conn = null;
    this.#probeOf.clear();
    this.#log({ t, kind: "inject", type: fault.kind, device: "device" in fault ? fault.device : undefined, key, value: "value" in fault ? fault.value : undefined });
    this.evaluate(t);
    return key;
  }

  /**
   * Quita una falla inyectada (por su clave o la misma falla).
   * @param {string | InjectedFault} which
   * @param {bigint} t
   */
  clearFault(which, t) {
    if (t < this.t) t = this.t;
    const key = typeof which === "string" ? which : faultKey(which);
    if (!this.injected.has(key)) return;
    this.advanceTo(t);
    this.injected.delete(key);
    this.#conn = null;
    this.#probeOf.clear();
    this.#log({ t, kind: "clear", key });
    this.evaluate(t);
  }

  /**
   * Bloqueo y etiquetado: con `on`, ninguna fuente da tensión (seccionador
   * abierto y con candado) hasta que se retire.
   * @param {boolean} on
   * @param {bigint} t
   */
  lockout(on, t) {
    if (t < this.t) t = this.t;
    this.advanceTo(t);
    this.lockedOut = !!on;
    this.#log({ t, kind: "action", device: "", key: "lockout", value: !!on });
    this.evaluate(t);
  }

  /**
   * Una persona toca la carcasa de un equipo. Si la carcasa tiene tensión
   * (falla de aislamiento sin tierra), la corriente pasa por el cuerpo a
   * tierra: el diferencial que alimenta el equipo dispara; sin diferencial,
   * es una electrocución. Devuelve lo que pasó.
   * @param {string} id
   * @param {bigint} t
   * @returns {{ shock: boolean, cutBy: string[] }}
   */
  touch(id, t) {
    if (t < this.t) t = this.t;
    const dev = this.devices.get(id);
    if (!dev) throw new Error(`dispositivo inexistente: ${id}`);
    this.advanceTo(t);
    const live = this.#leakWires.some(([, pe]) => pe === `${id}.PE`) && this.#sol?.poles(`${id}.PE`).some((m) => m.includes("~") || m.endsWith("+"));
    if (!live) {
      this.#log({ t, kind: "action", device: id, key: "touch", value: false });
      return { shock: false, cutBy: [] };
    }
    const before = new Set([...this.devices.values()].filter((d) => d.out.tripped).map((d) => d.id));
    this.#touching = id;
    this.evaluate(t);
    this.#touching = "";
    const cutBy = [...this.devices.values()].filter((d) => d.def.type === "jwsim/rcd" && d.out.tripped && !before.has(d.id)).map((d) => d.id);
    this.#log({
      t,
      kind: "fault",
      type: cutBy.length ? "shock" : "electrocution",
      device: id,
      message: cutBy.length
        ? `Descarga al tocar la carcasa de ${id}: el diferencial ${cutBy.join(", ")} disparó en milisegundos y salvó a la persona. Falta su tierra (PE).`
        : `¡Electrocución al tocar la carcasa de ${id}! Sin tierra (PE) y sin diferencial nadie corta la corriente.`,
    });
    this.evaluate(t);
    return { shock: true, cutBy };
  }

  /**
   * Lectura del multímetro entre dos bornes en el instante actual
   * (scene/meter.mjs): "VDC" y "VAC" en voltios, "OHM" en ohmios (Infinity =
   * OL). `live`: había tensión en la escena al medir (medir resistencia con
   * tensión es una mala práctica y la lectura no vale).
   * @param {string} red
   * @param {string} black
   * @param {"VDC" | "VAC" | "OHM"} mode
   * @returns {{ value: number, live: boolean }}
   */
  measure(red, black, mode) {
    this.#terminal(red);
    this.#terminal(black);
    const net = this.#netlist();
    const live = !this.lockedOut && net.sources.some((s) => !this.tripped.has(s.id) && !this.switchedOff.has(s.id));
    if (mode === "OHM") {
      const extra = [];
      for (const dev of this.devices.values()) {
        if (this.injected.has(`burnt:${dev.id}`)) continue;
        for (const pl of dev.el.phaseLoads ?? []) for (const [a, b] of windings(pl.terminals)) extra.push([`${dev.id}.${a}`, `${dev.id}.${b}`, WINDING_OHMS]);
      }
      // Aislamiento dañado: unos kΩ entre la fase y la carcasa (sano: OL).
      for (const dev of this.#insulationFaults()) extra.push([`${dev.id}.${livePart(dev)}`, `${dev.id}.PE`, INSULATION_FAULT_OHMS]);
      const leak = new Set(this.#leakWires.map(([a, b]) => `${a} ${b}`));
      const clean = { ...net, wires: net.wires.filter(([a, b]) => !leak.has(`${a} ${b}`)) };
      return { value: ohmsBetween(clean, extra, red, black), live };
    }
    if (mode !== "VDC" && mode !== "VAC") throw new Error(`modo de medición desconocido: ${mode} (VDC, VAC u OHM)`);
    const states = this.#sol?.loads ?? new Map();
    const disabled = new Set([...this.tripped, ...this.switchedOff]);
    const v = voltsBetween(net, states, disabled, red, black, mode, this.#earthTerms());
    return { value: v, live };
  }

  /**
   * Pinza amperimétrica en el cable entre `a` y `b` (A): la corriente que el
   * equipo declara en ese borne (trifásico) o la suma de las cargas que
   * dependen de ese cable.
   * @param {string} a
   * @param {string} b
   */
  clamp(a, b) {
    const k = [a, b].sort().join(" ");
    const i = this.wires.findIndex(([x, y]) => [x, y].sort().join(" ") === k);
    if (i < 0) throw new Error(`no hay un cable entre ${a} y ${b}`);
    if (this.injected.has(`open:${k}`) || this.lockedOut) return 0;
    for (const term of [a, b]) {
      const j = term.indexOf(".");
      const amps = Number(this.devices.get(term.slice(0, j))?.step.currents?.[term.slice(j + 1)]);
      if (Number.isFinite(amps) && amps) return Math.round(Math.abs(amps) * 1000) / 1000;
    }
    const net = this.#netlist();
    const off = [...this.tripped, ...this.switchedOff];
    const now = solve(net, new Set(off));
    const without = solve({ ...net, wires: net.wires.filter(([x, y]) => [x, y].sort().join(" ") !== k) }, new Set(off));
    let amps = 0;
    for (const l of net.loads) {
      const st = now.loads.get(l.id);
      if (st?.on && !without.loads.get(l.id)?.on) amps += loadAmps(l, st.volts);
    }
    return Math.round(amps * 1000) / 1000;
  }

  /** ¿Hay esclavos Modbus en la escena? (la co-simulación enlaza el bus RS-485) */
  hasModbus() {
    return [...this.devices.values()].some((d) => d.modbus && !d.net);
  }

  /** ¿Hay equipos en la red Ethernet de la escena? (scene/network.mjs) */
  hasNetwork() {
    return [...this.devices.values()].some((d) => d.net);
  }

  /**
   * Enlaces con un puerto COM de la PC (conversor USB a RS-485, cable USB):
   * qué UART de la placa, qué COM, sus fallas y cómo está cableado ahora.
   * `wiring`: "ok" (cada borne con el suyo de la placa), "crossed" (dos
   * bornes cruzados entre sí, p. ej. A con B: la señal llega invertida) u
   * "open" (falta un cable o está cortado: no pasa nada).
   * @returns {{ device: string, type: string, uart: number, com: string, echo: boolean, inverted: boolean, errorRate: number, wiring: "ok" | "crossed" | "open" }[]}
   */
  hostPorts() {
    const plc = [...this.devices.values()].find((d) => d.def.type === "jwsim/jwplc-basic");
    const { find } = this.#connections();
    const out = [];
    for (const d of this.devices.values()) {
      if (!d.hostPort) continue;
      const { to, ...rest } = d.hostPort;
      const pairs = Object.entries(to ?? {});
      let wiring = "open";
      if (plc && pairs.length) {
        const net = (dev, term) => (dev.wired.has(term) ? find(`${dev.id}.${term}`) : null);
        const mine = pairs.map(([t]) => net(d, t));
        const theirs = pairs.map(([, t]) => net(plc, t));
        if (mine.every((n, k) => n !== null && n === theirs[k])) wiring = "ok";
        else if (pairs.length === 2 && mine[0] !== null && mine[1] !== null && mine[0] === theirs[1] && mine[1] === theirs[0]) wiring = "crossed";
      }
      out.push({ device: d.id, type: d.def.type, ...rest, wiring });
    }
    return out;
  }

  /**
   * Petición Modbus RTU del PLC por el bus RS-485 en t (G9, emulación de
   * planta). Responde el esclavo con esa dirección que esté cableado a
   * plc.RS485_A/B (A con A, B con B, sin cables cortados), con la misma
   * velocidad y que no esté sin alimentación. Devuelve los bytes de la
   * respuesta (con CRC) y la demora, o null si nadie responde.
   * @param {number[]} frame trama completa con CRC
   * @param {{ t: bigint, baud: number, only?: string }} o
   * only: un equipo de la red Ethernet (Modbus TCP, scene/network.mjs): sin
   * bus ni velocidad, solo ese equipo.
   */
  modbusRequest(frame, o) {
    if (frame.length < 4 || crc16(frame.slice(0, -2)) !== (frame.at(-2) | (frame.at(-1) << 8))) return null;
    this.advanceTo(o.t);
    const addr = frame[0];
    const fn = frame[1];
    const { find } = this.#connections();
    const plc = [...this.devices.values()].find((d) => d.def.type === "jwsim/jwplc-basic");
    if (!plc) return null;
    const busA = find(`${plc.id}.RS485_A`);
    const busB = find(`${plc.id}.RS485_B`);
    // La dirección y la velocidad pueden cambiar en marcha (teclado del variador).
    const cfg = (d) => ({ ...d.modbus, ...(d.inst.modbusConfig?.() ?? {}) });
    const slaves = [...this.devices.values()].filter((d) => {
      if (!d.modbus) return false;
      if (o.only !== undefined || d.net) return d.id === o.only && !this.injected.has(`burnt:${d.id}`);
      const m = cfg(d);
      return (addr === 0 || m.address === addr) && Math.abs(m.baud - o.baud) / m.baud < 0.03 &&
        find(`${d.id}.${m.a ?? "A"}`) === busA && find(`${d.id}.${m.b ?? "B"}`) === busB && !this.injected.has(`burnt:${d.id}`);
    });
    if (!slaves.length) return null;
    const u16 = (k) => (frame[k] << 8) | frame[k + 1];
    const reply = (dev, pdu) => {
      const body = [addr, ...pdu];
      const c = crc16(body);
      return { bytes: [...body, c & 0xff, c >> 8], delayNs: BigInt(Math.round((cfg(dev).responseMs ?? 5) * 1e6)) };
    };
    const exc = (dev, code) => reply(dev, [fn | 0x80, code]);
    let out = null;
    for (const dev of slaves) {
      let r = null;
      // Escritura de registros: sin modbusWrite, función no admitida (01).
      const write = (start, vals, echo) => {
        if (!dev.inst.modbusWrite) return exc(dev, 1);
        const ok = dev.inst.modbusWrite(start, vals, o.t);
        // true: eco; false: dirección inválida (02); un número: ese código de excepción.
        return ok === undefined ? undefined : ok === true ? reply(dev, echo) : exc(dev, typeof ok === "number" ? ok : 2);
      };
      // Bits (bobinas y entradas discretas), con modbusReadBits/modbusWriteBits.
      const writeBits = (start, bits, echo) => {
        if (!dev.inst.modbusWriteBits) return exc(dev, 1);
        const ok = dev.inst.modbusWriteBits(start, bits, o.t);
        return ok === undefined ? undefined : ok === true ? reply(dev, echo) : exc(dev, typeof ok === "number" ? ok : 2);
      };
      if ((fn === 1 || fn === 2) && frame.length === 8) {
        const count = u16(4);
        if (!dev.inst.modbusReadBits) r = exc(dev, 1);
        else if (count < 1 || count > 2000) r = exc(dev, 3);
        else {
          const bits = dev.inst.modbusReadBits(fn === 1 ? "coils" : "discrete", u16(2), count, o.t);
          if (bits === undefined) continue;  // sin alimentación: no responde
          if (bits === null) r = exc(dev, 2);
          else {
            // Empaquetados de 8 en 8, el primero en el bit menos significativo.
            const bytes = new Array(Math.ceil(count / 8)).fill(0);
            bits.forEach((b, k) => b && (bytes[k >> 3] |= 1 << (k & 7)));
            r = reply(dev, [fn, bytes.length, ...bytes]);
          }
        }
      } else if (fn === 5 && frame.length === 8) {
        const v = u16(4);
        if (v !== 0xff00 && v !== 0) r = exc(dev, 3);
        else {
          r = writeBits(u16(2), [v === 0xff00 ? 1 : 0], frame.slice(1, 6));
          if (r === undefined) continue;
        }
      } else if (fn === 15 && frame.length >= 9 && frame.length === 9 + frame[6]) {
        const count = u16(4);
        if (count < 1 || frame[6] !== Math.ceil(count / 8)) r = exc(dev, 3);
        else {
          r = writeBits(u16(2), Array.from({ length: count }, (_, k) => (frame[7 + (k >> 3)] >> (k & 7)) & 1), frame.slice(1, 6));
          if (r === undefined) continue;
        }
      } else if ((fn === 3 || fn === 4) && frame.length === 8) {
        const count = u16(4);
        if (!dev.inst.modbusRead) r = exc(dev, 1);
        else if (count < 1 || count > 125) r = exc(dev, 3);
        else {
          const regs = dev.inst.modbusRead(fn === 3 ? "holding" : "input", u16(2), count, o.t);
          if (regs === undefined) continue;  // sin alimentación: no responde
          r = regs === null ? exc(dev, 2) : reply(dev, [fn, count * 2, ...regs.flatMap((v) => [(v >> 8) & 0xff, v & 0xff])]);
        }
      } else if (fn === 6 && frame.length === 8) {
        r = write(u16(2), [u16(4)], frame.slice(1, 6));
        if (r === undefined) continue;
      } else if (fn === 16 && frame.length >= 9 && frame.length === 9 + frame[6]) {
        r = write(u16(2), Array.from({ length: u16(4) }, (_, k) => u16(7 + 2 * k)), frame.slice(1, 6));
        if (r === undefined) continue;
      } else {
        r = exc(dev, 1);
      }
      if (addr === 0) continue;  // difusión: se aplica y nadie responde
      if (out) {
        this.#log({ t: o.t, kind: "fault", type: "modbus-collision", device: dev.id, message: `Dos esclavos responden con la dirección ${addr} en el bus RS-485` });
        return null;
      }
      out = r;
    }
    // La escritura pudo cambiar el estado de un dispositivo.
    if (fn === 5 || fn === 6 || fn === 15 || fn === 16) this.evaluate(o.t);
    return out;
  }

  /** @param {any} dev @returns {string[]} ids de sus fuentes en el netlist */
  #sourcesOf(dev) {
    return (dev.el.sources ?? []).map((s) => (s.id ? `${dev.id}.${s.id}` : dev.id));
  }

  /**
   * Interruptor general de las fuentes con `mainSwitch` (red 230 VAC, red
   * trifásica): cada cambio de la acción `lever` invierte la palanca. Subirla
   * rearma la fuente si había disparado. Devuelve las fuentes apagadas.
   */
  #mainSwitches() {
    const off = new Set();
    for (const dev of this.devices.values()) {
      if (!dev.def.mainSwitch) continue;
      const a = !!dev.actions?.lever;
      dev.leverSeen ??= a;
      dev.mainOn ??= true;
      if (a !== dev.leverSeen) {
        dev.leverSeen = a;
        dev.mainOn = !dev.mainOn;
        if (dev.mainOn) for (const id of this.#sourcesOf(dev)) this.tripped.delete(id);
      }
      if (!dev.mainOn) for (const id of this.#sourcesOf(dev)) off.add(id);
    }
    // Fuentes con entrada AC cableada (acInput) y sin tensión en ella.
    for (const dev of this.devices.values()) if (dev.def.acInput && dev.acInputOk === false) for (const id of this.#sourcesOf(dev)) off.add(id);
    this.switchedOff = off;
    return off;
  }

  /**
   * Fusible que corta el cortocircuito (o el cruce) de `sol`: el primero
   * intacto y cerrado tal que, abierto, el corto desaparece. null si no hay.
   */
  #fuseFor(sol, off) {
    const bad = (s) => s.faults.filter((f) => f.type === "short" || f.type === "cross").length;
    const n0 = bad(sol);
    if (!n0) return null;
    for (const dev of this.devices.values()) {
      if (!dev.def.fuse || dev.blown || !dev.step.contacts?.["1-2"]) continue;
      const saved = dev.step;
      dev.step = { ...saved, contacts: { ...saved.contacts, "1-2": false } };
      const n1 = bad(solve(this.#netlist(), new Set([...this.tripped, ...off])));
      dev.step = saved;
      if (n1 < n0) return dev;
    }
    return null;
  }

  /** Rearma las fuentes disparadas, repone las cargas quemadas y los fusibles. */
  rearm(t) {
    if (t < this.t) t = this.t;  // nunca hacia atrás
    this.advanceTo(t);
    this.tripped = new Set();
    this.damaged = new Set();
    for (const dev of this.devices.values()) if (dev.def.mainSwitch) dev.mainOn = true;
    for (const dev of this.devices.values()) if (dev.def.fuse) dev.blown = false;
    this.#log({ t, kind: "rearm" });
    this.evaluate(t);
  }

  /**
   * Entradas que la escena maneja en la placa (I0_x cableadas) y valores
   * analógicos (def.values.out, p. ej. PT1 en °C con 2 decimales; "nan" =
   * sensor abierto).
   * @returns {Record<string, number | string>}
   */
  boardInputs() {
    /** @type {Record<string, number | string>} */
    const out = {};
    for (const dev of this.devices.values()) {
      for (const s of dev.def.signals?.out ?? []) {
        const v = dev.step.outputs?.[s];
        if (v !== undefined) out[s] = v ? 1 : 0;
      }
      for (const s of dev.def.values?.out ?? []) {
        const v = dev.step.outputs?.[s];
        if (v !== undefined) out[s] = Number.isFinite(v) ? Math.round(v * 100) / 100 : "nan";
      }
    }
    return out;
  }

  /** ¿Es un valor analógico de la placa (def.values.out) y no una señal? */
  isBoardValue(name) {
    for (const dev of this.devices.values()) if ((dev.def.values?.out ?? []).includes(name)) return true;
    return false;
  }

  /** Entradas de la placa que cambiaron desde la última llamada. */
  takeInputChanges() {
    const now = this.boardInputs();
    /** @type {Record<string, number | string>} */
    const diff = {};
    for (const [k, v] of Object.entries(now)) if (this.#sent[k] !== v) diff[k] = v;
    this.#sent = now;
    return diff;
  }

  /** Estado observable (UI, pruebas, informe). */
  snapshot() {
    const devices = [...this.devices.values()].map((dev) => {
      /** @type {Record<string, unknown>} */
      const outputs = {};
      for (const [k, v] of Object.entries(dev.step.outputs ?? {})) {
        outputs[k] = v && typeof v === "object" && !Array.isArray(v) ? valueAt(v, dev.stepT, this.t) : v;
      }
      return {
        id: dev.id,
        type: dev.def.type,
        outputs,
        contacts: { ...(dev.step.contacts ?? {}) },
        actions: { ...dev.actions },
        // Parámetros que el propio equipo reprogramó (teclado, Modbus).
        ...(dev.step.params ? { params: { ...dev.step.params } } : {}),
        damaged: (dev.el.loads ?? []).filter((l) => this.damaged.has(`${dev.id}.${l.id}`)).map((l) => l.id),
        tripped: (dev.el.sources ?? []).some((s) => this.tripped.has(s.id ? `${dev.id}.${s.id}` : dev.id)),
        injected: ["stuck", "welded", "burnt", "insulation"].filter((k) => this.injected.has(`${k}:${dev.id}`)),
      };
    });
    // Polos de alimentación de cada borne cableado ("PS1+", "L1-"): la
    // interfaz colorea los cables con tensión.
    /** @type {Record<string, string[]>} */
    const poles = {};
    if (this.#sol) for (const term of this.wired) poles[term] = this.#sol.poles(term);
    return {
      t: this.t,
      devices,
      poles,
      inputs: this.boardInputs(),
      warnings: this.warnings,
      findings: this.findings,
      faults: this.events.filter((e) => e.kind === "fault"),
      injected: [...this.injected.entries()].map(([key, f]) => ({ key, ...f, latched: undefined })),
      lockedOut: this.lockedOut,
    };
  }

  /** Salida de un dispositivo en el instante actual (para pruebas). */
  output(id, key) {
    const dev = this.devices.get(id);
    if (!dev) throw new Error(`dispositivo inexistente: ${id}`);
    const v = dev.step.outputs?.[key];
    return v && typeof v === "object" && !Array.isArray(v) ? valueAt(v, dev.stepT, this.t) : v;
  }

  contact(id, cid) {
    return !!this.devices.get(id)?.step.contacts?.[cid];
  }
}
