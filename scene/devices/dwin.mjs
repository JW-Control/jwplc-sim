// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// @ts-check
// Pantalla táctil DWIN (T5L / DGUS II) como esclava Modbus RTU en el bus RS-485
// de la placa. Emula la pantalla con el núcleo de JW DWIN
// (third_party/jw-dwin-emu, scripts/sync-jw-dwin-emu.mjs): memoria VP,
// registros de sistema (página 0x0014 / 0x0084, toques 0x00B0, reloj) y lo que
// hace cada tecla al tocarla.
//
// Las páginas salen de un paquete de pantalla (formato jwdwin-screen/1) que
// exporta JW DWIN («Exportar para JWPLC Sim»). El paquete es un archivo del
// usuario: la escena guarda su ruta, absoluta o relativa a la carpeta del
// proyecto, y no lo copia.
//
// La vista (página actual y valores de sus controles) sale en la salida
// `pantalla` como una lista de un texto JSON: las listas no entran al registro
// de eventos de la escena. Los toques llegan por la acción `toque`
// ("<n>:<página>:<índice>[:<valor>]", un n distinto por cada toque).

import { DwinEmulator, packageConfig22, packagePages, parseScreenPackage, screenView, touchControl } from "../../third_party/jw-dwin-emu/index.js";

const BAUDS = ["Del paquete", "9600", "19200", "38400", "57600", "115200"];
const SIZES = ["4.3", "5", "7", "10.1"];

/** @type {Map<string, { mtimeMs: number, pkg: any, pages: any[], config22: Uint8Array | undefined }>} */
const cache = new Map();

// fs y path de Node sin importarlos: el chequeo del contrato (gate G7) corre
// sin los tipos de Node, y la biblioteca de equipos no debe romper fuera de él.
const nodeModule = (name) => /** @type {any} */ (globalThis).process?.getBuiltinModule?.(name);

/** Ruta del paquete: absoluta, o relativa a la carpeta del proyecto. */
export function packagePath(file, baseDir) {
  const f = String(file ?? "").trim();
  if (!f) return "";
  const path = nodeModule("node:path");
  if (!path) return f;
  return path.isAbsolute(f) ? f : path.resolve(baseDir ?? /** @type {any} */ (globalThis).process.cwd(), f);
}

/**
 * Paquete de pantalla leído (se recuerda mientras no cambie el archivo).
 * @param {string} path
 */
export function loadScreenPackage(path) {
  const fs = nodeModule("node:fs");
  if (!fs) throw new Error("no se puede leer el paquete fuera de Node");
  const st = fs.statSync(path);
  const hit = cache.get(path);
  if (hit && hit.mtimeMs === st.mtimeMs) return hit;
  const pkg = parseScreenPackage(fs.readFileSync(path, "utf8"));
  const entry = { mtimeMs: st.mtimeMs, pkg, pages: packagePages(pkg), config22: packageConfig22(pkg) };
  cache.set(path, entry);
  return entry;
}

/** Fecha y hora de arranque del reloj de la pantalla ("" = la de la PC al iniciar). */
function clockBase(text) {
  const s = String(text ?? "").trim();
  if (!s) return Date.now();
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? Date.now() : d.getTime();
}

