// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Sección de los cables del tablero (campo «seccion» de cada cable de la
// escena, en mm²) y su revisión:
//
//   1. Contra la protección: la corriente admisible del cable debe ser al
//      menos la nominal de la protección que lo alimenta (termomagnético,
//      guardamotor, fusible o la fuente de 24 V). Se busca la protección
//      siguiendo los cables y lo que deja pasar la corriente (contactos de
//      contactores, relés, mandos, diferencial, borneras).
//   2. Contra el borne: la sección debe entrar en el borne (rango de la ficha
//      de la pieza, si la hay).
//
// Un cable sin sección la toma «automática»: la menor sección normalizada
// que cumple con su protección (1 mm² como mínimo; 1,5 mm² si no se
// encuentra protección).
//
// CORRIENTE ADMISIBLE: valores de referencia para cable de cobre con
// aislamiento de PVC dentro de canaleta de tablero (IEC 60204-1, tabla 6,
// método B1, 40 °C). Están escritos de memoria de esa tabla y NO se han
// cotejado con la norma: confirmar antes de fabricar.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.JwsimCables = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const ADMISIBLE = [[0.5, 6], [0.75, 8.6], [1, 10.3], [1.5, 13.5], [2.5, 18.3], [4, 24], [6, 31], [10, 44], [16, 59]];
  const SECCIONES = ADMISIBLE.map(([s]) => s);
  const base = (t) => String(t ?? "").split("/").pop();
  const num = (v) => Number(String(v ?? "").replace(",", ".").replace(/[^\d.]/g, ""));

  /** Corriente admisible (A) de una sección en mm²; null si no es normalizada. */
  function admisible(mm2) {
    const f = ADMISIBLE.find(([s]) => Math.abs(s - Number(mm2)) < 1e-9);
    return f ? f[1] : null;
  }
  /** Menor sección normalizada que admite `amps` (desde `min` mm²). */
  function seccionPara(amps, min = 1) {
    const f = ADMISIBLE.find(([s, a]) => s >= min - 1e-9 && a >= amps);
    return f ? f[0] : ADMISIBLE.at(-1)[0];
  }

  const FUENTES_24 = { "MDR-60": 2.5, "MDR-20": 1, "HDR-60": 2.5, "NDR-120": 5 };
  /** Protecciones: bornes del lado de la carga y corriente nominal (A). */
  const PROTECCION = {
    breaker: (p) => ({ bornes: ["2", "4", "6"], amps: num(p.In ?? 6) }),
    "motor-protector": (p) => ({ bornes: ["2", "4", "6"], amps: num(String(p.range ?? "2.5-4 A").split("-")[1]) }),
    fuse: (p) => ({ bornes: ["2"], amps: num(p.In ?? 2) }),
    "power-24vdc": (p) => ({ bornes: ["+V1", "+V2", "-V1", "-V2"], amps: FUENTES_24[p.model ?? "MDR-60"] ?? 2.5 }),
  };
  /** Lo que deja pasar la corriente de un borne a otro (no protege). */
  const P3 = [["1", "2"], ["3", "4"], ["5", "6"]];
  const PASO = {
    contactor: [...P3, ["13", "14"], ["21", "22"]],
    "overload-relay": [...P3, ["95", "96"], ["97", "98"]],
    rcd: [["1", "2"], ["3", "4"]],
    relay: [["11", "12"], ["11", "14"], ["21", "22"], ["21", "24"]],
    "relay-4": [1, 2, 3, 4].flatMap((k) => [[`${k}1`, `${k}2`], [`${k}1`, `${k}4`]]),
    "timer-relay": [["15", "16"], ["15", "18"]],
    "timer-cyclic": [["15", "16"], ["15", "18"], ["25", "26"], ["25", "28"]],
    feedthrough: [1, 2, 3, 4].map((n) => [`${n}A`, `${n}B`]),
  };
  const MANDO = [["13", "14"], ["21", "22"], ["11", "12"], ["23", "24"]];
  const esMando = (t) => /^(pushbutton|selector|emergency-stop)/.test(t);

  /**
   * Revisa los cables de la escena. `rangoBorne(end)` devuelve [mín, máx] en
   * mm² del borne «equipo.borne» o null si no se sabe. Devuelve, por cable
   * (mismo orden que spec.wiring): { seccion, auto, admisible, proteccion:
   * { id, amps } | null, avisos: [{ tipo: "chica" | "no-entra" | "delgada" |
   * "no-normalizada", texto }] }.
   */
  function revisar(spec, { rangoBorne = () => null } = {}) {
    const wiring = spec?.wiring ?? [];
    const padre = new Map();
    const raiz = (k) => {
      if (!padre.has(k)) padre.set(k, k);
      let r = k;
      while (padre.get(r) !== r) r = padre.get(r);
      padre.set(k, r);
      return r;
    };
    const unir = (a, b) => padre.set(raiz(a), raiz(b));
    for (const w of wiring) if (w?.from && w?.to) unir(w.from, w.to);
    const protecciones = [];
    for (const d of spec?.devices ?? []) {
      const t = base(d.type);
      const pr = PROTECCION[t]?.(d.params ?? {});
      if (pr) protecciones.push({ id: d.id, amps: pr.amps, bornes: pr.bornes.map((b) => `${d.id}.${b}`) });
      for (const [a, b] of PASO[t] ?? (esMando(t) ? MANDO : [])) unir(`${d.id}.${a}`, `${d.id}.${b}`);
    }
    // Protección de cada tramo: la de mayor corriente que lo alimenta.
    const prot = new Map();
    for (const p of protecciones)
      for (const b of p.bornes) {
        if (!padre.has(b)) continue;
        const r = raiz(b);
        if (!prot.has(r) || prot.get(r).amps < p.amps) prot.set(r, { id: p.id, amps: p.amps });
      }
    return wiring.map((w) => {
      const p = w?.from ? prot.get(raiz(w.from)) ?? null : null;
      const auto = !(Number(w?.seccion) > 0);
      const seccion = auto ? (p ? seccionPara(p.amps) : 1.5) : Number(w.seccion);
      const iz = admisible(seccion);
      const avisos = [];
      if (iz == null) avisos.push({ tipo: "no-normalizada", texto: `${seccion} mm² no es una sección normalizada` });
      else if (p && iz < p.amps) avisos.push({ tipo: "chica", texto: `${seccion} mm² admite ${iz} A y su protección ${p.id} es de ${p.amps} A: usar ${seccionPara(p.amps)} mm² o más` });
      for (const end of [w?.from, w?.to]) {
        const r = end ? rangoBorne(end) : null;
        if (!Array.isArray(r)) continue;
        if (seccion > r[1] + 1e-9) avisos.push({ tipo: "no-entra", texto: `${seccion} mm² no entra en el borne ${end} (máx. ${r[1]} mm²)` });
        else if (seccion < r[0] - 1e-9) avisos.push({ tipo: "delgada", texto: `${seccion} mm² es muy delgado para el borne ${end} (mín. ${r[0]} mm²)` });
      }
      return { seccion, auto, admisible: iz, proteccion: p, avisos };
    });
  }

  return { SECCIONES, admisible, seccionPara, revisar };
});
