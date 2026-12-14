// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: MIT
// Generado por scripts/sync-jw-dwin-emu.mjs desde JW DWIN src/emu/link.ts (9376157a9eee). No editar.
// @ts-nocheck
// Enlace con el firmware: un flujo de bytes en cada sentido. El puerto serie (RS485 o
// USB) vive en el proceso principal de Electron; aquí solo está la interfaz y un par
// en memoria para probar sin puerto. El modo UART nativo de DWIN (5A A5) usará la misma.
class MemoryLink {
    peer = null;
    listeners = new Set();
    closed = false;
    write(bytes) {
        if (this.closed || !this.peer || this.peer.closed)
            return;
        const copy = bytes.slice();
        for (const fn of this.peer.listeners)
            fn(copy);
    }
    onData(listener) {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }
    close() {
        this.closed = true;
        this.listeners.clear();
    }
}
/** Dos extremos conectados: lo que se escribe en uno llega (en el acto) al otro. */
export function createLinkPair() {
    const a = new MemoryLink();
    const b = new MemoryLink();
    a.peer = b;
    b.peer = a;
    return [a, b];
}