/** @type {import("../../sdk/jwsim-device.js").DeviceDefinition} */
export const dwinHmi = {
  type: "jwsim/dwin-hmi",
  version: "1.0.0",
  name: "Pantalla táctil DWIN",
  category: "Controladores",
  description:
    "Pantalla táctil DWIN T5L (DGUS II) con RS-485, para la puerta del tablero. Es esclava Modbus RTU como con el DWIN OS de Modbus: dirección Modbus = VP, funciones 03 (hasta 125 registros), 06 y 16 (hasta 123); registros de sistema 0x0014 (página actual), 0x0084 (cambio de página {0x5A01, página}), 0x00B0 (activar o desactivar un toque) y 0x0010 / 0x009C (reloj). Sus páginas salen de un paquete de pantalla que exporta JW DWIN («Exportar para JWPLC Sim», archivo .jwdwin.json): la escena guarda solo la ruta. Con la escena en marcha se toca en su símbolo o en la Planta 3D: las teclas escriben su código, los ajustes suman o restan y la entrada de dato pide el valor. Alimentación 24 VDC (+ y −); sin ella se apaga, no responde y al volver arranca de nuevo en la página inicial con la memoria del paquete.",
  parameters: [
    { id: "paquete", label: "Paquete de pantalla", type: "string", default: "", hint: "Archivo .jwdwin.json de JW DWIN (ruta absoluta o relativa al proyecto)" },
    { id: "address", label: "Dirección Modbus", type: "number", default: 0, hint: "0 = la del paquete (Pantalla de JW DWIN); si no tiene, 1" },
    { id: "baud", label: "Velocidad", type: "enum", options: BAUDS, default: "Del paquete", hint: "8N1; sin dato en el paquete, 115200" },
    { id: "responseMs", label: "Demora de respuesta", type: "number", default: 2, unit: "ms" },
    { id: "pulgadas", label: "Tamaño", type: "enum", options: SIZES, default: "7", unit: "pulgadas", hint: "Para el dibujo y la Planta 3D" },
    { id: "reloj", label: "Reloj al encender", type: "string", default: "", hint: "Vacío: la hora de la PC; o una fecha como 2026-01-01T08:00:00" },
  ],
  terminals: [
    { id: "+", label: "+24 V" }, { id: "-", label: "0 V" },
    { id: "A", label: "RS-485 A" }, { id: "B", label: "RS-485 B" },
  ],
  actions: [{ id: "toque", label: "Tocar la pantalla", kind: "value", mando: false }],
  modbus: (p) => ({
    address: Number(p.address) > 0 ? Number(p.address) : 1,
    baud: p.baud === "Del paquete" ? 115200 : Number(p.baud),
    responseMs: Number(p.responseMs),
  }),
  electrical: () => ({ loads: [{ id: "supply", a: "+", b: "-", rating: "24VDC", polar: true }] }),
  create(ctx) {
    const p = ctx.params;
    /** @type {ReturnType<typeof loadScreenPackage> | null} */
    let loaded = null;
    let problem = "";
    const file = packagePath(p.paquete, /** @type {any} */ (ctx).baseDir);
    if (!file) problem = "Sin paquete de pantalla: elija el .jwdwin.json que exporta JW DWIN";
    else {
      try {
        loaded = loadScreenPackage(file);
      } catch (e) {
        problem = `Paquete de pantalla: ${/** @type {Error} */ (e).message}`;
      }
    }
    const link = loaded?.pkg.link;
    const address = Number(p.address) > 0 ? Number(p.address) : link?.protocol === "modbus" ? link.slaveId : 1;
    const baud = p.baud !== "Del paquete" ? Number(p.baud) : link?.baud ?? 115200;
    const base = clockBase(p.reloj);
    let now = 0n;

    /** @type {DwinEmulator | null} */
    let dwin = null;
    let powered = false;
    let dirty = true;
    let view = "";
    let lastTouch = "";
    let touches = 0;
    let rejected = "";
    const boot = () => {
      if (!loaded) return null;
      const d = new DwinEmulator({
        pages: loaded.pages,
        config22: loaded.config22,
        startPage: loaded.pkg.startPage,
        now: () => new Date(base + Number(now / 1_000_000n)),
      });
      d.memory.on("change", () => (dirty = true));
      d.on("page", () => (dirty = true));
      d.on("touch", () => (dirty = true));
      dirty = true;
      return d;
    };

    /** Toque de la interfaz: "<n>:<página>:<índice>[:<valor>]". */
    const applyTouch = (raw) => {
      if (typeof raw !== "string" || !raw || raw === lastTouch) return;
      lastTouch = raw;
      if (!dwin) return;
      const [, pageTxt, indexTxt, valueTxt] = raw.split(":");
      const page = dwin.pageInfo();
      // Un toque sobre una página que ya cambió no hace nada (como en la pantalla real).
      if (!page || Number(pageTxt) !== dwin.page) return;
      const c = page.controls[Number(indexTxt)];
      if (!c?.touch) return;
      const value = valueTxt === undefined || valueTxt === "" ? undefined : Number(valueTxt);
      const r = touchControl(dwin, c, value);
      touches++;
      rejected = r.ok ? "" : `${c.name || c.kind}: ${{ disabled: "desactivada por el firmware (0x00B0)", unsupported: "el simulador no la emula", out_of_range: "valor fuera de rango", needs_value: "falta el valor" }[r.reason] ?? r.reason}`;
      dirty = true;
    };

    return {
      update(t, inp) {
        now = t;
        const on = !!inp.loads.supply.on && !!loaded;
        if (on && !powered) dwin = boot();
        if (!on && powered) {
          dwin = null;
          dirty = true;
        }
        powered = on;
        if (powered) applyTouch(inp.actions.toque);
        let clock = false;
        if (dwin && (dirty || /"clock":true/.test(view))) {
          const v = screenView(dwin);
          clock = v.clock;
          view = JSON.stringify(v);
          dirty = false;
        } else if (!dwin && dirty) {
          view = "";
          dirty = false;
        }
        if (/"clock":true/.test(view)) clock = true;
        /** @type {Record<string, any>} */
        const outputs = {
          encendida: powered,
          pagina: dwin ? dwin.page : -1,
          pantalla: [view],
          toques: touches,
        };
        if (problem) outputs.problema = problem;
        if (rejected) outputs.aviso = rejected;
        // Con un reloj en la página, la vista se recalcula cada segundo.
        const step = { outputs };
        if (dwin && clock) step.nextEventNs = (t / 1_000_000_000n + 1n) * 1_000_000_000n;
        return step;
      },
      modbusConfig: () => ({ address, baud }),
      modbusRead(table, start, count, t) {
        if (!powered || !dwin) return undefined;
        now = t;
        // El DWIN OS de Modbus solo atiende la función 03 (holding).
        if (table !== "holding" || start < 0 || count < 1 || count > 125 || start + count > 0x10000) return null;
        return dwin.read(start, count);
      },
      modbusWrite(start, values, t) {
        if (!powered || !dwin) return undefined;
        now = t;
        if (start < 0 || !values.length || values.length > 123 || start + values.length > 0x10000) return false;
        dwin.write(start, values);
        return true;
      },
    };
  },
};
