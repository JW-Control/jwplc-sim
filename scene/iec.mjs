// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// @ts-check
// Esquema normalizado (IEC 60617 / IEC 81346) generado del mismo circuito de
// la escena: no se dibuja a mano, se deduce de los bornes, los cables y lo que
// cada equipo declara en electrical() (contactos, cargas y fuentes).
//
// Hojas:
//   Potencia       una por fuente trifásica: barras L1 L2 L3 arriba y los
//                  bloques de 3 polos (contactor, térmico, motor) por niveles.
//   Mando          una o más por fuente de 2 polos (24 VDC, 230 VAC): cada
//                  camino de + a − es una columna vertical, con los contactos
//                  arriba y la carga (bobina, piloto, entrada del PLC) abajo,
//                  todas las cargas en la misma fila. Lo que varios caminos
//                  comparten (la parada de emergencia que alimenta las salidas)
//                  se dibuja una vez con su derivación.
//
// Devuelve geometría lista para dibujar (coordenadas de la hoja) con el borne
// de referencia de cada tramo: la vista lo pinta energizado mirando los polos
// del snapshot (`poles["PS1.+V1"]` contiene "PS1+"), sin repetir el análisis.

import { bomRows, bomTotals, priceOf, refsText } from "./bom.mjs";
import { cyclicSeconds, cyclicText } from "./devices/panel.mjs";

// Rejilla de la hoja (A4 apaisado de 1100 unidades): franja de filas A–F de
// 34 y 10 columnas iguales. Cada columna del mando cae en una de la rejilla;
// la columna 1 queda para los rótulos de las barras (como en los planos).
const COLW = (1100 - 10 - 34) / 10; // ancho de columna del mando (= de la rejilla)
const X0 = 34 + COLW; // el mando empieza en la columna 2 de la rejilla
const RAIL_TOP = 74;
const ROWH = 78;
const SYM = 18; // media altura de un símbolo
const MAX_COLS = 9; // columnas por hoja de mando (2…10 de la rejilla)
const MAX_PATHS = 600;
const MAX_DEPTH = 16;

/** @typedef {[number, number]} Pt */
/**
 * @typedef {{ pts: Pt[], rep: string }} Wire
 * @typedef {{ x: number, y: number, rep: string }} Dot
 * @typedef {{
 *   key: string, kind: string, dev: string, cid: string, type: string,
 *   x: number, y: number, top: string, bot: string, tTop: string, tBot: string,
 *   label: string, text?: string, nc?: boolean, act?: string, col?: number,
 *   ref?: string, refPt?: string, xref?: { cid: string, nc: boolean, at: string, pt?: string }[], io?: string, arrow?: boolean, ref2?: string, ref2Pt?: string,
 * }} Elem
 * @typedef {{ io: string, desc: string, equip: string, at: string, free?: boolean, com?: string, borne?: string, sheet?: number, x?: number, y?: number, pt?: string, ch?: string, auto?: boolean }} IoRow
 * @typedef {{ x0: number, colW: number, cols: number, y0: number, rowH: number, rows: number }} Grid
 * @typedef {{ title: string, x: number, y: number, cw: number[], head: string[], rows: { cells: string[], free: boolean, at: string, pt?: string, edit?: { col: number, dev: string, ch?: string, value: string } }[], rowH: number, note?: string }} Table
 * @typedef {{ x: number, side: "top" | "bot", label: string, kind: string, io?: string, free?: boolean }} PlcTerm
 * @typedef {{ x: number, y: number, dir: "up" | "down", key: string, part?: string, io?: string, com?: string, at: string, pt?: string, desc: string }} PlcLink
 * @typedef {{ side: "top" | "bot", x1: number, x2: number, title: string, io?: string, free?: boolean }} PlcGroup
 * @typedef {{ x1: number, x2: number, y: number, label: string, rep: string }} PlcBridge
 * @typedef {{ dev: string, label: string, name: string, x: number, y: number, w: number, h: number, terms: PlcTerm[], links: PlcLink[], groups?: PlcGroup[], bridges?: PlcBridge[] }} PlcModule
 * @typedef {{
 *   kind: string, dev: string, type: string, label: string, text?: string, x: number, y: number, w: number, h: number,
 *   poles: { x: number, cid: string, top: string, bot: string, tTop: string, tBot: string }[], ref?: string, refPt?: string,
 * }} Block
 * @typedef {{
 *   n: number, id: string, kind: "power" | "control" | "plc" | "list", title: string, src: string, srcKind: string,
 *   w: number, h: number, cols: number, colW: number, x0: number, used?: number,
 *   tables?: Table[], grid?: Grid, railEnd?: number, plc?: PlcModule,
 *   rails?: { top: { y: number, label: string, rep: string }, bot: { y: number, label: string, rep: string } },
 *   bus?: { y: number, label: string, rep: string }[],
 *   elems: Elem[], blocks: Block[], wires: Wire[], dots: Dot[], notes: { x: number, y: number, text: string }[],
 * }} Sheet
 */

class UF {
  /** @type {Map<string, string>} */
  p = new Map();
  /** @param {string} x */
  find(x) {
    let r = x;
    while (this.p.has(r) && this.p.get(r) !== r) r = /** @type {string} */ (this.p.get(r));
    this.p.set(x, r);
    return r;
  }
  /** @param {string} a @param {string} b */
  union(a, b) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.p.set(ra, rb);
  }
}

const natural = (a, b) => String(a).localeCompare(String(b), "es", { numeric: true });

/**
 * ¿Contacto normalmente cerrado? Numeración IEC 60947: la cifra de función
 * del segundo borne es 2/6 (NC) o 4/8 (NA). Los polos principales 1-2, 3-4,
 * 5-6 son NA. Para lo demás se mira el estado en reposo (t = 0).
 * @param {string} type @param {string} cid @param {boolean} restClosed
 */
export function contactIsNC(type, cid, restClosed) {
  if (/pressure-switch|thermostat/.test(type)) return cid === "1-2";
  if (/^[135]-[246]$/.test(cid)) return false;
  if (/^Q0_\d+$|^DO\d+$|^out$/.test(cid)) return false;
  const m = /^\d*(\d)-\d*(\d)$/.exec(cid);
  if (m) return m[2] === "2" || m[2] === "6";
  return restClosed;
}

/** Tipo de accionamiento del contacto (dibujo del símbolo). */
function actuatorOf(type, cid) {
  if (/emergency-stop/.test(type)) return "mushroom";
  if (/pushbutton/.test(type)) return "push";
  if (/selector-key/.test(type)) return "key";
  if (/selector/.test(type)) return "turn";
  if (/limit-switch/.test(type)) return "roller";
  if (/sensor-/.test(type)) return "prox";
  if (/float-switch|level-relay/.test(type)) return "float";
  if (/pressure-switch/.test(type)) return "pressure";
  if (/thermostat|temp-controller/.test(type)) return "temp";
  if (/overload-relay|motor-protector/.test(type) && /^9[5-8]-/.test(cid)) return "thermal";
  if (/timer-relay|timer-cyclic/.test(type)) return "timer";
  if (/jwplc-basic|remote-io/.test(type)) return "plc";
  if (/breaker|rcd/.test(type)) return "breaker";
  return "";
}

/** Clase de carga (dibujo). */
function loadKind(type, l) {
  if (/jwplc-basic|remote-io/.test(type)) return l.id === "power" || l.id === "supply" ? "plcpower" : "plcin";
  if (l.id === "supply" || l.id === "input" && /vfd/.test(type) || /^jwsim\/power-\d+vdc$/.test(type)) return "supply";
  if (/lamp|stack-light|pushbutton-lit/.test(type)) return "lamp";
  if (/buzzer/.test(type)) return "buzzer";
  if (/^jwsim\/motor/.test(type) || /winding|main|aux|bomba/.test(l.id)) return "motor1";
  if (/solenoid|water-valve|valvula/.test(type + l.id)) return "valve";
  if (/vfd/.test(type)) return "plcin";
  if (l.coil || l.id === "coil") return /timer/.test(type) ? "coiltimer" : "coil";
  return "load";
}

/** Designación IEC 81346 del equipo: "-KM1". */
const desig = (id) => `-${id}`;

/** Texto de función del equipo (rótulo que el usuario le puso). */
function funcText(spec, id) {
  const d = (spec.devices ?? []).find((x) => x.id === id);
  const p = d?.params ?? {};
  if (typeof p.label === "string" && p.label) return p.label;
  // Cíclico asimétrico: los dos tiempos ajustados en las perillas.
  if (/timer-cyclic/.test(d?.type ?? "")) {
    return `T1 ${cyclicText(cyclicSeconds(p.r1, p.t1))} T2 ${cyclicText(cyclicSeconds(p.r2, p.t2))}`;
  }
  return "";
}

/**
 * Nombres cortos de las posiciones de un selector, en orden (izquierda a
 * derecha). Salen del rótulo si trae una por posición («G1 Auto/0/Man» →
 * A, 0, M); si no, los de fábrica: I-0-II o 0-I.
 * @param {string} type
 * @param {string} [label]
 */
export function selectorNames(type, label) {
  const def = /selector-3$/.test(type) ? ["I", "0", "II"] : ["0", "I"];
  const parts = String(label ?? "").trim().split(/\s+/).reverse().find((w) => /[/-]/.test(w) && !/^izq\/0\/der$/i.test(w))?.split(/[/-]/) ?? [];
  if (parts.length !== def.length || parts.some((p) => !p)) return def;
  return parts.map((p) => (/^[0IO]+$/i.test(p) ? p.toUpperCase().replace(/O/g, "0") : p[0].toUpperCase()));
}

/**
 * Modelo del esquema IEC de una escena ya construida.
 * @param {import("./scene.mjs").Scene} scene
 * @param {{ title?: string }} [opts]
 */
