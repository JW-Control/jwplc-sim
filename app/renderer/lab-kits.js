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
  // de cada uno sus bornes banana; abajo la fuente, cuatro relés auxiliares
  // (lógica cableada, sin PLC) y la botonera. El PLC no es del banco: es un
  // módulo aparte que se apoya en la mesa (PLC_MODULES) y se elige con
  // plant3d.lab.plc; sin módulo, el banco se usa con los relés.
  // De fábrica: el retorno de cada bobina a 0 V y el común de cada final de
  // carrera a +24 V (en el banco real, «alimentación electroválvulas» y
  // «alimentación límite de carrera»).
  const CYL = ["A", "B", "C", "D"];
  const VALVE = (i) => `Y${i + 1}`;
  const SW = (i, k) => `${CYL[i]}${k}`; // A0, A1…
  // Centro de cada cilindro en el tablero (x) y altura de sus bornes.
  const cylX = (i) => +(0.24 + i * 0.5).toFixed(4);
  const RELAYS = ["K1", "K2", "K3", "K4"];
  // Esquina de cada relé en la matriz 2×2: x del primer borne y altura de la fila de arriba.
  // Botonera: [id, borne, borne, altura, color del borne, NA, leyenda].
  const BUTTONS = [
    ["ES", "11", "12", 0.7, "rojo", false, "NC"],
    ["SB2", "11", "12", 0.575, "rojo", false, "NC"],
    ["SB3", "13", "14", 0.45, "verde", true, "NO enclav."],
    ["SB1", "13", "14", 0.325, "verde", true, "NO"],
  ];
  const BTN_X = 1.71;
  const BTN_DX = 0.075;
  // Barras de +24 V y 0 V: 12 bornes cada una, bajo los relés.
  const BUS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const BUS_X = 0.84;
  // Relés de 4 contactos conmutados: por contacto, NO y NC arriba y su común
  // abajo (paso 0,09 m); la bobina (A1-A2) a la derecha.
  const CONTACTS = [1, 2, 3, 4];
  const C_DX = 0.09;
  const COIL_DX = 0.375;
  const relayAt = (i) => [0.84 + (i % 2) * 0.43, i < 2 ? 0.62 : 0.37];
  const ELECTRONEUMATICO = {
    kind: "electroneumatico",
    name: "Banco electroneumático A-B-C-D",
    description:
      "Banco prearmado con cuatro cilindros de doble efecto (A, B, C, D), cada uno con su electroválvula 5/2 biestable (A+ sale, A- entra) y finales de carrera a0/a1, compresor y unidad de mantenimiento. Bobinas, finales, cuatro relés auxiliares y la botonera salen a bornes banana. El PLC es un módulo aparte sobre la mesa (JWPLC Basic) o ninguno (lógica con relés); se cablea con cables banana en la Planta 3D.",
    // Módulos PLC que se pueden poner en la mesa (PLC_MODULES) y el de fábrica.
    plcModules: ["jwplc-basic"],
    plcDefault: "jwplc-basic",
    devices: [
      { id: "L1", type: "jwsim/power-230vac" },
      { id: "Q1", type: "jwsim/breaker", params: { poles: "2P", In: "6", curve: "C" } },
      { id: "PS1", type: "jwsim/power-24vdc", params: { model: "MDR-60" } },
      { id: "CP1", type: "jwsim/compressor", params: { consumers: "Y1, Y2, Y3, Y4" } },
      { id: "FR1", type: "jwsim/service-unit", params: { source: "CP1", setpoint: 6 } },
      ...CYL.map((c, i) => ({ id: VALVE(i), type: "jwsim/solenoid-valve-2", params: { strokeMs: 800, returnMs: 600, air: "FR1" } })),
      ...CYL.flatMap((c, i) => [0, 1].map((k) => ({ id: SW(i, k), type: "jwsim/limit-switch", params: { source: `${VALVE(i)}.position`, min: k, max: k, model: "compacto" } }))),
      { id: "ES", type: "jwsim/emergency-stop", params: { label: "Emergencia" } },
      { id: "SB1", type: "jwsim/pushbutton-no", params: { label: "START", color: "verde" } },
      { id: "SB2", type: "jwsim/pushbutton-nc", params: { label: "STOP", color: "rojo" } },
      { id: "SB3", type: "jwsim/pushbutton-latch", params: { label: "ENCLAV.", color: "negro" } },
      { id: "H1", type: "jwsim/lamp", params: { color: "amarillo", rating: "24VDC", label: "Piloto" } },
      ...RELAYS.map((id) => ({ id, type: "jwsim/relay-4", params: { coil: "24VDC" } })),
    ],
    wiring: [
      { from: "L1.L", to: "Q1.1", color: "marrón" },
      { from: "L1.N", to: "Q1.3", color: "celeste" },
      { from: "Q1.2", to: "PS1.L", color: "marrón" },
      { from: "Q1.4", to: "PS1.N", color: "celeste" },
      ...CYL.flatMap((_, i) => [
        { from: `${VALVE(i)}.A+2`, to: "PS1.-V1", color: "azul" },
        { from: `${VALVE(i)}.A-2`, to: "PS1.-V1", color: "azul" },
        { from: "PS1.+V1", to: `${SW(i, 0)}.13`, color: "rojo" },
        { from: "PS1.+V1", to: `${SW(i, 1)}.13`, color: "rojo" },
      ]),
    ],
    board: { w: 2.0, h: 1.28, color: 0xc9ced4, rail: ["L1", "Q1", "PS1", ...RELAYS], railY: 0.26 },
    // Cilindros con sus válvulas y finales de carrera, montados en el tablero.
    pneu: {
      cylinders: CYL.map((_, i) => VALVE(i)),
      letters: CYL,
      scale: 0.5,
      x: 0,
      y: 0.88,
      size: [4.0, 0.9],
      coords: CYL.map((_, i) => [0.1 + i, 0.4]),
      valveY: 0.945,
      letterY: 1.19,
      centers: CYL.map((_, i) => cylX(i)),
    },
    // Botonera vertical (caja gris con sus pulsadores, de arriba abajo:
    // emergencia, paro NC, pulsador con enclavamiento y marcha NA); sus bornes
    // al lado, un par por pulsador a su altura. Piloto abajo, con sus bornes al costado.
    boxes: [{ x: 1.895, y: 0.51, w: 0.12, h: 0.51, d: 0.06 }],
    controls: {
      ES: [1.895, 0.7, 0.06],
      SB2: [1.895, 0.575, 0.06],
      SB3: [1.895, 0.45, 0.06],
      SB1: [1.895, 0.325, 0.06],
      H1: [1.915, 0.17],
    },
    // Símbolos pintados en el tablero (relés: palanca de cada contacto conmutado y bobina).
    decals: RELAYS.flatMap((id, i) => {
      const [x0, yT] = relayAt(i);
      const yC = yT - 0.085;
      const xb = x0 + COIL_DX;
      return [
        // Por contacto: palanca del común al NC (reposo) y trazo al NO.
        ...CONTACTS.flatMap((_, c) => [
          { line: [[x0 + c * C_DX, yC + 0.012], [x0 + c * C_DX + 0.04, yT - 0.014]] },
          { line: [[x0 + c * C_DX, yT - 0.012], [x0 + c * C_DX, yT - 0.03]] },
        ]),
        // Bobina: rectángulo entre A1 y A2.
        { line: [[xb, yT - 0.012], [xb, yT - 0.03]] },
        { line: [[xb, yC + 0.012], [xb, yC + 0.03]] },
        { rect: [xb, (yT + yC) / 2, 0.026, 0.024] },
      ];
    }).concat(
      // Botonera: símbolo del contacto entre los dos bornes de cada pulsador
      // (NA abierto, NC cerrado) con el accionamiento por pulsador.
      BUTTONS.flatMap(([, , , y, , no]) => {
        const [xl, xr] = [BTN_X, BTN_X + BTN_DX];
        const a = xl + 0.024;
        const b = xr - 0.024;
        const m = (a + b) / 2;
        return [
          { line: [[xl + 0.011, y], [a, y]] },
          { line: [[b, y], [xr - 0.011, y]] },
          no ? { line: [[a, y], [b, y + 0.012]] } : { line: [[a, y], [b + 0.004, y - 0.007]] },
          ...(no ? [] : [{ line: [[b, y], [b, y - 0.009]] }]),
          { line: [[m, y + (no ? 0.006 : -0.003)], [m, y + 0.012]] },
          { line: [[m - 0.006, y + 0.012], [m + 0.006, y + 0.012]] },
        ];
      }),
    ),
    jacks: [
      // Bajo cada cilindro, dos filas iguales cableadas en paralelo por dentro:
      // A+ y A- (bobinas), a0 y a1 (finales de carrera).
      ...CYL.map((c, i) => ({
        title: "",
        items: [1, 2].flatMap((idx) =>
          [
            { end: `${VALVE(i)}.A+1`, label: `${c}+ (bobina ${VALVE(i)})`, short: `${c}+`, color: "verde" },
            { end: `${VALVE(i)}.A-1`, label: `${c}- (bobina ${VALVE(i)})`, short: `${c}-`, color: "verde" },
            { end: `${SW(i, 0)}.14`, label: `${c.toLowerCase()}0 (final ${SW(i, 0)}, adentro)`, short: `${c.toLowerCase()}0`, color: "negro" },
            { end: `${SW(i, 1)}.14`, label: `${c.toLowerCase()}1 (final ${SW(i, 1)}, afuera)`, short: `${c.toLowerCase()}1`, color: "negro" },
          ].map((it, k) => ({ ...it, ...(idx === 1 ? { dev: `Cilindro ${c}` } : { idx }), x: +(cylX(i) - 0.06 + k * 0.04).toFixed(4), y: idx === 1 ? 0.87 : 0.82 })),
        ),
      })),
      // Barras de 24 VDC: una fila de +24 V y otra de 0 V, bornes unidos por
      // dentro (la misma salida de la fuente), para repartir sin apilar todo en uno.
      { title: "+24 VDC", items: BUS.map((k) => ({ end: "PS1.+V1", label: "+24 V", short: "+24", color: "rojo", ...(k > 1 ? { idx: k } : {}), x: +(BUS_X + (k - 1) * 0.046).toFixed(4), y: 0.15 })) },
      { title: "", items: BUS.map((k) => ({ end: "PS1.-V1", label: "0 V", short: "0V", color: "azul", ...(k > 1 ? { idx: k } : {}), x: +(BUS_X + (k - 1) * 0.046).toFixed(4), y: 0.06, up: true })) },
      // Relés en matriz 2×2 (K1 K2 / K3 K4): arriba NO NC NO NC (azules), abajo
      // el común de cada contacto conmutado (rojos) y a la derecha la bobina.
      ...RELAYS.map((id, i) => {
        const [x0, yT] = relayAt(i);
        const yC = yT - 0.085;
        return {
          title: `${id} · relé 24 VDC`,
          titleY: yT + 0.058,
          items: [
            ...CONTACTS.flatMap((n, c) => [
              { end: `${id}.${n}4`, label: `${id} ${n}4 (NO)`, short: "NO", up: true, color: "azul", x: x0 + c * C_DX, y: yT },
              { end: `${id}.${n}2`, label: `${id} ${n}2 (NC)`, short: "NC", up: true, color: "azul", x: x0 + c * C_DX + 0.045, y: yT },
            ]),
            ...CONTACTS.map((n, c) => ({ end: `${id}.${n}1`, label: `${id} ${n}1 (común)`, short: `C ${n}1`, color: "rojo", x: x0 + c * C_DX, y: yC })),
            { end: `${id}.A1`, label: `${id} A1 (bobina)`, short: "A1", up: true, color: "rojo", x: x0 + COIL_DX, y: yT },
            { end: `${id}.A2`, label: `${id} A2 (bobina)`, short: "A2", color: "rojo", x: x0 + COIL_DX, y: yC },
          ].map((it) => ({ ...it, x: +it.x.toFixed(4), y: +it.y.toFixed(4) })),
        };
      }),
      // Botonera: un par por pulsador, a su altura (negro y de color).
      {
        title: "",
        items: BUTTONS.flatMap(([id, a, b, y, col, no, legend]) => pair(id, a, b, "negro", col).map((it, k) => ({ ...it, dev: `${id} · ${legend}`, label: `${it.label} (${no ? "NA" : "NC"})`, x: +(BTN_X + k * BTN_DX).toFixed(4), y }))),
      },
      { title: "", items: pair("H1", "X1", "X2", "rojo", "negro").map((it, k) => ({ ...it, x: +(1.79 + k * 0.04).toFixed(4), y: 0.17 })) },
    ],
  };

  // ------------------------------------------------------------ presión constante
  // Módulo de presión constante (foto del pedido, 2026-12-04): dos variadores
  // de frecuencia con su contactor de línea, termomagnéticos, cuatro relés de
  // interfaz, el JWPLC Basic en lugar del LOGO! 8, a la izquierda la columna
  // de pilotos (ámbar, verde, rojo, verde, rojo, rojo) y a la derecha la
  // botonera (selector M-0-A, marcha, paro y potenciómetro). La potencia, el
  // bus RS-485 (JWPLC, VF1, VF2 y el transmisor PT1) y el potenciómetro a AVI
  // de VF1 vienen de fábrica; entradas, salidas, mandos, pilotos, bobinas de los
  // relés, relé de falla de cada variador y auxiliar de cada contactor salen a
  // bornes banana. Las bombas (M1, M2), el transmisor y la red del edificio
  // van al lado del banco.
  const PC_PILOTS = [
    ["H1", "amarillo", "Automático", 1.24],
    ["H2", "verde", "B1 marcha", 1.11],
    ["H3", "rojo", "B1 falla", 0.98],
    ["H4", "verde", "B2 marcha", 0.85],
    ["H5", "rojo", "B2 falla", 0.72],
    ["H6", "rojo", "Alarma", 0.59],
  ];
  const PC_PIL_X = 0.09;
  const PC_BTN_X = 1.91;
  // Mandos de la botonera: [id, contacto, altura, color del borne, leyenda].
  const PC_BUTTONS = [
    ["SA1", "13", "14", 1.19, "negro", "M"],
    ["SA1", "23", "24", 1.12, "negro", "A"],
    ["SB1", "13", "14", 0.99, "verde", "NO"],
    ["SB2", "11", "12", 0.86, "rojo", "NC"],
  ];
  const PC_RELAYS = ["K1", "K2", "K3", "K4"];
  const PC_BUS = [1, 2, 3, 4];
  // Cableado según el modo (plant3d.lab.cableado). Lo que va al campo
  // (bombas, PE de los motores y transmisor PT1) sale directo en «banana» y
  // por borneras de paso en «terminales». Con terminales además viene de
  // fábrica todo el mando, como en el tablero real: la puerta (botonera y
  // pilotos) por la bornera X1, las bombas por X2 y el transmisor por X3;
  // lo interno (salidas a K1/K2, falla de los variadores, auxiliares de los
  // contactores, comunes de 24 V) va directo de borne a borne.
  const ft = (id, color = "gris", puente = "sin puente") => ({ id, type: "jwsim/feedthrough", params: { puente, color } });
  const pcField = (via) => {
    const out = [];
    const w = (from, to, color) => out.push({ from, to, color });
    const pass = (from, x, to, color) => (via ? (w(from, `${x}A`, color), w(`${x}B`, to, color)) : w(from, to, color));
    // Bombas: U V W por X2A (M1) y X2B (M2); PE por X2C.
    [1, 2].forEach((n) => ["U", "V", "W"].forEach((f, k) => pass(`VF${n}.${f}`, `X2${n === 1 ? "A" : "B"}.${k + 1}`, `M${n}.${f}1`, "negro")));
    pass("XE1.PE5", "X2C.1", "M1.PE", "verde-amarillo");
    pass("XE1.PE6", "X2C.2", "M2.PE", "verde-amarillo");
    // Transmisor PT1: + - A B por X3A.
    pass("PS1.+V2", "X3A.1", "PT1.+", "rojo");
    pass("PS1.-V2", "X3A.2", "PT1.-", "azul");
    pass("VF2.SG+", "X3A.3", "PT1.A", "gris");
    pass("VF2.SG-", "X3A.4", "PT1.B", "blanco");
    return out;
  };
  const pcMando = () => {
    const out = [];
    const w = (from, to, color) => out.push({ from, to, color });
    // Puerta, entradas: +24 V a X1A (puente 1-2-3-4) y de ahí a cada mando;
    // el retorno de cada mando por X1B a su entrada.
    w("PS1.+V1", "X1A.1A", "rojo");
    ["SA1.13", "SA1.23", "SB1.13", "SB2.11"].forEach((t, k) => w(`X1A.${k + 1}B`, t, "rojo"));
    ["SA1.14", "SA1.24", "SB1.14", "SB2.12"].forEach((t, k) => {
      w(t, `X1B.${k + 1}B`, "naranja");
      w(`X1B.${k + 1}A`, `plc.I0_${k}`, "naranja");
    });
    // Internas: falla de los variadores (RA-RC) y auxiliar de los contactores, +24 V en guirnalda.
    const comunes = ["VF1.RC", "VF2.RC", "KM1.13", "KM2.13"];
    comunes.forEach((t, k) => w(k ? comunes[k - 1] : "PS1.+V1", t, "rojo"));
    ["VF1.RA", "VF2.RA", "KM1.14", "KM2.14"].forEach((t, k) => w(t, `plc.I0_${k + 4}`, "naranja"));
    // Salidas: común de cada relé en guirnalda; Q0.0/Q0.1 a las bobinas de K1/K2.
    K8.forEach((k) => w(k ? `plc.Q0_${k - 1}.1` : "PS1.+V1", `plc.Q0_${k}.1`, "rojo"));
    w("plc.Q0_0.2", "K1.A1", "negro");
    w("plc.Q0_1.2", "K2.A1", "negro");
    w("PS1.-V1", "K1.A2", "azul");
    w("K1.A2", "K2.A2", "azul");
    // Pilotos de la puerta: Q0.2…Q0.7 por X1C/X1D; retorno a 0 V por X1E/X1F (azules, con puente).
    PC_PILOTS.forEach(([id], i) => {
      const x = i < 4 ? `X1C.${i + 1}` : `X1D.${i - 3}`;
      w(`plc.Q0_${i + 2}.2`, `${x}A`, "violeta");
      w(`${x}B`, `${id}.X1`, "violeta");
      w(`${id}.X2`, i < 4 ? `X1E.${i + 1}B` : `X1F.${i - 3}B`, "azul");
    });
    w("PS1.-V1", "X1E.1A", "azul");
    w("X1E.4A", "X1F.1A", "azul");
    return out;
  };
  // Con terminales, como el tablero de Autotec: arriba la fila de protecciones,
  // fuente, JWPLC y relés; al medio variadores y contactores; abajo una sola
  // tira de borneras (mando X1, transmisor X3, bombas X2) con la barra de
  // tierra. Entre fila y fila una canaleta: cada cable baja o sube a la
  // canaleta de al lado sin pasar por encima de otro riel.
  const PC_PLACE_T = {
    L1: [0.275, 1.015], ID1: [0.375, 1.015], Q1: [0.475, 1.015], Q2: [0.575, 1.015], Q3: [0.675, 1.015], PS1: [0.775, 1.015],
    plc: [0.875, 0.94], K1: [1.175, 1.015], K2: [1.25, 1.015], K3: [1.325, 1.015], K4: [1.4, 1.015],
    VF1: [0.325, 0.5], KM1: [0.625, 0.575], KM2: [0.775, 0.575], RP1: [0.925, 0.575], VF2: [1.15, 0.5],
    X1A: [0.3, 0.32], X1B: [0.3275, 0.32], X1C: [0.355, 0.32], X1D: [0.3825, 0.32], X1E: [0.41, 0.32], X1F: [0.4375, 0.32],
    X3A: [0.4875, 0.32], X2A: [0.5375, 0.32], X2B: [0.565, 0.32], X2C: [0.5925, 0.32], XE1: [0.65, 0.3325],
  };
  const PC_MODES = {
    banana: { devices: [], wiring: pcField(false) },
    terminales: {
      place: PC_PLACE_T,
      devices: [ft("X1A", "gris", "1-2-3-4"), ft("X1B"), ft("X1C"), ft("X1D"), ft("X1E", "azul", "1-2-3-4"), ft("X1F", "azul", "1-2"), ft("X2A"), ft("X2B"), ft("X2C", "verde-amarillo"), ft("X3A")],
      wiring: [...pcMando(), ...pcField(true)],
    },
  };
  const PRESION_CONSTANTE = {
    kind: "presion-constante",
    // Admite cableado con terminales (sin bornes banana): plant3d.lab.cableado.
    cableado: ["banana", "terminales"],
    modes: PC_MODES,
    name: "Módulo de presión constante",
    description:
      "Módulo prearmado de dos bombas con variador de frecuencia (VF1, VF2) y contactor de línea (KM1, KM2), termomagnéticos, diferencial, cuatro relés de interfaz, JWPLC Basic, transmisor de presión RS-485, selector M-0-A, marcha, paro, potenciómetro y seis pilotos. La potencia y el bus RS-485 vienen de fábrica; entradas, salidas, mandos, pilotos, relés, falla de los variadores y auxiliares de los contactores salen a bornes banana.",
    devices: [
      { id: "L1", type: "jwsim/power-230vac" },
      { id: "ID1", type: "jwsim/rcd", params: { In: "25", idn: "30" } },
      { id: "Q1", type: "jwsim/breaker", params: { poles: "2P", In: "6", curve: "C" } },
      { id: "Q2", type: "jwsim/breaker", params: { poles: "2P", In: "10", curve: "C" } },
      { id: "Q3", type: "jwsim/breaker", params: { poles: "2P", In: "10", curve: "C" } },
      { id: "PS1", type: "jwsim/power-24vdc", params: { model: "MDR-60" } },
      { id: "plc", type: "jwsim/jwplc-basic" },
      ...PC_RELAYS.map((id) => ({ id, type: "jwsim/relay", params: { coil: "24VDC" } })),
      { id: "KM1", type: "jwsim/contactor", params: { coil: "230VAC", aux: "10" } },
      { id: "KM2", type: "jwsim/contactor", params: { coil: "230VAC", aux: "10" } },
      ...[1, 2].map((n) => ({
        id: `VF${n}`,
        type: "jwsim/vfd-el",
        params: { "02-00": "3: RS-485", "02-01": "3: RS-485, STOP/RESET del teclado habilitado", "09-00": n, "09-01": "1: 9600 bps", "09-04": "6: RTU 8,N,1", "09-02": "1: advertir y parar en rampa", "09-03": 3, "01-09": 3, "01-10": 3, sw2: "AVI (0-10 V)" },
      })),
      { id: "XE1", type: "jwsim/earth-bar" },
      { id: "SA1", type: "jwsim/selector-3", params: { label: "M-0-A" } },
      { id: "SB1", type: "jwsim/pushbutton-no", params: { label: "MARCHA", color: "verde" } },
      { id: "SB2", type: "jwsim/pushbutton-nc", params: { label: "PARO", color: "rojo" } },
      { id: "RP1", type: "jwsim/potentiometer", params: { posicion: 50 } },
      ...PC_PILOTS.map(([id, color, label]) => ({ id, type: "jwsim/lamp", params: { color, rating: "24VDC", label } })),
      { id: "PT1", type: "jwsim/pressure-rs485", params: { address: 3, source: "RED1.presion" } },
      { id: "M1", type: "jwsim/motor-3ph" },
      { id: "M2", type: "jwsim/motor-3ph" },
      { id: "RED1", type: "jwsim/building-water", params: { bombas: "M1, M2", qMax: 200, consumo: 120, hidro: 100, presion0: 3, perfil: "fijo" } },
    ],
    wiring: [
      // Red → diferencial → termomagnéticos: Q1 mando y fuente, Q2 VF1, Q3 VF2.
      { from: "L1.L", to: "ID1.1", color: "marrón" },
      { from: "L1.N", to: "ID1.3", color: "celeste" },
      ...["Q1", "Q2", "Q3"].flatMap((q) => [
        { from: "ID1.2", to: `${q}.1`, color: "marrón" },
        { from: "ID1.4", to: `${q}.3`, color: "celeste" },
      ]),
      { from: "Q1.2", to: "PS1.L", color: "marrón" },
      { from: "Q1.4", to: "PS1.N", color: "celeste" },
      { from: "PS1.+V1", to: "plc.24VDC", color: "rojo" },
      { from: "PS1.-V1", to: "plc.M0", color: "azul" },
      { from: "PS1.-V1", to: "plc.M1", color: "azul" },
      // Cada variador por su contactor de línea; bobinas de 230 VAC por un contacto de K1/K2.
      ...[1, 2].flatMap((n) => [
        { from: `Q${n + 1}.2`, to: `KM${n}.1`, color: "marrón" },
        { from: `Q${n + 1}.4`, to: `KM${n}.3`, color: "celeste" },
        { from: `KM${n}.2`, to: `VF${n}.R`, color: "marrón" },
        { from: `KM${n}.4`, to: `VF${n}.S`, color: "celeste" },
        { from: "Q1.2", to: `K${n}.11`, color: "marrón" },
        { from: `K${n}.14`, to: `KM${n}.A1`, color: "negro" },
        { from: `KM${n}.A2`, to: "Q1.4", color: "celeste" },
      ]),
      // Bus RS-485: JWPLC (maestro) → VF1 (dir. 1) → VF2 (dir. 2) → PT1 (dir. 3, en el campo: ver PC_MODES).
      { from: "plc.RS485_A", to: "VF1.SG+", color: "gris" },
      { from: "plc.RS485_B", to: "VF1.SG-", color: "blanco" },
      { from: "VF1.SG+", to: "VF2.SG+", color: "gris" },
      { from: "VF1.SG-", to: "VF2.SG-", color: "blanco" },
      // Potenciómetro a AVI de VF1 (10V-AVI-ACM); en manual el JWPLC le pasa
      // a VF2 por RS-485 la frecuencia que lee de VF1.
      { from: "VF1.+10V", to: "RP1.3", color: "gris" },
      { from: "RP1.2", to: "VF1.AVI", color: "gris" },
      { from: "RP1.1", to: "VF1.ACM", color: "gris" },
      // Tierra de protección.
      { from: "PS1.PE", to: "XE1.PE1", color: "verde-amarillo" },
      { from: "VF1.PE", to: "XE1.PE2", color: "verde-amarillo" },
      { from: "VF2.PE", to: "XE1.PE3", color: "verde-amarillo" },
    ],
    board: {
      w: 2.0,
      h: 1.4,
      color: 0xf39a4c,
      rail: ["L1", "ID1", "Q1", "Q2", "Q3", "PS1", "plc", ...PC_RELAYS, "VF1", "KM1", "KM2", "VF2", "RP1"],
      railY: 1.0,
      // Lugar de cada equipo (esquina inferior izquierda, en la placa): arriba
      // protecciones, fuente, PLC y relés; abajo VF1, KM1, KM2 y VF2 (como en la foto).
      place: {
        L1: [0.275, 1.0], ID1: [0.375, 1.0], Q1: [0.475, 1.0], Q2: [0.575, 1.0], Q3: [0.675, 1.0], PS1: [0.775, 1.0],
        plc: [0.875, 0.95], K1: [1.175, 1.0], K2: [1.25, 1.0], K3: [1.325, 1.0], K4: [1.4, 1.0],
        VF1: [0.325, 0.55], KM1: [0.625, 0.625], KM2: [0.775, 0.625], RP1: [0.925, 0.625], VF2: [1.15, 0.55], XE1: [1.375, 0.575],
      },
    },
    // Columna de pilotos (izquierda) y botonera (derecha), cada una en su caja.
    boxes: [
      { x: PC_PIL_X, y: 0.9, w: 0.12, h: 0.8, d: 0.06 },
      { x: PC_BTN_X, y: 1.0, w: 0.12, h: 0.44, d: 0.06 },
    ],
    controls: {
      ...Object.fromEntries(PC_PILOTS.map(([id, , , y]) => [id, [PC_PIL_X, y, 0.06]])),
      SA1: [PC_BTN_X, 1.155, 0.06],
      SB1: [PC_BTN_X, 0.99, 0.06],
      SB2: [PC_BTN_X, 0.86, 0.06],
    },
    jacks: [
      // Pilotos: un par al lado de cada uno.
      { title: "", items: PC_PILOTS.flatMap(([id, , label, y]) => pair(id, "X1", "X2", "rojo", "negro").map((it, k) => ({ ...it, dev: `${id} · ${label}`, x: +(0.18 + k * 0.04).toFixed(4), y }))) },
      // Botonera: un par por contacto, a su altura.
      { title: "", items: PC_BUTTONS.flatMap(([id, a, b, y, col, legend]) => pair(id, a, b, "negro", col).map((it, k) => ({ ...it, dev: `${id} · ${legend}`, x: +(1.76 + k * 0.04).toFixed(4), y }))) },
      // Barras de 24 VDC (unidas por dentro).
      { title: "+24 VDC", items: PC_BUS.map((k) => ({ end: "PS1.+V1", label: "+24 V", short: "+24", color: "rojo", ...(k > 1 ? { idx: k } : {}), x: +(0.3 + (k - 1) * 0.04).toFixed(4), y: 0.4 })) },
      { title: "0 VDC", items: PC_BUS.map((k) => ({ end: "PS1.-V1", label: "0 V", short: "0V", color: "azul", ...(k > 1 ? { idx: k } : {}), x: +(0.3 + (k - 1) * 0.04).toFixed(4), y: 0.27 })) },
      { title: "Entradas PLC", items: row(0.4, 0.52, K8.map((k) => ({ end: `plc.I0_${k}`, label: `I0.${k}`, color: "amarillo" })), 0.04) },
      {
        title: "Salidas PLC (relé)",
        items: [
          ...row(0.27, 0.52, K8.map((k) => ({ end: `plc.Q0_${k}.1`, label: `Q0.${k}`, color: "rojo" })), 0.068),
          ...row(0.2, 0.52, K8.map((k) => ({ end: `plc.Q0_${k}.2`, label: `Q0.${k}`, color: "negro" })), 0.068),
        ],
      },
      // Relés de interfaz: bobina de los cuatro; contacto libre de K3 y K4.
      { title: "Relés · bobina 24 VDC", items: PC_RELAYS.flatMap((id, i) => pair(id, "A1", "A2", "rojo", "azul").map((it, k) => ({ ...it, x: +(1.15 + i * 0.1 + k * 0.04).toFixed(4), y: 0.4 }))) },
      { title: "K3 · K4 contacto", items: ["K3", "K4"].flatMap((id, i) => pair(id, "11", "14", "negro", "negro").map((it, k) => ({ ...it, x: +(1.15 + i * 0.1 + k * 0.04).toFixed(4), y: 0.27 }))) },
      // Relé de falla de cada variador (RA-RC cierra con la falla) y auxiliar 13-14 de cada contactor.
      { title: "Falla VF (RA-RC)", items: ["VF1", "VF2"].flatMap((id, i) => pair(id, "RC", "RA", "negro", "negro").map((it, k) => ({ ...it, x: +(1.15 + i * 0.1 + k * 0.04).toFixed(4), y: 0.14 }))) },
      { title: "Aux. KM (13-14)", items: ["KM1", "KM2"].flatMap((id, i) => pair(id, "13", "14", "negro", "negro").map((it, k) => ({ ...it, x: +(1.4 + i * 0.1 + k * 0.04).toFixed(4), y: 0.27 }))) },
    ],
  };

  const KITS = { [TABLERO_MANDO.kind]: TABLERO_MANDO, [ELECTRONEUMATICO.kind]: ELECTRONEUMATICO, [PRESION_CONSTANTE.kind]: PRESION_CONSTANTE };

  // ------------------------------------------------------------ módulos PLC de mesa
  // Maletín inclinado que se apoya en la mesa delante del banco (foto 2 del
  // banco electroneumático): el PLC parado atrás, en su riel, y en la cara
  // inclinada sus entradas, salidas y 24 V a bornes banana. Se alimenta del
  // banco (cable de fábrica). Otros PLC se agregan aquí, con el mismo banco.
  // Bornes: u desde el borde izquierdo de la cara, v a lo largo de la cara
  // desde el borde de adelante (metros).
  const MOD_ROW = (v, u0, items, pitch) => items.map((it, i) => ({ ...it, u: +(u0 + i * pitch).toFixed(4), v }));
  const PLC_MODULES = {
    "jwplc-basic": {
      id: "jwplc-basic",
      name: "Módulo PLC JWPLC Basic",
      short: "JWPLC Basic",
      devices: [{ id: "plc", type: "jwsim/jwplc-basic" }],
      wiring: [
        { from: "PS1.+V1", to: "plc.24VDC", color: "rojo" },
        { from: "PS1.-V1", to: "plc.M0", color: "azul" },
        { from: "PS1.-V1", to: "plc.M1", color: "azul" },
      ],
      // Maletín: ancho, fondo, alto atrás y adelante; centro en la mesa (x del
      // banco, z hacia adelante desde el tablero).
      box: { w: 0.6, d: 0.28, hb: 0.17, hf: 0.045, x: 0.5, z: 0.48, color: 0x2a2f36 },
      jacks: [
        { title: "Entradas", items: MOD_ROW(0.185, 0.045, K8.map((k) => ({ end: `plc.I0_${k}`, label: `I0.${k}`, color: "amarillo" })), 0.046) },
        {
          title: "24 VDC",
          items: MOD_ROW(0.185, 0.445, [
            { end: "plc.24VDC", label: "+24V", color: "rojo" },
            { end: "plc.M0", label: "0V", color: "azul" },
            { end: "plc.M1", label: "0V", color: "azul" },
          ], 0.042),
        },
        {
          title: "Salidas (relé)",
          items: [
            ...MOD_ROW(0.095, 0.045, K8.map((k) => ({ end: `plc.Q0_${k}.1`, label: `Q0.${k}`, color: "rojo" })), 0.068),
            ...MOD_ROW(0.045, 0.045, K8.map((k) => ({ end: `plc.Q0_${k}.2`, label: `Q0.${k}`, color: "negro" })), 0.068),
          ],
        },
      ],
    },
  };
  const NO_PLC = "ninguno";
  /** Módulo PLC elegido para el banco (null: sin PLC o el banco no los usa). */
  const plcOf = (base, lab) => {
    if (!base?.plcModules?.length) return null;
    const id = lab?.plc ?? base.plcDefault ?? NO_PLC;
    return base.plcModules.includes(id) ? PLC_MODULES[id] ?? null : null;
  };
  /** Clave de un borne banana: su borne de equipo; el paralelo (idx 2) lleva «#2». */
  const jackKey = (it) => (it.idx > 1 ? `${it.end}#${it.idx}` : it.end);
  // Editor de bornes (plant3d.lab.jacks): lugar y rótulo propios de cada borne,
  // por su clave: { x, y, short } (en el maletín x, y son u, v de su cara).
  const withEdits = (groups, edits, onFace) =>
    !edits
      ? groups
      : groups.map((g) => ({
          ...g,
          items: g.items.map((it) => {
            const e = edits[jackKey(it)];
            if (!e) return it;
            const xy = onFace ? { ...(Number.isFinite(e.x) ? { u: e.x } : {}), ...(Number.isFinite(e.y) ? { v: e.y } : {}) } : { ...(Number.isFinite(e.x) ? { x: e.x } : {}), ...(Number.isFinite(e.y) ? { y: e.y } : {}) };
            return { ...it, ...xy, ...(typeof e.short === "string" && e.short ? { short: e.short, label: `${e.short} (${it.end})` } : {}), edited: true };
          }),
        }));
  /** Banco con su módulo PLC: equipos, cables de fábrica y bornes de los dos. */
  const compose = (kind, lab = {}) => {
    const base = KITS[kind];
    if (!base) return null;
    const edits = lab?.jacks && typeof lab.jacks === "object" ? lab.jacks : null;
    const mod = plcOf(base, lab);
    // Cableado con terminales (plant3d.lab.cableado = "terminales"): sin bornes
    // banana; todos los cables van por canaleta, como en un tablero real.
    // En el módulo compuesto, cableado es el modo elegido (en KITS, los que admite).
    if (base.cableado) {
      const modo = lab?.cableado === "terminales" ? "terminales" : "banana";
      const m = base.modes?.[modo] ?? { devices: [], wiring: [] };
      return {
        ...base,
        cableado: modo,
        jacks: modo === "terminales" ? [] : withEdits(base.jacks, edits, false),
        board: m.place ? { ...base.board, place: { ...base.board.place, ...m.place } } : base.board,
        devices: [...base.devices, ...m.devices],
        wiring: [...base.wiring, ...m.wiring],
      };
    }
    if (!base.plcModules) return { ...base, jacks: withEdits(base.jacks, edits, false) };
    return {
      ...base,
      jacks: withEdits(base.jacks, edits, false),
      plc: mod?.id ?? NO_PLC,
      devices: [...base.devices, ...(mod?.devices ?? [])],
      wiring: [...base.wiring, ...(mod?.wiring ?? [])],
      module: mod ? { ...mod, jacks: withEdits(mod.jacks, edits, true) } : null,
    };
  };
  // Color del borne → color del cable banana (nombres de WIRE_COLORS del esquema).
  const CORD = { rojo: "rojo", negro: "negro", azul: "azul", amarillo: "naranja", verde: "verde" };
  const JACK_HEX = { rojo: 0xd8282d, negro: 0x23272d, azul: 0x2f62d6, amarillo: 0xf2cf1d, verde: 0x2fae4f };

  window.JwsimLab = {
    KITS,
    list: () => Object.values(KITS).map(({ kind, name, description }) => ({ kind, name, description })),
    PLC_MODULES,
    NO_PLC,
    jackKey,
    /** Módulo de la escena (plant3d.lab, con su módulo PLC) o null. */
    kitOf: (spec) => compose(spec?.plant3d?.lab?.kind, spec?.plant3d?.lab ?? {}),
    compose,
    /** Opciones de módulo PLC de un banco ([] si el PLC es del banco). */
    plcOptions: (kind) => (KITS[kind]?.plcModules ? [...KITS[kind].plcModules.map((id) => ({ id, name: PLC_MODULES[id]?.short ?? id })), { id: NO_PLC, name: "Sin PLC (relés)" }] : []),
    /** Todos los bornes banana del módulo (y de su módulo PLC), en una lista. */
    jacksOf: (kit) => [...(kit?.jacks ?? []), ...(kit?.module?.jacks ?? [])].flatMap((g) => g.items),
    cordColor: (jackColor) => CORD[jackColor] ?? "negro",
    jackHex: (jackColor) => JACK_HEX[jackColor] ?? JACK_HEX.negro,
  };
})();
