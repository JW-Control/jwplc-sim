// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Biblioteca de piezas JW Panel en el tablero 3D: qué ficha le toca a cada
// equipo de la escena y cómo se llaman en la ficha los bornes del Sim.
// Sin three.js ni DOM: se prueba con node (app/tests/biblioteca.test.mjs).
//
// Regla: una ficha se usa solo si es de la misma clase de pieza y del mismo
// cuerpo (polos, modelo). Si el calibre no coincide se toma otra de la misma
// serie, que mide lo mismo; el calibre lo sigue poniendo la escena.

const base = (t) => String(t ?? "").split("/").pop();
const num = (v) => Number(String(v ?? "").replace(",", ".").replace(/[^\d.]/g, ""));

/**
 * Clase de pieza de la biblioteca (campo «tipo» de la ficha) para cada tipo
 * de equipo del Sim, con el filtro de cuerpo y el orden de preferencia.
 */
const CLASES = {
  breaker: {
    tipo: "breaker",
    cabe: (d, f) => Number(f.electrico?.polos) === (parseInt(String(d.params?.poles ?? "1"), 10) || 1),
    mejor: (d, f) => (Number(f.electrico?.in_a) === num(d.params?.In ?? 6) ? 2 : 0) + (String(f.electrico?.curva ?? "") === String(d.params?.curve ?? "C") ? 1 : 0),
  },
  // La red monofásica se dibuja como su interruptor general de 2 polos.
  "power-230vac": { tipo: "breaker", cabe: (_d, f) => Number(f.electrico?.polos) === 2, mejor: (_d, f) => Number(f.electrico?.in_a) || 0 },
  rcd: { tipo: "rcd", cabe: (_d, f) => Number(f.electrico?.polos ?? 2) === 2 },
  "motor-protector": {
    tipo: "mpcb",
    mejor: (d, f) => {
      const [lo, hi] = String(d.params?.range ?? "").replace(/\s*A$/, "").split("-").map(num);
      const r = f.electrico?.ajuste_a;
      return Array.isArray(r) && r[0] === lo && r[1] === hi ? 1 : 0;
    },
  },
  contactor: { tipo: "contactor", cabe: (d) => !d.conTermico },
  "power-24vdc": { tipo: "power-24vdc", cabe: (d, f) => String(d.params?.model ?? "") === "MDR-20" && Number(f.electrico?.salida_a) === 1 },
  "timer-cyclic": { tipo: "timer" },
  // Relé de interfaz enchufable: solo si la bobina de la ficha es la de la escena.
  relay: { tipo: "relay", cabe: (d, f) => String(d.params?.coil ?? "24VDC") === `${Number(f.electrico?.bobina_vdc)}VDC` },
  // Puerta (22 mm). El piloto es el mismo cuerpo en todos los colores: el
  // color de la lente lo pone la escena.
  lamp: { tipo: "pilot", mejor: (d, f) => (String(f.id).includes(String(d.params?.color ?? "verde")) ? 1 : 0) },
  buzzer: { tipo: "buzzer" },
  "selector-3": { tipo: "selector" },
};

/**
 * Nombre del borne en la ficha para cada borne del Sim, cuando no se llaman
 * igual. Lo que no está aquí se busca por nombre exacto y, si no, por el que
 * empieza igual («1» → «1L1», «13» → «13NO»).
 */
const BORNES = {
  "power-230vac": { L: "2", N: "4" },
  rcd: { 3: "N1", 4: "N2" },
  buzzer: { "+": "X1", "-": "X2" },
  "power-24vdc": { "+V1": "+V", "+V2": "+V", "-V1": "-V", "-V2": "-V", PE: "FG", DCOK1: "DC OK", DCOK2: "DC OK" },
};

/** Ficha de la biblioteca para un equipo de la escena, o null. */
export function piezaPara(d, piezas) {
  if (!Array.isArray(piezas) || !piezas.length) return null;
  // Elegida a mano en el equipo (parámetro «pieza» = id de la ficha).
  const fija = d?.params?.pieza ? piezas.find((f) => f.id === d.params.pieza) : null;
  if (fija) return fija;
  const c = CLASES[base(d?.type)];
  if (!c) return null;
  let best = null;
  let bs = -1;
  for (const f of piezas) {
    if (f.tipo !== c.tipo || !f.modelo?.glb) continue;
    if (c.cabe && !c.cabe(d, f)) continue;
    const s = c.mejor ? c.mejor(d, f) : 0;
    if (s > bs) [best, bs] = [f, s];
  }
  return best;
}

/** Borne de la ficha que corresponde al borne `tid` del equipo del Sim, o null. */
export function borneDe(d, ficha, tid) {
  const bs = ficha?.bornes ?? [];
  const alias = BORNES[base(d?.type)]?.[tid];
  const want = alias ?? tid;
  return bs.find((b) => b.nombre === want) ?? (alias ? null : bs.find((b) => new RegExp(`^${String(tid).replace(/[^\w+-]/g, "\\$&")}(?![0-9])`).test(b.nombre))) ?? null;
}

/**
 * Caja de la pieza en metros, en sus ejes (origen: eje del riel sobre el
 * plano de apoyo del riel): { w, h, d, cx, cy }. Sale de la envolvente
 * estática y, si falta, de las medidas.
 */
export function cajaDe(ficha) {
  const e = ficha?.envolvente_mm?.estatica;
  const m = ficha?.medidas_mm ?? {};
  if (Array.isArray(e?.min) && Array.isArray(e?.max)) {
    return { w: (e.max[0] - e.min[0]) / 1000, h: (e.max[1] - e.min[1]) / 1000, d: e.max[2] / 1000, cx: (e.max[0] + e.min[0]) / 2000, cy: (e.max[1] + e.min[1]) / 2000 };
  }
  return { w: Number(m.ancho) / 1000, h: Number(m.alto) / 1000, d: Number(m.fondo) / 1000, cx: 0, cy: 0 };
}

/**
 * Bornes del equipo según la ficha, para el cableado del tablero:
 * { tid: { pos: [x, y, z] en metros (ejes de la pieza), dir: [x, y, z],
 * arriba: el cable llega desde arriba } }. Los bornes del Sim que la ficha
 * no tiene no aparecen (el tablero los ubica como siempre).
 */
export function bornesPara(d, ficha, tids) {
  const out = {};
  for (const tid of tids ?? []) {
    const b = borneDe(d, ficha, tid);
    if (!b || !Array.isArray(b.pos_mm)) continue;
    const dir = Array.isArray(b.dir) ? b.dir : [0, -1, 0];
    out[tid] = { nombre: b.nombre, pos: b.pos_mm.map((v) => v / 1000), dir, arriba: dir[1] < 0 || (dir[1] === 0 && b.pos_mm[1] >= 0) };
  }
  return out;
}

/** Datos de la ficha que siguen sin confirmar y bloquean planos de taller: [{ campo, estado }]. */
export function pendientesDe(ficha) {
  return (ficha?.avisos_exportacion ?? []).filter((a) => a?.nivel === "bloquea").map((a) => ({ campo: String(a.campo ?? ""), estado: String(a.estado ?? "") }));
}