export function iecModel(scene, opts = {}) {
  const spec = scene.spec ?? { devices: [] };
  const uf = new UF();
  for (const [a, b] of scene.wires) uf.union(a, b);
  const devs = [...scene.devices.values()];
  const snap = scene.snapshot();
  const rest = new Map(snap.devices.map((d) => [d.id, d.contacts ?? {}]));
  // Fuentes de 2 polos y trifásicas; los puentes internos de la fuente
  // (+V1/+V2) cuentan como el mismo nodo.
  /** @type {{ id: string, dev: any, pos: string, neg: string, kind: string, volts: number }[]} */
  const two = [];
  /** @type {{ id: string, dev: any, phases: Record<string, string>, volts: number }[]} */
  const three = [];
  /** @type {Set<string>} contactos que son puente interno */
  const bridged = new Set();
  for (const dev of devs) {
    for (const s of dev.el.sources ?? []) {
      const id = s.id ? `${dev.id}.${s.id}` : dev.id;
      if (s.phases) three.push({ id, dev, phases: Object.fromEntries(Object.entries(s.phases).map(([k, t]) => [k, `${dev.id}.${t}`])), volts: s.volts });
      else {
        two.push({ id, dev, pos: `${dev.id}.${s.pos}`, neg: `${dev.id}.${s.neg}`, kind: s.kind, volts: s.volts });
        for (const [cid, [a, b]] of Object.entries(dev.el.contacts ?? {})) {
          if ([a, b].includes(s.pos) || [a, b].includes(s.neg)) {
            uf.union(`${dev.id}.${a}`, `${dev.id}.${b}`);
            bridged.add(`${dev.id}.${cid}`);
          }
        }
      }
    }
  }
  // Puentes enchufables de las borneras (P1-2, P1-3…): unen bornes vecinos al
  // mismo potencial, así que son conductor y no un borne más. Cada borne se
  // dibuja una sola vez (su paso A→B) y el puente queda en la lista de bornes.
  // El borne de paso entero es un conductor (su tornillo A y el B): en los
  // caminos no se recorre como contacto, sino que se marca el borne donde
  // aterriza cada cable (ver `conBornes`), como en EPLAN.
  for (const dev of devs) {
    if (!/feedthrough$/.test(dev.def.type)) continue;
    for (const [cid, [a, b]] of Object.entries(dev.el.contacts ?? {})) {
      uf.union(`${dev.id}.${a}`, `${dev.id}.${b}`);
      bridged.add(`${dev.id}.${cid}`);
    }
  }
  const net = (t) => uf.find(t);
  const isWired = (t) => scene.wired.has(t);
  // Borne de paso al que va cableado directo un borne de equipo.
  const ftIds = new Set(devs.filter((d) => /feedthrough$/.test(d.def.type)).map((d) => d.id));
  /** @type {Map<string, string[]>} */
  const wiredTo = new Map();
  for (const [a, b] of scene.wires) {
    if (!wiredTo.has(a)) wiredTo.set(a, []);
    if (!wiredTo.has(b)) wiredTo.set(b, []);
    wiredTo.get(a).push(b);
    wiredTo.get(b).push(a);
  }
  const devOf = (t) => t.slice(0, t.lastIndexOf("."));
  const ftDe = (t) => (wiredTo.get(t) ?? []).find((o) => ftIds.has(devOf(o)));
  /** Paso de camino que dibuja el borne `ft` (p. ej. X7.2A) en el ramal de `hacia`. */
  const bornePaso = (ft, hacia, desde = null) => {
    const x = devOf(ft);
    const lado = ft.slice(x.length + 1);
    const n = lado.replace(/[AB]$/, "");
    // Si el camino entra por un tornillo y sale por el otro, se ven los dos
    // (1A / 1B); si solo aterriza (borne de reparto), el tornillo donde llega.
    const top = desde ?? lado;
    return { e: { key: `${x}.${n}>${hacia}`, kind: "contact", dev: x, cid: n, type: "jwsim/feedthrough", nc: false, act: null, a: top, b: lado, ta: `${x}.${top}`, tb: `${x}.${lado}` }, top, bot: lado };
  };
  /** Agrega a un camino los bornes de paso donde aterrizan sus cables. */
  const conBornes = (p) => {
    const r = [];
    p.forEach((st, i) => {
      const t = `${st.e.dev}.${st.top}`;
      if (!ftIds.has(st.e.dev)) {
        const prev = i ? p[i - 1] : null;
        const fIn = ftDe(t);
        const fOut = prev && !ftIds.has(prev.e.dev) ? ftDe(`${prev.e.dev}.${prev.bot}`) : null;
        // Entre dos equipos: el cable pasa por el borne (entra por un lado, sale por el otro).
        const num = (f) => f.slice(devOf(f).length + 1).replace(/[AB]$/, "");
        if (fIn && fOut && devOf(fIn) === devOf(fOut) && num(fIn) === num(fOut)) r.push(bornePaso(fIn, t, fOut.slice(devOf(fOut).length + 1)));
        else if (fIn) r.push(bornePaso(fIn, t));
        else if (fOut) r.push(bornePaso(fOut, `${prev.e.dev}.${prev.bot}`));
      }
      r.push(st);
    });
    // Al final, el cable que vuelve al riel − por un borne (neutro, 0 V).
    const ult = p[p.length - 1];
    const fEnd = ult && !ftIds.has(ult.e.dev) ? ftDe(`${ult.e.dev}.${ult.bot}`) : null;
    if (fEnd) r.push(bornePaso(fEnd, `${ult.e.dev}.${ult.bot}`));
    return r;
  };
  // Borne de referencia de un nodo (uno cableado, para leer sus polos).
  /** @type {Map<string, string>} */
  const repOf = new Map();
  for (const t of scene.wired) if (!repOf.has(net(t))) repOf.set(net(t), t);
  const rep = (t) => (isWired(t) ? t : repOf.get(net(t)) ?? t);

  // Ramas de dos bornes: contactos y cargas.
  /** @type {any[]} */
  const edges = [];
  for (const dev of devs) {
    const type = dev.def.type;
    const hasContacts = Object.keys(dev.el.contacts ?? {}).length > 0;
    for (const [cid, [a, b]] of Object.entries(dev.el.contacts ?? {})) {
      if (bridged.has(`${dev.id}.${cid}`)) continue;
      const ta = `${dev.id}.${a}`;
      const tb = `${dev.id}.${b}`;
      if (net(ta) === net(tb)) continue;
      const nc = contactIsNC(type, cid, !!rest.get(dev.id)?.[cid]);
      edges.push({ key: `${dev.id}.${cid}`, kind: "contact", dev: dev.id, cid, type, a, b, ta, tb, nc, act: actuatorOf(type, cid) });
    }
    for (const l of dev.el.loads ?? []) {
      const ta = `${dev.id}.${l.a}`;
      const tb = `${dev.id}.${l.b}`;
      if (net(ta) === net(tb)) continue;
      // Alimentación de un sensor de 3 hilos: va con su contacto (BN-BK).
      const kind = loadKind(type, l);
      if (kind === "supply" && hasContacts && /sensor-|level-relay/.test(type)) continue;
      edges.push({ key: `${dev.id}.${l.id}`, kind: "load", lk: kind, dev: dev.id, cid: l.id, type, a: l.a, b: l.b, ta, tb, coil: !!l.coil || l.id === "coil" });
    }
  }
  /** @type {Map<string, any[]>} */
  const adj = new Map();
  for (const e of edges) {
    for (const t of [e.ta, e.tb]) {
      const n = net(t);
      if (!adj.has(n)) adj.set(n, []);
      adj.get(n).push(e);
    }
  }

  /** @type {Sheet[]} */
  const sheets = [];
  const projectTitle = opts.title ?? "";

  // ---------- Potencia (trifásica)
  for (const src of three) {
    const feeders = [];
    const sh = powerSheet(src, devs, net, rep, isWired, spec, feeders);
    if (sh) sheets.push(sh);
    // Los circuitos de mando entre dos fases se dibujan como los de una fuente de 2 polos.
    two.push(...feeders);
  }

  // ---------- Alimentación: protección general de 2 polos (L y N) a la
  // salida de la fuente (termomagnético, diferencial) en hoja propia, con
  // sus dos polos: la fase y el neutro pasan por ellos. Las demás hojas de
  // esa fuente empiezan después (barras L y N de distribución).
  for (const src of two.filter((x) => x.kind !== "DC")) {
    const head = headOf(src, adj, net);
    if (!head.length) continue;
    const last = head[head.length - 1];
    const pos = `${last.dev}.${last.l.bot}`;
    const neg = `${last.dev}.${last.n.bot}`;
    // Subdistribución: termomagnéticos o diferenciales de 2 polos colgados
    // de la salida (p. ej. Q4 del mando), con su fase y su neutro. Cada uno
    // da un potencial propio (L2/N2, L3/N3…), como en los planos reales.
    const subs = [];
    const yaSub = new Set();
    for (const e of edges) {
      if (e.kind !== "contact" || !/\/(breaker|rcd)$/.test(e.type) || yaSub.has(e.dev) || head.some((h) => h.dev === e.dev)) continue;
      const lado = (q, at) => (net(q.ta) === at ? { cid: q.cid, top: q.a, bot: q.b } : net(q.tb) === at ? { cid: q.cid, top: q.b, bot: q.a } : null);
      const polos = edges.filter((q) => q.dev === e.dev && q.kind === "contact" && (isWired(q.ta) || isWired(q.tb)));
      const l = polos.map((q) => lado(q, net(pos))).find(Boolean);
      const nq = polos.find((q) => lado(q, net(neg)));
      if (!l || !nq || polos.length !== 2) continue;
      yaSub.add(e.dev);
      subs.push({ dev: e.dev, type: e.type, l, n: lado(nq, net(neg)) });
    }
    src.lname = subs.length ? "L1" : "L";
    src.nname = subs.length ? "N1" : "N";
    sheets.push(supplySheet(src, head, rep, spec, subs));
    src.pos = pos;
    src.neg = neg;
    // Los caminos del mando ya no recorren los polos de la cabecera (fase y
    // neutro): misma profundidad útil que antes de separarla.
    src.depth = MAX_DEPTH - 2 * head.length;
    src.via = head.map((h) => desig(h.dev)).join(" ");
    subs.forEach((sb, i) => {
      two.splice(two.indexOf(src) + 1 + i, 0, { ...src, id: `${src.id}:${sb.dev}`, pos: `${sb.dev}.${sb.l.bot}`, neg: `${sb.dev}.${sb.n.bot}`, depth: src.depth - 2, via: `${src.via} ${desig(sb.dev)}`, lname: `L${i + 2}`, nname: `N${i + 2}` });
    });
  }

  // ---------- Potencia monofásica: motores de 230 VAC con guardamotor
  for (const src of two.filter((x) => x.kind !== "DC")) {
    // Un guardamotor ya dibujado (hoja trifásica u otra fuente) no se repite.
    const drawn = new Set(sheets.flatMap((x) => x.blocks.map((b) => b.dev)));
    const sh = motor1Sheet(src, devs, scene.wires, rep, spec, drawn);
    if (sh) sheets.push(sh);
  }

  // ---------- Mando: caminos de + a − por fuente de 2 polos
  const usedPower = new Set(sheets.flatMap((s) => s.blocks.flatMap((b) => b.poles.map((p) => `${b.dev}.${p.cid}`))));
  for (const src of two) {
    const pn = net(src.pos);
    const nn = net(src.neg);
    const otherRails = new Set(two.filter((s) => s !== src).flatMap((s) => [net(s.pos), net(s.neg)]));
    /** @type {any[][]} */
    const paths = [];
    const used = new Set();
    const seen = new Set([pn]);
    /** @param {string} n @param {any[]} path */
    const dfs = (n, path) => {
      if (paths.length >= MAX_PATHS) return;
      if (n === nn) {
        if (path.some((s) => s.e.kind === "load")) paths.push([...path]);
        return;
      }
      if (path.length >= (src.depth ?? MAX_DEPTH) || (otherRails.has(n) && path.length)) return;
      for (const e of adj.get(n) ?? []) {
        if (used.has(e.key) || usedPower.has(e.key)) continue;
        const fwd = net(e.ta) === n;
        const other = net(fwd ? e.tb : e.ta);
        if (seen.has(other)) continue;
        // Una carga con polaridad no se recorre al revés.
        used.add(e.key);
        seen.add(other);
        path.push({ e, top: fwd ? e.a : e.b, bot: fwd ? e.b : e.a });
        dfs(other, path);
        path.pop();
        seen.delete(other);
        used.delete(e.key);
      }
    };
    dfs(pn, []);
    if (!paths.length) continue;
    // Caminos por carga final.
    /** @type {Map<string, any[][]>} */
    const byTarget = new Map();
    for (const p of paths) {
      const last = [...p].reverse().find((s) => s.e.kind === "load");
      // Lo que queda después de la carga final va al riel − (cables).
      const cut = p.lastIndexOf(last);
      const q = conBornes(p.slice(0, cut + 1));
      const k = last.e.key;
      if (!byTarget.has(k)) byTarget.set(k, []);
      const list = byTarget.get(k);
      if (!list.some((x) => x.map((s) => s.e.key).join() === q.map((s) => s.e.key).join())) list.push(q);
    }
    /** @type {{ target: any, items: any[], group: string, order: number[] }[]} */
    const rungs = [];
    for (const [, ps] of byTarget) {
      const target = ps[0][ps[0].length - 1];
      const items = mergeParallel(ps);
      const t = target.e;
      const group = t.lk === "plcin" ? "in" : t.lk === "plcpower" || t.lk === "supply" ? "sup" : "out";
      const q = items.flatMap((it) => (it.par ? it.par.flat() : [it])).find((s) => s.e.act === "plc");
      const ord = t.lk === "plcin" ? Number(/\d+$/.exec(t.cid)?.[0] ?? 99) : q ? Number(/\d+$/.exec(q.e.cid)?.[0] ?? 99) : 100;
      rungs.push({ target, items, group, order: [t.lk === "plcpower" ? 0 : 1, ord, devs.findIndex((d) => d.id === t.dev)] });
    }
    const dc = src.kind === "DC";
    const vtxt = `${src.volts} V${dc ? "DC" : "AC"}`;
    // El PLC se dibuja como módulo con sus bornes (hoja propia); su
    // alimentación directa desde la fuente ya va en esa hoja.
    const plcRung = dc ? rungs.find((r) => r.target.e.lk === "plcpower") : null;
    if (plcRung) {
      const plc = devs.find((d) => d.id === plcRung.target.e.dev);
      // Los bornes de paso que haya en esa bajada (p. ej. -X7) se dibujan en
      // la misma hoja del PLC: no queda una hoja aparte que repite lo mismo.
      const via = plcRung.items.slice(0, -1);
      if (via.every((it) => !it.par && /feedthrough$/.test(it.e.type))) {
        sheets.push(plcSheet(src, plc, { net, rep, isWired, vtxt, via, ctl: opts.controlador ?? null, wiring: spec.wiring ?? [] }));
        rungs.splice(rungs.indexOf(plcRung), 1);
      } else sheets.push(plcSheet(src, plc, { net, rep, isWired, vtxt, ctl: opts.controlador ?? null, wiring: spec.wiring ?? [] }));
    }
    const groups = dc
      ? [
          ["sup", `Alimentación ${vtxt}`],
          ["in", "Entradas del PLC"],
          ["out", "Mando y salidas del PLC"],
        ]
      : [["*", `Circuito ${vtxt}`]];
    for (const [g, title] of groups) {
      const rs = rungs.filter((r) => g === "*" || r.group === g).sort((a, b) => cmpArr(a.order, b.order));
      if (!rs.length) continue;
      for (const chunk of chunkRungs(rs)) {
        sheets.push(controlSheet(chunk, { src, title: title + (chunk.part ? ` (${chunk.part})` : ""), rep, spec, dc }));
      }
    }
  }

  // Salidas del PLC con común compartido (variante de controlador): el borne
  // de arriba de cada relé es el COM del grupo (COM0, COM1…), no uno propio.
  const comunesCtl = opts.controlador?.comunes ?? [];
  if (comunesCtl.length) {
    const comDe = new Map(comunesCtl.map((g, i) => [g[0], i]));
    for (const sh of sheets)
      for (const e of sh.elems ?? []) {
        const m = e.act === "plc" ? /^Q0_(\d)\.1$/.exec(e.tTop ?? "") : null;
        if (m && comDe.has(Number(m[1]))) e.com = `COM${comDe.get(Number(m[1]))}`;
      }
  }

  // Numeración y referencias cruzadas: dónde está la bobina de cada equipo
  // y dónde aparecen sus contactos.
  sheets.forEach((s, i) => {
    s.n = i + 1;
    s.id = `h${i + 1}`;
  });
  for (const s of sheets) {
    if (!s.supply) continue;
    for (const out of (s.bus ?? []).filter((b) => b.out && b.label.startsWith("L"))) {
      const to = sheets.filter((x) => x !== s && x.src === (out.srcId ?? s.src) && !x.supply).map((x) => x.n);
      if (to.length) out.note = `a hoja${to.length > 1 ? "s" : ""} ${to.join(", ")}`;
    }
  }
  // Lista de E/S y bornes (hoja final) y formato: todas las hojas del mismo
  // tamaño A4 apaisado con la misma rejilla (columnas 1–10, filas A–F).
  const io = ioRows(sheets, devs, spec);
  if (io) {
    // Borneras de paso con sus puentes: el puente no se dibuja como borne en
    // los circuitos, así que aquí queda dicho qué bornes reparten el potencial.
    io.strips = devs
      .filter((d) => /feedthrough$/.test(d.def.type))
      .map((d) => {
        const p = spec.devices?.find((x) => x.id === d.id)?.params ?? {};
        const used = FT_NUMS.filter((k) => scene.wired.has(`${d.id}.${k}A`) || scene.wired.has(`${d.id}.${k}B`));
        return { id: d.id, cells: [desig(d.id), used.join(", ") || "—", p.puente && p.puente !== "sin puente" ? `${p.puente} (mismo potencial)` : "sin puente", p.color ?? ""] };
      })
      .sort((a, b) => a.id.localeCompare(b.id, "es", { numeric: true }))
      .map((x) => x.cells);
    const ls = ioSheet(io);
    ls.io = true;
    ls.n = sheets.length + 1;
    ls.id = `h${ls.n}`;
    sheets.push(ls);
  }
  // Diagrama de bornes (como el de EPLAN): una tabla por regleta con cada
  // borne, sus dos tornillos, a dónde va cada cable, el puente, el potencial
  // y dónde está en los planos.
  const regletas = devs.filter((d) => /feedthrough$/.test(d.def.type) && FT_NUMS.some((k) => scene.wired.has(`${d.id}.${k}A`) || scene.wired.has(`${d.id}.${k}B`)));
  if (regletas.length) {
    /** Nombre del potencial de un nodo (riel o barra de las hojas). */
    const pot = new Map();
    for (const sh of sheets) {
      for (const r of [sh.rails?.top, sh.rails?.bot].filter(Boolean)) if (r.rep && !pot.has(net(r.rep))) pot.set(net(r.rep), r.label);
      for (const b of sh.bus ?? []) if (b.rep && !pot.has(net(b.rep))) pot.set(net(b.rep), b.label);
    }
    /** Dónde aparece el borne en los planos: se llena con la rejilla (ver toPaper). */
    const donde = (x, n) => ({ dondeBorne: [x, String(n)] });
    const cables = spec.wiring ?? [];
    const rows = [];
    for (const d of regletas.sort((a, b) => natural(a.id, b.id))) {
      const p = spec.devices?.find((x) => x.id === d.id)?.params ?? {};
      const grupos = ftGroupsOf(p.puente);
      const filas = [];
      for (const k of FT_NUMS) {
        const g = grupos.find((q) => q.includes(k));
        const ladoDe = (lado) =>
          cables
            .filter((w) => w.from === `${d.id}.${k}${lado}` || w.to === `${d.id}.${k}${lado}`)
            .map((w) => ({ a: (w.from === `${d.id}.${k}${lado}` ? w.to : w.from).replace(".", ":"), color: w.color ?? "", sec: w.seccion ? `${String(w.seccion).replace(".", ",")}` : "" }));
        const A = ladoDe("A");
        const B = ladoDe("B");
        if (!A.length && !B.length) continue;
        const n = Math.max(A.length, B.length, 1);
        for (let i = 0; i < n; i++) {
          const a = A[i];
          const b = B[i];
          filas.push({
            cells: [
              i ? "" : String(k),
              a ? a.a : "",
              a ? [a.color, a.sec && `${a.sec} mm²`].filter(Boolean).join(" ") : "",
              i ? "" : g ? `● ${g.join("-")}` : "",
              b ? b.a : "",
              b ? [b.color, b.sec && `${b.sec} mm²`].filter(Boolean).join(" ") : "",
              i ? "" : pot.get(net(`${d.id}.${k}A`)) ?? "",
              i ? "" : donde(d.id, k),
            ],
            free: false,
            at: "",
          });
        }
      }
      rows.push({ id: d.id, puente: p.puente ?? "sin puente", color: p.color ?? "gris", filas });
    }
    const head = ["Borne", "Tornillo A (arriba) → a", "Cable", "Puente", "Tornillo B (abajo) → a", "Cable", "Potencial", "En planos"];
    const cw = [44, 170, 110, 80, 170, 110, 70, 230];
    let sh = null;
    let y = 0;
    for (const r of rows) {
      const alto = 20 + 15 * (r.filas.length + 1) + 18;
      if (!sh || y + alto > 66 + 15 * BOM_ROWS) {
        sh = listSheet("Diagrama de bornes");
        sh.tables = [];
        sh.n = sheets.length + 1;
        sh.id = `h${sh.n}`;
        sheets.push(sh);
        y = 66;
      }
      sh.tables.push({ title: `${desig(r.id)} · bornes de paso ${r.color} · puente ${r.puente}`, x: BOM_X, y, cw, head, rows: r.filas, rowH: 15 });
      y += alto;
    }
    const partes = sheets.filter((x) => x.title === "Diagrama de bornes");
    if (partes.length > 1) partes.forEach((x, i) => (x.title = `Diagrama de bornes (${i + 1}/${partes.length})`));
  }
  // Distribución del tablero (del armado 3D) y lista de materiales con precios.
  if (opts.layout?.plate?.length) {
    const ds = layoutSheet(opts.layout);
    ds.n = sheets.length + 1;
    ds.id = `h${ds.n}`;
    sheets.push(ds);
  }
  if (opts.layout?.cableado?.cables?.length) {
    for (const s of cablesSheets(opts.layout.cableado)) {
      s.n = sheets.length + 1;
      s.id = `h${s.n}`;
      sheets.push(s);
    }
  }
  if (opts.bom) {
    const bom = bomRows(
      {
        devices: spec.devices ?? [],
        wiring: spec.wiring ?? [],
        params: (d) => scene.devices.get(d.id)?.params ?? d.params ?? {},
        name: (d) => scene.devices.get(d.id)?.def?.name ?? "",
        wired: scene.wired,
      },
      { layout: opts.layout ?? null },
    );
    for (const s of bomSheets(bom, spec.bom?.prices ?? {}, opts.prices ?? {}, !!opts.layout)) {
      s.n = sheets.length + 1;
      s.id = `h${s.n}`;
      sheets.push(s);
    }
  }
  toPaper(sheets);
  /** Referencia «hoja-FilaColumna» de un punto (como 4-C3), sobre la rejilla. */
  const at = (s, x, y) => `${s.n}-${String.fromCharCode(64 + gridRow(s, y))}${gridCol(s, x)}`;
  // Diagrama de bornes: dónde aparece cada borne en los planos («3-C2»).
  for (const sh of sheets) {
    for (const t of sh.tables ?? []) {
      for (const r of t.rows) {
        r.cells = r.cells.map((c) => {
          if (!c?.dondeBorne) return c;
          const [x, n] = c.dondeBorne;
          return sheets
            .flatMap((q) => q.elems.filter((e) => e.dev === x && String(e.cid) === n).map((e) => at(q, e.x, e.y)))
            .filter((v, i, a) => a.indexOf(v) === i)
            .join(", ") || "—";
        });
      }
    }
  }
  /** @type {Map<string, { cid: string, nc: boolean, at: string, pt: string }[]>} */
  const contactsOf = new Map();
  /** @type {Map<string, { at: string, pt: string }>} */
  const coilAt = new Map();
  for (const s of sheets) {
    for (const e of s.elems) {
      if (e.kind === "contact") {
        if (!contactsOf.has(e.dev)) contactsOf.set(e.dev, []);
        contactsOf.get(e.dev)?.push({ cid: e.cid, nc: !!e.nc, at: at(s, e.x, e.y), pt: ptOf(e.x, e.y) });
      } else if (/^coil/.test(e.kind) && !coilAt.has(e.dev)) coilAt.set(e.dev, { at: at(s, e.x, e.y), pt: ptOf(e.x, e.y) });
    }
    for (const b of s.blocks) {
      if (!contactsOf.has(b.dev)) contactsOf.set(b.dev, []);
      for (const p of b.poles) contactsOf.get(b.dev)?.push({ cid: p.cid, nc: false, at: at(s, p.x, b.y + b.h / 2), pt: ptOf(p.x, b.y + b.h / 2) });
    }
  }
  for (const s of sheets) {
    for (const e of s.elems) {
      const c = coilAt.get(e.dev);
      if (e.kind === "contact" && c) {
        e.ref = c.at;
        e.refPt = c.pt;
      }
      if (/^coil/.test(e.kind)) e.xref = (contactsOf.get(e.dev) ?? []).map(({ cid, nc, at, pt }) => ({ cid, nc, at, pt }));
    }
    for (const b of s.blocks) {
      const c = coilAt.get(b.dev);
      if (c) {
        b.ref = c.at;
        b.refPt = c.pt;
      }
    }
  }
  if (io) {
    for (const r of io.rows) {
      if (!r.sheet) continue;
      r.at = at(/** @type {Sheet} */ (sheets.find((x) => x.n === r.sheet)), r.x, r.y);
      r.pt = ptOf(Number(r.x), Number(r.y));
    }
    const ioSh = sheets.find((x) => x.io);
    if (ioSh) ioSh.tables = ioTables(io);
    linkPlc(sheets, io.rows, at);
  }
  // Contactos libres (sin cables en sus bornes) de los equipos con bobina:
  // la vista los ofrece para agregar una autorretención o un enclavamiento.
  const free = [];
  for (const dev of devs) {
    if (!(dev.el.loads ?? []).some((l) => l.coil || l.id === "coil")) continue;
    for (const [cid, [a, b]] of Object.entries(dev.el.contacts ?? {})) {
      if (/^[135]-[246]$/.test(cid) || isWired(`${dev.id}.${a}`) || isWired(`${dev.id}.${b}`)) continue;
      free.push({ dev: dev.id, cid, a, b, nc: contactIsNC(dev.def.type, cid, !!rest.get(dev.id)?.[cid]) });
    }
  }
  return { title: projectTitle, sheets, free };
}

