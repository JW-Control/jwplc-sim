// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: MIT
// Generado por scripts/sync-jw-dwin-emu.mjs desde JW DWIN src/emu/events.ts (9376157a9eee). No editar.
// @ts-nocheck
// Avisos mínimos sin depender de Node ni del DOM.
export class Emitter {
    listeners = {};
    /** Devuelve la función para dejar de escuchar. */
    on(name, fn) {
        (this.listeners[name] ??= new Set()).add(fn);
        return () => this.listeners[name]?.delete(fn);
    }
    emit(name, event) {
        for (const fn of this.listeners[name] ?? [])
            fn(event);
    }
}
