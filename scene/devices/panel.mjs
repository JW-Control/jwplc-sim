// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// @ts-check
// Equipos de tablero de la tanda 1: relé temporizador multifunción, relé de
// estado sólido, torre de señalización, interruptor termomagnético y
// guardamotor.

import { Delay, earliest, ms } from "../device-kit.mjs";
import { NR2_25_RANGES } from "./drives.mjs";

// 24/110 VAC: bobinas de mando desde un transformador (lavandería, secadora).
const RATINGS = ["24VDC", "24VAC", "110VAC", "230VAC"];
const fmtA = (v) => `${Number(v.toFixed(2))}`.replace(".", ",");

/**
 * Imagen térmica de un bimetal: θ tiende a (I / In)² con la constante τ (s).
 * 1 = régimen con la corriente nominal.
 * @param {number} tauS
 */
function thermalImage(tauS) {
  const tau = Math.max(1, tauS);
  let theta = 0;
  let x2 = 0;
  /** @type {bigint | null} */
  let lastT = null;
  return {
    /** @param {bigint} t @param {number} ratio corriente / nominal */
    update(t, ratio) {
      if (lastT !== null && t > lastT) theta = x2 + (theta - x2) * Math.exp(-Number(t - lastT) / 1e9 / tau);
      lastT = t;
      x2 = ratio * ratio;
      return theta;
    },
    get theta() {
      return theta;
    },
    /** Instante (ns) en que θ llega a `goal` con la corriente actual, o undefined. @param {bigint} t @param {number} goal */
    when(t, goal) {
      if ((x2 - goal) * (x2 - theta) <= 0 || (goal - theta) * (x2 - theta) < 0) return undefined;
      const sec = -tau * Math.log((x2 - goal) / (x2 - theta));
      return t + BigInt(Math.max(1, Math.ceil(sec * 1e9)));
    },
  };
}

/**
 * Palanca o manija que el usuario alterna con una acción "toggle": cada
 * cambio de la acción es un giro. Devuelve true en el instante del giro.
 */
function lever() {
  /** @type {boolean | undefined} */
  let last;
  return (/** @type {unknown} */ action) => {
    const a = !!action;
    if (last === undefined) {
      last = a;
      return false;
    }
    if (a === last) return false;
    last = a;
    return true;
  };
}

// ------------------------------------------------------------------ temporizador
export const TIMER_MODES = ["retardo a la conexión", "retardo a la desconexión", "intermitente", "impulso", "estrella-triángulo"];

