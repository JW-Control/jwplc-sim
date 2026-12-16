// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Planta 3D armable (modo «Armar»): catálogo de piezas por categorías, piezas
// de ambiente sin E/S (plataforma, escalera, baranda, cerco, pisos…) y
// edición de la planta con el mouse: arrastrar para mover sobre una rejilla
// de 0,5 m (o 0,25 m), R para girar 90°, Supr para quitar.
//
// Dónde queda cada cosa (todo en la escena, se deshace con Ctrl+Z):
//   - equipo con E/S → su p3 { x, z, r } en scene.devices (crear uno aquí lo
//     crea también en el esquema, sin cablear);
//   - tablero → scene.plant3d.panel;
//   - piezas de ambiente → scene.plant3d.pieces[] { id, kind, x, z, r, params };
//   - tablero armado a mano («Armar el tablero», malla de 5 cm o 2,5 cm) →
//     scene.plant3d.panel.size [ancho, alto] y .layout { id: [x, y] } en
//     metros desde la esquina inferior izquierda de la placa de montaje.
// scene3d.js dibuja la planta (rebuild) y marca cada grupo movible con
// userData.arm = { kind: "dev" | "panel" | "piece", id }.
import * as THREE from "three";

const deg = (r) => THREE.MathUtils.degToRad(r ?? 0);

/**
 * Huella del grupo sobre el piso (caja en coordenadas del mundo), sin los
 * rótulos: es lo que se alinea a la rejilla, no el origen del modelo (que en
 * unos equipos es una esquina y en otros el centro).
 */
export function footprint(g) {
  const bb = new THREE.Box3();
  g.updateMatrixWorld(true);
  // Solo el cuerpo del equipo: lo que tenía al alinearse la primera vez. Los
  // sensores y balizas que se le pegan después sobresalen sin correrlo.
  if (!g.userData.body) g.userData.body = [...g.children];
  for (const c of g.userData.body) c.traverse((o) => {
    if (o.userData?.isLabel || o.isSprite || !o.isMesh) return;
    let p = o.parent;
    while (p && p !== g) {
      if (p.userData?.isLabel) return;
      p = p.parent;
    }
    bb.expandByObject(o, false);
  });
  return bb;
}

/**
 * Lleva la huella del grupo a la rejilla: su esquina de menor x y menor z
 * cae en una línea. mode "ceil" solo corre hacia +x/+z (acomodo automático,
 * para no pisar al vecino); "round" va a la línea más cercana.
 * Devuelve cuánto se corrió { dx, dz }.
 */
export function gridAlign(g, grid = 0.5, mode = "round") {
  const bb = footprint(g);
  if (bb.isEmpty()) return { dx: 0, dz: 0 };
  const f = mode === "ceil" ? Math.ceil : Math.round;
  const q = (v) => f(+(v / grid).toFixed(6)) * grid;
  const dx = q(bb.min.x) - bb.min.x;
  const dz = q(bb.min.z) - bb.min.z;
  g.position.x = +(g.position.x + dx).toFixed(6);
  g.position.z = +(g.position.z + dz).toFixed(6);
  return { dx, dz };
}

/** Piezas de ambiente: nombre, medidas por defecto (m) y qué medidas se editan. */
export const PIECES = {
  plataforma: { name: "Plataforma con columnas", params: { ancho: 2, largo: 2, alto: 1.5 } },
  escalera: { name: "Escalera", params: { ancho: 0.8, alto: 1.5 } },
  baranda: { name: "Baranda", params: { largo: 2 } },
  cerco: { name: "Cerco de malla", params: { largo: 2, alto: 2 } },
  poste: { name: "Poste de protección", params: {} },
  franja: { name: "Franja amarilla de piso", params: { largo: 2, ancho: 0.1 } },
  paso: { name: "Paso peatonal", params: { largo: 2, ancho: 1 } },
  piso: { name: "Piso epóxico", params: { ancho: 2, largo: 2 } },
  caja: { name: "Caja de cartón", params: {} },
  pallet: { name: "Pallet", params: {} },
  // Modelo 3D importado (.glb): params.src es el archivo en data URL, enlaces
  // une cada parte con un equipo de la escena (Extractor_1 → M1).
  modelo: { name: "Modelo 3D importado", params: { escala: 1 } },
};

/**
 * Catálogo del panel. type: equipo de la escena (con E/S; se crea también en
 * el esquema). piece: pieza de ambiente. soon: llega en la fase 3.
 */
export const CATALOG = [
  { cat: "Transporte", items: [{ name: "Cinta transportadora", type: "jwsim/conveyor" }, { name: "Alimentador de piezas", type: "jwsim/feeder" }, { name: "Caja de llegada", type: "jwsim/bin" }, { name: "Tope neumático (sobre la cinta)", mount: "tope" }, { name: "Desviador neumático (sobre la cinta)", mount: "desvio" }, { name: "Montacargas", type: "jwsim/lift" }, { name: "Puerta automática", type: "jwsim/door" }] },
  { cat: "Fluidos", items: [{ name: "Tanque", type: "jwsim/tank" }, { name: "Tubería con bomba (tanque a tanque)", tool: "pipe" }, { name: "Filtro de arena", type: "jwsim/sand-filter" }, { name: "Dosificador de cloro", type: "jwsim/chlorinator" }, { name: "Electroválvula de agua", type: "jwsim/water-valve" }, { name: "Fermentador", type: "jwsim/fermentador" }] },
  { cat: "Neumática", items: [{ name: "Cilindro con válvula 5/2 biestable", type: "jwsim/solenoid-valve-2" }, { name: "Cilindro con válvula 5/2 monoestable", type: "jwsim/solenoid-valve" }, { name: "Compresor", type: "jwsim/compressor" }, { name: "Unidad de mantenimiento FR", type: "jwsim/service-unit" }] },
  { cat: "Motores y avisos", items: [{ name: "Motor trifásico", type: "jwsim/motor-3ph" }, { name: "Motor monofásico", type: "jwsim/motor-1ph" }, { name: "Motor de 2 velocidades", type: "jwsim/motor-2v" }, { name: "Sirena", type: "jwsim/buzzer" }] },
  { cat: "Sensores", items: [{ name: "Final de carrera", sensor: "limit" }, { name: "Sensor inductivo", sensor: "inductive" }, { name: "Fotocelda", sensor: "photo" }, { name: "Sensor de nivel", sensor: "level" }] },
  { cat: "Instrumentos", items: [{ name: "Presostato", type: "jwsim/pressure-switch" }, { name: "Termostato", type: "jwsim/thermostat" }, { name: "Transmisor de presión RS-485", type: "jwsim/pressure-rs485" }, { name: "Transmisor PT100 RS-485", type: "jwsim/pt100-rs485" }, { name: "Transmisor de pH RS-485", type: "jwsim/ph-rs485" }, { name: "Analizador de cloro RS-485", type: "jwsim/chlorine-rs485" }, { name: "Interruptor de flotador", type: "jwsim/float-switch" }, { name: "Electrodos de nivel", type: "jwsim/level-electrodes" }] },
  { cat: "Red y PC", items: [{ name: "PC con JW Modbus Tool", type: "jwsim/pc-modbus-tcp" }, { name: "PC por USB (monitor serie)", type: "jwsim/usb-pc" }] },
  { cat: "Estructura", items: ["plataforma", "escalera", "baranda", "cerco", "poste"].map((k) => ({ name: PIECES[k].name, piece: k })) },
  { cat: "Ambiente", items: ["piso", "franja", "paso", "caja", "pallet"].map((k) => ({ name: PIECES[k].name, piece: k })).concat([{ name: "Importar modelo 3D (.glb)", piece: "modelo" }]) },
];

/** Dónde se ancla cada sensor del catálogo. */
const SENSOR_HOSTS = {
  limit: "una cinta, un cilindro, una puerta o una caja de llegada",
  inductive: "una cinta, un cilindro o una puerta",
  photo: "una cinta, una puerta, un alimentador o una caja de llegada",
  level: "un tanque",
};

/** Nombres de las medidas en el panel de propiedades. */
const DIMS = { ancho: "Ancho (m)", largo: "Largo (m)", alto: "Alto (m)", escala: "Escala" };

/** Roles que el Sim reconoce en las partes de un modelo importado (extras.jwsim.rol). */
export const ROLES = { extractor: "Extractor / ventilador", rotor: "Rotor (gira con su motor)", sensor: "Sensor", cubierta: "Cubierta / malla", estructura: "Estructura", muro: "Muro", puerta: "Puerta", ventana: "Ventana", piso: "Piso" };

/**
 * Dibuja una pieza de ambiente. Origen: esquina de la pieza sobre el piso
 * (x hacia la derecha, z hacia adelante), para que encaje en la rejilla.
 * h = { mat, box, cyl, meshPanel } de scene3d.js.
 */
export function buildPiece(kind, params, h) {
  const p = { ...(PIECES[kind]?.params ?? {}), ...(params ?? {}) };
  const { mat, box, cyl, meshPanel } = h;
  const g = new THREE.Group();
  const yellow = mat(0xf2b705, { metalness: 0.2, roughness: 0.55 });
  const steel = mat(0x5b6470, { metalness: 0.5, roughness: 0.45 });
  const add = (m, x, y, z) => (m.position.set(x, y, z), g.add(m), m);
  if (kind === "plataforma") {
    const W = p.ancho, L = p.largo, H = p.alto;
    add(box(W, 0.08, L, mat(0x6b737d, { metalness: 0.6, roughness: 0.35 })), W / 2, H - 0.04, L / 2);
    const nx = Math.max(1, Math.ceil(W / 3));
    const nz = Math.max(1, Math.ceil(L / 3));
    for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++) add(box(0.08, H - 0.08, 0.08, steel), 0.04 + (i * (W - 0.08)) / nx, (H - 0.08) / 2, 0.04 + (j * (L - 0.08)) / nz);
    // Vigas de borde (amarillas: borde de piso elevado).
    add(box(W, 0.06, 0.04, yellow), W / 2, H - 0.11, 0.02);
    add(box(W, 0.06, 0.04, yellow), W / 2, H - 0.11, L - 0.02);
  } else if (kind === "escalera") {
    // Sube hacia +z: un peldaño cada ~0.2 m, huella 0.25 m.
    const W = p.ancho, H = p.alto;
    const n = Math.max(2, Math.round(H / 0.2));
    const rise = H / n;
    const run = 0.25;
    for (let i = 0; i < n; i++) add(box(W, 0.04, run, mat(0x6b737d, { metalness: 0.6 })), W / 2, (i + 1) * rise - 0.02, i * run + run / 2);
    const len = Math.hypot(n * run, H);
    for (const x of [0.02, W - 0.02]) {
      const s = add(box(0.04, 0.14, len, steel), x, H / 2, (n * run) / 2);
      s.rotation.x = -Math.atan2(H, n * run);
      const rail = add(box(0.035, 0.035, len, yellow), x, H / 2 + 0.95, (n * run) / 2);
      rail.rotation.x = s.rotation.x;
      for (const t of [0.05, 0.95]) add(box(0.035, 0.95, 0.035, yellow), x, t * H + 0.475, t * n * run);
    }
  } else if (kind === "baranda") {
    const L = p.largo;
    for (const [y, th] of [[1.0, 0.04], [0.5, 0.03], [0.07, 0.14]]) add(box(L, th, 0.035, yellow), L / 2, y, 0);
    const k = Math.max(1, Math.ceil(L / 1));
    for (let i = 0; i <= k; i++) add(box(0.045, 1.02, 0.045, yellow), 0.02 + (i * (L - 0.04)) / k, 0.51, 0);
  } else if (kind === "cerco") {
    const L = p.largo, H = p.alto;
    const m = meshPanel(L - 0.06, H - 0.1, true);
    add(m, L / 2, H / 2 + 0.05, 0);
    const k = Math.max(1, Math.ceil(L / 2.5));
    for (let i = 0; i <= k; i++) add(box(0.06, H, 0.06, mat(0xe07a1f, { roughness: 0.5 })), 0.03 + (i * (L - 0.06)) / k, H / 2, 0);
    add(box(L, 0.04, 0.04, steel), L / 2, H - 0.02, 0);
  } else if (kind === "poste") {
    add(cyl(0.12, 0.02, steel, 20), 0, 0.01, 0);
    for (let i = 0; i < 6; i++) add(cyl(0.06, 0.2, mat(i % 2 ? 0x1b1e22 : 0xf2b705), 16), 0, 0.1 + i * 0.2, 0);
  } else if (kind === "franja") {
    add(box(p.largo, 0.006, p.ancho, mat(0xf2b705, { roughness: 0.7 })), p.largo / 2, 0.003, p.ancho / 2);
  } else if (kind === "paso") {
    const L = p.largo, W = p.ancho;
    const n = Math.max(2, Math.floor(L / 0.4));
    for (let i = 0; i < n; i++) add(box(L / n - 0.02, 0.006, W, mat(i % 2 ? 0xf4f5f6 : 0xf2b705, { roughness: 0.7 })), (i + 0.5) * (L / n), 0.003, W / 2);
  } else if (kind === "piso") {
    add(box(p.ancho, 0.01, p.largo, mat(0x4f8a6b, { roughness: 0.35, metalness: 0.05 })), p.ancho / 2, 0.005, p.largo / 2);
  } else if (kind === "caja") {
    add(box(0.4, 0.3, 0.3, mat(0xb98a4e, { roughness: 0.9 })), 0.2, 0.15, 0.15);
    add(box(0.41, 0.05, 0.02, mat(0xd8c49a)), 0.2, 0.28, 0.15);
  } else if (kind === "pallet") {
    const wood = mat(0xa87a3c, { roughness: 0.9 });
    for (const z of [0.05, 0.5, 0.95]) add(box(1.2, 0.1, 0.1, wood), 0.6, 0.05, z);
    for (let i = 0; i < 7; i++) add(box(0.1, 0.02, 1.0, wood), 0.06 + i * 0.18, 0.11, 0.5);
  }
  return g;
}

/**
 * Modo «Armar» sobre la vista 3D. ctx = { V, refresh() } (V: estado de
 * scene3d.js; refresh vuelve a dibujar si cambió la escena).
 */
