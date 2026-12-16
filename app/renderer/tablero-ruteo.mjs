// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Trazado de los cables del tablero por la red de canaletas, como en un
// armado real: el cable sale recto del borne en su dirección, dobla con radio
// hacia la ranura más cercana de la canaleta, sigue por la red de canaletas
// por el camino más corto y sale frente al borne de destino.
// Sin three.js ni DOM: se prueba con node (app/tests/tablero-ruteo.test.mjs).
// Medidas en metros; x a la derecha, y hacia arriba, z saliendo de la placa.

/** Diámetro exterior (m) de un cable unipolar flexible de tablero (tipo H07V-K) por su sección en mm². */
const DIAMETROS = [[0.5, 2.1], [0.75, 2.3], [1, 2.5], [1.5, 2.9], [2.5, 3.5], [4, 4.2], [6, 4.8], [10, 6.2], [16, 7.3]];
export function diametroCable(mm2 = 1.5) {
  const s = Number(mm2) > 0 ? Number(mm2) : 1.5;
  const fila = DIAMETROS.find(([sec]) => s <= sec + 1e-9) ?? DIAMETROS.at(-1);
  return fila[1] / 1000;
}

/**
 * Red de canaletas a partir de sus ejes: [{ id, x1, y1, x2, y2 }] (cada una
 * horizontal o vertical). Los nudos son los extremos y los cruces; dos
 * canaletas se unen si sus ejes se cortan o se tocan a menos de `tol`.
 */
export function redCanaletas(ejes, tol = 0.03) {
  const segs = ejes.map((e, i) => {
    const h = Math.abs(e.y2 - e.y1) <= Math.abs(e.x2 - e.x1);
    return h ? { id: e.id ?? `c${i}`, h, c: (e.y1 + e.y2) / 2, a: Math.min(e.x1, e.x2), b: Math.max(e.x1, e.x2), cortes: [] } : { id: e.id ?? `c${i}`, h, c: (e.x1 + e.x2) / 2, a: Math.min(e.y1, e.y2), b: Math.max(e.y1, e.y2), cortes: [] };
  });
  const uniones = [];
  for (const p of segs)
    for (const q of segs) {
      if (!p.h || q.h) continue;
      // p horizontal (y = p.c, x en [a, b]); q vertical (x = q.c, y en [a, b]).
      if (q.c < p.a - tol || q.c > p.b + tol || p.c < q.a - tol || p.c > q.b + tol) continue;
      const tp = Math.min(p.b, Math.max(p.a, q.c));
      const tq = Math.min(q.b, Math.max(q.a, p.c));
      p.cortes.push(tp);
      q.cortes.push(tq);
      uniones.push([p, tp, q, tq]);
    }
  return { segs, uniones };
}

const punto = (s, t) => (s.h ? [t, s.c] : [s.c, t]);

/** Punto de la red más cercano a (x, y): { seg, t, x, y, d }. `filtro` elige canaletas. */
export function entrada(red, x, y, filtro = () => true) {
  let best = null;
  for (const s of red.segs) {
    if (!filtro(s)) continue;
    const t = Math.min(s.b, Math.max(s.a, s.h ? x : y));
    const [px, py] = punto(s, t);
    const d = Math.hypot(px - x, py - y);
    if (!best || d < best.d) best = { seg: s, t, x: px, y: py, d };
  }
  return best;
}

/**
 * Camino más corto por dentro de las canaletas entre dos entradas (las que
 * devuelve `entrada`): { largo, puntos: [[x, y]…], tramos: [{ id, largo }…] }
 * o null si las canaletas no están unidas.
 */