/**
 * Hoja del PLC como en los planos de tablero: el módulo es un rectángulo con
 * sus bornes; arriba las entradas (con su COM) y la alimentación, abajo las
 * salidas a relé. Cada borne cableado sale con una flecha que remite a la
 * hoja y columna donde está su circuito.
 */
function plcSheet(src, plc, { net, rep, isWired, vtxt, via = [], ctl = null, wiring = [] }) {
  if (ctl?.bornes3d?.regletas?.length) return plcSheetBornera(src, plc, { net, rep, isWired, vtxt, via, ctl, wiring });
  const P = 46; // paso entre bornes
  const yP = RAIL_TOP;
  const yN = RAIL_TOP + 26;
  const yUp = 180; // flechas de las entradas
  const yBox = 350;
  const boxH = 150;
  const yDown = yBox + boxH + 150; // flechas de las salidas
  const loads = plc.el.loads ?? [];
  const pwr = loads.find((l) => l.id === "power" || l.id === "supply");
  const ins = loads.filter((l) => l !== pwr).sort((a, b) => natural(a.id, b.id));
  const coms = [...new Set(ins.map((l) => l.b))];
  const outs = Object.entries(plc.el.contacts ?? {}).sort(([a], [b]) => natural(a, b));
  /** @type {Wire[]} */
  const wires = [];
  /** @type {Dot[]} */
  const dots = [];
  /** @type {PlcTerm[]} */
  const terms = [];
  /** @type {PlcLink[]} */
  const links = [];
  /** @type {Elem[]} */
  const elems = [];
  let x = X0 + 70;
  // Bornes que van a un riel de la fuente (COM y alimentación).
  const toRail = (t, tx, label, kind) => {
    const full = `${plc.id}.${t}`;
    terms.push({ x: tx, side: "top", label, kind });
    const y = net(full) === net(src.pos) ? yP : net(full) === net(src.neg) ? yN : null;
    if (y === yP && kind === "pwr" && via.length) {
      // Del riel al borne del PLC pasando por sus bornes de paso, en orden.
      const paso = (yBox - yUp) / (via.length + 1);
      let prev = [yP, rep(src.pos)];
      via.forEach((it, i) => {
        const ey = yUp + paso * (i + 0.5) + 20;
        const el = {
          key: it.e.key,
          kind: "contact",
          dev: it.e.dev,
          cid: it.e.cid,
          type: it.e.type,
          x: tx,
          y: ey,
          top: rep(`${it.e.dev}.${it.top}`),
          bot: rep(`${it.e.dev}.${it.bot}`),
          tTop: it.top,
          tBot: it.bot,
          label: desig(it.e.dev),
          col: Math.max(0, Math.floor((tx - X0) / COLW)),
          nc: false,
          act: null,
        };
        elems.push(el);
        wires.push({ pts: [[tx, prev[0]], [tx, ey - SYM]], rep: prev[1] });
        prev = [ey + SYM, el.bot];
      });
      wires.push({ pts: [[tx, prev[0]], [tx, yBox]], rep: rep(full) });
      dots.push({ x: tx, y, rep: rep(src.pos) });
    } else if (y !== null) {
      wires.push({ pts: [[tx, yBox], [tx, y]], rep: rep(full) });
      dots.push({ x: tx, y, rep: rep(full) });
    } else if (isWired(full)) {
      wires.push({ pts: [[tx, yBox], [tx, yUp]], rep: rep(full) });
      links.push({ x: tx, y: yUp, dir: "up", key: full, at: "", desc: t });
    }
  };
  for (const l of ins) {
    const full = `${plc.id}.${l.a}`;
    const io = l.id.replace("_", ".");
    const wired = isWired(full);
    terms.push({ x, side: "top", label: io, kind: "in", free: !wired });
    if (wired) {
      wires.push({ pts: [[x, yBox], [x, yUp]], rep: rep(full) });
      links.push({ x, y: yUp, dir: "up", key: `${plc.id}.${l.id}`, io, at: "", desc: "" });
    }
    x += P;
  }
  for (const c of coms) {
    toRail(c, x, `COM ${c}`, "com");
    x += P;
  }
  const xTopEnd = x;
  if (pwr) {
    x += P / 2;
    toRail(pwr.a, x, pwr.a, "pwr");
    x += P;
    toRail(pwr.b, x, pwr.b, "pwr");
    x += P;
  }
  // Salidas a relé: cada una con sus dos bornes, COM (contacto 1) y NA
  // (contacto 2); cada borne cableado baja a una flecha hacia su circuito.
  const PQ = 26; // entre COM y NA de una salida
  let xo = X0 + 70;
  for (const [cid, [a, b]] of outs) {
    const io = cid.replace("_", ".");
    [
      [a, "COM", "com"],
      [b, "NA", "no"],
    ].forEach(([t, name, part], j) => {
      const full = `${plc.id}.${t}`;
      const tx = xo + j * PQ;
      const wired = isWired(full);
      terms.push({ x: tx, side: "bot", label: name, kind: "out", io, free: !wired });
      if (wired) {
        wires.push({ pts: [[tx, yBox + boxH], [tx, yDown]], rep: rep(full) });
        links.push({ x: tx, y: yDown, dir: "down", key: `${plc.id}.${cid}`, part, io, at: "", desc: "" });
      }
    });
    xo += PQ + 34;
  }
  const bx = X0 + 30;
  const bw = Math.max(x, xo, xTopEnd) - P / 2 + 30 - bx;
  const used = Math.ceil((bx + bw + 30 - X0) / COLW);
  return /** @type {Sheet} */ ({
    n: 0,
    id: "",
    kind: "plc",
    title: `PLC y alimentación ${vtxt}`,
    src: src.id,
    srcKind: src.kind,
    w: X0 + COLW * used + 40,
    h: yDown + 110,
    cols: Math.max(used, 4),
    used,
    colW: COLW,
    x0: X0,
    rails: {
      top: { y: yP, label: `+${src.volts} V`, rep: rep(src.pos), desig: `${desig(src.dev.id)} ${vtxt}` },
      bot: { y: yN, label: "0 V", rep: rep(src.neg) },
    },
    plc: { dev: plc.id, label: desig(plc.id), name: plc.def?.name ?? "PLC", x: bx, y: yBox, w: bw, h: boxH, terms, links },
    elems,
    blocks: [],
    wires,
    dots,
    notes: [],
  });
}

