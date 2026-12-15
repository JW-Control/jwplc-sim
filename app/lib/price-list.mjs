// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Lista de precios del usuario para la lista de materiales del plano IEC.
//
// Es un JSON que el usuario elige (y que puede vivir fuera de este
// repositorio, p. ej. en la carpeta de compras de su empresa): se reutiliza
// en todos los proyectos. Formato:
//   { "format": "jwsim-precios/1", "moneda": "PEN", "igvIncluido": true,
//     "items": { "<clave de la fila>": { price, brand, store, date, url, status, desc } } }
// La ruta elegida se recuerda en preferencias.json (clave «listaPrecios»).
// La variable JWSIM_PRECIOS la fija (pruebas, instalaciones de taller).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const FORMAT = "jwsim-precios/1";

/** Ruta de la lista de precios activa, o "" si no hay. */
export function listPath(prefFile) {
  if (process.env.JWSIM_PRECIOS) return process.env.JWSIM_PRECIOS;
  try {
    return String(JSON.parse(readFileSync(prefFile, "utf8"))?.listaPrecios ?? "");
  } catch {
    return "";
  }
}

export function setListPath(prefFile, path) {
  let cur = {};
  try {
    cur = JSON.parse(readFileSync(prefFile, "utf8")) ?? {};
  } catch {}
  writeFileSync(prefFile, `${JSON.stringify({ ...cur, listaPrecios: path || undefined }, null, 2)}\n`);
}

/** Ítems de la lista (vacío si no existe o no se puede leer). */
export function readList(path) {
  if (!path || !existsSync(path)) return { path, items: {}, ok: false };
  try {
    const j = JSON.parse(readFileSync(path, "utf8"));
    return { path, items: j?.items && typeof j.items === "object" ? j.items : {}, ok: true };
  } catch (err) {
    return { path, items: {}, ok: false, error: String(err.message ?? err) };
  }
}

/** Guarda (o quita, con entry = null) el precio de una clave en la lista. */
export function writeItem(path, key, entry) {
  if (!path) throw new Error("No hay una lista de precios elegida");
  let j = { format: FORMAT, moneda: "PEN", igvIncluido: true, items: {} };
  if (existsSync(path)) j = { ...j, ...JSON.parse(readFileSync(path, "utf8")) };
  j.items ??= {};
  if (entry) j.items[key] = entry;
  else delete j.items[key];
  j.items = Object.fromEntries(Object.entries(j.items).sort((a, b) => a[0].localeCompare(b[0])));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(j, null, 2)}\n`);
  return j.items;
}

// Tiendas en línea con catálogo público y precios (Shopify: /search/suggest.json).
export const STORES = [{ id: "syz", name: "SyZ Cominsa", base: "https://syzcominsa.pe" }];

/**
 * Busca un producto en la tienda: título, marca, precio (S/, como lo
 * publica la tienda), si hay stock y el enlace.
 */
export async function searchStore(q, storeId = "syz", limit = 10) {
  const st = STORES.find((s) => s.id === storeId) ?? STORES[0];
  const url = `${st.base}/search/suggest.json?q=${encodeURIComponent(q)}&resources%5Btype%5D=product&resources%5Blimit%5D=${limit}`;
  const r = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 (jwplc-sim)" }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`${st.name}: HTTP ${r.status}`);
  const j = await r.json();
  return (j?.resources?.results?.products ?? []).map((p) => ({
    title: String(p.title ?? ""),
    brand: String(p.vendor ?? ""),
    price: Number(p.price),
    available: !!p.available,
    url: `${st.base}${String(p.url ?? "").split("?")[0]}`,
    store: st.name,
  }));
}