export function camino(red, A, B) {
  if (!A || !B) return null;
  // Nudos: (canaleta, posición a lo largo). Aristas: a lo largo de la canaleta y en las uniones.
  const nodos = [];
  const idx = new Map();
  const nodo = (s, t) => {
    const k = `${red.segs.indexOf(s)}|${t.toFixed(5)}`;
    if (!idx.has(k)) {
      idx.set(k, nodos.length);
      nodos.push({ s, t, ady: [] });
    }
    return idx.get(k);
  };
  const a = nodo(A.seg, A.t);
  const b = nodo(B.seg, B.t);
  for (const s of red.segs) for (const t of s.cortes) nodo(s, t);
  for (const s of red.segs) {
    const enS = nodos.map((n, i) => [n, i]).filter(([n]) => n.s === s).sort((p, q) => p[0].t - q[0].t);
    for (let i = 1; i < enS.length; i++) {
      const w = enS[i][0].t - enS[i - 1][0].t;
      nodos[enS[i][1]].ady.push([enS[i - 1][1], w]);
      nodos[enS[i - 1][1]].ady.push([enS[i][1], w]);
    }
  }
  for (const [p, tp, q, tq] of red.uniones) {
    const i = nodo(p, tp);
    const j = nodo(q, tq);
    const [x1, y1] = punto(p, tp);
    const [x2, y2] = punto(q, tq);
    const w = Math.hypot(x1 - x2, y1 - y2);
    nodos[i].ady.push([j, w]);
    nodos[j].ady.push([i, w]);
  }
  const dist = nodos.map(() => Infinity);
  const prev = nodos.map(() => -1);
  const hecho = nodos.map(() => false);
  dist[a] = 0;
  for (;;) {
    let u = -1;
    for (let i = 0; i < nodos.length; i++) if (!hecho[i] && (u < 0 || dist[i] < dist[u])) u = i;
    if (u < 0 || dist[u] === Infinity) break;
    hecho[u] = true;
    if (u === b) break;
    for (const [v, w] of nodos[u].ady)
      if (dist[u] + w < dist[v]) {
        dist[v] = dist[u] + w;
        prev[v] = u;
      }
  }
  if (dist[b] === Infinity) return null;
  const orden = [];
  for (let u = b; u >= 0; u = prev[u]) orden.unshift(u);
  const puntos = orden.map((i) => punto(nodos[i].s, nodos[i].t));
  const tramos = [];
  for (let i = 1; i < orden.length; i++) {
    const p = nodos[orden[i - 1]];
    const q = nodos[orden[i]];
    if (p.s !== q.s) continue;
    const l = Math.abs(p.t - q.t);
    const last = tramos.at(-1);
    if (last?.id === p.s.id) last.largo += l;
    else tramos.push({ id: p.s.id, largo: l });
  }
  return { largo: dist[b], puntos, tramos };
}

/** Centro de la ranura más cercana a `x` en una canaleta que empieza en `x1` con ranuras cada `paso`. */
export function ranura(x, x1, paso) {
  if (!(paso > 0)) return x;
  return x1 + (Math.round((x - x1) / paso - 0.5) + 0.5) * paso;
}

const sub = (p, q) => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
const add = (p, q, k = 1) => [p[0] + q[0] * k, p[1] + q[1] * k, p[2] + q[2] * k];
const len = (p) => Math.hypot(p[0], p[1], p[2]);

/**
 * Salida de un borne a la canaleta: el cable sale recto `recto` metros en
 * la dirección `sale` (contraria a la de entrada del borne), y dobla en una
 * curva suave hasta `fin` (la ranura), a donde llega en la dirección
 * `llega`. Devuelve { puntos: [[x, y, z]…], largo }.
 */
export function salidaBorne({ pos, sale, fin, llega, recto = 0.01, pasos = 14, orto = false }) {
  const n = len(sale) || 1;
  const e = [sale[0] / n, sale[1] / n, sale[2] / n];
  const p1 = add(pos, e, recto);
  // Con `orto`: tramos rectos y quiebres de 90° o 45° (sin redondear).
  if (orto) {
    const puntos = [pos.slice(), p1, ...tramoRecto(p1, e, fin, llega)];
    let largo = 0;
    for (let i = 1; i < puntos.length; i++) largo += len(sub(puntos[i], puntos[i - 1]));
    return { puntos, largo };
  }
  const d = len(sub(fin, p1));
  const k = Math.max(0.004, d * 0.42);
  const m = len(llega) || 1;
  const c1 = add(p1, e, k);
  const c2 = add(fin, [llega[0] / m, llega[1] / m, llega[2] / m], -k);
  const puntos = [pos.slice()];
  for (let i = 0; i <= pasos; i++) {
    const t = i / pasos;
    const u = 1 - t;
    puntos.push([0, 1, 2].map((j) => u * u * u * p1[j] + 3 * u * u * t * c1[j] + 3 * u * t * t * c2[j] + t * t * t * fin[j]));
  }
  let largo = 0;
  for (let i = 1; i < puntos.length; i++) largo += len(sub(puntos[i], puntos[i - 1]));
  return { puntos, largo };
}

