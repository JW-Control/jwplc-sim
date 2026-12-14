// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: MIT
// Generado por scripts/sync-jw-dwin-emu.mjs desde JW DWIN src/emu/display.ts (9376157a9eee). No editar.
// @ts-nocheck
// Lo que muestra cada control de visualización según la memoria VP: el texto de una
// variable numérica o de un texto, su color y el icono de Var Icon / Bit Icon.
const num = (v, fallback = 0) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const s16 = (v) => (v & 0x8000 ? v - 0x10000 : v);
/** Color RGB565 de DGUS a CSS. */
export function rgb565(color) {
    const r = (color >> 11) & 0x1f;
    const g = (color >> 5) & 0x3f;
    const b = color & 0x1f;
    const hex = (v) => v.toString(16).padStart(2, "0");
    return `#${hex((r * 255 + 15) / 31 | 0)}${hex((g * 255 + 31) / 63 | 0)}${hex((b * 255 + 15) / 31 | 0)}`;
}
/** Puntero de descripción (SP) del control, o null si no tiene (FFFF). */
export function descriptionPointer(c) {
    const sp = parseInt(String(c.config.VarDescAddress ?? "FFFF"), 16);
    return Number.isFinite(sp) && sp !== 0xffff ? sp : null;
}
/** Color del texto: el de la configuración, o SP+3 si el control tiene puntero de descripción. */
export function displayColor(memory, c) {
    const sp = descriptionPointer(c);
    return sp !== null ? memory.get(sp + 3) : num(c.config.Color);
}
/** Valor crudo según VarType (0 int16 … 8 double). Los enteros de 64 bits vienen como bigint. */
export function readValue(memory, vp, varType) {
    const w = (i) => memory.get(vp + i);
    const bytes = (n) => memory.bytes(vp, n);
    switch (varType) {
        case 1: return ((w(0) << 16) | w(1)) | 0;
        case 2: return w(0) >> 8;
        case 3: return w(0) & 0xff;
        case 4: return new DataView(bytes(8).buffer).getBigInt64(0);
        case 5: return w(0);
        case 6: return ((w(0) << 16) | w(1)) >>> 0;
        case 7: return new DataView(bytes(4).buffer).getFloat32(0);
        case 8: return new DataView(bytes(8).buffer).getFloat64(0);
        default: return s16(w(0));
    }
}
/**
 * Como la variable numérica de DGUS: N_Dot decimales (los enteros se dividen por 10^N_Dot),
 * solo los N_Int dígitos enteros más bajos, ceros a la izquierda si zeroDisplay, y la unidad.
 */
