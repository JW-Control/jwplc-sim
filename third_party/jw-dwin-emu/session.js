// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: MIT
// Generado por scripts/sync-jw-dwin-emu.mjs desde JW DWIN src/emu/session.ts (9376157a9eee). No editar.
// @ts-nocheck
// Esclavo Modbus sobre un enlace: separa las tramas (RTU puro o dentro del sobre USB),
// atiende las del id configurado con la memoria de la pantalla y responde. Informa cada
// trama al monitor del bus y aplica las fallas inyectadas.
import { EnvelopeDemux, wrapEnvelope } from "./envelope.js";
import { Emitter } from "./events.js";
import { RtuParser, answerRequest, parseFrame } from "./modbus.js";
// Si quedaron bytes a medias y no llegó nada en este tiempo, eran basura.
const STALE_MS = 1000;
function span(req) {
    if ("unsupported" in req)
        return {};
    return { address: req.address, count: req.fn === 6 ? 1 : req.count };
}
export class ModbusSession extends Emitter {
    slaveId;
    framing;
    stats = { rxFrames: 0, txFrames: 0, errors: 0, lastFrameAt: null };
    faults;
    link;
    dwin;
    clock;
    schedule;
    rtu = new RtuParser();
    envelope = new EnvelopeDemux();
    unsubscribe;
    lastDataAt = 0;
    requests = 0;
    constructor(options) {
        super();
        this.link = options.link;
        this.dwin = options.dwin;
        this.framing = options.framing;
        this.slaveId = options.slaveId ?? 1;
        this.faults = { ...options.faults };
        this.clock = options.clock ?? (() => Date.now());
        this.schedule = options.schedule ?? ((fn, ms) => void setTimeout(fn, ms));
        this.unsubscribe = this.link.onData((bytes) => this.receive(bytes));
    }
    setFaults(faults) {
        this.faults = { ...faults };
    }
    getFaults() {
        return { ...this.faults };
    }
    /** Texto hacia la tarjeta (consola del modo USB). Cada envío sale entero. */
    sendText(text) {
        if (this.framing !== "envelope")
            throw new Error("La consola solo existe en el enlace USB");
        this.link.write(new TextEncoder().encode(text));
    }
    close() {
        this.unsubscribe();
    }
    receive(bytes) {
        const now = this.clock();
        if (this.framing === "rtu") {
            const stale = this.rtu.pending > 0 && now - this.lastDataAt > STALE_MS ? this.rtu.flush() : [];
            this.lastDataAt = now;
            for (const e of [...stale, ...this.rtu.push(bytes)]) {
                if (e.type === "frame")
                    this.handleFrame(e.frame, now);
                else
                    this.report({ time: now, dir: "rx", kind: "garbage", bytes: e.bytes, error: "Bytes sin trama" }, true);
            }
            return;
        }
        for (const e of this.envelope.push(bytes)) {
            if (e.type === "text") {
                this.emit("text", { time: now, line: e.line });
            }
            else if (e.type === "error") {
                this.report({ time: now, dir: "rx", kind: "error", bytes: e.bytes, error: e.reason === "crc" ? "Sobre con CRC inválido" : "Sobre con largo inválido" }, true);
            }
            else {
                const frame = parseFrame(e.frame);
                if (frame)
                    this.handleFrame(frame, now);
                else
                    this.report({ time: now, dir: "rx", kind: "error", bytes: e.frame, error: "El sobre no trae una trama Modbus conocida" }, true);
            }
        }
    }
    handleFrame(frame, now) {
        this.stats.rxFrames++;
        this.stats.lastFrameAt = now;
        const req = frame.request;
        const mine = req && (frame.id === this.slaveId || frame.id === 0);
        if (!req || !mine) {
            this.report({ time: now, dir: "rx", kind: "other", id: frame.id, fn: frame.fn, bytes: frame.bytes });
            return;
        }
        const where = span(req);
        const base = { id: frame.id, fn: frame.fn, ...where, name: where.address === undefined ? null : this.dwin.controlName(where.address) };
        this.requests++;
        const drop = (this.faults.dropEvery ?? 0) > 0 && this.requests % this.faults.dropEvery === 0;
        if (this.faults.noResponse || drop) {
            this.report({ time: now, dir: "rx", kind: "dropped", ...base, bytes: frame.bytes, error: drop ? "Perdida (falla inyectada)" : "Sin respuesta (falla inyectada)" });
            return;
        }
        this.report({ time: now, dir: "rx", kind: "request", ...base, bytes: frame.bytes });
        const { response, exception } = answerRequest(this.slaveId, req, this.dwin);
        if (frame.id === 0)
            return; // Difusión: se ejecuta sin responder.
        if (this.faults.badCrc)
            response[response.length - 1] ^= 0xff;
        const send = () => {
            this.link.write(this.framing === "envelope" ? wrapEnvelope(response) : response);
            const time = this.clock();
            this.stats.txFrames++;
            this.report({
                time, dir: "tx", kind: "response", ...base, bytes: response, latencyMs: time - now, exception,
                error: exception ? `Excepción ${exception}` : this.faults.badCrc ? "CRC alterado (falla inyectada)" : undefined
            });
        };
        const delay = this.faults.delayMs ?? 0;
        if (delay > 0)
            this.schedule(send, delay);
        else
            send();
    }
    report(event, isError = false) {
        if (isError)
            this.stats.errors++;
        this.emit("bus", event);
    }
}