/**
 * Hoja del PLC con la bornera real del controlador (variante de una placa
 * externa, placa.json "controladores" … "bornes3d"): cada regleta con sus
 * bornes en su orden, los comunes de salida compartidos (COM0, COM1…) y los
 * puentes entre bornes del propio PLC. Arriba lo de continua (alimentación,
 * entradas, PT100, RS-485); abajo las salidas a relé.
 */
function plcSheetBornera(src, plc, { net, rep, isWired, vtxt, via, ctl, wiring }) {
  const yP = RAIL_TOP;
  const yN = RAIL_TOP + 26;
  const yUp = 180;
  const yBox = 350;
  const boxH = 150;
  const yDown = yBox + boxH + 150;
  const comunes = ctl.comunes ?? [];
  const comDe = new Map(comunes.map((g, i) => [g[0], i]));
  // Nombre de borne del controlador (como en su serigrafía).
  const etiqueta = (b) => {
    let m = /^Q(\d)_(\d)\.1$/.exec(b);
    if (m && m[1] === "0" && comDe.has(Number(m[2]))) return `COM${comDe.get(Number(m[2]))}`;
    if (m) return `Q${m[1]}.${m[2]} COM`;
    if ((m = /^Q(\d)_(\d)\.2$/.exec(b))) return `Q${m[1]}.${m[2]}`;
    if ((m = /^I(\d)_(\d)$/.exec(b))) return `I${m[1]}.${m[2]}`;
    if ((m = /^PT(\d)_(\d)$/.exec(b))) return m[2];
    if ((m = /^RS485_(\w+)$/i.exec(b))) return m[1];
    return b;
  };
  const titulo = (bs) => {
    const n = bs.filter(Boolean);
    if (n.some((b) => /^I\d_\d$/.test(b))) return "Entradas digitales (DI)";
    if (n.some((b) => /^PT\d_/.test(b))) return `PT100 ${/^PT(\d)/.exec(n.find((b) => /^PT\d_/.test(b)))[1]}`;
    if (n.some((b) => /^Q\d_\d/.test(b))) {
      const c = n.find((b) => /^Q0_\d\.1$/.test(b) && comDe.has(Number(b[3])));
      const ks = n.filter((b) => /^Q\d_\d\.2$/.test(b)).map((b) => `Q${b[1]}.${b[3]}`);
      return `Salidas a relé${c ? ` · COM${comDe.get(Number(c[3]))}` : ""}${ks.length ? ` (${ks[0]}–${ks.at(-1)})` : ""}`;
    }
    if (n.some((b) => /^(RS485_)?(A|B)$/i.test(b))) return "RS-485";
    if (n.some((b) => /^24V/.test(b))) return "Alimentación";
    return n.length ? "" : "Sin uso";
  };
  const orden = { arriba: 0, derecha: 1, izquierda: 2, abajo: 3 };
  const regs = [...ctl.bornes3d.regletas].sort((a, b) => orden[a.lado] - orden[b.lado] || a.desde_mm - b.desde_mm);
  // Arriba: alimentación primero y luego el resto de continua.
  const arriba = regs.filter((r) => r.lado !== "abajo").sort((a, b) => Number(!a.bornes.includes("24VDC")) - Number(!b.bornes.includes("24VDC")));
  const abajo = regs.filter((r) => r.lado === "abajo");
  // Cables entre dos bornes del mismo PLC: puentes (COM0 → COM1).
  const propio = (t) => typeof t === "string" && t.startsWith(`${plc.id}.`);
  const puentes = wiring.filter((w) => propio(w.from) && propio(w.to));
  const enPuente = new Set(puentes.flatMap((w) => [w.from, w.to]));
  const soloPuente = (full) => !wiring.some((w) => (w.from === full || w.to === full) && !(propio(w.from) && propio(w.to)));
  const otroLado = (full) => {
    const w = wiring.find((x) => x.from === full || x.to === full);
    return w ? (w.from === full ? w.to : w.from) : "";
  };
  /** @type {Wire[]} */
  const wires = [];
  /** @type {Dot[]} */
  const dots = [];
  /** @type {PlcTerm[]} */
  const terms = [];
  /** @type {PlcLink[]} */
  const links = [];
  /** @type {PlcGroup[]} */
  const groups = [];
  /** @type {Elem[]} */
  const elems = [];
  /** @type {Map<string, number>} */
  const xDe = new Map();
  /** @type {Map<string, "top" | "bot">} */
  const ladoDe = new Map();
  const borne = (b, tx, side) => {
    const full = b ? `${plc.id}.${b}` : "";
    const wired = !!b && isWired(full);
    const yEdge = side === "top" ? yBox : yBox + boxH;
    const kind = !b ? "free" : /^24V|^M\d$/.test(b) && side === "top" && /^24V|^M0$/.test(b) ? "pwr" : side === "top" ? "in" : "out";
    terms.push({ x: tx, side, label: b ? etiqueta(b) : "", kind, free: !wired });
    if (!b) return;
    xDe.set(full, tx);
    ladoDe.set(full, side);
    if (!wired) return;
    const n = net(full);
    if (n === net(src.pos) && b === "24VDC" && via.length) {
      // Del riel +24 V al borne pasando por sus bornes de paso.
      const paso = (yBox - yUp) / (via.length + 1);
      let prev = [yP, rep(src.pos)];
      via.forEach((it, i) => {
        const ey = yUp + paso * (i + 0.5) + 20;
        const el = { key: it.e.key, kind: "contact", dev: it.e.dev, cid: it.e.cid, type: it.e.type, x: tx, y: ey, top: rep(`${it.e.dev}.${it.top}`), bot: rep(`${it.e.dev}.${it.bot}`), tTop: it.top, tBot: it.bot, label: desig(it.e.dev), col: Math.max(0, Math.floor((tx - X0) / COLW)), nc: false, act: null };
        elems.push(/** @type {Elem} */ (el));
        wires.push({ pts: [[tx, prev[0]], [tx, ey - SYM]], rep: prev[1] });
        prev = [ey + SYM, el.bot];
      });
      wires.push({ pts: [[tx, prev[0]], [tx, yBox]], rep: rep(full) });
      dots.push({ x: tx, y: yP, rep: rep(src.pos) });
      return;
    }
    if (side === "top" && (n === net(src.pos) || n === net(src.neg))) {
      const y = n === net(src.pos) ? yP : yN;
      wires.push({ pts: [[tx, yBox], [tx, y]], rep: rep(full) });
      dots.push({ x: tx, y, rep: rep(full) });
      return;
    }
    if (enPuente.has(full) && soloPuente(full)) return;
    const yL = side === "top" ? yUp : yDown;
    wires.push({ pts: [[tx, yEdge], [tx, yL]], rep: rep(full) });
    let m;
    if ((m = /^I(\d)_(\d)$/.exec(b))) links.push({ x: tx, y: yL, dir: "up", key: `${plc.id}.${b}`, io: `I${m[1]}.${m[2]}`, at: "", desc: "" });
    else if ((m = /^Q(\d)_(\d)\.2$/.exec(b))) links.push({ x: tx, y: yL, dir: "down", key: `${plc.id}.Q${m[1]}_${m[2]}`, part: "no", io: `Q${m[1]}.${m[2]}`, at: "", desc: "" });
    else if ((m = /^Q(\d)_(\d)\.1$/.exec(b))) links.push({ x: tx, y: yL, dir: side === "top" ? "up" : "down", key: `${plc.id}.Q${m[1]}_${m[2]}`, part: "com", io: `Q${m[1]}.${m[2]}`, com: etiqueta(b), at: "", desc: "" });
    else links.push({ x: tx, y: yL, dir: side === "top" ? "up" : "down", key: full, at: "", desc: otroLado(full) });
  };
  // Regletas de salida sin bornes en la escena (p. ej. Q1.x del controlador,
  // que el Sim todavía no maneja): se nombran COMn + Q1.k como en el equipo.
  let libres = 0;
  const fila = (lista, side, P, GAP) => {
    let x = X0 + 70;
    for (const r of lista) {
      const x1 = x;
      let nombres = null;
      if (side === "bot" && r.bornes.every((b) => !b) && r.bornes.length === 5) {
        const c = comunes.length + libres;
        nombres = [`COM${c}`, ...[0, 1, 2, 3].map((k) => `Q1.${libres * 4 + k}`)];
        libres++;
      }
      r.bornes.forEach((b, i) => {
        borne(b, x + i * P, side);
        if (nombres) terms[terms.length - 1].label = nombres[i];
      });
      const x2 = x + (r.bornes.length - 1) * P;
      const tit = nombres ? `Salidas a relé · ${nombres[0]} (${nombres[1]}–${nombres[4]}) · sin uso` : titulo(r.bornes);
      groups.push({ side, x1, x2, title: tit, free: r.bornes.every((b) => !b) });
      x = x2 + P + GAP;
    }
    return x - P - GAP;
  };
  const xTop = fila(arriba, "top", 34, 22);
  const xBot = fila(abajo, "bot", 30, 22);
  // Puentes entre bornes del PLC, dibujados por fuera del módulo.
  /** @type {PlcBridge[]} */
  const bridges = [];
  puentes.forEach((w, i) => {
    const xa = xDe.get(w.from);
    const xb = xDe.get(w.to);
    if (xa == null || xb == null) return;
    const lado = ladoDe.get(w.from) ?? "bot";
    const y = lado === "top" ? yBox - 22 - i * 12 : yBox + boxH + 22 + i * 12;
    const yE = lado === "top" ? yBox : yBox + boxH;
    const r = rep(w.from);
    wires.push({ pts: [[xa, yE], [xa, y], [xb, y], [xb, yE]], rep: r });
    dots.push({ x: xa, y, rep: r });
    bridges.push({ x1: Math.min(xa, xb), x2: Math.max(xa, xb), y, label: `puente ${etiqueta(w.from.slice(plc.id.length + 1))}–${etiqueta(w.to.slice(plc.id.length + 1))}`, rep: r });
  });
  const bx = X0 + 30;
  const bw = Math.max(xTop, xBot) + 30 - bx;
  const used = Math.ceil((bx + bw + 30 - X0) / COLW);
  return /** @type {Sheet} */ ({
    n: 0,
    id: "",
    kind: "plc",
    title: `PLC y alimentación ${vtxt}`,
    src: src.id,
    srcKind: src.kind,
    w: X0 + COLW * used + 40,
    h: yDown + 110,
    cols: Math.max(used, 4),
    used,
    colW: COLW,
    x0: X0,
    rails: {
      top: { y: yP, label: `+${src.volts} V`, rep: rep(src.pos), desig: `${desig(src.dev.id)} ${vtxt}` },
      bot: { y: yN, label: "0 V", rep: rep(src.neg) },
    },
    plc: { dev: plc.id, label: desig(plc.id), name: ctl.nombre ?? plc.def?.name ?? "PLC", x: bx, y: yBox, w: bw, h: boxH, terms, links, groups, bridges },
    elems,
    blocks: [],
    wires,
    dots,
    notes: [],
  });
}

/**
 * Une el módulo del PLC con sus circuitos: cada flecha remite a la columna
 * de la entrada o salida, y éstas remiten de vuelta al borne del módulo.
 * @param {Sheet[]} sheets
 * @param {IoRow[]} rows
 * @param {(s: Sheet, x: number, y: number) => string} at
 */
function linkPlc(sheets, rows, at) {
  const ps = sheets.find((s) => s.kind === "plc");
  if (!ps?.plc) return;
  const byIo = new Map(rows.map((r) => [r.io, r]));
  for (const ln of ps.plc.links) {
    for (const s of sheets) {
      const e = s.elems.find((x) => x.key === ln.key);
      if (!e) continue;
      // La flecha apunta al punto del circuito; el circuito, al borne.
      const ty = ln.part === "no" ? e.y + SYM : ln.part === "com" ? e.y - SYM : e.y;
      ln.at = at(s, e.x, ty);
      ln.pt = ptOf(e.x, ty);
      const by = ps.plc.y + (ln.dir === "up" ? 0 : ps.plc.h);
      const back = at(ps, ln.x, by);
      if (ln.part === "no") {
        e.ref2 = back;
        e.ref2Pt = ptOf(ln.x, by);
      } else {
        e.ref = back;
        e.refPt = ptOf(ln.x, by);
      }
      break;
    }
    const r = ln.io ? byIo.get(ln.io) : null;
    if (r) ln.desc = ln.part === "com" ? (ln.com ?? `${ln.io} COM`) : [r.desc, r.equip.split(" ")[0]].filter(Boolean).join(" ");
  }
  // Común compartido (COM0 de Q0.0–Q0.3): todas sus salidas remiten al mismo
  // borne del módulo.
  const deCom = new Map();
  for (const s of sheets) for (const e of s.elems) if (e.com && e.ref) deCom.set(e.com, [e.ref, e.refPt]);
  for (const s of sheets) for (const e of s.elems) if (e.com && !e.ref && deCom.has(e.com)) [e.ref, e.refPt] = deCom.get(e.com);
  // Común que llega por un puente desde otro (COM1 desde COM0): remite a su
  // borne en el módulo, donde se ve el puente.
  for (const s of sheets)
    for (const e of s.elems) {
      if (!e.com || e.ref) continue;
      const t = ps.plc.terms.find((x) => x.label === e.com);
      if (!t) continue;
      const by = ps.plc.y + (t.side === "top" ? 0 : ps.plc.h);
      e.ref = at(ps, t.x, by);
      e.refPt = ptOf(t.x, by);
      const pu = (ps.plc.bridges ?? []).find((b) => b.label.endsWith(`–${e.com}`));
      if (pu) e.com = `${e.com} (puente de ${pu.label.split(" ")[1].split("–")[0]})`;
    }
}