/** @type {import("../../sdk/jwsim-device.js").DeviceDefinition} */
export const timerRelay = {
  type: "jwsim/timer-relay",
  version: "1.0.0",
  name: "Relé temporizador",
  category: "Maniobra",
  description:
    "Relé temporizador multifunción de riel DIN, bobina A1-A2 y dos contactos conmutados 15-16-18 y 25-26-28. Modos: retardo a la conexión (cierra 15-18 el tiempo después de energizar), retardo a la desconexión (se mantiene el tiempo después de quitar la bobina), intermitente (alterna cada tiempo, empieza cerrado), impulso (cierra al energizar durante el tiempo) y estrella-triángulo (15-18 = estrella desde que se energiza hasta el tiempo; 25-28 = triángulo después de la pausa de conmutación). LED U: alimentado; LED R: relé cerrado.",
  parameters: [
    { id: "coil", label: "Alimentación A1-A2", type: "enum", options: RATINGS, default: "24VDC" },
    { id: "mode", label: "Función", type: "enum", options: TIMER_MODES, default: TIMER_MODES[0] },
    { id: "time", label: "Tiempo", type: "number", default: 5, unit: "s", hint: "0,1 a 300 s" },
    { id: "pauseMs", label: "Pausa estrella → triángulo", type: "number", default: 50, unit: "ms" },
  ],
  terminals: [
    { id: "A1" }, { id: "A2" },
    { id: "15", label: "15 (común 1)" }, { id: "16", label: "16 (NC 1)" }, { id: "18", label: "18 (NA 1)" },
    { id: "25", label: "25 (común 2)" }, { id: "26", label: "26 (NC 2)" }, { id: "28", label: "28 (NA 2)" },
  ],
  electrical: (p) => ({
    loads: [{ id: "coil", a: "A1", b: "A2", rating: String(p.coil), coil: true }],
    contacts: { "15-18": ["15", "18"], "15-16": ["15", "16"], "25-28": ["25", "28"], "25-26": ["25", "26"] },
  }),
  create(ctx) {
    const p = ctx.params;
    const mode = TIMER_MODES.includes(String(p.mode)) ? String(p.mode) : TIMER_MODES[0];
    const T = ms(Math.max(0.1, Math.min(300, Number(p.time) || 0.1)) * 1000);
    const pause = ms(Math.max(0, Number(p.pauseMs) || 0));
    /** @type {bigint | null} */
    let onSince = null;
    /** @type {bigint | null} */
    let offSince = null;
    let wasOn = false;
    return {
      update(t, inp) {
        const on = inp.loads.coil.on;
        if (on && onSince === null) {
          onSince = t;
          offSince = null;
          wasOn = true;
        } else if (!on && onSince !== null) {
          onSince = null;
          offSince = t;
        }
        const since = onSince === null ? 0n : t - onSince;
        /** @type {boolean} */
        let c1 = false;
        /** @type {boolean} */
        let c2 = false;
        /** @type {bigint | undefined} */
        let next;
        let timing = false;
        let progress = 0;
        if (mode === "retardo a la conexión") {
          c1 = on && since >= T;
          timing = on && !c1;
          if (timing && onSince !== null) next = onSince + T;
          progress = on ? Math.min(1, Number(since) / Number(T)) : 0;
        } else if (mode === "retardo a la desconexión") {
          const rest = offSince === null ? undefined : offSince + T;
          c1 = on || (wasOn && rest !== undefined && t < rest);
          timing = !on && c1;
          if (timing) next = rest;
          progress = timing && offSince !== null ? Math.min(1, Number(t - offSince) / Number(T)) : 0;
        } else if (mode === "intermitente") {
          if (on && onSince !== null) {
            const k = since / T;
            c1 = k % 2n === 0n;
            next = onSince + (k + 1n) * T;
            timing = true;
            progress = Number(since % T) / Number(T);
          }
        } else if (mode === "impulso") {
          c1 = on && since < T;
          timing = c1;
          if (c1 && onSince !== null) next = onSince + T;
          progress = c1 ? Number(since) / Number(T) : 0;
        } else {
          // Estrella-triángulo: 15-18 estrella hasta T; 25-28 triángulo desde T + pausa.
          c1 = on && since < T;
          c2 = on && since >= T + pause;
          timing = on && !c2;
          if (on && onSince !== null) next = since < T ? onSince + T : !c2 ? onSince + T + pause : undefined;
          progress = on ? Math.min(1, Number(since) / Number(T)) : 0;
        }
        if (mode !== "estrella-triángulo") c2 = c1;
        const remaining = timing && next !== undefined ? Math.max(0, Number(next - t) / 1e9) : 0;
        return {
          contacts: { "15-18": c1, "15-16": !c1, "25-28": c2, "25-26": !c2 },
          outputs: {
            energized: on,
            closed: c1 || c2,
            closed1: c1,
            closed2: c2,
            timing,
            progress: Math.round(progress * 1000) / 1000,
            remaining: Math.round(remaining * 10) / 10,
            timeTxt: `${String(Number(p.time) || 0).replace(".", ",")} s`,
          },
          nextEventNs: earliest(next),
        };
      },
    };
  },
};

// ------------------------------------------------------------------ temporizador cíclico asimétrico
/** Rangos de escala de las perillas T1 y T2 (fondo de escala, en segundos). */
export const CYCLIC_RANGES = ["1 s", "10 s", "1 min", "10 min", "1 h", "10 h", "1 d", "10 d", "30 d", "100 d"];
const RANGE_S = { "1 s": 1, "10 s": 10, "1 min": 60, "10 min": 600, "1 h": 3600, "10 h": 36000, "1 d": 86400, "10 d": 864000, "30 d": 2592000, "100 d": 8640000 };
/** Tiempo de una perilla: ajuste (0,1 a 1) × fondo de escala del rango. */
export const cyclicSeconds = (range, dial) => (RANGE_S[String(range)] ?? 60) * Math.max(0.1, Math.min(1, Number(dial) || 0.1));
/** «5 min», «1,5 h», «2 d»: el tiempo en la unidad del rango. */
export function cyclicText(sec) {
  const fmt = (v, u) => `${(Math.round(v * 10) / 10).toString().replace(".", ",")} ${u}`;
  if (sec < 60) return fmt(sec, "s");
  if (sec < 3600) return fmt(sec / 60, "min");
  if (sec < 86400) return fmt(sec / 3600, "h");
  return fmt(sec / 86400, "d");
}

