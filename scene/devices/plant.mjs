// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// @ts-check
// Planta (G8 3D): procesos que mueve un motor de la escena y cuyas salidas
// accionan los sensores (finales de carrera, inductivo, fotoeléctrico) por
// su parámetro «source». No tienen bornes: se enlazan por nombre
// (p. ej. «M1.speed»), como un sensor se enlaza a la posición de un cilindro.
// La vista 3D (app/renderer/scene3d.js) los dibuja con su estado.

import { earliest, ms } from "../device-kit.mjs";

const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
const clamp01 = (v) => Math.max(0, Math.min(1, v));
/** Instante (ns) dentro de `sec` segundos, al menos 1 ns después de t. */
const after = (t, sec) => (sec === undefined || !Number.isFinite(sec) || sec < 0 ? undefined : t + BigInt(Math.max(1, Math.ceil(sec * 1e9))));
/** Salida que entrega piezas: «C1» = C1.salidas; «C1.desviadas» tal cual. */
const fromOut = (d) => (String(d).includes(".") ? String(d) : `${String(d)}.salidas`);
/** Tope o desviador accionado: verdadero o posición del cilindro sobre la mitad. */
const raised = (v) => v === true || num(v, 0) > 0.5;
const RAMP_STEP_S = 0.02; // con la velocidad cambiando, la planta se reevalúa cada 20 ms

