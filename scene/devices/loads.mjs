// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// @ts-check
// Cargas: lámpara piloto, zumbador, relé, contactor, electroválvula con
// cilindro y motor. Bornes según IEC 61810/60947-4-1 (A1-A2 bobina, 1-2/3-4/
// 5-6 polos principales, 13-14 NA y 21-22 NC auxiliares).

import { Delay, Ramp, earliest, ms } from "../device-kit.mjs";
import { MIN_BAR, NOMINAL_BAR } from "./pneumatics.mjs";

// 24/110 VAC: bobinas de mando desde un transformador (lavandería, secadora).
const RATINGS = ["24VDC", "24VAC", "110VAC", "230VAC"];

/** Aire del cilindro (parámetro «air»): unidad de mantenimiento o compresor. */
const AIR_PARAM = { id: "air", label: "Aire (FR o compresor)", type: "string", default: "", hint: "p. ej. FR1; vacío = aire ideal a 6 bar" };
const airReads = (p) => (p.air ? [{ id: "air", source: `${String(p.air)}.pressure` }] : []);

/**
 * Mueve el vástago hacia goal (0/1) según la presión: sin aire indicado, a la
 * velocidad nominal; con aire, la velocidad sigue a la presión y debajo de
 * MIN_BAR se queda quieto. Devuelve las salidas extra (vacías sin aire, para
 * no cambiar las trazas de las escenas sin neumática).
 * @param {Ramp} pos @param {{ speed?: number }} st
 */
function driveCylinder(pos, st, t, goal, nominalMs, inp, hasAir) {
  if (!hasAir) {
    pos.step(t, goal, 1000 / nominalMs);
    return {};
  }
  const bar = Math.max(0, inp.values.air ?? 0);
  const speed = bar < MIN_BAR ? 0 : (1000 / nominalMs) * Math.max(0.25, Math.min(1.4, bar / NOMINAL_BAR));
  if (speed !== st.speed || speed === 0) {
    // Otra presión: sigue desde donde está con la velocidad nueva (o se detiene).
    pos.set(t, pos.at(t));
    st.speed = speed;
  }
  if (speed > 0) pos.step(t, goal, speed);
  const seg = pos.segment(t);
  return { pressure: { value: Math.round(bar * 100) / 100, rate: 0 }, moving: seg.rate !== 0 };
}

/** @type {import("../../sdk/jwsim-device.js").DeviceDefinition} */
export const lamp = {
  type: "jwsim/lamp",
  version: "1.0.0",
  name: "Lámpara piloto",
  category: "Señalización",
  description: "Piloto luminoso de 22 mm (X1-X2): metálico XB2 o monobloque AD16. Se enciende con su tensión nominal; con más tensión se quema.",
  parameters: [
    { id: "model", label: "Modelo", type: "enum", options: ["XB2", "AD16"], default: "XB2" },
    { id: "rating", label: "Tensión", type: "enum", options: RATINGS, default: "24VDC" },
    { id: "color", label: "Color", type: "enum", options: ["verde", "rojo", "amarillo", "azul", "blanco"], default: "verde" },
    { id: "label", label: "Rótulo", type: "string", default: "" },
  ],
  terminals: [{ id: "X1" }, { id: "X2" }],
  electrical: (p) => ({ loads: [{ id: "lamp", a: "X1", b: "X2", rating: String(p.rating) }] }),
  create: () => ({ update: (_t, inp) => ({ outputs: { lit: inp.loads.lamp.on } }) }),
};

/** @type {import("../../sdk/jwsim-device.js").DeviceDefinition} */
export const buzzer = {
  type: "jwsim/buzzer",
  version: "1.0.0",
  name: "Zumbador",
  category: "Señalización",
  description: "Zumbador de 22 mm: 24 VDC polarizado (+/-) o 230 VAC (AD22, sin polaridad; + = fase, - = neutro).",
  parameters: [
    { id: "rating", label: "Tensión", type: "enum", options: ["24VDC", "230VAC"], default: "24VDC" },
    { id: "toneHz", label: "Tono", type: "number", default: 2400, unit: "Hz" },
  ],
  terminals: [{ id: "+" }, { id: "-" }],
  electrical: (p) => {
    const rating = String(p.rating ?? "24VDC");
    return { loads: [{ id: "buzzer", a: "+", b: "-", rating, polar: rating.endsWith("DC") }] };
  },
  create: () => ({ update: (_t, inp) => ({ outputs: { sounding: inp.loads.buzzer.on } }) }),
};