export function formatNumber(value, config, float = false) {
    const dots = Math.max(0, num(config.N_Dot));
    const ints = Math.max(1, num(config.N_Int, 1));
    let negative;
    let digits;
    if (float) {
        const v = Number(value);
        if (!Number.isFinite(v))
            return String(v);
        negative = v < 0;
        digits = Math.round(Math.abs(v) * 10 ** dots).toString();
    }
    else {
        const v = BigInt(value);
        negative = v < 0n;
        digits = (negative ? -v : v).toString();
    }
    digits = digits.padStart(dots + 1, "0");
    let intPart = digits.slice(0, digits.length - dots);
    const frac = digits.slice(digits.length - dots);
    if (intPart.length > ints)
        intPart = intPart.slice(-ints);
    if (num(config.zeroDisplay) !== 0)
        intPart = intPart.padStart(ints, "0");
    else
        intPart = intPart.replace(/^0+(?=\d)/, "");
    const unit = typeof config.String_Uint === "string" ? config.String_Uint : "";
    return `${negative ? "-" : ""}${intPart}${dots ? `.${frac}` : ""}${unit}`;
}
export function displayNumber(memory, c) {
    if (c.vp === null)
        return "";
    const varType = num(c.config.VarType);
    return formatNumber(readValue(memory, c.vp, varType), c.config, varType === 7 || varType === 8);
}
// Codificaciones de Encode_Mode con los nombres de TextDecoder (WHATWG).
const ENCODINGS = { 0: "windows-1252", 1: "gbk", 2: "gbk", 3: "big5", 4: "shift_jis", 5: "utf-16be" };
/** Texto de un Text Display: Text_Length bytes desde el VP, hasta un 0x00 o 0xFFFF. */
export function displayText(memory, c) {
    if (c.vp === null)
        return "";
    const length = Math.max(0, num(c.config.Text_Length));
    const mode = num(c.config.Encode_Mode) & 63;
    const raw = memory.bytes(c.vp, length);
    let end = raw.length;
    if (mode === 5) {
        for (let i = 0; i + 1 < raw.length; i += 2) {
            if ((raw[i] === 0 && raw[i + 1] === 0) || (raw[i] === 0xff && raw[i + 1] === 0xff)) {
                end = i;
                break;
            }
        }
        end -= end % 2;
    }
    else {
        for (let i = 0; i < raw.length; i++) {
            if (raw[i] === 0 || (raw[i] === 0xff && raw[i + 1] === 0xff)) {
                end = i;
                break;
            }
        }
    }
    return new TextDecoder(ENCODINGS[mode] ?? "windows-1252").decode(raw.subarray(0, end));
}
/** Icono de Var Icon: Icon_Min + (valor - V_Min) dentro del rango; fuera de él no se dibuja. */
export function varIcon(memory, c) {
    const file = typeof c.config.ICOFileName === "string" ? c.config.ICOFileName : "";
    if (!file || c.vp === null)
        return null;
    const v = s16(memory.get(c.vp));
    const min = s16(num(c.config.V_Min) & 0xffff);
    const max = s16(num(c.config.V_Max) & 0xffff);
    if (v < Math.min(min, max) || v > Math.max(min, max))
        return null;
    return { file, id: num(c.config.Icon_Min) + (v - min), dx: 0, dy: 0 };
}
/**
 * Iconos de Bit Icon: uno por cada bit activo de Act_Bit_Set, separados DIS_MOV píxeles
 * (horizontal o vertical según Move_mode). Bit en 1: ICON1S; en 0: ICON0S. Aproximado:
 * no anima entre ICONxS e ICONxE.
 */
export function bitIcons(memory, c) {
    const file = typeof c.config.ICOFileName === "string" ? c.config.ICOFileName : "";
    if (!file || c.vp === null)
        return [];
    const value = memory.get(c.vp);
    const mask = num(c.config.Act_Bit_Set) & 0xffff;
    const step = num(c.config.DIS_MOV);
    const vertical = num(c.config.Move_mode) === 1;
    const out = [];
    for (let bit = 0, k = 0; bit < 16; bit++) {
        if (!(mask & (1 << bit)))
            continue;
        const id = value & (1 << bit) ? num(c.config.ICON1S) : num(c.config.ICON0S);
        out.push({ file, id, dx: vertical ? 0 : k * step, dy: vertical ? k * step : 0 });
        k++;
    }
    return out;
}
const WEEKDAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
/**
 * Texto de un RTC Display: el formato (Y M D H Q S W) con las 4 palabras del reloj en
 * 0x0010 (YY MM DD WW HH MM SS 00). Lo demás se copia tal cual, hasta 16 caracteres.
 */
export function rtcText(rtc, format) {
    const b = (i) => (rtc[i >> 1] >> (i & 1 ? 0 : 8)) & 0xff;
    const two = (n) => String(n).padStart(2, "0");
    const field = {
        Y: String(2000 + b(0)), M: two(b(1)), D: two(b(2)), W: WEEKDAYS[b(3) % 7], H: two(b(4)), Q: two(b(5)), S: two(b(6))
    };
    let out = "";
    for (const ch of format.slice(0, 16)) {
        if (ch === "\0")
            break;
        out += field[ch] ?? ch;
    }
    return out;
}
/** Fracción llena (0–1) de una barra de progreso: el VP (entero con signo) entre V_Min y V_Max. */
export function progressFraction(memory, c) {
    if (c.vp === null)
        return 0;
    const raw = memory.get(c.vp);
    const value = raw >= 0x8000 ? raw - 0x10000 : raw;
    const min = num(c.config.V_Min), max = num(c.config.V_Max);
    if (max <= min)
        return value >= max ? 1 : 0;
    return Math.min(1, Math.max(0, (value - min) / (max - min)));
}