/** @type {import("../../sdk/jwsim-device.js").DeviceDefinition} */
export const conveyor = {
  type: "jwsim/conveyor",
  version: "1.3.0",
  name: "Cinta transportadora",
  category: "Planta",
  description:
    "Cinta de rodillos movida por un motor de la escena (parámetro Motor, p. ej. M1.speed: la velocidad del motor de -1 a 1). Las piezas se ponen con «Poner pieza» o solas cada cierto tiempo, avanzan con la cinta y caen al final. Dos puntos de detección (A y B) accionan los sensores con source C1.sensorA / C1.sensorB (Desde 1, Hasta 1). Cuenta las piezas que salen. Con «Recibe de» (otra cinta, p. ej. C1) las piezas que caen al final de esa cinta entran por el inicio de esta, como dos tramos de una línea; también recibe de un alimentador (F1). Si el inicio está ocupado, la pieza que llega espera (salida «espera») y entra en cuanto hay lugar. Tope (p. ej. Y1.position de un cilindro): mientras está arriba las piezas se detienen en el punto del tope y se acumulan detrás. Desviador (p. ej. Y2.position): mientras está afuera empuja fuera de la cinta la pieza que pasa por su punto y la cuenta en C1.desviadas (otra cinta o una caja la recibe con «Recibe de» = C1.desviadas).",
  parameters: [
    { id: "motor", label: "Motor", type: "string", default: "", hint: "dispositivo.salida de -1 a 1, p. ej. M1.speed" },
    { id: "largo", label: "Largo", type: "number", default: 2, unit: "m" },
    { id: "velocidad", label: "Velocidad nominal", type: "number", default: 0.25, unit: "m/s" },
    { id: "pieza", label: "Largo de la pieza", type: "number", default: 0.2, unit: "m" },
    { id: "sensorA", label: "Punto A (desde el inicio)", type: "number", default: 0.4, unit: "m" },
    { id: "sensorB", label: "Punto B (desde el inicio)", type: "number", default: 1.7, unit: "m" },
    { id: "cada", label: "Pieza nueva cada", type: "number", default: 0, unit: "s", hint: "0 = solo a mano" },
    { id: "desde", label: "Recibe de", type: "string", default: "", hint: "otra cinta o un alimentador (p. ej. C1, F1, o C1.desviadas para lo que desvía C1): sus piezas pasan a esta; en Planta 3D se pone solo al juntarlos" },
    { id: "tope", label: "Tope", type: "string", default: "", hint: "dispositivo.salida que sube el tope (p. ej. Y1.position); vacío = sin tope" },
    { id: "puntoTope", label: "Punto del tope (desde el inicio)", type: "number", default: 1, unit: "m" },
    { id: "desvio", label: "Desviador", type: "string", default: "", hint: "dispositivo.salida que empuja la pieza fuera (p. ej. Y2.position); vacío = sin desviador" },
    { id: "puntoDesvio", label: "Punto del desviador (desde el inicio)", type: "number", default: 1.4, unit: "m" },
  ],
  terminals: [],
  actions: [{ id: "poner", label: "Poner pieza", kind: "momentary" }],
  reads: (p) => [
    ...(p.motor ? [{ id: "motor", source: String(p.motor) }] : []),
    ...(p.desde ? [{ id: "entrada", source: fromOut(p.desde) }] : []),
    ...(p.tope ? [{ id: "tope", source: String(p.tope) }] : []),
    ...(p.desvio ? [{ id: "desvio", source: String(p.desvio) }] : []),
  ],
  create(ctx) {
    const p = ctx.params;
    const L = Math.max(0.2, num(p.largo, 2));
    const xT = num(p.puntoTope, 1);
    const xD = num(p.puntoDesvio, 1.4);
    let desviadas = 0;
    const vNom = num(p.velocidad, 0.25);
    const len = Math.max(0.02, num(p.pieza, 0.2));
    const sA = num(p.sensorA, 0.4);
    const sB = num(p.sensorB, 1.7);
    const every = Math.max(0, num(p.cada, 0));
    /** @type {number[]} centro de cada pieza (m desde el inicio) */
    let pieces = [];
    let salidas = 0;
    /** @type {bigint | null} */
    let lastT = null;
    let lastV = 0;
    let lastPut = false;
    /** @type {bigint | null} */
    let nextAuto = every > 0 ? 0n : null;
    /** @type {number | null} piezas que había entregado la cinta anterior */
    let lastIn = null;
    let pend = 0; // piezas que llegaron con el inicio ocupado
    let lastTope = false;
    const covers = (s) => pieces.some((x) => Math.abs(x - s) <= len / 2 + 1e-9);
    return {
      update(t, inp) {
        const speed = Math.max(-1, Math.min(1, num(inp.values.motor, 0)));
        const v = speed * vNom;
        // Avance desde la última evaluación (trapecio: exacto en una rampa lineal).
        const topeUp = !!p.tope && raised(inp.values.tope);
        const desvOut = !!p.desvio && raised(inp.values.desvio);
        if (lastT !== null && t > lastT) {
          const dx = ((lastV + v) / 2) * (Number(t - lastT) / 1e9);
          // Con el tope arriba, la primera pieza antes del tope se para en él
          // y las de atrás se acumulan a su paso (de adelante hacia atrás).
          const sorted = [...pieces].sort((a, b) => b - a);
          let limit = Infinity;
          pieces = sorted.map((x) => {
            let nx = x + dx;
            if (dx > 0 && lastTope && x + len / 2 <= xT + 1e-9) nx = Math.min(nx, xT - len / 2);
            if (dx > 0 && nx > limit) nx = Math.max(x, limit);
            limit = nx - len * 1.05;
            return nx;
          });
        }
        lastTope = topeUp;
        lastT = t;
        lastV = v;
        // Desviador afuera: saca la pieza que está en su punto.
        if (desvOut) {
          const n0 = pieces.length;
          pieces = pieces.filter((x) => Math.abs(x - xD) > len / 2 + 1e-9);
          desviadas += n0 - pieces.length;
        }
        // Caen al pasar el final; las que retroceden más allá del inicio también se quitan.
        const before = pieces.length;
        pieces = pieces.filter((x) => x - len / 2 < L);
        salidas += before - pieces.length;
        pieces = pieces.filter((x) => x + len / 2 > 0);
        // Pieza nueva: a mano (flanco) o sola; solo si el inicio está libre.
        const put = !!inp.actions.poner;
        const isFree = () => !pieces.some((x) => x - len / 2 < len * 1.05);
        const free = isFree();
        if (put && !lastPut && free) pieces.push(len / 2);
        lastPut = put;
        // Tramo anterior o alimentador: cada pieza que entrega entra por el
        // inicio; si está ocupado, espera su turno.
        const inN = num(inp.values.entrada, 0);
        if (lastIn !== null && inN > lastIn) pend += inN - lastIn;
        lastIn = inN;
        if (pend > 0 && isFree()) {
          pieces.push(len / 2);
          pend--;
        }
        if (nextAuto !== null && t >= nextAuto) {
          if (isFree()) pieces.push(len / 2);
          nextAuto = t + ms(every * 1000);
        }
        pieces.sort((a, b) => a - b);
        // Próximo cambio: un borde de pieza que llega a un punto o al final.
        let dt;
        if (v !== 0) {
          for (const x of pieces) {
            const gate = pend > 0 ? [len * 1.55 + 1e-6] : [];
            const stop = topeUp ? [xT - len / 2] : [];
            const push = desvOut ? [xD - len / 2 + 1e-6] : [];
            for (const target of [sA - len / 2, sA + len / 2, sB - len / 2, sB + len / 2, L + len / 2, ...gate, ...stop, ...push]) {
              const s = (target - x) / v;
              if (s > 1e-9 && (dt === undefined || s < dt)) dt = s;
            }
          }
        }
        // Detenidas por el tope (o por la de adelante): velocidad 0 en la vista.
        const held = [];
        if (topeUp && v > 0) {
          let lim = Infinity;
          for (const x of [...pieces].sort((a, b) => b - a)) {
            const atStop = x + len / 2 <= xT + 1e-6 && x + len / 2 >= xT - 1e-6;
            if (atStop || x >= lim - 1e-6) {
              held.push(x);
              lim = x - len * 1.05;
            } else if (x + len / 2 < xT) lim = Math.min(lim, x - len * 1.05);
          }
        }
        // Mientras alguna se acerca a la cola, se reevalúa seguido.
        const queueing = held.length > 0 && pieces.some((x) => x + len / 2 < xT - 1e-6 && !held.includes(x));
        return {
          outputs: {
            sensorA: covers(sA),
            sensorB: covers(sB),
            piezas: pieces.map((x) => Math.round(x * 1000) / 1000),
            velPiezas: pieces.map((x) => (held.includes(x) ? 0 : Math.round(v * 1000) / 1000)),
            avance: Math.round(v * 1000) / 1000,
            salidas,
            desviadas,
            enCinta: pieces.length,
            espera: pend,
            topeArriba: topeUp,
            desviadorAfuera: desvOut,
          },
          nextEventNs: earliest(after(t, dt), nextAuto ?? undefined, speed !== 0 && Math.abs(speed) < 1 ? after(t, RAMP_STEP_S) : undefined, queueing ? after(t, 0.05) : undefined),
        };
      },
    };
  },
};


