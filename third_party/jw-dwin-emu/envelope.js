// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: MIT
// Generado por scripts/sync-jw-dwin-emu.mjs desde JW DWIN src/emu/envelope.ts (9376157a9eee). No editar.
// @ts-nocheck
// Sobre para llevar Modbus por el USB de la tarjeta, que también lleva texto de depuración:
//
//   1B 4A 57 LEN <trama RTU completa con su CRC>      (ESC 'J' 'W', LEN = 4..255)
//
// Vale en los dos sentidos. Todo byte fuera de un sobre es texto del firmware. Un sobre
// con largo o CRC inválido se descarta, se informa y se sigue leyendo como texto.
import { crcOk } from "./crc.js";
export const ENVELOPE_MAGIC = [0x1b, 0x4a, 0x57];
export const ENVELOPE_MIN = 4;
export const ENVELOPE_MAX = 255;
export function wrapEnvelope(frame) {
    if (frame.length < ENVELOPE_MIN || frame.length > ENVELOPE_MAX)
        throw new Error(`Trama de ${frame.length} bytes: el sobre admite de ${ENVELOPE_MIN} a ${ENVELOPE_MAX}`);
    const out = new Uint8Array(frame.length + 4);
    out.set(ENVELOPE_MAGIC);
    out[3] = frame.length;
    out.set(frame, 4);
    return out;
}
const decoder = new TextDecoder("utf-8");
/** Separa los sobres del texto, que se entrega por líneas. */
export class EnvelopeDemux {
    buf = new Uint8Array(0);
    line = [];
    push(chunk) {
        const merged = new Uint8Array(this.buf.length + chunk.length);
        merged.set(this.buf);
        merged.set(chunk, this.buf.length);
        let buf = merged;
        const events = [];
        const text = (b) => {
            if (b === 0x0a) {
                events.push({ type: "text", line: decoder.decode(Uint8Array.from(this.line)).replace(/\r$/, "") });
                this.line = [];
            }
            else {
                this.line.push(b);
            }
        };
        while (buf.length) {
            if (buf[0] !== ENVELOPE_MAGIC[0]) {
                text(buf[0]);
                buf = buf.subarray(1);
                continue;
            }
            // Un ESC: puede ser el inicio de un sobre partido entre lecturas.
            const head = Math.min(buf.length, 3);
            let magic = true;
            for (let i = 1; i < head; i++)
                if (buf[i] !== ENVELOPE_MAGIC[i])
                    magic = false;
            if (!magic) {
                text(buf[0]);
                buf = buf.subarray(1);
                continue;
            }
            if (buf.length < 4)
                break;
            const len = buf[3];
            if (len < ENVELOPE_MIN) {
                events.push({ type: "error", reason: "length", bytes: buf.slice(0, 4) });
                buf = buf.subarray(4);
                continue;
            }
            if (buf.length < 4 + len)
                break;
            const frame = buf.slice(4, 4 + len);
            events.push(crcOk(frame) ? { type: "frame", frame } : { type: "error", reason: "crc", bytes: buf.slice(0, 4 + len) });
            buf = buf.subarray(4 + len);
        }
        this.buf = buf.slice();
        return events;
    }
    /** Texto de la línea en curso, todavía sin salto de línea. */
    get partialLine() {
        return decoder.decode(Uint8Array.from(this.line));
    }
}
