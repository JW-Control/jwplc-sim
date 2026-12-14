// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: MIT
// Generado por scripts/sync-jw-dwin-emu.mjs desde JW DWIN src/emu/crc.ts (9376157a9eee). No editar.
// @ts-nocheck
// CRC-16 de Modbus RTU (polinomio 0xA001 reflejado, inicio 0xFFFF). En la trama va
// el byte bajo primero.
const TABLE = (() => {
    const t = new Uint16Array(256);
    for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++)
            c = c & 1 ? (c >>> 1) ^ 0xa001 : c >>> 1;
        t[i] = c;
    }
    return t;
})();
export function crc16(data, start = 0, end = data.length) {
    let crc = 0xffff;
    for (let i = start; i < end; i++)
        crc = (crc >>> 8) ^ TABLE[(crc ^ data[i]) & 0xff];
    return crc;
}
/** La trama con su CRC agregado al final. */
export function withCrc(body) {
    const out = new Uint8Array(body.length + 2);
    out.set(body);
    const crc = crc16(body);
    out[body.length] = crc & 0xff;
    out[body.length + 1] = crc >>> 8;
    return out;
}
/** Los últimos dos bytes de data[start, end) son el CRC de lo anterior. */
export function crcOk(data, start = 0, end = data.length) {
    if (end - start < 4)
        return false;
    const crc = crc16(data, start, end - 2);
    return data[end - 2] === (crc & 0xff) && data[end - 1] === crc >>> 8;
}