/** @type {import("../../sdk/jwsim-device.js").DeviceDefinition} */
export const timerCyclic = {
  type: "jwsim/timer-cyclic",
  version: "1.0.0",
  name: "Temporizador cíclico asimétrico",
  category: "Maniobra",
  description:
    "Relé temporizador cíclico asimétrico de riel DIN, 1 módulo (24–240 VAC/DC, contactos 8 A): con A1-A2 alimentado repite T1 con el relé cerrado (pulso) y T2 abierto (pausa), cada uno con su perilla de rango (1 s, 10 s, 1 min, 10 min, 1 h, 10 h, 1 d, 10 d, 30 d, 100 d) y su perilla de ajuste (0,1 a 1 × el rango): de 0,1 s a 100 días. Ejemplo: cada 1 h encendido 10 min → T1 = 10 min, T2 = 50 min. Arranca con el pulso; con un puente entre A1 y S (o «Arranque: con pausa») arranca con la pausa. Bornes A1 S A2 arriba; abajo 28 25 26 (contacto 2) y 18 15 16 (contacto 1), conmutados 15-16-18 y 25-26-28 que cambian juntos. LED verde: alimentado; LED rojo: relé cerrado.",
  parameters: [
    { id: "coil", label: "Alimentación A1-A2", type: "enum", options: RATINGS, default: "230VAC" },
    { id: "r1", label: "Rango T1 (pulso)", type: "enum", options: CYCLIC_RANGES, default: "10 min" },
    { id: "t1", label: "Ajuste T1", type: "number", default: 0.5, unit: "× rango", hint: "0,1 a 1" },
    { id: "r2", label: "Rango T2 (pausa)", type: "enum", options: CYCLIC_RANGES, default: "1 h" },
    { id: "t2", label: "Ajuste T2", type: "number", default: 1, unit: "× rango", hint: "0,1 a 1" },
    { id: "start", label: "Arranque (sin puente A1-S)", type: "enum", options: ["con pulso", "con pausa"], default: "con pulso" },
  ],
  // Las cuatro perillas del frente se giran con la simulación en marcha (cada clic, un paso).
  actions: [
    { id: "r1", label: "Rango T1", kind: "select", param: "r1", options: CYCLIC_RANGES.map((_, i) => i), labels: CYCLIC_RANGES, mando: false },
    { id: "t1", label: "Ajuste T1", kind: "select", param: "t1", options: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1], mando: false },
    { id: "r2", label: "Rango T2", kind: "select", param: "r2", options: CYCLIC_RANGES.map((_, i) => i), labels: CYCLIC_RANGES, mando: false },
    { id: "t2", label: "Ajuste T2", kind: "select", param: "t2", options: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1], mando: false },
  ],
  terminals: [
    { id: "A1" }, { id: "S", label: "S (puente a A1: arranca con pausa)" }, { id: "A2" },
    { id: "15", label: "15 (común 1)" }, { id: "16", label: "16 (NC 1)" }, { id: "18", label: "18 (NA 1)" },
    { id: "25", label: "25 (común 2)" }, { id: "26", label: "26 (NC 2)" }, { id: "28", label: "28 (NA 2)" },
  ],
  electrical: (p) => ({
    loads: [
      { id: "coil", a: "A1", b: "A2", rating: String(p.coil), coil: true },
      { id: "s", a: "S", b: "A2", rating: String(p.coil) },
    ],
    contacts: { "15-18": ["15", "18"], "15-16": ["15", "16"], "25-28": ["25", "28"], "25-26": ["25", "26"] },
  }),
  create(ctx) {
    const p = ctx.params;
    const pauseParam = String(p.start) === "con pausa";
    let pauseFirst = pauseParam;
    /** @type {bigint | null} */
    let onSince = null;
    return {
      update(t, inp) {
        // Perillas: lo girado a mano en la simulación manda sobre lo configurado.
        const a = inp.actions ?? {};
        const r1 = a.r1 != null ? CYCLIC_RANGES[Number(a.r1)] : p.r1;
        const r2 = a.r2 != null ? CYCLIC_RANGES[Number(a.r2)] : p.r2;
        const t1 = a.t1 != null ? Number(a.t1) : p.t1;
        const t2 = a.t2 != null ? Number(a.t2) : p.t2;
        const T1 = ms(cyclicSeconds(r1, t1) * 1000);
        const T2 = ms(cyclicSeconds(r2, t2) * 1000);
        const txt = `${cyclicText(cyclicSeconds(r1, t1))} / ${cyclicText(cyclicSeconds(r2, t2))}`;
        const on = inp.loads.coil.on;
        // El puente A1-S se lee al energizar: con S alimentado arranca con la pausa.
        if (on && onSince === null) {
          onSince = t;
          pauseFirst = pauseParam || !!inp.loads.s?.on;
        } else if (!on) onSince = null;
        let closed = false;
        /** @type {bigint | undefined} */
        let next;
        let progress = 0;
        let phase = "";
        if (on && onSince !== null) {
          const P = T1 + T2;
          const since = t - onSince;
          const k = since / P;
          const inCycle = since - k * P;
          const first = pauseFirst ? T2 : T1;
          const inFirst = inCycle < first;
          closed = pauseFirst ? !inFirst : inFirst;
          next = onSince + k * P + (inFirst ? first : P);
          const len = inFirst ? first : P - first;
          progress = Number(inFirst ? inCycle : inCycle - first) / Number(len);
          phase = closed ? "T1" : "T2";
        }
        const remaining = next !== undefined ? Math.max(0, Number(next - t) / 1e9) : 0;
        return {
          contacts: { "15-18": closed, "15-16": !closed, "25-28": closed, "25-26": !closed },
          outputs: {
            energized: on,
            closed,
            closed1: closed,
            closed2: closed,
            timing: on,
            phase,
            progress: Math.round(progress * 1000) / 1000,
            remaining: Math.round(remaining * 10) / 10,
            timeTxt: txt,
            r1,
            t1: Number(t1),
            r2,
            t2: Number(t2),
            remainTxt: on ? `${phase} ${cyclicText(remaining)}` : "",
          },
          nextEventNs: earliest(next),
        };
      },
    };
  },
};

