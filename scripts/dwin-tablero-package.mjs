// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Paquete de pantalla (formato jwdwin-screen/1) de la Arquitectura 06
// «Tablero de bomba con pantalla DWIN». Pantalla genérica de 800×480 hecha
// aquí, sin proyecto DGUS; el mapa de VPs es el del sketch tablero_dwin.
//
//   Página 0x00  Inicio: «Esperando PLC» (texto en 0x2000).
//   Página 0x10  Operación
//     0x1000 tiempo restante (s)      0x1001 avance 0..100 (barra)
//     0x1002 arranques                0x1010 piloto (0 parado, 1 marcha, 2 falla)
//     0x1080 estado (texto, 12)       0x1031 MARCHA (ID 1, código 1)
//     0x1032 PARO (ID 2, código 2)    0x1033 AJUSTES (ID 3, código 3)
//   Página 0x11  Ajustes
//     0x1100 tiempo de marcha (s): entrada de dato (ID 1) y − / + de 5 s (ID 2 y 3)
//     0x1131 VOLVER (ID 4, código 4)
//   Rótulos fijos en 0x2010..0x20C0 (memoria inicial del paquete).
//
//   node scripts/dwin-tablero-package.mjs [salida.jwdwin.json]

import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT =
  process.argv[2] ?? join(ROOT, "JWPLC_Aprende", "extras", "arquitecturas", "06-tablero-dwin", "pantalla", "tablero-dwin.jwdwin.json");
const W = 800, H = 480;