const isOn = (v) => v === true || num(v, 0) > 0;

/** @type {import("../../sdk/jwsim-device.js").DeviceDefinition} */
export const feeder = {
  type: "jwsim/feeder",
  version: "1.0.0",
  name: "Alimentador de piezas",
  category: "Planta",
  description:
    "Entrega piezas a la cinta que tiene delante (en la cinta, «Recibe de» = F1; en Planta 3D se pone solo al juntarlos), como el generador de cajas de Open Industry Project. Entrega una cada cierto tiempo mientras «Habilita» está activo (vacío = siempre; p. ej. M2.running o la salida de un relé) y una más con «Poner pieza». Con Stock > 0 se agota y avisa vacío (F1.vacio) hasta «Reponer». Cuenta las entregadas en F1.salidas.",
  parameters: [
    { id: "cada", label: "Pieza nueva cada", type: "number", default: 4, unit: "s", hint: "0 = solo a mano" },
    { id: "habilita", label: "Habilita", type: "string", default: "", hint: "dispositivo.salida que lo activa; vacío = siempre" },
    { id: "stock", label: "Stock", type: "number", default: 0, hint: "piezas en el alimentador; 0 = sin límite" },
    { id: "empujador", label: "Empujador", type: "string", default: "", hint: "cilindro que empuja la pieza de abajo del cargador a la cinta (p. ej. Y1): entrega una por cada salida completa; sin él, entrega por tiempo" },
  ],
  terminals: [],
  actions: [
    { id: "poner", label: "Poner pieza", kind: "momentary" },
    { id: "reponer", label: "Reponer", kind: "momentary" },
  ],
  reads: (p) => [
    ...(p.habilita ? [{ id: "habilita", source: String(p.habilita) }] : []),
    ...(p.empujador ? [{ id: "empuja", source: String(p.empujador).includes(".") ? String(p.empujador) : `${p.empujador}.extended` }] : []),
  ],
  create(ctx) {
    const p = ctx.params;
    const every = Math.max(0, num(p.cada, 4));
    const stock = Math.max(0, Math.round(num(p.stock, 0)));
    let salidas = 0;
    let quedan = stock;
    let lastPut = false;
    let lastFill = false;
    let lastPush = false;
    const pusher = !!p.empujador;
    /** @type {bigint | null} */
    let next = null;
    const give = () => {
      if (stock > 0 && quedan <= 0) return;
      salidas++;
      if (stock > 0) quedan--;
    };
    return {
      update(t, inp) {
        const on = p.habilita ? isOn(inp.values.habilita) : true;
        const fill = !!inp.actions.reponer;
        if (fill && !lastFill) quedan = stock;
        lastFill = fill;
        const put = !!inp.actions.poner;
        if (put && !lastPut) give();
        lastPut = put;
        // Con empujador: una pieza por cada vez que el vástago llega afuera.
        const push = isOn(inp.values.empuja);
        if (pusher && push && !lastPush && on) give();
        lastPush = push;
        if (pusher || !on || every <= 0) next = null;
        else {
          if (next === null) next = t; // al habilitarse entrega la primera
          if (t >= next) {
            give();
            next = t + ms(every * 1000);
          }
        }
        return {
          outputs: { salidas, quedan: stock > 0 ? quedan : -1, vacio: stock > 0 && quedan <= 0, activo: on },
          nextEventNs: next ?? undefined,
        };
      },
    };
  },
};