// ------------------------------------------------------------------ relé de estado sólido
/** @type {import("../../sdk/jwsim-device.js").DeviceDefinition} */
export const ssr = {
  type: "jwsim/ssr",
  version: "1.0.0",
  name: "Relé de estado sólido",
  category: "Maniobra",
  description:
    "Relé de estado sólido Fotek SSR-40DA: entrada 3-32 VDC en 3 (+) y 4 (−), salida 24-380 VAC 40 A en 1-2, sin contactos móviles (conmuta en el cruce por cero, en menos de 10 ms). Sirve para resistencias calefactoras y cargas que conmutan seguido. La salida solo es para corriente alterna. LED rojo: entrada activa.",
  parameters: [{ id: "label", label: "Rótulo", type: "string", default: "" }],
  terminals: [
    { id: "1", label: "1 (carga AC)" }, { id: "2", label: "2 (carga AC)" },
    { id: "3", label: "3 (+ entrada)" }, { id: "4", label: "4 (− entrada)" },
  ],
  electrical: () => ({
    loads: [{ id: "input", a: "3", b: "4", rating: "24VDC", polar: true }],
    contacts: { "1-2": ["1", "2"] },
  }),
  create() {
    const d = new Delay(ms(8.3), ms(8.3));
    return {
      update(t, inp) {
        const on = d.step(t, inp.loads.input.on);
        return { contacts: { "1-2": on }, outputs: { on, input: inp.loads.input.on }, nextEventNs: earliest(d.next) };
      },
    };
  },
};

// ------------------------------------------------------------------ torre de señalización
/** @type {import("../../sdk/jwsim-device.js").DeviceDefinition} */
export const stackLight = {
  type: "jwsim/stack-light",
  version: "1.0.0",
  name: "Torre de señalización",
  category: "Señalización",
  description:
    "Torre de señalización LED de 3 niveles con zumbador (tipo LTA-205-3, Ø50 mm): rojo (falla), ámbar (aviso) y verde (en marcha), cada uno entre su borne y el común COM (cable negro). Z hace sonar el zumbador.",
  parameters: [
    { id: "rating", label: "Tensión", type: "enum", options: RATINGS, default: "24VDC" },
    { id: "label", label: "Rótulo", type: "string", default: "" },
  ],
  terminals: [
    { id: "COM", label: "COM (común, negro)" },
    { id: "R", label: "Rojo" },
    { id: "A", label: "Ámbar" },
    { id: "V", label: "Verde" },
    { id: "Z", label: "Zumbador" },
  ],
  electrical: (p) => ({
    loads: ["R", "A", "V", "Z"].map((k) => ({ id: k, a: k, b: "COM", rating: String(p.rating) })),
  }),
  create: () => ({
    update: (_t, inp) => ({
      outputs: { red: inp.loads.R.on, amber: inp.loads.A.on, green: inp.loads.V.on, buzzer: inp.loads.Z.on },
    }),
  }),
};