export function setupArmar(ctx) {
  const { V } = ctx;
  const Sc = () => window.JwsimScene;
  const canvas = V.renderer.domElement;
  const host = canvas.parentElement;
  const A = { on: false, sel: null, drag: null, armed: null, helper: null, board: false, doorTab: false, pneu: "", pneuSel: "" };
  V.armar = A;
  const ray = new THREE.Raycaster();
  const ptr = new THREE.Vector2();
  const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const grid = () => Number(Sc()?.specForView?.()?.plant3d?.grid ?? 0.5) || 0.5;
  const snap = (v) => Math.round(v / grid()) * grid();
  const running = () => !!Sc()?.isRunning?.();
  const setPtr = (e) => {
    const r = canvas.getBoundingClientRect();
    ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ptr, V.camera);
  };
  const groundAt = (e) => {
    setPtr(e);
    const p = new THREE.Vector3();
    return ray.ray.intersectPlane(ground, p) ? p : null;
  };
  const armOf = (o) => {
    for (let q = o; q; q = q.parent) if (q.userData?.arm) return q;
    return null;
  };
  const pickArm = (e) => {
    setPtr(e);
    for (const h of ray.intersectObjects(V.root.children, true)) {
      if (h.object.userData?.isLabel) continue;
      const g = armOf(h.object);
      if (g) return g;
    }
    return null;
  };

  // ---- interfaz: pestaña derecha (#view3d-armar) y panel acoplado (#view3d-build)
  const btn = document.getElementById("view3d-armar") ?? Object.assign(document.createElement("button"), {
    id: "view3d-armar",
    type: "button",
    className: "view3d-armar",
    textContent: "Armar",
    title: "Armar la planta: agregar piezas, mover (arrastrar), girar (R) y quitar (Supr)",
  });
  if (!btn.isConnected) {
    btn.setAttribute("aria-pressed", "false");
    host.appendChild(btn);
  }
  const panel = document.getElementById("view3d-build") ?? Object.assign(document.createElement("aside"), {
    id: "view3d-build",
    className: "view3d-build",
  });
  panel.hidden = true;
  panel.innerHTML = `
    <div class="side-title vb-head">Armar · Posición 3D</div>
    <div class="vb-mode-tabs" role="tablist" aria-label="Zona de armado">
      <button type="button" class="seg active" id="vb-tab-plant" data-vb-mode="plant" role="tab" aria-selected="true" title="Editar posición y giro en la planta">Planta</button>
      <button type="button" class="seg" id="vb-board" data-vb-mode="board" role="tab" aria-selected="false" title="Interior del tablero: placa de montaje y riel DIN">Interior</button>
      <button type="button" class="seg" id="vb-door" data-vb-mode="door" role="tab" aria-selected="false" title="Tapa del tablero: mandos y pilotos de la puerta">Tapa</button>
    </div>
    <div class="vb-top-tools" id="vb-top-tools">
      <label class="vb-grid-ctl">Rejilla <select id="vb-grid"><option value="0.5">0,5 m</option><option value="0.25">0,25 m</option></select></label>
      <button type="button" id="vb-auto" title="Todos los equipos y el tablero vuelven a su lugar automático">Acomodo automático</button>
    </div>
    <input class="vb-search" id="vb-search" type="search" placeholder="Filtrar componentes…" aria-label="Filtrar componentes">
    <div class="vb-count" id="vb-count"></div>
    <div class="vb-list" id="vb-list"></div>
    <div class="vb-props" id="vb-props"></div>`;
  if (!panel.isConnected) host.appendChild(panel);
  const $ = (id) => panel.querySelector(`#${id}`);
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const lockedEntry = (kind, id) => {
    const spec = Sc()?.specForView?.();
    if (!spec) return false;
    if (kind === "dev") {
      const ids = V.armIndex?.get(`dev:${id}`)?.userData?.arm?.ids ?? [id];
      return ids.some((qid) => !!spec.devices?.find((d) => d.id === qid)?.locked);
    }
    if (kind === "piece") return !!(spec.plant3d?.pieces ?? []).find((q) => q.id === id)?.locked;
    return false;
  };
  const icons = () => window.JwsimComponentIcons;
  const catHdr = (cat, count) =>
    `<div class="vb-cat-name"><i class="ctree-dot" style="background:${icons()?.catColor?.(cat) ?? "#94a3b8"}"></i><span>${esc(cat)}</span><em>${count}</em></div>`;

  function boardMeshes(wantDoor) {
    const list = [];
    if (!V.panel?.group) return list;
    const seen = new Set();
    V.panel.group.traverse((o) => {
      const id = wantDoor ? o.userData?.doorDev : !o.userData?.doorDev && o.userData?.panelDev;
      if (!id || seen.has(id)) return;
      seen.add(id);
      list.push({ id, mesh: o });
    });
    return list;
  }

  function syncModeTabs() {
    const mode = A.pneu ? "pneu" : !A.board ? "plant" : A.doorTab ? "door" : "board";
    $("vb-tab-plant")?.classList.toggle("active", mode === "plant");
    $("vb-tab-plant")?.setAttribute("aria-selected", String(mode === "plant"));
    $("vb-board")?.classList.toggle("active", mode === "board");
    $("vb-board")?.classList.toggle("on", A.board);
    $("vb-board")?.setAttribute("aria-selected", String(mode === "board"));
    $("vb-door")?.classList.toggle("active", mode === "door");
    $("vb-door")?.setAttribute("aria-selected", String(mode === "door"));
    if ($("vb-door")) $("vb-door").disabled = !V.panel || V.panel.bench || !doorOf();
    if ($("vb-board")) $("vb-board").disabled = !V.panel || V.panel.bench;
    if ($("vb-top-tools")) $("vb-top-tools").hidden = A.board || !!A.pneu;
  }

  function paintList() {
    syncModeTabs();
    const q = $("vb-search").value.trim().toLowerCase();
    const spec = Sc()?.specForView?.() ?? { devices: [] };
    const plate = plateOf();

    if (A.pneu) {
      const pg = pneuGroupOf(A.pneu);
      const pn = pg?.userData?.pneu;
      let html = "";
      let n = 0;
      if (pn) {
        const items = pn.items.filter((it) => {
          const d = spec.devices.find((x) => x.id === it.id);
          const info = Sc()?.deviceInfo?.(d?.type);
          const lbl = d?.params?.label ? `${info?.name ?? ""} · ${d.params.label}` : info?.name ?? "Cilindro";
          return !q || it.id.toLowerCase().includes(q) || lbl.toLowerCase().includes(q);
        });
        if (items.length) html += catHdr(`Banco ${pn.id}`, items.length);
        for (const it of items) {
          n++;
          const d = spec.devices.find((x) => x.id === it.id);
          const info = Sc()?.deviceInfo?.(d?.type) ?? { name: "Cilindro con válvula" };
          const label = d?.params?.label ? `${info.name} · ${d.params.label}` : info.name;
          const active = A.pneuSel === it.id;
          const [lx, ly] = active && A.pneuAt ? A.pneuAt : [it.lx, it.ly];
          html += `<button type="button" class="vb-item vb-comp${active ? " armed" : ""}" data-pneu-pick="${esc(it.id)}" title="Clic para seleccionar ${esc(it.id)}">` +
            `${icons()?.svg?.(d?.type ?? "jwsim/solenoid-valve") ?? ""}<span class="vb-item-txt"><b>${esc(it.id)}</b><small>${esc(label)}</small></span>` +
            `${d?.locked ? '<em class="vb-lock-tag" title="Bloqueado">🔒</em>' : ""}<em class="vb-coord">${esc(`${fmt(lx)} · ${fmt(ly)} m`)}</em></button>`;
        }
      }
      $("vb-list").innerHTML = html || `<div class="vb-empty">Sin cilindros en este banco.</div>`;
      $("vb-count").textContent = `${n} en banco ${A.pneu}`;
      return;
    }

    if (A.board) {
      const entries = boardMeshes(A.doorTab);
      const groups = new Map();
      let n = 0;
      for (const { id, mesh } of entries) {
        const d = spec.devices.find((x) => x.id === id);
        const info = Sc()?.deviceInfo?.(d?.type) ?? { name: d?.type?.split("/")[1] ?? id, category: A.doorTab ? "Puerta" : "Tablero" };
        const cat = A.doorTab ? "Tapa / Puerta" : info.category || "Tablero";
        const label = d?.params?.label ? `${info.name} · ${d.params.label}` : info.name;
        if (q && !id.toLowerCase().includes(q) && !label.toLowerCase().includes(q) && !cat.toLowerCase().includes(q)) continue;
        n++;
        if (!groups.has(cat)) groups.set(cat, []);
        const sz = mesh.userData?.panelSize ?? [0, 0];
        const cx = A.doorTab ? mesh.position.x : plate ? mesh.position.x - sz[0] / 2 - plate.left : 0;
        const cy = A.doorTab ? mesh.position.y : plate ? mesh.position.y - sz[1] / 2 - plate.bottom : 0;
        groups.get(cat).push({ id, type: d?.type ?? "", label, coords: `${fmt(cx)} · ${fmt(cy)} m`, locked: !!d?.locked });
      }
      let html = "";
      for (const [cat, list] of groups) {
        html += catHdr(cat, list.length);
        for (const it of list) {
          const active = A.boardSel === it.id && A.boardDoor === A.doorTab;
          html += `<button type="button" class="vb-item vb-comp${active ? " armed" : ""}" data-board-pick="${esc(it.id)}" data-door="${A.doorTab ? 1 : 0}" title="${esc(it.id)} · ${esc(it.label)}">` +
            `${icons()?.svg?.(it.type) ?? ""}<span class="vb-item-txt"><b>${esc(it.id)}</b><small>${esc(it.label)}</small></span>` +
            `${it.locked ? '<em class="vb-lock-tag" title="Bloqueado">🔒</em>' : ""}<em class="vb-coord">${esc(it.coords)}</em></button>`;
        }
      }
      $("vb-list").innerHTML = html || `<div class="vb-empty">${A.doorTab ? "Sin mandos en la tapa." : "Sin equipos en la placa."}</div>`;
      $("vb-count").textContent = `${n} en ${A.doorTab ? "la tapa" : "el interior"}`;
      return;
    }

    // Modo Planta: solo los componentes ya existentes en la escena 3D.
    const groups = new Map();
    // Equipos que la planta lleva montados (sensores, botonera, su motor): no
    // se mueven solos, pero se listan debajo de ella y un clic los enfoca.
    const kidsOf = (id) => {
      const o = V.objects?.get(id);
      if (!o) return [];
      const tagged = [];
      o.model?.group?.traverse((q) => q.userData?.focusId && q.visible !== false && tagged.push(q.userData.focusId));
      const ids = [...(o.beacons ?? []).map((b) => b.id), ...(o.model?.calls ?? []).map((c) => c.id), ...(o.motor && !V.armIndex?.has(`dev:${o.motor}`) ? [o.motor] : []), ...tagged]
        .filter((kid) => kid !== id && !V.armIndex?.has(`dev:${kid}`));
      return [...new Set(ids)].map((kid) => {
        const d = spec.devices.find((x) => x.id === kid);
        if (!d) return null;
        const info = Sc()?.deviceInfo?.(d.type) ?? { name: d.type.split("/")[1] ?? kid };
        return { id: kid, type: d.type, label: d.params?.label ? `${info.name} · ${d.params.label}` : info.name };
      }).filter(Boolean);
    };
    const push = (cat, item) => {
      const kidHit = (item.kids ?? []).some((k) => k.id.toLowerCase().includes(q) || k.label.toLowerCase().includes(q));
      if (q && !kidHit && !item.id.toLowerCase().includes(q) && !item.label.toLowerCase().includes(q) && !cat.toLowerCase().includes(q)) return;
      if (!groups.has(cat)) groups.set(cat, []);
      groups.get(cat).push(item);
    };
    const seenGroups = new Set();
    for (const [k, g] of (V.armIndex ?? new Map()).entries()) {
      if (seenGroups.has(g)) continue;
      seenGroups.add(g);
      const [kind, ...rest] = k.split(":");
      const id = g.userData?.arm?.id ?? rest.join(":");
      const ids = g.userData?.arm?.ids;
      const p = placeOf(g);
      const coords = `${fmt(p.x)} · ${fmt(p.z)}${p.r ? ` · ${p.r}°` : ""}`;
      if (kind === "panel") {
        push("Tablero", { kind, id, type: "panel", label: "Tablero eléctrico", coords, locked: false });
      } else if (kind === "piece") {
        const pc = (spec.plant3d?.pieces ?? []).find((x) => x.id === id);
        if (pc?.kind === "modelo") {
          // Sus extractores son los motores de la escena: van debajo del modelo, no sueltos.
          const kids = (V.modelParts?.get(id) ?? []).filter((pt) => pt.linkable && pt.device).map((pt) => {
            const d = spec.devices.find((x) => x.id === pt.device);
            return d ? { id: d.id, type: d.type, label: pt.name.replace(/_/g, " ") } : null;
          }).filter(Boolean);
          push("Modelo 3D importado", { kind, id, type: "modelo", label: pc.params?.nombre ?? "Modelo 3D", coords, locked: !!pc.locked, kids });
        } else push("Piezas 3D", { kind, id, type: pc?.kind ?? "piece", label: PIECES[pc?.kind]?.name ?? id, coords, locked: !!pc?.locked });
      } else if (ids?.length > 1) {
        const d0 = spec.devices.find((x) => x.id === id);
        const info = Sc()?.deviceInfo?.(d0?.type) ?? { category: "Actuadores" };
        const locked = ids.some((qid) => !!spec.devices.find((x) => x.id === qid)?.locked);
        push(info.category || "Planta", { kind, id, ids, title: ids.join(" · "), type: d0?.type ?? "", label: `Banco neumático (${ids.length} cilindros)`, coords, locked });
      } else {
        const d = spec.devices.find((x) => x.id === id);
        const info = Sc()?.deviceInfo?.(d?.type) ?? { name: d?.type?.split("/")[1] ?? id, category: "Otros" };
        const label = d?.params?.label ? `${info.name} · ${d.params.label}` : info.name;
        push(info.category || "Planta", { kind, id, type: d?.type ?? "", label, coords, locked: !!d?.locked, kids: kidsOf(id) });
      }
    }
    let n = 0;
    let html = "";
    for (const [cat, list] of groups) {
      n += list.length;
      html += catHdr(cat, list.length);
      for (const it of list) {
        const active = A.sel?.kind === it.kind && (A.sel?.id === it.id || it.ids?.includes(A.sel?.id));
        const shownId = it.title ?? it.id;
        html += `<button type="button" class="vb-item vb-comp${active ? " armed" : ""}" data-arm-pick="${esc(`${it.kind}:${it.id}`)}" title="Clic para seleccionar y enfocar ${esc(shownId)}">` +
          `${icons()?.svg?.(it.type) ?? ""}<span class="vb-item-txt"><b>${esc(shownId)}</b><small>${esc(it.label)}</small></span>` +
          `${it.locked ? '<em class="vb-lock-tag" title="Bloqueado">🔒</em>' : ""}<em class="vb-coord">${esc(it.coords)}</em></button>`;
        for (const k of it.kids ?? []) {
          html += `<button type="button" class="vb-item vb-comp vb-kid${A.kidSel === k.id ? " armed" : ""}" data-focus-dev="${esc(k.id)}" title="Clic para ubicar ${esc(k.id)} en la planta (va montado en ${esc(it.id)})">` +
            `${icons()?.svg?.(k.type) ?? ""}<span class="vb-item-txt"><b>${esc(k.id)}</b><small>${esc(k.label)}</small></span><em class="vb-coord">en ${esc(it.id)}</em></button>`;
        }
      }
    }
    if (!html) html = `<div class="vb-empty">Sin elementos posicionables en 3D.</div>`;
    // Piezas de ambiente (plataforma, baranda, piso, pallet…): no son equipos
    // del esquema, así que se agregan aquí. Clic en la pieza y clic en el piso.
    for (const c of CATALOG.filter((x) => x.items.some((it) => it.piece))) {
      const items = c.items.filter((it) => it.piece && (!q || it.name.toLowerCase().includes(q) || c.cat.toLowerCase().includes(q)));
      if (!items.length) continue;
      html += catHdr(`Agregar pieza · ${c.cat}`, items.length);
      for (const it of items) {
        const key = `piece:${it.piece}`;
        html += `<button type="button" class="vb-item vb-add${A.armed === key ? " armed" : ""}" data-key="${esc(key)}" title="Clic aquí y luego clic en el piso de la planta">` +
          `<span class="vb-item-txt"><b>+ ${esc(it.name)}</b><small>${A.armed === key ? "Clic en el piso para ponerla (Esc cancela)" : "pieza de ambiente"}</small></span></button>`;
      }
    }
    $("vb-list").innerHTML = html;
    $("vb-count").textContent = `${n} elementos en planta`;
  }

  function paintProps() {
    const box = $("vb-props");
    syncModeTabs();
    if (A.board) return paintBoard(box);
    if (A.pneu) return paintPneu(box);
    const s = A.sel;
    if (!s) {
      box.innerHTML = A.msg
        ? `<div class="vb-hint vb-warn">${esc(A.msg)}</div>`
        : `<div class="vb-hint">Arrastre un componente o elíjalo arriba para editar su <b>posición (X, Z)</b> y <b>giro</b>.<br><small>En Planta 3D no se agregan equipos; hágalo en Esquema eléctrico.</small></div>`;
      return;
    }
    const spec = Sc().specForView();
    const isLocked = lockedEntry(s.kind, s.id);
    const g = V.armIndex?.get(`${s.kind}:${s.id}`);
    const pn = g?.userData?.pneu;
    const pos = g ? placeOf(g) : { x: 0, z: 0, r: 0 };
    let html = "";
    if (isLocked) html += `<div class="vb-lock-note"><span>🔒 Bloqueado</span><button type="button" class="small link" data-act="unlock">Desbloquear</button></div>`;
    let headType = "panel";
    let headTitle = s.id;
    let headSub = "";
    if (s.kind === "piece") {
      const pc = (spec.plant3d?.pieces ?? []).find((q) => q.id === s.id);
      if (!pc) return void (box.innerHTML = "");
      headType = pc.kind;
      headTitle = PIECES[pc.kind]?.name ?? pc.kind;
      headSub = pc.id;
    } else if (s.kind === "panel") {
      headType = "panel";
      headTitle = "Tablero eléctrico";
      headSub = doorOf() ? "Interior y tapa configurables" : "Placa interior";
    } else if (pn) {
      const d = spec.devices.find((q) => q.id === s.id);
      headType = d?.type ?? "jwsim/solenoid-valve";
      headTitle = `Banco ${pn.id}`;
      headSub = `${pn.items.map((x) => x.id).join(" · ")} (${pn.items.length} ${pn.items.length === 1 ? "cilindro" : "cilindros"})`;
    } else {
      const d = spec.devices.find((q) => q.id === s.id);
      const info = Sc()?.deviceInfo?.(d?.type);
      headType = d?.type ?? "";
      headTitle = s.id;
      headSub = info?.name ?? d?.type?.split("/")[1] ?? "";
    }
    html += `<div class="vb-sel-card">${icons()?.svg?.(headType) ?? ""}<div><div class="vb-sel">${esc(headTitle)}</div><small>${esc(headSub)}</small></div></div>`;
    if (A.msg) html += `<div class="vb-hint vb-warn">${esc(A.msg)}</div>`;
    html +=
      `<div class="vb-pos-grid">` +
      `<label class="vb-dim">Pos X (m) <input type="number" step="${grid()}" data-pos="x" value="${+pos.x.toFixed(3)}" ${isLocked ? "disabled" : ""}></label>` +
      `<label class="vb-dim">Pos Z (m) <input type="number" step="${grid()}" data-pos="z" value="${+pos.z.toFixed(3)}" ${isLocked ? "disabled" : ""}></label>` +
      `<label class="vb-dim">Giro (°) <select data-pos="r" ${isLocked ? "disabled" : ""}>${[0, 90, 180, 270].map((a) => `<option value="${a}"${pos.r === a ? " selected" : ""}>${a}°</option>`).join("")}</select></label>` +
      `</div>`;
    if (s.kind === "panel" && V.panel && !V.panel.bench) {
      html += `<div class="vb-pos-grid two">` +
        `<label class="vb-dim">Ancho (m) <input type="number" step="0.05" min="0.4" max="2.4" data-board="w" value="${+V.panel.W.toFixed(3)}"></label>` +
        `<label class="vb-dim">Alto (m) <input type="number" step="0.05" min="0.4" max="2.2" data-board="h" value="${+V.panel.H.toFixed(3)}"></label>` +
        `</div>`;
    }
    if (pn) {
      html += `<div class="vb-pos-grid two">` +
        `<label class="vb-dim">Ancho (m) <input type="number" step="0.05" min="1.0" max="4.5" data-pneu-size="w" value="${+pn.w.toFixed(3)}" ${isLocked ? "disabled" : ""}></label>` +
        `<label class="vb-dim">Alto (m) <input type="number" step="0.05" min="0.4" max="1.6" data-pneu-size="h" value="${+pn.h.toFixed(3)}" ${isLocked ? "disabled" : ""}></label>` +
        `</div>`;
    }
    if (s.kind === "piece") {
      const pc = (spec.plant3d?.pieces ?? []).find((q) => q.id === s.id);
      const p = { ...(PIECES[pc?.kind]?.params ?? {}), ...(pc?.params ?? {}) };
      for (const k of Object.keys(PIECES[pc?.kind]?.params ?? {}))
        html += `<label class="vb-dim">${DIMS[k]} <input type="number" step="${k === "escala" ? 0.01 : grid()}" min="${k === "escala" ? 0.001 : 0.1}" data-dim="${k}" value="${p[k]}" ${isLocked ? "disabled" : ""}></label>`;
      if (pc?.kind === "modelo") html += modelPartsHtml(pc, spec, isLocked);
    }
    html += `<div class="vb-actions"><button type="button" data-act="rot-ccw" ${isLocked ? "disabled" : ""}>↺ −90°</button><button type="button" data-act="rot" ${isLocked ? "disabled" : ""}>↻ +90° (R)</button>${s.kind === "panel" && !V.panel?.bench ? `<button type="button" data-act="open-board">Editar tablero…</button>` : ""}${pn ? `<button type="button" data-act="open-pneu">Editar banco…</button>` : ""}</div>`;
    box.innerHTML = html;
  }

  // ---- modelo 3D importado
  /** Pide un .glb al usuario y lo deja listo para ubicarlo (A.importing). */
  function pickModel() {
    return new Promise((resolve) => {
      const inp = document.createElement("input");
      inp.type = "file";
      inp.accept = ".glb,model/gltf-binary";
      inp.onchange = () => {
        const f = inp.files?.[0];
        if (!f) return resolve(false);
        if (f.size > 25 * 1024 * 1024) {
          A.msg = "El modelo pesa más de 25 MB: simplifíquelo antes de importarlo.";
          paintProps();
          return resolve(false);
        }
        const rd = new FileReader();
        rd.onload = () => {
          A.importing = { src: String(rd.result).replace(/^data:[^;]*;/, "data:model/gltf-binary;"), name: f.name.replace(/\.glb$/i, "") };
          A.msg = `${f.name}: haga clic en el piso para ubicarlo.`;
          paintProps();
          resolve(true);
        };
        rd.onerror = () => resolve(false);
        rd.readAsDataURL(f);
      };
      inp.click();
    });
  }
  /** Lista de partes reconocidas del modelo, con su enlace a un equipo de la escena. */
  function modelPartsHtml(pc, spec, isLocked) {
    const parts = V.modelParts?.get(pc.id);
    if (!parts) return `<div class="vb-hint">Cargando el modelo…</div>`;
    if (!parts.length) return `<div class="vb-hint">El modelo no trae partes marcadas (extras.jwsim.rol). Se muestra tal cual.</div>`;
    const devs = spec.devices.filter((d) => /^jwsim\/(motor|motor-1ph|motor-3ph|motor-2v)$/.test(d.type)).map((d) => d.id);
    const fixed = parts.filter((x) => x.rol !== "rotor" && !x.linkable);
    const live = parts.filter((x) => x.linkable);
    let h = `<div class="vb-hint"><b>Motores del modelo</b><br><small>Cada extractor gira con el motor que elija.</small></div><div class="vb-parts">`;
    for (const pt of live) {
      const link = pt.linkable
        ? `<select data-link-part="${esc(pt.name)}" ${isLocked ? "disabled" : ""}><option value="">(sin enlazar)</option>${devs.map((id) => `<option value="${esc(id)}"${pt.device === id ? " selected" : ""}>${esc(id)}</option>`).join("")}</select>`
        : "";
      h += `<label class="vb-dim" title="${esc(pt.name)}">${esc(pt.name.replace(/_/g, " "))}${link}</label>`;
    }
    h += `</div>`;
    if (fixed.length) h += `<div class="vb-hint"><small>Además trae ${fixed.length} partes fijas (sin E/S): ${esc(fixed.map((x) => x.name.replace(/_/g, " ").toLowerCase()).join(", "))}.</small></div>`;
    return h;
  }

  // ---- tablero armado a mano
  const boardGrid = () => Number(Sc()?.specForView?.()?.plant3d?.panel?.grid ?? 0.05) || 0.05;
  const boardOf = () => Sc()?.specForView?.()?.plant3d?.panel ?? {};
  const plateOf = () => V.panel?.group?.userData?.plate ?? null;
  const doorOf = () => V.panel?.group?.userData?.door ?? null;
  const DOOR_GRID = 0.025;
  /** Equipos que van en el riel DIN (se pegan al vecino de la misma fila). */
  const DIN = /\/(rcd|breaker|motor-protector|contactor|relay|timer-relay|timer-cyclic|ssr|overload-relay|level-relay|feedthrough|power-24vdc|ammeter|voltmeter|energy-meter|signal-source|potentiometer|usb-rs485)$/;
  const typeOf = (id) => Sc()?.specForView?.()?.devices?.find((d) => d.id === id)?.type ?? "";
  const fmt = (v) => String(+v.toFixed(3)).replace(".", ",");

  function boardSelectedPos() {
    if (!A.boardSel || !V.panel?.group) return null;
    const plate = plateOf();
    const q = boardMeshes(A.boardDoor).find((x) => x.id === A.boardSel)?.mesh;
    if (!q) return null;
    const sz = q.userData.panelSize ?? [0, 0];
    return {
      mesh: q,
      w: sz[0],
      h: sz[1],
      x: A.boardDoor ? q.position.x : plate ? q.position.x - sz[0] / 2 - plate.left : 0,
      y: A.boardDoor ? q.position.y : plate ? q.position.y - sz[1] / 2 - plate.bottom : 0,
    };
  }

  // Medidas comerciales de gabinete mural (alto × ancho × fondo, mm); la misma
  // lista está en scene/bom.mjs para la lista de materiales.
  const CABINETS = [[300, 250, 150], [400, 300, 200], [500, 400, 200], [600, 400, 200], [600, 500, 250], [700, 500, 250], [800, 600, 250], [800, 600, 300], [1000, 800, 300], [1200, 800, 300]];
  window.JwsimCabinets = CABINETS; // también la usa la hoja «Distribución del tablero»
  function cabinetKey(P) {
    const mm = (v) => Math.round(v * 1000);
    const hit = CABINETS.find(([h, w, d]) => mm(P.H) === h && mm(P.W) === w && mm(P.D) === d);
    return hit ? hit.join("x") : "";
  }

  /** Gabinete mural: metros de cable, llenado de canaletas, avisos de sección y la lista de cables. */
  function cableadoHtml(cab) {
    if (!cab?.cables?.length) return "";
    const coma = (v, n = 2) => Number(v).toFixed(n).replace(".", ",");
    const sec = (v) => String(v).replace(".", ",");
    const porSec = new Map();
    for (const c of cab.cables) if (c.largo > 0) porSec.set(c.seccion, (porSec.get(c.seccion) ?? 0) + c.largo);
    const max = cab.llenadoMax ?? 0.5;
    const ductos = Object.entries(cab.canaletas ?? {}).sort((a, b) => a[0].localeCompare(b[0], "es", { numeric: true }));
    const avisos = cab.cables.flatMap((c) => (c.avisos ?? []).map((t) => `${c.de} — ${c.a}: ${t}`));
    let html = `<div class="vb-sel">Cableado</div>`;
    html += `<div class="vb-hint" data-cableado="resumen">${cab.cables.length} cables, ${coma(cab.total)} m por las canaletas: ${[...porSec].sort((a, b) => a[0] - b[0]).map(([s, l]) => `${sec(s)} mm² ${coma(l, 1)} m`).join(" · ")}.</div>`;
    if (ductos.length) html += `<div class="vb-hint" data-cableado="llenado">Llenado: ${ductos.map(([id, f]) => `<span${f.llenado > max ? ' class="vb-warn"' : ""}>${esc(id)} ${Math.round(f.llenado * 100)} %</span>`).join(" · ")} (máx. recomendado ${Math.round(max * 100)} %).</div>`;
    if (avisos.length) html += `<div class="vb-hint vb-warn" data-cableado="avisos">${avisos.slice(0, 4).map((t) => `⚠ ${esc(t)}`).join("<br>")}${avisos.length > 4 ? `<br>… y ${avisos.length - 4} más` : ""}</div>`;
    html += `<details class="vb-cables"><summary>Ver los ${cab.cables.length} cables (clic en uno para seguirlo)</summary><table><thead><tr><th>De</th><th>A</th><th>mm²</th><th>m</th></tr></thead><tbody>`;
    for (const c of cab.cables) html += `<tr${c.i != null ? ` data-seguir="${c.i}"` : ""}${c.avisos?.length ? ` class="vb-warn" title="${esc(c.avisos.join("; "))} · clic: seguir el cable"` : ` title="Clic: seguir el cable en el tablero"`}><td>${esc(c.de)}</td><td>${esc(c.a)}</td><td>${sec(c.seccion)}${c.auto ? "*" : ""}</td><td>${c.largo > 0 ? `${coma(c.largo)}${c.aprox ? "≈" : ""}` : "—"}</td></tr>`;
    html += `</tbody></table><div class="vb-hint">* sección automática (se cambia eligiendo el cable en el Esquema). ≈ aproximado hasta la puerta.</div></details>`;
    return html;
  }

  function paintBoard(box) {
    const P = V.panel;
    const pb = boardOf();
    const g = boardGrid();
    const selInfo = boardSelectedPos();
    let html = `<div class="vb-sel">${A.doorTab ? "Tapa / Puerta del tablero" : "Interior del tablero"}</div>`;
    html += `<div class="vb-hint">${A.msg ? esc(A.msg) : A.doorTab ? "Arrastre mandos y pilotos sobre la puerta o ajústelos por coordenada (malla de 2,5 cm)." : "Arrastre equipos sobre la placa (los DIN se imantan al vecino) o ajuste el tamaño del gabinete."}</div>`;
    if (selInfo) {
      const d = Sc()?.specForView?.()?.devices?.find((x) => x.id === A.boardSel);
      const locked = !!d?.locked;
      html += `<div class="vb-sel-card">${icons()?.svg?.(d?.type ?? "") ?? ""}<div><div class="vb-sel">${esc(A.boardSel)}</div><small>${esc(Sc()?.deviceInfo?.(d?.type)?.name ?? (A.boardDoor ? "Mando en tapa" : "Equipo interior"))}</small></div></div>`;
      html +=
        `<div class="vb-pos-grid two">` +
        `<label class="vb-dim">X (m) <input type="number" step="${A.boardDoor ? DOOR_GRID : g}" min="0" data-board-pos="x" value="${+selInfo.x.toFixed(3)}" ${locked ? "disabled" : ""}></label>` +
        `<label class="vb-dim">Y (m) <input type="number" step="${A.boardDoor ? DOOR_GRID : g}" min="0" data-board-pos="y" value="${+selInfo.y.toFixed(3)}" ${locked ? "disabled" : ""}></label>` +
        `</div>`;
    }
    if (!A.doorTab) {
      if (P) {
        // Gabinete: una medida comercial (alto × ancho × fondo) o una a medida.
        const cur = cabinetKey(P);
        html += `<label class="vb-dim">Gabinete (alto × ancho × fondo, mm) <select data-board="size">` +
          CABINETS.map(([h, w, d]) => `<option value="${h}x${w}x${d}" ${cur === `${h}x${w}x${d}` ? "selected" : ""}>${h} × ${w} × ${d}</option>`).join("") +
          `<option value="custom" ${cur ? "" : "selected"}>Personalizado (no comercial)</option></select></label>`;
        if (!cur)
          html += `<div class="vb-pos-grid two">` +
            `<label class="vb-dim">Ancho (m) <input type="number" step="0.05" min="0.25" max="2.4" data-board="w" value="${+P.W.toFixed(3)}"></label>` +
            `<label class="vb-dim">Alto (m) <input type="number" step="0.05" min="0.3" max="2.2" data-board="h" value="${+P.H.toFixed(3)}"></label>` +
            `</div><div class="vb-hint">Medida a pedido: no es de stock en tiendas.</div>`;
        const over = window.Jwsim3D?.panelLayoutLive?.()?.overflow ?? [];
        if (over.length) html += `<div class="vb-hint vb-warn">No entra: ${esc(over.slice(0, 4).join("; "))}${over.length > 4 ? "…" : ""}</div>`;
        html += cableadoHtml(window.Jwsim3D?.panelLayoutLive?.()?.cableado);
      }
      html += `<label class="vb-dim">Malla interior <select data-board="grid"><option value="0.05" ${g === 0.05 ? "selected" : ""}>5 cm</option><option value="0.025" ${g === 0.025 ? "selected" : ""}>2,5 cm</option></select></label>`;
    } else {
      html += `<div class="vb-hint">Malla fija en puerta: <b>2,5 cm</b> (centro del mando).</div>`;
    }
    html += `<div class="vb-actions"><button type="button" data-act="board-plate">Ver la placa</button><button type="button" data-act="board-door" ${doorOf() ? "" : "disabled"}>Ver la puerta</button></div>`;
    html += `<div class="vb-actions"><button type="button" data-act="board-auto" ${pb.layout || pb.size || pb.door ? "" : "disabled"}>Acomodo automático del tablero</button><button type="button" data-act="board-done">Listo</button></div>`;
    box.innerHTML = html;
  }

  /** Malla de la placa de montaje, dentro del tablero (cada 5 cm y marcada cada 25 cm). */
  function paintBoardGrid() {
    if (A.boardGrid) {
      A.boardGrid.userData.door?.removeFromParent();
      A.boardGrid.userData.door?.traverse((o) => o.geometry?.dispose());
      A.boardGrid.removeFromParent();
      A.boardGrid.traverse((o) => o.geometry?.dispose());
      A.boardGrid = null;
    }
    const plate = plateOf();
    if (!A.board || !plate) return;
    const step = boardGrid();
    const pts = [];
    const strong = [];
    const nx = Math.floor(plate.w / step + 1e-6);
    const ny = Math.floor(plate.h / step + 1e-6);
    for (let i = 0; i <= nx; i++) {
      const x = plate.left + i * step;
      (Math.round((i * step) / 0.25 * 1000) % 1000 === 0 ? strong : pts).push(x, plate.bottom, 0, x, plate.bottom + plate.h, 0);
    }
    for (let j = 0; j <= ny; j++) {
      const y = plate.bottom + j * step;
      (Math.round((j * step) / 0.25 * 1000) % 1000 === 0 ? strong : pts).push(plate.left, y, 0, plate.left + plate.w, y, 0);
    }
    const grp = new THREE.Group();
    for (const [arr, color, op] of [[pts, 0x3d6585, 0.45], [strong, 0x37d67a, 0.8]]) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(arr, 3));
      const m = new THREE.LineBasicMaterial({ color, transparent: true, opacity: op, depthWrite: false });
      grp.add(new THREE.LineSegments(geo, m));
    }
    grp.position.z = plate.z + 0.0015;
    grp.renderOrder = 2;
    V.panel.group.add(grp);
    A.boardGrid = grp;
    // Malla de la puerta (2,5 cm, marcada cada 10 cm), sobre su cara exterior.
    const door = doorOf();
    if (door) {
      const dp = [];
      const ds = [];
      const n = (v) => Math.round(v / DOOR_GRID);
      for (let i = 0; i <= n(door.w); i++) (i % 4 === 0 ? ds : dp).push(i * DOOR_GRID, 0, 0, i * DOOR_GRID, door.h, 0);
      for (let j = 0; j <= n(door.h); j++) (j % 4 === 0 ? ds : dp).push(0, j * DOOR_GRID, 0, door.w, j * DOOR_GRID, 0);
      const dg = new THREE.Group();
      for (const [arr, color, op] of [[dp, 0x3d6585, 0.35], [ds, 0x37d67a, 0.7]]) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.Float32BufferAttribute(arr, 3));
        dg.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity: op, depthWrite: false })));
      }
      dg.position.z = door.z + 0.0015;
      door.hinge.add(dg);
      grp.userData.door = dg;
    }
  }

  /** Cámara de frente a la placa del tablero (abre la puerta si estaba cerrada). */
  function lookAtBoard() {
    const P = V.panel;
    const plate = plateOf();
    if (!P || !plate) return;
    if (!V.doorOpen) window.Jwsim3D?.door?.(true);
    P.group.updateMatrixWorld(true);
    const c = P.group.localToWorld(new THREE.Vector3(0, plate.bottom + plate.h / 2, plate.z));
    const front = P.group.localToWorld(new THREE.Vector3(0, plate.bottom + plate.h / 2, plate.z + Math.max(plate.w, plate.h) * 1.25 + 0.4));
    V.camera.position.copy(front);
    V.controls.target.copy(c);
    V.controls.update();
    // Una cámara puesta a mano: el ajuste al tamaño de la ventana no la mueve.
    V.userMoved = true;
  }

  /** Cámara de frente a la cara exterior de la puerta (cierra la puerta antes). */
  function lookAtDoor() {
    const d = doorOf();
    if (!d) return;
    if (V.doorOpen || Math.abs(V.doorAngle ?? 0) > 1e-4) window.Jwsim3D?.door?.(false, true);
    d.hinge.updateMatrixWorld(true);
    const c = d.hinge.localToWorld(new THREE.Vector3(d.w / 2, d.h / 2, d.z));
    const front = d.hinge.localToWorld(new THREE.Vector3(d.w / 2, d.h / 2, d.z + Math.max(d.w, d.h) * 1.25 + 0.4));
    V.camera.position.copy(front);
    V.controls.target.copy(c);
    V.controls.update();
    V.userMoved = true;
  }

  // ---- banco neumático armado a mano (size + layout de cilindros)
  const q25 = (v) => Math.round(+(v / 0.025).toFixed(6)) * 0.025;
  const pneuGroupOf = (bid) => (V.pneuBoards ?? []).find((g) => g.userData?.pneu?.id === bid) ?? null;
  const serializePneuBoards = () =>
    (V.pneuBoards ?? []).map((g) => {
      const pn = g.userData.pneu;
      const pos = placeOf(g);
      const layout = {};
      for (const it of pn.items) layout[it.id] = [+it.lx.toFixed(3), +it.ly.toFixed(3)];
      return {
        id: pn.id,
        x: pos.x,
        z: pos.z,
        ...(pos.r ? { r: pos.r } : {}),
        ...(pn.grid && pn.grid !== 0.05 ? { grid: pn.grid } : {}),
        size: [+pn.w.toFixed(3), +pn.h.toFixed(3)],
        layout,
      };
    });
  const commitPneuBoards = (fn) => {
    const cur = serializePneuBoards();
    const next = fn(cur);
    return Sc().editPlant3d((pl) => ({ ...pl, pneuBoards: next?.length ? next : undefined }));
  };
  const clampCylPos = (lx, ly, w, h, cylBox) => [
    Math.max(0.05, Math.min(q25(lx), +(w - cylBox.w - 0.05).toFixed(3))),
    Math.max(0.2, Math.min(q25(ly), +(h - 0.075).toFixed(3))),
  ];
  const pneuOverlap = (pn, cylId, lx, ly) => {
    const { w, h } = pn.cylBox;
    for (const o of pn.items) {
      if (o.id === cylId) continue;
      if (Math.abs(o.lx - lx) < w - 0.01 && Math.abs(o.ly - ly) < h - 0.01) return o.id;
    }
    return "";
  };
  const nextPneuId = (boards) => {
    const used = new Set(boards.map((b) => b.id));
    for (let i = 1; ; i++) if (!used.has(`BN${i}`)) return `BN${i}`;
  };

  function paintPneu(box) {
    const pg = pneuGroupOf(A.pneu);
    const pn = pg?.userData?.pneu;
    if (!pn) return void setPneu("");
    const st = pn.grid || 0.05;
    const allBoards = (V.pneuBoards ?? []).map((g) => g.userData.pneu);
    const selIt = pn.items.find((x) => x.id === A.pneuSel) ?? null;
    let html = `<div class="vb-sel">Banco neumático ${esc(pn.id)}</div>`;
    html += `<div class="vb-hint">${A.msg ? esc(A.msg) : "Arrastre los cilindros sobre las ranuras del panel o ajuste el tamaño para sumar más."}</div>`;
    if (selIt) {
      const d = Sc()?.specForView?.()?.devices?.find((x) => x.id === selIt.id);
      const locked = !!d?.locked;
      const [lx, ly] = A.pneuAt ?? [selIt.lx, selIt.ly];
      html += `<div class="vb-sel-card">${icons()?.svg?.(d?.type ?? "jwsim/solenoid-valve") ?? ""}<div><div class="vb-sel">${esc(selIt.id)}</div><small>${esc(Sc()?.deviceInfo?.(d?.type)?.name ?? "Cilindro con válvula")}</small></div></div>`;
      html +=
        `<div class="vb-pos-grid two">` +
        `<label class="vb-dim">X (m) <input type="number" step="${st}" min="0.05" max="${+(pn.w - pn.cylBox.w - 0.05).toFixed(3)}" data-pneu-pos="x" value="${+lx.toFixed(3)}" ${locked ? "disabled" : ""}></label>` +
        `<label class="vb-dim">Y (m) <input type="number" step="${st}" min="0.2" max="${+(pn.h - 0.075).toFixed(3)}" data-pneu-pos="y" value="${+ly.toFixed(3)}" ${locked ? "disabled" : ""}></label>` +
        `</div>`;
      if (allBoards.length > 1 || pn.items.length > 1) {
        const opts = [
          ...allBoards.filter((b) => b.id !== pn.id).map((b) => `<option value="${esc(b.id)}">${esc(b.id)} (${b.items.map((x) => x.id).join(", ")})</option>`),
          ...(pn.items.length > 1 ? [`<option value="__new__">Nuevo banco</option>`] : []),
        ].join("");
        html += `<label class="vb-dim">Mover a banco <select data-pneu-move="${esc(selIt.id)}" ${locked ? "disabled" : ""}><option value="">— ${esc(pn.id)} —</option>${opts}</select></label>`;
      }
    }
    html +=
      `<div class="vb-pos-grid two">` +
      `<label class="vb-dim">Ancho (m) <input type="number" step="0.05" min="1.0" max="4.5" data-pneu-size="w" value="${+pn.w.toFixed(3)}"></label>` +
      `<label class="vb-dim">Alto (m) <input type="number" step="0.05" min="0.4" max="1.6" data-pneu-size="h" value="${+pn.h.toFixed(3)}"></label>` +
      `</div>`;
    html += `<label class="vb-dim">Malla del banco <select data-pneu-board="grid"><option value="0.05" ${st === 0.05 ? "selected" : ""}>5 cm</option><option value="0.025" ${st === 0.025 ? "selected" : ""}>2,5 cm</option></select></label>`;
    html += `<div class="vb-actions"><button type="button" data-act="pneu-auto">Acomodo automático</button><button type="button" data-act="pneu-done">Listo</button></div>`;
    box.innerHTML = html;
  }

  function paintPneuGrid() {
    if (A.pneuGrid) {
      A.pneuGrid.removeFromParent();
      A.pneuGrid.traverse((o) => o.geometry?.dispose());
      A.pneuGrid = null;
    }
    const pg = A.pneu ? pneuGroupOf(A.pneu) : null;
    const pn = pg?.userData?.pneu;
    if (!pn) return;
    const step = pn.grid || 0.05;
    const pts = [];
    const strong = [];
    const nx = Math.floor(pn.w / step + 1e-6);
    const ny = Math.floor(pn.h / step + 1e-6);
    for (let i = 0; i <= nx; i++) {
      const x = i * step;
      (Math.round((x / 0.25) * 1000) % 1000 === 0 ? strong : pts).push(x, pn.yBottom, 0, x, pn.yBottom + pn.h, 0);
    }
    for (let j = 0; j <= ny; j++) {
      const y = pn.yBottom + j * step;
      (Math.round(((j * step) / 0.25) * 1000) % 1000 === 0 ? strong : pts).push(0, y, 0, pn.w, y, 0);
    }
    const grp = new THREE.Group();
    for (const [arr, color, op] of [[pts, 0x3d6585, 0.4], [strong, 0x37d67a, 0.75]]) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(arr, 3));
      grp.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity: op, depthWrite: false })));
    }
    grp.position.z = pn.zPanel + 0.002;
    grp.renderOrder = 2;
    pg.add(grp);
    A.pneuGrid = grp;
  }

  function lookAtPneu(pg) {
    const pn = pg?.userData?.pneu;
    if (!pn) return;
    pg.updateMatrixWorld(true);
    const c = pg.localToWorld(new THREE.Vector3(pn.w / 2, pn.yBottom + pn.h / 2, 0.05));
    const front = pg.localToWorld(new THREE.Vector3(pn.w / 2, pn.yBottom + pn.h / 2, Math.max(pn.w, pn.h) * 1.1 + 0.5));
    V.camera.position.copy(front);
    V.controls.target.copy(c);
    V.controls.update();
    V.userMoved = true;
  }

  function setPneu(boardId, selCyl = "") {
    const pg = boardId ? pneuGroupOf(boardId) : null;
    if (boardId && !pg) return;
    if (boardId && A.board) setBoard(false);
    A.pneu = pg ? boardId : "";
    A.pneuSel = selCyl || (pg?.userData?.pneu?.items?.[0]?.id ?? "");
    A.pneuAt = null;
    A.msg = "";
    if (pg) {
      select(null);
      lookAtPneu(pg);
    }
    paintPneuGrid();
    paintList();
    paintProps();
  }

  const pickPneuCyl = (e, pg) => {
    setPtr(e);
    for (const h of ray.intersectObject(pg, true)) {
      if (h.object.userData?.isLabel) continue;
      for (let q = h.object; q && q !== pg; q = q.parent) if (q.userData?.pneuCyl) return q;
    }
    return null;
  };

  function setBoard(on, opts = {}) {
    if (on && A.pneu) setPneu("");
    if (on && (!V.panel || V.panel.bench)) {
      A.msg = V.panel ? "El banco de trabajo de las prácticas no se arma a mano." : "Esta planta no tiene tablero.";
      paintProps();
      return;
    }
    const wantDoor = !!opts.door;
    A.board = !!on;
    A.doorTab = !!on && wantDoor;
    A.boardSel = opts.sel ?? "";
    A.boardDoor = A.doorTab;
    A.msg = "";
    if (on) {
      select(null);
      if (A.doorTab) lookAtDoor();
      else lookAtBoard();
    }
    paintBoardGrid();
    paintList();
    paintProps();
  }

  /** Punto (x, y) bajo el puntero en el plano z de un grupo (la placa en el tablero, o la puerta). */
  const planeAt = (e, parent, z) => {
    setPtr(e);
    parent.updateMatrixWorld(true);
    const inv = parent.matrixWorld.clone().invert();
    const r = ray.ray.clone().applyMatrix4(inv);
    const p = new THREE.Vector3();
    return r.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -z), p) ? p : null;
  };
  const plateAt = (e) => {
    const plate = plateOf();
    return V.panel && plate ? planeAt(e, V.panel.group, plate.z) : null;
  };
  const panelDevOf = (o) => {
    for (let q = o; q && q !== V.panel?.group; q = q.parent) if (q.userData?.panelDev || q.userData?.doorDev) return q;
    return null;
  };
  const pickBoard = (e) => {
    setPtr(e);
    for (const h of ray.intersectObject(V.panel.group, true)) {
      if (h.object.userData?.isLabel) continue;
      const q = panelDevOf(h.object);
      if (q) return q;
    }
    return null;
  };
  /** Centro (x, y) pegado al vecino DIN más cercano de la misma fila, o null. */
  function dinNeighbor(q, x, y, w) {
    let best = null;
    let bd = 0.015;
    V.panel.group.traverse((o) => {
      const sz = o.userData?.panelSize;
      if (o === q || !o.userData?.panelDev || o.userData.doorDev || !sz || !DIN.test(typeOf(o.userData.panelDev))) return;
      if (Math.abs(o.position.y - y) > 0.035) return;
      const right = o.position.x + sz[0] / 2;
      const left = o.position.x - sz[0] / 2;
      const dl = Math.abs(x - w / 2 - right); // mi lado izquierdo contra su derecho
      const dr = Math.abs(x + w / 2 - left);
      if (dl < bd) [bd, best] = [dl, [right + w / 2, o.position.y]];
      if (dr < bd) [bd, best] = [dr, [left - w / 2, o.position.y]];
    });
    return best;
  }
  /** Centro de cada mando de la puerta (m, desde su esquina inferior izquierda). */
  function doorLayout() {
    const out = {};
    V.panel.group.traverse((o) => {
      if (o.userData?.doorDev) out[o.userData.doorDev] = [+o.position.x.toFixed(4), +o.position.y.toFixed(4)];
    });
    return out;
  }
  /** Otro equipo del tablero (o de la puerta) con el que se cruza q (un milímetro de holgura), o "". */
  function overlapOf(q) {
    const [w, h] = q.userData.panelSize;
    let hit = "";
    V.panel.group.traverse((o) => {
      const sz = o.userData?.panelSize;
      if (hit || o === q || !(o.userData?.panelDev || o.userData?.doorDev) || !sz || o.parent !== q.parent) return;
      if (Math.abs(o.position.x - q.position.x) < (sz[0] + w) / 2 - 0.001 && Math.abs(o.position.y - q.position.y) < (sz[1] + h) / 2 - 0.001) hit = o.userData.panelDev ?? o.userData.doorDev;
    });
    return hit;
  }
  /** Lugar de cada equipo del tablero (esquina inferior izquierda en la placa). */
  function boardLayout() {
    const plate = plateOf();
    const out = {};
    V.panel.group.traverse((o) => {
      const id = o.userData?.panelDev;
      const sz = o.userData?.panelSize;
      if (!id || !sz || o.userData.doorDev) return;
      out[id] = [+(o.position.x - sz[0] / 2 - plate.left).toFixed(4), +(o.position.y - sz[1] / 2 - plate.bottom).toFixed(4)];
    });
    return out;
  }

  /** Con la simulación en marcha no se arma: el botón se apaga y el modo se cierra. */
  function syncRun() {
    if (A.on && running()) setOn(false);
    btn.disabled = running();
    btn.title = running() ? "Detenga la simulación para armar la planta" : "Armar la planta: agregar piezas, mover (arrastrar), girar (R) y quitar (Supr)";
  }

  function setOn(on) {
    if (on && running()) return;
    const next = !!on;
    const changedState = A.on !== next;
    A.on = next;
    btn.classList.toggle("on", next);
    btn.classList.toggle("active", next);
    btn.setAttribute("aria-pressed", String(next));
    panel.hidden = !next;
    host.classList.toggle("armando", next);
    V.keepCamera = next;
    if (next) window.JwsimPlantPane?.setRightPane?.("armar");
    else if (changedState && window.JwsimPlantPane?.rightPane?.() === "armar") window.JwsimPlantPane?.setRightPane?.(null);
    if (!next) {
      select(null);
      A.armed = null;
      if (A.board) setBoard(false);
      if (A.pneu) setPneu("");
    }
    $("vb-grid").value = String(grid());
    paintGrid();
    paintList();
    paintProps();
  }

  /**
   * Rejilla visible mientras se arma: líneas finas cada 0,5 m (o 0,25 m) y
   * marcadas cada 2 m, que coinciden con las juntas de la losa.
   */
  function paintGrid() {
    const g = grid();
    if (A.gridMesh && (A.gridMesh.userData.step !== g || !A.on)) {
      A.gridMesh.removeFromParent();
      A.gridMesh.traverse((o) => o.geometry?.dispose());
      A.gridMesh = null;
    }
    if (!A.on || A.gridMesh) return;
    const SIZE = 40;
    const grp = new THREE.Group();
    const fine = new THREE.GridHelper(SIZE, Math.round(SIZE / g), 0x37d67a, 0x3d4650);
    fine.material.transparent = true;
    fine.material.opacity = 0.55;
    fine.material.depthWrite = false;
    const major = new THREE.GridHelper(SIZE, SIZE / 2, 0x37d67a, 0x37d67a);
    major.material.transparent = true;
    major.material.opacity = 0.45;
    major.material.depthWrite = false;
    major.position.y = 0.001;
    grp.add(fine, major);
    grp.position.y = 0.006;
    grp.renderOrder = -1;
    grp.userData.step = g;
    V.scene.add(grp);
    A.gridMesh = grp;
  }

  function select(s) {
    if (!s || s.id !== A.host) A.msg = "";
    A.sel = s;
    if (A.helper) {
      A.helper.removeFromParent();
      A.helper = null;
    }
    const g = s ? V.armIndex?.get(`${s.kind}:${s.id}`) : null;
    if (g) {
      A.helper = new THREE.BoxHelper(g, 0x37d67a);
      A.helper.material.depthTest = false;
      A.helper.renderOrder = 10;
      V.scene.add(A.helper);
    } else if (s) A.sel = null;
    paintList();
    paintProps();
  }

  /** Lugar actual { x, z, r } de un grupo movible. */
  const placeOf = (g) => ({ x: +g.position.x.toFixed(3), z: +g.position.z.toFixed(3), r: (Math.round(THREE.MathUtils.radToDeg(g.rotation.y) / 90) * 90 + 360) % 360 });
  const clean = (p) => ({ x: p.x, z: p.z, ...(p.r ? { r: p.r } : {}) });

  const JOIN = 0.35;
  const JOIN_FLOW = 0.6;
  /**
   * Une por lugar lo que lleva piezas (como Open Industry Project: la unión
   * no se guarda aparte, sale de dónde está cada equipo). Cada tipo tiene una
   * boca de salida y/o de entrada en coordenadas propias; si la entrada de un
   * equipo queda a menos de JOIN de la salida de otro, su «Recibe de» (desde)
   * apunta a ese otro; si no, se borra.
   */
  function joinFlow() {
    const spec = Sc().specForView();
    // Salidas: [x, z, salida]; la del desviador sale por el costado +Z.
    const PORTS = {
      "jwsim/conveyor": (m, d) => ({
        in: [0, 0],
        outs: [[Number(m.L ?? 2), 0, ""], ...(d.params?.desvio ? [[Number(d.params?.puntoDesvio ?? 1.4), Number(m.W ?? 0.5) / 2 + 0.3, ".desviadas"]] : [])],
      }),
      "jwsim/feeder": () => ({ outs: [[0.5, 0, ""]] }),
      "jwsim/bin": () => ({ in: [0.25, 0] }),
    };
    const ends = spec.devices.filter((d) => PORTS[d.type]).map((d) => {
      const m = V.objects?.get(d.id)?.model;
      if (!m?.group) return null;
      m.group.updateMatrixWorld(true);
      const w = (q) => q && m.group.localToWorld(new THREE.Vector3(q[0], 0, q[1]));
      const pr = PORTS[d.type](m, d);
      return { d, a: w(pr.in), outs: (pr.outs ?? []).map((q) => ({ at: w(q), ref: `${d.id}${q[2]}` })) };
    }).filter(Boolean);
    // Entre cintas, 0,35 m; el alimentador y la caja (huella de una celda)
    // enganchan hasta 0,6 m: con rejilla de 0,5 m la celda vecina siempre une.
    const reach = (c, o) => (c.d.type === "jwsim/conveyor" && o.d.type === "jwsim/conveyor" ? JOIN : JOIN_FLOW);
    const dist = (c, b) => Math.hypot(c.a.x - b.x, c.a.z - b.z);
    for (const c of ends) {
      if (!c.a) continue;
      const cands = ends.filter((o) => o !== c).flatMap((o) => o.outs.map((q) => ({ o, ...q }))).filter((q) => dist(c, q.at) <= reach(c, q.o));
      const best = cands.sort((x, y) => dist(c, x.at) - dist(c, y.at))[0];
      const prev = best ? { ...best.o, b: best.at } : null;
      const want = best ? best.ref : "";
      const now = String(c.d.params?.desde ?? "");
      if (want !== now) Sc().setDeviceParam(c.d.id, "desde", want || undefined);
      // Al engancharse, el alimentador o la caja se acomoda a la boca de la
      // cinta (mismo giro y su boca sobre la de la cinta).
      if (prev && want !== now) {
        if (prev.d.type === "jwsim/feeder" && c.d.type === "jwsim/conveyor") dock(prev, c.a, 0.5);
        if (c.d.type === "jwsim/bin" && prev.d.type === "jwsim/conveyor") dock(c, prev.b, 0.25, prev.d.id);
      }
    }
    /** Pone el equipo `e` con su boca (x local = px) sobre el punto `at`, girado como la cinta. */
    function dock(e, at, px, cvId) {
      const cv = cvId ? ends.find((o) => o.d.id === cvId) : ends.find((o) => o.a === at);
      const rot = V.objects?.get(cv?.d.id)?.model?.group?.rotation.y ?? 0;
      const g = V.objects?.get(e.d.id)?.model?.group;
      if (!g) return;
      g.rotation.y = rot;
      g.position.set(at.x - Math.cos(rot) * px, g.position.y, at.z + Math.sin(rot) * px);
      Sc().place3d(e.d.id, clean(placeOf(g)));
    }
  }
  const FLOWS = new Set(["jwsim/conveyor", "jwsim/feeder", "jwsim/bin"]);

  /** Guarda en la escena el lugar de lo seleccionado (deshace con Ctrl+Z). */
  function commit(kind, id, p) {
    const sc = Sc();
    if (kind === "dev") {
      const g = V.armIndex?.get(`dev:${id}`);
      const pn = g?.userData?.pneu;
      if (pn && sc.specForView()?.plant3d?.pneuBoards?.length) {
        return commitPneuBoards((boards) => boards.map((b) => (b.id === pn.id ? { ...b, x: +p.x.toFixed(3), z: +p.z.toFixed(3), ...(p.r ? { r: p.r } : { r: undefined }) } : b)));
      }
      const ids = g?.userData?.arm?.ids;
      const ok = sc.place3d(ids?.length > 1 ? ids : id, clean(p));
      if (FLOWS.has(sc.specForView().devices.find((d) => d.id === id)?.type)) joinFlow();
      return ok;
    }
    if (kind === "panel") return sc.editPlant3d((pl) => ({ ...pl, panel: { ...(pl.panel ?? {}), x: p.x, z: p.z, r: p.r || undefined } }));
    return sc.editPlant3d((pl) => ({ ...pl, pieces: (pl.pieces ?? []).map((q) => (q.id === id ? { ...q, ...clean(p), ...(p.r ? {} : { r: undefined }) } : q)) }));
  }

  function rotate(step = 1) {
    const s = A.sel;
    const g = s && V.armIndex?.get(`${s.kind}:${s.id}`);
    if (!g || running()) return;
    if (lockedEntry(s.kind, s.id)) {
      A.msg = "Componente bloqueado: desbloquéelo para girar.";
      return paintProps();
    }
    // Gira sobre su lugar y vuelve a apoyar la huella en la rejilla.
    g.rotation.y += (Math.PI / 2) * step;
    gridAlign(g, grid());
    commit(s.kind, s.id, placeOf(g));
    paintList();
    paintProps();
  }

  function remove() {
    // En Planta 3D no se eliminan equipos (se quitan en Esquema eléctrico).
    // Las piezas de ambiente sí: se agregan aquí y solo existen aquí.
    const s = A.sel;
    if (!s || running() || s.kind !== "piece" || lockedEntry("piece", s.id)) return;
    select(null);
    Sc().editPlant3d((pl) => ({ ...pl, pieces: (pl.pieces ?? []).filter((q) => q.id !== s.id) }));
  }

  /**
   * Ancla un sensor al equipo que detecta (como los «mounts» de Open Industry
   * Project: el sensor se asienta en su anfitrión). Según dónde se suelte:
   *   cinta    → punto A o B en ese lugar de la cinta (source C1.sensorA/B);
   *   tanque   → nivel a esa altura (source T1.nivel, Desde = altura);
   *   cilindro → final magnético en el extremo más cercano (sensor-cylinder);
   *   puerta   → posición abierta/cerrada, o la fotocelda de paso.
   * Devuelve el id del sensor creado o null (con el motivo en A.msg).
   */
  async function anchorSensor(what, e) {
    A.msg = "";
    const host = e ? pickArm(e) : null;
    const hid = host?.userData.arm.kind === "dev" ? host.userData.arm.id : null;
    const spec = Sc().specForView();
    A.host = hid;
    const hd = hid ? spec.devices.find((d) => d.id === hid) : null;
    const t = hd?.type ?? "";
    // Punto del clic en coordenadas del equipo.
    setPtr(e);
    const hit = host ? ray.intersectObject(host, true).find((h) => !h.object.userData?.isLabel) : null;
    const lp = hit ? host.worldToLocal(hit.point.clone()) : null;
    const sensors = spec.devices.filter((d) => /sensor|limit-switch/.test(d.type));
    const srcOf = (d) => String(d.params?.source ?? "");
    const make = async (type, params) => {
      const id = await Sc().addPlant(type);
      if (!id) return null;
      for (const [k, v] of Object.entries(params)) Sc().setDeviceParam(id, k, v);
      return id;
    };
    const typeOf = { limit: "jwsim/limit-switch", inductive: "jwsim/sensor-inductive", photo: "jwsim/sensor-photoelectric", level: "jwsim/sensor-capacitive" };
    if (t === "jwsim/conveyor" || t === "jwsim/conveyor-physics") {
      if (what === "level") return (A.msg = "El sensor de nivel va en un tanque."), null;
      const L = Number(V.objects?.get(hid)?.model?.L ?? 2);
      const at = Math.round(Math.max(0.1, Math.min(L - 0.1, lp ? lp.x : L / 2)) * 100) / 100;
      const usedA = sensors.some((d) => srcOf(d) === `${hid}.sensorA`);
      const usedB = sensors.some((d) => srcOf(d) === `${hid}.sensorB`);
      if (usedA && usedB) return (A.msg = `La cinta ${hid} ya tiene sus dos puntos de detección (A y B).`), null;
      const key = usedA ? "sensorB" : "sensorA";
      Sc().setDeviceParam(hid, key, at);
      return make(typeOf[what], { source: `${hid}.${key}`, min: 1, max: 1 });
    }
    if (t === "jwsim/tank") {
      const H = Number(V.objects?.get(hid)?.model?.H ?? 1.5);
      const frac = lp ? Math.round(Math.max(0.05, Math.min(0.95, (lp.y - 0.2) / H)) * 100) / 100 : 0.5;
      return make(typeOf[what === "photo" ? "level" : what], { source: `${hid}.nivel`, min: frac, max: 1 });
    }
    if (t === "jwsim/solenoid-valve" || t === "jwsim/solenoid-valve-2") {
      if (what === "level" || what === "photo") return (A.msg = "En un cilindro van finales de carrera o sensores inductivos."), null;
      const taken = sensors.filter((d) => d.type === "jwsim/sensor-cylinder" && d.params?.cylinder === hid).map((d) => d.params?.end ?? "retraído");
      const end = !taken.includes("retraído") ? "retraído" : !taken.includes("extendido") ? "extendido" : null;
      if (!end) return (A.msg = `El cilindro de ${hid} ya tiene sus dos finales.`), null;
      return make("jwsim/sensor-cylinder", { cylinder: hid, end });
    }
    if (t === "jwsim/bin") {
      if (what === "level" || what === "inductive") return (A.msg = "En la caja de llegada va una fotocelda o un final de carrera (caja llena)."), null;
      return make(typeOf[what], { source: `${hid}.llena`, min: 1, max: 1 });
    }
    if (t === "jwsim/feeder") {
      if (what !== "photo") return (A.msg = "En el alimentador va una fotocelda (sin piezas)."), null;
      return make(typeOf.photo, { source: `${hid}.vacio`, min: 1, max: 1 });
    }
    if (t === "jwsim/door") {
      if (what === "photo") return make(typeOf.photo, { source: `${hid}.persona`, min: 1, max: 1 });
      if (what === "level") return (A.msg = "El sensor de nivel va en un tanque."), null;
      const open = lp ? lp.x > Number(V.objects?.get(hid)?.model?.A ?? 1) : false;
      return make(typeOf[what], { source: `${hid}.posicion`, min: open ? 0.98 : 0, max: open ? 1 : 0.02 });
    }
    A.msg = hid ? `Ese equipo no admite este sensor. Suéltelo sobre ${SENSOR_HOSTS[what]}.` : `Suelte el sensor sobre ${SENSOR_HOSTS[what]}.`;
    return null;
  }

  /**
   * Tubería con bomba de un tanque a otro (dos clics: origen y destino). La
   * bomba del destino succiona del origen: destino.bomba = M.running y
   * destino.desde = origen; el origen descuenta lo bombeado con
   * origen.extraccion = destino.caudalEntrada. Si el destino ya tiene un motor
   * como bomba, se usa ese; si no, se crea uno (sin cablear).
   */
  async function pipeTool(key, e) {
    const g = e ? pickArm(e) : null;
    const id = g?.userData.arm.kind === "dev" ? g.userData.arm.id : null;
    const spec = Sc().specForView();
    const d = id ? spec.devices.find((q) => q.id === id) : null;
    const rearm = () => {
      A.armed = key;
      host.classList.add("poniendo");
      paintList();
    };
    if (d?.type !== "jwsim/tank") {
      A.msg = A.pipeFrom ? `Haga clic en el tanque de destino (origen: ${A.pipeFrom}).` : "Haga clic en el tanque de origen y luego en el de destino.";
      rearm();
      return void paintProps();
    }
    if (!A.pipeFrom || A.pipeFrom === id) {
      A.pipeFrom = id;
      A.msg = `Origen: ${id}. Ahora haga clic en el tanque de destino.`;
      rearm();
      return void paintProps();
    }
    const from = A.pipeFrom;
    A.pipeFrom = null;
    const src = spec.devices.find((q) => q.id === from);
    const busy = String(src?.params?.extraccion ?? "");
    if (busy && !busy.startsWith(`${id}.`)) {
      A.msg = `${from} ya entrega agua a otro equipo (${busy}). Quite esa conexión antes.`;
      return void paintProps();
    }
    const cur = String(d.params?.bomba ?? "").split(".")[0];
    const isMotor = cur && spec.devices.some((q) => q.id === cur && /\/motor/.test(q.type));
    const pump = isMotor ? cur : await Sc().addPlant("jwsim/motor-3ph");
    if (!pump) return;
    Sc().setDeviceParam(id, "bomba", `${pump}.running`);
    Sc().setDeviceParam(id, "desde", from);
    Sc().setDeviceParam(from, "extraccion", `${id}.caudalEntrada`);
    A.msg = `${from} → ${pump} → ${id}: la bomba ${pump} pasa agua de ${from} a ${id}. Cablee ${pump} en Esquema eléctrico.`;
    ctx.refresh();
    select({ kind: "dev", id });
  }

  /**
   * Tope o desviador neumático soltado sobre una cinta: crea el cilindro
   * (válvula 5/2 monoestable, sin cablear) y lo deja en ese punto de la cinta
   * (C1.tope = Y.position, C1.puntoTope = x; o desvio / puntoDesvio).
   */
  async function anchorMount(what, e) {
    A.msg = "";
    const host = e ? pickArm(e) : null;
    const hid = host?.userData.arm.kind === "dev" ? host.userData.arm.id : null;
    const hd = hid ? Sc().specForView().devices.find((d) => d.id === hid) : null;
    A.host = hid;
    if (hd?.type !== "jwsim/conveyor") return (A.msg = "Suéltelo sobre una cinta, en el punto donde va."), null;
    if (hd.params?.[what]) return (A.msg = `La cinta ${hid} ya tiene ${what === "tope" ? "tope" : "desviador"} (${hd.params[what]}).`), null;
    setPtr(e);
    const hit = ray.intersectObject(host, true).find((h) => !h.object.userData?.isLabel);
    const L = Number(V.objects?.get(hid)?.model?.L ?? 2);
    const lx = hit ? host.worldToLocal(hit.point.clone()).x : L / 2;
    const at = Math.round(Math.max(0.3, Math.min(L - 0.3, lx)) * 100) / 100;
    const id = await Sc().addPlant("jwsim/solenoid-valve");
    if (!id) return null;
    Sc().setDeviceParam(hid, what, `${id}.position`);
    Sc().setDeviceParam(hid, what === "tope" ? "puntoTope" : "puntoDesvio", at);
    return id;
  }

  /** Crea lo del catálogo en (x, z): un equipo (también en el esquema) o una pieza de ambiente. */
  async function create(key, x, z, e) {
    if (running() || !key) return;
    const [kind, what] = key.split(":");
    if (kind === "tool") return pipeTool(key, e);
    if (kind === "mount") {
      const id = await anchorMount(what, e);
      ctx.refresh();
      if (!id) return void paintProps();
      A.msg = `${id} (cilindro del ${what === "tope" ? "tope" : "desviador"}) quedó en ${A.host}. Cablee su bobina en Esquema eléctrico.`;
      select({ kind: "dev", id: A.host });
      return;
    }
    if (kind === "sensor") {
      const id = await anchorSensor(what, e);
      ctx.refresh();
      if (!id) return void paintProps();
      // El sensor queda dentro de su anfitrión: se selecciona el anfitrión.
      A.msg = `${id} quedó anclado a ${A.host}. Cablee su salida en Esquema eléctrico.`;
      select({ kind: "dev", id: A.host });
      return;
    }
    const p = { x: snap(x), z: snap(z) };
    if (kind === "type") {
      const id = await Sc().addPlant(what, p);
      if (id) A.pending = { kind: "dev", id };
      if (id && FLOWS.has(what)) {
        ctx.refresh();
        joinFlow();
      }
    } else {
      const spec = Sc().specForView();
      const used = new Set((spec.plant3d?.pieces ?? []).map((q) => q.id));
      let n = 1;
      while (used.has(`A${n}`)) n++;
      const id = `A${n}`;
      const extra = what === "modelo" && A.importing ? { params: { escala: 1, src: A.importing.src, nombre: A.importing.name } } : {};
      if (what === "modelo") {
        if (!A.importing) return;
        A.importing = null;
      }
      Sc().editPlant3d((pl) => ({ ...pl, pieces: [...(pl.pieces ?? []), { id, kind: what, ...p, ...extra }] }));
      A.pending = { kind: "piece", id };
    }
    ctx.refresh();
    if (A.pending) {
      select(A.pending);
      A.pending = null;
    }
  }

  // ---- eventos
  btn.addEventListener("click", () => setOn(!A.on));
  $("vb-search").addEventListener("input", paintList);
  $("vb-grid").addEventListener("change", (e) => {
    const g = Number(e.target.value);
    Sc().editPlant3d((pl) => ({ ...pl, grid: g === 0.5 ? undefined : g }));
  });
  $("vb-auto").addEventListener("click", () => {
    if (!running()) Sc().resetPlant3d();
  });
  $("vb-tab-plant")?.addEventListener("click", () => {
    if (A.pneu) setPneu("");
    if (A.board) setBoard(false);
  });
  $("vb-board").addEventListener("click", () => setBoard(true, { door: false }));
  $("vb-door")?.addEventListener("click", () => setBoard(true, { door: true }));
  $("vb-list").addEventListener("click", (e) => {
    const pPick = e.target.closest("[data-pneu-pick]");
    if (pPick && A.pneu) {
      const cid = pPick.dataset.pneuPick;
      const pg = pneuGroupOf(A.pneu);
      const it = pg?.userData?.pneu?.items?.find((x) => x.id === cid);
      A.pneuSel = cid;
      A.pneuAt = it ? [it.lx, it.ly] : null;
      A.msg = "";
      if (it) V.focusFlash?.(it.cyl);
      paintList();
      paintProps();
      return;
    }
    const bPick = e.target.closest("[data-board-pick]");
    if (bPick) {
      const id = bPick.dataset.boardPick;
      const door = bPick.dataset.door === "1";
      A.boardSel = id;
      A.boardDoor = door;
      A.doorTab = door;
      A.msg = "";
      const info = boardSelectedPos();
      if (info) {
        A.boardAt = [info.x, info.y];
        V.focusFlash?.(info.mesh);
      }
      paintList();
      paintProps();
      return;
    }
    const add = e.target.closest(".vb-add[data-key]");
    if (add) {
      if (running()) return;
      // Importar: primero se elige el archivo; luego un clic en el piso lo ubica.
      if (add.dataset.key === "piece:modelo" && A.armed !== "piece:modelo") {
        pickModel().then((ok) => {
          if (!ok) return;
          A.armed = "piece:modelo";
          host.classList.add("poniendo");
          paintList();
        });
        return;
      }
      A.armed = A.armed === add.dataset.key ? null : add.dataset.key;
      host.classList.toggle("poniendo", !!A.armed);
      paintList();
      return;
    }
    const kid = e.target.closest("[data-focus-dev]");
    if (kid) {
      A.kidSel = kid.dataset.focusDev;
      window.Jwsim3D?.focusComponent?.("dev", A.kidSel, { edit: false });
      paintList();
      return;
    }
    const aPick = e.target.closest("[data-arm-pick]");
    if (!aPick) return;
    A.kidSel = null;
    const [kind, ...rest] = aPick.dataset.armPick.split(":");
    const id = rest.join(":");
    select({ kind, id });
    window.Jwsim3D?.focusComponent?.(kind, id, { edit: false });
  });
  $("vb-props").addEventListener("click", (e) => {
    // Lista de cables: clic en una fila sigue ese cable en el tablero.
    const sg = e.target.closest("[data-seguir]");
    if (sg) return void window.Jwsim3D?.seguirCable?.(Number(sg.dataset.seguir));
    const a = e.target.closest("[data-act]")?.dataset.act;
    if (a === "unlock" && A.sel) {
      Sc()?.setLocked?.(A.sel.kind === "piece" ? "piece" : "device", A.sel.id, false);
      A.msg = "";
      return paintProps();
    }
    if (a === "open-board") return setBoard(true, { door: false });
    if (a === "board-done") return setBoard(false);
    if (a === "open-pneu") {
      const pg = A.sel?.kind === "dev" ? V.armIndex?.get(`dev:${A.sel.id}`) : null;
      const pid = pg?.userData?.pneu?.id;
      if (pid) setPneu(pid);
      return;
    }
    if (a === "pneu-done") return setPneu("");
    if (a === "pneu-auto") {
      setPneu("");
      return void Sc().editPlant3d((pl) => ({ ...pl, pneuBoards: undefined }));
    }
    if (a === "board-plate") {
      A.doorTab = false;
      A.boardDoor = false;
      lookAtBoard();
      paintList();
      paintProps();
      return;
    }
    if (a === "board-door") {
      A.doorTab = true;
      A.boardDoor = true;
      lookAtDoor();
      paintList();
      paintProps();
      return;
    }
    if (a === "board-auto") return void Sc().editPlant3d((pl) => ({ ...pl, panel: { ...(pl.panel ?? {}), layout: undefined, size: undefined, door: undefined } }));
    if (a === "rot") rotate(1);
    if (a === "rot-ccw") rotate(-1);
  });
  $("vb-props").addEventListener("change", (e) => {
    const lp = e.target.dataset?.linkPart;
    if (lp != null && A.sel?.kind === "piece") {
      const id = A.sel.id;
      const v = e.target.value;
      return void Sc().editPlant3d((pl) => ({ ...pl, pieces: (pl.pieces ?? []).map((q) => (q.id === id ? { ...q, enlaces: { ...(q.enlaces ?? {}), [lp]: v } } : q)) }));
    }
    const b = e.target.dataset?.board;
    if (b && (A.board || A.sel?.kind === "panel") && V.panel) {
      const v = Number(e.target.value);
      if (b === "grid") return void Sc().editPlant3d((pl) => ({ ...pl, panel: { ...(pl.panel ?? {}), grid: v === 0.05 ? undefined : v } }));
      if (b === "size") {
        const layout = { ...boardLayout(), ...(boardOf().layout ?? {}) };
        if (e.target.value === "custom") {
          // A medida: se queda la medida de ahora y se editan ancho y alto.
          return void Sc().editPlant3d((pl) => ({ ...pl, panel: { ...(pl.panel ?? {}), size: [+V.panel.W.toFixed(3) + 0.05, +V.panel.H.toFixed(3)], layout } }));
        }
        const [h, w, d] = e.target.value.split("x").map(Number);
        return void Sc().editPlant3d((pl) => ({ ...pl, panel: { ...(pl.panel ?? {}), size: [w / 1000, h / 1000, d / 1000], layout } }));
      }
      if (!(v > 0)) return;
      const q = (x) => +(Math.round(x / 0.05) * 0.05).toFixed(3);
      const size = [b === "w" ? q(v) : +V.panel.W.toFixed(3), b === "h" ? q(v) : +V.panel.H.toFixed(3)];
      // Al cambiar la medida, los equipos guardan su lugar (si no lo tenían, el de ahora).
      const layout = { ...boardLayout(), ...(boardOf().layout ?? {}) };
      return void Sc().editPlant3d((pl) => ({ ...pl, panel: { ...(pl.panel ?? {}), size, layout } }));
    }
    const pb = e.target.dataset?.pneuBoard;
    if (pb === "grid" && A.pneu) {
      const v = Number(e.target.value) === 0.025 ? 0.025 : 0.05;
      return void commitPneuBoards((boards) => boards.map((q) => (q.id === A.pneu ? { ...q, grid: v === 0.05 ? undefined : v } : q)));
    }
    const ps = e.target.dataset?.pneuSize;
    if (ps) {
      const v = Number(e.target.value);
      const pg = A.pneu ? pneuGroupOf(A.pneu) : A.sel?.kind === "dev" ? V.armIndex?.get(`dev:${A.sel.id}`) : null;
      const pn = pg?.userData?.pneu;
      if (!pn || !(v > 0)) return;
      const nw = ps === "w" ? Math.max(1.0, Math.min(4.5, q25(v))) : pn.w;
      const nh = ps === "h" ? Math.max(0.4, Math.min(1.6, q25(v))) : pn.h;
      return void commitPneuBoards((boards) =>
        boards.map((q) => {
          if (q.id !== pn.id) return q;
          const layout = {};
          for (const [cid, [lx, ly]] of Object.entries(q.layout ?? {})) layout[cid] = clampCylPos(lx, ly, nw, nh, pn.cylBox);
          return { ...q, size: [+nw.toFixed(3), +nh.toFixed(3)], layout };
        }),
      );
    }
    const pp = e.target.dataset?.pneuPos;
    if (pp && A.pneu && A.pneuSel) {
      const pg = pneuGroupOf(A.pneu);
      const pn = pg?.userData?.pneu;
      const it = pn?.items?.find((x) => x.id === A.pneuSel);
      const v = Number(e.target.value);
      if (!pn || !it || !Number.isFinite(v)) return;
      const st = pn.grid || 0.05;
      const qs = (val) => Math.round(+(val / st).toFixed(6)) * st;
      const [lx, ly] = clampCylPos(pp === "x" ? qs(v) : it.lx, pp === "y" ? qs(v) : it.ly, pn.w, pn.h, pn.cylBox);
      const hit = pneuOverlap(pn, it.id, lx, ly);
      if (hit) {
        A.msg = `Se cruza con ${hit}: ${it.id} vuelve a su lugar.`;
        return paintProps();
      }
      A.msg = "";
      A.pneuAt = [lx, ly];
      return void commitPneuBoards((boards) => boards.map((q) => (q.id === pn.id ? { ...q, layout: { ...q.layout, [it.id]: [+lx.toFixed(3), +ly.toFixed(3)] } } : q)));
    }
    const pm = e.target.dataset?.pneuMove;
    if (pm && A.pneu) {
      const targetId = e.target.value;
      if (!targetId) return;
      const srcPg = pneuGroupOf(A.pneu);
      const srcPn = srcPg?.userData?.pneu;
      if (!srcPn) return;
      return void commitPneuBoards((boards) => {
        const src = boards.find((q) => q.id === srcPn.id);
        if (!src || !src.layout?.[pm]) return boards;
        const pos = src.layout[pm];
        delete src.layout[pm];
        if (targetId === "__new__") {
          const nid = nextPneuId(boards);
          const [lx, ly] = clampCylPos(0.15, 0.4, 1.1, 0.7, srcPn.cylBox);
          boards.push({ id: nid, x: +(src.x + src.size[0] + 0.5).toFixed(3), z: src.z, size: [1.1, 0.7], layout: { [pm]: [lx, ly] } });
          A.pneu = nid;
        } else {
          const dst = boards.find((q) => q.id === targetId);
          if (!dst) return boards;
          const dstPg = pneuGroupOf(targetId);
          const dstPn = dstPg?.userData?.pneu;
          // Buscar un hueco libre en el banco destino; si hace falta, ampliar su ancho o alto.
          const [dw, dh] = dst.size;
          let placed = null;
          const stepY = 0.3;
          for (let ly = 0.4; ly <= dh - 0.075 + 1e-6 && !placed; ly += stepY) {
            for (let lx = 0.15; lx <= dw - srcPn.cylBox.w - 0.05 + 1e-6 && !placed; lx += 1.0) {
              const clash = Object.values(dst.layout).some(([ox, oy]) => Math.abs(ox - lx) < srcPn.cylBox.w - 0.01 && Math.abs(oy - ly) < srcPn.cylBox.h - 0.01);
              if (!clash) placed = [+lx.toFixed(3), +ly.toFixed(3)];
            }
          }
          if (!placed) {
            // Ampliar ancho hasta 4,5 m o agregar fila arriba/abajo.
            const nextW = dw + 1.0 <= 4.5 ? +(dw + 1.0).toFixed(3) : dw;
            const nextH = nextW > dw ? dh : Math.min(1.6, +(dh + 0.35).toFixed(3));
            dst.size = [nextW, nextH];
            placed = nextW > dw ? [+(dw - 0.1 + 0.15).toFixed(3), Math.min(+(nextH - 0.1).toFixed(3), 0.4)] : [0.15, Math.min(+(nextH - 0.1).toFixed(3), +(dh + 0.1).toFixed(3))];
          }
          dst.layout[pm] = clampCylPos(placed[0], placed[1], dst.size[0], dst.size[1], dstPn?.cylBox ?? srcPn.cylBox);
          A.pneu = dst.id;
        }
        A.pendingPneuLook = A.pneu;
        return boards.filter((q) => Object.keys(q.layout ?? {}).length > 0);
      });
    }
    const bp = e.target.dataset?.boardPos;
    if (bp && A.board && A.boardSel && V.panel) {
      const info = boardSelectedPos();
      const v = Number(e.target.value);
      if (!info || !Number.isFinite(v)) return;
      const d = Sc()?.specForView?.()?.devices?.find((x) => x.id === A.boardSel);
      if (d?.locked) return;
      const mesh = info.mesh;
      const x0 = mesh.position.x;
      const y0 = mesh.position.y;
      if (A.boardDoor) {
        const dr = doorOf();
        const q = (val) => Math.round(+(val / DOOR_GRID).toFixed(6)) * DOOR_GRID;
        const nx = bp === "x" ? Math.max(0.05, Math.min(q(v), dr.w - 0.05)) : x0;
        const ny = bp === "y" ? Math.max(0.075, Math.min(q(v), dr.h - 0.05)) : y0;
        mesh.position.x = nx;
        mesh.position.y = ny;
        const hit = overlapOf(mesh);
        if (hit) {
          mesh.position.x = x0;
          mesh.position.y = y0;
          A.msg = `Se cruza con ${hit}: ${A.boardSel} vuelve a su lugar.`;
          return paintProps();
        }
        A.msg = "";
        A.boardAt = [nx, ny];
        Sc().editPlant3d((pl) => ({ ...pl, panel: { ...(pl.panel ?? {}), door: doorLayout() } }));
      } else {
        const plate = plateOf();
        const st = boardGrid();
        const q = (val) => Math.round(+(val / st).toFixed(6)) * st;
        let lx = bp === "x" ? q(v) : info.x;
        let ly = bp === "y" ? q(v) : info.y;
        lx = Math.max(0.05, Math.min(lx, plate.w - info.w));
        ly = Math.max(0, Math.min(ly, plate.h - info.h));
        mesh.position.x = plate.left + lx + info.w / 2;
        mesh.position.y = plate.bottom + ly + info.h / 2;
        const hit = overlapOf(mesh);
        if (hit) {
          mesh.position.x = x0;
          mesh.position.y = y0;
          A.msg = `Se cruza con ${hit}: ${A.boardSel} vuelve a su lugar.`;
          return paintProps();
        }
        A.msg = "";
        A.boardAt = [lx, ly];
        Sc().editPlant3d((pl) => ({ ...pl, panel: { ...(pl.panel ?? {}), layout: { ...boardLayout() }, size: pl.panel?.size ?? [+V.panel.W.toFixed(3), +V.panel.H.toFixed(3)] } }));
      }
      return;
    }
    const posAxis = e.target.dataset?.pos;
    if (posAxis && A.sel && !A.board && !running()) {
      const s = A.sel;
      if (lockedEntry(s.kind, s.id)) return;
      const g = V.armIndex?.get(`${s.kind}:${s.id}`);
      const v = Number(e.target.value);
      if (!g || !Number.isFinite(v)) return;
      const cur = placeOf(g);
      if (posAxis === "r") {
        g.rotation.y = deg(v);
        gridAlign(g, grid());
      } else if (posAxis === "x") {
        g.position.x = +(snap(v)).toFixed(6);
      } else if (posAxis === "z") {
        g.position.z = +(snap(v)).toFixed(6);
      }
      A.helper?.update();
      commit(s.kind, s.id, { ...placeOf(g), ...(posAxis === "r" ? { r: ((v % 360) + 360) % 360 } : { r: cur.r }) });
      paintList();
      paintProps();
      return;
    }
    const k = e.target.dataset?.dim;
    const s = A.sel;
    const v = Number(e.target.value);
    if (!k || !s || s.kind !== "piece" || !(v > 0) || lockedEntry("piece", s.id)) return;
    Sc().editPlant3d((pl) => ({ ...pl, pieces: (pl.pieces ?? []).map((q) => (q.id === s.id ? { ...q, params: { ...(q.params ?? {}), [k]: v } } : q)) }));
  });

  canvas.addEventListener(
    "pointerdown",
    (e) => {
      if (!A.on || e.button !== 0 || running()) return;
      if (A.pneu) {
        const pg = pneuGroupOf(A.pneu);
        const q = pg && pickPneuCyl(e, pg);
        const p0 = q && planeAt(e, pg, 0.075);
        if (!q || !p0) return;
        e.stopImmediatePropagation();
        const cid = q.userData.pneuCyl;
        const pn = pg.userData.pneu;
        const it = pn.items.find((x) => x.id === cid);
        A.pneuSel = cid;
        A.pneuAt = it ? [it.lx, it.ly] : null;
        A.drag = { pneu: true, pg, pn, it, g: q, p0, x0: q.position.x, y0: q.position.y, lx0: it.lx, ly0: it.ly, moved: false };
        V.controls.enabled = false;
        canvas.setPointerCapture(e.pointerId);
        paintList();
        paintProps();
        return;
      }
      if (A.board) {
        const q = pickBoard(e);
        const door = !!q?.userData.doorDev;
        const p0 = q && (door ? planeAt(e, q.parent, doorOf().z) : plateAt(e));
        if (!q || !p0) return;
        e.stopImmediatePropagation();
        const sz = q.userData.panelSize;
        A.boardSel = q.userData.panelDev ?? q.userData.doorDev;
        A.boardDoor = door;
        A.doorTab = door;
        A.drag = { board: true, door, din: !door && DIN.test(typeOf(A.boardSel)), g: q, p0, x0: q.position.x, y0: q.position.y, w: sz[0], h: sz[1], moved: false };
        V.controls.enabled = false;
        canvas.setPointerCapture(e.pointerId);
        paintList();
        paintProps();
        return;
      }
      if (A.armed) {
        const p = groundAt(e);
        e.stopImmediatePropagation();
        const key = A.armed;
        A.armed = null;
        host.classList.remove("poniendo");
        paintList();
        if (p) create(key, p.x, p.z, e);
        return;
      }
      const g = pickArm(e);
      if (!g) {
        select(null);
        return;
      }
      e.stopImmediatePropagation();
      const { kind, id } = g.userData.arm;
      select({ kind, id });
      if (lockedEntry(kind, id)) {
        A.msg = "Componente bloqueado: desbloquéelo para moverlo.";
        paintProps();
        return;
      }
      const p0 = groundAt(e);
      if (!p0) return;
      // Se arrastra la huella: su esquina queda sobre las líneas de la rejilla.
      const fb = footprint(g);
      A.drag = { g, kind, id, p0, x0: g.position.x, z0: g.position.z, ox: fb.min.x - g.position.x, oz: fb.min.z - g.position.z, moved: false };
      V.controls.enabled = false;
      canvas.setPointerCapture(e.pointerId);
    },
    { capture: true },
  );
  canvas.addEventListener("pointermove", (e) => {
    const d = A.drag;
    if (!d) {
      if (A.on && !e.buttons) canvas.style.cursor = A.armed ? "crosshair" : (A.pneu ? pneuGroupOf(A.pneu) && pickPneuCyl(e, pneuGroupOf(A.pneu)) : A.board ? V.panel && pickBoard(e) : pickArm(e)) ? "move" : "";
      return;
    }
    if (d.pneu) {
      const p = planeAt(e, d.pg, 0.075);
      if (!p) return;
      const st = d.pn.grid || 0.05;
      const qs = (v) => Math.round(+(v / st).toFixed(6)) * st;
      const [lx, ly] = clampCylPos(qs(d.lx0 + p.x - d.p0.x), qs(d.ly0 + p.y - d.p0.y), d.pn.w, d.pn.h, d.pn.cylBox);
      const nx = lx - 0.15;
      const ny = d.pn.yBottom + ly - 1.15;
      if (nx !== d.g.position.x || ny !== d.g.position.y) {
        d.g.position.x = nx;
        d.g.position.y = ny;
        d.it.lx = lx;
        d.it.ly = ly;
        d.moved = true;
        A.pneuAt = [lx, ly];
        paintProps();
      }
      return;
    }
    if (d.board && d.door) {
      // Puerta: el centro del mando cae en la malla de 2,5 cm, dentro de la puerta.
      const dr = doorOf();
      const p = dr && planeAt(e, d.g.parent, dr.z);
      if (!p) return;
      const q = (v) => Math.round(+(v / DOOR_GRID).toFixed(6)) * DOOR_GRID;
      const x = Math.max(0.05, Math.min(q(d.x0 + p.x - d.p0.x), dr.w - 0.05));
      const y = Math.max(0.075, Math.min(q(d.y0 + p.y - d.p0.y), dr.h - 0.05));
      if (x !== d.g.position.x || y !== d.g.position.y) {
        d.g.position.x = x;
        d.g.position.y = y;
        d.moved = true;
        A.boardAt = [x, y];
        paintProps();
      }
      return;
    }
    if (d.pneu) {
      if (d.moved) {
        const hit = pneuOverlap(d.pn, d.it.id, d.it.lx, d.it.ly);
        if (hit) {
          d.g.position.x = d.x0;
          d.g.position.y = d.y0;
          d.it.lx = d.lx0;
          d.it.ly = d.ly0;
          A.msg = `Se cruza con ${hit}: ${d.it.id} vuelve a su lugar.`;
          A.pneuAt = [d.lx0, d.ly0];
          paintProps();
          return;
        }
        A.msg = "";
        commitPneuBoards((boards) => boards.map((q) => (q.id === d.pn.id ? { ...q, layout: { ...q.layout, [d.it.id]: [+d.it.lx.toFixed(3), +d.it.ly.toFixed(3)] } } : q)));
      }
      return;
    }
    if (d.board) {
      const p = plateAt(e);
      const plate = plateOf();
      if (!p || !plate) return;
      const st = boardGrid();
      const q = (v) => Math.round(+(v / st).toFixed(6)) * st;
      // La esquina inferior izquierda del equipo cae en la malla, dentro de la placa.
      const rawLx = Math.max(0.05, Math.min(d.x0 - d.w / 2 - plate.left + p.x - d.p0.x, plate.w - d.w));
      const rawLy = Math.max(0, Math.min(d.y0 - d.h / 2 - plate.bottom + p.y - d.p0.y, plate.h - d.h));
      let lx = q(rawLx);
      let ly = q(rawLy);
      // A la izquierda baja la canaleta vertical (5 cm): los equipos quedan a su derecha.
      lx = Math.max(0.05, Math.min(lx, plate.w - d.w));
      ly = Math.max(0, Math.min(ly, plate.h - d.h));
      let x = plate.left + lx + d.w / 2;
      let y = plate.bottom + ly + d.h / 2;
      // Riel DIN: si queda a menos de 1,5 cm de un vecino de la misma fila, se pega a él.
      if (d.din) {
        const near = dinNeighbor(d.g, plate.left + rawLx + d.w / 2, plate.bottom + rawLy + d.h / 2, d.w);
        if (near) {
          [x, y] = near;
          lx = x - d.w / 2 - plate.left;
          ly = y - d.h / 2 - plate.bottom;
        }
      }
      if (x !== d.g.position.x || y !== d.g.position.y) {
        d.g.position.x = x;
        d.g.position.y = y;
        d.moved = true;
        A.boardAt = [lx, ly];
        paintProps();
      }
      return;
    }
    const p = groundAt(e);
    if (!p) return;
    const x = +(snap(d.x0 + p.x - d.p0.x + d.ox) - d.ox).toFixed(6);
    const z = +(snap(d.z0 + p.z - d.p0.z + d.oz) - d.oz).toFixed(6);
    if (x !== d.g.position.x || z !== d.g.position.z) {
      d.g.position.x = x;
      d.g.position.z = z;
      d.moved = true;
      A.helper?.update();
    }
  });
  const end = () => {
    const d = A.drag;
    if (!d) return;
    A.drag = null;
    V.controls.enabled = true;
    if (d.pneu) {
      if (d.moved) {
        const hit = pneuOverlap(d.pn, d.it.id, d.it.lx, d.it.ly);
        if (hit) {
          d.g.position.x = d.x0;
          d.g.position.y = d.y0;
          d.it.lx = d.lx0;
          d.it.ly = d.ly0;
          A.msg = `Se cruza con ${hit}: ${d.it.id} vuelve a su lugar.`;
          A.pneuAt = [d.lx0, d.ly0];
          paintProps();
          return;
        }
        A.msg = "";
        commitPneuBoards((boards) => boards.map((q) => (q.id === d.pn.id ? { ...q, layout: { ...q.layout, [d.it.id]: [+d.it.lx.toFixed(3), +d.it.ly.toFixed(3)] } } : q)));
      }
      return;
    }
    if (d.board) {
      if (d.moved) {
        // Dos equipos no ocupan el mismo lugar: si se cruza con otro, vuelve.
        if (d.door) {
          const hit = overlapOf(d.g);
          if (hit) {
            d.g.position.x = d.x0;
            d.g.position.y = d.y0;
            A.msg = `Se cruza con ${hit}: ${d.g.userData.doorDev} vuelve a su lugar.`;
            A.boardAt = null;
            paintProps();
            return;
          }
          A.msg = "";
          const door = doorLayout();
          Sc().editPlant3d((pl) => ({ ...pl, panel: { ...(pl.panel ?? {}), door } }));
          return;
        }
        const hit = overlapOf(d.g);
        if (hit) {
          d.g.position.x = d.x0;
          d.g.position.y = d.y0;
          A.msg = `Se cruza con ${hit}: ${d.g.userData.panelDev} vuelve a su lugar.`;
          A.boardAt = null;
          paintProps();
          return;
        }
        A.msg = "";
        const layout = { ...boardLayout() };
        Sc().editPlant3d((pl) => ({ ...pl, panel: { ...(pl.panel ?? {}), layout, size: pl.panel?.size ?? [+V.panel.W.toFixed(3), +V.panel.H.toFixed(3)] } }));
      }
      return;
    }
    if (d.moved) commit(d.kind, d.id, placeOf(d.g));
  };
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);
  window.addEventListener("keydown", (e) => {
    if (!A.on || !V.visible || /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName ?? "") || document.activeElement?.closest?.(".monaco-editor")) return;
    if (e.key === "r" || e.key === "R") rotate();
    else if (e.key === "Delete" || e.key === "Supr") remove();
    else if (e.key === "Escape" && A.board) setBoard(false);
    else if (e.key === "Escape" && A.pneu) setPneu("");
    else if (e.key === "Escape") {
      A.armed = null;
      A.pipeFrom = null;
      host.classList.remove("poniendo");
      select(null);
      paintList();
    } else return;
    e.preventDefault();
  });

  return {
    setOn,
    /** Tras volver a dibujar: la selección sigue al mismo equipo o pieza. */
    afterRebuild() {
      paintGrid();
      paintBoardGrid();
      paintPneuGrid();
      if (A.pendingPneuLook) {
        const pg = pneuGroupOf(A.pendingPneuLook);
        A.pendingPneuLook = "";
        if (pg) lookAtPneu(pg);
      }
      if (A.helper) A.helper.removeFromParent();
      A.helper = null;
      if (A.sel) select(A.sel);
      syncRun();
      if (A.on) {
        paintList();
        paintProps();
      }
    },
    syncRun,
    select,
    create,
    state: () => ({ on: A.on, sel: A.sel, armed: A.armed, grid: grid(), gridShown: A.gridMesh?.userData.step ?? null, board: A.board, boardGrid: boardGrid(), boardSel: A.boardSel ?? "", pneu: A.pneu, pneuSel: A.pneuSel }),
    setBoard,
    setPneu,
    lookAtDoor,
    lookAtBoard,
  };
}