/**
 * Hoja A4 apaisada (proporción √2) con rejilla fija: 10 columnas y filas
 * A–F, igual en todas las hojas del documento. Ancho mínimo en unidades.
 */
export const PAPER = { ratio: Math.SQRT2, minW: 1100, cols: 10, rows: 6, left: 34, top: 50, bottom: 78 };

/**
 * Punto exacto «x,y» al que apunta una referencia: con él la vista marca el
 * elemento mismo y no solo su celda (en el módulo del PLC una celda guarda
 * varios bornes).
 */
export const ptOf = (x, y) => `${Math.round(x)},${Math.round(y)}`;

/** Columna (1…10) de la rejilla en la que cae x. */
export function gridCol(s, x) {
  const g = /** @type {Grid} */ (s.grid);
  return Math.min(g.cols, Math.max(1, Math.floor((x - g.x0) / g.colW) + 1));
}

/** Fila (1…6 = A…F) de la rejilla en la que cae y. */
export function gridRow(s, y) {
  const g = /** @type {Grid} */ (s.grid);
  return Math.min(g.rows, Math.max(1, Math.floor((y - g.y0) / g.rowH) + 1));
}

/** Nombre legible del equipo: su rótulo o, si no tiene, el del tipo. */
function devName(spec, devs, id) {
  return funcText(spec, id) || devs.find((d) => d.id === id)?.def?.name || "";
}

/**
 * E/S del PLC tal como están en el circuito: dirección, borne propuesto,
 * función, equipo y común; los canales sin usar como «Libre». La columna
 * («hoja.columna») se completa cuando ya hay rejilla.
 * @param {Sheet[]} sheets
 * @returns {{ plc: string, rows: IoRow[], sources: string[][] } | null}
 */
function ioRows(sheets, devs, spec) {
  /** @type {IoRow[]} */
  const rows = [];
  /** @type {Set<string>} */
  const used = new Set();
  let plcDev = "";
  for (const s of sheets) {
    for (const e of s.elems) {
      const sameCol = s.elems.filter((x) => x.col === e.col && x !== e);
      if (e.kind === "plcin") {
        plcDev ||= e.dev;
        // Lo que alimenta la entrada: el contacto de campo más cercano encima.
        const f = sameCol.filter((x) => x.kind === "contact" && x.act !== "plc" && x.y < e.y).sort((a, b) => b.y - a.y)[0];
        rows.push({ io: e.io ?? e.cid, desc: f ? devName(spec, devs, f.dev) : "", equip: f ? `${f.label} ${f.cid}` : "", com: `COM ${e.tBot}`, at: "", sheet: s.n, x: e.x, y: e.y });
        used.add(`${e.dev}.${e.cid}`);
      } else if (e.kind === "contact" && e.act === "plc") {
        plcDev ||= e.dev;
        // Lo que manda la salida: la carga de su columna.
        const l = sameCol.filter((x) => x.kind !== "contact" && x.y > e.y).sort((a, b) => a.y - b.y)[0];
        rows.push({ io: e.io ?? e.cid, desc: l ? devName(spec, devs, l.dev) : "", equip: l ? `${l.label} ${l.tTop}-${l.tBot}` : "", com: `${e.tTop} / ${e.tBot}`, at: "", sheet: s.n, x: e.x, y: e.y });
        used.add(`${e.dev}.${e.cid}`);
      }
    }
  }
  if (!plcDev) return null;
  const plc = devs.find((d) => d.id === plcDev);
  for (const l of plc?.el.loads ?? []) {
    if (l.id === "power" || l.id === "supply" || used.has(`${plcDev}.${l.id}`)) continue;
    rows.push({ io: l.id.replace("_", "."), desc: "Libre", equip: "", com: `COM ${l.b}`, at: "", free: true });
  }
  for (const [cid, [a, b]] of Object.entries(plc?.el.contacts ?? {})) {
    if (used.has(`${plcDev}.${cid}`)) continue;
    rows.push({ io: cid.replace("_", "."), desc: "Libre", equip: "", com: `${a} / ${b}`, at: "", free: true });
  }
  const key = (r) => [/^I/.test(r.io) ? 0 : 1, ...r.io.replace(/^\D+/, "").split(".").map(Number)];
  rows.sort((a, b) => cmpArr(key(a), key(b)));
  // Borne de cada canal: el que el usuario escribió (params.bornes del PLC)
  // o uno propuesto, XI (entradas) y XQ (salidas), como regletas.
  const given = (spec.devices ?? []).find((d) => d.id === plcDev)?.params?.bornes ?? {};
  for (const r of rows) {
    const ch = r.io.replace(".", "_");
    r.ch = ch;
    const [, g = "0", n = "0"] = /^\D+(\d+)\.(\d+)/.exec(r.io) ?? [];
    if (typeof given[ch] === "string" && given[ch].trim()) r.borne = given[ch].trim();
    else {
      r.borne = `${/^I/.test(r.io) ? "XI" : "XQ"}${g === "0" ? "" : g}:${n.padStart(2, "0")}`;
      r.auto = true;
    }
  }
  // Fuentes de mando: qué hojas alimenta cada una.
  /** @type {Map<string, Set<number>>} */
  const bySrc = new Map();
  for (const s of sheets) {
    if (!s.rails) continue;
    const k = `${s.rails.top.desig ?? s.src}`;
    if (!bySrc.has(k)) bySrc.set(k, new Set());
    bySrc.get(k)?.add(s.n);
  }
  const sources = [...bySrc].map(([k, ns]) => [k, [...ns].join(" / ")]);
  return { plc: plcDev, rows, sources };
}

const IO_CW = [52, 64, 190, 130, 110, 52];
const SRC_CW = [260, 120];
const STRIP_CW = [70, 110, 200, 90];
const FT_NUMS = [1, 2, 3, 4];
/** Grupos del puente de una bornera de paso («1-2 y 3-4» → [[1,2],[3,4]]). */
const ftGroupsOf = (b) => (b && b !== "sin puente" ? String(b).split(" y ").map((g) => g.split("-").map(Number)) : []);

const BOM_CW = [26, 38, 32, 318, 168, 104, 64, 72, 150];
const BOM_X = 56;
const BOM_ROWS = 34;
const soles = (v) => v.toLocaleString("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fdate = (d) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d ?? ""));
  return m ? `${m[3]}/${m[2]}/${m[1].slice(2)}` : String(d ?? "");
};

/** Hoja en blanco de lista (tablas), del tamaño de las demás. */
function listSheet(title, kind = "list") {
  return /** @type {Sheet} */ ({ n: 0, id: "", kind, title, src: "", srcKind: "", w: 1100, h: 700, cols: 0, colW: COLW, x0: X0, elems: [], blocks: [], wires: [], dots: [], notes: [] });
}

/**
 * Lista de materiales: una o más hojas de hasta 30 filas; en la última, los
 * totales (sin IGV, IGV y con IGV) y de dónde sale cada precio. El precio
 * unitario se edita con un clic (columna «P. unit.»).
 */
function bomSheets(rows, projectPrices, list, fromLayout) {
  const out = [];
  const head = ["N°", "Cant.", "Und.", "Descripción", "Marca / código", "Desig.", "P. unit.", "Subtotal", "Fuente del precio"];
  const cells = rows.map((r, i) => {
    const p = priceOf(r, projectPrices, list);
    const src = p ? [p.store || (p.origin === "proyecto" ? "ingresado" : "lista JW"), fdate(p.date), p.status && p.status !== "reportado" ? `(${p.status})` : ""].filter(Boolean).join(" · ") : r.est ? "pendiente · cantidad estimada" : "pendiente";
    return {
      cells: [String(i + 1), String(r.qty), r.unit, r.desc, p?.brand ?? "", refsText(r.refs), p ? soles(p.price) : "—", p ? soles(p.price * r.qty) : "—", src],
      free: !p,
      at: "",
      edit: { col: 6, bom: r.key, desc: r.desc, value: p ? String(p.price) : "", brand: p?.brand ?? "", store: p?.store ?? "", date: p?.date ?? "", url: p?.url ?? "" },
    };
  });
  const pages = Math.max(1, Math.ceil(cells.length / BOM_ROWS));
  const t = bomTotals(rows, projectPrices, list);
  for (let k = 0; k < pages; k++) {
    const s = listSheet(`Lista de materiales${pages > 1 ? ` (${k + 1}/${pages})` : ""}`);
    const part = cells.slice(k * BOM_ROWS, (k + 1) * BOM_ROWS);
    const tables = [{ title: k ? "" : "Lista de materiales del tablero (precios en S/, IGV incluido)", x: BOM_X, y: 66, cw: BOM_CW, head, rows: part, rowH: 15 }];
    if (k === pages - 1) {
      const y = 66 + 20 + 15 * (part.length + 1) + 18;
      const tot = [
        ["Total sin IGV", soles(t.net)],
        [`IGV ${Math.round(0.18 * 100)} %`, soles(t.igv)],
        ["Total con IGV (desembolso)", soles(t.withIgv)],
      ];
      tables.push({ title: "", x: BOM_X + BOM_CW.slice(0, 5).reduce((a, v) => a + v, 0), y: y - 20, cw: [BOM_CW[5] + BOM_CW[6], BOM_CW[7]], head: ["Resumen", "S/"], rows: tot.map((c) => ({ cells: c, free: false, at: "" })), rowH: 15 });
      const notes = [
        t.missing ? `${t.missing} ítem(s) sin precio: el total no los incluye.` : "Todos los ítems tienen precio.",
        `Cantidades de ${fromLayout ? "gabinete, riel, canaleta y " : ""}conductores estimadas${fromLayout ? " del armado 3D" : ""}: revisar antes de comprar.`,
        "Clic en el precio unitario para escribirlo, buscarlo en una tienda o guardarlo en la lista de precios.",
      ];
      notes.forEach((n, i) => tables.push({ title: "", x: BOM_X, y: y + 15 * i, cw: [], head: [], rows: [], rowH: 15, note: n }));
    }
    s.tables = tables;
    s.bom = true;
    out.push(s);
  }
  return out;
}

/**
 * Lista de cables del tablero (del armado 3D del gabinete mural): cada cable
 * con su sección, su largo por la red de canaletas y por dónde pasa; en la
 * última hoja, los metros por sección y el llenado de cada canaleta.
 * @param {{ cables: any[], canaletas: Record<string, { cables: number, llenado: number }>, total: number, llenadoMax?: number }} cab
 */
function cablesSheets(cab) {
  const out = [];
  const coma = (v, n = 2) => Number(v).toFixed(n).replace(".", ",");
  const sec = (v) => String(v).replace(".", ",");
  const head = ["N°", "De", "A", "Color", "mm²", "Largo (m)", "Canaletas", "Observación"];
  const cw = [26, 120, 120, 84, 44, 62, 110, 406];
  const cells = cab.cables.map((c, i) => ({
    cells: [String(i + 1), c.de, c.a, c.color || "—", `${sec(c.seccion)}${c.auto ? " *" : ""}`, c.largo > 0 ? `${coma(c.largo)}${c.aprox ? " ≈" : ""}` : "—", (c.canaletas ?? []).join(" · ") || "—", (c.avisos ?? []).join("; ")],
    free: !!c.avisos?.length,
    at: "",
  }));
  const pages = Math.max(1, Math.ceil(cells.length / BOM_ROWS));
  for (let k = 0; k < pages; k++) {
    const s = listSheet(`Lista de cables${pages > 1 ? ` (${k + 1}/${pages})` : ""}`);
    const part = cells.slice(k * BOM_ROWS, (k + 1) * BOM_ROWS);
    const tables = [{ title: k ? "" : "Lista de cables del tablero (largo por la red de canaletas)", x: BOM_X, y: 66, cw, head, rows: part, rowH: 15 }];
    out.push(s);
    s.tables = tables;
    s.cables = true;
  }
  // Resumen: metros por sección y llenado de canaletas (en hoja propia si no entra).
  const porSec = new Map();
  for (const c of cab.cables) if (c.largo > 0) porSec.set(c.seccion, (porSec.get(c.seccion) ?? 0) + c.largo);
  const secRows = [...porSec].sort((a, b) => a[0] - b[0]).map(([s, l]) => ({ cells: [`${sec(s)} mm²`, coma(l), String(Math.ceil(l * 1.1))], free: false, at: "" }));
  secRows.push({ cells: ["Total", coma(cab.total), String(Math.ceil(cab.total * 1.1))], free: false, at: "" });
  const max = cab.llenadoMax ?? 0.5;
  const ductRows = Object.entries(cab.canaletas ?? {}).sort((a, b) => a[0].localeCompare(b[0], "es", { numeric: true })).map(([id, f]) => ({ cells: [id, String(f.cables), `${Math.round(f.llenado * 100)} %`, f.llenado > max ? `pasa del ${Math.round(max * 100)} %` : "bien"], free: f.llenado > max, at: "" }));
  const lastRows = cells.length - (pages - 1) * BOM_ROWS;
  const need = Math.max(secRows.length, ductRows.length) + 6;
  let s = out.at(-1);
  let y = 66 + 20 + 15 * (lastRows + 1) + 24;
  if (lastRows + need > BOM_ROWS) {
    s = listSheet("Lista de cables (resumen)");
    s.tables = [];
    s.cables = true;
    out.push(s);
    y = 66;
  }
  s.tables.push({ title: "Cable por sección", x: BOM_X, y, cw: [90, 80, 110], head: ["Sección", "Largo (m)", "Comprar +10 % (m)"], rows: secRows, rowH: 15 });
  if (ductRows.length) s.tables.push({ title: "Llenado de canaletas", x: BOM_X + 330, y, cw: [70, 60, 70, 120], head: ["Canaleta", "Cables", "Llenado", ""], rows: ductRows, rowH: 15 });
  const yN = y + 20 + 15 * (Math.max(secRows.length, ductRows.length) + 1) + 16;
  const notes = [
    "* sección automática: la menor que cumple con la protección del tramo. ≈ largo aproximado (paso por la bisagra hasta la puerta).",
    "H1 es la canaleta horizontal de arriba y las siguientes van hacia abajo; V1 es la vertical. Largos del armado 3D: cambian al mover los equipos.",
    "Corriente admisible de referencia (PVC en canaleta, 40 °C): confirmar con la norma y con el fabricante del cable antes de fabricar.",
  ];
  notes.forEach((n, i) => s.tables.push({ title: "", x: BOM_X, y: yN + 15 * i, cw: [], head: [], rows: [], rowH: 15, note: n }));
  return out;
}

