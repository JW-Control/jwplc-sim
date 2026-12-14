// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Pantalla táctil DWIN (scene/devices/dwin.mjs) con el paquete de demostración
// (tests/examples/JW_DWIN/pantalla-demo, scripts/dwin-demo-package.mjs).
// node --test scene/tests/
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { withCrc } from "../modbus.mjs";
import { ms, scene } from "./helpers.mjs";

const DEMO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "tests", "examples", "JW_DWIN", "pantalla-demo");
const AT = { baud: 115200 };

const panel = (params = {}, wiring = ["plc.RS485_A - HMI1.A", "plc.RS485_B - HMI1.B"]) =>
  scene(
    ["plc:jwplc-basic", "PS:power-24vdc", { id: "HMI1", type: "jwsim/dwin-hmi", params: { paquete: "demo.jwdwin.json", ...params } }],
    ["PS.+V1 - plc.24VDC", "PS.-V1 - plc.M0", "PS.+V1 - HMI1.+", "HMI1.- - PS.-V1", ...wiring],
    { baseDir: DEMO },
  );
const read = (start, count, id = 1) => withCrc([id, 3, start >> 8, start & 255, count >> 8, count & 255]);
const write = (start, values, id = 1) =>
  withCrc([id, 16, start >> 8, start & 255, 0, values.length, values.length * 2, ...values.flatMap((v) => [v >> 8, v & 255])]);
const words = (r) => Array.from({ length: r.bytes[2] / 2 }, (_, k) => (r.bytes[3 + 2 * k] << 8) | r.bytes[4 + 2 * k]);
const text = (s, n) => {
  const b = [...Buffer.from(s.padEnd(n, "\0"), "latin1")];
  return Array.from({ length: n / 2 }, (_, k) => (b[2 * k] << 8) | b[2 * k + 1]);
};
const out = (s, id = "HMI1") => s.snapshot().devices.find((d) => d.id === id).outputs;
const view = (s) => JSON.parse(out(s).pantalla[0]);

test("DWIN: arranca en la página 0 con la memoria del paquete, id y velocidad del paquete", () => {
  const s = panel();
  s.advanceTo(ms(1));
  assert.equal(out(s).encendida, true);
  assert.equal(out(s).pagina, 0);
  assert.deepEqual(view(s).items.map((i) => i.text), ["Esperando PLC"]);
  assert.deepEqual(words(s.modbusRequest(read(0x0014, 1), { t: ms(2), ...AT })), [0]);
  // El paquete dice 115200: a 9600 no responde.
  assert.equal(s.modbusRequest(read(0x0014, 1), { t: ms(3), baud: 9600 }), null);
});

test("DWIN: el PLC cambia de página y escribe texto y contador; la vista los muestra", () => {
  const s = panel();
  assert.ok(s.modbusRequest(write(0x0084, [0x5a01, 0x10]), { t: ms(5), ...AT }));
  assert.equal(out(s).pagina, 16);
  assert.deepEqual(words(s.modbusRequest(read(0x0084, 2), { t: ms(6), ...AT })), [0x0001, 0x10], "la pantalla borra el 0x5A");
  s.modbusRequest(write(0x10a0, text("EN LINEA", 12)), { t: ms(7), ...AT });
  s.modbusRequest(write(0x1000, [42]), { t: ms(8), ...AT });
  const v = view(s);
  assert.equal(v.page, 16);
  assert.deepEqual(v.items.map((i) => i.text).sort(), ["+1", "42", "EN LINEA"]);
});

test("DWIN: un toque escribe el código de la tecla; desactivada con 0x00B0 no responde", () => {
  const s = panel();
  s.modbusRequest(write(0x0084, [0x5a01, 0x10]), { t: ms(5), ...AT });
  s.act("HMI1", "toque", "1:16:0", ms(10));
  assert.deepEqual(words(s.modbusRequest(read(0x1031, 1), { t: ms(11), ...AT })), [5]);
  assert.equal(out(s).toques, 1);
  // Toque sobre otra página (ya cambió): no hace nada.
  s.modbusRequest(write(0x1031, [0]), { t: ms(12), ...AT });
  s.act("HMI1", "toque", "2:0:0", ms(13));
  assert.deepEqual(words(s.modbusRequest(read(0x1031, 1), { t: ms(14), ...AT })), [0]);
  // enableTouch(button, 0): ID 4, código 5.
  s.modbusRequest(write(0x00b0, [0x5aa5, 0x10, (4 << 8) | 5, 0]), { t: ms(15), ...AT });
  s.act("HMI1", "toque", "3:16:0", ms(16));
  assert.deepEqual(words(s.modbusRequest(read(0x1031, 1), { t: ms(17), ...AT })), [0]);
  assert.match(out(s).aviso, /desactivada/);
  assert.deepEqual(view(s).disabled, [0]);
});

test("DWIN: sin alimentación no responde y al volver arranca de nuevo", () => {
  const s = panel();
  s.modbusRequest(write(0x0084, [0x5a01, 0x10]), { t: ms(5), ...AT });
  s.inject({ kind: "open", wire: "PS.+V1 HMI1.+" }, ms(10));
  assert.equal(out(s).encendida, false);
  assert.equal(s.modbusRequest(read(0x0014, 1), { t: ms(11), ...AT }), null);
  s.clearFault("open:HMI1.+ PS.+V1", ms(20));
  assert.equal(out(s).encendida, true);
  assert.equal(out(s).pagina, 0, "vuelve a la página inicial");
});

test("DWIN: dirección y velocidad a mano, A/B invertidos y paquete que falta", () => {
  const s = panel({ address: 7, baud: "9600" });
  assert.equal(s.modbusRequest(read(0x0014, 1), { t: ms(2), ...AT }), null);
  assert.deepEqual(words(s.modbusRequest(read(0x0014, 1, 7), { t: ms(3), baud: 9600 })), [0]);
  const inv = panel({}, ["plc.RS485_A - HMI1.B", "plc.RS485_B - HMI1.A"]);
  assert.equal(inv.modbusRequest(read(0x0014, 1), { t: ms(2), ...AT }), null);
  const none = panel({ paquete: "no-existe.jwdwin.json" });
  none.advanceTo(ms(1));
  assert.match(out(none).problema, /Paquete de pantalla/);
  assert.equal(out(none).encendida, false);
  assert.equal(none.modbusRequest(read(0x0014, 1), { t: ms(2), ...AT }), null);
});