// ---- PNG RGB sin dependencias
function crc32(buf) {
  let c, crc = 0xffffffff;
  for (const b of buf) {
    c = (crc ^ b) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(w, h, px) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b] = px(x, y);
      const i = y * (w * 3 + 1) + 1 + x * 3;
      raw[i] = r; raw[i + 1] = g; raw[i + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

// ---- Dibujo del fondo: capas de rectángulos (el último gana).
const BG = [0x12, 0x1a, 0x26];
const inside = (r, x, y) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
const key = (r, fill) => [
  { ...r, color: [0xd9, 0xdd, 0xe2] },
  { x: r.x + 4, y: r.y + 4, w: r.w - 8, h: r.h - 8, color: fill },
];
function background(layers) {
  return png(W, H, (x, y) => {
    let c = BG;
    for (const l of layers) if (inside(l, x, y)) c = l.color;
    return c;
  });
}
const HEADER = { x: 0, y: 0, w: W, h: 70, color: [0x0b, 0x6b, 0x3a] };
const PANEL = { x: 20, y: 90, w: 760, h: 260, color: [0x1b, 0x25, 0x33] };

// Teclas y zonas de la página 0x10 (Operación).
const K_MARCHA = { x: 30, y: 370, w: 240, h: 90 };
const K_PARO = { x: 290, y: 370, w: 240, h: 90 };
const K_AJUSTES = { x: 550, y: 370, w: 220, h: 90 };
const BAR = { x: 40, y: 310, w: 720, h: 24 };
const bg16 = background([HEADER, PANEL, ...key(K_MARCHA, [0x1f, 0x8a, 0x4c]), ...key(K_PARO, [0xc0, 0x39, 0x2b]), ...key(K_AJUSTES, [0x3d, 0x4b, 0x5c])]);

// Página 0x11 (Ajustes).
const K_MENOS = { x: 40, y: 190, w: 160, h: 120 };
const K_MAS = { x: 600, y: 190, w: 160, h: 120 };
const VALOR = { x: 220, y: 190, w: 360, h: 120 };
const K_VOLVER = { x: 280, y: 380, w: 240, h: 80 };
const bg17 = background([
  HEADER,
  ...key(K_MENOS, [0x3d, 0x4b, 0x5c]),
  ...key(K_MAS, [0x3d, 0x4b, 0x5c]),
  { ...VALOR, color: [0x6b, 0x77, 0x85] },
  { x: VALOR.x + 3, y: VALOR.y + 3, w: VALOR.w - 6, h: VALOR.h - 6, color: [0x0a, 0x0f, 0x16] },
  ...key(K_VOLVER, [0x2f, 0x62, 0xd6]),
]);
const bg0 = background([]);

// Piloto (iconos 0 gris, 1 verde, 2 rojo) sobre el color del panel.
const ICON = 120;
const lamp = (rgb) =>
  png(ICON, ICON, (x, y) => {
    const d = Math.hypot(x - ICON / 2 + 0.5, y - ICON / 2 + 0.5);
    if (d < 46) return rgb;
    if (d < 54) return [0xd9, 0xdd, 0xe2];
    return PANEL.color;
  });
const icons = [lamp([0x4a, 0x52, 0x5c]), lamp([0x2f, 0xd0, 0x5a]), lamp([0xe0, 0x39, 0x2b])];

// ---- Controles
const rgb565 = (r, g, b) => ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3);
const WHITE = rgb565(255, 255, 255);
const control = (o) => ({ name: "", anchor: { x: o.rect.x, y: o.rect.y }, words: 1, decimals: 0, textLength: 0, touchId: null, touchCode: null, ...o });
// Texto y números: alto de letra = alto del rectángulo; ancho = mitad del alto
// (en los números, FontSize es el ancho).
const text = (id, name, rect, vp, len, { align = 0, color = WHITE } = {}) =>
  control({
    id, kind: "text_display", name, rect, vp, touch: false, words: Math.ceil(len / 2), textLength: len,
    config: { Text_Length: len, Encode_Mode: 0, FontX_Dot: Math.round(rect.h / 2), FontY_Dot: rect.h, Font1_Id: 0, Font0_Id: 0, duiqi: align, Color: color },
  });
// Texto centrado sobre una tecla.
const label = (id, name, k, vp, len, h = 40) => text(id, name, { x: k.x, y: k.y + Math.round((k.h - h) / 2), w: k.w, h }, vp, len, { align: 2 });
const number = (id, name, rect, vp, digits, color = rgb565(255, 204, 0)) =>
  control({
    id, kind: "data_display", name, rect, vp, touch: false,
    config: { VarType: 0, N_Int: digits, N_Dot: 0, FontSize: Math.round(rect.h / 2), Lib_Id: 0, Align: 2, Color: color, zeroDisplay: 0, String_Uint: "" },
  });
const returnKey = (id, name, rect, vp, touchId, code) =>
  control({ id, kind: "return_key", name, rect, vp, touch: true, touchId, touchCode: 5, config: { Key_Code: code, VP_Mode: 0, Pic_Next: 0xff00, BaseTouch: false } });
const adjust = (id, name, rect, vp, touchId, plus) =>
  control({
    id, kind: "increment", name, rect, vp, touch: true, touchId, touchCode: 2,
    config: { Adj_Mode: plus ? 1 : 0, Adj_Step: 5, V_Min: 5, V_Max: 600, VP_Mode: 0, Return_Mode: 0, Key_Mode: 1, Pic_Next: 0xff00 },
  });

// Rótulos fijos: VP → texto (memoria inicial).
const LABELS = {
  0x2000: "Esperando PLC",
  0x2010: "TABLERO DE BOMBA",
  0x2020: "Arranques",
  0x2030: "Tiempo restante",
  0x2040: "s",
  0x2050: "MARCHA",
  0x2058: "PARO",
  0x2060: "AJUSTES",
  0x2070: "AJUSTES",
  0x2080: "Tiempo de marcha",
  0x2090: "-",
  0x2094: "+",
  0x20a0: "segundos (5 a 600)",
  0x20b0: "VOLVER",
};

const pkg = {
  format: "jwdwin-screen/1",
  name: "Tablero de bomba (Arquitectura 06)",
  exportedAt: "2026-12-15T00:00:00.000Z",
  screen: { width: W, height: H },
  link: { protocol: "modbus", uart: 5, baud: 115200, slaveId: 1 },
  startPage: 0,
  pages: [
    {
      id: 0, name: "Inicio", background: "bg:0",
      controls: [text("0:0", "inicio", { x: 100, y: 208, w: 600, h: 64 }, 0x2000, 16, { align: 2 })],
    },
    {
      id: 0x10, name: "Operación", background: "bg:16",
      controls: [
        // Teclas primero: quedan encima de los rótulos.
        returnKey("16:0", "marcha", K_MARCHA, 0x1031, 1, 1),
        returnKey("16:1", "paro", K_PARO, 0x1032, 2, 2),
        returnKey("16:2", "ajustes", K_AJUSTES, 0x1033, 3, 3),
        text("16:3", "titulo", { x: 30, y: 15, w: 440, h: 40 }, 0x2010, 16),
        text("16:4", "rotuloArranques", { x: 470, y: 19, w: 210, h: 32 }, 0x2020, 10, { align: 1 }),
        number("16:5", "arranques", { x: 690, y: 11, w: 90, h: 48 }, 0x1002, 4),
        control({ id: "16:6", kind: "var_icon", name: "piloto", rect: { x: 50, y: 110, w: ICON, h: ICON }, vp: 0x1010, touch: false, config: { ICOFileName: "piloto.icl", V_Min: 0, V_Max: 2, Icon_Min: 0 } }),
        text("16:7", "estado", { x: 200, y: 138, w: 560, h: 64 }, 0x1080, 12, { align: 0 }),
        text("16:8", "rotuloTiempo", { x: 40, y: 254, w: 330, h: 40 }, 0x2030, 16),
        number("16:9", "tiempo", { x: 520, y: 246, w: 170, h: 56 }, 0x1000, 4),
        text("16:10", "rotuloSeg", { x: 700, y: 254, w: 40, h: 40 }, 0x2040, 2),
        control({
          id: "16:11", kind: "progress_bar", name: "avance", rect: BAR, vp: 0x1001, touch: false,
          config: { V_Min: 0, V_Max: 100, Orientation: 0, ForeColor: rgb565(47, 208, 90), IsFillBack: true, BackColor: rgb565(10, 15, 22), IsShowBorder: true, BorderColor: rgb565(107, 119, 133) },
        }),
        label("16:12", "rotuloMarcha", K_MARCHA, 0x2050, 6),
        label("16:13", "rotuloParo", K_PARO, 0x2058, 4),
        label("16:14", "rotuloAjustes", K_AJUSTES, 0x2060, 8),
      ],
    },
    {
      id: 0x11, name: "Ajustes", background: "bg:17",
      controls: [
        control({
          id: "17:0", kind: "data_input", name: "tiempoMarcha", rect: VALOR, vp: 0x1100, touch: true, touchId: 1, touchCode: 0,
          config: { Var_Type: 0, N_Int: 3, N_Dot: 0, Limits_En: 1, V_min: 5, V_max: 600, Return_Set: 0, Pic_Next: 0xff00 },
        }),
        adjust("17:1", "menos", K_MENOS, 0x1100, 2, false),
        adjust("17:2", "mas", K_MAS, 0x1100, 3, true),
        returnKey("17:3", "volver", K_VOLVER, 0x1131, 4, 4),
        text("17:4", "titulo", { x: 30, y: 15, w: 440, h: 40 }, 0x2070, 8),
        text("17:5", "rotuloTiempo", { x: 40, y: 120, w: 720, h: 48 }, 0x2080, 16, { align: 2 }),
        number("17:6", "tiempoMarcha", { x: VALOR.x, y: VALOR.y + 12, w: VALOR.w, h: 96 }, 0x1100, 3),
        label("17:7", "rotuloMenos", K_MENOS, 0x2090, 2, 80),
        label("17:8", "rotuloMas", K_MAS, 0x2094, 2, 80),
        text("17:9", "rotuloRango", { x: 40, y: 326, w: 720, h: 36 }, 0x20a0, 18, { align: 2 }),
        label("17:10", "rotuloVolver", K_VOLVER, 0x20b0, 6),
      ],
    },
  ],
  config22: (() => {
    const mem = Buffer.alloc(131076);
    for (const [vp, s] of Object.entries(LABELS)) Buffer.from(s, "latin1").copy(mem, Number(vp) * 2);
    mem.writeUInt16BE(30, 0x1100 * 2); // tiempo de marcha de fábrica: 30 s
    return mem.toString("base64");
  })(),
  fonts: {},
  images: {
    "bg:0": { mime: "image/png", width: W, height: H, data: bg0.toString("base64") },
    "bg:16": { mime: "image/png", width: W, height: H, data: bg16.toString("base64") },
    "bg:17": { mime: "image/png", width: W, height: H, data: bg17.toString("base64") },
    ...Object.fromEntries(icons.map((p, i) => [`icl:piloto.icl:${i}`, { mime: "image/png", width: ICON, height: ICON, data: p.toString("base64") }])),
  },
};
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(pkg));
console.log(`${OUT} (${(JSON.stringify(pkg).length / 1024).toFixed(0)} KB)`);
