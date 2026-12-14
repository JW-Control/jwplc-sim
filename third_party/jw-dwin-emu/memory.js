// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: MIT
// Generado por scripts/sync-jw-dwin-emu.mjs desde JW DWIN src/emu/memory.ts (9376157a9eee). No editar.
// @ts-nocheck
// Memoria VP de la pantalla: 65536 palabras de 16 bits.
import { Emitter } from "./events.js";
export const VP_WORDS = 0x10000;
export class VpMemory extends Emitter {
    words = new Uint16Array(VP_WORDS);
    /**
     * Valores iniciales de DWIN_SET/22_Config.bin: VP n en el byte 2n, big endian
     * (el archivo trae 4 bytes más que la memoria; se ignoran).
     */
    load(config22) {
        const n = Math.min(VP_WORDS, Math.floor(config22.length / 2));
        for (let i = 0; i < n; i++)
            this.words[i] = (config22[2 * i] << 8) | config22[2 * i + 1];
        this.words.fill(0, n);
        this.emit("change", { start: 0, count: VP_WORDS });
    }
    read(start, count) {
        return Array.from(this.words.subarray(start, start + count));
    }
    get(vp) {
        return this.words[vp & 0xffff];
    }
    write(start, values) {
        const count = Math.min(values.length, VP_WORDS - start);
        for (let i = 0; i < count; i++)
            this.words[start + i] = values[i] & 0xffff;
        if (count > 0)
            this.emit("change", { start, count });
    }
    set(vp, value) {
        this.write(vp & 0xffff, [value]);
    }
    /** Bytes desde un VP, en el orden de la pantalla (byte alto primero). */
    bytes(start, length) {
        const out = new Uint8Array(length);
        for (let i = 0; i < length; i++) {
            const w = this.words[(start + (i >> 1)) & 0xffff];
            out[i] = i & 1 ? w & 0xff : w >> 8;
        }
        return out;
    }
}
