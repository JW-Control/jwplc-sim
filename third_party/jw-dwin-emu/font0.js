// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: MIT
// Generado por scripts/sync-jw-dwin-emu.mjs desde JW DWIN src/emu/font0.ts (9376157a9eee). No editar.
// @ts-nocheck
// Fuente ASCII "0#" de DWIN (0_DWIN_ASC.HZK y las que arma el generador de DGUS): los 128
// caracteres ASCII en cada ancho de 4 a 64 px, con alto de 2 × ancho. Por ancho, los 128
// glifos seguidos; cada glifo, fila por fila, ceil(ancho/8) bytes por fila, el bit más alto
// a la izquierda. 3 082 752 bytes en total.
export const FONT0_MIN = 4;
export const FONT0_MAX = 64;
const CHARS = 128;
const rowBytes = (w) => Math.ceil(w / 8);
const glyphBytes = (w) => rowBytes(w) * 2 * w;
/** Dónde empieza el bloque de un ancho. */
function blockOffset(w) {
    let at = 0;
    for (let x = FONT0_MIN; x < w; x++)
        at += glyphBytes(x) * CHARS;
    return at;
}
export const FONT0_SIZE = blockOffset(FONT0_MAX + 1);
/** El archivo tiene el tamaño de una fuente 0#. */
export function isFont0(buf) {
    return buf.length === FONT0_SIZE;
}
/** Ancho disponible más cercano (DGUS acota a 4–64). */
export function font0Width(w) {
    return Math.min(FONT0_MAX, Math.max(FONT0_MIN, Math.round(w)));
}
export function font0Glyph(buf, width, code) {
    const w = font0Width(width);
    const h = 2 * w;
    const pixels = new Uint8Array(w * h);
    if (code < 0 || code >= CHARS || !isFont0(buf))
        return { width: w, height: h, pixels };
    const rb = rowBytes(w);
    const at = blockOffset(w) + code * glyphBytes(w);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            if (buf[at + y * rb + (x >> 3)] & (0x80 >> (x & 7)))
                pixels[y * w + x] = 1;
        }
    }
    return { width: w, height: h, pixels };
}
/**
 * Arma una fuente 0# completa. `glyph(width, code)` devuelve los píxeles de ese carácter en
 * una celda de width × 2·width (o null para dejarlo vacío).
 */
export function buildFont0(glyph) {
    const out = new Uint8Array(FONT0_SIZE);
    for (let w = FONT0_MIN; w <= FONT0_MAX; w++) {
        const rb = rowBytes(w);
        const base = blockOffset(w);
        for (let code = 0; code < CHARS; code++) {
            const pixels = glyph(w, code);
            if (!pixels)
                continue;
            const at = base + code * glyphBytes(w);
            for (let y = 0; y < 2 * w; y++) {
                for (let x = 0; x < w; x++) {
                    if (pixels[y * w + x])
                        out[at + y * rb + (x >> 3)] |= 0x80 >> (x & 7);
                }
            }
        }
    }
    return out;
}
/**
 * Ancho real de un glifo (columnas usadas + 1 de separación), para "Ajustar espaciado"
 * (IsAdjust): DGUS recorta el espacio sobrante de cada carácter. El espacio ocupa media celda.
 */
export function glyphAdvance(g, code) {
    if (code === 0x20)
        return Math.max(1, g.width >> 1);
    let last = -1;
    let first = g.width;
    for (let y = 0; y < g.height; y++) {
        for (let x = 0; x < g.width; x++) {
            if (!g.pixels[y * g.width + x])
                continue;
            if (x > last)
                last = x;
            if (x < first)
                first = x;
        }
    }
    return last < 0 ? Math.max(1, g.width >> 1) : last - first + 2;
}