/** @type {import("../../sdk/jwsim-device.js").DeviceDefinition} */
export const bin = {
  type: "jwsim/bin",
  version: "1.0.0",
  name: "Caja de llegada",
  category: "Planta",
  description:
    "Recibe las piezas que caen al final de una cinta (parámetro «Recibe de», p. ej. C1; en Planta 3D se pone solo al ponerla bajo el final) y las retira de la planta, como el despawner de Open Industry Project. Cuenta las piezas (B1.piezas, B1.total) y con Capacidad > 0 avisa llena (B1.llena: un sensor con source B1.llena, Desde 1 Hasta 1) hasta «Vaciar».",
  parameters: [
    { id: "desde", label: "Recibe de", type: "string", default: "", hint: "cinta cuyo final cae aquí (p. ej. C1)" },
    { id: "capacidad", label: "Capacidad", type: "number", default: 10, hint: "piezas; 0 = sin límite" },
  ],
  terminals: [],
  actions: [{ id: "vaciar", label: "Vaciar", kind: "momentary" }],
  reads: (p) => (p.desde ? [{ id: "entrada", source: fromOut(p.desde) }] : []),
  create(ctx) {
    const cap = Math.max(0, Math.round(num(ctx.params.capacidad, 10)));
    let piezas = 0;
    let total = 0;
    /** @type {number | null} */
    let lastIn = null;
    let lastEmpty = false;
    return {
      update(_t, inp) {
        const inN = num(inp.values.entrada, 0);
        if (lastIn !== null && inN > lastIn) {
          piezas += inN - lastIn;
          total += inN - lastIn;
        }
        lastIn = inN;
        const e = !!inp.actions.vaciar;
        if (e && !lastEmpty) piezas = 0;
        lastEmpty = e;
        const llena = cap > 0 && piezas >= cap;
        return {
          outputs: { piezas, total, llena, rebalse: cap > 0 && piezas > cap },
        };
      },
    };
  },
};

// Tanque: modelo de balance de volumen discretizado. La forma da el área de
// la sección a cada altura, A(h) ∝ f(h / H), y de ahí V(h); el estado es el
// volumen, que se integra con RK4 a paso fijo (pasoMs):
//   dV/dt = bomba × caudal − consumo − válvula × Cd · a · √(2 g h)
// (la última es la descarga por gravedad de Torricelli por un orificio de
// diámetro salidaMm). El nivel publicado es la fracción de la altura, en
// tramos lineales de un paso: los sensores enlazados ven el cruce exacto.
// Con área constante y sin descarga por gravedad el nivel es lineal y no
// hace falta discretizar (un solo tramo hasta el próximo cambio).
export const TANK_SHAPES = {
  "cilindro vertical": () => 1,
  rectangular: () => 1,
  "cilindro horizontal": (x) => Math.sqrt(Math.max(0, x * (1 - x))),
  "cono (tolva)": (x) => x * x,
  "prisma en V": (x) => x,
  "cuarto de círculo": (x) => Math.sqrt(Math.max(0, x * (2 - x))),
  esfera: (x) => Math.max(0, x * (1 - x)),
};
const CONSTANT_AREA = new Set(["cilindro vertical", "rectangular"]);
const G = 9.81;
const CD = 0.61; // coeficiente de descarga de un orificio de borde vivo