/** @type {import("../../sdk/jwsim-device.js").DeviceDefinition} */
export const relay = {
  type: "jwsim/relay",
  version: "1.0.0",
  name: "Relé auxiliar",
  category: "Maniobra",
  description: "Relé enchufable con dos contactos conmutados (11-12-14 y 21-22-24), con tiempos de atraque y caída.",
  parameters: [
    { id: "coil", label: "Bobina", type: "enum", options: RATINGS, default: "24VDC" },
    { id: "pullInMs", label: "Atraque", type: "number", default: 8, unit: "ms" },
    { id: "dropOutMs", label: "Caída", type: "number", default: 4, unit: "ms" },
  ],
  terminals: ["A1", "A2", "11", "12", "14", "21", "22", "24"].map((id) => ({ id })),
  electrical: (p) => ({
    loads: [{ id: "coil", a: "A1", b: "A2", rating: String(p.coil), coil: true }],
    contacts: { "11-14": ["11", "14"], "11-12": ["11", "12"], "21-24": ["21", "24"], "21-22": ["21", "22"] },
  }),
  create(ctx) {
    const k = new Delay(ms(ctx.params.pullInMs), ms(ctx.params.dropOutMs));
    return {
      update(t, inp) {
        const on = k.step(t, inp.loads.coil.on);
        return {
          contacts: { "11-14": on, "11-12": !on, "21-24": on, "21-22": !on },
          outputs: { energized: inp.loads.coil.on, closed: on },
          nextEventNs: earliest(k.next),
        };
      },
    };
  },
};

/**
 * Relé auxiliar de cuatro contactos conmutados (base de 14 pines, el de los
 * bancos didácticos): 11-12-14, 21-22-24, 31-32-34 y 41-42-44.
 * @type {import("../../sdk/jwsim-device.js").DeviceDefinition}
 */
export const relay4 = {
  type: "jwsim/relay-4",
  version: "1.0.0",
  name: "Relé auxiliar 4 contactos",
  category: "Maniobra",
  description: "Relé enchufable con cuatro contactos conmutados (11-12-14, 21-22-24, 31-32-34 y 41-42-44), con tiempos de atraque y caída.",
  parameters: relay.parameters,
  terminals: ["A1", "A2", ...[1, 2, 3, 4].flatMap((k) => [`${k}1`, `${k}2`, `${k}4`])].map((id) => ({ id })),
  electrical: (p) => ({
    loads: [{ id: "coil", a: "A1", b: "A2", rating: String(p.coil), coil: true }],
    contacts: Object.fromEntries([1, 2, 3, 4].flatMap((k) => [[`${k}1-${k}4`, [`${k}1`, `${k}4`]], [`${k}1-${k}2`, [`${k}1`, `${k}2`]]])),
  }),
  create(ctx) {
    const k = new Delay(ms(ctx.params.pullInMs), ms(ctx.params.dropOutMs));
    return {
      update(t, inp) {
        const on = k.step(t, inp.loads.coil.on);
        return {
          contacts: Object.fromEntries([1, 2, 3, 4].flatMap((n) => [[`${n}1-${n}4`, on], [`${n}1-${n}2`, !on]])),
          outputs: { energized: inp.loads.coil.on, closed: on },
          nextEventNs: earliest(k.next),
        };
      },
    };
  },
};

