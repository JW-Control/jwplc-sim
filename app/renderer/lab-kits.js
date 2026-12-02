// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Laboratorio virtual (docs/LABORATORIO.md): catálogo de módulos didácticos
// prearmados. Cada módulo trae sus equipos (con su id), los cables de fábrica
// y cómo se ve en la Planta 3D: medidas del tablero, lugar de cada equipo y
// sus bornes banana. Un borne banana es un borne de un equipo (end =
// "SB1.13", "plc.I0_0"…): el cable banana que el alumno tiende en 3D es un
// cable más de la escena, el mismo que se ve en el esquema.
//
// Medidas en metros. Equipos del riel y bornes: desde la esquina inferior
// izquierda del tablero; mandos: su centro.
"use strict";

(() => {
  /** Fila de bornes banana: { end, label, color } desde x0 con paso fijo. */
  const row = (y, x0, items, pitch = 0.034) => items.map((it, i) => ({ ...it, x: +(x0 + i * pitch).toFixed(4), y }));
  // Par de bornes de un equipo: el nombre (dev) va una vez arriba y en cada
  // borne solo su número (short); label es el nombre completo (ayudas).
  const pair = (id, a, b, ca = "rojo", cb = "negro") => [
    { end: `${id}.${a}`, label: `${id} ${a}`, short: a, dev: id, color: ca },
    { end: `${id}.${b}`, label: `${id} ${b}`, short: b, dev: id, color: cb },
  ];
  const K8 = [0, 1, 2, 3, 4, 5, 6, 7];

  const TABLERO_MANDO = {
    kind: "tablero-mando",
    name: "Tablero de mando",
    description:
      "Tablero didáctico prearmado: PLC JWPLC Basic con su fuente de 24 VDC ya alimentados, dos marchas, dos paros, selector MAN-0-AUT, parada de emergencia y ocho pilotos (uno por salida). Entradas, salidas y mandos salen a bornes banana: se cablea con cables banana en la Planta 3D.",
    // Equipos del módulo (el PLC es el del proyecto: se reutiliza si ya hay uno).
    devices: [
      { id: "L1", type: "jwsim/power-230vac" },
      { id: "Q1", type: "jwsim/breaker", params: { poles: "2P", In: "6", curve: "C" } },
      { id: "PS1", type: "jwsim/power-24vdc", params: { model: "MDR-60" } },
      { id: "plc", type: "jwsim/jwplc-basic" },
      { id: "SB1", type: "jwsim/pushbutton-no", params: { label: "START", color: "verde" } },
      { id: "SB2", type: "jwsim/pushbutton-no", params: { label: "START", color: "verde" } },
      { id: "SB3", type: "jwsim/pushbutton-nc", params: { label: "STOP", color: "rojo" } },
      { id: "SB4", type: "jwsim/pushbutton-nc", params: { label: "STOP", color: "rojo" } },
      { id: "SA1", type: "jwsim/selector-3", params: { label: "MAN-0-AUT" } },
      { id: "ES", type: "jwsim/emergency-stop", params: { label: "Emergencia" } },
      { id: "H1", type: "jwsim/lamp", params: { color: "verde", rating: "24VDC", label: "Piloto 1" } },
      { id: "H2", type: "jwsim/lamp", params: { color: "amarillo", rating: "24VDC", label: "Piloto 2" } },
      { id: "H3", type: "jwsim/lamp", params: { color: "rojo", rating: "24VDC", label: "Piloto 3" } },
      { id: "H4", type: "jwsim/lamp", params: { color: "azul", rating: "24VDC", label: "Piloto 4" } },
      { id: "H5", type: "jwsim/lamp", params: { color: "blanco", rating: "24VDC", label: "Piloto 5" } },
      { id: "H6", type: "jwsim/lamp", params: { color: "verde", rating: "24VDC", label: "Piloto 6" } },
      { id: "H7", type: "jwsim/lamp", params: { color: "amarillo", rating: "24VDC", label: "Piloto 7" } },
      { id: "H8", type: "jwsim/lamp", params: { color: "rojo", rating: "24VDC", label: "Piloto 8" } },
    ],
    // Cables de fábrica (van por detrás del tablero).
    wiring: [
      { from: "L1.L", to: "Q1.1", color: "marrón" },
      { from: "L1.N", to: "Q1.3", color: "celeste" },
      { from: "Q1.2", to: "PS1.L", color: "marrón" },
      { from: "Q1.4", to: "PS1.N", color: "celeste" },
      { from: "PS1.+V1", to: "plc.24VDC", color: "rojo" },
      { from: "PS1.-V1", to: "plc.M0", color: "azul" },
      { from: "PS1.-V1", to: "plc.M1", color: "azul" },
    ],
    // Tablero: ancho, alto; riel (de izquierda a derecha, arriba a la izquierda).
    // Alto con lugar para la canaleta sobre el riel: los cables de los bornes
    // de arriba del PLC suben a ella y los de abajo bajan (no se cruzan).
    board: { w: 1.2, h: 1.2, color: 0xc9ced4, rail: ["L1", "Q1", "PS1", "plc"], railY: 0.7 },
    // Mandos y pilotos (centro de cada uno). Rótulo en dos líneas: «H1» y «Piloto 1».
    controls: {
      SB1: [0.86, 0.96],
      SB3: [1.06, 0.96],
      SB2: [0.86, 0.8],
      SB4: [1.06, 0.8],
      SA1: [0.86, 0.63],
      ES: [1.06, 0.63],
      H1: [0.8, 0.47],
      H2: [0.9, 0.47],
      H3: [1.0, 0.47],
      H4: [1.1, 0.47],
      H5: [0.8, 0.3],
      H6: [0.9, 0.3],
      H7: [1.0, 0.3],
      H8: [1.1, 0.3],
    },
    // Bornes banana, por grupos (el rótulo del grupo va sobre su primera fila).
    jacks: [
      {
        title: "24 VDC",
        items: row(0.56, 0.08, [
          { end: "PS1.+V1", label: "+24V", color: "rojo" },
          { end: "PS1.+V2", label: "+24V", color: "rojo" },
          { end: "PS1.-V1", label: "0V", color: "azul" },
          { end: "PS1.-V2", label: "0V", color: "azul" },
        ]),
      },
      { title: "Entradas PLC", items: row(0.56, 0.3, K8.map((k) => ({ end: `plc.I0_${k}`, label: `I0.${k}`, color: "amarillo" }))) },
      {
        title: "Salidas PLC (relé)",
        items: [
          ...row(0.44, 0.08, K8.map((k) => ({ end: `plc.Q0_${k}.1`, label: `Q0.${k}`, color: "rojo" })), 0.068),
          ...row(0.39, 0.08, K8.map((k) => ({ end: `plc.Q0_${k}.2`, label: `Q0.${k}`, color: "negro" })), 0.068),
        ],
      },
      {
        title: "Mandos",
        items: row(0.26, 0.08, [...pair("SB1", "13", "14"), ...pair("SB2", "13", "14"), ...pair("SB3", "11", "12"), ...pair("SB4", "11", "12"), ...pair("SA1", "13", "14"), ...pair("SA1", "23", "24"), ...pair("ES", "11", "12"), ...pair("ES", "23", "24")], 0.037),
      },
      // Pilotos: un par de bornes por piloto (X1 y X2 juntos, los pares separados).
      { title: "Pilotos", items: ["H1", "H2", "H3", "H4", "H5", "H6", "H7", "H8"].flatMap((id, i) => pair(id, "X1", "X2").map((it, k) => ({ ...it, x: +(0.08 + i * 0.077 + k * 0.034).toFixed(4), y: 0.12 }))) },
    ],
  };

  // ------------------------------------------------------------ banco electroneumático
  // Foto 2 del pedido: cuatro cilindros de doble efecto A-B-C-D con su 5/2
  // biestable (bobinas A+ y A-) y finales de carrera a0 (adentro) y a1
  // (afuera). Arriba la placa ranurada con los cilindros (escala 0,5), debajo
  // de cada uno sus bornes banana; abajo el PLC, sus bornes y la botonera.
  // De fábrica: el retorno de cada bobina a 0 V y el común de cada final de
  // carrera a +24 V (en el banco real, «alimentación electroválvulas» y
  // «alimentación límite de carrera»).
  const CYL = ["A", "B", "C", "D"];
  const VALVE = (i) => `Y${i + 1}`;
  const SW = (i, k) => `${CYL[i]}${k}`; // A0, A1…
  // Centro de cada cilindro en el tablero (x) y altura de sus bornes.
  const cylX = (i) => +(0.24 + i * 0.5).toFixed(4);
  const ELECTRONEUMATICO = {
    kind: "electroneumatico",
    name: "Banco electroneumático A-B-C-D",
    description:
      "Banco prearmado con cuatro cilindros de doble efecto (A, B, C, D), cada uno con su electroválvula 5/2 biestable (A+ sale, A- entra) y finales de carrera a0/a1, compresor y unidad de mantenimiento. Bobinas y finales salen a bornes banana bajo cada cilindro; con el PLC JWPLC Basic, su fuente y la botonera, se cablea con cables banana en la Planta 3D.",
    devices: [
      { id: "L1", type: "jwsim/power-230vac" },
      { id: "Q1", type: "jwsim/breaker", params: { poles: "2P", In: "6", curve: "C" } },
      { id: "PS1", type: "jwsim/power-24vdc", params: { model: "MDR-60" } },
      { id: "plc", type: "jwsim/jwplc-basic" },
      { id: "CP1", type: "jwsim/compressor", params: { consumers: "Y1, Y2, Y3, Y4" } },
      { id: "FR1", type: "jwsim/service-unit", params: { source: "CP1", setpoint: 6 } },
      ...CYL.map((c, i) => ({ id: VALVE(i), type: "jwsim/solenoid-valve-2", params: { strokeMs: 800, returnMs: 600, air: "FR1" } })),
      ...CYL.flatMap((c, i) => [0, 1].map((k) => ({ id: SW(i, k), type: "jwsim/limit-switch", params: { source: `${VALVE(i)}.position`, min: k, max: k, model: "compacto" } }))),
      { id: "ES", type: "jwsim/emergency-stop", params: { label: "Emergencia" } },
      { id: "SB1", type: "jwsim/pushbutton-no", params: { label: "START", color: "verde" } },
      { id: "SB2", type: "jwsim/pushbutton-nc", params: { label: "STOP", color: "rojo" } },
      { id: "H1", type: "jwsim/lamp", params: { color: "amarillo", rating: "24VDC", label: "Piloto" } },
    ],
    wiring: [
      { from: "L1.L", to: "Q1.1", color: "marrón" },
      { from: "L1.N", to: "Q1.3", color: "celeste" },
      { from: "Q1.2", to: "PS1.L", color: "marrón" },
      { from: "Q1.4", to: "PS1.N", color: "celeste" },
      { from: "PS1.+V1", to: "plc.24VDC", color: "rojo" },
      { from: "PS1.-V1", to: "plc.M0", color: "azul" },
      { from: "PS1.-V1", to: "plc.M1", color: "azul" },
      ...CYL.flatMap((_, i) => [
        { from: `${VALVE(i)}.A+2`, to: "PS1.-V1", color: "azul" },
        { from: `${VALVE(i)}.A-2`, to: "PS1.-V1", color: "azul" },
        { from: "PS1.+V1", to: `${SW(i, 0)}.13`, color: "rojo" },
        { from: "PS1.+V1", to: `${SW(i, 1)}.13`, color: "rojo" },
      ]),
    ],
    board: { w: 2.0, h: 1.45, color: 0xc9ced4, rail: ["L1", "Q1", "PS1", "plc"], railY: 0.26 },
    // Placa ranurada con los cilindros (sus válvulas y finales de carrera).
    pneu: {
      cylinders: CYL.map((_, i) => VALVE(i)),
      letters: CYL,
      scale: 0.5,
      x: 0,
      y: 0.86,
      size: [4.0, 1.1],
      coords: CYL.map((_, i) => [0.1 + i, 0.5]),
      valveY: 0.95,
      centers: CYL.map((_, i) => cylX(i)),
    },
    controls: {
      ES: [1.47, 0.6],
      H1: [1.72, 0.6],
      SB1: [1.47, 0.4],
      SB2: [1.72, 0.4],
    },
    jacks: [
      // Bajo cada cilindro: A+ y A- (bobinas), a0 y a1 (finales de carrera).
      ...CYL.map((c, i) => ({
        title: "",
        items: [
          { end: `${VALVE(i)}.A+1`, label: `${c}+ (bobina ${VALVE(i)})`, short: `${c}+`, dev: `Cilindro ${c}`, color: "verde" },
          { end: `${VALVE(i)}.A-1`, label: `${c}- (bobina ${VALVE(i)})`, short: `${c}-`, dev: `Cilindro ${c}`, color: "verde" },
          { end: `${SW(i, 0)}.14`, label: `${c.toLowerCase()}0 (final ${SW(i, 0)}, adentro)`, short: `${c.toLowerCase()}0`, dev: `Cilindro ${c}`, color: "negro" },
          { end: `${SW(i, 1)}.14`, label: `${c.toLowerCase()}1 (final ${SW(i, 1)}, afuera)`, short: `${c.toLowerCase()}1`, dev: `Cilindro ${c}`, color: "negro" },
        ].map((it, k) => ({ ...it, x: +(cylX(i) - 0.06 + k * 0.04).toFixed(4), y: 0.76 })),
      })),
      {
        title: "24 VDC",
        items: row(0.6, 0.72, [
          { end: "PS1.+V1", label: "+24V", color: "rojo" },
          { end: "PS1.+V2", label: "+24V", color: "rojo" },
          { end: "PS1.-V1", label: "0V", color: "azul" },
          { end: "PS1.-V2", label: "0V", color: "azul" },
        ]),
      },
      { title: "Entradas PLC", items: row(0.6, 0.92, K8.map((k) => ({ end: `plc.I0_${k}`, label: `I0.${k}`, color: "amarillo" }))) },
      {
        title: "Salidas PLC (relé)",
        items: [
          ...row(0.45, 0.72, K8.map((k) => ({ end: `plc.Q0_${k}.1`, label: `Q0.${k}`, color: "rojo" })), 0.068),
          ...row(0.4, 0.72, K8.map((k) => ({ end: `plc.Q0_${k}.2`, label: `Q0.${k}`, color: "negro" })), 0.068),
        ],
      },
      {
        title: "Mandos",
        items: [...pair("ES", "11", "12"), ...pair("SB1", "13", "14"), ...pair("SB2", "11", "12"), ...pair("H1", "X1", "X2")].map((it, n) => ({ ...it, x: +(0.72 + Math.floor(n / 2) * 0.1 + (n % 2) * 0.034).toFixed(4), y: 0.2 })),
      },
    ],
  };

  const KITS = { [TABLERO_MANDO.kind]: TABLERO_MANDO, [ELECTRONEUMATICO.kind]: ELECTRONEUMATICO };
  // Color del borne → color del cable banana (nombres de WIRE_COLORS del esquema).
  const CORD = { rojo: "rojo", negro: "negro", azul: "azul", amarillo: "naranja", verde: "verde" };
  const JACK_HEX = { rojo: 0xd8282d, negro: 0x23272d, azul: 0x2f62d6, amarillo: 0xf2cf1d, verde: 0x2fae4f };

  window.JwsimLab = {
    KITS,
    list: () => Object.values(KITS).map(({ kind, name, description }) => ({ kind, name, description })),
    /** Módulo de la escena (plant3d.lab) o null. */
    kitOf: (spec) => KITS[spec?.plant3d?.lab?.kind] ?? null,
    /** Todos los bornes banana del módulo, en una lista. */
    jacksOf: (kit) => (kit?.jacks ?? []).flatMap((g) => g.items),
    cordColor: (jackColor) => CORD[jackColor] ?? "negro",
    jackHex: (jackColor) => JACK_HEX[jackColor] ?? JACK_HEX.negro,
  };
})();