// ------------------------------------------------------------------ fusible
/**
 * Portafusible con su fusible (1 entrada, 2 salida). Lo funde la escena
 * (scene.mjs): si un cortocircuito o un cruce desaparece al abrir el fusible,
 * se funde él y la fuente no dispara. Queda abierto hasta reponerlo (acción
 * «Reponer») o rearmar la escena; con el corto todavía puesto vuelve a fundirse.
 * @type {import("../../sdk/jwsim-device.js").DeviceDefinition}
 */
export const fuse = {
  type: "jwsim/fuse",
  version: "1.0.0",
  name: "Fusible",
  category: "Protección",
  description:
    "Portafusible con fusible de vidrio de 5×20: entrada 1 y salida 2. Un cortocircuito aguas abajo lo funde (se abre y su ventana se pone roja) antes que la protección de la fuente. Se repone con «Reponer» o al rearmar; si el corto sigue, se vuelve a fundir.",
  fuse: true,
  parameters: [{ id: "In", label: "Corriente nominal", type: "enum", options: ["0.5", "1", "2", "4", "6.3", "10"], default: "2", unit: "A" }],
  terminals: [{ id: "1", label: "1 (entrada)" }, { id: "2", label: "2 (salida)" }],
  actions: [{ id: "reponer", label: "Reponer el fusible", kind: "momentary" }],
  electrical: () => ({ contacts: { "1-2": ["1", "2"] } }),
  create(ctx) {
    return {
      update: (_t, inp) => ({ contacts: { "1-2": !inp.blown }, outputs: { blown: !!inp.blown, rating: `${ctx.params.In} A` } }),
    };
  },
};

// ------------------------------------------------------------------ termomagnético
const MCB_CURRENTS = ["2", "4", "6", "10", "16", "20", "25", "32"];
// Disparo magnético instantáneo (múltiplo de In) según la curva (IEC 60898-1:
// B de 3 a 5, C de 5 a 10, D de 10 a 20): aquí el punto medio.
const MCB_MAGNETIC = { B: 4, C: 7.5, D: 15 };

/** @type {import("../../sdk/jwsim-device.js").DeviceDefinition} */
export const breaker = {
  type: "jwsim/breaker",
  version: "1.0.0",
  name: "Interruptor termomagnético",
  category: "Protección",
  description:
    "Interruptor termomagnético (IEC 60898-1) de 1, 2 o 3 polos: entrada 1/3/5 arriba y salida 2/4/6 abajo. Mide la corriente de la salida: dispara por sobrecarga según su imagen térmica (no dispara con 1,13 × In, sí con 1,45 × In) y al instante por cortocircuito o pico (curva B: 4 × In, C: 7,5 × In, D: 15 × In). Al disparar la palanca baja; se rearma subiéndola cuando se enfría. Un cortocircuito directo de la red lo corta la protección de la fuente.",
  parameters: [
    { id: "poles", label: "Polos", type: "enum", options: ["1P", "2P", "3P"], default: "1P" },
    { id: "In", label: "Corriente nominal", type: "enum", options: MCB_CURRENTS, default: "6", unit: "A" },
    { id: "curve", label: "Curva", type: "enum", options: ["B", "C", "D"], default: "C" },
    { id: "start", label: "Al arrancar", type: "enum", options: ["cerrado (I)", "abierto (O)"], default: "cerrado (I)" },
    { id: "tauS", label: "Constante térmica", type: "number", default: 60, unit: "s", hint: "acortada para el taller" },
  ],
  terminals: [
    { id: "1", label: "1 (entrada)" }, { id: "3", label: "3 (entrada)" }, { id: "5", label: "5 (entrada)" },
    { id: "2", label: "2 (salida)" }, { id: "4", label: "4 (salida)" }, { id: "6", label: "6 (salida)" },
  ],
  actions: [{ id: "lever", label: "Palanca I/O", kind: "toggle" }],
  electrical: () => ({ contacts: { "1-2": ["1", "2"], "3-4": ["3", "4"], "5-6": ["5", "6"] } }),
  currentSensors: () => [{ id: "out", terminals: ["2", "4", "6"] }],
  create(ctx) {
    const p = ctx.params;
    const In = Number(p.In) || 6;
    const curve = /** @type {"B" | "C" | "D"} */ (["B", "C", "D"].includes(String(p.curve)) ? String(p.curve) : "C");
    const heat = thermalImage(Number(p.tauS) || 60);
    const TRIP = 1.3 ** 2; // entre 1,13 y 1,45 × In
    const flip = lever();
    let on = !String(p.start).startsWith("abierto");
    let tripped = false;
    return {
      update(t, inp) {
        const amps = Object.values(inp.currents?.out ?? {});
        const I = on && amps.length ? Math.max(...amps) : 0;
        const theta = heat.update(t, I / In);
        if (flip(inp.actions.lever)) {
          // Subir la palanca rearma solo si el bimetal se enfrió.
          if (on) on = false;
          else if (heat.theta < 1) {
            on = true;
            tripped = false;
          }
        }
        if (on && (theta >= TRIP - 1e-9 || I >= MCB_MAGNETIC[curve] * In)) {
          on = false;
          tripped = true;
        }
        return {
          contacts: { "1-2": on, "3-4": on, "5-6": on },
          outputs: {
            on,
            tripped,
            corriente: Math.round(I * 100) / 100,
            calor: Math.round((theta / TRIP) * 100),
            rating: `${curve}${In}`,
          },
          nextEventNs: on ? heat.when(t, TRIP) : undefined,
        };
      },
    };
  },
};

