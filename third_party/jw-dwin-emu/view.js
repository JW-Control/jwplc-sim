// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: MIT
// Generado por scripts/sync-jw-dwin-emu.mjs desde JW DWIN src/emu/view.ts (9376157a9eee). No editar.
// @ts-nocheck
// Lo que muestra la página actual (valores de los controles de visualización leídos de la
// memoria VP), los toques sobre ella y cómo dibujarla en un lienzo 2D. Sin DOM: el lienzo
// es una interfaz mínima que cumple CanvasRenderingContext2D, así lo usan jwplc-sim (su
// vista 2D y 3D) y cualquier otra interfaz.
import { bitIcons, displayColor, displayNumber, displayText, progressFraction, rgb565, rtcText, varIcon } from "./display.js";
import { SYS } from "./dwin.js";
import { font0Glyph, glyphAdvance } from "./font0.js";
import { backgroundKey, iconKey } from "./package.js";
const num = (v, fallback = 0) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
/** Valores de la página actual. */
export function screenView(dwin) {
    const page = dwin.pageInfo();
    const view = { page: dwin.page, known: !!page, items: [], disabled: [], clock: false };
    if (!page)
        return view;
    const memory = dwin.memory;
    page.controls.forEach((c, i) => {
        if (c.touch) {
            if (!dwin.isTouchEnabled(dwin.page, c.touchId))
                view.disabled.push(i);
            return;
        }
        switch (c.kind) {
            case "data_display":
                view.items.push({ i, text: displayNumber(memory, c), color: displayColor(memory, c) });
                break;
            case "text_display":
                view.items.push({ i, text: displayText(memory, c), color: displayColor(memory, c) });
                break;
            case "rtc_display":
                view.clock = true;
                view.items.push({ i, text: rtcText(dwin.read(SYS.RTC, 4), String(c.config.String_Uint ?? "")), color: num(c.config.Color) });
                break;
            case "progress_bar":
                view.items.push({ i, fill: progressFraction(memory, c) });
                break;
            case "var_icon": {
                const ref = varIcon(memory, c);
                view.items.push({ i, icons: ref ? [[iconKey(ref.file, ref.id), 0, 0]] : [] });
                break;
            }
            case "bit_icon":
                view.items.push({ i, icons: bitIcons(memory, c).map((r) => [iconKey(r.file, r.id), r.dx, r.dy]) });
                break;
            default:
                break;
        }
    });
    return view;
}
/** Índice del control táctil en (x, y) de la pantalla, o -1. El primero de la lista queda encima. */
export function touchAt(page, x, y) {
    if (!page)
        return -1;
    return page.controls.findIndex((c) => c.touch && x >= c.rect.x && x < c.rect.x + c.rect.w && y >= c.rect.y && y < c.rect.y + c.rect.h);
}
/**
 * Lo que hace la pantalla al tocar un control: Return Key Code y ajuste incremental se
 * ejecutan; la entrada de dato necesita el valor del teclado (sin él: needs_value).
 */