/**
 * Distribución del tablero: vista frontal de la placa (equipos sobre los
 * rieles, canaletas) y de la puerta (mandos), a escala, con las medidas.
 * @param {{ W: number, H: number, D: number, plate: any[], door: any[], railsY?: number[], ductsY?: number[], ductX?: number[] }} lay
 */
function layoutSheet(lay) {
  const s = listSheet("Distribución del tablero", "layout");
  s.layout = lay;
  return s;
}

/**
 * Hoja final con la lista de E/S y el plan de bornes (como el folio de
 * regletas de un plano de tablero). Las tablas se llenan con ioTables.
 */
function ioSheet(io) {
  const n = io.rows.length;
  return /** @type {Sheet} */ ({
    n: 0,
    id: "",
    kind: "list",
    title: "Lista de E/S y bornes",
    src: "",
    srcKind: "",
    w: X0 + IO_CW.reduce((a, v) => a + v, 0) + 60,
    h: 74 + 4 * 44 + 15 * (n + io.sources.length + (io.strips?.length ?? 0)) + 140,
    cols: 0,
    colW: COLW,
    x0: X0,
    elems: [],
    blocks: [],
    wires: [],
    dots: [],
    notes: [],
  });
}

/** Tablas de la hoja de E/S: entradas, salidas y fuentes de mando. */
function ioTables(io) {
  const ins = io.rows.filter((r) => /^I/.test(r.io));
  const outs = io.rows.filter((r) => !/^I/.test(r.io));
  const rowOf = (r) => ({ cells: [r.io, `${r.borne ?? ""}${r.auto ? "*" : ""}`, r.desc, r.equip, r.com ?? "", r.at ? `/${r.at}` : ""], free: !!r.free, at: r.at, pt: r.pt, edit: { col: 1, dev: io.plc, ch: r.ch, value: r.auto ? "" : r.borne } });
  /** @type {Table[]} */
  const out = [];
  let y = 74;
  const add = (title, head, cw, rows) => {
    out.push({ title, x: X0, y, cw, head, rows, rowH: 15 });
    y += 20 + 15 * (rows.length + 1) + 24;
  };
  if (ins.length) add(`Entradas digitales ${desig(io.plc)}`, ["E/S", "Borne", "Función / dispositivo", "Equipo / contacto", "Común", "Ref."], IO_CW, ins.map(rowOf));
  if (outs.length) add(`Salidas digitales ${desig(io.plc)} (relé)`, ["E/S", "Borne", "Función", "Destino / bornes", "COM / NA", "Ref."], IO_CW, outs.map(rowOf));
  if (io.sources.length) add("Fuentes de mando", ["Fuente", "Hojas"], SRC_CW, io.sources.map((c) => ({ cells: c, free: false, at: "" })));
  if (io.strips?.length) add("Borneras de paso", ["Bornera", "Bornes usados", "Puente", "Color"], STRIP_CW, io.strips.map((c) => ({ cells: c, free: false, at: "" })));
  out.push({ title: "", x: X0, y: y - 12, cw: [], head: [], rows: [], rowH: 15, note: "Clic en un borne para escribirlo. * = propuesto automáticamente por canal (XI entradas, XQ salidas): revisar antes de fabricar." });
  return out;
}

/**
 * Lleva todas las hojas al mismo tamaño A4 apaisado y les pone la rejilla:
 * el dibujo queda arriba a la izquierda, como en un plano.
 * @param {Sheet[]} sheets
 */
function toPaper(sheets) {
  const need = (s) => Math.max(s.w, (s.h + PAPER.bottom - 70) * PAPER.ratio);
  const W = Math.round(Math.max(PAPER.minW, ...sheets.map(need)));
  const H = Math.round(W / PAPER.ratio);
  for (const s of sheets) {
    const w0 = s.w;
    // Las barras de potencia llegan hasta el nuevo borde.
    if (s.bus) for (const wr of s.wires) if (wr.pts.length === 2 && wr.pts[1][0] === w0 - 40 && s.bus.some((b) => b.y === wr.pts[0][1] && wr.pts[1][1] === b.y)) wr.pts[1][0] = W - 40;
    s.w = W;
    s.h = H;
    const x0 = PAPER.left;
    const y1 = H - PAPER.bottom;
    s.grid = { x0, colW: (W - 10 - x0) / PAPER.cols, cols: PAPER.cols, y0: PAPER.top, rowH: (y1 - PAPER.top) / PAPER.rows, rows: PAPER.rows };
  }
}

const cmpArr = (a, b) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) - (b[i] ?? 0);
  return 0;
};

/** Varios caminos a la misma carga: prefijo común, ramas en paralelo y sufijo común. */
function mergeParallel(ps) {
  if (ps.length === 1) return ps[0];
  const keys = ps.map((p) => p.map((s) => s.e.key));
  let pre = 0;
  while (keys.every((k) => k[pre] !== undefined && k[pre] === keys[0][pre])) pre++;
  let suf = 0;
  while (keys.every((k) => k.length - 1 - suf > pre - 1 && k[k.length - 1 - suf] === keys[0][keys[0].length - 1 - suf])) suf++;
  const mids = ps.map((p) => p.slice(pre, p.length - suf));
  return [...ps[0].slice(0, pre), { par: mids, key: `par(${mids.map((m) => m.map((s) => s.e.key).join("+")).join("|")})` }, ...ps[0].slice(ps[0].length - suf)];
}

/** Columnas que ocupa un camino (las ramas en paralelo van lado a lado). */
const rungWidth = (r) => Math.max(1, ...r.items.map((it) => (it.par ? it.par.length : 1)));

/** Reparte los caminos en hojas de hasta MAX_COLS columnas sin cortar un grupo que comparte prefijo. */
function chunkRungs(rs) {
  /** @type {any[][] & { part?: number }[]} */
  const out = [];
  let cur = [];
  let w = 0;
  for (const r of rs) {
    const rw = rungWidth(r);
    const shares = cur.length && itemKey(cur[cur.length - 1].items[0]) === itemKey(r.items[0]);
    if (cur.length && w + rw > MAX_COLS && !shares) {
      out.push(cur);
      cur = [];
      w = 0;
    }
    cur.push(r);
    w += rw;
  }
  if (cur.length) out.push(cur);
  if (out.length > 1) out.forEach((c, i) => (/** @type {any} */ (c).part = i + 1));
  return out;
}

const itemKey = (it) => (it.par ? it.key : it.e.key);

/**
 * Hoja de mando: árbol de prefijos comunes, columnas verticales y cargas
 * alineadas en la última fila.
 */
function controlSheet(rungs, { src, title, rep, spec, dc }) {
  // Árbol de prefijos.
  const root = { item: null, kids: /** @type {any[]} */ ([]) };
  for (const r of rungs) {
    let node = root;
    r.items.forEach((it, i) => {
      const last = i === r.items.length - 1;
      let k = node.kids.find((c) => itemKey(c.item) === itemKey(it) && !c.leaf && !last);
      if (!k) {
        k = { item: it, kids: [], leaf: last };
        node.kids.push(k);
      }
      node = k;
    });
  }
  // Filas: alto de cada ítem (los paralelos, su rama más larga).
  const h = (it) => (it.par ? Math.max(1, ...it.par.map((m) => m.length)) : 1);
  const depth = (node) => (node.leaf ? 0 : h(node.item) + Math.max(0, ...node.kids.map(depth)));
  const loadRow = Math.max(0, ...root.kids.map((k) => (k.leaf ? 0 : depth(k))));
  const colX = (c) => X0 + COLW * (c + 0.5);
  const rowY = (r) => RAIL_TOP + 26 + ROWH * (r + 0.5);
  const loadY = rowY(loadRow);
  const railBot = loadY + SYM + 34;

  /** @type {Elem[]} */
  const elems = [];
  /** @type {Wire[]} */
  const wires = [];
  /** @type {Dot[]} */
  const dots = [];
  const posRep = rep(src.pos);
  const negRep = rep(src.neg);

  const mk = (s, col, row, isLoad) => {
    const e = s.e;
    const el = /** @type {Elem} */ ({
      key: e.key,
      kind: e.kind === "contact" ? "contact" : e.lk,
      dev: e.dev,
      cid: e.cid,
      type: e.type,
      x: colX(col),
      y: isLoad ? loadY : rowY(row),
      top: rep(`${e.dev}.${s.top}`),
      bot: rep(`${e.dev}.${s.bot}`),
      tTop: s.top,
      tBot: s.bot,
      label: desig(e.dev),
      col,
    });
    // Los tiempos del cíclico van solo sobre su bobina: sus contactos dejan
    // la columna al equipo que mandan (p. ej. el selector).
    const tx = /timer-cyclic/.test(e.type) && e.kind === "contact" ? "" : funcText(spec, e.dev);
    if (tx) el.text = tx;
    if (/timer/.test(e.type)) el.mode = /timer-cyclic/.test(e.type) ? "intermitente" : String(spec.devices?.find((d) => d.id === e.dev)?.params?.mode ?? "");
    if (/selector-(2|3|key)$/.test(e.type)) el.pos = selectorNames(e.type, spec.devices?.find((d) => d.id === e.dev)?.params?.label);
    if (e.kind === "contact") {
      el.nc = e.nc;
      el.act = e.act;
      if (e.act === "plc") el.io = e.cid.replace("_", ".");
    } else if (e.lk === "plcin" || e.lk === "plcpower") el.io = e.cid === "power" || e.cid === "supply" ? "24V / M" : e.cid.replace("_", ".");
    elems.push(el);
    return el;
  };

  /**
   * Coloca un nodo del árbol. from: punto de donde baja el cable (fondo del
   * anterior); devuelve las columnas que ocupa.
   */
  const place = (node, col, row, from) => {
    const it = node.item;
    let bottom; // punto inferior del ítem: [x, y, rep]
    let w = 1;
    if (it.par) {
      // Ramas lado a lado entre dos uniones horizontales.
      const k = it.par.length;
      w = k;
      const hh = h(it);
      const yT = rowY(row) - SYM - 12;
      const yB = rowY(row + hh - 1) + SYM + 12;
      const x0 = colX(col);
      const x1 = colX(col + k - 1);
      const topRep = rep(`${it.par[0][0]?.e.dev}.${it.par[0][0]?.top}`) || from[2];
      wires.push({ pts: [[from[0], from[1]], [x0, yT]], rep: from[2] });
      wires.push({ pts: [[x0, yT], [x1, yT]], rep: from[2] });
      let bRep = "";
      // Si cada rama termina en un contacto del mismo equipo (los dos
      // contactos de un selector que alimentan la misma bobina), las ramas
      // se alinean por abajo: esos contactos quedan a la misma altura y se
      // dibujan como una sola pieza, unidos por su varilla.
      const lasts = it.par.map((m) => m[m.length - 1]?.e);
      const joint = k > 1 && lasts.every((e) => e?.kind === "contact" && e.act !== "plc" && e.dev === lasts[0].dev);
      it.par.forEach((m, j) => {
        const x = colX(col + j);
        let prev = [x, yT, from[2]];
        if (j > 0) dots.push({ x: colX(col + j - 1), y: yT, rep: from[2] });
        const off = joint ? hh - m.length : 0;
        m.forEach((s, i) => {
          const el = mk(s, col + j, row + off + i, false);
          if (joint && i === m.length - 1 && j > 0) el.linkFrom = colX(col);
          wires.push({ pts: [[prev[0], prev[1]], [x, el.y - SYM]], rep: el.top });
          prev = [x, el.y + SYM, el.bot];
        });
        if (m.length) bRep = /** @type {string} */ (prev[2]);
        wires.push({ pts: [[x, /** @type {number} */ (prev[1])], [x, yB]], rep: /** @type {string} */ (prev[2]) });
      });
      bRep ||= topRep;
      wires.push({ pts: [[x0, yB], [x1, yB]], rep: bRep });
      for (let j = 1; j < k; j++) dots.push({ x: colX(col + j - 1), y: yB, rep: bRep });
      bottom = [x0, yB, bRep];
      row += hh;
    } else {
      const el = mk(it, col, row, node.leaf);
      wires.push({ pts: [[from[0], from[1]], [el.x, el.y - SYM]], rep: el.top });
      bottom = [el.x, el.y + SYM, el.bot];
      row += 1;
      if (node.leaf) {
        // Las entradas del PLC comparten su común dentro del módulo: un solo
        // cable de COM al 0 V (se dibuja después, con el marco del módulo).
        // Las entradas del PLC terminan en una flecha hacia el borne del
        // módulo (hoja del PLC); su común va en esa hoja.
        if (el.kind === "plcin") {
          el.arrow = true;
          return 1;
        }
        wires.push({ pts: [[el.x, el.y + SYM], [el.x, railBot]], rep: el.bot });
        dots.push({ x: el.x, y: railBot, rep: negRep });
        return 1;
      }
    }
    // Hijos: el primero sigue la columna; los demás salen por una derivación.
    let c = col;
    const jy = bottom[1] + 12;
    node.kids.forEach((kid, i) => {
      const x = colX(c);
      if (i === 0) {
        if (node.kids.length > 1) wires.push({ pts: [[bottom[0], bottom[1]], [bottom[0], jy]], rep: bottom[2] });
        c += place(kid, c, row, node.kids.length > 1 ? [x, jy, bottom[2]] : bottom);
      } else {
        wires.push({ pts: [[colX(col), jy], [x, jy]], rep: bottom[2] });
        c += place(kid, c, row, [x, jy, bottom[2]]);
      }
    });
    // Puntos de derivación: en cada columna intermedia donde baja un hijo.
    if (node.kids.length > 1) {
      let cc = col;
      node.kids.forEach((kid, i) => {
        if (i < node.kids.length - 1) dots.push({ x: colX(cc), y: jy, rep: bottom[2] });
        cc += widthOf(kid);
      });
    }
    return Math.max(w, c - col);
  };
  const widthOf = (node) => {
    const w = node.item.par ? node.item.par.length : 1;
    if (node.leaf) return w;
    return Math.max(w, node.kids.reduce((a, k) => a + widthOf(k), 0));
  };

  let c = 0;
  root.kids.forEach((kid) => {
    const x = colX(c);
    dots.push({ x, y: RAIL_TOP, rep: posRep });
    c += place(kid, c, 0, [x, RAIL_TOP, posRep]);
  });
  const cols = Math.max(c, 4);
  const w = X0 + COLW * cols + 10;
  const H = railBot + 96 + 70;
  const vt = `${src.volts} V${dc ? "DC" : "AC"}`;
  return /** @type {Sheet} */ ({
    n: 0,
    id: "",
    kind: "control",
    title,
    src: src.id,
    srcKind: src.kind,
    w: Math.max(w, 760),
    h: H,
    cols,
    used: c,
    colW: COLW,
    x0: X0,
    rails: {
      top: { y: RAIL_TOP, label: dc ? `+${src.volts} V` : src.lname ?? "L", rep: posRep, desig: `${src.lname && src.via ? `${src.lname}: ` : ""}${desig(src.dev.id)} ${vt}${src.via ? ` por ${src.via}` : ""}` },
      bot: { y: railBot, label: dc ? "0 V" : src.nname ?? "N", rep: negRep },
    },
    elems,
    blocks: [],
    wires,
    dots,
    notes: [],
  });
}

