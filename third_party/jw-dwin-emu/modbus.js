// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: MIT
// Generado por scripts/sync-jw-dwin-emu.mjs desde JW DWIN src/emu/modbus.ts (9376157a9eee). No editar.
// @ts-nocheck
// Modbus RTU para el emulador: separar tramas de un flujo de bytes sin depender de
// silencios (un adaptador USB-RS485 junta bytes), decodificar pedidos y armar las
// respuestas del esclavo. Escrito desde cero para este repositorio (MIT).
//
// El largo de una trama sale de su código de función (y del contador de bytes cuando
// lo tiene); el CRC confirma. Lo que no forma trama se descarta como basura.
import { crcOk, withCrc } from "./crc.js";
export const MAX_READ = 125;
export const MAX_WRITE = 123;
export const EXCEPTION = { illegalFunction: 1, illegalAddress: 2, illegalValue: 3 };
// Largos posibles de una trama que empieza en buf[o]; null si falta leer el contador de bytes.
function candidates(buf, o, n) {
    const fn = buf[o + 1];
    const at = (i) => (o + i < n ? buf[o + i] : null);
    const counted = (i, extra) => {
        const c = at(i);
        return c === null ? null : extra + c;
    };
    switch (fn) {
        case 1:
        case 2:
        case 3:
        case 4:
            return [{ len: 8, role: "request" }, { len: counted(2, 5), role: "response" }];
        case 5:
        case 6:
            return [{ len: 8, role: "request" }];
        case 15:
        case 16:
            return [{ len: 8, role: "response" }, { len: counted(6, 9), role: "request" }];
        default:
            if (fn & 0x80 && [1, 2, 3, 4, 5, 6, 15, 16].includes(fn & 0x7f))
                return [{ len: 5, role: "response" }];
            return [];
    }
}
function matchAt(buf, o, n) {
    if (buf[o] > 247)
        return { status: "invalid" };
    if (n - o < 2)
        return { status: "wait" };
    let wait = false;
    for (const c of candidates(buf, o, n)) {
        if (c.len === null || o + c.len > n) {
            wait = true;
            continue;
        }
        if (crcOk(buf, o, o + c.len))
            return { status: "frame", len: c.len, role: c.role };
    }
    return wait ? { status: "wait" } : { status: "invalid" };
}
const u16 = (b, i) => (b[i] << 8) | b[i + 1];
export function decodeRequest(bytes) {
    const fn = bytes[1];
    switch (fn) {
        case 3: return { fn, address: u16(bytes, 2), count: u16(bytes, 4) };
        case 6: return { fn, address: u16(bytes, 2), value: u16(bytes, 4) };
        case 16: {
            const values = [];
            for (let i = 7; i + 1 < bytes.length - 2; i += 2)
                values.push(u16(bytes, i));
            return { fn, address: u16(bytes, 2), count: u16(bytes, 4), values };
        }
        default: return { fn, unsupported: true };
    }
}
function toFrame(bytes, role) {
    const frame = { id: bytes[0], fn: bytes[1], bytes, role };
    if (role === "request")
        frame.request = decodeRequest(bytes);
    return frame;
}
/** Una trama aislada (por ejemplo, la de un sobre USB): el largo ya es conocido. */
export function parseFrame(bytes) {
    if (!crcOk(bytes))
        return null;
    const n = bytes.length;
    const match = candidates(bytes, 0, n).find((c) => c.len === n);
    return match ? toFrame(bytes, match.role) : null;
}
/** Separa tramas de un flujo de bytes que llega en pedazos arbitrarios. */
export class RtuParser {
    buf = new Uint8Array(0);
    static MAX_PENDING = 600;
    push(chunk) {
        const merged = new Uint8Array(this.buf.length + chunk.length);
        merged.set(this.buf);
        merged.set(chunk, this.buf.length);
        let buf = merged;
        const events = [];
        let garbage = [];
        const flushGarbage = () => {
            if (garbage.length)
                events.push({ type: "garbage", bytes: Uint8Array.from(garbage) });
            garbage = [];
        };
        const emit = (start, m) => {
            for (let i = 0; i < start; i++)
                garbage.push(buf[i]);
            flushGarbage();
            events.push({ type: "frame", frame: toFrame(buf.slice(start, start + m.len), m.role) });
            buf = buf.subarray(start + m.len);
        };
        while (buf.length) {
            const m = buf.length > RtuParser.MAX_PENDING ? { status: "invalid" } : matchAt(buf, 0, buf.length);
            if (m.status === "frame") {
                emit(0, m);
                continue;
            }
            if (m.status === "invalid") {
                garbage.push(buf[0]);
                buf = buf.subarray(1);
                continue;
            }
            // Espera más bytes, salvo que más adelante ya haya una trama completa: entonces
            // lo de antes era basura con un largo falso.
            let found = false;
            for (let i = 1; i + 4 <= buf.length; i++) {
                const later = matchAt(buf, i, buf.length);
                if (later.status === "frame") {
                    emit(i, later);
                    found = true;
                    break;
                }
            }
            if (!found)
                break;
        }
        flushGarbage();
        this.buf = buf.slice();
        return events;
    }
    /** Bytes guardados esperando el resto de una trama. */
    get pending() {
        return this.buf.length;
    }
    /** Descarta lo pendiente (por ejemplo, tras un rato sin datos) y lo devuelve como basura. */
    flush() {
        const bytes = this.buf;
        this.buf = new Uint8Array(0);
        return bytes.length ? [{ type: "garbage", bytes }] : [];
    }
}
function frame(...parts) {
    return withCrc(Uint8Array.from(parts));
}
const hi = (v) => (v >> 8) & 0xff;
const lo = (v) => v & 0xff;
export function exceptionResponse(id, fn, code) {
    return frame(id, (fn | 0x80) & 0xff, code);
}
/**
 * Ejecuta el pedido sobre la memoria y arma la respuesta. Las excepciones siguen la
 * especificación: 01 función, 02 dirección fuera de rango, 03 cantidad inválida.
 */