// ------------------------------------------------------------------ diferencial
/** @type {import("../../sdk/jwsim-device.js").DeviceDefinition} */
export const rcd = {
  type: "jwsim/rcd",
  version: "1.0.0",
  name: "Interruptor diferencial",
  category: "Protección",
  description:
    "Interruptor diferencial de 2 polos (IEC 61008-1), protección de las personas: entrada 1 (L) y 3 (N) arriba, salida 2 y 4 abajo. Corta la fase y el neutro cuando la corriente que vuelve por el neutro no es la que salió por la fase (fuga a tierra de IΔn o más). El botón T simula una fuga y debe dispararlo: pruébelo al energizar el tablero. Al disparar la palanca baja; se rearma subiéndola. También dispara con una falla de aislamiento real: la fuga de una carcasa unida a la barra de tierra (PE) vuelve por tierra y no por el neutro.",
  parameters: [
    { id: "In", label: "Corriente nominal", type: "enum", options: ["25", "40", "63"], default: "25", unit: "A" },
    { id: "idn", label: "Sensibilidad IΔn", type: "enum", options: ["30", "300"], default: "30", unit: "mA" },
    { id: "start", label: "Al arrancar", type: "enum", options: ["cerrado (I)", "abierto (O)"], default: "cerrado (I)" },
  ],
  terminals: [
    { id: "1", label: "1 (L entrada)" }, { id: "3", label: "3 (N entrada)" },
    { id: "2", label: "2 (L salida)" }, { id: "4", label: "4 (N salida)" },
  ],
  actions: [
    { id: "lever", label: "Palanca I/O", kind: "toggle" },
    { id: "test", label: "T (prueba)", kind: "momentary" },
  ],
  electrical: () => ({ contacts: { "1-2": ["1", "2"], "3-4": ["3", "4"] } }),
  create(ctx) {
    const p = ctx.params;
    const flip = lever();
    let on = !String(p.start).startsWith("abierto");
    let tripped = false;
    const idn = Number(p.idn) || 30;
    const rating = `${idn}mA`;
    return {
      update(_t, inp) {
        if (flip(inp.actions.lever)) {
          if (on) on = false;
          else {
            on = true;
            tripped = false;
          }
        }
        // Fuga a tierra (falla de aislamiento con la carcasa aterrada): la
        // escena la entrega en inp.leak (mA); el botón T simula una.
        const leak = Number(inp.leak) || 0;
        if (on && (inp.actions.test || leak >= idn)) {
          on = false;
          tripped = true;
        }
        return { contacts: { "1-2": on, "3-4": on }, outputs: { on, tripped, rating, fuga: Math.round(leak) } };
      },
    };
  },
};

