// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// @ts-check
// Fuentes de alimentación: 24 VDC (+V/−V) y 230 VAC (L/N). Si la netlist
// detecta un cortocircuito o un cruce, la protección dispara y la fuente
// queda sin tensión hasta que se rearme desde la escena.

// Modelos de riel DIN de Mean Well (símbolos en assets/devices/power-24vdc__<modelo>.svg).
// Todos dan 24 VDC por +V1/+V2 y −V1/−V2 (puenteados por dentro). Con la
// entrada L/N cableada, la fuente da 24 V solo si recibe 230 VAC (la escena la
// apaga sin entrada: acInput); sin cablearla sigue siendo ideal, como en los
// proyectos anteriores.
// La MDR trae además el relé DC OK (DCOK1-DCOK2), cerrado con la salida en servicio.
const MODELS_24 = ["MDR-60", "MDR-20", "HDR-60", "NDR-120"];

/** @type {import("../../sdk/jwsim-device.js").DeviceDefinition} */
export const power24 = {
  type: "jwsim/power-24vdc",
  version: "2.1.0",
  name: "Fuente 24 VDC",
  category: "Alimentación",
  description:
    "Fuente de riel DIN de 24 VDC (modelos MDR-60, MDR-20 de 1 A y 22,5 mm, HDR-60 o NDR-120) con protección contra cortocircuito (dispara y se rearma desde la escena). Entrada L/N de 230 VAC: con ella cableada, sin tensión en la entrada no hay 24 V (sin cablearla, la fuente es ideal). Salida +V/−V con dos bornes cada una; la MDR tiene relé DC OK.",
  parameters: [{ id: "model", label: "Modelo", type: "enum", options: MODELS_24, default: "MDR-60" }],
  terminals: [
    { id: "+V1", label: "+V (+24 V)" },
    { id: "+V2", label: "+V (+24 V)" },
    { id: "-V1", label: "−V (0 V)" },
    { id: "-V2", label: "−V (0 V)" },
    { id: "L", label: "L (entrada AC)" },
    { id: "N", label: "N (entrada AC)" },
    { id: "PE", label: "PE (tierra)" },
    { id: "DCOK1", label: "DC OK (relé)" },
    { id: "DCOK2", label: "DC OK (relé)" },
  ],
  acInput: "in",
  electrical: (p) => ({
    sources: [{ id: "", pos: "+V1", neg: "-V1", kind: "DC", volts: 24 }],
    loads: [{ id: "in", a: "L", b: "N", rating: "230VAC" }],
    contacts: { "+V": ["+V1", "+V2"], "-V": ["-V1", "-V2"], ...(p.model === "MDR-60" ? { DCOK: ["DCOK1", "DCOK2"] } : {}) },
  }),
  create: (ctx) => ({
    update: (_t, inp) => ({
      contacts: { "+V": true, "-V": true, ...(ctx.params.model === "MDR-60" ? { DCOK: !inp.tripped } : {}) },
      outputs: { on: !inp.tripped },
    }),
  }),
};

/** @type {import("../../sdk/jwsim-device.js").DeviceDefinition} */
export const power230 = {
  type: "jwsim/power-230vac",
  version: "1.0.0",
  name: "Red 230 VAC",
  category: "Alimentación",
  description: "Alimentación monofásica de 230 VAC (fase L y neutro N) con interruptor automático.",
  parameters: [],
  terminals: [
    { id: "L", label: "L (fase)" },
    { id: "N", label: "N (neutro)" },
  ],
  // Su interruptor automático se acciona con clic (palanca I/O): bajarlo
  // corta la red; si dispara por cortocircuito, la palanca cae y se rearma subiéndola.
  actions: [{ id: "lever", label: "Palanca I/O", kind: "toggle" }],
  mainSwitch: true,
  electrical: () => ({ sources: [{ id: "", pos: "L", neg: "N", kind: "AC", volts: 230 }] }),
  create: () => ({ update: (_t, inp) => ({ outputs: { on: !inp.tripped } }) }),
};

