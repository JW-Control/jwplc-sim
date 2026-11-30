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
  { cat: "Ambiente", items: ["piso", "franja", "paso", "caja", "pallet"].map((k) => ({ name: PIECES[k].name, piece: k })) },
];

/** Dónde se ancla cada sensor del catálogo. */
const SENSOR_HOSTS = {
  limit: "una cinta, un cilindro, una puerta o una caja de llegada",
  inductive: "una cinta, un cilindro o una puerta",
  photo: "una cinta, una puerta, un alimentador o una caja de llegada",
  level: "un tanque",
};

/** Nombres de las medidas en el panel de propiedades. */
const DIMS = { ancho: "Ancho (m)", largo: "Largo (m)", alto: "Alto (m)" };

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
  const A = { on: false, sel: null, drag: null, armed: null, helper: null, board: false };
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

  // ---- interfaz: botón, panel de piezas y propiedades
  const btn = document.createElement("button");
  btn.id = "view3d-armar";
  btn.type = "button";
  btn.className = "view3d-armar";
  btn.textContent = "Armar";
  btn.title = "Armar la planta: agregar piezas, mover (arrastrar), girar (R) y quitar (Supr)";
  btn.setAttribute("aria-pressed", "false");
  host.appendChild(btn);
  const panel = document.createElement("aside");
  panel.id = "view3d-build";
  panel.className = "view3d-build";
  panel.hidden = true;
  panel.innerHTML = `
    <div class="vb-head">Piezas</div>
    <input class="vb-search" id="vb-search" type="search" placeholder="Buscar una pieza…" aria-label="Buscar una pieza">
    <select class="vb-cat" id="vb-cat" aria-label="Categoría"><option value="">Todas</option>${CATALOG.map((c) => `<option>${c.cat}</option>`).join("")}</select>
    <div class="vb-count" id="vb-count"></div>
    <div class="vb-list" id="vb-list"></div>
    <div class="vb-props" id="vb-props"></div>
    <div class="vb-foot">
      <label>Rejilla <select id="vb-grid"><option value="0.5">0,5 m</option><option value="0.25">0,25 m</option></select></label>
      <button type="button" id="vb-auto" title="Todos los equipos y el tablero vuelven a su lugar automático (las piezas de ambiente se quedan)">Acomodo automático</button>
      <button type="button" id="vb-board" title="Armar el tablero a mano: mover los equipos sobre la placa de montaje con una malla de 5 cm">Armar el tablero</button>
    </div>`;
  host.appendChild(panel);
  const $ = (id) => panel.querySelector(`#${id}`);
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  function paintList() {
    const q = $("vb-search").value.trim().toLowerCase();
    const cat = $("vb-cat").value;
    let n = 0;
    let html = "";
    for (const c of CATALOG) {
      if (cat && c.cat !== cat) continue;
      const items = c.items.filter((it) => !q || it.name.toLowerCase().includes(q));
      if (!items.length) continue;
      html += `<div class="vb-cat-name">${esc(c.cat)}</div>`;
      for (const it of items) {
        n++;
        const key = it.type ? `type:${it.type}` : it.piece ? `piece:${it.piece}` : it.sensor ? `sensor:${it.sensor}` : it.tool ? `tool:${it.tool}` : it.mount ? `mount:${it.mount}` : "";
        html += it.soon
          ? `<div class="vb-item soon" title="Llega con los anclajes de sensores">${esc(it.name)}<span>Pronto</span></div>`
          : `<div class="vb-item${A.armed === key ? " armed" : ""}" draggable="true" data-key="${esc(key)}" title="${it.sensor ? `Suéltelo sobre ${SENSOR_HOSTS[it.sensor]}` : it.mount ? "Suéltelo sobre una cinta, en el punto donde va" : it.tool ? "Clic aquí, luego clic en el tanque de origen y en el de destino" : "Arrastre a la planta, o clic y luego clic en el piso"}">${esc(it.name)}${it.type || it.sensor || it.tool || it.mount ? `<span class="vb-io">E/S</span>` : ""}</div>`;
      }
    }
    $("vb-list").innerHTML = html || `<div class="vb-empty">Nada con ese nombre.</div>`;
    $("vb-count").textContent = `${n} piezas`;
  }

  function paintProps() {
    const box = $("vb-props");
    if (A.board) return paintBoard(box);
    const s = A.sel;
    if (!s) {
      box.innerHTML = A.msg ? `<div class="vb-hint vb-warn">${esc(A.msg)}</div>` : `<div class="vb-hint">Arrastre una pieza para moverla. R gira 90°, Supr la quita, Esc suelta. Los sensores se sueltan sobre el equipo que detectan.</div>`;
      return;
    }
    const spec = Sc().specForView();
    let html = "";
    if (s.kind === "piece") {
      const pc = (spec.plant3d?.pieces ?? []).find((q) => q.id === s.id);
      if (!pc) return void (box.innerHTML = "");
      const p = { ...(PIECES[pc.kind]?.params ?? {}), ...(pc.params ?? {}) };
      html += `<div class="vb-sel">${esc(PIECES[pc.kind]?.name ?? pc.kind)} <small>${esc(pc.id)}</small></div>`;
      for (const k of Object.keys(PIECES[pc.kind]?.params ?? {}))
        html += `<label class="vb-dim">${DIMS[k]} <input type="number" step="${grid()}" min="0.1" data-dim="${k}" value="${p[k]}"></label>`;
    } else if (s.kind === "panel") {
      html += `<div class="vb-sel">Tablero</div><div class="vb-hint">Sus equipos se editan en el esquema. Con «Armar el tablero» se acomodan a mano sobre la placa.</div>`;
    } else {
      const d = spec.devices.find((q) => q.id === s.id);
      html += `<div class="vb-sel">${esc(s.id)} <small>${esc(d?.type?.split("/")[1] ?? "")}</small></div><div class="vb-hint">${A.msg ? esc(A.msg) : "Equipo con E/S: se cablea y se configura en Esquema eléctrico."}</div>`;
    }
    html += `<div class="vb-actions"><button type="button" data-act="rot">Girar 90° (R)</button>${s.kind === "panel" ? "" : `<button type="button" data-act="del">Quitar (Supr)</button>`}</div>`;
    box.innerHTML = html;
  }

  // ---- tablero armado a mano
  const boardGrid = () => Number(Sc()?.specForView?.()?.plant3d?.panel?.grid ?? 0.05) || 0.05;
  const boardOf = () => Sc()?.specForView?.()?.plant3d?.panel ?? {};
  const plateOf = () => V.panel?.group?.userData?.plate ?? null;
  const doorOf = () => V.panel?.group?.userData?.door ?? null;
  const DOOR_GRID = 0.025;
  /** Equipos que van en el riel DIN (se pegan al vecino de la misma fila). */
  const DIN = /\/(rcd|breaker|motor-protector|contactor|relay|timer-relay|ssr|overload-relay|level-relay|feedthrough|power-24vdc|ammeter|voltmeter|energy-meter|signal-source|potentiometer|usb-rs485)$/;
  const typeOf = (id) => Sc()?.specForView?.()?.devices?.find((d) => d.id === id)?.type ?? "";
  const fmt = (v) => String(+v.toFixed(3)).replace(".", ",");

  function paintBoard(box) {
    const P = V.panel;
    const pb = boardOf();
    const g = boardGrid();
    const plate = plateOf();
    let html = `<div class="vb-sel">Armar el tablero</div>`;
    html += `<div class="vb-hint">${A.msg ? esc(A.msg) : "Arrastre cada equipo sobre la placa de montaje: cae en la malla. Los equipos de riel DIN se pegan al vecino (como en el riel). Los rieles y las canaletas se ponen solos por fila. En la puerta, los mandos y pilotos van en una malla de 2,5 cm."}</div>`;
    html += `<div class="vb-actions"><button type="button" data-act="board-plate">Ver la placa</button><button type="button" data-act="board-door" ${doorOf() ? "" : "disabled"}>Ver la puerta</button></div>`;
    if (P) {
      html += `<label class="vb-dim">Ancho (m) <input type="number" step="0.05" min="0.4" max="2.4" data-board="w" value="${+P.W.toFixed(3)}"></label>`;
      html += `<label class="vb-dim">Alto (m) <input type="number" step="0.05" min="0.4" max="2.2" data-board="h" value="${+P.H.toFixed(3)}"></label>`;
    }
    html += `<label class="vb-dim">Malla <select data-board="grid"><option value="0.05" ${g === 0.05 ? "selected" : ""}>5 cm</option><option value="0.025" ${g === 0.025 ? "selected" : ""}>2,5 cm</option></select></label>`;
    if (A.boardSel && plate) html += `<div class="vb-hint">${esc(A.boardSel)} ${A.boardDoor ? "en la puerta, centro en" : "en"} x ${fmt(A.boardAt?.[0] ?? 0)} m, y ${fmt(A.boardAt?.[1] ?? 0)} m</div>`;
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

  /** Cámara de frente a la placa del tablero. */
  function lookAtBoard() {
    const P = V.panel;
    const plate = plateOf();
    if (!P || !plate) return;
    P.group.updateMatrixWorld(true);
    const c = P.group.localToWorld(new THREE.Vector3(0, plate.bottom + plate.h / 2, plate.z));
    const front = P.group.localToWorld(new THREE.Vector3(0, plate.bottom + plate.h / 2, plate.z + Math.max(plate.w, plate.h) * 1.25 + 0.4));
    V.camera.position.copy(front);
    V.controls.target.copy(c);
    V.controls.update();
    // Una cámara puesta a mano: el ajuste al tamaño de la ventana no la mueve.
    V.userMoved = true;
  }

  /** Cámara de frente a la cara exterior de la puerta abierta. */
  function lookAtDoor() {
    const d = doorOf();
    if (!d) return;
    d.hinge.updateMatrixWorld(true);
    const c = d.hinge.localToWorld(new THREE.Vector3(d.w / 2, d.h / 2, d.z));
    const front = d.hinge.localToWorld(new THREE.Vector3(d.w / 2, d.h / 2, d.z + Math.max(d.w, d.h) * 1.25 + 0.4));
    V.camera.position.copy(front);
    V.controls.target.copy(c);
    V.controls.update();
    V.userMoved = true;
  }

  function setBoard(on) {
    if (on && (!V.panel || V.panel.bench)) {
      A.msg = V.panel ? "El banco de trabajo de las prácticas no se arma a mano." : "Esta planta no tiene tablero.";
      paintProps();
      return;
    }
    A.board = on;
    A.boardSel = "";
    A.msg = "";
    $("vb-board").classList.toggle("on", on);
    if (on) {
      select(null);
      lookAtBoard();
    }
    paintBoardGrid();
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
    A.on = on;
    btn.classList.toggle("on", on);
    btn.setAttribute("aria-pressed", String(on));
    panel.hidden = !on;
    host.classList.toggle("armando", on);
    V.keepCamera = on;
    if (!on) {
      select(null);
      A.armed = null;
      if (A.board) setBoard(false);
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
      const ok = sc.place3d(id, clean(p));
      if (FLOWS.has(sc.specForView().devices.find((d) => d.id === id)?.type)) joinFlow();
      return ok;
    }
    if (kind === "panel") return sc.editPlant3d((pl) => ({ ...pl, panel: { ...(pl.panel ?? {}), x: p.x, z: p.z, r: p.r || undefined } }));
    return sc.editPlant3d((pl) => ({ ...pl, pieces: (pl.pieces ?? []).map((q) => (q.id === id ? { ...q, ...clean(p), ...(p.r ? {} : { r: undefined }) } : q)) }));
  }

  function rotate() {
    const s = A.sel;
    const g = s && V.armIndex?.get(`${s.kind}:${s.id}`);
    if (!g || running()) return;
    // Gira sobre su lugar y vuelve a apoyar la huella en la rejilla.
    g.rotation.y += Math.PI / 2;
    gridAlign(g, grid());
    commit(s.kind, s.id, placeOf(g));
  }

  function remove() {
    const s = A.sel;
    if (!s || running() || s.kind === "panel") return;
    select(null);
    if (s.kind === "dev") Sc().removeDevice(s.id);
    else Sc().editPlant3d((pl) => ({ ...pl, pieces: (pl.pieces ?? []).filter((q) => q.id !== s.id) }));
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
      Sc().editPlant3d((pl) => ({ ...pl, pieces: [...(pl.pieces ?? []), { id, kind: what, ...p }] }));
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
  $("vb-cat").addEventListener("change", paintList);
  $("vb-grid").addEventListener("change", (e) => {
    const g = Number(e.target.value);
    Sc().editPlant3d((pl) => ({ ...pl, grid: g === 0.5 ? undefined : g }));
  });
  $("vb-auto").addEventListener("click", () => {
    if (!running()) Sc().resetPlant3d();
  });
  $("vb-board").addEventListener("click", () => setBoard(!A.board));
  $("vb-list").addEventListener("click", (e) => {
    const it = e.target.closest(".vb-item[data-key]");
    if (!it) return;
    A.armed = A.armed === it.dataset.key ? null : it.dataset.key;
    host.classList.toggle("poniendo", !!A.armed);
    paintList();
  });
  $("vb-list").addEventListener("dragstart", (e) => {
    const it = e.target.closest(".vb-item[data-key]");
    if (!it) return;
    e.dataTransfer.setData("text/x-jwsim-pieza", it.dataset.key);
    e.dataTransfer.effectAllowed = "copy";
  });
  canvas.addEventListener("dragover", (e) => {
    if (A.on && e.dataTransfer.types.includes("text/x-jwsim-pieza")) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    }
  });
  canvas.addEventListener("drop", (e) => {
    const key = e.dataTransfer.getData("text/x-jwsim-pieza");
    if (!A.on || !key) return;
    e.preventDefault();
    const p = groundAt(e);
    if (p) create(key, p.x, p.z, e);
  });
  $("vb-props").addEventListener("click", (e) => {
    const a = e.target.closest("[data-act]")?.dataset.act;
    if (a === "board-done") return setBoard(false);
    if (a === "board-plate") return lookAtBoard();
    if (a === "board-door") return lookAtDoor();
    if (a === "board-auto") return void Sc().editPlant3d((pl) => ({ ...pl, panel: { ...(pl.panel ?? {}), layout: undefined, size: undefined, door: undefined } }));
    if (a === "rot") rotate();
    if (a === "del") remove();
  });
  $("vb-props").addEventListener("change", (e) => {
    const b = e.target.dataset?.board;
    if (b && A.board && V.panel) {
      const v = Number(e.target.value);
      if (b === "grid") return void Sc().editPlant3d((pl) => ({ ...pl, panel: { ...(pl.panel ?? {}), grid: v === 0.05 ? undefined : v } }));
      if (!(v > 0)) return;
      const q = (x) => Math.round(x / 0.05) * 0.05;
      const size = [b === "w" ? q(v) : +V.panel.W.toFixed(3), b === "h" ? q(v) : +V.panel.H.toFixed(3)];
      // Al cambiar la medida, los equipos guardan su lugar (si no lo tenían, el de ahora).
      const layout = { ...boardLayout(), ...(boardOf().layout ?? {}) };
      return void Sc().editPlant3d((pl) => ({ ...pl, panel: { ...(pl.panel ?? {}), size, layout } }));
    }
    const k = e.target.dataset?.dim;
    const s = A.sel;
    const v = Number(e.target.value);
    if (!k || !s || s.kind !== "piece" || !(v > 0)) return;
    Sc().editPlant3d((pl) => ({ ...pl, pieces: (pl.pieces ?? []).map((q) => (q.id === s.id ? { ...q, params: { ...(q.params ?? {}), [k]: v } } : q)) }));
  });

  canvas.addEventListener(
    "pointerdown",
    (e) => {
      if (!A.on || e.button !== 0 || running()) return;
      if (A.board) {
        const q = pickBoard(e);
        const door = !!q?.userData.doorDev;
        const p0 = q && (door ? planeAt(e, q.parent, doorOf().z) : plateAt(e));
        if (!q || !p0) return;
        e.stopImmediatePropagation();
        const sz = q.userData.panelSize;
        A.boardSel = q.userData.panelDev ?? q.userData.doorDev;
        A.boardDoor = door;
        A.drag = { board: true, door, din: !door && DIN.test(typeOf(A.boardSel)), g: q, p0, x0: q.position.x, y0: q.position.y, w: sz[0], h: sz[1], moved: false };
        V.controls.enabled = false;
        canvas.setPointerCapture(e.pointerId);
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
      if (A.on && !e.buttons) canvas.style.cursor = A.armed ? "crosshair" : (A.board ? V.panel && pickBoard(e) : pickArm(e)) ? "move" : "";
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
    if (d.board) {
      const p = plateAt(e);
      const plate = plateOf();
      if (!p || !plate) return;
      const st = boardGrid();
      const q = (v) => Math.round(+(v / st).toFixed(6)) * st;
      // La esquina inferior izquierda del equipo cae en la malla, dentro de la placa.
      let lx = q(d.x0 - d.w / 2 - plate.left + p.x - d.p0.x);
      let ly = q(d.y0 - d.h / 2 - plate.bottom + p.y - d.p0.y);
      // A la izquierda baja la canaleta vertical (5 cm): los equipos quedan a su derecha.
      lx = Math.max(0.05, Math.min(lx, plate.w - d.w));
      ly = Math.max(0, Math.min(ly, plate.h - d.h));
      let x = plate.left + lx + d.w / 2;
      let y = plate.bottom + ly + d.h / 2;
      // Riel DIN: si queda a menos de 1,5 cm de un vecino de la misma fila, se pega a él.
      if (d.din) {
        const near = dinNeighbor(d.g, x, y, d.w);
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
      if (A.helper) A.helper.removeFromParent();
      A.helper = null;
      if (A.sel) select(A.sel);
      syncRun();
      if (A.on) paintProps();
    },
    syncRun,
    select,
    create,
    state: () => ({ on: A.on, sel: A.sel, armed: A.armed, grid: grid(), gridShown: A.gridMesh?.userData.step ?? null, board: A.board, boardGrid: boardGrid(), boardSel: A.boardSel ?? "" }),
    setBoard,
    lookAtDoor,
    lookAtBoard,
  };
}
