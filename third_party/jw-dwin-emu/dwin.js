// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: MIT
// Generado por scripts/sync-jw-dwin-emu.mjs desde JW DWIN src/emu/dwin.ts (9376157a9eee). No editar.
// @ts-nocheck
// La pantalla DWIN T5L / DGUS II emulada: memoria VP, página actual, toques activos,
// registros de sistema y lo que hace cada tecla al tocarla. No conoce el enlace:
// el esclavo Modbus (session.ts) o la interfaz llaman a read/write y a las acciones.
import { Emitter } from "./events.js";
import { VpMemory } from "./memory.js";
/** Registros de sistema que usa el firmware. */
export const SYS = {
    /** Reloj: YY MM DD WW HH MM SS 00 (lectura). */
    RTC: 0x0010,
    /** Página actual (lectura). */
    PAGE_NOW: 0x0014,
    /** Cambio de página: {0x5A01, página}. */
    PAGE_SET: 0x0084,
    /** Ajustar el reloj: {0x5AA5, YY MM, DD HH, MM SS}. */
    RTC_SET: 0x009c,
    /** Activar o desactivar un toque: {0x5AA5, página, (ID<<8)|código, estado}. */
    TOUCH_SET: 0x00b0
};
const num = (v, fallback = 0) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const s16 = (v) => (v & 0x8000 ? v - 0x10000 : v);
const touchKey = (page, touchId) => `${page}:${touchId}`;
// Var_Type de la entrada de dato y del VarType numérico: palabras y rango.
const INPUT_TYPES = {
    0: { words: 1, min: -0x8000n, max: 0x7fffn },
    1: { words: 2, min: -0x80000000n, max: 0x7fffffffn },
    2: { words: 1, min: 0n, max: 0xffn, byte: "high" },
    3: { words: 1, min: 0n, max: 0xffn, byte: "low" },
    4: { words: 4, min: -(1n << 63n), max: (1n << 63n) - 1n },
    5: { words: 1, min: 0n, max: 0xffffn },
    6: { words: 2, min: 0n, max: 0xffffffffn }
};
export class DwinEmulator extends Emitter {
    memory = new VpMemory();
    pages = new Map();
    disabled = new Set();
    names = new Map();
    now;
    rtcOffsetMs = 0;
    current;
    constructor(options) {
        super();
        this.now = options.now ?? (() => new Date());
        for (const p of options.pages)
            if (p.inProject)
                this.pages.set(p.id, p);
        // Nombre de cada VP para el monitor del bus (si dos controles comparten VP gana el primero).
        for (const p of [...this.pages.values()].sort((a, b) => a.id - b.id)) {
            for (const c of p.controls) {
                if (c.vp === null || !c.name)
                    continue;
                for (let i = 0; i < Math.max(1, c.words); i++)
                    if (!this.names.has(c.vp + i))
                        this.names.set(c.vp + i, c.name);
            }
        }
        if (options.config22)
            this.memory.load(options.config22);
        this.current = options.startPage ?? 0;
        this.memory.set(SYS.PAGE_NOW, this.current);
    }
    get page() {
        return this.current;
    }
    /** Página del proyecto, o undefined si no está en [IMG]. */
    pageInfo(id = this.current) {
        return this.pages.get(id);
    }
    setPage(page) {
        const previous = this.current;
        this.current = page & 0xffff;
        this.memory.set(SYS.PAGE_NOW, this.current);
        if (previous !== this.current)
            this.emit("page", { page: this.current, previous });
    }
    controlName(vp) {
        return this.names.get(vp) ?? null;
    }
    isTouchEnabled(page, touchId) {
        return touchId === null || !this.disabled.has(touchKey(page, touchId));
    }
    /** Toques desactivados con 0x00B0. */
    disabledTouches() {
        return [...this.disabled].map((k) => {
            const [page, touchId] = k.split(":").map(Number);
            return { page, touchId };
        });
    }
    // --- Registros (lo que ve el maestro Modbus) ---
    read(address, count) {
        if (address < SYS.RTC + 4 && address + count > SYS.RTC)
            this.refreshRtc();
        return this.memory.read(address, count);
    }
    write(address, values) {
        this.memory.write(address, values);
        const covers = (vp) => address <= vp && vp < address + values.length;
        if (covers(SYS.PAGE_SET))
            this.runPageSet();
        if (covers(SYS.TOUCH_SET))
            this.runTouchSet();
        if (covers(SYS.RTC_SET))
            this.runRtcSet();
    }
    runPageSet() {
        const m = this.memory;
        if (m.get(SYS.PAGE_SET) !== 0x5a01)
            return;
        this.setPage(m.get(SYS.PAGE_SET + 1));
        // La pantalla borra el 0x5A al terminar.
        m.set(SYS.PAGE_SET, 0x0001);
    }
    runTouchSet() {
        const m = this.memory;
        if (m.get(SYS.TOUCH_SET) !== 0x5aa5)
            return;
        const page = m.get(SYS.TOUCH_SET + 1);
        const idCode = m.get(SYS.TOUCH_SET + 2);
        const enabled = m.get(SYS.TOUCH_SET + 3) !== 0;
        const touchId = idCode >> 8;
        if (enabled)
            this.disabled.delete(touchKey(page, touchId));
        else
            this.disabled.add(touchKey(page, touchId));
        m.set(SYS.TOUCH_SET, 0);
        this.emit("touch", { page, touchId, code: idCode & 0xff, enabled });
    }
    runRtcSet() {
        const m = this.memory;
        if (m.get(SYS.RTC_SET) !== 0x5aa5)
            return;
        const b = m.bytes(SYS.RTC_SET + 1, 6);
        const target = new Date(2000 + b[0], b[1] - 1, b[2], b[3], b[4], b[5]);
        this.rtcOffsetMs = target.getTime() - this.now().getTime();
        m.set(SYS.RTC_SET, 0);
    }
    refreshRtc() {
        const d = new Date(this.now().getTime() + this.rtcOffsetMs);
        const w = (a, b) => (a << 8) | b;
        this.memory.words.set([
            w(d.getFullYear() % 100, d.getMonth() + 1),
            w(d.getDate(), d.getDay()),
            w(d.getHours(), d.getMinutes()),
            w(d.getSeconds(), 0)
        ], SYS.RTC);
    }
    // --- Acciones de la pantalla (toques de la interfaz) ---
    canTouch(c) {
        return this.isTouchEnabled(this.current, c.touchId);
    }
    nextPage(c) {
        const next = num(c.config.Pic_Next, -1);
        if (next >= 0 && next !== 0xff00)
            this.setPage(next);
    }
    // VP_Mode: 0 palabra, 1 byte alto, 2 byte bajo.
    writeByMode(vp, value, mode) {
        const old = this.memory.get(vp);
        if (mode === 1)
            this.memory.set(vp, ((value & 0xff) << 8) | (old & 0xff));
        else if (mode === 2)
            this.memory.set(vp, (old & 0xff00) | (value & 0xff));
        else
            this.memory.set(vp, value);
    }
    readByMode(vp, mode) {
        const v = this.memory.get(vp);
        return mode === 1 ? v >> 8 : mode === 2 ? v & 0xff : s16(v);
    }
    /** Tecla "Return Key Code" o toque básico. */
    press(c) {
        if (!this.canTouch(c))
            return { ok: false, reason: "disabled" };
        if (c.kind !== "return_key")
            return { ok: false, reason: "unsupported" };
        if (c.config.BaseTouch !== true && c.vp !== null)
            this.writeByMode(c.vp, num(c.config.Key_Code), num(c.config.VP_Mode));
        this.nextPage(c);
        return { ok: true };
    }
    /** Ajuste incremental: suma o resta Adj_Step dentro de [V_Min, V_Max]. */
    increment(c) {
        if (!this.canTouch(c))
            return { ok: false, reason: "disabled" };
        if (c.kind !== "increment" || c.vp === null)
            return { ok: false, reason: "unsupported" };
        const mode = num(c.config.VP_Mode);
        const byte = mode === 1 || mode === 2;
        const min = byte ? num(c.config.V_Min) & 0xff : num(c.config.V_Min);
        const max = byte ? num(c.config.V_Max) & 0xff : num(c.config.V_Max);
        const step = num(c.config.Adj_Step, 1);
        const wrap = num(c.config.Return_Mode) === 1;
        let v = this.readByMode(c.vp, mode) + (num(c.config.Adj_Mode, 1) === 1 ? step : -step);
        if (v > max)
            v = wrap ? min : max;
        if (v < min)
            v = wrap ? max : min;
        this.writeByMode(c.vp, v & 0xffff, mode);
        this.nextPage(c);
        return { ok: true };
    }
    /** Entrada de dato: el valor tal como se escribe en el teclado (con decimales). */
    enterValue(c, value) {
        if (!this.canTouch(c))
            return { ok: false, reason: "disabled" };
        if (c.kind !== "data_input" || c.vp === null)
            return { ok: false, reason: "unsupported" };
        const type = INPUT_TYPES[num(c.config.Var_Type)];
        if (!type || !Number.isFinite(value))
            return { ok: false, reason: "unsupported" };
        const scaled = BigInt(Math.round(value * 10 ** num(c.config.N_Dot)));
        if (scaled < type.min || scaled > type.max)
            return { ok: false, reason: "out_of_range" };
        if (num(c.config.Limits_En) !== 0 && (scaled < BigInt(num(c.config.V_min)) || scaled > BigInt(num(c.config.V_max)))) {
            return { ok: false, reason: "out_of_range" };
        }
        if (type.byte) {
            this.writeByMode(c.vp, Number(scaled), type.byte === "high" ? 1 : 2);
        }
        else {
            const words = [];
            const bits = BigInt.asUintN(type.words * 16, scaled);
            for (let i = type.words - 1; i >= 0; i--)
                words.push(Number((bits >> BigInt(16 * i)) & 0xffffn));
            this.memory.write(c.vp, words);
        }
        if (num(c.config.Return_Set) === 0x5a)
            this.memory.set(num(c.config.Return_VP), num(c.config.Return_DATA));
        this.nextPage(c);
        return { ok: true };
    }
}