export function answerRequest(id, req, target) {
    const fail = (code) => ({ response: exceptionResponse(id, req.fn, code), exception: code });
    if ("unsupported" in req)
        return fail(EXCEPTION.illegalFunction);
    switch (req.fn) {
        case 3: {
            if (req.count < 1 || req.count > MAX_READ)
                return fail(EXCEPTION.illegalValue);
            if (req.address + req.count > 0x10000)
                return fail(EXCEPTION.illegalAddress);
            const values = target.read(req.address, req.count);
            return { response: frame(id, 3, values.length * 2, ...values.flatMap((v) => [hi(v), lo(v)])) };
        }
        case 6:
            target.write(req.address, [req.value]);
            return { response: frame(id, 6, hi(req.address), lo(req.address), hi(req.value), lo(req.value)) };
        case 16: {
            if (req.count < 1 || req.count > MAX_WRITE || req.values.length !== req.count)
                return fail(EXCEPTION.illegalValue);
            if (req.address + req.count > 0x10000)
                return fail(EXCEPTION.illegalAddress);
            target.write(req.address, req.values);
            return { response: frame(id, 16, hi(req.address), lo(req.address), hi(req.count), lo(req.count)) };
        }
    }
}
// --- Pedidos del maestro (pruebas, enlace en memoria y otros simuladores) ---
export function encodeRead(id, address, count) {
    return frame(id, 3, hi(address), lo(address), hi(count), lo(count));
}
export function encodeWriteSingle(id, address, value) {
    return frame(id, 6, hi(address), lo(address), hi(value), lo(value));
}
export function encodeWriteMultiple(id, address, values) {
    return frame(id, 16, hi(address), lo(address), hi(values.length), lo(values.length), values.length * 2, ...values.flatMap((v) => [hi(v), lo(v)]));
}
/** Valores de una respuesta a la función 03. */
export function decodeReadResponse(bytes) {
    const values = [];
    for (let i = 0; i < bytes[2]; i += 2)
        values.push(u16(bytes, 3 + i));
    return values;
}