/** @type {import("../../sdk/jwsim-device.js").DeviceDefinition} */
export const contactor = {
  type: "jwsim/contactor",
  version: "1.0.0",
  name: "Contactor",
  category: "Maniobra",
  description: "Contactor de 3 polos (1-2, 3-4, 5-6) con un contacto auxiliar incorporado: 13-14 NA (aux 10) o 21-22 NC (aux 01).",
  parameters: [
    { id: "coil", label: "Bobina", type: "enum", options: RATINGS, default: "24VDC" },
    { id: "aux", label: "Auxiliar", type: "enum", options: ["10", "01"], default: "10" },
    { id: "pullInMs", label: "Atraque", type: "number", default: 20, unit: "ms" },
    { id: "dropOutMs", label: "Caída", type: "number", default: 10, unit: "ms" },
  ],
  terminals: ["A1", "A2", "1", "2", "3", "4", "5", "6", "13", "14", "21", "22"].map((id) => ({ id })),
  // Empujador de prueba del frente: cierra los contactos a mano mientras se aprieta (sin bobina).
  actions: [{ id: "push", label: "Empujador manual", kind: "momentary", mando: false }],
  electrical: (p) => ({
    loads: [{ id: "coil", a: "A1", b: "A2", rating: String(p.coil), coil: true }],
    contacts: { "1-2": ["1", "2"], "3-4": ["3", "4"], "5-6": ["5", "6"], ...(p.aux === "01" ? { "21-22": ["21", "22"] } : { "13-14": ["13", "14"] }) },
  }),
  create(ctx) {
    const k = new Delay(ms(ctx.params.pullInMs), ms(ctx.params.dropOutMs));
    const nc = ctx.params.aux === "01";
    return {
      update(t, inp) {
        const manual = !!inp.actions?.push;
        const on = k.step(t, inp.loads.coil.on) || manual;
        return {
          contacts: { "1-2": on, "3-4": on, "5-6": on, ...(nc ? { "21-22": !on } : { "13-14": on }) },
          outputs: { energized: inp.loads.coil.on, closed: on, manual },
          nextEventNs: earliest(k.next),
        };
      },
    };
  },
};

/** @type {import("../../sdk/jwsim-device.js").DeviceDefinition} */
export const solenoidValve = {
  type: "jwsim/solenoid-valve",
  version: "1.0.0",
  name: "Electroválvula 5/2 con cilindro",
  category: "Actuadores",
  description:
    "Electroválvula 5/2 monoestable (retorno por resorte) con cilindro de doble efecto. position va de 0 (adentro) a 1 (afuera) en el tiempo de carrera.",
  parameters: [
    { id: "coil", label: "Bobina", type: "enum", options: RATINGS, default: "24VDC" },
    { id: "strokeMs", label: "Carrera de salida", type: "number", default: 500, unit: "ms" },
    { id: "returnMs", label: "Carrera de retorno", type: "number", default: 400, unit: "ms" },
    AIR_PARAM,
  ],
  terminals: [{ id: "A1" }, { id: "A2" }],
  electrical: (p) => ({ loads: [{ id: "coil", a: "A1", b: "A2", rating: String(p.coil), coil: true }] }),
  reads: airReads,
  create(ctx) {
    const pos = new Ramp(0);
    const st = {};
    return {
      update(t, inp) {
        const on = inp.loads.coil.on;
        const air = driveCylinder(pos, st, t, on ? 1 : 0, Number(on ? ctx.params.strokeMs : ctx.params.returnMs), inp, !!ctx.params.air);
        const seg = pos.segment(t);
        return {
          outputs: { energized: on, position: seg, extended: seg.value >= 1 && seg.rate === 0, retracted: seg.value <= 0 && seg.rate === 0, ...air },
          nextEventNs: earliest(pos.next),
        };
      },
    };
  },
};