// ------------------------------------------------------------------ barra de tierra
const EARTH_TERMS = ["PE1", "PE2", "PE3", "PE4", "PE5", "PE6", "PE7", "PE8"];
/** @type {import("../../sdk/jwsim-device.js").DeviceDefinition} */
export const earthBar = {
  type: "jwsim/earth-bar",
  version: "1.0.0",
  name: "Barra de tierra (PE)",
  category: "Protección",
  description:
    "Barra de cobre de puesta a tierra del tablero, unida al pozo de tierra: sus 8 bornes (PE1-PE4 arriba, PE5-PE8 abajo) son el mismo punto. Cada carcasa metálica (motor, variador, fuente) se une a ella con su conductor verde-amarillo (PE). Con la carcasa aterrada, una falla de aislamiento descarga la fuga por el PE y el diferencial dispara; sin PE, la carcasa queda con tensión y nadie la corta hasta que alguien la toca.",
  parameters: [],
  terminals: EARTH_TERMS.map((id) => ({ id, label: `${id} (tierra)` })),
  earth: true,
  electrical: () => ({ contacts: Object.fromEntries(EARTH_TERMS.slice(1).map((t) => [`PE1-${t}`, ["PE1", t]])) }),
  create: () => ({
    update: () => ({ contacts: Object.fromEntries(EARTH_TERMS.slice(1).map((t) => [`PE1-${t}`, true])) }),
  }),
};

// ------------------------------------------------------------- bornes de paso
const FT_N = [1, 2, 3, 4];
const FT_BRIDGES = ["sin puente", "1-2", "3-4", "1-2 y 3-4", "1-2-3", "2-3-4", "1-2-3-4"];
/** Grupos de bornes unidos por el puente (p. ej. «1-2 y 3-4» → [[1,2],[3,4]]). */
const ftGroups = (b) => (b && b !== "sin puente" ? String(b).split(" y ").map((g) => g.split("-").map(Number)) : []);
/** @type {import("../../sdk/jwsim-device.js").DeviceDefinition} */
export const feedthrough = {
  type: "jwsim/feedthrough",
  version: "1.0.0",
  name: "Bornes de paso (bloque de 4)",
  category: "Protección",
  description:
    "Bloque de 4 bornes de paso para riel DIN (como el UT 2,5 o el WDU 2,5: unos 6 mm cada uno, el bloque mide 2,5 cm). Cada borne une su tornillo de arriba (1A…4A) con el de abajo (1B…4B): un cable entra por un lado y sale por el otro, por ejemplo del tablero al campo. El puente enchufable une bornes vecinos para repartir un mismo potencial (común de 24 V, neutro). Color gris (fase o señal), azul (neutro o 0 V) o verde-amarillo (tierra).",
  parameters: [
    { id: "puente", label: "Puente", type: "enum", options: FT_BRIDGES, default: "sin puente", hint: "une bornes vecinos" },
    { id: "color", label: "Color", type: "enum", options: ["gris", "azul", "verde-amarillo"], default: "gris" },
  ],
  terminals: [...FT_N.map((n) => ({ id: `${n}A`, label: `${n} arriba` })), ...FT_N.map((n) => ({ id: `${n}B`, label: `${n} abajo` }))],
  electrical: (p) => ({
    contacts: Object.fromEntries([
      ...FT_N.map((n) => [`${n}`, [`${n}A`, `${n}B`]]),
      ...ftGroups(p?.puente).flatMap((g) => g.slice(1).map((n) => [`P${g[0]}-${n}`, [`${g[0]}A`, `${n}A`]])),
    ]),
  }),
  create: (ctx) => {
    const keys = [...FT_N.map(String), ...ftGroups(ctx.params?.puente).flatMap((g) => g.slice(1).map((n) => `P${g[0]}-${n}`))];
    return { update: () => ({ contacts: Object.fromEntries(keys.map((k) => [k, true])) }) };
  },
};