const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
const unit = (p) => {
  const n = len(p) || 1;
  return [p[0] / n, p[1] / n, p[2] / n];
};

/**
 * Tramo de un cable como lo tiende un tablerista (y lo dibuja EPLAN): desde
 * `p` en la dirección `dir` hasta `fin`, a donde llega en la dirección
 * `llega`, con tramos rectos y quiebres de 90° o 45°. Devuelve las esquinas
 * (sin `p`), para redondearlas con `esquinas`.
 */
export function tramoRecto(p, dir, fin, llega) {
  const e = unit(dir);
  const l = unit(llega);
  const out = [];
  let q = p;
  // Dirección distinta de la de llegada: un quiebre a 90° donde se alinea.
  if (Math.abs(dot(e, l)) < 0.98) {
    const a = dot(sub(fin, q), e);
    if (a > 1e-4) {
      q = add(q, e, a);
      out.push(q);
    }
  }
  // Lo que falta, de costado a la dirección de llegada: un quiebre a 45°
  // (o a 90° si no hay largo para la diagonal) y recto hasta el final.
  const d = sub(fin, q);
  const ad = dot(d, l);
  const o = sub(d, [l[0] * ad, l[1] * ad, l[2] * ad]);
  const no = len(o);
  if (no > 1e-4) {
    const a = ad - no;
    if (a > 0.002) {
      const q1 = add(q, l, a / 2);
      out.push(q1, add(add(q1, o), l, no));
    } else out.push(q, add(q, o));
  }
  out.push(fin.slice());
  return out.filter((v, i, arr) => !i || len(sub(v, arr[i - 1])) > 1e-5);
}

/**
 * Esquinas redondeadas: la polilínea `pts` (quiebres en ángulo) con cada
 * quiebre doblado con radio `r` (como dobla un cable), en puntos.
 * El radio se achica si el tramo es corto.
 */
export function esquinas(pts, r = 0.006, pasos = 6) {
  const p = pts.filter((v, i, arr) => !i || len(sub(v, arr[i - 1])) > 1e-5);
  if (p.length < 3) return p.map((v) => v.slice());
  const out = [p[0].slice()];
  for (let i = 1; i < p.length - 1; i++) {
    const a = sub(p[i - 1], p[i]);
    const b = sub(p[i + 1], p[i]);
    const la = len(a);
    const lb = len(b);
    const cos = dot(a, b) / (la * lb);
    if (cos < -0.999) {
      out.push(p[i].slice());
      continue;
    }
    // Recorte de cada lado: lo del radio, sin pasar la mitad del tramo.
    const ang = Math.acos(Math.max(-1, Math.min(1, cos)));
    const k = Math.min(r / Math.tan(ang / 2), la / 2, lb / 2);
    const c1 = add(p[i], unit(a), k);
    const c2 = add(p[i], unit(b), k);
    for (let j = 0; j <= pasos; j++) {
      const t = j / pasos;
      const u = 1 - t;
      out.push([0, 1, 2].map((m) => u * u * c1[m] + 2 * u * t * p[i][m] + t * t * c2[m]));
    }
  }
  out.push(p.at(-1).slice());
  return out.filter((v, i, arr) => !i || len(sub(v, arr[i - 1])) > 1e-6);
}

/**
 * Llenado de cada canaleta: suma de las secciones exteriores de los cables
 * que pasan por ella frente a su sección útil. `cables`: [{ d (m), tramos:
 * [{ id }] }]; `util`: sección útil de la canaleta en m². Devuelve
 * { id: { cables, area (m²), llenado (0…1) } }.
 */
export function llenado(cables, util) {
  const out = {};
  for (const c of cables) {
    const area = (Math.PI * c.d * c.d) / 4;
    for (const id of new Set((c.tramos ?? []).map((t) => t.id))) {
      const o = (out[id] ??= { cables: 0, area: 0, llenado: 0 });
      o.cables++;
      o.area += area;
      o.llenado = util > 0 ? o.area / util : 0;
    }
  }
  return out;
}