/**
 * Protección general a la salida de una fuente de 2 polos: equipos en serie
 * (termomagnético, diferencial) con un polo en la fase y otro en el neutro,
 * sin nada más colgado entre uno y otro. Devuelve sus polos en orden.
 */
function headOf(src, adj, net) {
  const head = [];
  const used = new Set();
  let p = net(src.pos);
  let n = net(src.neg);
  for (let k = 0; k < 6; k++) {
    const ep = (adj.get(p) ?? []).filter((e) => !used.has(e.key));
    const en = (adj.get(n) ?? []).filter((e) => !used.has(e.key));
    if (ep.length !== 1 || en.length !== 1) break;
    const [a, b] = [ep[0], en[0]];
    if (a.kind !== "contact" || b.kind !== "contact" || a.dev !== b.dev || !/\/(breaker|rcd)$/.test(a.type)) break;
    const side = (e, at) => (net(e.ta) === at ? { cid: e.cid, top: e.a, bot: e.b } : { cid: e.cid, top: e.b, bot: e.a });
    const l = side(a, p);
    const nn = side(b, n);
    head.push({ dev: a.dev, type: a.type, l, n: nn });
    used.add(a.key).add(b.key);
    p = net(`${a.dev}.${l.bot}`);
    n = net(`${b.dev}.${nn.bot}`);
  }
  return head;
}

/**
 * Hoja de alimentación: barras L y N de la fuente, la protección general con
 * sus dos polos uno al lado del otro (la fase y el neutro la atraviesan) y
 * las barras de distribución que siguen en las hojas de potencia y mando.
 */
function supplySheet(src, head, rep, spec, subs = []) {
  const PH = 26;
  const BH = 64;
  const TRACK = 16;
  const X = X0 + 20;
  const xL = X + 70;
  const xN = xL + PH;
  const yBus = 70;
  const yB = (i) => yBus + TRACK + 40 + i * (BH + 34);
  /** @type {Block[]} */
  const blocks = [];
  /** @type {Wire[]} */
  const wires = [];
  /** @type {Dot[]} */
  const dots = [];
  let prevL = [yBus, rep(src.pos)];
  let prevN = [yBus + TRACK, rep(src.neg)];
  dots.push({ x: xL, y: yBus, rep: prevL[1] }, { x: xN, y: yBus + TRACK, rep: prevN[1] });
  head.forEach((h, i) => {
    const y = yB(i);
    const pole = (x, q) => ({ x, cid: q.cid, top: rep(`${h.dev}.${q.top}`), bot: rep(`${h.dev}.${q.bot}`), tTop: q.top, tBot: q.bot });
    const blk = /** @type {Block} */ ({ kind: /rcd/.test(h.type) ? "rcd2" : "breaker3", dev: h.dev, type: h.type, label: desig(h.dev), x: xL, y, w: PH, h: BH, poles: [pole(xL, h.l), pole(xN, h.n)] });
    const tx = funcText(spec, h.dev);
    if (tx) blk.text = tx;
    blocks.push(blk);
    wires.push({ pts: [[xL, prevL[0]], [xL, y]], rep: prevL[1] }, { pts: [[xN, prevN[0]], [xN, y]], rep: prevN[1] });
    prevL = [y + BH, rep(`${h.dev}.${h.l.bot}`)];
    prevN = [y + BH, rep(`${h.dev}.${h.n.bot}`)];
  });
  const yOut = yB(head.length) - 4;
  const w = 760;
  const x2 = w - 60;
  wires.push({ pts: [[xL, prevL[0]], [xL, yOut]], rep: prevL[1] }, { pts: [[xN, prevN[0]], [xN, yOut + TRACK]], rep: prevN[1] });
  dots.push({ x: xL, y: yOut, rep: prevL[1] }, { x: xN, y: yOut + TRACK, rep: prevN[1] });
  const xIn = xN + 50;
  const bus = [
    { y: yBus, label: "L", rep: rep(src.pos), x1: X - 20, x2: xIn, desig: `${desig(src.dev.id)} 1~ ${src.volts} V` },
    { y: yBus + TRACK, label: "N", rep: rep(src.neg), x1: X - 20, x2: xIn },
    { y: yOut, label: src.lname ?? "L", rep: prevL[1], x1: xL, x2, out: true, srcId: src.id },
    { y: yOut + TRACK, label: src.nname ?? "N", rep: prevN[1], x1: xN, x2, out: true, srcId: src.id },
  ];
  // Subdistribución (L2/N2…): cada protección de 2 polos baja de L1/N1 y
  // sale con su propio par de barras.
  let hSub = 0;
  subs.forEach((sb, i) => {
    const xs = xN + 110 + i * 150;
    const xsn = xs + PH;
    const y = yOut + TRACK + 40;
    const pole = (x, q) => ({ x, cid: q.cid, top: rep(`${sb.dev}.${q.top}`), bot: rep(`${sb.dev}.${q.bot}`), tTop: q.top, tBot: q.bot });
    const blk = /** @type {Block} */ ({ kind: /rcd/.test(sb.type) ? "rcd2" : "breaker3", dev: sb.dev, type: sb.type, label: desig(sb.dev), x: xs, y, w: PH, h: BH, poles: [pole(xs, sb.l), pole(xsn, sb.n)] });
    const tx = funcText(spec, sb.dev);
    if (tx) blk.text = tx;
    blocks.push(blk);
    wires.push({ pts: [[xs, yOut], [xs, y]], rep: prevL[1] }, { pts: [[xsn, yOut + TRACK], [xsn, y]], rep: prevN[1] });
    dots.push({ x: xs, y: yOut, rep: prevL[1] }, { x: xsn, y: yOut + TRACK, rep: prevN[1] });
    const yo = y + BH + 26;
    const repL = rep(`${sb.dev}.${sb.l.bot}`);
    const repN = rep(`${sb.dev}.${sb.n.bot}`);
    wires.push({ pts: [[xs, y + BH], [xs, yo]], rep: repL }, { pts: [[xsn, y + BH], [xsn, yo + TRACK]], rep: repN });
    dots.push({ x: xs, y: yo, rep: repL }, { x: xsn, y: yo + TRACK, rep: repN });
    const x3 = Math.min(x2, xs + 140);
    bus.push({ y: yo, label: `L${i + 2}`, rep: repL, x1: xs, x2: x3, out: true, srcId: `${src.id}:${sb.dev}` }, { y: yo + TRACK, label: `N${i + 2}`, rep: repN, x1: xsn, x2: x3, out: true, srcId: `${src.id}:${sb.dev}` });
    hSub = Math.max(hSub, yo + TRACK + 40 - (yOut + TRACK));
  });
  for (const b of bus) wires.push({ pts: [[b.x1, b.y], [b.x2, b.y]], rep: b.rep });
  return /** @type {Sheet} */ ({
    n: 0,
    id: "",
    kind: "power",
    supply: true,
    title: `Alimentación ${src.volts} VAC`,
    src: src.id,
    srcKind: "AC1",
    w,
    h: yOut + TRACK + Math.max(140, hSub + 60),
    cols: 4,
    colW: COLW,
    x0: X - 20,
    bus,
    elems: [],
    blocks,
    wires,
    dots,
    notes: [],
  });
}

/**
 * Hoja de potencia monofásica: motores de 230 VAC protegidos por guardamotor,
 * como en los planos de tablero. Barras L y N arriba; cada circuito es el
 * guardamotor con sus 3 polos lado a lado (fase por 1-2, neutro por 3-4 y
 * 5-6 con el puente 4→5), los contactos en serie de abajo (contactor) y el
 * motor M 1~. Los bornes de paso (bloques X) son conductores.
 */