/** @type {import("../../sdk/jwsim-device.js").DeviceDefinition} */
export const solenoidValve2 = {
  type: "jwsim/solenoid-valve-2",
  version: "1.0.0",
  name: "Electroválvula 5/2 biestable con cilindro",
  category: "Actuadores",
  description:
    "Electroválvula 5/2 de doble solenoide (con memoria) y cilindro de doble efecto. Un pulso en A+ (A+1/A+2) pasa la corredera a P→A y el cilindro sale; un pulso en A- (A-1/A-2) la pasa a P→B y entra. Sin bobinas, o con las dos a la vez, la corredera queda donde estaba. position va de 0 (adentro) a 1 (afuera) en el tiempo de carrera.",
  parameters: [
    { id: "coil", label: "Bobinas", type: "enum", options: RATINGS, default: "24VDC" },
    { id: "strokeMs", label: "Carrera de salida", type: "number", default: 500, unit: "ms" },
    { id: "returnMs", label: "Carrera de retorno", type: "number", default: 400, unit: "ms" },
    { id: "start", label: "Corredera al arrancar", type: "enum", options: ["adentro", "afuera"], default: "adentro" },
    AIR_PARAM,
  ],
  terminals: [{ id: "A+1" }, { id: "A+2" }, { id: "A-1" }, { id: "A-2" }],
  electrical: (p) => ({
    loads: [
      { id: "coilPlus", a: "A+1", b: "A+2", rating: String(p.coil), coil: true },
      { id: "coilMinus", a: "A-1", b: "A-2", rating: String(p.coil), coil: true },
    ],
  }),
  reads: airReads,
  create(ctx) {
    const out = ctx.params.start === "afuera";
    let spoolA = out;
    const pos = new Ramp(out ? 1 : 0);
    const st = {};
    return {
      update(t, inp) {
        const plus = inp.loads.coilPlus.on;
        const minus = inp.loads.coilMinus.on;
        // Memoria: solo una bobina sola mueve la corredera.
        if (plus && !minus) spoolA = true;
        else if (minus && !plus) spoolA = false;
        const air = driveCylinder(pos, st, t, spoolA ? 1 : 0, Number(spoolA ? ctx.params.strokeMs : ctx.params.returnMs), inp, !!ctx.params.air);
        const seg = pos.segment(t);
        return {
          outputs: {
            coilPlus: plus,
            coilMinus: minus,
            spoolA,
            position: seg,
            extended: seg.value >= 1 && seg.rate === 0,
            retracted: seg.value <= 0 && seg.rate === 0,
            ...air,
          },
          nextEventNs: earliest(pos.next),
        };
      },
    };
  },
};

const WINDINGS = [["U1", "U2"], ["V1", "V2"], ["W1", "W2"]];
const PHASE_INDEX = { L1: 0, L2: 1, L3: 2 };
/** Chapas de la bornera de un motor trifásico según la conexión (bornes de 6 en 2 filas: U1 V1 W1 / W2 U2 V2). */
export const MOTOR_BRIDGES = {
  triangulo: { "U1-W2": ["U1", "W2"], "V1-U2": ["V1", "U2"], "W1-V2": ["W1", "V2"] },
  estrella: { "W2-U2": ["W2", "U2"], "U2-V2": ["U2", "V2"] },
  "6 cables": {},
};

/**
 * Conexión de un motor trifásico según la fase y el nodo de cada borne:
 * triángulo (cada bobinado entre dos fases distintas), estrella (U2, V2 y W2
 * puenteados y sin fase, con una fase distinta en U1, V1 y W1) o nada.
 * faltaFase: algún bobinado con tensión pero faltan fases para girar.
 */
export function motorConnection(terms) {
  const ph = (t) => terms[t]?.phase ?? null;
  const starts = WINDINGS.map(([a]) => ph(a));
  const three = new Set(starts.filter(Boolean)).size === 3;
  const delta = WINDINGS.every(([a, b]) => ph(a) && ph(b) && ph(a) !== ph(b));
  const starNet = terms.U2?.net;
  const star = !delta && WINDINGS.every(([, b]) => !ph(b) && terms[b]?.net === starNet);
  const powered = WINDINGS.some(([a, b]) => (ph(a) && ph(b) && ph(a) !== ph(b)) || (star && ph(a)));
  let connection = "";
  if (three && delta) connection = "triangulo";
  else if (three && star) connection = "estrella";
  // Secuencia en U1, V1, W1: L1-L2-L3 (o rotada) gira a derechas.
  const direction = connection ? ((PHASE_INDEX[starts[1]] - PHASE_INDEX[starts[0]] + 3) % 3 === 1 ? 1 : -1) : 0;
  return { connection, direction, faltaFase: powered && !connection };
}

/**
 * Corriente de línea de un motor (A eficaces): en régimen, la de vacío (40 %)
 * más la proporcional a la carga; arrancando, la de rotor bloqueado.
 */
