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
  // Sin cables de fábrica en bobinas y finales: cada uno saca su + y su − a
  // bornes y el alumno los cablea (pedido del jefe, 2026-12-04).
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
  const BUS_DX = 0.07; // paso entre bornes de la barra (hasta antes de los bornes del piloto)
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
      // Fusibles de protección: F1 la barra de +24 V del banco, F2 el módulo PLC.
      { id: "F1", type: "jwsim/fuse", params: { In: "4" } },
      { id: "F2", type: "jwsim/fuse", params: { In: "2" } },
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
      { from: "PS1.+V1", to: "F1.1", color: "rojo" },
      { from: "PS1.+V1", to: "F2.1", color: "rojo" },
    ],
    // Proyectos guardados antes de los fusibles (sin F1): los cables de la
    // barra +24 V pasan a F1.2 y el módulo PLC a F2.2 (scene.js, load).
    fuseMigration: { marker: "F1", ends: { "PS1.+V1": "F1.2" }, drop: [{ from: "PS1.+V1", to: "plc.24VDC" }] },
    // Fusibles en el tablero (3D): arriba a la izquierda, sobre la canaleta.
    fuses: [
      { id: "F1", x: 0.16, y: 0.6, label: "F1", sub: "24 VDC banco" },
      { id: "F2", x: 0.3, y: 0.6, label: "F2", sub: "Módulo PLC" },
    ],
    // Cables de fábrica que tuvo el banco hasta el 2026-12-04 (− de cada bobina
    // a 0 V y + de cada final a +24 V): ahora los cablea el alumno. Al abrir un
    // proyecto guardado antes se quitan (scene.js, load).
    retiredWiring: CYL.flatMap((_, i) => [
      { from: `${VALVE(i)}.A+2`, to: "PS1.-V1", color: "azul" },
      { from: `${VALVE(i)}.A-2`, to: "PS1.-V1", color: "azul" },
      { from: "PS1.+V1", to: `${SW(i, 0)}.13`, color: "rojo" },
      { from: "PS1.+V1", to: `${SW(i, 1)}.13`, color: "rojo" },
    ]),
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
      // Piloto más grande (×1,5), bajo la botonera.
      H1: [1.895, 0.165, 0, 1.5],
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
      // Bajo cada cilindro, dos filas: arriba el + (rojo) y abajo el − (negro)
      // de cada elemento: A+ y A- (bobinas: 1 y 2), a0 y a1 (finales: 13 y 14).
      // La corriente va de la fila de arriba a la de abajo. Nada viene cableado:
      // el alumno lleva cada − de bobina a 0 V y cada + de final a +24 V.
      ...CYL.map((c, i) => ({
        title: "",
        items: [
          [`${VALVE(i)}.A+1`, `${VALVE(i)}.A+2`, `${c}+`, `bobina ${VALVE(i)} ${c}+`],
          [`${VALVE(i)}.A-1`, `${VALVE(i)}.A-2`, `${c}-`, `bobina ${VALVE(i)} ${c}-`],
          [`${SW(i, 0)}.13`, `${SW(i, 0)}.14`, `${c.toLowerCase()}0`, `final ${SW(i, 0)}, adentro`],
          [`${SW(i, 1)}.13`, `${SW(i, 1)}.14`, `${c.toLowerCase()}1`, `final ${SW(i, 1)}, afuera`],
        ].flatMap(([pos, neg, short, what], k) => {
          const x = +(cylX(i) - 0.06 + k * 0.04).toFixed(4);
          return [
            { end: pos, label: `${short} + (${what}, ${pos.split(".")[1]})`, short, color: "rojo", dev: `Cilindro ${c}`, x, y: 0.87 },
            { end: neg, label: `${short} − (${what}, ${neg.split(".")[1]})`, short, color: "negro", x, y: 0.82 },
          ];
        }),
      })),
      // Barras de 24 VDC: una fila de +24 V y otra de 0 V, bornes unidos por
      // dentro (la misma salida de la fuente), para repartir sin apilar todo en uno.
      { title: "+24 VDC", items: BUS.map((k) => ({ end: "F1.2", label: "+24 V (tras F1)", short: "+24", color: "rojo", ...(k > 1 ? { idx: k } : {}), x: +(BUS_X + (k - 1) * BUS_DX).toFixed(4), y: 0.15 })) },
      { title: "", items: BUS.map((k) => ({ end: "PS1.-V1", label: "0 V", short: "0V", color: "azul", ...(k > 1 ? { idx: k } : {}), x: +(BUS_X + (k - 1) * BUS_DX).toFixed(4), y: 0.06, up: true })) },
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
      { title: "", items: pair("H1", "X1", "X2", "rojo", "negro").map((it, k) => ({ ...it, dev: "H1 · piloto", x: +(BTN_X + k * BTN_DX).toFixed(4), y: 0.165 })) },
    ],
  };

  const KITS = { [TABLERO_MANDO.kind]: TABLERO_MANDO, [ELECTRONEUMATICO.kind]: ELECTRONEUMATICO };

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
        { from: "F2.2", to: "plc.24VDC", color: "rojo" },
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