function motor1Sheet(src, devs, wires0, rep, spec, drawn) {
  const uf = new UF();
  for (const [a, b] of wires0) uf.union(a, b);
  for (const dev of devs) {
    if (!/feedthrough$/.test(dev.def.type)) continue;
    for (const [a, b] of Object.values(dev.el.contacts ?? {})) uf.union(`${dev.id}.${a}`, `${dev.id}.${b}`);
  }
  const net = (t) => uf.find(t);
  /** Bornes de otros equipos (no del propio `dev`) en un nodo. */
  const others = (n, dev) => {
    const r = [];
    for (const d of devs) {
      if (d === dev || /feedthrough$/.test(d.def.type)) continue;
      for (const t of d.def.terminals ?? []) if (net(`${d.id}.${t.id}`) === n) r.push({ d, t: t.id });
    }
    return r;
  };
  const qms = devs.filter((d) => /motor-protector$/.test(d.def.type) && !drawn.has(d.id));
  /** @type {any[]} */
  const circuits = [];
  for (const qm of qms) {
    const poles = [["1", "2"], ["3", "4"], ["5", "6"]];
    // Puentes internos: el borne de abajo de un polo unido solo al de arriba de otro.
    const bridges = [];
    for (const [, bot] of poles) for (const [top] of poles) {
      const n = net(`${qm.id}.${bot}`);
      if (n === net(`${qm.id}.${top}`) && !others(n, qm).length) bridges.push([bot, top]);
    }
    const bridgedTop = new Set(bridges.map((x) => x[1]));
    const bridgedBot = new Set(bridges.map((x) => x[0]));
    // Lo que alimenta los polos (barras) y lo que sale hacia el motor.
    const feeds = poles.filter(([top]) => !bridgedTop.has(top) && others(net(`${qm.id}.${top}`), qm).length).map(([top]) => ({ t: top, n: net(`${qm.id}.${top}`) }));
    const outs = poles.filter(([, bot]) => !bridgedBot.has(bot) && others(net(`${qm.id}.${bot}`), qm).length).map(([, bot]) => bot);
    if (!feeds.length || !outs.length) continue;
    // Bajando desde cada salida: contactos en serie hasta un motor.
    let motor = null;
    const legs = [];
    for (const bot of outs) {
      let n = net(`${qm.id}.${bot}`);
      const chain = [];
      let end = null;
      for (let k = 0; k < 4 && !end; k++) {
        const here = others(n, qm);
        const m = here.find((h) => /\/motor/.test(h.d.def.type) && (h.d.el.loads ?? []).some((l) => l.a === h.t || l.b === h.t));
        if (m) {
          end = m;
          break;
        }
        // Un solo contacto de otro equipo que siga bajando.
        const nexts = [];
        for (const h of here) for (const [cid, [a, b]] of Object.entries(h.d.el.contacts ?? {})) {
          if (h.t !== a && h.t !== b) continue;
          const o = h.t === a ? b : a;
          if (net(`${h.d.id}.${o}`) !== n) nexts.push({ d: h.d, cid, top: h.t, bot: o });
        }
        if (nexts.length !== 1) break;
        chain.push(nexts[0]);
        n = net(`${nexts[0].d.id}.${nexts[0].bot}`);
      }
      if (!end || (motor && motor !== end.d)) {
        motor = null;
        break;
      }
      motor = end.d;
      legs.push({ bot, chain, mt: end.t });
    }
    if (!motor || legs.length !== outs.length) continue;
    circuits.push({ qm, feeds, bridges, legs, motor });
  }
  if (!circuits.length) return null;
  // Barras: un nodo de alimentación por barra; L la que entra por el borne 1.
  /** @type {string[]} */
  const busNets = [];
  for (const c of circuits) for (const f of c.feeds) if (!busNets.includes(f.n)) busNets.push(f.n);
  busNets.sort((a, b) => {
    const isL = (n) => circuits.some((c) => c.feeds.some((f) => f.n === n && f.t === "1"));
    return Number(isL(b)) - Number(isL(a));
  });
  const PH = 26;
  const CW = 150; // ancho de cada circuito
  const BH = 64;
  const QH = 78; // alto del guardamotor (60 × 1,3 del símbolo de QElectroTech)
  const TRACK = 16;
  const X = X0 + 20;
  const yBus0 = 70;
  const yQ = yBus0 + (busNets.length - 1) * TRACK + 34;
  const nLv = Math.max(...circuits.map((c) => Math.max(...c.legs.map((l) => l.chain.length))));
  const yLv = (k) => yQ + QH + 34 + k * (BH + 30);
  const yM = yLv(nLv);
  /** @type {Block[]} */
  const blocks = [];
  /** @type {Wire[]} */
  const wires = [];
  /** @type {Dot[]} */
  const dots = [];
  circuits.forEach((c, i) => {
    const bx = X + 50 + i * CW;
    const px = (t) => bx + Math.floor((Number(t) - 1) / 2) * PH; // 1/2 → 0, 3/4 → 1, 5/6 → 2
    const qb = /** @type {Block} */ ({
      kind: "qm3",
      dev: c.qm.id,
      type: c.qm.def.type,
      label: desig(c.qm.id),
      x: bx,
      y: yQ,
      w: 2 * PH,
      h: QH,
      poles: [["1", "2"], ["3", "4"], ["5", "6"]].map(([a, b]) => ({ x: px(a), cid: `${a}-${b}`, top: rep(`${c.qm.id}.${a}`), bot: rep(`${c.qm.id}.${b}`), tTop: a, tBot: b })),
    });
    const tx = funcText(spec, c.qm.id);
    if (tx) qb.text = tx;
    blocks.push(qb);
    // Bajadas desde las barras.
    for (const f of c.feeds) {
      const k = busNets.indexOf(f.n);
      const y = yBus0 + k * TRACK;
      wires.push({ pts: [[px(f.t), y], [px(f.t), yQ]], rep: rep(`${c.qm.id}.${f.t}`) });
      dots.push({ x: px(f.t), y, rep: rep(`${c.qm.id}.${f.t}`) });
    }
    // Puentes (6→3 en monofásico): bajan, pasan por fuera a la derecha del
    // guardamotor y entran por arriba al otro polo, como en los planos de
    // tablero; nunca atraviesan el símbolo.
    c.bridges.forEach(([bot, top], j) => {
      const xr = bx + 2 * PH + 18 + j * 6;
      const yb = yQ + QH + 8 + j * 6;
      const yt = yQ - 10 - j * 6;
      wires.push({ pts: [[px(bot), yQ + QH], [px(bot), yb], [xr, yb], [xr, yt], [px(top), yt], [px(top), yQ]], rep: rep(`${c.qm.id}.${bot}`) });
    });
    // Cada salida: contactos en serie y el motor.
    const mPoles = [];
    for (const leg of c.legs) {
      const x = px(leg.bot);
      let yPrev = yQ + QH;
      let repPrev = rep(`${c.qm.id}.${leg.bot}`);
      leg.chain.forEach((h, k) => {
        const y = yLv(k);
        wires.push({ pts: [[x, yPrev], [x, y]], rep: repPrev });
        blocks.push(/** @type {Block} */ ({
          kind: /rcd/.test(h.d.def.type) ? "rcd2" : /breaker/.test(h.d.def.type) ? "breaker3" : "poles3",
          dev: h.d.id,
          type: h.d.def.type,
          label: desig(h.d.id),
          x,
          y,
          w: 0,
          h: BH,
          poles: [{ x, cid: h.cid, top: rep(`${h.d.id}.${h.top}`), bot: rep(`${h.d.id}.${h.bot}`), tTop: h.top, tBot: h.bot }],
        }));
        yPrev = y + BH;
        repPrev = rep(`${h.d.id}.${h.bot}`);
      });
      wires.push({ pts: [[x, yPrev], [x, yM]], rep: repPrev });
      mPoles.push({ x, cid: leg.mt, top: rep(`${c.motor.id}.${leg.mt}`), bot: "", tTop: leg.mt, tBot: "" });
    }
    mPoles.sort((p, q) => p.x - q.x);
    blocks.push(/** @type {Block} */ ({ kind: "motor1", dev: c.motor.id, type: c.motor.def.type, label: desig(c.motor.id), x: mPoles[0].x, y: yM, w: mPoles[mPoles.length - 1].x - mPoles[0].x, h: 80, poles: mPoles }));
  });
  const w = Math.max(X + 50 + circuits.length * CW + 40, 760);
  const bus = busNets.map((n, k) => {
    const isL = circuits.some((c) => c.feeds.some((f) => f.n === n && f.t === "1"));
    const r = rep(circuits.flatMap((c) => c.feeds.filter((f) => f.n === n).map((f) => `${c.qm.id}.${f.t}`))[0]);
    return { y: yBus0 + k * TRACK, label: busNets.length === 2 ? (isL ? src.lname ?? "L" : src.nname ?? "N") : `${isL ? "L" : "N"}${k + 1}`, rep: r };
  });
  for (const b of bus) wires.push({ pts: [[X - 20, b.y], [w - 40, b.y]], rep: b.rep });
  return /** @type {Sheet} */ ({
    n: 0,
    id: "",
    kind: "power",
    title: `Potencia ${src.volts} VAC: motores`,
    src: src.id,
    srcKind: "AC1",
    w,
    h: yM + 80 + 60,
    cols: Math.max(4, Math.ceil((w - X) / COLW)),
    colW: COLW,
    x0: X - 20,
    bus: bus.map((b) => ({ ...b, desig: `${desig(src.dev.id)} 1~ ${src.volts} V` })),
    elems: [],
    blocks,
    wires,
    dots,
    notes: [],
  });
}

/**
 * Hoja de potencia: barras de la fuente trifásica arriba y bloques de 3 polos
 * por niveles (lo que alimenta cada uno), unidos por pistas horizontales.
 */
function powerSheet(src, devs, net, rep, isWired, spec, feeders = null) {
  const PH = 26; // separación entre polos
  const BW = 170; // ancho de cada bloque
  const BH = 64; // alto del cuerpo de un bloque
  const TRACK = 14;
  /** @type {Map<string, number>} nivel del nodo (0 = barras) */
  const level = new Map();
  const order = ["L1", "L2", "L3"];
  order.forEach((ph) => src.phases[ph] && level.set(net(src.phases[ph]), 0));
  /** @type {Map<string, { dev: any, level: number, poles: any[] }>} */
  const placed = new Map();
  for (let guard = 0; guard < 20; guard++) {
    let changed = false;
    for (const dev of devs) {
      if (placed.has(dev.id) || dev === src.dev) continue;
      const poles = [];
      for (const [cid, [a, b]] of Object.entries(dev.el.contacts ?? {})) {
        const ta = `${dev.id}.${a}`;
        const tb = `${dev.id}.${b}`;
        const la = level.get(net(ta));
        const lb = level.get(net(tb));
        // El borne del lado de la fuente (nivel menor) va arriba.
        if (la !== undefined && (lb === undefined || lb > la)) poles.push({ cid, top: ta, bot: tb, tTop: a, tBot: b, lv: la });
        else if (lb !== undefined && (la === undefined || la > lb)) poles.push({ cid, top: tb, bot: ta, tTop: b, tBot: a, lv: lb });
      }
      const motor = (dev.el.phaseLoads ?? []).length && !Object.keys(dev.el.contacts ?? {}).some((c) => /^[135]-[246]$/.test(c));
      if (motor) {
        // Motor: los bornes de entrada con tensión (U1 V1 W1); lo demás es su conexión interna.
        poles.length = 0;
        for (const pl of dev.el.phaseLoads) for (const t of pl.terminals) {
          const lv = level.get(net(`${dev.id}.${t}`));
          if (lv !== undefined && !poles.some((p) => net(p.top) === net(`${dev.id}.${t}`))) poles.push({ cid: t, top: `${dev.id}.${t}`, bot: "", tTop: t, tBot: "", lv });
        }
      }
      if (!poles.length) continue;
      const lv = Math.max(...poles.map((p) => p.lv)) + 1;
      placed.set(dev.id, { dev, level: lv, poles, motor: !!motor });
      // Protección de 2 polos entre dos fases directo de las barras (mando de
      // 220 VAC, fuente de 24 V): su salida es un circuito de mando con hoja
      // propia, no potencia; no se sigue bajando por ella.
      if (feeders && lv === 1 && poles.length === 2 && /\/(breaker|rcd)$/.test(dev.def.type)) {
        feeders.push({ id: dev.id, dev, pos: poles[0].bot, neg: poles[1].bot, kind: "AC", volts: src.volts });
        continue;
      }
      for (const p of poles) if (p.bot && !level.has(net(p.bot))) level.set(net(p.bot), lv);
      changed = true;
    }
    if (!changed) break;
  }
  if (!placed.size) return null;
  const blocks = [...placed.values()];
  const maxLv = Math.max(...blocks.map((b) => b.level));
  // Pistas: nodos que llegan a cada nivel.
  /** @type {Map<number, string[]>} */
  const tracks = new Map();
  tracks.set(1, order.filter((ph) => src.phases[ph]).map((ph) => net(src.phases[ph])));
  for (let lv = 2; lv <= maxLv; lv++) {
    const ns = [];
    for (const b of blocks.filter((x) => x.level === lv)) for (const p of b.poles) if (!ns.includes(net(p.top)) && level.get(net(p.top)) !== 0) ns.push(net(p.top));
    tracks.set(lv, ns);
  }
  // Orden en cada nivel: por el promedio de la posición de lo que lo alimenta.
  /** @type {Map<string, number>} x de cada borne de salida ya dibujado */
  const outX = new Map();
  const X = X0 + 20;
  let y = 70;
  /** @type {Block[]} */
  const out = [];
  /** @type {Wire[]} */
  const wires = [];
  /** @type {Dot[]} */
  const dots = [];
  const bus = [];
  let maxX = X + BW;
  const lvY = new Map();
  // Primero calculamos y por nivel.
  for (let lv = 1; lv <= maxLv; lv++) {
    const n = (tracks.get(lv) ?? []).length;
    const trackY0 = y;
    lvY.set(lv, { trackY0, top: trackY0 + (n - 1) * TRACK + 26 });
    y = trackY0 + (n - 1) * TRACK + 26 + BH + 30;
  }
  for (let lv = 1; lv <= maxLv; lv++) {
    const row = blocks.filter((b) => b.level === lv);
    const bary = (b) => {
      const xs = b.poles.map((p) => outX.get(net(p.top))).filter((v) => v !== undefined);
      return xs.length ? xs.reduce((a, v) => a + v, 0) / xs.length : devs.indexOf(b.dev) * 1e-3;
    };
    if (lv > 1) row.sort((a, b) => bary(a) - bary(b));
    const { top } = lvY.get(lv);
    row.forEach((b, i) => {
      b.poles.sort((p, q) => natural(p.tTop, q.tTop));
      const bx = X + 40 + i * BW;
      const kind = b.motor ? "motor3" : /motor-protector/.test(b.dev.def.type) ? "qm3" : /overload/.test(b.dev.def.type) ? "thermal3" : /rcd/.test(b.dev.def.type) ? "rcd2" : /breaker/.test(b.dev.def.type) ? "breaker3" : /vfd/.test(b.dev.def.type) ? "vfd" : "poles3";
      const blk = /** @type {Block} */ ({
        kind,
        dev: b.dev.id,
        type: b.dev.def.type,
        label: desig(b.dev.id),
        x: bx,
        y: top,
        w: (b.poles.length - 1) * PH,
        h: BH,
        poles: b.poles.map((p, j) => ({ x: bx + j * PH, cid: p.cid, top: rep(p.top), bot: p.bot ? rep(p.bot) : "", tTop: p.tTop, tBot: p.tBot })),
      });
      const tx = funcText(spec, b.dev.id);
      if (tx) blk.text = tx;
      out.push(blk);
      maxX = Math.max(maxX, bx + BW);
      b.poles.forEach((p, j) => p.bot && outX.set(net(p.bot), bx + j * PH));
    });
  }
  // Pistas y bajadas.
  for (let lv = 1; lv <= maxLv; lv++) {
    const { trackY0 } = lvY.get(lv);
    const ns = tracks.get(lv) ?? [];
    ns.forEach((n, k) => {
      const ty = trackY0 + k * TRACK;
      const r = rep(n);
      const xs = [];
      // Consumidores de este nodo (en este nivel o más abajo).
      for (const b of out) for (const p of b.poles) if (net(p.top) === n) {
        xs.push(p.x);
        wires.push({ pts: [[p.x, ty], [p.x, b.y]], rep: p.top });
        dots.push({ x: p.x, y: ty, rep: r });
      }
      // Productores (salidas de bloques de arriba).
      for (const b of out) for (const p of b.poles) if (p.bot && net(p.bot) === n) {
        xs.push(p.x);
        wires.push({ pts: [[p.x, b.y + b.h], [p.x, ty]], rep: p.bot });
        dots.push({ x: p.x, y: ty, rep: r });
      }
      if (lv === 1) {
        const ph = order[k];
        bus.push({ y: ty, label: src.phases[ph].split(".").pop() ?? ph, rep: rep(src.phases[ph]) });
      } else if (xs.length) wires.push({ pts: [[Math.min(...xs), ty], [Math.max(...xs), ty]], rep: r });
    });
  }
  const w = Math.max(maxX + 40, 760);
  for (const b of bus) wires.push({ pts: [[X - 20, b.y], [w - 40, b.y]], rep: b.rep });
  const cols = Math.max(4, Math.ceil((w - X) / COLW));
  return /** @type {Sheet} */ ({
    n: 0,
    id: "",
    kind: "power",
    title: /power-3ph/.test(src.dev.def.type) ? `Potencia ${src.volts} VAC 3~` : `Potencia: salida de ${desig(src.dev.id)}`,
    src: src.id,
    srcKind: "AC3",
    w,
    h: y + 96 + 40,
    cols,
    colW: COLW,
    x0: X - 20,
    bus: bus.map((b) => ({ ...b, desig: `${desig(src.dev.id)} 3~ ${src.volts} V` })),
    elems: [],
    blocks: out,
    wires,
    dots,
    notes: [],
  });
}