export function motorCurrent(In, carga, { starting = false, locked = false, factor = 1 } = {}) {
  const load = Math.min(1.5, Math.max(0, Number(carga) / 100));
  if (locked || starting) return 6 * In * factor;
  return In * (0.4 + 0.6 * load) * factor;
}
/** @returns {import("../../sdk/jwsim-device.js").ParameterSpec[]} */
const CURRENT_PARAMS = (In) => [
  { id: "In", label: "Corriente nominal", type: "number", default: In, unit: "A" },
  { id: "carga", label: "Carga", type: "number", default: 75, unit: "%", hint: "0 a 150; sobre 100 se sobrecarga" },
];
const accelerating = (seg, goal) => goal !== 0 && seg.rate !== 0 && Math.sign(seg.rate) === Math.sign(goal) && Math.abs(seg.value) < Math.abs(goal);

/** @type {import("../../sdk/jwsim-device.js").DeviceDefinition} */
export const motor3ph = {
  type: "jwsim/motor-3ph",
  version: "1.1.0",
  name: "Motor trifásico",
  category: "Actuadores",
  description:
    "Motor de inducción trifásico 220Δ/380Y. La bornera (U1 V1 W1 / W2 U2 V2) se arma con chapas en triángulo (la conexión de la red de 220 V) o en estrella, y entonces solo se cablean U1, V1, W1 y PE; con «6 cables» salen los seis bornes para un arranque estrella-triángulo con contactores. En estrella arranca con un tercio del par. La secuencia de fases fija el sentido (cruzar dos fases lo invierte). Con una fase cortada no arranca (falta de fase).",
  parameters: [
    { id: "bornera", label: "Bornera", type: "enum", options: ["triangulo", "estrella", "6 cables"], default: "triangulo" },
    { id: "accelMs", label: "Arranque en triángulo", type: "number", default: 500, unit: "ms" },
    { id: "stopMs", label: "Parada (inercia)", type: "number", default: 1500, unit: "ms" },
    ...CURRENT_PARAMS(3.2),
  ],
  terminals: [{ id: "U1" }, { id: "V1" }, { id: "W1" }, { id: "W2" }, { id: "U2" }, { id: "V2" }, { id: "PE", label: "PE (tierra)" }],
  electrical: (p) => ({
    phaseLoads: [{ id: "motor", terminals: ["U1", "V1", "W1", "W2", "U2", "V2"] }],
    // Chapas de la bornera: contactos siempre cerrados.
    contacts: MOTOR_BRIDGES[String(p.bornera)] ?? {},
  }),
  create(ctx) {
    const speed = new Ramp(0);
    const bridges = Object.fromEntries(Object.keys(MOTOR_BRIDGES[String(ctx.params.bornera)] ?? {}).map((k) => [k, true]));
    return {
      update(t, inp) {
        const st = inp.phases?.motor;
        const c = st && !st.damaged ? motorConnection(st.terms) : { connection: "", direction: 0, faltaFase: false };
        const goal = c.direction;
        let seg;
        if (st?.controlled && st.hz && c.connection) {
          // Alimentado por un variador: la velocidad sigue a la frecuencia
          // (60 Hz = nominal), con la rampa del variador.
          const k = c.direction / 60;
          speed.set(t, st.hz.value * k);
          seg = { value: st.hz.value * k, rate: st.hz.rate * k };
        } else {
          const cur = speed.at(t);
          const accel = Math.abs(goal) > Math.abs(cur) && Math.sign(goal) !== -Math.sign(cur);
          // En estrella cada bobinado recibe 220/√3 V: un tercio del par, arranque tres veces más lento.
          const accelMs = Number(ctx.params.accelMs) * (c.connection === "estrella" ? 3 : 1);
          speed.step(t, goal, 1000 / (accel ? accelMs : Number(ctx.params.stopMs)));
          seg = speed.segment(t);
        }
        // Corriente de línea: arranque directo 6 × In (en estrella, un tercio),
        // con variador sin pico; con una fase menos, √3 más girando o la de
        // rotor bloqueado si está parado.
        const In = Number(ctx.params.In);
        const star = c.connection === "estrella";
        let line = 0;
        if (c.connection && st?.controlled) line = seg.value === 0 && seg.rate === 0 ? 0 : motorCurrent(In, ctx.params.carga) * (accelerating(seg, goal) ? 1.2 : 1);
        else if (c.connection) line = motorCurrent(In, ctx.params.carga, { starting: accelerating(seg, goal), factor: star ? 1 / 3 : 1 });
        else if (c.faltaFase) line = Math.abs(seg.value) > 0.1 ? motorCurrent(In, ctx.params.carga) * Math.sqrt(3) : 0.87 * motorCurrent(In, 0, { locked: true });
        // Con «6 cables» en triángulo, cada borne lleva la corriente de su bobinado (línea / √3).
        const perTerm = ctx.params.bornera === "6 cables" && c.connection === "triangulo" ? line / Math.sqrt(3) : line;
        /** @type {Record<string, number>} */
        const currents = {};
        // Con chapas, la corriente de línea entra solo por U1 V1 W1 (W2 U2 V2 están en el mismo nodo).
        const fed = ctx.params.bornera === "6 cables" ? ["U1", "V1", "W1", "W2", "U2", "V2"] : ["U1", "V1", "W1"];
        if (line) for (const k of fed) if (st?.terms?.[k]?.phase) currents[k] = Math.round(perTerm * 100) / 100;
        return {
          contacts: bridges,
          currents,
          outputs: {
            energized: !!c.connection || c.faltaFase,
            connection: c.connection,
            faltaFase: c.faltaFase,
            speed: seg,
            running: seg.value !== 0 || seg.rate !== 0,
            direction: goal,
            corriente: Math.round(line * 100) / 100,
          },
          nextEventNs: earliest(speed.next),
        };
      },
    };
  },
};