// ------------------------------------------------------------------ guardamotor
/** @type {import("../../sdk/jwsim-device.js").DeviceDefinition} */
export const motorProtector = {
  type: "jwsim/motor-protector",
  version: "1.0.0",
  name: "Guardamotor",
  category: "Protección",
  description:
    "Guardamotor (disyuntor de motor) con contacto auxiliar 13-14 / 21-22: polos 1-2, 3-4 y 5-6 con protección térmica de clase 10 ajustable (dial) y magnética instantánea a 13 veces el máximo del rango, más disparo por falta de fase. La perilla se gira a I para cerrar y a O para abrir; al disparar queda en TRIP y hay que llevarla a O antes de volver a I (con el bimetal frío). TEST dispara. Auxiliar: 13-14 NA y 21-22 NC siguen a los polos.",
  parameters: [
    { id: "range", label: "Rango", type: "enum", options: NR2_25_RANGES, default: "2.5-4 A" },
    { id: "ajuste", label: "Ajuste (dial)", type: "number", default: 3.2, unit: "A", hint: "dentro del rango; corriente nominal del motor" },
    { id: "start", label: "Al arrancar", type: "enum", options: ["abierto (O)", "cerrado (I)"], default: "abierto (O)" },
    { id: "tripMs", label: "Tiempo de disparo (falta de fase)", type: "number", default: 4000, unit: "ms" },
    { id: "tauS", label: "Constante térmica", type: "number", default: 120, unit: "s", hint: "120 s da la curva de clase 10" },
  ],
  terminals: [
    { id: "1", label: "1/L1" }, { id: "3", label: "3/L2" }, { id: "5", label: "5/L3" },
    { id: "2", label: "2/T1" }, { id: "4", label: "4/T2" }, { id: "6", label: "6/T3" },
    { id: "13" }, { id: "14" }, { id: "21" }, { id: "22" },
  ],
  actions: [
    { id: "knob", label: "Perilla I/O", kind: "toggle" },
    { id: "test", label: "TEST (disparar)", kind: "momentary" },
    // Dial de ajuste: fracción del rango (0 = mínimo, 1 = máximo); parte del
    // parámetro «ajuste» (salida ajusteRel) hasta que se gira.
    { id: "ajuste", label: "Ajuste (dial)", kind: "select", rel: "ajusteRel", options: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1], mando: false },
  ],
  electrical: () => ({
    phaseLoads: [{ id: "line", terminals: ["1", "3", "5"] }],
    contacts: { "1-2": ["1", "2"], "3-4": ["3", "4"], "5-6": ["5", "6"], "13-14": ["13", "14"], "21-22": ["21", "22"] },
  }),
  currentSensors: () => [{ id: "line", terminals: ["2", "4", "6"] }],
  create(ctx) {
    const p = ctx.params;
    const [lo, hi] = String(p.range).replace(" A", "").split("-").map(Number);
    const ajuste0 = Math.min(hi, Math.max(lo, Number(p.ajuste) || lo));
    const heat = thermalImage(Number(p.tauS) || 120);
    const TRIP = 1.15 ** 2;
    const flip = lever();
    let on = String(p.start).startsWith("cerrado");
    let tripped = false;
    /** @type {bigint | null} */
    let lossSince = null;
    return {
      update(t, inp) {
        // Dial girado desde la vista 3D: fracción del rango, al 0,01 A.
        const rel = inp.actions.ajuste;
        const ajuste = rel == null ? ajuste0 : Math.round((lo + Math.min(1, Math.max(0, Number(rel))) * (hi - lo)) * 100) / 100;
        const amps = Object.values(inp.currents?.line ?? {});
        const I = on && amps.length ? Math.max(...amps) : 0;
        const theta = heat.update(t, I / ajuste);
        const terms = inp.phases?.line?.terms ?? {};
        const n = new Set(["1", "3", "5"].map((k) => terms[k]?.phase).filter(Boolean)).size;
        // Monofásico con los 3 polos en serie (L por 1-2, retorno por 3-4 y 5-6):
        // los tres bimetales llevan la misma corriente y no hay falta de fase.
        const balanced = amps.length === 3 && Math.min(...amps) > 0.5 * Math.max(...amps) && Math.max(...amps) > 0;
        const loss = on && (n === 1 || n === 2) && !balanced;
        if (loss) lossSince ??= t;
        else lossSince = null;
        const due = lossSince === null ? undefined : lossSince + ms(p.tripMs);
        if (flip(inp.actions.knob)) {
          // Disparado: la perilla va a O (rearma); en O, a I si el bimetal se enfrió.
          if (tripped) tripped = false;
          else if (on) on = false;
          else if (heat.theta < 1) on = true;
        }
        if (on && (inp.actions.test || theta >= TRIP - 1e-9 || I >= 13 * hi || (due !== undefined && t >= due))) {
          on = false;
          tripped = true;
        }
        return {
          contacts: { "1-2": on, "3-4": on, "5-6": on, "13-14": on, "21-22": !on },
          outputs: {
            on,
            tripped,
            // Perilla: 0 = O, 0,5 = TRIP, 1 = I.
            knob: on ? 1 : tripped ? 0.5 : 0,
            faltaFase: loss,
            corriente: Math.round(I * 100) / 100,
            calor: Math.round((theta / TRIP) * 100),
            ajuste,
            ajusteRel: hi > lo ? (ajuste - lo) / (hi - lo) : 0,
            ajusteTxt: `${fmtA(ajuste)} A (${fmtA(lo)}-${fmtA(hi)})`,
          },
          nextEventNs: on ? earliest(due, heat.when(t, TRIP)) : undefined,
        };
      },
    };
  },
};