/**
 * Tabla V(x) normalizada (0 a 1) de una forma, para pasar de volumen a altura.
 * @param {(x: number) => number} f
 */
function volumeTable(f, n = 400) {
  const F = [0];
  for (let i = 1; i <= n; i++) F.push(F[i - 1] + (f((i - 1) / n) + f(i / n)) / 2 / n);
  const total = F[n];
  return F.map((v) => v / total);
}

/** Fracción de altura x para una fracción de volumen v (tabla monótona). @param {number[]} F @param {number} v */
function heightOf(F, v) {
  if (v <= 0) return 0;
  if (v >= 1) return 1;
  let lo = 0;
  let hi = F.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (F[mid] < v) lo = mid;
    else hi = mid;
  }
  const n = F.length - 1;
  const span = F[hi] - F[lo] || 1;
  return (lo + (v - F[lo]) / span) / n;
}

/** Fracción de volumen para una fracción de altura x. @param {number[]} F @param {number} x */
function volumeOf(F, x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const n = F.length - 1;
  const i = Math.min(n - 1, Math.floor(x * n));
  return F[i] + (F[i + 1] - F[i]) * (x * n - i);
}

/** @type {import("../../sdk/jwsim-device.js").DeviceDefinition} */
export const tank = {
  type: "jwsim/tank",
  version: "1.2.0",
  name: "Tanque con bomba",
  category: "Planta",
  description:
    "Tanque con modelo de balance de volumen discretizado. Forma (cilindro vertical u horizontal, rectangular, cono, prisma en V, cuarto de círculo o esfera): da el área de la sección a cada altura, así el nivel sube más rápido donde el tanque es angosto. Lo llena una bomba de la escena (parámetro Bomba, p. ej. M1.running o la velocidad de un variador) y lo vacían un consumo fijo y, con «Diámetro de la descarga», una descarga por gravedad (Torricelli: más caudal con más altura) que abre otra salida (p. ej. Y1.open de una electroválvula; vacía = siempre abierta). Se integra con RK4 al paso de discretización. El nivel (T1.nivel, fracción de la altura de 0 a 1) acciona los sensores de nivel con Desde/Hasta (p. ej. nivel alto: Desde 0,8 Hasta 1). Avisa si rebalsa o queda vacío. Con «Recibe de» (otro tanque, p. ej. T1) la bomba succiona de ese tanque: no da caudal si el de origen está vacío (y el de origen descuenta lo bombeado con su «Extracción» = T2.caudalEntrada; en Planta 3D lo arma la herramienta «Tubería con bomba»).",
  parameters: [
    { id: "forma", label: "Forma", type: "enum", options: Object.keys(TANK_SHAPES), default: "cilindro vertical", design: true },
    { id: "volumen", label: "Capacidad", type: "number", default: 200, unit: "L" },
    { id: "alto", label: "Alto", type: "number", default: 1.2, unit: "m", hint: "en el cilindro horizontal y la esfera, el diámetro" },
    { id: "bomba", label: "Bomba", type: "string", default: "", hint: "dispositivo.salida de 0 a 1, p. ej. M1.running" },
    { id: "caudal", label: "Caudal de la bomba", type: "number", default: 40, unit: "L/min" },
    { id: "consumo", label: "Consumo fijo", type: "number", default: 15, unit: "L/min" },
    { id: "desde", label: "Recibe de", type: "string", default: "", hint: "tanque del que succiona la bomba (p. ej. T1); vacío = toma de la red" },
    { id: "extraccion", label: "Extracción de otro equipo", type: "string", default: "", hint: "dispositivo.salida en L/min, p. ej. RED1.qBombas (las bombas que succionan de este tanque)" },
    { id: "salidaMm", label: "Diámetro de la descarga", type: "number", default: 0, unit: "mm", hint: "0 = sin descarga por gravedad" },
    { id: "valvula", label: "Válvula de descarga", type: "string", default: "", hint: "dispositivo.salida, p. ej. Y1.open (vacía: siempre abierta)" },
    { id: "nivel0", label: "Nivel inicial", type: "number", default: 50, unit: "%" },
    { id: "pasoMs", label: "Paso de discretización", type: "number", default: 100, unit: "ms", hint: "1 a 1000 ms: más chico, más preciso y más lento" },
  ],
  terminals: [],
  actions: [{ id: "consumo", label: "Consumo", kind: "value", min: 0, max: 100, unit: "L/min" }],
  reads: (p) => [
    ...(p.bomba ? [{ id: "bomba", source: String(p.bomba) }] : []),
    ...(p.valvula ? [{ id: "valvula", source: String(p.valvula) }] : []),
    ...(p.extraccion ? [{ id: "extraccion", source: String(p.extraccion) }] : []),
    ...(p.desde ? [{ id: "fuenteVacia", source: `${String(p.desde).split(".")[0]}.vacio` }] : []),
  ],
  create(ctx) {
    const p = ctx.params;
    const forma = String(p.forma) in TANK_SHAPES ? String(p.forma) : "cilindro vertical";
    const F = volumeTable(TANK_SHAPES[forma]);
    const vmax = Math.max(1, num(p.volumen, 200)); // L
    const H = Math.max(0.05, num(p.alto, 1.2)); // m
    const dOut = Math.max(0, num(p.salidaMm, 0)) / 1000; // m
    const aOut = (Math.PI * dOut * dOut) / 4;
    const stepS = Math.max(1, Math.min(1000, num(p.pasoMs, 100))) / 1000;
    const linear = CONSTANT_AREA.has(forma) && aOut === 0;
    let V = vmax * volumeOf(F, clamp01(num(p.nivel0, 50) / 100));
    /** @type {bigint | null} */
    let lastT = null;
    // Entradas vigentes desde el último update (las aplica la integración).
    let inp0 = { pump: 0, consumo: 0, valve: 0 };
    /** Caudal neto (L/s) con el volumen V y las entradas `u`. */
    const flow = (vol, u) => {
      const h = heightOf(F, vol / vmax) * H;
      const grav = u.valve * CD * aOut * Math.sqrt(2 * G * Math.max(0, h)) * 1000;
      let d = (u.pump * num(p.caudal, 40) - u.consumo) / 60 - grav;
      if ((vol >= vmax && d > 0) || (vol <= 0 && d < 0)) d = 0;
      return d;
    };
    const clampV = (v) => Math.max(0, Math.min(vmax, v));
    /** Avanza el volumen `sec` segundos (RK4 a paso fijo; exacto si es lineal). */
    const advance = (sec) => {
      if (sec <= 0) return;
      if (linear) {
        V = clampV(V + flow(V, inp0) * sec);
        return;
      }
      const n = Math.max(1, Math.ceil(sec / stepS - 1e-9));
      const h = sec / n;
      for (let i = 0; i < n; i++) {
        const k1 = flow(V, inp0);
        const k2 = flow(clampV(V + (k1 * h) / 2), inp0);
        const k3 = flow(clampV(V + (k2 * h) / 2), inp0);
        const k4 = flow(clampV(V + k3 * h), inp0);
        V = clampV(V + ((k1 + 2 * k2 + 2 * k3 + k4) * h) / 6);
      }
    };
    return {
      update(t, inp) {
        if (lastT !== null && t > lastT) advance(Number(t - lastT) / 1e9);
        lastT = t;
        const valveSrc = p.valvula ? Math.max(0, Math.min(1, Math.abs(num(inp.values.valvula, 0)))) : 1;
        inp0 = {
          // Succionando de otro tanque vacío, la bomba no da caudal.
          pump: p.desde && isOn(inp.values.fuenteVacia) ? 0 : Math.max(0, Math.min(1, Math.abs(num(inp.values.bomba, 0)))),
          consumo: Math.max(0, num(inp.actions.consumo ?? p.consumo, 15)) + (p.extraccion ? Math.max(0, num(inp.values.extraccion, 0)) : 0),
          valve: aOut > 0 ? valveSrc : 0,
        };
        const x = heightOf(F, V / vmax);
        const dV = flow(V, inp0);
        // Tramo del nivel: la pendiente de un paso (o la exacta si es lineal).
        let rate = 0;
        /** @type {number | undefined} */
        let next;
        if (dV !== 0) {
          const toEdge = dV > 0 ? (vmax - V) / dV : -V / dV;
          if (linear) {
            rate = dV / vmax;
            next = toEdge;
          } else {
            const dt = Math.min(stepS, toEdge);
            rate = dt > 0 ? (heightOf(F, clampV(V + dV * dt) / vmax) - x) / dt : 0;
            next = Math.max(dt, 1e-6);
          }
        }
        const h = x * H;
        const grav = inp0.valve * CD * aOut * Math.sqrt(2 * G * h) * 60000;
        return {
          outputs: {
            nivel: { value: x, rate },
            nivelPct: { value: x * 100, rate: rate * 100 },
            alturaM: { value: h, rate: rate * H },
            volumenL: Math.round(V * 10) / 10,
            caudalEntrada: Math.round(inp0.pump * num(p.caudal, 40) * 10) / 10,
            caudalSalida: Math.round((inp0.consumo + (V > 0 ? grav : 0)) * 10) / 10,
            rebalse: V >= vmax && inp0.pump * num(p.caudal, 40) / 60 - inp0.consumo / 60 - grav / 60000 > 0,
            vacio: V <= 0,
            bombeando: inp0.pump > 0,
            descargando: inp0.valve > 0 && V > 0,
          },
          nextEventNs: after(t, next),
        };
      },
    };
  },
};