/** Puentes de fábrica del motor monofásico con «2 cables»: el auxiliar en paralelo con el principal (adelante). */
export const MOTOR_1PH_BRIDGES = { "2 cables": { "U1-Z1": ["U1", "Z1"], "U2-Z2": ["U2", "Z2"] }, "4 cables": {} };

/** @type {import("../../sdk/jwsim-device.js").DeviceDefinition} */
export const motor1ph = {
  type: "jwsim/motor-1ph",
  version: "1.1.0",
  name: "Motor monofásico",
  category: "Actuadores",
  description:
    "Motor monofásico de 220 V con capacitor de arranque (1 HP, 1720 rpm): bobinado principal U1-U2 y auxiliar Z1-Z2 con el capacitor. El auxiliar solo actúa al arrancar (el interruptor centrífugo lo saca sobre el 75 % de la velocidad): sin él el motor zumba y no arranca. El sentido lo da la polaridad del auxiliar respecto del principal; invertir Z1-Z2 con el motor a velocidad no lo invierte (hay que dejarlo parar). Bornera: «2 cables» trae el auxiliar puenteado de fábrica (U1, U2 y PE); «4 cables» saca Z1 y Z2 para invertir el giro desde el tablero.",
  parameters: [
    { id: "bornera", label: "Bornera", type: "enum", options: ["2 cables", "4 cables"], default: "2 cables" },
    { id: "rpm", label: "Velocidad nominal", type: "number", default: 1720, unit: "rpm" },
    { id: "accelMs", label: "Arranque", type: "number", default: 500, unit: "ms" },
    { id: "stopMs", label: "Parada (inercia)", type: "number", default: 2500, unit: "ms" },
    ...CURRENT_PARAMS(5.6),
  ],
  terminals: [{ id: "U1" }, { id: "U2" }, { id: "Z1" }, { id: "Z2" }, { id: "PE", label: "PE (tierra)" }],
  electrical: (p) => ({
    loads: [
      { id: "main", a: "U1", b: "U2", rating: "230VAC" },
      { id: "aux", a: "Z1", b: "Z2", rating: "230VAC" },
    ],
    contacts: MOTOR_1PH_BRIDGES[String(p.bornera)] ?? {},
  }),
  create(ctx) {
    const p = ctx.params;
    const speed = new Ramp(0);
    const bridges = Object.fromEntries(Object.keys(MOTOR_1PH_BRIDGES[String(p.bornera)] ?? {}).map((k) => [k, true]));
    let dir = 0;   // sentido fijado al arrancar
    return {
      update(t, inp) {
        const m = inp.loads.main;
        const a = inp.loads.aux;
        const cur = speed.at(t);
        // Interruptor centrífugo cerrado bajo el 75 %: el auxiliar decide el sentido.
        if (m.on && a.on && Math.abs(cur) < 0.75) dir = m.polarity * a.polarity;
        if (!m.on && cur === 0) dir = 0;
        const hum = m.on && dir === 0;   // solo el principal, detenido: zumba sin arrancar
        const goal = m.on ? dir : 0;
        // Acelera (o frena a contramarcha) con el par del motor; sin tensión, por inercia.
        const driven = goal !== 0 && (Math.abs(goal) > Math.abs(cur) || Math.sign(goal) !== Math.sign(cur));
        speed.step(t, goal, 1000 / Number(driven ? p.accelMs : p.stopMs));
        const seg = speed.segment(t);
        // Principal: 6 × In arrancando o zumbando (rotor bloqueado); el
        // auxiliar suma 2 × In mientras actúa (bajo el 75 %).
        const In = Number(p.In);
        const main = !m.on ? 0 : hum ? motorCurrent(In, 0, { locked: true }) : motorCurrent(In, p.carga, { starting: accelerating(seg, goal) });
        const aux = m.on && a.on && Math.abs(seg.value) < 0.75 ? 2 * In : 0;
        const r = (v) => Math.round(v * 100) / 100;
        return {
          contacts: bridges,
          currents: { ...(main ? { U1: r(main), U2: r(main) } : {}), ...(aux ? { Z1: r(aux), Z2: r(aux) } : {}) },
          outputs: {
            energized: m.on,
            bloqueado: hum,
            corriente: r(main + aux),
            speed: seg,
            running: seg.value !== 0 || seg.rate !== 0,
            direction: goal,
            rpm: Math.round(Math.abs(seg.value) * Number(p.rpm)),
          },
          nextEventNs: earliest(speed.next),
        };
      },
    };
  },
};

