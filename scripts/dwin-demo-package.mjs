// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Paquete de pantalla de demostración (formato jwdwin-screen/1) para la pieza
// «Pantalla DWIN»: el mapa del ejemplo Basic_RS485 de JW_DWIN, sin proyecto
// DGUS. Página 0x10 (16): texto de 12 caracteres en 0x10A0, contador en
// 0x1000 y la tecla «+1» (VP 0x1031, ID 4, código 5); el fondo se dibuja aquí.
//
//   node scripts/dwin-demo-package.mjs [salida.jwdwin.json]

import { deflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = process.argv[2] ?? join(ROOT, "tests", "examples", "JW_DWIN", "pantalla-demo", "demo.jwdwin.json");
const W = 800, H = 480;

// PNG RGB sin dependencias: fondo azul oscuro, franja de título y la tecla.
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
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const [r, g, b] = px(x, y);
      const i = y * (w * 3 + 1) + 1 + x * 3;
      raw[i] = r; raw[i + 1] = g; raw[i + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const KEY = { x: 300, y: 330, w: 200, h: 100 };
const inKey = (x, y) => x >= KEY.x && x < KEY.x + KEY.w && y >= KEY.y && y < KEY.y + KEY.h;
const bg16 = png(W, H, (x, y) => {
  if (y < 70) return [0x0b, 0x6b, 0x3a];                        // franja verde
  if (inKey(x, y)) {
    const edge = x < KEY.x + 4 || x >= KEY.x + KEY.w - 4 || y < KEY.y + 4 || y >= KEY.y + KEY.h - 4;
    return edge ? [0xd9, 0xdd, 0xe2] : [0x2f, 0x62, 0xd6];      // tecla
  }
  return [0x12, 0x1a, 0x26];
});
const bg0 = png(W, H, () => [0x12, 0x1a, 0x26]);

const rgb565 = (r, g, b) => ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3);
const control = (o) => ({ name: "", anchor: { x: o.rect.x, y: o.rect.y }, words: 1, decimals: 0, textLength: 0, touchId: null, touchCode: null, ...o });

const pkg = {
  format: "jwdwin-screen/1",
  name: "Demo Basic_RS485",
  exportedAt: "2026-12-14T00:00:00.000Z",
  screen: { width: W, height: H },
  link: { protocol: "modbus", uart: 5, baud: 115200, slaveId: 1 },
  startPage: 0,
  pages: [
    {
      id: 0, name: "Inicio", background: "bg:0",
      controls: [
        control({ id: "0:0", kind: "text_display", name: "Inicio", rect: { x: 100, y: 200, w: 600, h: 48 }, vp: 0x2000, touch: false, words: 8, textLength: 16,
          config: { Text_Length: 16, Encode_Mode: 0, FontX_Dot: 24, FontY_Dot: 48, Font1_Id: 0, Font0_Id: 0, duiqi: 2, Color: rgb565(255, 255, 255) } }),
      ],
    },
    {
      id: 16, name: "Contador", background: "bg:16",
      controls: [
        control({ id: "16:0", kind: "return_key", name: "button", rect: KEY, vp: 0x1031, touch: true, touchId: 4, touchCode: 5,
          config: { Key_Code: 5, VP_Mode: 0, Pic_Next: 0xff00, BaseTouch: false } }),
        control({ id: "16:1", kind: "text_display", name: "message", rect: { x: 40, y: 12, w: 720, h: 48 }, vp: 0x10a0, touch: false, words: 6, textLength: 12,
          config: { Text_Length: 12, Encode_Mode: 0, FontX_Dot: 24, FontY_Dot: 48, Font1_Id: 0, Font0_Id: 0, duiqi: 0, Color: rgb565(255, 255, 255) } }),
        control({ id: "16:3", kind: "text_display", name: "rotuloTecla", rect: { x: 300, y: 356, w: 200, h: 48 }, vp: 0x2010, touch: false, words: 2, textLength: 4,
          config: { Text_Length: 4, Encode_Mode: 0, FontX_Dot: 24, FontY_Dot: 48, Font1_Id: 0, Font0_Id: 0, duiqi: 2, Color: rgb565(255, 255, 255) } }),
        control({ id: "16:2", kind: "data_display", name: "counterValue", rect: { x: 250, y: 150, w: 300, h: 96 }, vp: 0x1000, touch: false,
          config: { VarType: 5, N_Int: 5, N_Dot: 0, FontSize: 48, Lib_Id: 0, Align: 2, Color: rgb565(255, 204, 0), zeroDisplay: 0, String_Uint: "" } }),
      ],
    },
  ],
  // Memoria inicial: el texto de la página 0 en 0x2000 y el rótulo de la tecla en 0x2010.
  config22: (() => {
    const mem = Buffer.alloc(131076);
    Buffer.from("Esperando PLC", "latin1").copy(mem, 0x2000 * 2);
    Buffer.from("+1", "latin1").copy(mem, 0x2010 * 2);
    return mem.toString("base64");
  })(),
  fonts: {},
  images: {
    "bg:0": { mime: "image/png", width: W, height: H, data: bg0.toString("base64") },
    "bg:16": { mime: "image/png", width: W, height: H, data: bg16.toString("base64") },
  },
};
writeFileSync(OUT, JSON.stringify(pkg));
console.log(`${OUT} (${(JSON.stringify(pkg).length / 1024).toFixed(0)} KB)`);