export function touchControl(dwin, c, value) {
    if (!dwin.isTouchEnabled(dwin.page, c.touchId))
        return { ok: false, reason: "disabled" };
    if (c.kind === "return_key")
        return dwin.press(c);
    if (c.kind === "increment")
        return dwin.increment(c);
    if (c.kind === "data_input")
        return value === undefined ? { ok: false, reason: "needs_value" } : dwin.enterValue(c, value);
    return { ok: false, reason: "unsupported" };
}
/** El ajuste incremental repite mientras se mantiene presionado (Key_Mode 1). */
export const repeatsWhileHeld = (c) => c.kind === "increment" && num(c.config.Key_Mode) === 1;
const glyphCache = new WeakMap();
function glyph(font, width, code) {
    let cache = glyphCache.get(font);
    if (!cache)
        glyphCache.set(font, (cache = new Map()));
    const key = width * 256 + (code < 128 ? code : 0x3f);
    let g = cache.get(key);
    if (!g)
        cache.set(key, (g = font0Glyph(font, width, code < 128 ? code : 0x3f)));
    return g;
}
function textStyle(c) {
    if (c.kind === "text_display") {
        const h = num(c.config.FontY_Dot, 16);
        const w = num(c.config.FontX_Dot, h);
        // Codificaciones 1–4: ASCII con Font0 y medio ancho; 0 (8 bits) y 5: Font1 a ancho completo.
        const mode = num(c.config.Encode_Mode) & 63;
        const twoByte = mode >= 1 && mode <= 4;
        const charWidth = twoByte ? w / 2 : w;
        return {
            charWidth, height: h, align: num(c.config.duiqi), vAlign: num(c.config.verticalDuiqi), adjust: c.config.IsAdjust === true,
            spacing: num(c.config.Hor_Dis), lineSpacing: num(c.config.Ver_Dis) + Math.max(0, h - 2 * Math.round(charWidth)), wrap: true,
            fontId: num(twoByte ? c.config.Font0_Id : c.config.Font1_Id)
        };
    }
    // Variable numérica y reloj: Font size es el ancho del carácter; el alto, el doble.
    const size = num(c.config.FontSize, 16);
    return { charWidth: size, height: size * 2, align: c.kind === "data_display" ? num(c.config.Align) : 0, vAlign: 0, adjust: false, spacing: 0, lineSpacing: 0, wrap: false, fontId: num(c.config.Lib_Id) };
}
/** Texto con la fuente 0# píxel por píxel (por tramos horizontales). */
function bitmapText(ctx, font, text, rect, s, color) {
    const g = (code) => glyph(font, s.charWidth, code);
    const cellH = g(0x41).height;
    const advance = (code) => (s.adjust ? glyphAdvance(g(code), code) : g(code).width) + s.spacing;
    const lines = [];
    for (const raw of text.split(/\r?\n/)) {
        let line = [];
        let width = 0;
        for (const ch of raw) {
            const code = ch.charCodeAt(0);
            const a = advance(code);
            if (s.wrap && line.length && width + a - s.spacing > rect.w) {
                lines.push(line);
                line = [];
                width = 0;
            }
            line.push(code);
            width += a;
        }
        lines.push(line);
    }
    const lineH = cellH + s.lineSpacing;
    const totalH = lines.length * lineH - s.lineSpacing;
    let y = s.vAlign === 1 ? Math.floor((rect.h - totalH) / 2) : s.vAlign === 2 ? rect.h - totalH : 0;
    ctx.fillStyle = color;
    for (const line of lines) {
        const lineW = line.reduce((n, code) => n + advance(code), 0) - (line.length ? s.spacing : 0);
        let x = s.align === 1 ? rect.w - lineW : s.align === 2 ? Math.floor((rect.w - lineW) / 2) : 0;
        for (const code of line) {
            const gl = g(code);
            let offset = 0;
            if (s.adjust && code !== 0x20) {
                offset = gl.width;
                for (let yy = 0; yy < gl.height; yy++)
                    for (let xx = 0; xx < offset; xx++)
                        if (gl.pixels[yy * gl.width + xx])
                            offset = xx;
            }
            for (let yy = 0; yy < gl.height; yy++) {
                const py = y + yy;
                if (py < 0 || py >= rect.h)
                    continue;
                let run = -1;
                for (let xx = 0; xx <= gl.width; xx++) {
                    const on = xx < gl.width && gl.pixels[yy * gl.width + xx] === 1;
                    if (on && run < 0)
                        run = xx;
                    if (!on && run >= 0) {
                        const x0 = Math.max(0, x + run - offset), x1 = Math.min(rect.w, x + xx - offset);
                        if (x1 > x0)
                            ctx.fillRect(rect.x + x0, rect.y + py, x1 - x0, 1);
                        run = -1;
                    }
                }
            }
            x += advance(code);
        }
        y += lineH;
    }
}
/** Sin la fuente 0#: una fuente monoespaciada del sistema en la celda del carácter. */
function systemText(ctx, text, rect, s, color) {
    const h = Math.max(4, s.height);
    ctx.font = `${Math.round(h * 0.9)}px monospace`;
    ctx.textBaseline = "top";
    ctx.fillStyle = color;
    const lines = text.split(/\r?\n/);
    let y = rect.y;
    for (const line of lines) {
        const w = Math.min(rect.w, line.length * s.charWidth);
        const x = s.align === 1 ? rect.x + rect.w - w : s.align === 2 ? rect.x + (rect.w - w) / 2 : rect.x;
        ctx.textAlign = "left";
        ctx.fillText(line, x, y + h * 0.05, Math.max(1, w));
        y += h + s.lineSpacing;
    }
}
/** Dibuja la página de la vista en el lienzo, a escala 1 (el llamador escala). */
export function paintScreen(ctx, page, view, size, res, opts = {}) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, size.width, size.height);
    ctx.clip();
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, size.width, size.height);
    if (!page || !view.known) {
        ctx.fillStyle = "#e5534b";
        ctx.font = `${Math.round(size.height / 18)}px sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(`La página ${view.page} no está en el proyecto`, size.width / 2, size.height / 2);
        ctx.restore();
        return;
    }
    const bg = res.image(backgroundKey(page.id));
    if (bg)
        ctx.drawImage(bg, 0, 0, size.width, size.height);
    // Como en DGUS, el último de la lista se dibuja primero (el primero queda encima).
    const items = new Map(view.items.map((it) => [it.i, it]));
    for (let i = page.controls.length - 1; i >= 0; i--) {
        const c = page.controls[i];
        const it = items.get(i);
        if (!it || c.touch)
            continue;
        if (it.text !== undefined) {
            const s = textStyle(c);
            const color = rgb565(it.color ?? 0);
            const font = res.fonts.get(s.fontId);
            if (font)
                bitmapText(ctx, font, it.text, c.rect, s, color);
            else
                systemText(ctx, it.text, c.rect, s, color);
        }
        else if (it.icons) {
            for (const [key, dx, dy] of it.icons) {
                const img = res.image(key);
                if (img)
                    ctx.drawImage(img, c.anchor.x + dx, c.anchor.y + dy);
            }
        }
        else if (it.fill !== undefined) {
            const { x, y, w, h } = c.rect;
            if (c.config.IsFillBack === true) {
                ctx.fillStyle = rgb565(num(c.config.BackColor));
                ctx.fillRect(x, y, w, h);
            }
            ctx.fillStyle = rgb565(num(c.config.ForeColor));
            const f = it.fill;
            const dir = num(c.config.Orientation);
            if (dir === 2)
                ctx.fillRect(x, y + h * (1 - f), w, h * f);
            else if (dir === 3)
                ctx.fillRect(x, y, w, h * f);
            else if (dir === 1)
                ctx.fillRect(x + w * (1 - f), y, w * f, h);
            else
                ctx.fillRect(x, y, w * f, h);
            if (c.config.IsShowBorder === true && ctx.strokeRect) {
                ctx.strokeStyle = rgb565(num(c.config.BorderColor));
                ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
            }
        }
    }
    const disabled = new Set(view.disabled);
    page.controls.forEach((c, i) => {
        if (!c.touch)
            return;
        const { x, y, w, h } = c.rect;
        if (opts.pressed === i) {
            ctx.fillStyle = "rgba(255,255,255,0.28)";
            ctx.fillRect(x, y, w, h);
        }
        if (opts.showTouch) {
            ctx.fillStyle = disabled.has(i) ? "rgba(229,83,75,0.30)" : "rgba(47,129,247,0.22)";
            ctx.fillRect(x, y, w, h);
        }
    });
    ctx.restore();
}