/** @type {import("../../sdk/jwsim-device.js").DeviceDefinition} */
export const door = {
  type: "jwsim/door",
  version: "1.0.0",
  name: "Puerta corrediza",
  category: "Planta",
  description:
    "Puerta corrediza movida por un motor de la escena (parámetro Motor, p. ej. M1.speed: positivo abre, negativo cierra). La posición (P1.posicion, 0 = cerrada, 1 = abierta) acciona los finales de carrera (cerrada: Desde 0 Hasta 0,01; abierta: Desde 0,99 Hasta 1). «Persona en la puerta» acciona la fotocelda (source P1.persona). Si el motor empuja contra un tope, avisa.",
  parameters: [
    { id: "motor", label: "Motor", type: "string", default: "", hint: "dispositivo.salida de -1 a 1, p. ej. M1.speed" },
    { id: "recorrido", label: "Tiempo de recorrido", type: "number", default: 6, unit: "s" },
    { id: "ancho", label: "Ancho", type: "number", default: 3, unit: "m" },
    { id: "posicion0", label: "Posición inicial", type: "number", default: 0, unit: "%" },
  ],
  terminals: [],
  actions: [{ id: "persona", label: "Persona en la puerta", kind: "toggle" }],
  reads: (p) => (p.motor ? [{ id: "motor", source: String(p.motor) }] : []),
  create(ctx) {
    const p = ctx.params;
    const T = Math.max(0.5, num(p.recorrido, 6));
    let pos = clamp01(num(p.posicion0, 0) / 100);
    /** @type {bigint | null} */
    let lastT = null;
    let lastS = 0;
    return {
      update(t, inp) {
        const s = Math.max(-1, Math.min(1, num(inp.values.motor, 0)));
        if (lastT !== null && t > lastT) pos = clamp01(pos + ((lastS + s) / 2 / T) * (Number(t - lastT) / 1e9));
        lastT = t;
        lastS = s;
        const blocked = (pos >= 1 && s > 0) || (pos <= 0 && s < 0);
        const rate = blocked ? 0 : s / T;
        const toEdge = rate > 0 ? (1 - pos) / rate : rate < 0 ? -pos / rate : undefined;
        return {
          outputs: {
            posicion: { value: pos, rate },
            posicionPct: { value: pos * 100, rate: rate * 100 },
            abierta: pos >= 0.99,
            cerrada: pos <= 0.01,
            forzando: blocked,
            persona: !!inp.actions.persona,
          },
          nextEventNs: earliest(after(t, toEdge), s !== 0 && Math.abs(s) < 1 ? after(t, RAMP_STEP_S) : undefined),
        };
      },
    };
  },
};