/** @type {import("../../sdk/jwsim-device.js").DeviceDefinition} */
export const power3ph = {
  type: "jwsim/power-3ph",
  version: "1.0.0",
  name: "Red trifásica 220 VAC",
  category: "Alimentación",
  description:
    "Red trifásica de 220 V entre fases, 60 Hz (L1, L2, L3), con interruptor automático tripolar. Dos fases unidas son un cortocircuito y la protección dispara. Entre dos fases alimenta cargas de 230 VAC (bobinas, pilotos).",
  parameters: [],
  terminals: [
    { id: "L1", label: "L1 (fase R)" },
    { id: "L2", label: "L2 (fase S)" },
    { id: "L3", label: "L3 (fase T)" },
  ],
  actions: [{ id: "lever", label: "Palanca I/O", kind: "toggle" }],
  mainSwitch: true,
  electrical: () => ({ sources: [{ id: "", kind: "AC3", volts: 220, phases: { L1: "L1", L2: "L2", L3: "L3" } }] }),
  create: () => ({ update: (_t, inp) => ({ outputs: { on: !inp.tripped } }) }),
};

// ------------------------------------------------------------------ transformador
// Transformador de mando monofásico (tablero de lavandería, secadora,
// quemadores): primario H1-H2 de 220 VAC y secundario X1-X2 aislado de 24 o
// 110 VAC. El secundario es una fuente propia de la netlist: solo da tensión
// con el primario energizado (acInput estricto: sin cablear el primario
// tampoco hay salida) y, si se cortocircuita, su protección dispara y se
// rearma desde la escena. Como está aislado, unir X1 o X2 a la red no es un
// cruce de fuentes que el transformador permita: la netlist lo marca.
const TRAFO_SEC = ["24VAC", "110VAC"];

/** @type {import("../../sdk/jwsim-device.js").DeviceDefinition} */
export const transformer = {
  type: "jwsim/transformer",
  version: "1.0.0",
  name: "Transformador de mando",
  category: "Alimentación",
  description:
    "Transformador monofásico de mando: primario H1-H2 de 220 VAC (entre L y N, o entre dos fases de la red trifásica) y secundario X1-X2 aislado de 24 VAC o 110 VAC (parámetro Secundario). Sin tensión en el primario no hay salida. Un cortocircuito en el secundario dispara su protección (se rearma desde la escena). La carcasa lleva borne PE: únala a la barra de tierra. Con 110 VAC alimente bobinas, chisperos y válvulas de 110 VAC; con 24 VAC, los de 24 VAC (una carga de 24 V en 110 V se quema).",
  parameters: [
    { id: "secondary", label: "Secundario", type: "enum", options: TRAFO_SEC, default: "24VAC" },
    { id: "va", label: "Potencia", type: "enum", options: ["50", "100", "250", "500"], default: "100", unit: "VA" },
  ],
  terminals: [
    { id: "H1", label: "H1 (primario 220 VAC)" },
    { id: "H2", label: "H2 (primario 220 VAC)" },
    { id: "X1", label: "X1 (secundario)" },
    { id: "X2", label: "X2 (secundario, común)" },
    { id: "PE", label: "PE (tierra)" },
  ],
  acInput: "pri",
  acInputRequired: true,
  electrical: (p) => ({
    sources: [{ id: "", pos: "X1", neg: "X2", kind: "AC", volts: p.secondary === "110VAC" ? 110 : 24 }],
    loads: [{ id: "pri", a: "H1", b: "H2", rating: "220VAC" }],
  }),
  // Corriente del secundario (cargas aguas abajo de X1): se refleja en el
  // primario con la relación de tensiones, más la de vacío.
  currentSensors: () => [{ id: "sec", terminals: ["X1"] }],
  create: (ctx) => {
    const sec = ctx.params.secondary === "110VAC" ? 110 : 24;
    const va = Number(ctx.params.va) || 100;
    return {
      update: (_t, inp) => {
        const pri = !!inp.loads.pri?.on;
        const on = pri && !inp.tripped;
        const isec = on ? Number(inp.currents?.sec?.X1) || 0 : 0;
        const ipri = pri ? Math.round(((isec * sec) / 220 + va * 0.0002) * 1000) / 1000 : 0;
        return {
          currents: pri ? { H1: ipri, H2: ipri } : {},
          outputs: {
            on,
            primario: pri,
            // Con primario y sin salida: la protección del secundario disparó.
            tripped: pri && !!inp.tripped,
            vsec: on ? sec : 0,
            secTxt: `${sec} VAC`,
            corriente: Math.round(isec * 1000) / 1000,
            // Carga en % de la potencia nominal (más de 100 %: sobrecargado).
            carga: Math.round(((isec * sec) / va) * 100),
          },
        };
      },
    };
  },
};