/** @type {import("../../sdk/jwsim-device.js").DeviceDefinition} */
export const motor = {
  type: "jwsim/motor",
  version: "1.0.0",
  name: "Motor genérico (230 VAC / 24 VDC)",
  category: "Actuadores",
  description:
    "Motor monofásico de 230 VAC o de 24 VDC (U1-U2) con borne de tierra PE en la carcasa. speed va de -1 a 1 con rampa de arranque y de parada; en CC el sentido sigue a la polaridad.",
  parameters: [
    { id: "rating", label: "Alimentación", type: "enum", options: ["230VAC", "24VDC"], default: "230VAC" },
    { id: "accelMs", label: "Arranque", type: "number", default: 300, unit: "ms" },
    { id: "stopMs", label: "Parada (inercia)", type: "number", default: 600, unit: "ms" },
  ],
  terminals: [{ id: "U1" }, { id: "U2" }, { id: "PE", label: "PE (tierra)" }],
  electrical: (p) => ({ loads: [{ id: "winding", a: "U1", b: "U2", rating: String(p.rating) }] }),
  create(ctx) {
    const speed = new Ramp(0);
    return {
      update(t, inp) {
        const w = inp.loads.winding;
        const goal = w.on ? (w.kind === "DC" ? w.polarity : 1) : 0;
        const cur = speed.at(t);
        // Acelera con la rampa de arranque; frena (o invierte hacia 0) con la de parada.
        const accel = Math.abs(goal) > Math.abs(cur) && Math.sign(goal) !== -Math.sign(cur);
        speed.step(t, goal, 1000 / Number(accel ? ctx.params.accelMs : ctx.params.stopMs));
        const seg = speed.segment(t);
        // direction: sentido pedido por la alimentación (1, -1 en CC invertida, 0 sin tensión).
        return { outputs: { energized: w.on, speed: seg, running: seg.value !== 0 || seg.rate !== 0, direction: goal }, nextEventNs: earliest(speed.next) };
      },
    };
  },
};
