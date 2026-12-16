// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Vista de escena (G7): la placa JWPLC Basic (SVG del render, con su pantalla
// y su botonera) y los dispositivos industriales como objetos movibles,
// cableados borne a borne. Sin simular, la escena se analiza en t = 0
// (avisos de cableado, fallas inmediatas); con la simulación en marcha el
// proceso principal co-simula (app/lib/scene-session.mjs) y aquí se ven los
// estados y se accionan los dispositivos.
"use strict";

(() => {
  const NS = "http://www.w3.org/2000/svg";
  const api = window.jwsim;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  // Grilla de la escena: bornes, dispositivos y tramos de cable caen en
  // múltiplos de GRID. El SVG de la placa declara cada cuántas unidades
  // caen sus tornillos (data-grid): con esa escala, cada 20 px.
  const GRID = 20;
  const BOARD_K = GRID / 57;
  const snap = (v) => Math.round(v / GRID) * GRID;
  // Colores de cable (IEC 60445 y usuales en tablero).
  const WIRE_COLORS = {
    rojo: "#e0392b", azul: "#2f62d6", celeste: "#55aef0", "marrón": "#8a5a2b", negro: "#2a2e35",
    gris: "#8b929b", blanco: "#eef1f4", naranja: "#f08a24", violeta: "#8e5bd0", "verde-amarillo": "#3fae49",
    // Cable banana verde (laboratorio: bobinas de las electroválvulas).
    verde: "#2fae4f",
  };
  const COLORS = { verde: "#37d67a", rojo: "#ff5d5d", amarillo: "#ffc53d", azul: "#3e9bff", blanco: "#f2f4f7", negro: "#2b2f35" };

  const S = {
    defs: new Map(), // tipo -> definición (sin funciones)
    spec: { devices: [], wiring: [] },
    snap: null,
    running: false,
    view: "board",
    sel: null, // { kind: "device" | "wire", id }
    zoom: 0.8,
    pan: { x: 20, y: 20 },
    boardSvg: null,
    boardEntries: {},
    boardSides: {},
    board: { w: 460, h: 540, k: BOARD_K },
    boardLeds: {}, // señal -> [x, y] del LED de estado (I0_n, Q0_n)
    boardTitles: {}, // borne -> descripción (se ve al pasar el mouse)
    staticPoles: {}, // polos del último análisis sin simular (color automático de cables)
    boardTerms: {}, // borne -> [x, y] en la placa escalada
    drag: null,
    openGroups: new Set(),   // grupos de parámetros desplegados en el inspector
    wiring: null, // { from, x, y }
    rendered: new Map(), // id -> firma del estado dibujado
    analyzeTimer: null,
    undoStack: [],
    redoStack: [],
    clipboard: null,
    // Paleta «Agregar»: bajo el puntero, último clic, elegido para poner
    // (doble clic, con el modelo escogido) y el que se está arrastrando.
    pal: { hover: null, pinned: null, armed: null, dragType: null, shownRunning: false, choice: {} },
    keepPane: false,
    groupExclude: new Set(), // hilos desmarcados al agrupar en un cable multipolar
  };
  // «Sin guardar» de la escena: al cambiar, avisa a la interfaz (título, botón
  // Guardar y diálogo al cerrar o abrir otro proyecto).
  let dirtyFlag = false;
  Object.defineProperty(S, "dirty", {
    get: () => dirtyFlag,
    set(v) {
      v = !!v;
      if (v === dirtyFlag) return;
      dirtyFlag = v;
      window.dispatchEvent(new CustomEvent("jwsim:scenedirty", { detail: v }));
    },
  });

  // ------------------------------------------------------------ símbolos
  // Cada símbolo: tamaño, posición de los bornes y cuerpo según el estado.
  // Bornes "t" (arriba) o "b" (abajo) para orientar el cable al salir.
  // Disposición de cada dispositivo (scene-symbols.js); la placa sale de su SVG.
  // terms: { id: [x, y] } con el punto de entrada del cable (en la grilla).
  const layouts = new Map();
  function symbolFor(dev) {
    return (dev?.id && blocks().hosts.get(dev.id)?.sym) || baseSymbol(dev);
  }
  function baseSymbol(dev) {
    const t = dev.type;
    if (t === "jwsim/jwplc-basic") return { w: S.board.w, h: S.board.h, terms: S.boardEntries, screws: S.boardTerms, sides: S.boardSides, board: true };
    // Una plantilla por variante (p. ej. el modelo de la fuente): la caché va por plantilla.
    const def = S.defs.get(t);
    const p = { ...defaultsOf(t), ...(dev.params ?? {}) };
    // El motor trifásico cambia de bornes con la bornera.
    const key = window.JwsimSymbols.templateKey(t, def, p) ?? (t === "jwsim/motor-3ph" ? `${t}#${p.bornera}` : t);
    if (!layouts.has(key)) {
      const lay = window.JwsimSymbols.layout(t, def, p);
      const terms = {};
      const screws = {};
      const sides = {};
      const k = window.JwsimSymbols.SCREW_INSET;
      for (const [id, v] of Object.entries(lay.terms)) {
        terms[id] = [v.x, v.y];
        screws[id] = [v.x, v.screw ?? (v.side === "t" ? v.y + k : v.y - k)];
        sides[id] = v.side;
      }
      layouts.set(key, { w: lay.w, h: lay.h, terms, screws, sides, alts: lay.alts ?? {}, lay });
    }
    return layouts.get(key);
  }

  const out = (id) => S.snap?.devices.find((d) => d.id === id) ?? { outputs: {}, contacts: {}, actions: {}, damaged: [] };

  function defaultsOf(type) {
    return Object.fromEntries((S.defs.get(type)?.parameters ?? []).map((p) => [p.id, p.default]));
  }

  // ------------------------------------------------------------ bloques de planta
  // Una planta sin bornes propios (montacargas, cinta, tanque, puerta…) se
  // dibuja como un bloque, al estilo de un subsistema: su dibujo adentro y,
  // abajo, la bornera de la máquina con un grupo por cada equipo que le
  // pertenece (los sensores que la miden, parámetro «source», y lo que ella
  // nombra en sus parámetros: motor, bomba, válvulas de agua, sensores). Esos equipos ya no se dibujan sueltos: sus bornes
  // salen en la bornera. Solo cambia el dibujo: cada cable sigue uniendo los
  // mismos bornes (SP0.13, M1.U1…) y el simulador no ve el bloque. Con
  // loose: true en la planta, sus equipos vuelven a dibujarse sueltos.
  const BLOCK_HOST_CATS = new Set(["Planta", "Proceso", "Robótica"]);
  const BLOCK_SOURCE_CATS = new Set(["Sensores", "Instrumentación", "Actuadores"]);
  // Lo que una planta nombra en sus parámetros y va montado en ella. Los
  // cilindros neumáticos (tope, desviador, empujador) y los variadores no:
  // tienen su propio circuito y van en el tablero o en el banco.
  const BLOCK_REF_TYPES = new Set(["jwsim/motor", "jwsim/motor-1ph", "jwsim/motor-3ph", "jwsim/motor-2v", "jwsim/water-valve"]);
  const BLK = { head: 32, pad: GRID, label: 3 * GRID, strip: 3 * GRID };
  const blockCache = { stamp: -1, devs: null, hosts: new Map(), memberOf: new Map() };
  let blockStamp = 0;
  const blockable = (d) => {
    const def = S.defs.get(d?.type);
    return !!def && BLOCK_HOST_CATS.has(def.category ?? "") && !(def.terminals ?? []).length;
  };
  const sourceDev = (d) => String(d?.params?.source ?? "").split(".")[0];
  /** Hosts (planta → bloque) y equipo → planta que lo contiene. */
  function blocks() {
    if (blockCache.stamp === blockStamp && blockCache.devs === S.spec.devices) return blockCache;
    const hosts = new Map();
    const memberOf = new Map();
    const devs = S.spec.devices;
    for (const h of devs) {
      if (h.loose || !blockable(h)) continue;
      const hp = { ...defaultsOf(h.type), ...(h.params ?? {}) };
      // Parámetro de la planta que nombra a cada equipo (motor, bomba, valvula…).
      const via = new Map();
      for (const [k, v] of Object.entries(hp)) {
        if (typeof v !== "string" || k === "source") continue;
        for (const ref of v.split(/[\s,;]+/)) if (ref && !via.has(ref.split(".")[0])) via.set(ref.split(".")[0], k);
      }
      const list = [];
      for (const d of devs) {
        if (d.id === h.id || memberOf.has(d.id) || blockable(d) || d.type === "jwsim/jwplc-basic") continue;
        const cat = S.defs.get(d.type)?.category ?? "";
        const bySource = sourceDev(d) === h.id && BLOCK_SOURCE_CATS.has(cat);
        const byRef = via.has(d.id) && (BLOCK_REF_TYPES.has(d.type) || cat === "Sensores" || cat === "Instrumentación");
        if (!bySource && !byRef) continue;
        const terms = Object.keys(baseSymbol(d).terms);
        if (!terms.length) continue;
        list.push({ dev: d, terms, drive: !bySource && BLOCK_REF_TYPES.has(d.type), via: bySource ? "" : via.get(d.id) });
      }
      if (!list.length) continue;
      // Primero los sensores, después lo que mueve la planta (motor, bomba).
      list.sort((a, b) => Number(a.drive) - Number(b.drive));
      for (const m of list) memberOf.set(m.dev.id, h.id);
      hosts.set(h.id, blockLayout(h, list));
    }
    Object.assign(blockCache, { stamp: blockStamp, devs, hosts, memberOf });
    return blockCache;
  }
  const blockHostOf = (id) => {
    const hid = blocks().memberOf.get(id);
    return hid ? devById(hid) : null;
  };
  const isBlockMember = (id) => blocks().memberOf.has(id);
  /**
   * Medidas del bloque: cabecera, dibujo de la planta y bornera. Cada grupo
   * ocupa (bornes + 1) pasos de grilla, con un paso libre entre grupos; los
   * bornes caen en la grilla y el cable sale hacia abajo.
   */
  function blockLayout(host, list) {
    const base = baseSymbol(host);
    const groups = [];
    let gx = 0;
    for (const m of list) {
      const w = (m.terms.length + 1) * GRID;
      groups.push({ ...m, x: gx, w });
      gx += w + GRID;
    }
    const stripW = gx - GRID;
    const W = Math.ceil(Math.max(base.w + 2 * BLK.pad, stripW + 4 * GRID, 12 * GRID) / GRID) * GRID;
    const px = Math.round((W - base.w) / 2 / GRID) * GRID;
    const py = Math.ceil((BLK.head + BLK.pad) / GRID) * GRID;
    const ly = py + base.h + BLK.pad;
    const H = ly + BLK.label + BLK.strip;
    const sx = Math.round((W - stripW) / 2 / GRID) * GRID;
    const k = window.JwsimSymbols.SCREW_INSET;
    const terms = {};
    for (const g of groups) {
      g.x += sx;
      g.terms.forEach((t, i) => {
        const x = g.x + (i + 1) * GRID;
        terms[`${g.dev.id}.${t}`] = { x, y: H, sx: x, sy: H - k - 6, side: "b", dev: g.dev.id, term: t };
      });
    }
    return {
      host: host.id,
      groups,
      terms,
      plant: { x: px, y: py, w: base.w, h: base.h },
      labelY: ly,
      stripY: ly + BLK.label,
      sym: { w: W, h: H, terms: {}, screws: {}, sides: {}, alts: {}, lay: base.lay, block: true },
    };
  }
  /**
   * El bloque ocupa más que el dibujo suelto de la planta: al aparecer (abrir
   * el proyecto, agrupar) o al cambiar de tamaño (un sensor más), si pisa a
   * otro equipo o a otro bloque se corre a la derecha hasta quedar libre.
   * Mover el bloque a mano después no lo dispara (mismo tamaño).
   */
  const blockSizes = { devs: null, seen: new Map() };
  function settleBlocks() {
    const { hosts } = blocks();
    if (blockSizes.devs !== S.spec.devices) blockSizes.devs = S.spec.devices, blockSizes.seen = new Map();
    const fresh = [...hosts.values()].filter((B) => blockSizes.seen.get(B.host) !== `${B.sym.w}x${B.sym.h}`);
    for (const B of hosts.values()) blockSizes.seen.set(B.host, `${B.sym.w}x${B.sym.h}`);
    if (!fresh.length) return false;
    const M = 2 * GRID;
    const rectOf = (d) => {
      const sm = symbolFor(d);
      return { id: d.id, x1: d.x ?? 0, y1: d.y ?? 0, x2: (d.x ?? 0) + sm.w, y2: (d.y ?? 0) + sm.h };
    };
    const hit = (a, b) => a.x1 < b.x2 + M && b.x1 < a.x2 + M && a.y1 < b.y2 + M && b.y1 < a.y2 + M;
    let moved = false;
    for (const B of fresh.sort((a, b) => (devById(a.host)?.x ?? 0) - (devById(b.host)?.x ?? 0))) {
      const h = devById(B.host);
      if (!h || h.locked) continue;
      for (let k = 0; k < 60; k++) {
        const r = rectOf(h);
        const other = S.spec.devices.filter((d) => d.id !== h.id && !isBlockMember(d.id) && !(d.mount && isMounted(d))).map(rectOf).find((o) => hit(r, o));
        if (!other) break;
        h.x = Math.ceil((other.x2 + M) / GRID) * GRID;
        moved = true;
      }
    }
    return moved;
  }
  /** Texto corto del grupo: qué mide o qué mueve en la planta. */
  function memberRole(m, host) {
    const src = String(m.dev.params?.source ?? "");
    if (src.startsWith(`${host}.`)) return src.slice(host.length + 1);
    return m.via || "";
  }
  /** Dibujo del bloque: marco, cabecera, planta (con sus acciones) y bornera. */
  function drawBlock(dev, B, st, p) {
    const def = S.defs.get(dev.type);
    const { w: W, h: H } = B.sym;
    const icons = window.JwsimComponentIcons;
    let s = `<rect class="dev-hit" x="0" y="0" width="${W}" height="${H}"/>`;
    s += `<rect class="blk-frame" x="0" y="0" width="${W}" height="${H}" rx="6"/>`;
    s += `<rect class="blk-head" x="0" y="0" width="${W}" height="${BLK.head}" rx="6"/><rect class="blk-head" x="0" y="${BLK.head - 8}" width="${W}" height="8"/>`;
    s += `<text class="blk-title" x="12" y="${BLK.head / 2 + 5}">${esc(dev.id)} · ${esc(def?.name ?? dev.type)}</text>`;
    s += `<text class="blk-kind" x="${W - 12}" y="${BLK.head / 2 + 4}">BLOQUE DE PLANTA</text>`;
    s += `<g class="blk-plant" transform="translate(${B.plant.x} ${B.plant.y})">${window.JwsimSymbols.draw(dev.type, B.sym.lay, st, p, def)}</g>`;
    // Bornera: riel y nombre (X + planta) a la izquierda.
    const ry = B.stripY;
    s += `<rect class="blk-rail" x="${B.groups[0].x - 6}" y="${ry + 22}" width="${B.groups.at(-1).x + B.groups.at(-1).w - B.groups[0].x + 12}" height="10" rx="2"/>`;
    s += `<text class="blk-strip-name" x="${B.groups[0].x - 10}" y="${ry + 31}">X-${esc(dev.id)}</text>`;
    for (const g of B.groups) {
      const d = g.dev;
      const ddef = S.defs.get(d.type);
      const o = out(d.id);
      const on = Object.values(o.outputs ?? {}).some((v) => v === true || (typeof v === "number" && v !== 0 && Number.isFinite(v)));
      const sel = isDeviceSelected(d.id);
      const color = icons?.catColor?.(ddef?.category) ?? "#94a3b8";
      const role = memberRole(g, dev.id);
      const name = ddef?.name ?? d.type;
      const maxCh = Math.max(4, Math.floor((g.w - 6) / 4.6));
      const cut = (t) => (t.length > maxCh ? `${t.slice(0, maxCh - 1)}…` : t);
      const ly = B.labelY;
      s += `<g class="blk-member${sel ? " selected" : ""}${o.injected?.length ? " fault" : ""}" data-member="${esc(d.id)}">`;
      s += `<title>${esc(`${d.id} · ${name}${role ? ` · ${role}` : ""}${d.params?.label ? ` · ${d.params.label}` : ""}`)}</title>`;
      s += `<rect class="blk-tag" x="${g.x}" y="${ly + 4}" width="${g.w}" height="${BLK.label - 8}" rx="4" style="--blk-c:${color}"/>`;
      s += `<rect x="${g.x}" y="${ly + 4}" width="4" height="${BLK.label - 8}" rx="2" fill="${color}"/>`;
      s += `<text class="blk-id" x="${g.x + g.w / 2 + 2}" y="${ly + 20}">${esc(cut(d.id))}</text>`;
      s += `<text class="blk-sub" x="${g.x + g.w / 2 + 2}" y="${ly + 32}">${esc(cut(d.params?.label || name))}</text>`;
      if (role) s += `<text class="blk-sub blk-role" x="${g.x + g.w / 2 + 2}" y="${ly + 43}">${esc(cut(role))}</text>`;
      s += `<circle class="blk-led${on ? " on" : ""}" cx="${g.x + g.w - 7}" cy="${ly + 11}" r="3.5"/>`;
      // Bornes de paso: cuerpo, tornillo y número.
      for (const t of g.terms) {
        const bt = B.terms[`${d.id}.${t}`];
        s += `<rect class="blk-term" x="${bt.x - 9}" y="${ry + 4}" width="18" height="${BLK.strip - 6}" rx="2"/>`;
        s += `<circle class="blk-screw" cx="${bt.x}" cy="${bt.sy}" r="6"/><path class="blk-screw-slot" d="M${bt.x - 3.5} ${bt.sy}H${bt.x + 3.5}M${bt.x} ${bt.sy - 3.5}V${bt.sy + 3.5}"/>`;
        s += `<text class="blk-tnum" x="${bt.x}" y="${ry + 17}">${esc(t)}</text>`;
        s += `<rect x="${bt.x - 4}" y="${H - 4}" width="8" height="4" class="blk-mouth"/>`;
      }
      s += `</g>`;
    }
    s += `<rect class="sel-frame" x="-2" y="-2" width="${W + 4}" height="${H + 4}" rx="7"/>`;
    if (st.injected?.length) s += `<g class="dev-fault" transform="translate(${W - 4} 4)"><circle r="11"/><text y="4.5">!</text></g>`;
    return s;
  }

  // ------------------------------------------------------------ placa
  async function loadBoard() {
    if (S.boardSvg) return;
    // Escena: el JWPLC Basic o el dibujo propio de una placa externa
    // (modo desarrollador, app/lib/placas-externas.mjs).
    let text = await api.sceneBoardSvg("escena");
    // Ids propios dentro del documento (la app ya usa #tft para el canvas).
    text = text.replace(/<\?xml[^>]*>/, "").replace(/<!--[\s\S]*?-->/g, "");
    text = text.replace(/\bid="([^"]+)"/g, 'id="plcsvg-$1"').replace(/href="#/g, 'href="#plcsvg-').replace(/url\(#/g, "url(#plcsvg-");
    const doc = new DOMParser().parseFromString(text, "image/svg+xml");
    const svg = doc.documentElement;
    const [vx, vy, vw, vh] = svg.getAttribute("viewBox").split(/\s+/).map(Number);
    const k = GRID / (Number(svg.getAttribute("data-grid")) || 64);
    S.boardNombre = svg.getAttribute("data-nombre") || "JWPLC Basic";
    S.boardExterno = svg.hasAttribute("data-nombre");
    S.board = { w: vw * k, h: vh * k, k };
    // Tornillos (clic para cablear) y entrada del cable: el borde de la
    // bornera hacia afuera de la placa (data-entrada: el borde de arriba de
    // la bornera superior, el de abajo de los relés y del RS-485, la boca
    // del USB-C).
    const terms = {};
    const titles = {};
    const entries = {};
    const sides = {};
    for (const g of svg.querySelectorAll(".borne")) {
      const u = g.querySelector("use");
      const sig = g.dataset.senal;
      const id = /^Q0_/.test(sig) ? `${sig}.${g.dataset.pos}` : sig;
      const x = (Number(u.getAttribute("x")) - vx) * k;
      terms[id] = [x, (Number(u.getAttribute("y")) - vy) * k];
      // data-entrada-x: bornera de un costado (p. ej. las PT100 del Laundry):
      // el cable entra de frente por la derecha o la izquierda del tornillo.
      if (g.dataset.entradaX !== undefined) {
        entries[id] = [(Number(g.dataset.entradaX) - vx) * k, terms[id][1]];
        sides[id] = entries[id][0] > x ? "r" : "l";
        titles[id] = g.querySelector("title")?.textContent ?? "";
        continue;
      }
      entries[id] = [x, (Number(g.dataset.entrada) - vy) * k];
      // El cable llega desde el lado de la entrada: arriba o abajo del tornillo
      // (abajo: relés, RS-485 y el USB-C).
      sides[id] = entries[id][1] > terms[id][1] ? "b" : "t";
      titles[id] = g.querySelector("title")?.textContent ?? "";
    }
    const leds = {};
    for (const c of svg.querySelectorAll(".led-ancla")) leds[c.dataset.senal] = [(Number(c.getAttribute("cx")) - vx) * k, (Number(c.getAttribute("cy")) - vy) * k];
    S.boardLeds = leds;
    S.boardTitles = titles;
    S.boardTerms = terms;
    S.boardEntries = entries;
    S.boardSides = sides;
    svg.setAttribute("width", String(S.board.w));
    svg.setAttribute("height", String(S.board.h));
    svg.removeAttribute("role");
    // Pantalla: un canvas que copia el de la app en cada cuadro.
    const tft = svg.querySelector("#plcsvg-tft");
    // data-recorte="x y w h": la parte del canvas de 320×170 que se ve.
    const rc = (tft?.getAttribute("data-recorte") ?? "").split(/[\s,]+/).map(Number);
    S.tftRecorte = rc.length === 4 && rc.every(Number.isFinite) ? rc : [0, 0, 320, 170];
    if (tft) {
      const fo = doc.createElementNS(NS, "foreignObject");
      for (const k of ["x", "y", "width", "height"]) fo.setAttribute(k, tft.getAttribute(k));
      const c = doc.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
      c.setAttribute("id", "scene-tft");
      c.setAttribute("width", String(S.tftRecorte[2]));
      c.setAttribute("height", String(S.tftRecorte[3]));
      c.setAttribute("style", "width:100%;height:100%;display:block");
      fo.appendChild(c);
      tft.after(fo);
    }
    S.boardSvg = svg;
  }

  function copyTft() {
    const dst = $("scene-tft");
    const src = $("tft");
    if (dst && src && S.view === "scene") {
      const [x, y, w, h] = S.tftRecorte ?? [0, 0, 320, 170];
      dst.getContext("2d").drawImage(src, x, y, w, h, 0, 0, w, h);
      // La escena se acerca y aleja con la rueda: la nitidez sigue al zoom.
      window.JwsimTft?.fitRendering(dst);
    }
  }

  // ------------------------------------------------------------ dibujo
  const devById = (id) => S.spec.devices.find((d) => d.id === id);
  const selectedDeviceIds = () => (S.sel?.kind === "device" ? [S.sel.id] : S.sel?.kind === "devices" ? [...S.sel.ids] : []);
  const isDeviceSelected = (id) => (S.sel?.kind === "device" ? S.sel.id === id : S.sel?.kind === "devices" ? S.sel.ids.includes(id) : false);
  function setSelectedDevices(ids) {
    const uniq = [...new Set(ids)].filter((id) => devById(id));
    S.sel = !uniq.length ? null : uniq.length === 1 ? { kind: "device", id: uniq[0] } : { kind: "devices", ids: uniq };
  }

  // Acoples sin cables (térmico bajo el contactor). Copia de las reglas de
  // scene/mount.mjs (el proceso principal une los bornes; aquí, la posición).
  // hide: bornes del acoplado que quedan dentro del anfitrión (sin cable posible).
  const MOUNTS = { "overload-relay": { hosts: ["contactor"], dx: 0, dy: 340, hide: ["1", "3", "5"] } };
  const MOUNT_SNAP = 40;
  const baseType = (t) => String(t ?? "").split("/").pop();
  const mountRule = (d) => MOUNTS[baseType(d?.type)] ?? null;
  const canMount = (g, h) =>
    !!mountRule(g) && !!h && g.id !== h.id && mountRule(g).hosts.includes(baseType(h.type)) && !(g.rotation ?? 0) && !(h.rotation ?? 0);
  const mountPos = (g, h) => ({ x: (h.x ?? 0) + mountRule(g).dx, y: (h.y ?? 0) + mountRule(g).dy });
  const guestsOf = (id) => S.spec.devices.filter((d) => d.mount === id);
  /** Rótulo del equipo; el acoplado lleva también el de su anfitrión ("KM + F"). */
  const mountLabel = (dev) => {
    const h = dev.mount && devById(dev.mount);
    return h && canMount(dev, h) ? `${esc(h.id)} + ${esc(dev.id)}` : esc(dev.id);
  };
  /** Anfitrión libre más cercano a la posición (x, y) del equipo, dentro del imán. */
  function mountTarget(dev, x, y) {
    let best = null;
    for (const h of S.spec.devices) {
      if (!canMount(dev, h) || guestsOf(h.id).some((g) => g.id !== dev.id)) continue;
      const p = mountPos(dev, h);
      const d = Math.hypot(p.x - x, p.y - y);
      if (d <= MOUNT_SNAP && (!best || d < best.d)) best = { h, p, d };
    }
    return best;
  }
  /** ¿El equipo está acoplado (o a punto de acoplarse mientras se arrastra)? */
  const isMounted = (dev) => (S.drag?.kind === "device" && S.drag.dev === dev ? !!S.drag.mountTo : !!dev.mount && canMount(dev, devById(dev.mount)));
  /**
   * El acoplado se dibuja detrás del anfitrión: la bornera 2-4-6 del
   * contactor tapa sus puentes y solo asoman los bloques de contacto.
   */
  function raiseGuest(g) {
    const box = $("scene-devices");
    const el = box.querySelector(`[data-id="${CSS.escape(g.id)}"]`);
    const host = g.mount ?? S.drag?.mountTo;
    const hel = host && box.querySelector(`[data-id="${CSS.escape(host)}"]`);
    if (el && hel && hel.previousSibling !== el) hel.before(el);
  }
  /** Acoples coherentes: anfitrión válido y el acoplado en su lugar. */
  function settleMounts() {
    for (const g of S.spec.devices) {
      if (!g.mount) continue;
      const h = devById(g.mount);
      if (!canMount(g, h)) {
        delete g.mount;
        continue;
      }
      const p = mountPos(g, h);
      g.x = p.x;
      g.y = p.y;
    }
  }

  // Borne: entrada del cable (x, y), tornillo (sx, sy) y lado (arriba/abajo).
  function termPos(end) {
    const i = end.indexOf(".");
    // Equipo dentro de un bloque de planta: su borne está en la bornera del bloque.
    const host = blockHostOf(end.slice(0, i));
    if (host) {
      const B = blocks().hosts.get(host.id);
      const bt = B?.terms[end];
      if (!bt) return null;
      const hx = host.x ?? 0;
      const hy = host.y ?? 0;
      return { x: hx + bt.x, y: hy + bt.y, sx: hx + bt.sx, sy: hy + bt.sy, up: false, board: false, box: { x1: hx, y1: hy, x2: hx + B.sym.w, y2: hy + B.sym.h } };
    }
    const dev = devById(end.slice(0, i));
    if (!dev) return null;
    const sym = symbolFor(dev);
    const id = end.slice(i + 1);
    const p = sym.terms[id];
    if (!p) return null;
    const x0 = dev.x ?? 0;
    const y0 = dev.y ?? 0;
    return {
      x: x0 + p[0],
      y: y0 + p[1],
      sx: x0 + sym.screws[id][0],
      sy: y0 + sym.screws[id][1],
      up: sym.sides[id] === "t",
      side: sym.sides[id] ?? "b",
      board: !!sym.board,
      box: { x1: x0, y1: y0, x2: x0 + sym.w, y2: y0 + sym.h },
    };
  }

  // Color de un borne según su polo: +V rojo, −V azul, L marrón, N celeste.
  function poleColor(term, poles) {
    const i = term.indexOf(".");
    const dev = devById(term.slice(0, i));
    const t = term.slice(i + 1);
    if (dev?.type === "jwsim/power-24vdc" && /^[+-]V/.test(t)) return t[0] === "+" ? "rojo" : "azul";
    if (dev?.type === "jwsim/power-230vac") return t === "L" ? "marrón" : "celeste";
    if (t === "PE" || dev?.type === "jwsim/earth-bar") return "verde-amarillo";
    for (const m of poles?.[term] ?? []) {
      const ac = devById(m.replace(/[+-]$/, "").split(".")[0])?.type === "jwsim/power-230vac";
      if (m.endsWith("+")) return ac ? "marrón" : "rojo";
      if (m.endsWith("-")) return ac ? "celeste" : "azul";
    }
    return null;
  }

  // Color propio del cable o, si no tiene, según el polo de sus bornes en el
  // análisis sin simular (negro para el mando).
  function wireColorName(w) {
    return w.color ?? poleColor(w.from, S.staticPoles) ?? poleColor(w.to, S.staticPoles) ?? "negro";
  }

  const shade = (hex, f) =>
    "#" + [1, 3, 5].map((i) => Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * f))).toString(16).padStart(2, "0")).join("");

  // ------------------------------------------------------------ cables multipolares y referencias
  // Solo cambian el dibujo: cada hilo sigue conectando sus dos bornes (el
  // simulador no los ve). Un cable multipolar (spec.cables, hilos con
  // cable: "W1") junta los hilos entre dos equipos en un tronco grueso que se
  // abre en abanico junto a cada equipo. Una referencia (ref: true, en un
  // hilo o en un cable) no traza el recorrido largo: en cada extremo queda un
  // tramo corto con el destino («→ VF1.MI1»); un clic ahí lleva al otro lado.
  const cablesOf = () => (S.spec.cables ??= []);
  const cableById = (id) => cablesOf().find((c) => c.id === id);
  const devOf = (end) => end.slice(0, end.indexOf("."));
  const pairOf = (w) => [devOf(w.from), devOf(w.to)].sort().join(" — ");
  const cableMembers = (id) => S.spec.wiring.flatMap((w, i) => (w.cable === id ? [i] : []));
  const inCable = (w) => !!w.cable && !!cableById(w.cable);
  // Recorrido propio (A* y puntos de doblez) solo para los cables sueltos.
  const plainWire = (w) => !inCable(w) && !w.ref;

  // Cables con menos de dos hilos o hilos de un cable que ya no existe: se
  // deshacen (p. ej. tras borrar un equipo o sacar hilos). Si el cable se
  // veía como referencia, el hilo que queda sigue como referencia.
  function normalizeCables() {
    const cables = cablesOf();
    for (const c of [...cables]) {
      if (cableMembers(c.id).length >= 2) continue;
      if (c.ref) for (const w of S.spec.wiring) if (w.cable === c.id) w.ref = true;
      cables.splice(cables.indexOf(c), 1);
    }
    for (const w of S.spec.wiring) if (w.cable && !cableById(w.cable)) delete w.cable;
  }

  function nextCableId() {
    for (let n = 1; ; n++) if (!cableById(`W${n}`)) return `W${n}`;
  }

  // Hilos que pueden ir en el mismo cable que el hilo i: entre los mismos dos
  // equipos (no un puente dentro de un equipo) y sin cable todavía.
  function groupCandidates(i) {
    const w = S.spec.wiring[i];
    if (!w || inCable(w) || devOf(w.from) === devOf(w.to)) return [];
    const key = pairOf(w);
    return S.spec.wiring.flatMap((x, j) => (!inCable(x) && devOf(x.from) !== devOf(x.to) && pairOf(x) === key ? [j] : []));
  }

  function groupWires(indices) {
    const list = [...new Set(indices)].filter((j) => S.spec.wiring[j] && !inCable(S.spec.wiring[j]));
    if (S.running || list.length < 2 || new Set(list.map((j) => pairOf(S.spec.wiring[j]))).size !== 1) return null;
    pushHistory();
    const id = nextCableId();
    // Si todos eran referencias, el cable también: el dibujo no cambia de golpe.
    const allRef = list.every((j) => S.spec.wiring[j].ref);
    cablesOf().push({ id, ...(allRef ? { ref: true } : {}) });
    // Cada hilo conserva su referencia y sus puntos de doblez: dentro del
    // cable no se usan y vuelven al desagrupar o al sacarlo del cable.
    for (const j of list) S.spec.wiring[j].cable = id;
    S.sel = { kind: "cable", id };
    changed();
    return id;
  }

  function ungroupCable(id) {
    if (S.running || !cableById(id)) return;
    pushHistory();
    // Un cable que se veía como referencia deja sus hilos como referencias.
    const ref = !!cableById(id).ref;
    for (const w of S.spec.wiring) {
      if (w.cable !== id) continue;
      delete w.cable;
      if (ref) w.ref = true;
    }
    S.spec.cables = cablesOf().filter((c) => c.id !== id);
    S.sel = null;
    changed();
  }

  function leaveCable(i) {
    const w = S.spec.wiring[i];
    if (S.running || !w?.cable) return;
    pushHistory();
    if (cableById(w.cable)?.ref) w.ref = true;
    delete w.cable;
    normalizeCables();
    changed();
  }

  function setRef(target, on) {
    if (S.running || !target) return;
    pushHistory();
    // Los puntos de doblez se conservan: al quitar la referencia vuelven.
    if (on) target.ref = true;
    else delete target.ref;
    changed();
  }

  // Salida de un cable junto a un equipo: centrada bajo (o sobre) sus
  // bornes, a dos pasos de grilla de la entrada más alejada.
  function breakout(ps) {
    const up = ps.filter((p) => p.up).length * 2 >= ps.length;
    const x = snap(ps.reduce((s, p) => s + p.x, 0) / ps.length);
    const y = up ? Math.floor((Math.min(...ps.map((p) => p.y)) - 30) / GRID) * GRID : Math.ceil((Math.max(...ps.map((p) => p.y)) + 30) / GRID) * GRID;
    return { x, y, up };
  }

  // Geometría de un cable: extremos de cada hilo (lado A y lado B), sus
  // salidas y el tronco (A* sobre la grilla, como un cable más).
  function cableGeometry(c, ctx) {
    const idx = c.idx ?? cableMembers(c.id);
    if (idx.length < 2) return null;
    const ws = idx.map((i) => S.spec.wiring[i]);
    const devA = devOf(ws[0].from);
    const ends = ws.map((w) => (devOf(w.from) === devA ? [w.from, w.to] : [w.to, w.from]));
    const A = ends.map(([a]) => termPos(a));
    const B = ends.map(([, b]) => termPos(b));
    if (A.some((p) => !p) || B.some((p) => !p)) return null;
    const ba = breakout(A);
    const bb = breakout(B);
    let mid = null;
    if (c.ref) mid = null;
    else if (ctx) {
      const g = (p) => ({ x: Math.round(p.x / GRID), y: Math.round(p.y / GRID) });
      mid = astar(g(ba), g(bb), ba.up ? 3 : 2, bb.up ? 2 : 3, ctx.boxes, ctx.occ, new Set(ends.flat()), ctx.bounds, ctx.limit);
    }
    if (!mid && !c.ref) {
      const ym = ba.up && bb.up ? Math.min(ba.y, bb.y) : !ba.up && !bb.up ? Math.max(ba.y, bb.y) : snap((ba.y + bb.y) / 2);
      mid = [ba, { x: ba.x, y: ym }, { x: bb.x, y: ym }, bb];
    }
    let trunk = null;
    if (mid) {
      trunk = [];
      for (const p of mid) {
        if (trunk.length && trunk.at(-1).x === p.x && trunk.at(-1).y === p.y) continue;
        if (trunk.length >= 2) {
          const [q, r] = trunk.slice(-2);
          if ((q.x === r.x && r.x === p.x) || (q.y === r.y && r.y === p.y)) trunk.pop();
        }
        trunk.push(p);
      }
      if (ctx) occupy(ctx, { from: `cable:${c.id}`, to: `cable:${c.id}` }, trunk);
    }
    return { id: c.id, idx, ends, A, B, ba, bb, trunk, devA, devB: devOf(ends[0][1]) };
  }

  // Abanico de un hilo: sale de su borne un tramo corto y va en diagonal
  // hasta la salida del cable, en su carril dentro de la funda. Un borne del
  // otro borde del equipo (p. ej. entradas arriba y salidas abajo en el mismo
  // cable) rodea el equipo por el costado más cercano a la salida.
  function fanPath(p, out, lane, dOff) {
    const x = p.x + dOff;
    const sy = p.up ? p.y - 10 : p.y + 10;
    if (p.up === out.up) return [{ x, y: p.y }, { x, y: sy }, { x: out.x + lane, y: out.y }];
    const side = out.x - p.box.x1 < p.box.x2 - out.x ? p.box.x1 - GRID : p.box.x2 + GRID;
    return [{ x, y: p.y }, { x, y: sy }, { x: side, y: sy }, { x: side, y: out.y }, { x: out.x + lane, y: out.y }];
  }

  // Centra la vista en un punto de la escena (referencias: «ir al otro lado»).
  function focusOn(x, y) {
    const r = svgRect();
    S.pan = { x: r.width / 2 - x * S.zoom, y: r.height / 2 - y * S.zoom };
    S.manualView = true;
    render();
  }

  // ------------------------------------------------------------ ruteo
  // A* sobre la grilla (pasos de GRID): los cables esquivan las cajas de los
  // dispositivos, prefieren pocas curvas y no comparten tramos con otros
  // cables (salvo los que comparten un borne: son el mismo puente). Si el
  // usuario movió el tramo horizontal de un cable (points), se respeta.
  const BEND = 4; // costo de una curva, en pasos de grilla
  const SHARED = 8; // costo por paso sobre un tramo de otro cable
  const THROUGH = 60; // costo por paso dentro de la caja de un dispositivo

  // Cajas que los cables no atraviesan (en celdas de grilla, bordes incluidos).
  function obstacles() {
    return S.spec.devices.filter((dev) => !isBlockMember(dev.id)).map((dev) => {
      const sym = symbolFor(dev);
      const x = dev.x ?? 0;
      const y = dev.y ?? 0;
      if (sym.board) {
        // La placa: entre la fila de bornes de arriba y la de abajo.
        const ys = Object.values(sym.terms).map((t) => t[1]);
        return { x1: x / GRID, y1: (y + Math.min(...ys)) / GRID, x2: (x + sym.w) / GRID, y2: (y + Math.max(...ys)) / GRID };
      }
      return { x1: x / GRID, y1: y / GRID, x2: (x + sym.w) / GRID, y2: (y + sym.h) / GRID };
    });
  }

  function astar(from, to, dir0, dirEnd, boxes, occ, ends, bounds, limit = 400000) {
    const blocked = (x, y) => boxes.some((b) => x >= b.x1 && x <= b.x2 && y >= b.y1 && y <= b.y2);
    const D = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const k = (x, y, d) => `${x},${y},${d}`;
    const h = (x, y) => Math.abs(x - to.x) + Math.abs(y - to.y);
    const heap = [];
    const push = (n) => {
      heap.push(n);
      for (let i = heap.length - 1; i > 0; ) {
        const p = (i - 1) >> 1;
        if (heap[p].f <= heap[i].f) break;
        [heap[p], heap[i]] = [heap[i], heap[p]];
        i = p;
      }
    };
    const pop = () => {
      const top = heap[0];
      const last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        for (let i = 0; ; ) {
          const l = 2 * i + 1;
          const r = l + 1;
          let m = i;
          if (l < heap.length && heap[l].f < heap[m].f) m = l;
          if (r < heap.length && heap[r].f < heap[m].f) m = r;
          if (m === i) break;
          [heap[m], heap[i]] = [heap[i], heap[m]];
          i = m;
        }
      }
      return top;
    };
    const best = new Map();
    push({ x: from.x, y: from.y, d: dir0, g: 0, f: h(from.x, from.y), prev: null });
    best.set(k(from.x, from.y, dir0), 0);
    let n = 0;
    while (heap.length && n++ < limit) {
      const c = pop();
      if (c.x === to.x && c.y === to.y) {
        const pts = [];
        for (let p = c; p; p = p.prev) pts.push({ x: p.x * GRID, y: p.y * GRID });
        return pts.reverse();
      }
      if (c.g > (best.get(k(c.x, c.y, c.d)) ?? Infinity)) continue;
      for (let d = 0; d < 4; d++) {
        if ((d ^ 1) === c.d) continue; // sin volver atrás
        const x = c.x + D[d][0];
        const y = c.y + D[d][1];
        if (x < bounds.x1 || x > bounds.x2 || y < bounds.y1 || y > bounds.y2) continue;
        const goal = x === to.x && y === to.y;
        // Atravesar un dispositivo se permite, muy caro: solo si no hay otro
        // camino (p. ej. dos equipos pegados).
        const through = !goal && blocked(x, y) ? THROUGH : 0;
        const seg = d < 2 ? `h${Math.min(x, c.x)},${y}` : `v${x},${Math.min(y, c.y)}`;
        const others = occ.get(seg);
        let g = c.g + 1 + through + (d !== c.d ? BEND : 0) + (others && !others.some((e) => ends.has(e)) ? SHARED : 0);
        if (goal && d !== dirEnd) g += BEND;
        const key = k(x, y, d);
        if (g < (best.get(key) ?? Infinity)) {
          best.set(key, g);
          push({ x, y, d, g, f: g + h(x, y), prev: c });
        }
      }
    }
    return null;
  }

  const dirOf = (p, q) => (q.x > p.x ? 0 : q.x < p.x ? 1 : q.y > p.y ? 2 : 3);

  // Primer punto de la grilla hacia afuera de la entrada (a 10 px o más).
  const stubOf = (a) =>
    a.side === "r" ? { x: Math.ceil((a.x + 10) / GRID) * GRID, y: a.y }
    : a.side === "l" ? { x: Math.floor((a.x - 10) / GRID) * GRID, y: a.y }
    : { x: a.x, y: a.up ? Math.floor((a.y - 10) / GRID) * GRID : Math.ceil((a.y + 10) / GRID) * GRID };

  function route(w, ctx) {
    if (!plainWire(w)) return null; // en un cable multipolar o como referencia
    if (S.busWires?.has(w)) return null; // va trenzado con su par (busPairs)
    const a = termPos(w.from);
    const b = termPos(w.to);
    if (!a || !b) return null;
    const s1 = stubOf(a);
    const s2 = stubOf(b);
    let mid = null;
    if (w.points?.length) {
      // Recorrido del usuario: sus puntos de doblez, en orden.
      mid = [s1, ...w.points.map(([x, y]) => ({ x, y })), s2];
    } else if (ctx) {
      const g = (p) => ({ x: Math.round(p.x / GRID), y: Math.round(p.y / GRID) });
      mid = astar(g(s1), g(s2), dirOf(a, s1), dirOf(s2, b), ctx.boxes, ctx.occ, new Set([w.from, w.to]), ctx.bounds, ctx.limit);
    }
    const routed = !!mid;
    if (!mid) {
      const ym = a.up && b.up ? Math.min(s1.y, s2.y) : !a.up && !b.up ? Math.max(s1.y, s2.y) : snap((s1.y + s2.y) / 2);
      mid = [s1, { x: s1.x, y: ym }, { x: s2.x, y: ym }, s2];
    }
    // Sin puntos repetidos ni intermedios alineados (el recorrido automático).
    const out = [];
    for (const p of mid) {
      if (out.length && out.at(-1).x === p.x && out.at(-1).y === p.y) continue;
      if (!w.points?.length && out.length >= 2) {
        const [q, r] = out.slice(-2);
        if ((q.x === r.x && r.x === p.x) || (q.y === r.y && r.y === p.y)) out.pop();
      }
      out.push(p);
    }
    if (ctx) occupy(ctx, w, out);
    // Puntos de doblez editables: los interiores entre las dos salidas.
    return { mid: out, vertices: out.slice(1, -1), a, b, s1, s2, routed };
  }

  // Registra los tramos de un cable (para los siguientes) con sus bornes.
  function occupy(ctx, w, out) {
    {
      for (let i = 1; i < out.length; i++) {
        const [p, q] = [out[i - 1], out[i]];
        if (p.x !== q.x && p.y !== q.y) continue;
        const steps = Math.round(Math.hypot(q.x - p.x, q.y - p.y) / GRID);
        for (let j = 0; j < steps; j++) {
          const x = Math.round(p.x / GRID) + j * Math.sign(q.x - p.x);
          const y = Math.round(p.y / GRID) + j * Math.sign(q.y - p.y);
          const seg = p.y === q.y ? `h${Math.min(x, x + Math.sign(q.x - p.x))},${y}` : `v${x},${Math.min(y, y + Math.sign(q.y - p.y))}`;
          if (!ctx.occ.has(seg)) ctx.occ.set(seg, []);
          ctx.occ.get(seg).push(w.from, w.to);
        }
      }
    }
  }

  function routeContext() {
    const boxes = obstacles();
    const xs = boxes.flatMap((b) => [b.x1, b.x2]);
    const ys = boxes.flatMap((b) => [b.y1, b.y2]);
    const m = 12;
    return {
      boxes,
      occ: new Map(),
      bounds: { x1: Math.min(...xs) - m, x2: Math.max(...xs) + m, y1: Math.min(...ys) - m, y2: Math.max(...ys) + m },
    };
  }

  // Trazo con esquinas redondeadas.
  function roundedPath(pts, r = 9) {
    let d = `M${pts[0].x} ${pts[0].y}`;
    for (let i = 1; i < pts.length - 1; i++) {
      const [p, q, n] = [pts[i - 1], pts[i], pts[i + 1]];
      const l1 = Math.hypot(q.x - p.x, q.y - p.y);
      const l2 = Math.hypot(n.x - q.x, n.y - q.y);
      const k = Math.min(r, l1 / 2, l2 / 2);
      const a = { x: q.x - ((q.x - p.x) / l1) * k, y: q.y - ((q.y - p.y) / l1) * k };
      const b = { x: q.x + ((n.x - q.x) / l2) * k, y: q.y + ((n.y - q.y) / l2) * k };
      d += ` L${a.x} ${a.y} Q${q.x} ${q.y} ${b.x} ${b.y}`;
    }
    return d + ` L${pts.at(-1).x} ${pts.at(-1).y}`;
  }

  // Con tensión: el cable está en el polo positivo (L+ o L) de una fuente en
  // servicio, con la simulación en marcha.
  // Cable cortado por una falla inyectada (G9).
  const wireKey = (w) => `open:${[w.from, w.to].sort().join(" ")}`;
  function wireCut(w) {
    return S.running && (S.snap?.injected ?? []).some((f) => f.key === wireKey(w));
  }

  const FAULT_LABEL = { stuck: "pegado", welded: "contactos soldados", burnt: "carga quemada" };
  const faultLabel = (k) => FAULT_LABEL[k] ?? k;

  // Fallas que admite un dispositivo (según sus acciones y salidas).
  function faultOptions(dev, def, st) {
    const o = st.outputs ?? {};
    const opts = [];
    if ((def.actions ?? []).some((a) => a.kind !== "select") || dev.params?.source) {
      opts.push({ kind: "stuck", value: true, label: "Pegado accionado" }, { kind: "stuck", value: false, label: "Pegado en reposo" });
    }
    if ("closed" in o) opts.push({ kind: "welded", label: "Contactos soldados" });
    const short = dev.type.split("/")[1];
    const burnt = { lamp: "Lámpara quemada", buzzer: "Zumbador quemado", relay: "Bobina cortada", "relay-4": "Bobina cortada", contactor: "Bobina cortada", "solenoid-valve": "Bobina cortada", "solenoid-valve-2": "Bobinas cortadas", motor: "Bobinado abierto", "motor-1ph": "Bobinado abierto", "motor-3ph": "Bobinado abierto", "motor-2v": "Bobinado abierto", "vfd-el": "Variador dañado" }[short] ??
      (short?.startsWith("sensor-") ? "Sensor dañado" : null);
    if (burnt) opts.push({ kind: "burnt", label: burnt });
    // Carcasa metálica con borne PE: el aislamiento puede fallar (fuga a la carcasa).
    if ((def.terminals ?? []).some((t) => t.id === "PE") && !def.earth) opts.push({ kind: "insulation", label: "Falla de aislamiento" });
    return opts;
  }

  function wireLive(w) {
    if (!S.running) return false;
    return (S.snap?.poles?.[w.from] ?? []).some((m) => m.endsWith("+"));
  }

  // ------------------------------------------------------------ pares de bus (RS-485)
  // Los hilos A y B de un bus entre los mismos dos equipos se dibujan como un
  // par trenzado (amarillo y azul, como el del variador): así no se confunden
  // con L y N. Es solo dibujo; un hilo con puntos de doblez propios queda suelto.
  const BUS_POL = (t) => (/^(RS485_)?A$|^SG\+$|^D\+$|^485\+$|^TX\+$/.test(t) ? "+" : /^(RS485_)?B$|^SG-$|^D-$|^485-$|^TX-$/.test(t) ? "-" : null);
  const termOf = (end) => end.slice(end.indexOf(".") + 1);
  const BUS_COLORS = { "+": "#f2cf1d", "-": "#2f8be0" };
  function busPairs() {
    const pos = new Map();
    const neg = new Map();
    S.spec.wiring.forEach((w, i) => {
      if (!plainWire(w) || w.points?.length || devOf(w.from) === devOf(w.to)) return;
      const pa = BUS_POL(termOf(w.from));
      const pb = BUS_POL(termOf(w.to));
      if (!pa || pa !== pb) return;
      const key = pairOf(w);
      const m = pa === "+" ? pos : neg;
      if (!m.has(key)) m.set(key, []);
      m.get(key).push(i);
    });
    const out = [];
    for (const [key, list] of pos) {
      const other = neg.get(key) ?? [];
      list.forEach((i, k) => other[k] !== undefined && out.push({ id: `bus:${i}:${other[k]}`, idx: [i, other[k]] }));
    }
    return out;
  }
  // Color de un hilo del par: el propio, si el usuario lo eligió.
  const busColor = (w) => (w.color ? WIRE_COLORS[w.color] : null) ?? BUS_COLORS[BUS_POL(termOf(w.from))] ?? WIRE_COLORS.negro;

  // Recorrido con esquinas redondeadas como lista de puntos cada ~2 px, con
  // su distancia acumulada y la normal (para trenzar los dos hilos).
  function sampleTrunk(pts, r = 14, step = 2) {
    const raw = [pts[0]];
    for (let i = 1; i < pts.length - 1; i++) {
      const [p, q, n] = [pts[i - 1], pts[i], pts[i + 1]];
      const l1 = Math.hypot(q.x - p.x, q.y - p.y);
      const l2 = Math.hypot(n.x - q.x, n.y - q.y);
      const k = Math.min(r, l1 / 2, l2 / 2);
      const a = { x: q.x - ((q.x - p.x) / l1) * k, y: q.y - ((q.y - p.y) / l1) * k };
      const b = { x: q.x + ((n.x - q.x) / l2) * k, y: q.y + ((n.y - q.y) / l2) * k };
      raw.push(a);
      for (let t = 0.2; t < 1; t += 0.2) raw.push({ x: (1 - t) ** 2 * a.x + 2 * t * (1 - t) * q.x + t * t * b.x, y: (1 - t) ** 2 * a.y + 2 * t * (1 - t) * q.y + t * t * b.y });
      raw.push(b);
    }
    raw.push(pts.at(-1));
    const out = [];
    let s = 0;
    for (let i = 1; i < raw.length; i++) {
      const [p, q] = [raw[i - 1], raw[i]];
      const l = Math.hypot(q.x - p.x, q.y - p.y);
      if (!l) continue;
      const nx = -(q.y - p.y) / l;
      const ny = (q.x - p.x) / l;
      for (let d = out.length ? step - ((s % step) || step) : 0; d < l; d += step) out.push({ x: p.x + ((q.x - p.x) * d) / l, y: p.y + ((q.y - p.y) * d) / l, s: s + d, nx, ny });
      s += l;
    }
    const e = raw.at(-1);
    const last = out.at(-1) ?? { nx: 0, ny: 0 };
    out.push({ x: e.x, y: e.y, s, nx: last.nx, ny: last.ny });
    return out;
  }

  // Tramo de un borne hasta su tornillo cuando el tornillo queda dentro del
  // equipo (p. ej. U, V, W del variador): el cable entra hasta la bornera,
  // como en el equipo real, en vez de quedarse en el borde.
  const LEAD_MIN = 20;
  const needsLead = (p) => !!p && !p.board && Math.abs(p.sy - p.y) > LEAD_MIN;

  function renderWires() {
    const g = $("scene-wires");
    // Los recorridos se recalculan solo si cambió la geometría (no con cada
    // instantánea de la simulación). Al arrastrar un equipo o un punto de
    // doblez se vuelven a trazar solo los cables afectados, con A* y los
    // demás como ocupados: el cable esquiva los equipos también mientras se
    // mueve.
    const layout = JSON.stringify([
      S.spec.devices.map((d) => [d.id, d.type, d.x, d.y]),
      S.spec.wiring.map((w) => [w.from, w.to, w.points, w.cable, w.ref]),
      cablesOf().map((c) => [c.id, c.ref]),
      // Los bornes de un equipo existen solo cuando ya se dibujó (la placa
      // espera a su SVG): si cambia lo dibujado, se vuelve a trazar.
      S.rendered.size,
      !!S.boardSvg,
    ]);
    if (S.routeKey !== layout) {
      S.bus = busPairs();
      S.busWires = new Set(S.bus.flatMap((b) => b.idx.map((i) => S.spec.wiring[i])));
      const ctx = routeContext();
      const moving = S.drag?.moved && S.routes?.length === S.spec.wiring.length;
      const movingIds =
        S.drag?.kind === "device"
          ? new Set([S.drag.dev.id, ...guestsOf(S.drag.dev.id).map((g) => g.id)])
          : S.drag?.kind === "devices"
            ? S.drag.movingIds
            : null;
      const affected = (w, i) =>
        movingIds
          ? [...movingIds].some((id) => w.from.startsWith(`${id}.`) || w.to.startsWith(`${id}.`))
          : S.drag.kind === "vertex" && i === S.drag.i;
      if (moving) {
        S.spec.wiring.forEach((w, i) => !affected(w, i) && S.routes[i] && occupy(ctx, w, S.routes[i].mid));
        ctx.limit = 40000;
        S.cableGeo = cablesOf().map((c) => cableGeometry(c, ctx)).filter(Boolean);
        S.busGeo = S.bus.map((b) => cableGeometry(b, ctx)).filter(Boolean);
        S.routes = S.spec.wiring.map((w, i) => (affected(w, i) ? route(w, ctx) : S.routes[i]));
      } else {
        S.cableGeo = cablesOf().map((c) => cableGeometry(c, ctx)).filter(Boolean);
        S.busGeo = S.bus.map((b) => cableGeometry(b, ctx)).filter(Boolean);
        S.routes = S.spec.wiring.map((w) => route(w, ctx));
      }
      S.routeKey = layout;
    }
    // Puentes: los cables de un mismo borne entran juntos, uno al lado del
    // otro, en un casquillo doble.
    const byTerm = new Map();
    S.spec.wiring.forEach((w, i) => {
      for (const t of [w.from, w.to]) {
        if (!byTerm.has(t)) byTerm.set(t, []);
        byTerm.get(t).push(i);
      }
    });
    const offset = (t, i) => {
      const list = byTerm.get(t);
      return (list.indexOf(i) - (list.length - 1) / 2) * 5;
    };
    let html = "";
    S.spec.wiring.forEach((w, i) => {
      const r = S.routes[i];
      if (!r) return;
      const da = offset(w.from, i);
      const db = offset(w.to, i);
      // Varios hilos en un borne: se abren en x (entrada arriba/abajo) o en y
      // (entrada de costado).
      const sh = (p, e, d) => (e.side === "r" || e.side === "l" ? { x: p.x, y: p.y + d } : { x: p.x + d, y: p.y });
      const pts = [
        sh(r.a, r.a, da),
        sh(r.s1, r.a, da),
        ...r.mid,
        sh(r.s2, r.b, db),
        sh(r.b, r.b, db),
      ].filter((p, k, all) => !k || p.x !== all[k - 1].x || p.y !== all[k - 1].y);
      const d = roundedPath(pts);
      const sel = S.sel?.kind === "wire" && S.sel.id === i;
      const c = WIRE_COLORS[wireColorName(w)] ?? WIRE_COLORS.negro;
      const cut = wireCut(w);
      const live = wireLive(w) && !cut;
      const mid = pts[Math.floor(pts.length / 2)];
      const prev = pts[Math.floor(pts.length / 2) - 1] ?? mid;
      html +=
        `<g class="wire${sel ? " selected" : ""}${live ? " live" : ""}${cut ? " cut" : ""}" data-wire="${i}" data-color="${esc(wireColorName(w))}">` +
        (cut ? `<text class="wire-cut" x="${(mid.x + prev.x) / 2}" y="${(mid.y + prev.y) / 2 + 5}">✂</text>` : "") +
        `<path class="wire-hit" d="${d}"/>` +
        (live ? `<path class="wire-glow" d="${d}"/>` : "") +
        `<path class="wire-outline" d="${d}" stroke="${shade(c, 0.45)}"/>` +
        `<path class="wire-core" d="${d}" stroke="${c}"/>` +
        `<path class="wire-shine" d="${d}"/>` +
        `<title>${esc(w.from)} — ${esc(w.to)}</title></g>`;
    });
    // Hilo (de un cable suelto o de un abanico): sus cuatro trazos.
    const wireBody = (d, c, live) =>
      `<path class="wire-hit" d="${d}"/>` +
      (live ? `<path class="wire-glow" d="${d}"/>` : "") +
      `<path class="wire-outline" d="${d}" stroke="${shade(c, 0.45)}"/>` +
      `<path class="wire-core" d="${d}" stroke="${c}"/>` +
      `<path class="wire-shine" d="${d}"/>`;
    // Rótulo de una referencia: sigue la dirección del tramo (vertical) y
    // lleva al otro extremo con un clic.
    const refLabel = (x, y, up, text, jump, sel) =>
      `<text class="ref-label" data-jump="${jump.x},${jump.y}" data-jump-sel="${esc(sel)}" transform="translate(${x} ${up ? y - 5 : y + 5}) rotate(-90)" text-anchor="${up ? "start" : "end"}" dominant-baseline="middle">${esc(text)}</text>`;
    const REF_LEN = 34;
    // Referencias: un tramo corto con flecha en cada extremo y el destino.
    S.spec.wiring.forEach((w, i) => {
      if (inCable(w) || !w.ref) return;
      const sel = S.sel?.kind === "wire" && S.sel.id === i;
      const c = WIRE_COLORS[wireColorName(w)] ?? WIRE_COLORS.negro;
      const cut = wireCut(w);
      const live = wireLive(w) && !cut;
      html += `<g class="wire ref${sel ? " selected" : ""}${live ? " live" : ""}${cut ? " cut" : ""}" data-wire="${i}" data-color="${esc(wireColorName(w))}">`;
      for (const [end, other] of [[w.from, w.to], [w.to, w.from]]) {
        const p = termPos(end);
        const q = termPos(other);
        if (!p || !q) continue;
        const x = p.x + offset(end, i);
        const y2 = p.up ? p.y - REF_LEN : p.y + REF_LEN;
        const k = p.up ? 5 : -5;
        html += wireBody(`M${x} ${p.y} L${x} ${y2}`, c, live);
        html += `<path class="ref-arrow" d="M${x - 4} ${y2 + k} L${x} ${y2} L${x + 4} ${y2 + k}" stroke="${c}"/>`;
        html += refLabel(x, y2, p.up, `→ ${other}`, { x: q.x, y: q.y }, `wire:${i}`);
      }
      html += `<title>${esc(w.from)} — ${esc(w.to)} (referencia)</title></g>`;
    });
    // Cables multipolares: los abanicos (cada hilo con su color, se puede
    // elegir solo) y encima el tronco con su funda, sus prensaestopas y el
    // nombre; o, si el cable es una referencia, un tramo corto en cada salida.
    for (const geo of S.cableGeo ?? []) {
      const cable = cableById(geo.id);
      if (!cable) continue;
      const n = geo.idx.length;
      const selC = S.sel?.kind === "cable" && S.sel.id === geo.id;
      const lane = (k) => (k - (n - 1) / 2) * 3;
      const width = Math.min(18, 8 + 1.5 * n);
      let liveAny = false;
      geo.idx.forEach((i, k) => {
        const w = S.spec.wiring[i];
        const [ea, eb] = geo.ends[k];
        const c = WIRE_COLORS[wireColorName(w)] ?? WIRE_COLORS.negro;
        const cut = wireCut(w);
        const live = wireLive(w) && !cut;
        liveAny ||= live;
        const sel = selC || (S.sel?.kind === "wire" && S.sel.id === i);
        const d = roundedPath(fanPath(geo.A[k], geo.ba, lane(k), offset(ea, i)), 6) + " " + roundedPath(fanPath(geo.B[k], geo.bb, lane(k), offset(eb, i)), 6);
        html +=
          `<g class="wire fan${sel ? " selected" : ""}${live ? " live" : ""}${cut ? " cut" : ""}" data-wire="${i}" data-color="${esc(wireColorName(w))}">` +
          wireBody(d, c, live) +
          `<title>${esc(w.from)} — ${esc(w.to)} (cable ${esc(geo.id)})</title></g>`;
      });
      const name = `${geo.id}${cable.label ? ` · ${cable.label}` : ""} · ${n} hilos`;
      const gland = (b) => `<rect class="cable-gland" x="${b.x - width / 2 - 3}" y="${b.y - 5}" width="${width + 6}" height="10" rx="2"/>`;
      html += `<g class="cable${selC ? " selected" : ""}${liveAny ? " live" : ""}${cable.ref ? " ref" : ""}" data-cable="${esc(geo.id)}" style="--cable-w:${width}px">`;
      if (geo.trunk) {
        const d = roundedPath(geo.trunk, 14);
        // El nombre va en el tramo más largo del tronco.
        let best = [geo.trunk[0], geo.trunk[1] ?? geo.trunk[0]];
        for (let j = 1; j < geo.trunk.length; j++) {
          const [a, b] = [geo.trunk[j - 1], geo.trunk[j]];
          if (Math.hypot(b.x - a.x, b.y - a.y) > Math.hypot(best[1].x - best[0].x, best[1].y - best[0].y)) best = [a, b];
        }
        const mx = (best[0].x + best[1].x) / 2;
        const my = (best[0].y + best[1].y) / 2;
        const lw = name.length * 6.1 + 12;
        html +=
          `<path class="cable-hit" d="${d}"/>` +
          (liveAny ? `<path class="cable-glow" d="${d}"/>` : "") +
          `<path class="cable-outline" d="${d}"/>` +
          `<path class="cable-sheath" d="${d}"/>` +
          `<path class="cable-shine" d="${d}"/>` +
          gland(geo.ba) +
          gland(geo.bb) +
          `<g class="cable-label" transform="translate(${mx} ${my})"><rect x="${-lw / 2}" y="-9" width="${lw}" height="18" rx="9"/><text text-anchor="middle" dominant-baseline="central">${esc(name)}</text></g>`;
      } else {
        for (const [b, q, other] of [[geo.ba, geo.bb, geo.devB], [geo.bb, geo.ba, geo.devA]]) {
          const y2 = b.up ? b.y - REF_LEN : b.y + REF_LEN;
          const d = `M${b.x} ${b.y} L${b.x} ${y2}`;
          const k = b.up ? 6 : -6;
          html +=
            `<path class="cable-hit" d="${d}"/>` +
            (liveAny ? `<path class="cable-glow" d="${d}"/>` : "") +
            `<path class="cable-outline" d="${d}"/>` +
            `<path class="cable-sheath" d="${d}"/>` +
            gland(b) +
            `<path class="ref-arrow cable-arrow" d="M${b.x - 7} ${y2 + k} L${b.x} ${y2} L${b.x + 7} ${y2 + k}"/>` +
            refLabel(b.x, y2, b.up, `${geo.id} → ${other}`, q, `cable:${geo.id}`);
        }
      }
      html += `<title>Cable ${esc(geo.id)}: ${n} hilos (${esc(geo.devA)} — ${esc(geo.devB)})${cable.ref ? ", como referencia" : ""}</title></g>`;
    }
    // Pares de bus: cada hilo sale de su borne en abanico hasta el par, y el
    // par va trenzado (dos hélices que se cruzan; la de arriba cambia en cada
    // medio paso, como en el par del variador).
    const TW_AMP = 3.2;
    const TW_PER = 22;
    for (const geo of S.busGeo ?? []) {
      if (!geo.trunk) continue;
      const samp = sampleTrunk(geo.trunk);
      const strands = geo.idx.map((i, k) => {
        const w = S.spec.wiring[i];
        const c = busColor(w);
        const cut = wireCut(w);
        const live = wireLive(w) && !cut;
        const sel = S.sel?.kind === "wire" && S.sel.id === i;
        const sign = k ? -1 : 1;
        const pts = samp.map((q) => {
          const o = sign * TW_AMP * Math.sin((2 * Math.PI * q.s) / TW_PER);
          return { x: q.x + q.nx * o, y: q.y + q.ny * o, s: q.s };
        });
        return { i, w, c, cut, live, sel, k, pts };
      });
      const attrs = (st, extra = "") =>
        `class="wire twist${extra}${st.sel ? " selected" : ""}${st.live ? " live" : ""}${st.cut ? " cut" : ""}" data-wire="${st.i}" data-color="${esc(st.w.color ?? (st.k ? "azul" : "amarillo"))}"`;
      // Abanicos (con el color de su hilo) desde cada borne hasta el par.
      for (const st of strands) {
        const [ea, eb] = geo.ends[st.k];
        const lane = (st.k - 0.5) * 2;
        const d = roundedPath(fanPath(geo.A[st.k], geo.ba, lane, offset(ea, st.i)), 6) + " " + roundedPath(fanPath(geo.B[st.k], geo.bb, lane, offset(eb, st.i)), 6);
        html += `<g ${attrs(st)}>${wireBody(d, st.c, st.live)}<title>${esc(st.w.from)} — ${esc(st.w.to)} (par RS-485)</title></g>`;
      }
      // Tramos de medio paso: primero los de abajo, después los de arriba.
      const pieces = (st, over) => {
        let d = "";
        let cur = [];
        const flush = () => {
          if (cur.length > 1) d += "M" + cur.map((q) => `${q.x.toFixed(1)} ${q.y.toFixed(1)}`).join(" L") + " ";
          cur = [];
        };
        for (const q of st.pts) {
          const half = Math.floor(q.s / (TW_PER / 2)) % 2 === st.k;
          if (half === over) cur.push(q);
          else if (cur.length) {
            cur.push(q);
            flush();
          }
        }
        flush();
        return d;
      };
      for (const over of [false, true])
        for (const st of strands) {
          const d = pieces(st, over);
          if (!d) continue;
          html +=
            `<g ${attrs(st, over ? " over" : "")}>` +
            (over ? "" : `<path class="wire-hit" d="${d}"/>`) +
            (st.live ? `<path class="wire-glow" d="${d}"/>` : "") +
            `<path class="wire-outline" d="${d}" stroke="${shade(st.c, 0.45)}"/>` +
            `<path class="wire-core" d="${d}" stroke="${st.c}"/>` +
            `<title>${esc(st.w.from)} — ${esc(st.w.to)} (par RS-485)</title></g>`;
        }
      // Termocontraíble en cada salida del par.
      for (const b of [geo.ba, geo.bb]) html += `<rect class="twist-sleeve" x="${b.x - 6}" y="${b.y - 4}" width="12" height="8" rx="2"/>`;
    }
    // Casquillos: la parte plástica del terminal asoma de la entrada de la
    // bornera (uno por borne; más ancho si es un puente). Si el tornillo
    // queda dentro del equipo, el cable sigue hasta él (capa sobre los
    // equipos) y el casquillo va junto al tornillo.
    let leads = "";
    for (const [t, list] of byTerm) {
      const p = termPos(t);
      if (!p) continue;
      if (needsLead(p)) {
        const dir = p.up ? 1 : -1; // hacia el tornillo
        const tipEnd = p.sy - dir * 7;
        const tipStart = tipEnd - dir * 5;
        const sleeveStart = (dir > 0 ? Math.max : Math.min)(p.y, tipStart - dir * 11);
        // Borne de abajo de un anfitrión tapado por el acoplado (el contactor
        // con el térmico debajo): el cable entra por detrás, sin tramo visible.
        const covered = !p.up && guestsOf(devOf(t)).some(isMounted);
        if (covered) continue;
        for (const i of list) {
          const w = S.spec.wiring[i];
          const x = p.x + offset(t, i);
          const bus = S.busWires?.has(w);
          const c = bus ? busColor(w) : WIRE_COLORS[wireColorName(w)] ?? WIRE_COLORS.negro;
          const cut = wireCut(w);
          const live = wireLive(w) && !cut;
          const sel = S.sel?.kind === "wire" && S.sel.id === i;
          const d = `M${x} ${p.y} L${x} ${sleeveStart}`;
          const y0 = Math.min(sleeveStart, tipStart);
          const wd = 9;
          leads +=
            `<g class="wire lead${sel ? " selected" : ""}${live ? " live" : ""}${cut ? " cut" : ""}" data-wire="${i}" data-color="${esc(wireColorName(w))}">` +
            (sleeveStart !== p.y ? wireBody(d, c, live) : "") +
            `<rect class="ferrule" x="${x - wd / 2}" y="${y0}" width="${wd}" height="${Math.abs(tipStart - sleeveStart)}" rx="2" fill="${shade(c, 0.8)}"/>` +
            `<rect class="ferrule-tip" x="${x - 2}" y="${Math.min(tipStart, tipEnd)}" width="4" height="5" fill="#c9ced5" stroke="#6d737b" stroke-width=".6"/>` +
            `<title>${esc(w.from)} — ${esc(w.to)}</title></g>`;
        }
        continue;
      }
      const wd = 6 + 5 * list.length;
      const len = 11;
      if (p.side === "r" || p.side === "l") {
        const w0 = S.spec.wiring[list[0]];
        const c = S.busWires?.has(w0) ? busColor(w0) : WIRE_COLORS[wireColorName(w0)] ?? WIRE_COLORS.negro;
        const x = p.side === "l" ? p.x - len : p.x;
        html += `<rect class="ferrule" x="${x}" y="${p.y - wd / 2}" width="${len}" height="${wd}" rx="2" fill="${shade(c, 0.8)}"/>`;
        html += `<rect class="ferrule-tip" x="${p.side === "l" ? p.x - 3 : p.x}" y="${p.y - wd / 2 + 1}" width="3" height="${wd - 2}" fill="#c9ced5"/>`;
        continue;
      }
      const y = p.up ? p.y - len : p.y;
      const w0 = S.spec.wiring[list[0]];
      const c = S.busWires?.has(w0) ? busColor(w0) : WIRE_COLORS[wireColorName(w0)] ?? WIRE_COLORS.negro;
      html += `<rect class="ferrule" x="${p.x - wd / 2}" y="${y}" width="${wd}" height="${len}" rx="2" fill="${shade(c, 0.8)}"/>`;
      html += `<rect class="ferrule-tip" x="${p.x - wd / 2 + 1}" y="${p.up ? p.y - 3 : p.y}" width="${wd - 2}" height="3" fill="#c9ced5"/>`;
    }
    // Puntos de doblez del cable seleccionado (arrastrables; ✕ los quita), en
    // su propia capa sobre los equipos para que ninguno los tape.
    let handles = "";
    if (S.sel?.kind === "wire" && S.routes[S.sel.id] && !S.running) {
      const r = S.routes[S.sel.id];
      const own = !!S.spec.wiring[S.sel.id].points?.length;
      r.vertices.forEach((v, k) => {
        handles += `<circle class="wire-handle" data-v="${k}" cx="${v.x}" cy="${v.y}" r="5"/>`;
        if (own) handles += `<g class="wire-del" data-v="${k}" transform="translate(${v.x + 11} ${v.y - 11})"><circle r="5.5"/><path d="M-2.5 -2.5L2.5 2.5M2.5 -2.5L-2.5 2.5"/></g>`;
      });
    }
    if (S.drag?.snapGhostHtml) handles += S.drag.snapGhostHtml;
    // Solo se reemplaza el DOM si cambió algo: con la simulación corriendo
    // llega una instantánea por cuadro y rehacer todos los cables (y sus
    // rótulos) en cada una obligaba a maquetar y pintar de nuevo el esquema.
    if (S.wiresHtml !== html || !g.firstChild) {
      S.wiresHtml = html;
      g.innerHTML = html;
    }
    if (S.leadsHtml !== leads) {
      S.leadsHtml = leads;
      $("scene-leads").innerHTML = leads;
    }
    if (S.handlesHtml !== handles) {
      S.handlesHtml = handles;
      $("scene-handles").innerHTML = handles;
    }
  }

  // Cambia un atributo solo si su valor es otro. Volver a poner el mismo
  // transform en un grupo SVG hace que Chrome maquete de nuevo todos los textos
  // que contiene (con la simulación, en cada instantánea).
  function setAttr(el, name, value) {
    if (el.getAttribute(name) !== value) el.setAttribute(name, value);
  }

  // Reemplaza el contenido SVG de un elemento parcheando solo lo que cambió.
  // Con la simulación corriendo un equipo se redibuja en cada instantánea
  // (p. ej. la electroválvula mientras el vástago se mueve): reemplazar todo
  // su DOM obligaba a maquetar de nuevo sus textos y a pintarlo entero. Si la
  // estructura es la misma (lo habitual: misma plantilla, otro estado) solo
  // se copian los atributos y textos distintos.
  const patchBox = document.createElementNS(NS, "g");
  function setSvgHtml(el, html) {
    if (!el.firstChild) {
      el.innerHTML = html;
      return;
    }
    patchBox.innerHTML = html;
    patchChildren(el, patchBox);
    patchBox.textContent = "";
  }
  function patchChildren(a, b) {
    const an = a.childNodes;
    const bn = b.childNodes;
    if (an.length !== bn.length) {
      a.replaceChildren(...bn);
      return;
    }
    for (let i = 0; i < an.length; i++) {
      const x = an[i];
      const y = bn[i];
      if (x.nodeType !== y.nodeType || x.nodeName !== y.nodeName) {
        a.replaceChild(y.cloneNode(true), x);
        continue;
      }
      if (x.nodeType !== 1) {
        if (x.nodeValue !== y.nodeValue) x.nodeValue = y.nodeValue;
        continue;
      }
      const xe = /** @type {Element} */ (x);
      const ye = /** @type {Element} */ (y);
      for (const at of [...xe.attributes]) if (!ye.hasAttribute(at.name)) xe.removeAttribute(at.name);
      for (const at of ye.attributes) if (xe.getAttribute(at.name) !== at.value) xe.setAttribute(at.name, at.value);
      patchChildren(xe, ye);
    }
  }

  function renderDevice(dev, force = false) {
    // Dentro de un bloque de planta: lo dibuja el bloque (su grupo en la bornera).
    if (isBlockMember(dev.id)) {
      for (const el of document.querySelectorAll(`#scene-root .dev[data-id="${CSS.escape(dev.id)}"], #scene-terms > g[data-id="${CSS.escape(dev.id)}"]`)) el.remove();
      S.rendered.delete(dev.id);
      const host = blockHostOf(dev.id);
      if (host) renderDevice(host);
      return;
    }
    const sym = symbolFor(dev);
    const B = sym.block ? blocks().hosts.get(dev.id) : null;
    let g = document.querySelector(`#scene-root .dev[data-id="${CSS.escape(dev.id)}"]`);
    if (!g) {
      g = document.createElementNS(NS, "g");
      g.setAttribute("class", "dev");
      g.dataset.id = dev.id;
      // La placa va debajo de los cables; el resto encima (sus botones no
      // quedan tapados por un cable que pasa).
      $(sym.board ? "scene-board" : "scene-devices").appendChild(g);
      force = true;
    }
    setAttr(g, "transform", `translate(${dev.x ?? 0} ${dev.y ?? 0})`);
    g.classList.toggle("selected", isDeviceSelected(dev.id));
    // Bornes con cable (la plantilla puede mostrar su cable interno: wired.<borne>).
    const pre = `${dev.id}.`;
    const wired = [...new Set(S.spec.wiring.flatMap((w) => [w.from, w.to]).filter((e) => e.startsWith(pre)).map((e) => e.slice(pre.length)))].sort();
    const mounted = isMounted(dev);
    const st = { ...out(dev.id), id: dev.id, wired, mounted };
    const hosting = guestsOf(dev.id).some((x) => canMount(x, dev));
    // Un símbolo con giro (data-spin) se redibuja en cada instante simulado.
    const pp = { ...defaultsOf(dev.type), ...(dev.params ?? {}) };
    if (!sym.board && window.JwsimSymbols.animated(dev.type, S.defs.get(dev.type), pp)) st.t_ms = S.snap?.t_ms ?? 0;
    const CS = window.JwsimCylinderSensors;
    let cylTag = "";
    if (CS?.isValve(dev)) {
      cylTag = CS.cylinderName(S.spec.devices, dev.id).tag;
    }
    // Bloque de planta: también cambia con el estado, los cables y la selección de sus equipos.
    const blk = B
      ? B.groups.map((m) => {
          const o = out(m.dev.id);
          return [m.dev.id, m.terms.length, o.outputs, o.injected, isDeviceSelected(m.dev.id), m.dev.params, B.sym.w, B.sym.h];
        })
      : null;
    const sig = JSON.stringify([st.outputs, st.contacts, st.damaged, st.tripped, st.injected, dev.params, S.running, st.t_ms, wired, mounted, hosting, dev.mount, cylTag, blk]);
    const tg = document.querySelector(`#scene-terms > g[data-id="${CSS.escape(dev.id)}"]`);
    if (tg) setAttr(tg, "transform", `translate(${dev.x ?? 0} ${dev.y ?? 0})`);
    if (!force && S.rendered.get(dev.id) === sig && tg) return;
    // La placa SVG carga aparte: hasta que llegue no se marca como dibujada.
    if (sym.board && !S.boardSvg) return;
    S.rendered.set(dev.id, sig);
    if (sym.board) {
      if (!g.querySelector("svg")) {
        g.textContent = "";
        g.appendChild(document.importNode(S.boardSvg, true));
        g.insertAdjacentHTML("beforeend", `<g class="board-leds"></g><text class="dev-id" x="${sym.w / 2}" y="${sym.h + 16}">${esc(dev.id)} · ${esc(S.boardNombre ?? "JWPLC Basic")}</text>`);
        if (S.boardExterno) window.JwsimDibujo?.aplicar(g.querySelector("svg"));
        for (const k of g.querySelectorAll(".tecla")) {
          k.addEventListener("pointerdown", (e) => {
            e.stopPropagation();
            if (S.running) window.pressKey?.(k.dataset.btn, true);
          });
          const up = () => S.running && window.pressKey?.(k.dataset.btn, false);
          k.addEventListener("pointerup", up);
          k.addEventListener("pointerleave", up);
        }
      }
      // Estado de E/S junto a cada borne: entrada energizada, relé cerrado.
      const leds = g.querySelector(".board-leds");
      let html = "";
      for (let k = 0; k < 8; k++) {
        const [x, y] = S.boardLeds[`I0_${k}`] ?? [];
        if (x !== undefined) html += `<circle cx="${x}" cy="${y}" r="4" class="${st.outputs?.[`I0_${k}`] ? "led on" : "led"}"/>`;
        const [qx, qy] = S.boardLeds[`Q0_${k}`] ?? [];
        if (qx !== undefined) html += `<circle cx="${qx}" cy="${qy}" r="4" class="${st.contacts?.[`Q0_${k}`] ? "led on" : "led"}"/>`;
      }
      const plcWired = S.spec.wiring.some((w) => w.from.startsWith(`${dev.id}.`) || w.to.startsWith(`${dev.id}.`));
      if (plcWired && st.outputs && st.outputs.powered === false && S.snap) html += `<text class="dev-note bad" x="${sym.w / 2}" y="-8">sin 24 VDC en 24VDC/M0</text>`;
      leds.innerHTML = html;
    } else if (B) {
      setSvgHtml(g, drawBlock(dev, B, st, { ...defaultsOf(dev.type), ...(dev.params ?? {}) }));
    } else {
      const p = { ...defaultsOf(dev.type), ...(dev.params ?? {}) };
      const invertLimit = baseType(dev.type) === "limit-switch" && p.orientacion === "abajo";
      const labelX = invertLimit ? 28 : sym.w / 2;
      const labelY = invertLimit ? sym.h - 14 : sym.h + 16;
      // Marcas de un cilindro (finales de carrera y sensores magnéticos): rótulo más grande.
      const isCylMark = !!window.JwsimCylinderSensors?.linkedValveOf(S.spec.devices, dev);
      setSvgHtml(
        g,
        // Zona de clic de todo el equipo, debajo del dibujo: el interior de
        // una plantilla no recibe el puntero (style.css, .dev .tpl *).
        `<rect class="dev-hit" x="0" y="0" width="${sym.w}" height="${sym.h}"/>` +
        window.JwsimSymbols.draw(dev.type, sym.lay, st, p, S.defs.get(dev.type)) +
        `<rect class="sel-frame" x="-2" y="-2" width="${sym.w + 4}" height="${sym.h + 4}" rx="3"/>` +
        (cylTag ? `<text class="dev-cyl-tag" x="4" y="-8">${esc(cylTag)}</text>` : "") +
        // Par acoplado (contactor + térmico): un solo rótulo, bajo el acoplado.
        (hosting
          ? ""
          : `<text class="dev-id${isCylMark ? " dev-id-mark" : ""}" x="${labelX}" y="${labelY}">${mountLabel(dev)}${p.label ? ` · ${esc(p.label)}` : ""}</text>`) +
        // Falla inyectada (G9): marca roja arriba a la derecha.
        (st.injected?.length
          ? `<g class="dev-fault" transform="translate(${sym.w - 4} 4)"><circle r="11"/><text y="4.5">!</text><title>Falla inyectada: ${esc(st.injected.map(faultLabel).join(", "))}</title></g>`
          : ""),
      );
    }
    // Bornes en su propia capa, encima de los cables (un clic en un borne ya
    // cableado empieza otro cable en vez de seleccionar el existente).
    let t = document.querySelector(`#scene-terms > g[data-id="${CSS.escape(dev.id)}"]`);
    if (!t) {
      t = document.createElementNS(NS, "g");
      t.setAttribute("class", "terms");
      t.dataset.id = dev.id;
      $("scene-terms").appendChild(t);
    }
    setAttr(t, "transform", `translate(${dev.x ?? 0} ${dev.y ?? 0})`);
    const hide = mounted ? new Set(mountRule(dev)?.hide ?? []) : new Set();
    const tkey = [...hide].join(",") + (B ? `|${Object.keys(B.terms).join(",")}` : "");
    if (t.childElementCount && !force && t.dataset.hide === tkey) return;
    t.dataset.hide = tkey;
    let th = "";
    for (const [id, [x, y]] of Object.entries(sym.screws)) {
      if (hide.has(id)) continue;
      // El borne es el tornillo dibujado: el círculo es invisible (resalta
      // al pasar el mouse).
      th += `<g class="term" data-term="${esc(`${dev.id}.${id}`)}"><circle cx="${x}" cy="${y}" r="${sym.board ? 26 * S.board.k : 10}"/>`;
      const what = sym.board ? S.boardTitles[id] : "";
      th += `<title>${esc(`${dev.id}.${id}${what ? ` · ${what}` : ""}`)}</title></g>`;
    }
    // Otros puntos de clic del mismo borne (.jw-term-alt de la plantilla).
    for (const [id, pts] of Object.entries(sym.alts ?? {})) {
      for (const [x, y] of pts) th += `<g class="term alt" data-term="${esc(`${dev.id}.${id}`)}"><circle cx="${x}" cy="${y}" r="7"/><title>${esc(`${dev.id}.${id}`)}</title></g>`;
    }
    // Bornera del bloque: cada borne es el del equipo de adentro (SP0.13, M1.U1…).
    for (const [end, bt] of Object.entries(B?.terms ?? {})) {
      th += `<g class="term" data-term="${esc(end)}"><circle cx="${bt.x}" cy="${bt.sy}" r="9"/><title>${esc(`${end} · en ${dev.id}`)}</title></g>`;
    }
    t.innerHTML = th;
  }

  function render(force = false) {
    if (S.view !== "scene") return;
    blockStamp++;
    settleBlocks();
    const keep = new Set(S.spec.devices.filter((d) => !isBlockMember(d.id)).map((d) => d.id));
    for (const g of [...$("scene-board").children, ...$("scene-devices").children, ...$("scene-terms").children]) if (!keep.has(g.dataset.id)) g.remove();
    settleMounts();
    for (const dev of S.spec.devices) renderDevice(dev, force);
    for (const dev of S.spec.devices) if (dev.mount) raiseGuest(dev);
    renderWires();
    commitView();
    renderSide();
    window.JwsimComponentTree?.refresh?.();
    // La ficha de la paleta avisa si la simulación impide agregar equipos.
    if (S.pal.shownRunning !== S.running) {
      renderPartInfo();
      if (S.running) showGhost(null);
    }
  }

  // ------------------------------------------------------------ panel lateral
  const fmtN = (n) => String(Math.round(Number(n) * 100) / 100).replace(".", ",");
  /**
   * Cómo actúa el equipo con sus ajustes actuales, en una o dos frases. Los
   * equipos de protección lo calculan; los demás toman la primera frase de su
   * descripción (la completa queda en «Más información»).
   * @returns {{ title: string, text: string } | null}
   */
  function explainDevice(dev, def) {
    const p = { ...defaultsOf(dev.type), ...(dev.params ?? {}) };
    const range = () => {
      const [lo, hi] = String(p.range ?? "").replace(" A", "").split("-").map(Number);
      const ir = Math.min(hi, Math.max(lo, Number(p.ajuste) || lo));
      return { lo, hi, ir };
    };
    switch (baseType(dev.type)) {
      case "overload-relay": {
        const { ir } = range();
        const auto = String(p.rearme).startsWith("auto");
        return {
          title: "Térmico",
          text: `Dispara por sobrecarga sobre 1,15 × Ir = ${fmtN(1.15 * ir)} A (clase 10: con 1,5 × Ir en menos de 2 min, con 7,2 × Ir en unos 3 s) y por falta de fase. Al disparar abre 95-96 y cierra 97-98; ${auto ? "se rearma solo al enfriarse" : "se rearma con RESET una vez frío"}.`,
        };
      }
      case "motor-protector": {
        const { hi, ir } = range();
        return {
          title: "Térmico y magnético",
          text: `Térmico: dispara sobre 1,15 × Ir = ${fmtN(1.15 * ir)} A (clase 10). Magnético: al instante desde 13 × ${fmtN(hi)} A = ${fmtN(13 * hi)} A. Disparado queda en TRIP: llevar la perilla a O y luego a I.`,
        };
      }
      case "breaker": {
        const In = Number(p.In) || 0;
        const k = { B: 4, C: 7.5, D: 15 }[p.curve] ?? 7.5;
        return {
          title: `Curva ${p.curve}`,
          text: `Térmico: no dispara con 1,13 × In = ${fmtN(1.13 * In)} A y sí con 1,45 × In = ${fmtN(1.45 * In)} A. Magnético: al instante desde ${fmtN(k)} × In = ${fmtN(k * In)} A.`,
        };
      }
      case "contactor":
        return {
          title: "Bobina",
          text: `Con ${p.coil} en A1-A2 cierra los polos 1-2, 3-4 y 5-6 y ${p.aux === "01" ? "abre el auxiliar 21-22 NC" : "cierra el auxiliar 13-14 NA"}.`,
        };
    }
    const d = String(def.description ?? "").trim();
    if (!d) return null;
    // Primera frase (sin cortar decimales ni abreviaturas como «p. ej.»).
    const m = d.match(/^(.{20,}?[^.\s]{3}\.)(\s|$)/s);
    let first = m ? m[1] : d;
    if (first.length > 220) first = first.slice(0, first.lastIndexOf(" ", 210)) + "…";
    return { title: "Funcionamiento", text: first };
  }

  function renderSide() {
    const side = $("scene-inspector");
    const sel = S.sel;
    const selKey = sel ? (sel.kind === "devices" ? `devices:${sel.ids.join(",")}` : `${sel.kind}:${sel.id}`) : "";
    if (selKey && selKey !== S.lastSelKey && !S.keepPane) window.JwsimScenePane?.showProps();
    if (selKey !== S.lastSelKey) S.groupExclude = new Set();
    S.lastSelKey = selKey;
    S.keepPane = false;
    let html = "";
    let stateHtml = "";
    if (sel?.kind === "device") {
      const dev = devById(sel.id);
      const def = dev && S.defs.get(dev.type);
      if (dev && def) {
        const st = out(dev.id);
        const locked = !!dev.locked;
        const dis = S.running || locked ? "disabled" : "";
        // Cabecera: rótulo y tipo; debajo, categoría y bornes.
        const lay = symbolFor(dev).lay;
        const terms = def.terminals.filter((t) => !lay?.terms || t.id in lay.terms);
        const ends = new Set(S.spec.wiring.flatMap((w) => [w.from, w.to]));
        const linked = new Set(isMounted(dev) ? (mountRule(dev)?.hide ?? []) : []);
        for (const g of guestsOf(dev.id)) if (canMount(g, dev)) for (const t of ["2", "4", "6"]) linked.add(t);
        const nWired = terms.filter((t) => ends.has(`${dev.id}.${t.id}`) || linked.has(t.id)).length;
        html += `<div class="insp-head" title="${esc(def.type)}@${esc(def.version)}"><b>${esc(dev.id)}</b><span>${esc(def.name)}</span></div>`;
        html += `<div class="insp-meta">${esc(def.category ?? "Otros")} · ${terms.length} bornes</div>`;
        // Bloque de planta: sus equipos en la bornera o sueltos en el esquema.
        const inHost = blockHostOf(dev.id);
        if (inHost) {
          html += `<div class="insp-block-note">Dentro del bloque <b>${esc(inHost.id)}</b>: sus bornes están en la bornera X-${esc(inHost.id)}.</div>`;
        } else if (blockable(dev)) {
          const nIn = blocks().hosts.get(dev.id)?.groups.length ?? 0;
          if (nIn || dev.loose) {
            html += `<div class="insp-block-note">${dev.loose ? "Sus equipos (sensores, motor) se dibujan sueltos." : `Bloque de planta con ${nIn} equipo${nIn === 1 ? "" : "s"} en su bornera.`} ` +
              `<button class="small link" type="button" data-block-toggle="${esc(dev.id)}" ${S.running || locked ? "disabled" : ""}>${dev.loose ? "Agrupar en bloque" : "Dibujarlos sueltos"}</button></div>`;
          }
        }
        if (locked) html += `<div class="insp-lock-banner"><span>🔒 Bloqueado para edición</span><button class="small link" type="button" data-unlock="${esc(dev.id)}" ${S.running ? "disabled" : ""}>Desbloquear</button></div>`;
        // Fallas (G9): con la simulación en marcha, se inyectan y se quitan.
        const opts = dev.type === "jwsim/jwplc-basic" || !S.running || window.JwsimDiag?.active?.() ? [] : faultOptions(dev, def, st);
        let fh = "";
        if (opts.length) {
          const act = (S.snap?.injected ?? []).filter((f) => f.device === dev.id);
          fh += `<div class="insp-sub">Fallas</div><div class="fault-btns">`;
          for (const f of opts) {
            const on = act.some((a) => a.kind === f.kind && (f.kind !== "stuck" || (a.value !== false) === f.value));
            const data = esc(JSON.stringify({ kind: f.kind, device: dev.id, ...(f.kind === "stuck" ? { value: f.value } : {}) }));
            fh += `<button class="small fault${on ? " on" : ""}" data-fault="${data}" data-on="${on ? 1 : 0}" ${S.running ? "" : "disabled"}>${esc(f.label)}</button>`;
          }
          // Con la carcasa con tensión: tocarla (la corriente pasa por la persona a tierra).
          if (act.some((a) => a.kind === "insulation")) fh += `<button class="small fault touch" data-touch="${esc(dev.id)}">✋ Tocar la carcasa</button>`;
          fh += `</div>`;
        }
        // En marcha, las fallas van arriba: es lo que se usa durante la simulación.
        html += fh;
        const sec = (key, title, body, open, note = "") =>
          `<details class="insp-group insp-sec" data-group="${key}" ${open ? "open" : ""}><summary><span>${title}</span>${note ? `<em>${note}</em>` : ""}</summary><div class="insp-body">${body}</div></details>`;
        const isOpen = (key, byDefault) => (byDefault ? !S.openGroups.has(`!${key}`) : S.openGroups.has(key));
        // Parámetro: fila con «por defecto» o el botón para volver a él.
        const paramRow = (p) => {
          const v = dev.params?.[p.id] ?? p.default;
          const isDef = String(v) === String(p.default);
          let input;
          if (p.type === "enum") input = `<select data-param="${esc(p.id)}" ${dis}>${p.options.map((o) => `<option ${o === v ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>`;
          else if (p.type === "boolean") input = `<input type="checkbox" data-param="${esc(p.id)}" ${v ? "checked" : ""} ${dis}/>`;
          else input = `<input type="${p.type === "number" ? "number" : "text"}" data-param="${esc(p.id)}" value="${esc(v)}" ${dis} placeholder="${esc(p.hint ?? "")}"/>`;
          // Pantalla DWIN: el paquete se elige con el explorador de archivos.
          if (dev.type === "jwsim/dwin-hmi" && p.id === "paquete")
            input = `<div class="insp-pick">${input}<button type="button" class="small" data-dwin-pick="${esc(p.id)}" ${dis} title="Buscar el .jwdwin.json exportado desde JW DWIN">Elegir…</button></div>`;
          const mark = isDef
            ? `<i class="insp-def">por defecto</i>`
            : `<button class="insp-reset" data-reset="${esc(p.id)}" title="Volver al valor por defecto (${esc(p.default)})" ${dis}>↺</button>`;
          return `<div class="insp-field"><div class="insp-lbl"><span>${esc(p.label ?? p.id)}${p.unit ? ` (${esc(p.unit)})` : ""}</span>${mark}</div>${input}</div>`;
        };
        // Ajustes: lo que se elige al montar el tablero. Los tiempos y
        // constantes del modelo van aparte, en «Parámetros de simulación».
        const isSim = (p) => p.sim ?? (p.unit === "ms" || /^tau/i.test(p.id));
        let body = "";
        if (def.presets?.length) {
          body += `<div class="preset-pick">`;
          for (const pr of def.presets) {
            const on = presetMatches(dev, def, pr);
            body += `<button class="preset-opt${on ? " on" : ""}" data-preset="${esc(pr.id)}" ${dis}><b>${esc(pr.label)}</b><span>${esc(pr.description ?? "")}</span></button>`;
          }
          body += `</div>`;
        }
        const CS = window.JwsimCylinderSensors;
        const isCyl = !!CS?.isValve(dev);
        // Sin etiqueta propia el cilindro toma la letra de sus marcas (A0/A1 → A).
        const cylNamePlaceholder = (id) => {
          const nm = CS.cylinderName(S.spec.devices, id);
          return nm.source === "sensors" ? `${nm.letter} (por ${nm.letter}0/${nm.letter}1)` : "p. ej. A, Prensa";
        };
        let group = null;
        if (isCyl) {
          body +=
            `<div class="cyl-insp-grid">` +
            `<div class="insp-field"><div class="insp-lbl"><span>ID</span></div><input type="text" data-dev-rename="${esc(dev.id)}" value="${esc(dev.id)}" ${dis} title="Identificador en bornes y programa"/></div>` +
            `<div class="insp-field"><div class="insp-lbl"><span>Etiqueta</span></div><input type="text" data-param="label" value="${esc(dev.params?.label ?? "")}" placeholder="${esc(cylNamePlaceholder(dev.id))}" title="Nombre del cilindro en el esquema, el plano neumático y el diagrama de estados" ${dis}/></div>` +
            def.parameters.filter((x) => !isSim(x)).map(paramRow).join("") +
            `</div>` +
            `<p id="cyl-id-err" class="cyl-fc-err" hidden></p>`;
        } else {
          for (const p of def.parameters.filter((x) => !isSim(x))) {
            const v = dev.params?.[p.id] ?? p.default;
            // Grupos plegables (parámetros del variador por grupo 00, 01, 02…).
            if ((p.group ?? null) !== group) {
              if (group !== null) body += `</details>`;
              group = p.group ?? null;
              if (group !== null) body += `<details class="insp-group" data-group="${esc(group)}" ${S.openGroups.has(group) ? "open" : ""}><summary>${esc(group)}</summary>`;
            }
            if (dev.type === "jwsim/motor-3ph" && p.id === "bornera") {
              // Placa de bornes con sus chapas: se elige con un clic.
              const names = { triangulo: "Δ triángulo", estrella: "Y estrella", "6 cables": "6 cables" };
              body += `<div class="insp-lbl"><span>${esc(p.label)}</span></div><div class="bornera-pick">`;
              for (const o of p.options) {
                body += `<button class="bornera-opt${o === v ? " on" : ""}" data-setparam="${esc(p.id)}" data-value="${esc(o)}" ${dis} title="${esc(names[o] ?? o)}">` +
                  `<svg viewBox="0 0 120 90" width="62" height="47">${window.JwsimSymbols.motorBornera(o, { x: 4, y: 4, w: 112, h: 82 })}</svg><span>${esc(names[o] ?? o)}</span></button>`;
              }
              body += `</div>`;
              continue;
            }
            body += paramRow(p);
          }
          if (group !== null) body += `</details>`;
        }
        if (body) html += sec("__ajustes", "Ajustes", body, isOpen("__ajustes", true));
        // Finales de carrera y sensores magnéticos estilo FluidSIM: se configuran
        // desde el cilindro y se colocan automáticamente encima del émbolo.
        if (isCyl) {
          const linkedSens = CS.sensorsForValve(S.spec.devices, dev.id);
          const letter = CS.nextCylinderLetter(S.spec.devices, dev.id);
          const has0 = linkedSens.some((s) => s.pos <= 0.05);
          const has1 = linkedSens.some((s) => s.pos >= 0.95);
          const kindsPresent = new Set(linkedSens.map((s) => s.kind));
          const defKind = kindsPresent.size === 1 ? [...kindsPresent][0] : (S.cylSensorKind ?? "compacto");
          const canApplyPair = !(has0 && has1) || linkedSens.some((s) => s.kind !== defKind);
          const kindOpts = [
            ["compacto", "Rodillo compacto"],
            ["XCKJ", "Rodillo XCKJ"],
            ["magnetic", "Magnético SMT-8M"],
          ];
          const optHtml = (sel) => kindOpts.map(([val, lbl]) => `<option value="${val}"${val === sel ? " selected" : ""}>${lbl}</option>`).join("");
          let fcHtml =
            `<label class="insp-row"><span>Tipo de sensor</span><select id="cyl-fc-default-kind" aria-label="Tipo de sensor para el cilindro" ${dis}>${optHtml(defKind)}</select></label>` +
            `<div class="cyl-fc-actions">` +
            `<button type="button" class="small primary" data-cyl-pair="${esc(dev.id)}" ${dis || !canApplyPair ? "disabled" : ""} title="Colocar o convertir ${esc(letter)}0 (0) y ${esc(letter)}1 (1)">+ Par ${esc(letter)}0/${esc(letter)}1</button>` +
            `<button type="button" class="small" data-cyl-add="${esc(dev.id)}" ${dis} title="Agregar otra marca en cualquier posición 0..1">+ Marca</button>` +
            `</div>` +
            `<p id="cyl-fc-err" class="cyl-fc-err" hidden></p>`;
          if (linkedSens.length) {
            fcHtml += `<table class="cyl-fc-table"><thead><tr><th>Marca</th><th>Pos</th><th>Tipo</th><th></th></tr></thead><tbody>`;
            for (const s of linkedSens) {
              fcHtml +=
                `<tr>` +
                `<td><input class="cyl-fc-id" type="text" data-cyl-rename="${esc(s.id)}" value="${esc(s.id)}" ${dis}/></td>` +
                `<td><input class="cyl-fc-pos" type="number" min="0" max="1" step="0.05" data-cyl-pos="${esc(s.id)}" value="${esc(s.pos)}" ${dis}/></td>` +
                `<td><select class="cyl-fc-kind" data-cyl-kind="${esc(s.id)}" ${dis}>${optHtml(s.kind)}</select></td>` +
                `<td><button type="button" class="small ghost" data-cyl-del="${esc(s.id)}" title="Quitar ${esc(s.id)}" ${dis}>×</button></td>` +
                `</tr>`;
            }
            fcHtml += `</tbody></table>`;
          }
          html += sec("__fc", "Finales de carrera / Sensores", fcHtml, isOpen("__fc", true), `${linkedSens.length} ${linkedSens.length === 1 ? "marca" : "marcas"}`);
        }
        // Cómo funciona con los ajustes actuales, en dos líneas; el resto, a pedido.
        const ex = explainDevice(dev, def);
        if (ex) {
          const more = def.description && def.description !== ex.text
            ? `<details class="insp-more"><summary>Más información</summary><p>${esc(def.description)}</p></details>`
            : "";
          html += sec("__func", esc(ex.title), `<p class="insp-desc">${esc(ex.text)}</p>${more}`, isOpen("__func", !isCyl));
        }
        const simP = def.parameters.filter(isSim);
        if (simP.length) html += sec("__sim", "Parámetros de simulación", simP.map(paramRow).join(""), isOpen("__sim", false));
        // Acople: el térmico se engrapa bajo un contactor (o el contactor lo recibe).
        const hostRule = Object.values(MOUNTS).some((r) => r.hosts.includes(baseType(dev.type)));
        if (mountRule(dev) || hostRule) {
          let ab = "";
          if (mountRule(dev)) {
            if (dev.mount && isMounted(dev)) {
              ab += `<p class="insp-desc">Acoplado bajo <b>${esc(dev.mount)}</b>: sus puentes entran en 2/T1, 4/T2 y 6/T3 del contactor, sin cables.</p>`;
              ab += `<button class="small" data-unmount="${esc(dev.id)}" ${dis}>Separar</button>`;
            } else {
              const free = S.spec.devices.filter((h) => canMount(dev, h) && !guestsOf(h.id).some((x) => x.id !== dev.id));
              ab += `<p class="insp-desc">Se acopla bajo un contactor. También se acopla al arrastrarlo debajo de él.</p>`;
              ab += free.length
                ? `<div class="mount-pick">${free.map((h) => `<button class="small" data-mount="${esc(h.id)}" ${dis}>Acoplar a ${esc(h.id)}</button>`).join("")}</div>`
                : `<p class="insp-desc muted">No hay contactores libres en el esquema.</p>`;
            }
          } else {
            const gs = guestsOf(dev.id).filter((x) => canMount(x, dev));
            ab += gs.length
              ? `<p class="insp-desc">Tiene acoplado <b>${gs.map((x) => esc(x.id)).join(", ")}</b> debajo.</p>` +
                gs.map((x) => `<button class="small" data-unmount="${esc(x.id)}" ${dis}>Separar ${esc(x.id)}</button>`).join("")
              : `<p class="insp-desc">Admite un relé térmico acoplado debajo: arrástrelo bajo el contactor.</p>`;
          }
          html += sec("__acople", "Acople", ab, isOpen("__acople", false));
        }
        // Bornes: cuáles tienen cable (o quedan unidos por el acople).
        let tb = `<table class="insp-vals insp-terms">`;
        for (const t of terms) {
          const key = `${dev.id}.${t.id}`;
          const w = S.spec.wiring.filter((x) => x.from === key || x.to === key).map((x) => (x.from === key ? x.to : x.from));
          const where = w.length ? w.map(esc).join(", ") : linked.has(t.id) ? "acople" : "—";
          tb += `<tr class="${w.length || linked.has(t.id) ? "on" : ""}"><td>${esc(t.label ?? t.id)}</td><td>${where}</td></tr>`;
        }
        tb += `</table>`;
        html += sec("__bornes", "Bornes", tb, isOpen("__bornes", false), `${nWired} de ${terms.length} conectados`);
        const vals = S.running ? Object.entries(st.outputs ?? {}) : [];
        if (vals.length) {
          // El estado cambia con cada instantánea: va en su propio contenedor
          // para no reemplazar el resto del inspector (botones, campos).
          stateHtml = `<table class="insp-vals">`;
          for (const [k, v] of vals) stateHtml += `<tr><td>${esc(k)}</td><td>${esc(typeof v === "number" ? Math.round(v * 1000) / 1000 : v)}</td></tr>`;
          stateHtml += "</table>";
          html += `<details class="insp-group insp-sec" data-group="__estado" ${S.openGroups.has("__estado") ? "open" : ""}><summary><span>Estado en simulación</span></summary><div class="insp-body insp-state"></div></details>`;
        }
      }
    } else if (sel?.kind === "wire") {
      const w = S.spec.wiring[sel.id];
      if (w) {
        html += `<div class="insp-title">Cable</div><p class="insp-desc">${esc(w.from)} — ${esc(w.to)}</p>`;
        html += `<div class="insp-sub">Color</div><div class="wire-swatches">`;
        html += `<button class="swatch auto${w.color ? "" : " on"}" data-color="" title="Automático (según el polo)">A</button>`;
        for (const [name, hex] of Object.entries(WIRE_COLORS)) {
          html += `<button class="swatch${w.color === name ? " on" : ""}" data-color="${esc(name)}" title="${esc(name)}" style="background:${hex}"></button>`;
        }
        html += `</div>`;
        // Sección del conductor: se revisa contra su protección y contra los bornes.
        const rv = revisarCables()[sel.id];
        if (rv) {
          html += `<div class="insp-sub">Sección</div><select id="scene-wire-sec" ${S.running ? "disabled" : ""}><option value="">Automática (${fmtSec(rv.auto ? rv.seccion : revisarCables(true)[sel.id]?.seccion)} mm²)</option>`;
          for (const sc of window.JwsimCables.SECCIONES) html += `<option value="${sc}"${!rv.auto && rv.seccion === sc ? " selected" : ""}>${fmtSec(sc)} mm²</option>`;
          html += `</select>`;
          html += `<p class="insp-desc">${rv.admisible != null ? `Admite unos ${fmtSec(rv.admisible)} A en canaleta.` : ""} ${rv.proteccion ? `Protección: ${esc(rv.proteccion.id)}, ${fmtSec(rv.proteccion.amps)} A.` : "Sin protección identificada en este tramo."}</p>`;
          for (const a of rv.avisos) html += `<p class="insp-desc insp-aviso">⚠ ${esc(a.texto)}</p>`;
        }
        if (plainWire(w) && w.points?.length) html += `<button class="small" id="scene-wire-auto">Recorrido automático</button> `;
        // Cable multipolar y referencia: solo cambian el dibujo.
        const dis = S.running ? "disabled" : "";
        const swatch = (x) => `<span class="sw" style="background:${WIRE_COLORS[wireColorName(x)] ?? WIRE_COLORS.negro}"></span>`;
        if (inCable(w)) {
          html +=
            `<div class="insp-sub">Cable multipolar</div><p class="insp-desc">Va dentro del cable <b>${esc(w.cable)}</b> (${cableMembers(w.cable).length} hilos).</p>` +
            `<button class="small" data-cable-act="show" data-cable="${esc(w.cable)}">Ver el cable ${esc(w.cable)}</button> <button class="small" data-cable-act="leave" ${dis}>Sacar del cable</button>`;
        } else {
          const cand = groupCandidates(sel.id);
          html += `<div class="insp-sub">Cable multipolar</div>`;
          if (cand.length >= 2) {
            html += `<p class="insp-desc">Junte en un solo cable grueso los hilos entre ${esc(pairOf(w))}:</p><div class="cable-pick">`;
            for (const j of cand) {
              const x = S.spec.wiring[j];
              const on = j === sel.id || !S.groupExclude?.has(j);
              html += `<label class="insp-check"><input type="checkbox" data-group-wire="${j}" ${on ? "checked" : ""} ${j === sel.id || S.running ? "disabled" : ""}/>${swatch(x)}${esc(x.from)} — ${esc(x.to)}</label>`;
            }
            html += `</div><button class="small" id="scene-cable-group" ${dis}>Agrupar en cable (Ctrl+G)</button>`;
          } else {
            html += `<p class="insp-desc muted">Con dos o más cables entre los mismos dos equipos, aquí se juntan en un cable multipolar.</p>`;
          }
          html +=
            `<div class="insp-sub">Referencia</div><label class="insp-check"><input type="checkbox" id="scene-wire-ref" ${w.ref ? "checked" : ""} ${dis}/>` +
            `Mostrar como referencia: sin el recorrido largo, con «→ destino» en cada borne (clic: va al otro lado)</label>`;
        }
        if (S.running) {
          const cut = wireCut(w);
          html += `<div class="insp-sub">Fallas</div><div class="fault-btns"><button class="small fault${cut ? " on" : ""}" data-fault="${esc(JSON.stringify({ kind: "open", wire: `${w.from} ${w.to}` }))}" data-on="${cut ? 1 : 0}">${cut ? "Reparar cable" : "Cortar cable"}</button></div>`;
        }
      }
    } else if (sel?.kind === "cable") {
      const c = cableById(sel.id);
      const idx = c ? cableMembers(c.id) : [];
      if (c && idx.length) {
        const dis = S.running ? "disabled" : "";
        html += `<div class="insp-title">Cable ${esc(c.id)} <span class="muted">${idx.length} hilos · ${esc(pairOf(S.spec.wiring[idx[0]]))}</span></div>`;
        html += `<label class="insp-row wide"><span>Nombre</span><input type="text" data-cable-field="label" value="${esc(c.label ?? "")}" placeholder="p. ej. 4×1 mm² mando" ${dis}/></label>`;
        html +=
          `<label class="insp-check"><input type="checkbox" id="scene-cable-ref" ${c.ref ? "checked" : ""} ${dis}/>` +
          `Mostrar como referencia: sin el tronco, con «${esc(c.id)} → destino» en cada salida</label>`;
        html += `<div class="insp-sub">Hilos</div><table class="insp-vals cable-wires">`;
        for (const i of idx) {
          const x = S.spec.wiring[i];
          html += `<tr data-select-wire="${i}" title="Elegir este hilo"><td><span class="sw" style="background:${WIRE_COLORS[wireColorName(x)] ?? WIRE_COLORS.negro}"></span>${esc(x.from)}</td><td>${esc(x.to)}</td></tr>`;
        }
        html += `</table><button class="small" data-cable-act="ungroup" ${dis}>Desagrupar (Ctrl+Mayús+G)</button>`;
      }
    } else if (sel?.kind === "devices") {
      const devs = sel.ids.map((id) => devById(id)).filter(Boolean);
      html += `<div class="insp-head"><b>${devs.length} equipos seleccionados</b></div>`;
      html += `<p class="insp-desc">${devs.map((d) => esc(d.id)).join(", ")}</p>`;
      html += `<p class="insp-desc muted">Arrastre cualquiera de ellos para mover el grupo. Ctrl+clic suma o quita equipos; Supr los quita.</p>`;
    } else {
      // Nada seleccionado: información general de la escena.
      const nDev = S.spec.devices.filter((d) => d.type !== "jwsim/jwplc-basic").length;
      const nWire = S.spec.wiring.length;
      html += `<div class="insp-title">Escena</div><table class="insp-vals"><tr><td>Dispositivos</td><td>${nDev}</td></tr><tr><td>Cables</td><td>${nWire}</td></tr>` +
        `<tr><td>Simulación</td><td>${S.running ? "en marcha" : "detenida"}</td></tr></table>`;
      html += `<p class="insp-desc muted">Elija un equipo o un cable para ver sus propiedades.</p>`;
      html += `<details class="insp-group" data-group="__atajos" ${S.openGroups.has("__atajos") ? "open" : ""}><summary>Atajos</summary><table class="insp-vals">` +
        `<tr><td>Cablear</td><td>clic en un borne y en otro</td></tr><tr><td>Selección múltiple</td><td>Ctrl+clic</td></tr><tr><td>Quitar</td><td>Supr</td></tr><tr><td>Copiar / pegar</td><td>Ctrl+C / Ctrl+V</td></tr>` +
        `<tr><td>Deshacer / rehacer</td><td>Ctrl+Z / Ctrl+Y</td></tr><tr><td>Acoplar el térmico</td><td>arrástrelo bajo el contactor</td></tr></table></details>`;
    }
    if (side.dataset.key !== html) {
      side.innerHTML = html;
      side.dataset.key = html;
    }
    const stateEl = side.querySelector(".insp-state");
    if (stateEl && stateEl.innerHTML !== stateHtml) stateEl.innerHTML = stateHtml;
    // Diagnóstico: fallas, avisos del cableado y de la solución actual.
    const diag = $("scene-diag");
    const items = [];
    for (const f of S.snap?.faults ?? []) items.push(["bad", `${f.t_ms.toFixed(1)} ms · ${f.message}`, f.device]);
    if (S.running) {
      for (const f of S.snap?.injected ?? []) {
        const what = f.kind === "open" ? `cable ${f.wire} cortado` : `${f.device}: ${faultLabel(f.kind)}${f.kind === "stuck" ? (f.value === false ? " en reposo" : " accionado") : ""}`;
        items.push(["inj", `Falla inyectada · ${what}`, f.device]);
      }
    }
    for (const f of S.snap?.findings ?? []) items.push(["warn", f.message, f.load?.split(".")[0]]);
    for (const f of S.snap?.warnings ?? []) items.push(["warn", f.message, f.load?.split(".")[0]]);
    if (S.error) items.unshift(["bad", S.error, null]);
    const diagHtml = items.length
      ? items.slice(-30).map(([c, m, d]) => `<li class="${c}" data-dev="${esc(d ?? "")}">${esc(m)}</li>`).join("")
      : `<li class="ok">${S.snap ? "Sin fallas ni avisos" : "—"}</li>`;
    if (S.diagHtml !== diagHtml) {
      S.diagHtml = diagHtml;
      diag.innerHTML = diagHtml;
    }
    if ($("scene-arrange")) $("scene-arrange").disabled = S.running;
    $("scene-rearm").disabled = !S.running || !(S.snap?.faults?.length || S.snap?.devices.some((d) => d.tripped || d.damaged.length));
    // Con una placa externa (una máquina ya armada, como la lavadora) no se
    // edita la escena: sin Deshacer, Rehacer ni «Ordenar como tablero», y
    // «Rearmar» solo aparece cuando hay algo que rearmar.
    for (const id of ["scene-undo", "scene-redo", "scene-arrange"]) if ($(id)) $(id).style.display = S.boardExterno ? "none" : "";
    $("scene-rearm").style.display = S.boardExterno && $("scene-rearm").disabled ? "none" : "";
  }

  // ------------------------------------------------------------ edición
  // Zoom y desplazamiento: se cambia solo la transformación de #scene-root,
  // como mucho una vez por cuadro (requestAnimationFrame). No se usa ninguna
  // transformación CSS sobre el SVG ni sobre un contenedor: en Chrome con GPU
  // (Windows) dejaba un área de recorte vieja y, al soltar, equipos y cables
  // cortados con una línea recta. El costo de cada paso lo bajan los textos
  // con text-rendering: geometricPrecision (style.css), que ya no se vuelven a
  // maquetar al cambiar la escala.
  var viewFrame = 0; // var: render() puede correr antes de esta línea
  function svgRect() {
    return $("scene-svg").getBoundingClientRect();
  }
  // Grilla del lienzo, alineada con la escena:
  // cuadrícula tenue cada 20 px (5 mm) y una línea algo más marcada cada
  // 100 px. Los equipos miden y se colocan en múltiplos de 20: calzan en ella.
  // Una sola imagen de 100 × 100 (5 × 5 celdas) que se repite: pintar
  // gradientes CSS de 20 px en todo el lienzo en cada cuadro del arrastre
  // costaba más que la escena entera (medido: ~8 veces el rasterizado).
  const GRID_TILE = (minor) =>
    `url("data:image/svg+xml,${encodeURIComponent(
      `<svg xmlns='http://www.w3.org/2000/svg' width='100' height='100' viewBox='0 0 100 100'>` +
        (minor ? `<path d='M20 0V100M40 0V100M60 0V100M80 0V100M0 20H100M0 40H100M0 60H100M0 80H100' stroke='rgba(255,255,255,0.035)' stroke-width='1' shape-rendering='crispEdges'/>` : "") +
        `<path d='M0.5 0V100M0 0.5H100' stroke='rgba(255,255,255,0.07)' stroke-width='1' shape-rendering='crispEdges'/></svg>`,
    )}")`;
  const GRID_IMG = { minor: GRID_TILE(true), major: GRID_TILE(false) };
  function gridBg(pan, zoom) {
    // Capa propia (#scene-grid) que se mueve con transform: al arrastrar la
    // vista solo se recompone, no se vuelve a pintar. Es una casilla más
    // grande que el lienzo y se desplaza módulo 100 px de escena.
    const el = $("scene-grid");
    const big = 100 * zoom;
    const img = 20 * zoom >= 6 ? GRID_IMG.minor : GRID_IMG.major;
    if (el.dataset.img !== img) {
      el.dataset.img = img;
      el.style.backgroundImage = img;
    }
    const size = `${big}px ${big}px`;
    if (el.style.backgroundSize !== size) el.style.backgroundSize = size;
    const mod = (v) => ((v % big) + big) % big - big;
    el.style.transform = `translate3d(${mod(pan.x)}px, ${mod(pan.y)}px, 0)`;
  }
  function commitView() {
    if (viewFrame) {
      cancelAnimationFrame(viewFrame);
      viewFrame = 0;
    }
    setAttr($("scene-root"), "transform", `translate(${S.pan.x} ${S.pan.y}) scale(${S.zoom})`);
    gridBg(S.pan, S.zoom);
  }
  function viewFast() {
    if (!viewFrame) viewFrame = requestAnimationFrame(() => ((viewFrame = 0), commitView()));
  }


  function toWorld(e) {
    const r = svgRect();
    return { x: (e.clientX - r.left - S.pan.x) / S.zoom, y: (e.clientY - r.top - S.pan.y) / S.zoom };
  }

  function nextId(type) {
    const prefix = { "pushbutton-no": "S", "pushbutton-nc": "S", "pushbutton-latch": "S", "selector-2": "SA", "selector-3": "SA", "limit-switch": "B", "sensor-inductive": "B", "sensor-photoelectric": "B", "sensor-cylinder": "B", lamp: "H", fuse: "F", buzzer: "HA", relay: "K", "relay-4": "K", contactor: "KM", "solenoid-valve": "Y", "solenoid-valve-2": "Y", compressor: "CP", "service-unit": "FR", motor: "M", "motor-1ph": "M", "motor-3ph": "M", "motor-2v": "M", "overload-relay": "F", "vfd-el": "VF", potentiometer: "RP", "signal-source": "CAL", "power-24vdc": "PS", "power-230vac": "L", "power-3ph": "Q", "emergency-stop": "S", "pushbutton-lit": "S", "selector-key": "SA", "sensor-capacitive": "B", "stack-light": "H", "timer-relay": "KT", "timer-cyclic": "KT", ssr: "K", breaker: "Q", rcd: "Q", "earth-bar": "XE", transformer: "TR", igniter: "EI", "kuka-kr60": "R", feedthrough: "X", "motor-protector": "QM", "float-switch": "BL", "level-electrodes": "BL", "level-relay": "KL", "pressure-switch": "BP", thermostat: "BT", voltmeter: "PV", ammeter: "PA", "remote-io": "KF", "remote-io-tcp": "KF", "pc-modbus-tcp": "PC", "energy-meter": "PM", "temp-controller": "TC", tank: "T", conveyor: "C", feeder: "AL", bin: "CJ", door: "P", "pt100-rs485": "TT", "ph-rs485": "AT", "chlorine-rs485": "AT", "pressure-rs485": "PT", fermentador: "FER", "usb-rs485": "TF", "usb-pc": "XD", "dwin-hmi": "HMI" }[type.split("/")[1]] ?? "D";
    for (let n = 1; ; n++) if (!devById(`${prefix}${n}`)) return `${prefix}${n}`;
  }

  function currentSnapshot() {
    return {
      spec: structuredClone(cleanSpec()),
      sel: S.sel ? structuredClone(S.sel) : null,
    };
  }

  function updateUndoRedoButtons() {
    const u = $("scene-undo");
    const r = $("scene-redo");
    if (u) u.disabled = S.running || !S.undoStack.length;
    if (r) r.disabled = S.running || !S.redoStack.length;
  }

  function pushHistory() {
    if (S.running) return;
    const snapState = currentSnapshot();
    const last = S.undoStack[S.undoStack.length - 1];
    if (last && JSON.stringify(last.spec) === JSON.stringify(snapState.spec)) return;
    S.undoStack.push(snapState);
    if (S.undoStack.length > 50) S.undoStack.shift();
    S.redoStack.length = 0;
    updateUndoRedoButtons();
  }

  function undo() {
    if (S.running || !S.undoStack.length) return;
    if (S.drag) S.drag = null;
    if (S.wiring) {
      S.wiring = null;
      $("scene-rubber").setAttribute("d", "");
    }
    const curr = currentSnapshot();
    S.redoStack.push(curr);
    const prev = S.undoStack.pop();
    S.spec = structuredClone(prev.spec);
    S.sel = prev.sel ? structuredClone(prev.sel) : null;
    changed();
    updateUndoRedoButtons();
  }

  function redo() {
    if (S.running || !S.redoStack.length) return;
    if (S.drag) S.drag = null;
    if (S.wiring) {
      S.wiring = null;
      $("scene-rubber").setAttribute("d", "");
    }
    const curr = currentSnapshot();
    S.undoStack.push(curr);
    const next = S.redoStack.pop();
    S.spec = structuredClone(next.spec);
    S.sel = next.sel ? structuredClone(next.sel) : null;
    changed();
    updateUndoRedoButtons();
  }

  function copy() {
    if (S.running || !S.sel) return;
    if (S.sel.kind === "device") {
      const dev = devById(S.sel.id);
      if (dev && dev.type !== "jwsim/jwplc-basic") {
        S.clipboard = {
          kind: "device",
          type: dev.type,
          version: dev.version,
          params: structuredClone(dev.params ?? {}),
          x: dev.x ?? 0,
          y: dev.y ?? 0,
        };
      }
    }
  }

  function paste() {
    if (S.running || !S.clipboard) return;
    if (S.clipboard.kind === "device") {
      const type = S.clipboard.type;
      const x = snap((S.clipboard.x ?? 0) + 40);
      const y = snap((S.clipboard.y ?? 0) + 40);
      const id = addDevice(type, x, y);
      if (!id) return;
      const dev = devById(id);
      if (dev) {
        if (S.clipboard.version) dev.version = S.clipboard.version;
        dev.params = structuredClone(S.clipboard.params ?? {});
      }
      S.clipboard.x = x;
      S.clipboard.y = y;
      changed();
    }
  }

  // Cortar: un equipo queda en el portapapeles (Ctrl+V lo vuelve a poner);
  // un cable solo se quita. La placa no se corta.
  function cut() {
    if (S.running || !S.sel || S.sel.kind === "devices") return;
    if (S.sel.kind === "device") {
      if (devById(S.sel.id)?.type === "jwsim/jwplc-basic") return;
      copy();
    }
    removeSelected();
  }

  function duplicate() {
    if (S.running || S.sel?.kind !== "device") return;
    const dev = devById(S.sel.id);
    if (!dev || dev.type === "jwsim/jwplc-basic") return;
    copy();
    paste();
  }

  function addDevice(type, x, y, id = nextId(type), params = {}) {
    if (type === "jwsim/jwplc-basic" && S.spec.devices.some((d) => d.type === type)) return null;
    pushHistory();
    const def = S.defs.get(type);
    S.spec.devices.push({ id, type, version: def?.version, params: structuredClone(params), x: snap(x), y: snap(y) });
    S.sel = { kind: "device", id };
    changed();
    return id;
  }

  // «Ordenar como tablero» (app/lib/scene-arrange.cjs): posiciones según
  // las columnas del esquema IEC; los cables largos de las fuentes pasan a
  // referencia y se borran los dobleces manuales. Se deshace con Ctrl+Z.
  async function arrange() {
    if (S.running) return { error: "Detenga la simulación para ordenar" };
    const sp = cleanSpec();
    const model = await api.sceneIec(sp, "");
    if (model.error) return { error: model.error };
    const devs = S.spec.devices.map((d) => {
      const sym = symbolFor(d);
      const terms = {};
      for (const [id, p] of Object.entries(sym.terms)) terms[id] = [p[0], p[1], sym.sides[id]];
      return { id: d.id, type: d.type, w: sym.w, h: sym.h, mount: d.mount && canMount(d, devById(d.mount)) ? d.mount : undefined, params: d.params, terms };
    });
    const mountDy = Object.fromEntries(S.spec.devices.filter((d) => mountRule(d)).map((d) => [d.type, mountRule(d).dy]));
    const r = window.JwsimArrange.arrange(model, devs, S.spec.wiring, { mountDy });
    pushHistory();
    for (const d of S.spec.devices) {
      if (d.locked) continue;
      const p = r.pos[d.id];
      if (p) Object.assign(d, { x: p.x, y: p.y });
    }
    settleMounts();
    for (const w of S.spec.wiring) delete w.points;
    for (const i of r.refs) S.spec.wiring[i].ref = true;
    for (const i of r.unrefs ?? []) delete S.spec.wiring[i].ref;
    S.fitted = false;
    changed();
    fit();
    return { moved: Object.keys(r.pos).length, refs: r.refs.length, bands: r.bands };
  }

  // Edición desde el esquema IEC (iec.js): operaciones sobre el circuito
  // que se traducen en equipos y cables de la escena. Una sola entrada en
  // el historial (Ctrl+Z la deshace entera).
  //   series    contacto nuevo (o libre de un equipo) en serie antes del borne `before`
  //   parallel  contacto en paralelo entre los bornes `top` y `bot`
  //   bridge    quitar un contacto: sus dos lados quedan unidos
  //   cut       quitar una carga: se sueltan sus cables
  //   rung      columna nueva de `pos` a `neg` con los equipos de `chain` en serie
  function editCircuit(op) {
    if (S.running) return { error: "Detenga la simulación para editar el circuito" };
    const ends = (term) => S.spec.wiring.filter((w) => w.from === term || w.to === term);
    const color = (a, b) => poleColor(a, S.staticPoles) ?? poleColor(b, S.staticPoles) ?? "negro";
    const wire = (a, b) => {
      if (a === b || S.spec.wiring.some((w) => (w.from === a && w.to === b) || (w.from === b && w.to === a))) return;
      S.spec.wiring.push({ from: a, to: b, color: color(a, b) });
    };
    let near = 0;
    const newDev = (it, anchorId) => {
      if (it.dev) return it.dev;
      const a = devById(anchorId) ?? S.spec.devices[0];
      const sa = a ? symbolFor(a) : { w: 0 };
      const id = nextId(it.type);
      const def = S.defs.get(it.type);
      S.spec.devices.push({ id, type: it.type, version: def?.version, params: structuredClone(it.params ?? {}), x: snap((a?.x ?? 0) + sa.w + 40 + near * 120), y: snap(a?.y ?? 0) });
      near++;
      return id;
    };
    const dropIfLoose = (id) => {
      const d = devById(id);
      if (!d || d.type === "jwsim/jwplc-basic") return;
      if (S.spec.wiring.some((w) => devOf(w.from) === id || devOf(w.to) === id) || guestsOf(id).length || d.mount) return;
      S.spec.devices = S.spec.devices.filter((x) => x !== d);
    };
    pushHistory();
    let added = [];
    if (op.kind === "series") {
      const id = newDev(op, devOf(op.before));
      const [i, o] = op.io.map((t) => `${id}.${t}`);
      for (const w of ends(op.before)) {
        if (w.from === op.before) w.from = i;
        else w.to = i;
        delete w.points;
      }
      wire(o, op.before);
      added = [id];
    } else if (op.kind === "parallel") {
      const id = newDev(op, devOf(op.top));
      const [i, o] = op.io.map((t) => `${id}.${t}`);
      wire(op.top, i);
      wire(o, op.bot);
      added = [id];
    } else if (op.kind === "bridge") {
      // Lo que llegaba a sus dos bornes se une directo, sin el contacto.
      const ws = [...ends(op.top), ...ends(op.bot)];
      const others = ws.map((w) => ([op.top, op.bot].includes(w.from) ? w.to : w.from)).filter((e) => e !== op.top && e !== op.bot);
      S.spec.wiring = S.spec.wiring.filter((w) => !ws.includes(w));
      for (let k = 1; k < others.length; k++) wire(others[0], others[k]);
      dropIfLoose(devOf(op.top));
    } else if (op.kind === "cut") {
      S.spec.wiring = S.spec.wiring.filter((w) => ![w.from, w.to].some((e) => e === op.top || e === op.bot));
      dropIfLoose(devOf(op.top));
    } else if (op.kind === "rung") {
      let prev = op.pos;
      for (const it of op.chain) {
        const id = newDev(it, devOf(op.pos));
        const [i, o] = it.io.map((t) => `${id}.${t}`);
        wire(prev, i);
        prev = o;
        added.push(id);
      }
      wire(prev, op.neg);
    } else return { error: `operación desconocida: ${op.kind}` };
    S.sel = added.length ? { kind: "device", id: added[0] } : null;
    changed();
    return { added };
  }

  function addWire(from, to, forced = null, lab = null) {
    if (from === to || from.split(".")[0] === to.split(".")[0] && from === to) return false;
    if (S.spec.wiring.some((w) => (w.from === from && w.to === to) || (w.from === to && w.to === from))) return false;
    pushHistory();
    // El color se fija al crear (según el polo de las puntas; negro para el mando).
    const color = forced ?? poleColor(from, S.staticPoles) ?? poleColor(to, S.staticPoles) ?? "negro";
    // Laboratorio: en qué borne banana va cada punta (1 o la fila paralela 2).
    const li = Array.isArray(lab) ? lab.map((n) => Math.max(1, Math.round(Number(n) || 1))) : null;
    S.spec.wiring.push({ from, to, color, ...(li && li.some((n) => n > 1) ? { lab: li } : {}) });
    S.sel = { kind: "wire", id: S.spec.wiring.length - 1 };
    changed();
    return true;
  }

  function removeSelected() {
    if (S.running || !S.sel) return;
    if (S.sel.kind === "devices") {
      const ids = S.sel.ids.filter((id) => {
        const d = devById(id);
        return d && d.type !== "jwsim/jwplc-basic" && !d.locked;
      });
      if (!ids.length) return;
      pushHistory();
      const drop = new Set(ids);
      S.spec.devices = S.spec.devices.filter((d) => !drop.has(d.id));
      S.spec.wiring = S.spec.wiring.filter((w) => !drop.has(w.from.split(".")[0]) && !drop.has(w.to.split(".")[0]));
      for (const id of ids) for (const g of guestsOf(id)) if (!drop.has(g.id)) delete g.mount;
      S.sel = null;
      changed();
      return;
    }
    if (S.sel.kind === "device" && (devById(S.sel.id)?.type === "jwsim/jwplc-basic" || devById(S.sel.id)?.locked)) return;
    pushHistory();
    if (S.sel.kind === "wire") S.spec.wiring.splice(S.sel.id, 1);
    else if (S.sel.kind === "cable") {
      const id = S.sel.id;
      S.spec.wiring = S.spec.wiring.filter((w) => w.cable !== id);
      S.spec.cables = cablesOf().filter((c) => c.id !== id);
    } else {
      const id = S.sel.id;
      if (devById(id)?.type === "jwsim/jwplc-basic") return;
      S.spec.devices = S.spec.devices.filter((d) => d.id !== id);
      S.spec.wiring = S.spec.wiring.filter((w) => !w.from.startsWith(`${id}.`) && !w.to.startsWith(`${id}.`));
      for (const g of guestsOf(id)) delete g.mount;
    }
    S.sel = null;
    changed();
  }

  // El cable pasa a tener recorrido propio: sus puntos de doblez son los del
  // recorrido automático actual.
  function ownPoints(i) {
    const wire = S.spec.wiring[i];
    if (!wire.points?.length) wire.points = (S.routes?.[i]?.vertices ?? []).map((v) => [v.x, v.y]);
  }

  // Inserta un punto de doblez en el tramo más cercano a p; devuelve su índice.
  function insertVertex(i, p) {
    ownPoints(i);
    const wire = S.spec.wiring[i];
    const r = S.routes[i];
    const full = [r.s1, ...wire.points.map(([x, y]) => ({ x, y })), r.s2];
    let best = 0;
    let bd = Infinity;
    for (let j = 0; j < full.length - 1; j++) {
      const [a, b] = [full[j], full[j + 1]];
      const l2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / l2));
      const d = Math.hypot(p.x - (a.x + t * (b.x - a.x)), p.y - (a.y + t * (b.y - a.y)));
      if (d < bd) {
        bd = d;
        best = j;
      }
    }
    wire.points.splice(best, 0, [p.x, p.y]);
    S.dirty = true;
    return best;
  }

  // La escena cambió (edición): se vuelve a analizar en t = 0.
  /**
   * Cambia un parámetro. Si el cambio oculta bornes (la bornera del motor
   * pasa de «6 cables» a chapas), se quitan los cables que llegaban a ellos.
   */
  function renameDevice(dev, rawNext) {
    const old = dev.id;
    const next = String(rawNext ?? "").trim();
    if (next === old) return { ok: true };
    if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(next)) return { ok: false, error: "ID inválido (use letras, números, _ o -)" };
    if (S.spec.devices.some((d) => d !== dev && d.id === next)) return { ok: false, error: `Ya existe un equipo llamado ${next}` };
    pushHistory();
    const oldPre = `${old}.`;
    const newPre = `${next}.`;
    for (const w of S.spec.wiring) {
      if (w.from.startsWith(oldPre)) w.from = newPre + w.from.slice(oldPre.length);
      if (w.to.startsWith(oldPre)) w.to = newPre + w.to.slice(oldPre.length);
    }
    for (const d of S.spec.devices) {
      if (d.mount === old) d.mount = next;
      const dp = d.params;
      if (!dp) continue;
      if (dp.cylinder === old) dp.cylinder = next;
      if (dp.source === `${old}.position`) dp.source = `${next}.position`;
      if (dp.air === old) dp.air = next;
      if (typeof dp.consumers === "string" && dp.consumers) {
        dp.consumers = dp.consumers
          .split(/([\s,;]+)/)
          .map((tok) => (tok === old ? next : tok))
          .join("");
      }
    }
    document.querySelector(`#scene-root .dev[data-id="${CSS.escape(old)}"]`)?.remove();
    document.querySelector(`#scene-terms > g[data-id="${CSS.escape(old)}"]`)?.remove();
    S.rendered.delete(old);
    dev.id = next;
    if (S.sel?.kind === "device" && S.sel.id === old) S.sel = { kind: "device", id: next };
    S.routeKey = null;
    S.keepPane = true;
    changed();
    return { ok: true };
  }

  function setParam(dev, id, value, record = true) {
    if (record) pushHistory();
    dev.params = { ...(dev.params ?? {}), [id]: value };
    const def = S.defs.get(dev.type);
    const lay = window.JwsimSymbols.layout(dev.type, def, { ...defaultsOf(dev.type), ...dev.params });
    const gone = (end) => end.startsWith(`${dev.id}.`) && !(end.slice(dev.id.length + 1) in lay.terms);
    const before = S.spec.wiring.length;
    S.spec.wiring = S.spec.wiring.filter((w) => !gone(w.from) && !gone(w.to));
    if (S.spec.wiring.length !== before) S.sel = { kind: "device", id: dev.id };
    changed();
  }

  /** La plantilla describe los parámetros actuales (los demás, de fábrica). */
  function presetMatches(dev, def, pr) {
    const keep = new Set(pr.keep ?? []);
    return def.parameters.every((p) => keep.has(p.id) || String(dev.params?.[p.id] ?? p.default) === String(pr.params[p.id] ?? p.default));
  }

  /** Aplica una plantilla: fábrica + sus parámetros (conserva los de `keep`). */
  function applyPreset(dev, def, pr) {
    pushHistory();
    const kept = Object.fromEntries((pr.keep ?? []).filter((k) => dev.params?.[k] !== undefined).map((k) => [k, dev.params[k]]));
    dev.params = { ...kept, ...pr.params };
    changed();
  }

  /**
   * Para cada entrada I0_k, los equipos cuyos contactos la alimentan (del
   * borne hacia la fuente) y, para cada salida Q0_k, la carga que mueve y lo
   * que hay en el camino. Se sigue el cableado y, dentro de cada equipo, el
   * borne par (13-14, 21-22, 95-96, A1-A2, X1-X2).
   */
  function ioMap() {
    const plc = S.spec.devices.find((d) => d.type === "jwsim/jwplc-basic");
    if (!plc) return {};
    const pair = (t) => {
      const [id, term] = [t.slice(0, t.indexOf(".")), t.slice(t.indexOf(".") + 1)];
      let m = /^(\d+)$/.exec(term);
      if (m) return `${id}.${Number(m[1]) % 2 ? Number(m[1]) + 1 : Number(m[1]) - 1}`;
      m = /^([A-Za-z]+)([12])$/.exec(term);
      if (m) return `${id}.${m[1]}${m[2] === "1" ? 2 : 1}`;
      return null;
    };
    const next = (t) => S.spec.wiring.flatMap((w) => (w.from === t ? [w.to] : w.to === t ? [w.from] : []));
    const isSource = (id) => /power|supply|fuente/.test(devById(id)?.type ?? "");
    const walk = (start, stopAtLoad) => {
      const chain = [];
      const seen = new Set([start]);
      let frontier = next(start);
      for (let hop = 0; hop < 12 && frontier.length; hop++) {
        const t = frontier.find((x) => !seen.has(x));
        if (!t) break;
        seen.add(t);
        const id = t.slice(0, t.indexOf("."));
        if (id === plc.id || isSource(id)) break;
        const term = t.slice(t.indexOf(".") + 1);
        chain.push(id);
        if (stopAtLoad && /^(A1|X1|\+)$/.test(term)) return { chain, load: id };
        const p = pair(t);
        if (!p) break;
        seen.add(p);
        frontier = next(p);
      }
      return { chain, load: null };
    };
    const label = (id) => {
      const d = devById(id);
      const l = d?.params?.label;
      return l ? `${id} (${l})` : id;
    };
    /** @type {Record<string, { text: string, devices: string[] }>} */
    const out = {};
    for (let k = 0; k < 8; k++) {
      const i = walk(`${plc.id}.I0_${k}`, false);
      if (i.chain.length) {
        const names = [...new Set(i.chain)];
        const first = names[0];
        out[`I0_${k}`] = { devices: names, text: names.length > 1 ? `${names.slice().reverse().map(label).join(" · ")} en serie` : `${label(first)} · ${S.defs.get(devById(first)?.type)?.name ?? ""}` };
      }
      const q = walk(`${plc.id}.Q0_${k}.2`, true);
      if (q.chain.length) {
        const ld = q.load ?? q.chain[q.chain.length - 1];
        const via = q.chain.filter((x) => x !== ld);
        out[`Q0_${k}`] = { devices: q.chain, text: `${label(ld)} · ${S.defs.get(devById(ld)?.type)?.name ?? ""}${via.length ? ` (por ${via.join(", ")})` : ""}` };
      }
    }
    return out;
  }

  const fmtSec = (v) => String(v ?? "").replace(".", ",");
  /**
   * Revisión de la sección de cada cable (app/lib/cable-seccion.cjs), con el
   * rango de cada borne según la biblioteca de piezas si está cargada. Con
   * `soloAuto`, como si ningún cable tuviera sección puesta.
   */
  function revisarCables(soloAuto = false) {
    if (!window.JwsimCables) return [];
    const spec = soloAuto ? { ...S.spec, wiring: S.spec.wiring.map(({ seccion, ...w }) => w) } : S.spec;
    return window.JwsimCables.revisar(spec, { rangoBorne: (end) => window.Jwsim3D?.rangoBorne?.(end, S.spec) ?? null });
  }
  function changed() {
    normalizeCables();
    S.dirty = true;
    clearTimeout(S.analyzeTimer);
    S.analyzeTimer = setTimeout(analyze, 120);
    window.JwsimStateDiag?.onSpec?.();
    window.Jwsim3D?.onSpec?.();
    window.JwsimComponentTree?.refresh?.();
    window.updateIoDescriptions?.();
    render();
  }

  async function analyze() {
    if (S.running) return;
    const r = await api.sceneAnalyze(cleanSpec(), window.JwsimProjectFile?.() ?? null);
    S.error = r.error ?? null;
    S.snap = r.snapshot ?? null;
    window.Jwsim3D?.onSnapshot(S.snap);
    window.JwsimPneu?.onSnapshot(S.snap);
    window.JwsimIec?.onSnapshot(S.snap);
    window.JwsimStateDiag?.onSnapshot?.(S.snap, false);
    S.staticPoles = S.snap?.poles ?? {};
    render(true);
  }

  function cleanSpec() {
    return {
      devices: S.spec.devices.map(({ id, type, version, params, x, y, mount, p3, locked, loose }) => ({
        id,
        type,
        ...(version ? { version } : {}),
        ...(params && Object.keys(params).length ? { params } : {}),
        x: x ?? 0,
        y: y ?? 0,
        ...(mount ? { mount } : {}),
        ...(p3 ? { p3 } : {}),
        ...(locked ? { locked: true } : {}),
        ...(loose ? { loose: true } : {}),
      })),
      wiring: S.spec.wiring.map(({ from, to, color, points, cable, ref, lab, seccion }) => ({
        from,
        to,
        ...(color ? { color } : {}),
        ...(Number(seccion) > 0 ? { seccion: Number(seccion) } : {}),
        ...(points?.length ? { points } : {}),
        ...(cable && cableById(cable) ? { cable } : {}),
        ...(ref ? { ref: true } : {}),
        ...(Array.isArray(lab) && lab.some((n) => n > 1) ? { lab } : {}),
      })),
      // Cables multipolares (solo dibujo: el simulador usa from/to de cada hilo).
      ...(cablesOf().length ? { cables: cablesOf().map(({ id, label, ref }) => ({ id, ...(label ? { label } : {}), ...(ref ? { ref: true } : {}) })) } : {}),
      // Planta 3D armada a mano: piezas de ambiente y lugar del tablero (la
      // posición 3D de cada equipo va en su p3).
      ...(plant3dOf() ? { plant3d: plant3dOf() } : {}),
      // Lista de materiales: precios escritos para este proyecto (plano IEC).
      ...(S.spec.bom?.prices && Object.keys(S.spec.bom.prices).length ? { bom: { prices: S.spec.bom.prices } } : {}),
    };
  }
  function plant3dOf() {
    const p = S.spec.plant3d;
    if (!p) return null;
    const out = {
      ...(p.grid && p.grid !== 0.5 ? { grid: p.grid } : {}),
      ...(p.panel ? { panel: p.panel } : {}),
      ...(p.pneuBoards?.length ? { pneuBoards: p.pneuBoards } : {}),
      ...(p.pieces?.length ? { pieces: p.pieces } : {}),
      // Laboratorio virtual: módulo prearmado (lab-kits.js), cableado en 3D.
      ...(p.lab?.kind ? { lab: { kind: p.lab.kind, ...(p.lab.plc ? { plc: p.lab.plc } : {}), ...(p.lab.jacks && Object.keys(p.lab.jacks).length ? { jacks: p.lab.jacks } : {}) } } : {}),
    };
    return Object.keys(out).length ? out : null;
  }

  async function act(id, action, value) {
    if (!S.running) return;
    await api.sceneAct(id, action, value);
  }

  // Al arrastrar se manda solo el último valor: un envío a la vez.
  async function actLatest(id, action, value) {
    S.actQ = { id, action, value };
    if (S.actBusy) return;
    S.actBusy = true;
    try {
      while (S.actQ) {
        const q = S.actQ;
        S.actQ = null;
        await act(q.id, q.action, q.value);
      }
    } finally {
      S.actBusy = false;
    }
  }

  // Cable que se está tendiendo (de un borne al puntero).
  function cancelWiring() {
    if (!S.wiring) return;
    S.wiring = null;
    $("scene-rubber").setAttribute("d", "");
  }
  function updateRubber(e) {
    if (!S.wiring) return;
    const a = termPos(S.wiring.from);
    const w = toWorld(e);
    if (a) $("scene-rubber").setAttribute("d", `M${a.x} ${a.y} L${w.x} ${w.y}`);
  }

  function wirePointer() {
    const svg = $("scene-svg");
    // Pantalla DWIN: paquete cargado (o con error); se redibuja su símbolo, en marcha o no.
    window.addEventListener("jwdwin-ready", () => render(true));
    // Rueda presionada (o clic derecho): sin desplazamiento automático ni menú.
    svg.addEventListener("mousedown", (e) => e.button === 1 && e.preventDefault());
    svg.addEventListener("contextmenu", (e) => e.preventDefault());
    svg.addEventListener("pointerdown", (e) => {
      const term = e.target.closest(".term");
      const actEl = e.target.closest(".act");
      const devEl = e.target.closest(".dev");
      // (los bornes están en #scene-terms, fuera del grupo del dispositivo)
      const wireEl = e.target.closest(".wire");
      const handle = e.target.closest(".wire-handle");
      const delV = e.target.closest(".wire-del");
      const cableEl = e.target.closest(".cable");
      const w = toWorld(e);
      // Rueda presionada o clic derecho: siempre mueven la vista, también
      // sobre un equipo o un borne; no cortan el cable que se está tendiendo
      // ni cambian la selección. Un clic sin arrastrar sí corta el cable.
      if (e.button === 1 || e.button === 2) {
        e.preventDefault();
        S.drag = { kind: "pan", x: e.clientX - S.pan.x, y: e.clientY - S.pan.y, sx: e.clientX, sy: e.clientY, panned: false };
        svg.setPointerCapture(e.pointerId);
        return;
      }
      // Equipo elegido en la paleta (doble clic): el clic lo pone ahí. Con
      // Mayús sigue elegido para poner otro igual.
      if (S.pal.armed && e.button === 0) {
        e.preventDefault();
        const { type, params } = S.pal.armed;
        if (placePart(type, params, e) && !e.shiftKey) disarmPart();
        return;
      }
      // Rótulo de una referencia: la vista va al otro extremo y lo elige.
      const jump = e.target.closest("[data-jump]");
      if (jump) {
        e.preventDefault();
        cancelWiring();
        const [x, y] = jump.dataset.jump.split(",").map(Number);
        const [kind, id] = jump.dataset.jumpSel.split(":");
        S.sel = kind === "wire" ? { kind, id: Number(id) } : { kind, id };
        focusOn(x, y);
        return;
      }
      // Puntos de doblez del cable seleccionado: quitar o arrastrar.
      if ((handle || delV) && S.sel?.kind === "wire" && !S.running) {
        e.preventDefault();
        const wire = S.spec.wiring[S.sel.id];
        ownPoints(S.sel.id);
        const k = Number((handle ?? delV).dataset.v);
        if (delV) {
          wire.points.splice(k, 1);
          if (!wire.points.length) delete wire.points;
          S.dirty = true;
          renderWires();
          renderSide();
        } else {
          S.drag = { kind: "vertex", i: S.sel.id, k, moved: false };
          svg.setPointerCapture(e.pointerId);
        }
        return;
      }
      // Modo Diagnóstico: el borne recibe la punta del multímetro.
      if (term && window.JwsimDiag?.onTerm?.(term.dataset.term)) {
        e.preventDefault();
        return;
      }
      if (wireEl && window.JwsimDiag?.onWire?.(Number(wireEl.dataset.wire))) {
        e.preventDefault();
        return;
      }
      if (term) {
        e.preventDefault();
        if (S.running) return;
        if (S.wiring) {
          addWire(S.wiring.from, term.dataset.term);
          cancelWiring();
        } else {
          // Clic en un borne y clic en otro, o arrastrar de uno a otro.
          S.wiring = { from: term.dataset.term, pressed: true };
        }
        return;
      }
      // Clic en un equipo o un cable: corta el cable en curso. En un lugar
      // vacío se decide al soltar (arrastrar mueve la vista y lo conserva).
      if (actEl || devEl || wireEl || cableEl) cancelWiring();
      // Pieza arrastrable (data-kind="drag" con data-drag, lineal o por tramos):
      // en marcha mueve la acción; detenida, fija el parámetro del mismo nombre.
      if (actEl?.dataset.kind === "drag" && devEl && actEl.dataset.drag) {
        e.preventDefault();
        const dev = devById(devEl.dataset.id);
        const spec = actEl.dataset.drag;
        const action = actEl.dataset.action;
        const cur = Number(
          (S.running ? out(dev.id).outputs?.[action] : undefined) ?? dev.params?.[action] ?? defaultsOf(dev.type)[action] ?? 0,
        );
        // En un bloque de planta el dibujo va corrido dentro del marco.
        const o0 = blocks().hosts.get(dev.id)?.plant ?? { x: 0, y: 0 };
        const local = (q) => (spec.startsWith("y") ? q.y - (dev.y ?? 0) - o0.y : q.x - (dev.x ?? 0) - o0.x);
        S.drag = { kind: "act", dev, action, spec, local, off: local(w) - window.JwsimSymbols.dragPos(spec, cur), last: cur, moved: false };
        svg.setPointerCapture(e.pointerId);
        return;
      }
      // Pantalla DWIN: el punto tocado, en píxeles de la pantalla del paquete.
      if (actEl?.dataset.kind === "dwin" && devEl && S.running) {
        e.preventDefault();
        const id = devEl.dataset.id;
        const r = actEl.getBoundingClientRect();
        const x = ((e.clientX - r.left) / r.width) * Number(actEl.dataset.w);
        const y = ((e.clientY - r.top) / r.height) * Number(actEl.dataset.h);
        const view = out(id).outputs?.pantalla?.[0];
        window.JwDwinScreen?.touch(actEl.dataset.file, view, x, y, (v) => act(id, "toque", v));
        return;
      }
      if (actEl && devEl && S.running) {
        e.preventDefault();
        const id = devEl.dataset.id;
        const kind = actEl.dataset.kind;
        const action = actEl.dataset.action;
        const cur = out(id).actions?.[action];
        if (kind === "momentary") {
          act(id, action, true);
          const up = () => {
            act(id, action, false);
            window.removeEventListener("pointerup", up);
          };
          window.addEventListener("pointerup", up);
        } else if (kind === "toggle") act(id, action, !cur);
        else if (kind === "cycle") {
          const opts = actEl.dataset.options.split(",").map(Number);
          const i = opts.indexOf(Number(cur ?? 0));
          act(id, action, opts[(i + 1) % opts.length]);
        }
        return;
      }
      // Grupo de un equipo en la bornera de un bloque de planta: lo elige
      // (inspector, fallas, parámetros) sin mover el bloque.
      const memEl = e.target.closest("[data-member]");
      if (memEl && devById(memEl.dataset.member)) {
        e.preventDefault();
        S.sel = { kind: "device", id: memEl.dataset.member };
        render();
        return;
      }
      if (devEl) {
        const dev = devById(devEl.dataset.id);
        const mod = e.ctrlKey || e.metaKey;
        if (mod) {
          const cur = selectedDeviceIds();
          if (cur.includes(dev.id)) {
            setSelectedDevices(cur.filter((id) => id !== dev.id));
            render();
            return;
          }
          setSelectedDevices([...cur, dev.id]);
        } else if (!isDeviceSelected(dev.id)) {
          S.sel = { kind: "device", id: dev.id };
        }
        const selIds = selectedDeviceIds();
        const CS = window.JwsimCylinderSensors;
        if (selIds.length > 1) {
          const items = selIds.map((id) => devById(id)).filter((d) => d && !d.locked).map((d) => ({ dev: d, x0: d.x ?? 0, y0: d.y ?? 0 }));
          if (!items.length || dev.locked) {
            render();
            return;
          }
          const selSet = new Set(items.map((it) => it.dev.id));
          const guestItems = [];
          const cylGuestItems = [];
          for (const { dev: d } of items) {
            for (const g of guestsOf(d.id)) {
              if (!selSet.has(g.id)) guestItems.push({ dev: g, host: d });
            }
            if (CS?.isValve(d)) {
              for (const s of CS.groupedSensorsForValve(S.spec.devices, d.id)) {
                if (!selSet.has(s.id)) cylGuestItems.push({ dev: s, x0: s.x ?? 0, y0: s.y ?? 0 });
              }
            }
          }
          const movingIds = new Set([...items.map((it) => it.dev.id), ...guestItems.map((it) => it.dev.id)]);
          S.drag = {
            kind: "devices",
            anchor: dev,
            ax0: dev.x ?? 0,
            ay0: dev.y ?? 0,
            dx: w.x - (dev.x ?? 0),
            dy: w.y - (dev.y ?? 0),
            items,
            guestItems,
            cylGuestItems,
            movingIds,
            collapseTo: mod ? null : dev.id,
            moved: false,
            snapshot: currentSnapshot(),
          };
        } else if (!dev.locked) {
          const cylGuests = CS?.isValve(dev)
            ? CS.groupedSensorsForValve(S.spec.devices, dev.id).map((s) => ({ dev: s, x0: s.x ?? 0, y0: s.y ?? 0 }))
            : [];
          const linkedValve = CS ? CS.linkedValveOf(S.spec.devices, dev) : null;
          const cylHome = linkedValve ? CS.sensorHome(S.spec.devices, dev, linkedValve) : null;
          const wasAtHome = !!cylHome && Math.hypot((dev.x ?? 0) - cylHome.x, (dev.y ?? 0) - cylHome.y) <= 40;
          S.drag = {
            kind: "device",
            dev,
            x0: dev.x ?? 0,
            y0: dev.y ?? 0,
            dx: w.x - (dev.x ?? 0),
            dy: w.y - (dev.y ?? 0),
            cylGuests,
            cylHome,
            wasAtHome,
            snapActive: false,
            snapGhostHtml: "",
            moved: false,
            snapshot: currentSnapshot(),
          };
        }
        if (S.drag) svg.setPointerCapture(e.pointerId);
        render();
        return;
      }
      if (cableEl) {
        S.sel = { kind: "cable", id: cableEl.dataset.cable };
        render();
        return;
      }
      if (wireEl) {
        const i = Number(wireEl.dataset.wire);
        // Clic sobre el cable ya seleccionado: agrega un punto de doblez ahí
        // (en la grilla) y empieza a arrastrarlo. Los hilos de un cable
        // multipolar y las referencias no tienen recorrido propio.
        if (S.sel?.kind === "wire" && S.sel.id === i && !S.running && S.routes?.[i]) {
          const snapshot = currentSnapshot();
          const k = insertVertex(i, { x: snap(w.x), y: snap(w.y) });
          S.drag = { kind: "vertex", i, k, moved: false, snapshot };
          svg.setPointerCapture(e.pointerId);
          renderWires();
          return;
        }
        S.sel = { kind: "wire", id: i };
        render();
        return;
      }
      // Lugar vacío: mover la vista. Con un cable en curso, la selección se
      // conserva (solo se suelta el cable si el clic no arrastra).
      if (!S.wiring) S.sel = null;
      S.drag = { kind: "pan", x: e.clientX - S.pan.x, y: e.clientY - S.pan.y, sx: e.clientX, sy: e.clientY, panned: false };
      svg.setPointerCapture(e.pointerId);
      render();
    });
    svg.addEventListener("pointermove", (e) => {
      const w = toWorld(e);
      if (S.pal.armed && !S.drag) showGhost(e);
      if (S.drag?.kind !== "pan") updateRubber(e);
      if (!S.drag) return;
      if (S.drag.kind === "act") {
        const d = S.drag;
        const v = Math.round(window.JwsimSymbols.dragValue(d.spec, d.local(w) - d.off) * 10) / 10;
        if (v === d.last) return;
        d.last = v;
        if (S.running) actLatest(d.dev.id, d.action, v);
        else {
          d.dev.params = { ...(d.dev.params ?? {}), [d.action]: v };
          d.changed = true;
          // La vista estática (analyze) se recalcula al soltar; mientras tanto
          // la pieza sigue al puntero.
          const sd = S.snap?.devices.find((x) => x.id === d.dev.id);
          if (sd?.outputs && d.action in sd.outputs) sd.outputs[d.action] = v;
          renderDevice(d.dev);
        }
        return;
      }
      if (S.drag.kind === "pan") {
        if (!S.drag.panned && Math.hypot(e.clientX - S.drag.sx, e.clientY - S.drag.sy) > 4) S.drag.panned = true;
        S.pan = { x: e.clientX - S.drag.x, y: e.clientY - S.drag.y };
        S.manualView = true;
        viewFast();
        // La punta del cable en curso sigue al puntero con la vista nueva.
        updateRubber(e);
      } else if (S.drag.kind === "vertex") {
        const wire = S.spec.wiring[S.drag.i];
        const p = [snap(w.x), snap(w.y)];
        const cur = wire.points[S.drag.k];
        if (cur[0] !== p[0] || cur[1] !== p[1]) {
          wire.points[S.drag.k] = p;
          S.drag.moved = true;
          renderWires();
        }
      } else if (S.drag.kind === "devices") {
        const ddx = snap(w.x - S.drag.dx) - S.drag.ax0;
        const ddy = snap(w.y - S.drag.dy) - S.drag.ay0;
        let any = false;
        for (const it of S.drag.items) {
          const nx = snap(it.x0 + ddx);
          const ny = snap(it.y0 + ddy);
          if (nx !== it.dev.x || ny !== it.dev.y) {
            it.dev.x = nx;
            it.dev.y = ny;
            renderDevice(it.dev);
            any = true;
          }
        }
        if (any) {
          S.drag.moved = true;
          for (const g of S.drag.guestItems) {
            Object.assign(g.dev, mountPos(g.dev, g.host));
            renderDevice(g.dev);
            raiseGuest(g.dev);
          }
          for (const cg of S.drag.cylGuestItems ?? []) {
            cg.dev.x = snap(cg.x0 + ddx);
            cg.dev.y = snap(cg.y0 + ddy);
            renderDevice(cg.dev);
          }
          for (const it of S.drag.items) if (it.dev.mount && S.drag.movingIds.has(it.dev.mount)) raiseGuest(it.dev);
          window.JwsimStateDiag?.onSceneDragMove?.(e.clientX, e.clientY, S.drag.anchor?.id);
          if (!S.wireFrame) {
            S.wireFrame = requestAnimationFrame(() => {
              S.wireFrame = 0;
              renderWires();
            });
          }
        }
      } else {
        let nx = snap(w.x - S.drag.dx);
        let ny = snap(w.y - S.drag.dy);
        window.JwsimStateDiag?.onSceneDragMove?.(e.clientX, e.clientY, S.drag.dev?.id);
        // Imán: cerca de su lugar bajo un anfitrión, el equipo se acopla.
        const tgt = mountRule(S.drag.dev) ? mountTarget(S.drag.dev, nx, ny) : null;
        if (tgt) ({ x: nx, y: ny } = tgt.p);
        S.drag.mountTo = tgt?.h.id ?? null;
        if (nx !== S.drag.dev.x || ny !== S.drag.dev.y) {
          S.drag.dev.x = nx;
          S.drag.dev.y = ny;
          S.drag.moved = true;
          renderDevice(S.drag.dev);
          if (S.drag.mountTo) raiseGuest(S.drag.dev);
          for (const g of guestsOf(S.drag.dev.id)) {
            Object.assign(g, mountPos(g, S.drag.dev));
            renderDevice(g);
            raiseGuest(g);
          }
          for (const cg of S.drag.cylGuests ?? []) {
            cg.dev.x = snap(cg.x0 + (nx - S.drag.x0));
            cg.dev.y = snap(cg.y0 + (ny - S.drag.y0));
            renderDevice(cg.dev);
          }
          if (S.drag.cylHome) {
            const CS = window.JwsimCylinderSensors;
            const snapNow = Math.hypot(nx - S.drag.cylHome.x, ny - S.drag.cylHome.y) <= (CS?.GROUP_SNAP_RADIUS ?? 100);
            S.drag.snapActive = snapNow;
            if (snapNow && (nx !== S.drag.cylHome.x || ny !== S.drag.cylHome.y)) {
              const sym = symbolFor(S.drag.dev);
              S.drag.snapGhostHtml = `<rect x="${S.drag.cylHome.x}" y="${S.drag.cylHome.y}" width="${sym.w}" height="${sym.h}" rx="4" fill="rgba(59,130,246,0.10)" stroke="#60a5fa" stroke-width="1.5" stroke-dasharray="6 4"/>`;
            } else {
              S.drag.snapGhostHtml = "";
            }
          }
          // Un trazado por cuadro como máximo.
          if (!S.wireFrame) {
            S.wireFrame = requestAnimationFrame(() => {
              S.wireFrame = 0;
              renderWires();
            });
          }
        }
      }
    });
    svg.addEventListener("pointerup", (e) => {
      // Cable arrastrado desde un borne: al soltar sobre otro, se conecta; al
      // soltar sobre el mismo, sigue como clic (el siguiente clic lo termina).
      if (S.wiring?.pressed && e.button === 0) {
        S.wiring.pressed = false;
        const over = document.elementFromPoint(e.clientX, e.clientY)?.closest?.(".term");
        if (over && over.dataset.term !== S.wiring.from) {
          addWire(S.wiring.from, over.dataset.term);
          cancelWiring();
        }
        return;
      }
      // Mover la vista: un clic sin arrastrar (cualquier botón) suelta el cable
      // en curso; si hubo arrastre, el cable sigue.
      if (S.drag?.kind === "pan") {
        const clicked = !S.drag.panned;
        S.drag = null;
        commitView();
        if (clicked) cancelWiring();
        return;
      }
      if (S.drag?.kind === "act") {
        const changedParam = S.drag.changed;
        S.drag = null;
        if (changedParam) changed();
        return;
      }
      const moved = S.drag?.moved;
      const snapshot = S.drag?.snapshot;
      let didMove = moved;
      const dragDevId = (S.drag?.dev ?? S.drag?.anchor)?.id;
      const droppedOnDiag = moved && dragDevId && window.JwsimStateDiag?.onSceneDragDrop?.(e.clientX, e.clientY, dragDevId);
      if (droppedOnDiag) {
        if (S.drag.kind === "device") {
          S.drag.dev.x = S.drag.x0;
          S.drag.dev.y = S.drag.y0;
          renderDevice(S.drag.dev);
          for (const g of guestsOf(S.drag.dev.id)) {
            Object.assign(g, mountPos(g, S.drag.dev));
            renderDevice(g);
          }
          for (const cg of S.drag.cylGuests ?? []) {
            cg.dev.x = cg.x0;
            cg.dev.y = cg.y0;
            renderDevice(cg.dev);
          }
        } else if (S.drag.kind === "devices") {
          for (const it of S.drag.items) {
            it.dev.x = it.x0;
            it.dev.y = it.y0;
            renderDevice(it.dev);
          }
          for (const g of S.drag.guestItems) {
            Object.assign(g.dev, mountPos(g.dev, g.host));
            renderDevice(g.dev);
          }
          for (const cg of S.drag.cylGuestItems ?? []) {
            cg.dev.x = cg.x0;
            cg.dev.y = cg.y0;
            renderDevice(cg.dev);
          }
        }
        didMove = false;
      } else if (moved && S.drag.kind === "device" && S.drag.cylHome && S.drag.snapActive) {
        const dev = S.drag.dev;
        dev.x = S.drag.cylHome.x;
        dev.y = S.drag.cylHome.y;
        renderDevice(dev);
        if (S.drag.wasAtHome && dev.x === S.drag.x0 && dev.y === S.drag.y0) didMove = false;
      }
      if (didMove && S.drag.kind === "device" && mountRule(S.drag.dev)) {
        const dev = S.drag.dev;
        const was = dev.mount;
        if (S.drag.mountTo) dev.mount = S.drag.mountTo;
        else delete dev.mount;
        if (was !== dev.mount) changed();
      }
      if (didMove && S.drag.kind === "devices") {
        let detached = false;
        for (const it of S.drag.items) {
          if (it.dev.mount && !S.drag.movingIds.has(it.dev.mount)) {
            delete it.dev.mount;
            detached = true;
          }
        }
        if (detached) changed();
      }
      const collapseTo = !moved && S.drag?.kind === "devices" ? S.drag.collapseTo : null;
      if (didMove) S.dirty = true;
      S.drag = null;
      if (collapseTo) {
        S.sel = { kind: "device", id: collapseTo };
        render();
      }
      if (didMove && snapshot) {
        S.undoStack.push(snapshot);
        if (S.undoStack.length > 50) S.undoStack.shift();
        S.redoStack.length = 0;
        updateUndoRedoButtons();
      }
      // Al soltar, todos los cables se vuelven a trazar con la escena nueva.
      if (moved) {
        S.routeKey = null;
        renderWires();
      }
    });
    svg.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const r = svgRect();
        const mx = e.clientX - r.left;
        const my = e.clientY - r.top;
        const z = Math.min(3, Math.max(0.2, S.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
        S.pan = { x: mx - ((mx - S.pan.x) * z) / S.zoom, y: my - ((my - S.pan.y) * z) / S.zoom };
        S.zoom = z;
        S.manualView = true;
        viewFast();
        updateRubber(e);
      },
      { passive: false },
    );
    window.addEventListener("keydown", (e) => {
      if (S.view !== "scene" || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName ?? "")) return;
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && !e.shiftKey && (e.key === "z" || e.key === "Z")) {
        e.preventDefault();
        undo();
      } else if ((ctrl && (e.key === "y" || e.key === "Y")) || (ctrl && e.shiftKey && (e.key === "z" || e.key === "Z"))) {
        e.preventDefault();
        redo();
      } else if (ctrl && (e.key === "c" || e.key === "C")) {
        e.preventDefault();
        copy();
      } else if (ctrl && (e.key === "g" || e.key === "G")) {
        e.preventDefault();
        if (e.shiftKey) {
          const id = S.sel?.kind === "cable" ? S.sel.id : S.sel?.kind === "wire" ? S.spec.wiring[S.sel.id]?.cable : null;
          if (id) ungroupCable(id);
        } else if (S.sel?.kind === "wire") {
          groupWires(groupCandidates(S.sel.id).filter((j) => j === S.sel.id || !S.groupExclude?.has(j)));
        }
      } else if (ctrl && (e.key === "x" || e.key === "X")) {
        e.preventDefault();
        cut();
      } else if (ctrl && (e.key === "v" || e.key === "V")) {
        e.preventDefault();
        paste();
      } else if (ctrl && (e.key === "d" || e.key === "D")) {
        e.preventDefault();
        duplicate();
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        removeSelected();
      } else if (e.key === "Escape" && S.pal.armed) {
        disarmPart();
      } else if (e.key === "Escape" && S.wiring) {
        S.wiring = null;
        $("scene-rubber").setAttribute("d", "");
      }
    });
    // Edición ▸ Cortar (y Ctrl+X si lo atiende el menú).
    window.addEventListener("cut", (e) => {
      if (S.view !== "scene" || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName ?? "")) return;
      if (S.sel && S.sel.kind !== "devices") {
        cut();
        e.preventDefault();
      }
    });
    window.addEventListener("copy", (e) => {
      if (S.view !== "scene" || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName ?? "")) return;
      if (S.sel?.kind === "device") {
        copy();
        e.preventDefault();
      }
    });
    window.addEventListener("paste", (e) => {
      if (S.view !== "scene" || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName ?? "")) return;
      if (S.clipboard) {
        paste();
        e.preventDefault();
      }
    });
    // Cables multipolares y referencias.
    $("scene-inspector").addEventListener("change", (e) => {
      const el = e.target;
      if (el.dataset.groupWire !== undefined) {
        const j = Number(el.dataset.groupWire);
        if (el.checked) S.groupExclude.delete(j);
        else S.groupExclude.add(j);
      } else if (el.id === "scene-wire-sec" && S.sel?.kind === "wire" && !S.running) {
        pushHistory();
        const w = S.spec.wiring[S.sel.id];
        if (Number(el.value) > 0) w.seccion = Number(el.value);
        else delete w.seccion;
        changed();
        render();
      } else if (el.id === "scene-wire-ref" && S.sel?.kind === "wire") setRef(S.spec.wiring[S.sel.id], el.checked);
      else if (el.id === "scene-cable-ref" && S.sel?.kind === "cable") setRef(cableById(S.sel.id), el.checked);
      else if (el.dataset.cableField === "label" && S.sel?.kind === "cable") {
        const c = cableById(S.sel.id);
        if (!c || S.running) return;
        pushHistory();
        const v = el.value.trim();
        if (v) c.label = v;
        else delete c.label;
        changed();
      }
    });
    $("scene-inspector").addEventListener("click", (e) => {
      if (e.target.closest("#scene-cable-group") && S.sel?.kind === "wire") {
        groupWires(groupCandidates(S.sel.id).filter((j) => j === S.sel.id || !S.groupExclude?.has(j)));
        return;
      }
      const act = e.target.closest("[data-cable-act]");
      if (act) {
        const a = act.dataset.cableAct;
        if (a === "show") S.sel = { kind: "cable", id: act.dataset.cable };
        else if (a === "leave" && S.sel?.kind === "wire") return leaveCable(S.sel.id);
        else if (a === "ungroup" && S.sel?.kind === "cable") return ungroupCable(S.sel.id);
        render();
        return;
      }
      const row = e.target.closest("[data-select-wire]");
      if (row) {
        S.sel = { kind: "wire", id: Number(row.dataset.selectWire) };
        render();
      }
    });
    $("scene-inspector").addEventListener("change", (e) => {
      const el = e.target;
      if (el.dataset.devRename !== undefined && S.sel?.kind === "device") {
        const dev = devById(S.sel.id);
        if (!dev || S.running || dev.locked) return;
        const res = renameDevice(dev, el.value);
        if (!res.ok) {
          const err = $("cyl-id-err");
          if (err) {
            err.textContent = res.error;
            err.hidden = false;
          }
          el.value = dev.id;
        }
        return;
      }
      const id = el.dataset.param;
      if (!id || S.sel?.kind !== "device") return;
      const dev = devById(S.sel.id);
      if (dev?.locked) return;
      if (id === "label") {
        const v = String(el.value ?? "").trim();
        pushHistory();
        const nextP = { ...(dev.params ?? {}) };
        if (v) nextP.label = v;
        else delete nextP.label;
        dev.params = nextP;
        S.keepPane = true;
        changed();
        return;
      }
      const p = S.defs.get(dev.type).parameters.find((x) => x.id === id);
      if (!p) return;
      setParam(dev, id, p.type === "boolean" ? el.checked : p.type === "number" ? Number(el.value) : el.value);
    });
    $("scene-inspector").addEventListener("click", (e) => {
      const bt = e.target.closest("[data-block-toggle]");
      if (bt && !S.running) {
        const d = devById(bt.dataset.blockToggle);
        if (d) {
          pushHistory();
          if (d.loose) delete d.loose;
          else d.loose = true;
          // Sueltos: cada equipo vuelve al lugar que tenía guardado.
          S.fitted = false;
          changed();
        }
        return;
      }
      const un = e.target.closest("[data-unlock]");
      if (un && !un.disabled) {
        Scene.setLocked("device", un.dataset.unlock, false);
        return;
      }
      const b = e.target.closest("[data-preset]");
      if (!b || b.disabled || S.sel?.kind !== "device") return;
      const dev = devById(S.sel.id);
      if (dev?.locked) return;
      const def = S.defs.get(dev.type);
      const pr = def.presets?.find((x) => x.id === b.dataset.preset);
      if (pr) applyPreset(dev, def, pr);
    });
    $("scene-inspector").addEventListener(
      "toggle",
      (e) => {
        const d = e.target;
        if (!d.classList?.contains("insp-group")) return;
        // Ajustes y Funcionamiento empiezan abiertos: se recuerda que se cerraron.
        const k = d.dataset.group;
        if (k === "__ajustes" || k === "__func") {
          if (d.open) S.openGroups.delete(`!${k}`);
          else S.openGroups.add(`!${k}`);
        } else if (d.open) S.openGroups.add(k);
        else S.openGroups.delete(k);
      },
      true,
    );
    // Pantalla DWIN: «Elegir…» abre el explorador para el paquete de pantalla.
    $("scene-inspector").addEventListener("click", async (e) => {
      const b = e.target.closest("[data-dwin-pick]");
      if (!b || b.disabled || S.sel?.kind !== "device") return;
      const dev = devById(S.sel.id);
      if (!dev || dev.locked || !window.jwsim?.dwinPickPackage) return;
      const id = b.dataset.dwinPick;
      const cur = dev.params?.[id] ?? "";
      const file = await window.jwsim.dwinPickPackage(cur || null, window.JwsimProjectFile?.() ?? null);
      if (!file || file === cur) return;
      window.JwDwinScreen?.reload(file);
      setParam(dev, id, file);
    });
    // Volver un parámetro a su valor por defecto; acoplar y separar.
    $("scene-inspector").addEventListener("click", (e) => {
      const r = e.target.closest("[data-reset],[data-mount],[data-unmount]");
      if (!r || r.disabled || S.sel?.kind !== "device") return;
      const dev = devById(S.sel.id);
      if (r.dataset.reset) {
        const p = S.defs.get(dev.type)?.parameters.find((x) => x.id === r.dataset.reset);
        if (p) setParam(dev, p.id, p.default);
        return;
      }
      pushHistory();
      if (r.dataset.mount) {
        dev.mount = r.dataset.mount;
      } else {
        const g = devById(r.dataset.unmount);
        const h = g && devById(g.mount);
        delete g.mount;
        // Suelto, a la derecha de su contactor.
        if (h) Object.assign(g, { x: (h.x ?? 0) + symbolFor(h).w + 80, y: h.y ?? 0 });
      }
      S.routeKey = null;
      changed();
    });
    // Selectores gráficos de parámetros (bornera del motor trifásico).
    $("scene-inspector").addEventListener("click", (e) => {
      const b = e.target.closest("[data-setparam]");
      if (!b || b.disabled || S.sel?.kind !== "device") return;
      setParam(devById(S.sel.id), b.dataset.setparam, b.dataset.value);
    });
    // Configurador de finales de carrera/sensores desde la ficha del cilindro.
    const syncSensorVersions = () => {
      for (const d of S.spec.devices) {
        const v = S.defs.get(d.type)?.version;
        if (v && !d.version) d.version = v;
      }
    };
    const showCylErr = (msg) => {
      const el = $("cyl-fc-err");
      if (!el) return;
      el.textContent = msg || "";
      el.hidden = !msg;
    };
    const runCylMutation = (fn) => {
      pushHistory();
      const res = fn();
      if (res && res.ok === false) {
        S.undoStack.pop();
        updateUndoRedoButtons();
        showCylErr(res.error);
        return false;
      }
      syncSensorVersions();
      S.keepPane = true;
      S.routeKey = null;
      changed();
      return true;
    };
    $("scene-inspector").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-cyl-pair],[data-cyl-add],[data-cyl-del]");
      const CS = window.JwsimCylinderSensors;
      if (!btn || btn.disabled || S.running || !CS || S.sel?.kind !== "device") return;
      const dev = devById(S.sel.id);
      if (!dev) return;
      const kind = $("cyl-fc-default-kind")?.value || S.cylSensorKind || "compacto";
      S.cylSensorKind = kind;
      runCylMutation(() => {
        if (btn.dataset.cylPair) {
          CS.addStandardPair(S.spec, btn.dataset.cylPair, kind);
          return CS.applyKindToValve(S.spec, btn.dataset.cylPair, kind);
        }
        if (btn.dataset.cylAdd) CS.addMark(S.spec, btn.dataset.cylAdd, { kind });
        else if (btn.dataset.cylDel) CS.removeSensor(S.spec, btn.dataset.cylDel);
        return { ok: true };
      });
    });
    $("scene-inspector").addEventListener("change", (e) => {
      const CS = window.JwsimCylinderSensors;
      if (e.target.id === "cyl-fc-default-kind") {
        const kind = e.target.value;
        S.cylSensorKind = kind;
        const dev = S.sel?.kind === "device" ? devById(S.sel.id) : null;
        if (CS && !S.running && dev && CS.isValve(dev)) {
          const linked = CS.sensorsForValve(S.spec.devices, dev.id);
          if (linked.some((s) => s.kind !== kind)) runCylMutation(() => CS.applyKindToValve(S.spec, dev.id, kind));
        }
        return;
      }
      if (!CS || S.running || S.sel?.kind !== "device") return;
      const dev = devById(S.sel.id);
      if (!dev || !CS.isValve(dev)) return;
      const t = e.target;
      let sensorId = null;
      let patch = null;
      if (t.dataset.cylRename) {
        sensorId = t.dataset.cylRename;
        patch = { id: t.value };
      } else if (t.dataset.cylPos) {
        sensorId = t.dataset.cylPos;
        const pos = Number(t.value);
        if (!Number.isFinite(pos)) {
          renderSide();
          return;
        }
        patch = { pos };
      } else if (t.dataset.cylKind) {
        sensorId = t.dataset.cylKind;
        patch = { kind: t.value };
      }
      if (!sensorId || !patch) return;
      if (!runCylMutation(() => CS.updateSensorConfig(S.spec, dev.id, sensorId, patch)) && t.dataset.cylRename) {
        t.value = sensorId;
      }
    });
    // Fallas (G9): en marcha el inspector se redibuja con cada instantánea;
    // con pointerdown el botón responde aunque se reemplace antes de soltar.
    $("scene-inspector").addEventListener("pointerdown", (e) => {
      const tb = e.target.closest("[data-touch]");
      if (tb && S.running) {
        e.preventDefault();
        api.sceneTouch(tb.dataset.touch);
        return;
      }
      const fb = e.target.closest("[data-fault]");
      if (!fb || !S.running || fb.disabled) return;
      e.preventDefault();
      const f = JSON.parse(fb.dataset.fault);
      const key = f.kind === "open" ? `open:${f.wire.split(" ").sort().join(" ")}` : `${f.kind}:${f.device}`;
      if (fb.dataset.on === "1") api.sceneClearFault(key);
      else api.sceneInject(f);
    });
    $("scene-inspector").addEventListener("click", (e) => {
      if (e.target.id === "scene-wire-auto" && S.sel?.kind === "wire") {
        pushHistory();
        delete S.spec.wiring[S.sel.id].points;
        changed();
      }
      const sw = e.target.closest(".swatch");
      if (sw && S.sel?.kind === "wire") {
        pushHistory();
        const w = S.spec.wiring[S.sel.id];
        if (sw.dataset.color) w.color = sw.dataset.color;
        else delete w.color;
        changed();
      }
    });
    $("scene-diag").addEventListener("click", (e) => {
      const d = e.target.closest("li")?.dataset.dev;
      if (d && devById(d)) {
        S.sel = { kind: "device", id: d };
        render();
      }
    });
  }

  function fit() {
    const box = svgRect();
    if (!S.spec.devices.length || !box.width) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    // Margen para los cables que pasan por encima y por debajo de los equipos
    // y, si hay referencias, para sus rótulos («→ destino»).
    const refs = S.spec.wiring.some((w) => w.ref) || cablesOf().some((c) => c.ref) ? 60 : 0;
    for (const d of S.spec.devices) {
      if (isBlockMember(d.id)) continue;
      const s = symbolFor(d);
      x0 = Math.min(x0, d.x ?? 0);
      y0 = Math.min(y0, (d.y ?? 0) - 70 - refs);
      x1 = Math.max(x1, (d.x ?? 0) + s.w);
      y1 = Math.max(y1, (d.y ?? 0) + s.h + 60 + refs);
    }
    // Los cables trazados pueden salir más allá de ese margen: se suma su caja real.
    try {
      const wb = /** @type {SVGGraphicsElement} */ (/** @type {unknown} */ ($("scene-wires"))).getBBox();
      if (wb.width || wb.height) {
        x0 = Math.min(x0, wb.x - 10);
        y0 = Math.min(y0, wb.y - 10);
        x1 = Math.max(x1, wb.x + wb.width + 10);
        y1 = Math.max(y1, wb.y + wb.height + 10);
      }
    } catch {
      /* sin caja (vista oculta): basta con los equipos */
    }
    // En media pantalla los paneles laterales flotan sobre el lienzo: se
    // encuadra en la parte que queda a la vista, no debajo de ellos.
    const cover = (id, side) => {
      const el = $(id);
      if (!el || !el.offsetParent || getComputedStyle(el).position !== "absolute") return 0;
      const r = el.getBoundingClientRect();
      return side === "left" ? Math.max(0, Math.min(box.width, r.right - box.left)) : Math.max(0, Math.min(box.width, box.right - r.left));
    };
    const offL = cover("scene-left", "left"), offR = cover("scene-side", "right");
    const w = Math.max(120, box.width - offL - offR);
    S.zoom = Math.min(2, Math.max(0.2, Math.min((w - 40) / (x1 - x0), (box.height - 40) / (y1 - y0))));
    // Centrado a lo ancho y a lo alto: al entrar, el esquema entero a la vista.
    S.pan = { x: offL + Math.max(20, (w - (x1 - x0) * S.zoom) / 2) - x0 * S.zoom, y: Math.max(20, (box.height - (y1 - y0) * S.zoom) / 2) - y0 * S.zoom };
    S.manualView = false;
    render();
  }

  // ------------------------------------------------------------ paleta (como Fritzing)
  // Pestaña «Agregar»: miniaturas por categoría, con búsqueda. Pasar el
  // puntero o un clic muestra la ficha del equipo debajo; al salir el puntero
  // queda la del último clic. Doble clic lo elige: se escoge el modelo y se
  // coloca con un clic en el esquema (Mayús: sigue elegido para poner otro),
  // o se arrastra al esquema. Esc lo suelta.
  const DND = "application/x-jwsim-device";
  const EMPTY_STATE = () => ({ outputs: {}, contacts: {}, actions: {}, damaged: [], id: "", wired: [] });
  let thumbSeq = 0;
  function thumbSvg(type, params = {}) {
    const sym = symbolFor({ type, params });
    const p = { ...defaultsOf(type), ...params };
    // Ids propios en cada copia: las plantillas traen degradados (url(#…)) y
    // un id repetido apuntaría al de otra copia, quizá oculta.
    const pre = `th${++thumbSeq}-`;
    const body = window.JwsimSymbols.draw(type, sym.lay, EMPTY_STATE(), p, S.defs.get(type))
      .replace(/\bid="([^"]+)"/g, `id="${pre}$1"`)
      .replace(/url\(#([^)]+)\)/g, `url(#${pre}$1)`)
      .replace(/href="#([^"]+)"/g, `href="#${pre}$1"`);
    return `<svg viewBox="-6 -6 ${sym.w + 12} ${sym.h + 12}" preserveAspectRatio="xMidYMid meet" aria-hidden="true"><g class="dev">${body}</g></svg>`;
  }

  // Parámetros que cambian el dibujo: los que eligen una plantilla propia
  // (<tipo>__<valor>.svg, p. ej. el modelo de la fuente), el color y los
  // marcados como modelo en la definición (design: true, p. ej. la forma del tanque).
  const slugOf = (v) => String(v).toLowerCase().replace(/[^a-z0-9]/g, "");
  function designParams(def) {
    return (def?.parameters ?? []).filter(
      (p) =>
        p.type === "enum" &&
        !p.group &&
        p.options.length <= 8 &&
        (p.design || p.id === "color" || p.options.some((o) => window.JwsimSymbols.templates.has(`${def.type}__${slugOf(o)}`))),
    );
  }

  // Ficha del equipo, por secciones como el Inspector de Fritzing: nombre,
  // vista previa, Modelo (se escoge con un clic), Propiedades, Descripción y
  // Conexiones (bornes).
  function renderPartInfo() {
    const box = $("scene-part-info");
    const pal = S.pal;
    const type = pal.hover ?? pal.pinned;
    const def = type && S.defs.get(type);
    for (const b of $("scene-add").querySelectorAll(".palette-item")) {
      b.classList.toggle("pinned", b.dataset.add === pal.pinned);
      b.classList.toggle("armed", b.dataset.add === pal.armed?.type);
    }
    $("scene-svg").classList.toggle("placing", !!pal.armed && !S.running);
    pal.shownRunning = S.running;
    if (!def) {
      box.innerHTML = `<p class="part-empty">Pase el puntero o haga clic en un equipo para ver su ficha. Doble clic para elegirlo y ponerlo en el esquema.</p>`;
      pal.shownType = null;
      return;
    }
    const armed = pal.armed?.type === type ? pal.armed : null;
    const params = paramsFor(type);
    const terms = def.terminals ?? [];
    const design = designParams(def);
    const sec = (title) => `<div class="part-sec">${esc(title)}</div>`;
    const row = (k, v) => `<tr><th>${esc(k)}</th><td>${v}</td></tr>`;
    let html =
      `<div class="part-name insp-title${armed ? " armed" : ""}">${esc(def.name)}${armed ? `<span class="part-state">elegido</span>` : ""}</div>` +
      `<div class="part-head"><div class="part-preview" draggable="true" data-drag-part="${esc(type)}" title="Arrastre al esquema">${thumbSvg(type, params)}</div>` +
      `<div class="part-meta"><span>${esc(def.type)}</span><span>v. ${esc(def.version)}</span>${def.installed ? "<span>instalado</span>" : ""}</div></div>`;
    if (S.running) html += `<p class="part-hint bad">Detenga la simulación para agregar equipos.</p>`;
    else if (armed) html += `<p class="part-hint">Clic en el esquema para ponerlo (con Mayús queda elegido para poner otro) o arrástrelo. Esc cancela.</p>`;
    else html += `<p class="part-hint muted">${design.length ? "Escoja un modelo o haga" : "Haga"} doble clic en la miniatura para elegirlo; también puede arrastrarlo al esquema.</p>`;
    if (design.length) {
      html += sec("Modelo");
      for (const p of design) {
        const cur = params[p.id] ?? p.default;
        if (design.length > 1) html += `<div class="part-sub">${esc(p.label ?? p.id)}</div>`;
        html += `<div class="model-pick">`;
        for (const o of p.options) {
          html +=
            `<button class="model-opt${o === cur ? " on" : ""}" data-type="${esc(type)}" data-model-param="${esc(p.id)}" data-value="${esc(o)}" title="${esc(`${p.label ?? p.id}: ${o}`)}">` +
            `${thumbSvg(type, { ...params, [p.id]: o })}<span>${esc(o)}</span></button>`;
        }
        html += `</div>`;
      }
    }
    // Propiedades: la familia y los valores con que llega (se cambian luego en
    // Propiedades del equipo puesto).
    const shown = def.parameters.filter((p) => !p.group && !design.includes(p) && p.type !== "string").slice(0, 8);
    html += sec("Propiedades") + `<table class="part-table">` + row("familia", esc(def.category));
    for (const p of design) html += row(p.label ?? p.id, esc(params[p.id] ?? p.default));
    for (const p of shown) html += row(p.label ?? p.id, `${esc(p.type === "boolean" ? (p.default ? "sí" : "no") : p.default)}${p.unit ? ` ${esc(p.unit)}` : ""}`);
    const groups = new Set(def.parameters.filter((p) => p.group).map((p) => p.group));
    if (groups.size) html += row("parámetros", `${def.parameters.length} en ${groups.size} grupos`);
    if (def.presets?.length) html += row("plantillas", esc(def.presets.map((pr) => pr.label).join(", ")));
    html += `</table>`;
    if (def.description) html += sec("Descripción") + `<p class="part-desc">${esc(def.description)}</p>`;
    if (terms.length) {
      html += sec(`Conexiones (${terms.length})`) + `<table class="part-table part-terms">`;
      for (const t of terms) html += row(t.id, esc(t.label && t.label !== t.id ? t.label : "—"));
      html += `</table>`;
    }
    box.innerHTML = html;
    // Otro equipo: la ficha empieza arriba (al escoger modelo se queda donde está).
    if (pal.shownType !== type) box.scrollTop = 0;
    pal.shownType = type;
  }

  // Divisor entre «Equipos» y la ficha: arrastrar cambia el alto de la ficha
  // (se recuerda); doble clic vuelve al de fábrica.
  const INFO_H_KEY = "jwsim.partsInfoHeight";
  function wirePartsSplitter() {
    const pane = document.querySelector(".parts-pane");
    const bar = $("parts-splitter");
    const clamp = (h) => Math.round(Math.max(120, Math.min(pane.clientHeight - 150, h)));
    const set = (h, save) => {
      if (h === null) pane.style.removeProperty("--info-h");
      else pane.style.setProperty("--info-h", `${h}px`);
      if (!save) return;
      try {
        if (h === null) localStorage.removeItem(INFO_H_KEY);
        else localStorage.setItem(INFO_H_KEY, String(h));
      } catch {}
    };
    let saved = null;
    try {
      saved = Number(localStorage.getItem(INFO_H_KEY)) || null;
    } catch {}
    if (saved) set(saved, false);
    bar.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      bar.setPointerCapture(e.pointerId);
      const y0 = e.clientY;
      const h0 = document.querySelector(".parts-inspector").getBoundingClientRect().height;
      bar.classList.add("dragging");
      const move = (ev) => set(clamp(h0 - (ev.clientY - y0)), false);
      const up = (ev) => {
        bar.removeEventListener("pointermove", move);
        bar.removeEventListener("pointerup", up);
        bar.classList.remove("dragging");
        set(clamp(h0 - (ev.clientY - y0)), true);
      };
      bar.addEventListener("pointermove", move);
      bar.addEventListener("pointerup", up);
    });
    bar.addEventListener("dblclick", () => set(null, true));
  }

  // Modelo con que se pone cada equipo: el último escogido en la ficha.
  const paramsFor = (type) => (S.pal.armed?.type === type ? S.pal.armed.params : (S.pal.choice[type] ?? {}));

  function armPart(type) {
    if (!S.defs.has(type)) return;
    S.pal.armed = { type, params: { ...(S.pal.choice[type] ?? {}) } };
    S.pal.pinned = type;
    if (S.wiring) {
      S.wiring = null;
      $("scene-rubber").setAttribute("d", "");
    }
    renderPartInfo();
  }

  function disarmPart() {
    if (!S.pal.armed) return;
    S.pal.armed = null;
    showGhost(null);
    renderPartInfo();
  }

  // Vista previa semitransparente que sigue al puntero mientras se coloca.
  function showGhost(e, type = S.pal.armed?.type, params = S.pal.armed?.params ?? {}) {
    const g = $("scene-ghost");
    if (!g) return; // la paleta aún no se armó
    if (!e || !type || S.running) {
      g.setAttribute("visibility", "hidden");
      return;
    }
    const key = JSON.stringify([type, params]);
    const sym = symbolFor({ type, params });
    if (g.dataset.key !== key) {
      g.innerHTML = `<g class="dev">${window.JwsimSymbols.draw(type, sym.lay, EMPTY_STATE(), { ...defaultsOf(type), ...params }, S.defs.get(type))}</g>`;
      g.dataset.key = key;
    }
    const w = toWorld(e);
    g.setAttribute("transform", `translate(${snap(w.x - sym.w / 2)} ${snap(w.y - sym.h / 2)})`);
    g.setAttribute("visibility", "visible");
  }

  // Pone el equipo con su centro bajo el puntero.
  function placePart(type, params, e) {
    if (S.running || !S.defs.has(type)) return null;
    const w = toWorld(e);
    const sym = symbolFor({ type, params });
    // Se queda en «Agregar»: las propiedades se ven al hacer clic en el equipo.
    S.keepPane = true;
    return addDevice(type, w.x - sym.w / 2, w.y - sym.h / 2, nextId(type), params);
  }

  function populatePalette() {
    const box = $("scene-add");
    const groups = new Map();
    for (const d of S.defs.values()) {
      if (d.type === "jwsim/jwplc-basic") continue;
      if (!groups.has(d.category)) groups.set(d.category, []);
      groups.get(d.category).push(d);
    }
    // Laboratorio virtual: módulos prearmados (lab-kits.js); un clic los pone.
    const kits = window.JwsimLab?.list?.() ?? [];
    const labHtml = kits.length
      ? `<div class="palette-cat" data-cat="Laboratorio"><i class="ctree-dot" style="background:#0ea5e9"></i>Laboratorio</div><div class="palette-grid palette-kits" data-cat="Laboratorio">` +
        kits
          .map(
            (k) =>
              `<button class="palette-kit" type="button" data-kit="${esc(k.kind)}" data-cat="Laboratorio" data-search="${esc(`${k.name} ${k.description} laboratorio módulo prearmado`.toLowerCase())}" title="${esc(`${k.name}: ${k.description}`)}">` +
              `<svg viewBox="0 0 60 44" width="60" height="44" aria-hidden="true"><rect x="2" y="2" width="56" height="40" rx="3" fill="#c9ced4" stroke="#5b6570"/><rect x="6" y="6" width="26" height="9" rx="1" fill="#3a4048"/>` +
              `<circle cx="42" cy="11" r="4" fill="#2fae4f"/><circle cx="52" cy="11" r="4" fill="#d8282d"/><circle cx="42" cy="22" r="4" fill="#2fae4f"/><circle cx="52" cy="22" r="4" fill="#d8282d"/>` +
              [0, 1, 2, 3, 4, 5].map((i) => `<circle cx="${8 + i * 5}" cy="28" r="1.8" fill="${i % 2 ? "#23272d" : "#d8282d"}"/><circle cx="${8 + i * 5}" cy="35" r="1.8" fill="${i % 2 ? "#23272d" : "#f2cf1d"}"/>`).join("") +
              `</svg><span>${esc(k.name)}</span></button>`,
          )
          .join("") +
        `</div>`
      : "";
    box.innerHTML = labHtml + [...groups]
      .map(
        ([cat, list]) =>
          `<div class="palette-cat" data-cat="${esc(cat)}"><i class="ctree-dot" style="background:${window.JwsimComponentIcons?.catColor?.(cat) ?? "#94a3b8"}"></i>${esc(cat)}</div><div class="palette-grid" data-cat="${esc(cat)}">` +
          list
            .map(
              (d) =>
                `<button class="palette-item" role="listitem" draggable="true" data-add="${esc(d.type)}" data-cat="${esc(cat)}" ` +
                `data-search="${esc(`${d.name} ${d.description} ${cat}`.toLowerCase())}" title="${esc(d.name)}" aria-label="${esc(d.name)}">` +
                `${thumbSvg(d.type)}${d.local ? `<span class="palette-badge dev" title="En desarrollo (carpeta enlazada)">dev</span>` : d.installed ? `<span class="palette-badge">+</span>` : ""}</button>`,
            )
            .join("") +
          `</div>`,
      )
      .join("");
    // Recargar (gestor de dispositivos) solo rehace las miniaturas: los
    // eventos se conectan una vez.
    if (box.dataset.wired) {
      $("scene-add-filter").dispatchEvent(new Event("input"));
      renderPartInfo();
      return;
    }
    box.dataset.wired = "1";
    box.addEventListener("click", (e) => {
      const k = e.target.closest?.(".palette-kit");
      if (!k) return;
      const r = insertKit(k.dataset.kit);
      if (r?.error) window.consoleWrite?.(`[jwsim] ${r.error}\n`, "fatal");
      else {
        window.consoleWrite?.(`[jwsim] Laboratorio: módulo «${window.JwsimLab.KITS[k.dataset.kit].name}» puesto. Cablee con cables banana en la Planta 3D (clic en un borne y en otro).\n`, "sys");
        window.JwsimTabs?.setSchem?.("iec");
      }
    });
    const itemOf = (e) => e.target.closest?.(".palette-item");
    box.addEventListener("pointerover", (e) => {
      const b = itemOf(e);
      if (!b || S.pal.hover === b.dataset.add) return;
      S.pal.hover = b.dataset.add;
      renderPartInfo();
    });
    box.addEventListener("pointerleave", () => {
      if (S.pal.hover === null) return;
      S.pal.hover = null;
      renderPartInfo();
    });
    box.addEventListener("click", (e) => {
      const b = itemOf(e);
      if (!b) return;
      S.pal.pinned = b.dataset.add;
      renderPartInfo();
    });
    box.addEventListener("dblclick", (e) => {
      const b = itemOf(e);
      if (b) armPart(b.dataset.add);
    });
    // Arrastrar una miniatura (o la vista previa de la ficha) al esquema.
    const dragStart = (e, type) => {
      S.pal.dragType = type;
      e.dataTransfer.setData(DND, type);
      e.dataTransfer.effectAllowed = "copy";
    };
    const dragEnd = () => {
      S.pal.dragType = null;
      showGhost(null);
    };
    box.addEventListener("dragstart", (e) => {
      const b = itemOf(e);
      if (b) dragStart(e, b.dataset.add);
    });
    box.addEventListener("dragend", dragEnd);
    const info = $("scene-part-info");
    info.addEventListener("dragstart", (e) => {
      const el = e.target.closest?.("[data-drag-part]");
      if (el) dragStart(e, el.dataset.dragPart);
    });
    info.addEventListener("dragend", dragEnd);
    // Escoger un modelo lo recuerda para ese equipo, lo deja elegido para
    // ponerlo y actualiza su miniatura.
    info.addEventListener("click", (e) => {
      const b = e.target.closest("[data-model-param]");
      if (!b) return;
      const type = b.dataset.type;
      S.pal.choice[type] = { ...paramsFor(type), [b.dataset.modelParam]: b.dataset.value };
      const tileEl = box.querySelector(`.palette-item[data-add="${CSS.escape(type)}"]`);
      const old = tileEl?.querySelector("svg");
      if (old) old.outerHTML = thumbSvg(type, S.pal.choice[type]);
      armPart(type);
    });
    const svg = $("scene-svg");
    const ghost = document.createElementNS(NS, "g");
    ghost.id = "scene-ghost";
    ghost.setAttribute("visibility", "hidden");
    $("scene-root").appendChild(ghost);
    svg.addEventListener("dragover", (e) => {
      if (!e.dataTransfer.types.includes(DND) || S.running) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      showGhost(e, S.pal.dragType, paramsFor(S.pal.dragType));
    });
    svg.addEventListener("dragleave", (e) => {
      if (!svg.contains(e.relatedTarget)) showGhost(null);
    });
    svg.addEventListener("drop", (e) => {
      const type = e.dataTransfer.getData(DND);
      if (!type) return;
      e.preventDefault();
      showGhost(null);
      const id = placePart(type, paramsFor(type), e);
      if (id && S.pal.armed?.type === type) disarmPart();
    });
    svg.addEventListener("pointerleave", () => showGhost(null));
    $("scene-add-filter").addEventListener("input", (e) => {
      const q = e.target.value.trim().toLowerCase();
      const shown = new Set();
      for (const b of box.querySelectorAll(".palette-item, .palette-kit")) {
        b.hidden = !!q && !b.dataset.search.includes(q);
        if (!b.hidden) shown.add(b.dataset.cat);
      }
      for (const c of box.querySelectorAll(".palette-cat, .palette-grid")) c.hidden = !shown.has(c.dataset.cat);
    });
    wirePartsSplitter();
    renderPartInfo();
  }

  // ------------------------------------------------------------ API para app.js
  function ensurePlc() {
    if (!S.spec.devices.some((d) => d.type === "jwsim/jwplc-basic")) S.spec.devices.unshift({ id: "plc", type: "jwsim/jwplc-basic", x: 0, y: 0 });
  }

  async function setView(view) {
    S.view = view;
    for (const b of document.querySelectorAll("#board-view .seg")) {
      const on = b.dataset.view === view;
      b.classList.toggle("active", on);
      b.setAttribute("aria-checked", String(on));
    }
    $("scene-view").hidden = view !== "scene";
    $("view3d").hidden = view !== "3d";
    document.querySelector(".plc").hidden = view !== "board";
    document.querySelector(".board-card").classList.toggle("scene-mode", view !== "board");
    window.JwsimTabs?.onView(view);
    window.Jwsim3D?.show(view === "3d");
    window.JwsimDiag?.onView?.(view);
    // scene3d.js es un módulo: si no carga (falta three.js en la instalación),
    // el aviso de «escena sin planta» engañaba; se dice qué pasa.
    if (view === "3d" && !window.Jwsim3D) {
      const msg = $("view3d-empty");
      msg.textContent = "La vista 3D no se pudo cargar: falta three.js en esta instalación (Ver > Herramientas de desarrollo > Consola muestra el archivo). Reinstale JWPLC Sim.";
      msg.hidden = false;
    }
    if (view === "3d" && !S.snap && !S.running) analyze();
    if (view === "scene") {
      await loadBoard();
      ensurePlc();
      render(true);
      if (!S.fitted) {
        S.fitted = true;
        fit();
        // Los paneles de teoría y reto y el trazado de los cables terminan de
        // acomodarse después: se vuelve a encuadrar mientras no se haya
        // movido la vista a mano.
        for (const ms of [60, 250, 700]) setTimeout(() => S.view === "scene" && !S.manualView && fit(), ms);
      }
      copyTft();
      if (!S.snap && !S.running) analyze();
    }
  }

  /**
   * Laboratorio virtual: pone en la escena un módulo prearmado (lab-kits.js)
   * con sus equipos, sus cables de fábrica y plant3d.lab. Reutiliza el PLC
   * del proyecto; un equipo con el mismo id y tipo también se reutiliza, y
   * uno con el mismo id y otro tipo impide ponerlo (se avisa).
   */
  function insertKit(kind, plcMod = null) {
    if (S.running) return { error: "Detenga la simulación para poner un módulo" };
    const lab0 = { kind, ...(plcMod ? { plc: plcMod } : {}) };
    const kit = window.JwsimLab?.compose?.(kind, lab0);
    if (!kit) return { error: `módulo desconocido: ${kind}` };
    if (S.spec.plant3d?.lab?.kind && S.spec.plant3d.lab.kind !== kind) return { error: "El proyecto ya tiene otro módulo de laboratorio" };
    const plc = S.spec.devices.find((d) => d.type === "jwsim/jwplc-basic");
    const idOf = (id) => (id === "plc" && plc ? plc.id : id);
    for (const k of kit.devices) {
      const cur = devById(idOf(k.id));
      if (cur && cur.type !== k.type) return { error: `Ya hay un ${cur.id} de otro tipo: cámbiele el nombre para poner el módulo` };
    }
    pushHistory();
    // Lugar en el esquema: una grilla a la derecha de lo que ya hay.
    let x0 = 0;
    for (const d of S.spec.devices) if (!isBlockMember(d.id)) x0 = Math.max(x0, (d.x ?? 0) + symbolFor(d).w);
    x0 = snap(x0 + 120);
    let cx = x0;
    let cy = 0;
    let rowH = 0;
    for (const k of kit.devices) {
      const id = idOf(k.id);
      if (devById(id)) continue;
      const sym = symbolFor({ type: k.type, params: k.params ?? {} });
      if (cx > x0 + 1400) {
        cx = x0;
        cy += rowH + 120;
        rowH = 0;
      }
      S.spec.devices.push({ id, type: k.type, ...(k.params ? { params: structuredClone(k.params) } : {}), x: cx, y: snap(cy) });
      cx = snap(cx + sym.w + 80);
      rowH = Math.max(rowH, sym.h);
    }
    const end = (e) => `${idOf(e.slice(0, e.indexOf(".")))}${e.slice(e.indexOf("."))}`;
    for (const w of kit.wiring) {
      const from = end(w.from);
      const to = end(w.to);
      if (S.spec.wiring.some((q) => (q.from === from && q.to === to) || (q.from === to && q.to === from))) continue;
      S.spec.wiring.push({ from, to, ...(w.color ? { color: w.color } : {}) });
    }
    S.spec.plant3d = { ...(S.spec.plant3d ?? {}), lab: { kind, ...(kit.plc ? { plc: kit.plc } : {}) } };
    S.fitted = false;
    changed();
    fit();
    return { ok: true };
  }
  /**
   * Laboratorio: cambia el módulo PLC de la mesa (JwsimLab.PLC_MODULES, o
   * «ninguno»: el banco se usa con sus relés). Se quitan los cables del PLC
   * anterior (los de fábrica y los banana) y se ponen los de fábrica del nuevo.
   */
  function setLabPlc(plcMod) {
    if (S.running) return { error: "Detenga la simulación para cambiar el módulo PLC" };
    const L = window.JwsimLab;
    const lab = S.spec.plant3d?.lab;
    if (!lab?.kind || !L?.plcOptions?.(lab.kind).some((o) => o.id === plcMod)) return { error: `módulo PLC desconocido: ${plcMod}` };
    const old = L.compose(lab.kind, lab);
    if (old.plc === plcMod) return { ok: true };
    const next = L.compose(lab.kind, { ...lab, plc: plcMod });
    const plc = S.spec.devices.find((d) => d.type === "jwsim/jwplc-basic");
    const idOf = (id) => (id === "plc" && plc ? plc.id : id);
    const end = (e) => `${idOf(e.slice(0, e.indexOf(".")))}${e.slice(e.indexOf("."))}`;
    pushHistory();
    // Fuera los cables del módulo anterior (el JWPLC queda en el esquema: es la placa del proyecto).
    const gone = new Set((old.module?.devices ?? []).map((d) => idOf(d.id)));
    S.spec.wiring = S.spec.wiring.filter((w) => !gone.has(w.from.slice(0, w.from.indexOf("."))) && !gone.has(w.to.slice(0, w.to.indexOf("."))));
    for (const k of next.module?.devices ?? []) {
      const id = idOf(k.id);
      if (devById(id)) continue;
      S.spec.devices.push({ id, type: k.type, ...(k.params ? { params: structuredClone(k.params) } : {}), x: 0, y: 0 });
    }
    for (const w of next.module?.wiring ?? []) {
      const from = end(w.from);
      const to = end(w.to);
      if (!S.spec.wiring.some((q) => (q.from === from && q.to === to) || (q.from === to && q.to === from))) S.spec.wiring.push({ from, to, ...(w.color ? { color: w.color } : {}) });
    }
    S.spec.plant3d = { ...S.spec.plant3d, lab: { ...lab, plc: plcMod } };
    if (S.sel?.kind === "wire") S.sel = null;
    changed();
    return { ok: true };
  }
  /**
   * Editor de bornes del laboratorio: lugar ({ x, y } en metros, en el plano
   * del borne) y rótulo propios de un borne banana, por su clave (JwsimLab.jackKey);
   * null lo devuelve al de fábrica. Se guarda en plant3d.lab.jacks.
   */
  function setLabJack(key, patch) {
    if (S.running) return { error: "Detenga la simulación para editar los bornes" };
    const lab = S.spec.plant3d?.lab;
    if (!lab?.kind) return { error: "El proyecto no tiene un módulo de laboratorio" };
    const jacks = { ...(lab.jacks ?? {}) };
    if (patch === null) delete jacks[key];
    else {
      const cur = { ...(jacks[key] ?? {}) };
      for (const k of ["x", "y"]) if (Number.isFinite(patch?.[k])) cur[k] = Math.round(patch[k] * 1000) / 1000;
      if (typeof patch?.short === "string") {
        if (patch.short.trim()) cur.short = patch.short.trim().slice(0, 12);
        else delete cur.short;
      }
      jacks[key] = cur;
    }
    pushHistory();
    S.spec.plant3d = { ...S.spec.plant3d, lab: { ...lab, ...(Object.keys(jacks).length ? { jacks } : { jacks: undefined }) } };
    if (!Object.keys(jacks).length) delete S.spec.plant3d.lab.jacks;
    changed();
    return { ok: true };
  }
  /** Quita el cable entre dos bornes (en cualquier sentido). */
  function removeWireBetween(a, b) {
    if (S.running) return false;
    const i = S.spec.wiring.findIndex((w) => (w.from === a && w.to === b) || (w.from === b && w.to === a));
    if (i < 0) return false;
    pushHistory();
    S.spec.wiring.splice(i, 1);
    if (S.sel?.kind === "wire") S.sel = null;
    changed();
    return true;
  }

  const Scene = {
    // Laboratorio virtual: cables banana tendidos en la Planta 3D y módulos prearmados.
    addWire: (a, b, color = null, opts = null) => {
      if (S.running) return false;
      // El esquema IEC abrirá la hoja de este cable (no la del circuito de 230 VAC).
      // (sin la fuente, la red ni el PLC: están en varias hojas).
      const ids = [a, b].map((e) => e.slice(0, e.indexOf(".")));
      const own = ids.filter((id) => !/\/(power-24vdc|power-230vac|power-3ph|jwplc-basic)$/.test(devById(id)?.type ?? ""));
      window.JwsimIec?.focusDevs?.(own.length ? own : ids);
      return addWire(a, b, color, opts?.lab ?? null);
    },
    removeWire: (a, b) => removeWireBetween(a, b),
    insertKit: (kind, plcMod) => insertKit(kind, plcMod),
    setLabPlc: (plcMod) => setLabPlc(plcMod),
    setLabJack: (key, patch) => setLabJack(key, patch),
    /** Laboratorio de la escena: { kind, plc } o null. */
    lab: () => (S.spec.plant3d?.lab ? { ...S.spec.plant3d.lab } : null),
    // Escena del proyecto (campo "scene" del .jwsim).
    load(sc, { preserveView = false } = {}) {
      S.spec = { devices: structuredClone(sc?.devices ?? []), wiring: structuredClone(sc?.wiring ?? []), cables: structuredClone(sc?.cables ?? []), ...(sc?.plant3d ? { plant3d: structuredClone(sc.plant3d) } : {}), ...(sc?.bom ? { bom: structuredClone(sc.bom) } : {}) };
      normalizeCables();
      S.dirty = false;
      S.undoStack = [];
      S.redoStack = [];
      updateUndoRedoButtons();
      // Bornes renombrados (igual que migrateScene de scene/scene.mjs): la fuente
      // de 24 VDC 1.x tenía L+/M; desde la 2.0, +V1 +V2 −V1 −V2.
      const ren = { "L+": "+V1", M: "-V1" };
      const ps = new Set(S.spec.devices.filter((d) => d.type === "jwsim/power-24vdc").map((d) => d.id));
      const fix = (e) => {
        const i = e.indexOf(".");
        return ps.has(e.slice(0, i)) && ren[e.slice(i + 1)] ? `${e.slice(0, i)}.${ren[e.slice(i + 1)]}` : e;
      };
      for (const w of S.spec.wiring) [w.from, w.to] = [fix(w.from), fix(w.to)];
      // Laboratorio: los relés del banco pasaron de 2 a 4 contactos conmutados
      // (jwsim/relay → jwsim/relay-4, mismos bornes y más): se actualizan.
      const kitL = S.spec.plant3d?.lab ? window.JwsimLab?.compose?.(S.spec.plant3d.lab.kind, S.spec.plant3d.lab) : null;
      for (const k of kitL?.devices ?? []) {
        const d = devById(k.id);
        if (d?.type === "jwsim/relay" && k.type === "jwsim/relay-4") d.type = k.type;
      }
      // Cables que el banco ya no trae de fábrica (los cablea el alumno): solo
      // si están todos (un proyecto guardado antes del cambio); así no se
      // tocan los que el alumno tendió igual a uno de ellos.
      const sig = (w) => `${w.from}|${w.to}|${w.color}`;
      const retired = new Set((kitL?.retiredWiring ?? []).map(sig));
      const has = new Set(S.spec.wiring.filter((w) => !w.lab).map(sig));
      if (retired.size && [...retired].every((k) => has.has(k))) S.spec.wiring = S.spec.wiring.filter((w) => w.lab || !retired.has(sig(w)));
      // Fusibles (2026-12-04): un proyecto sin ellos los recibe con sus cables
      // de fábrica, y lo que iba a la barra +24 V pasa a la salida de F1.
      const fm = kitL?.fuseMigration;
      if (fm && !devById(fm.marker)) {
        const pair = (w) => [w.from, w.to].sort().join("|");
        let cx = 0;
        for (const d of S.spec.devices) if (!isBlockMember(d.id)) cx = Math.max(cx, (d.x ?? 0) + symbolFor(d).w);
        cx = snap(cx + 120);
        for (const k of kitL.devices) {
          if (devById(k.id)) continue;
          S.spec.devices.push({ id: k.id, type: k.type, ...(k.params ? { params: structuredClone(k.params) } : {}), x: cx, y: 0 });
          cx = snap(cx + symbolFor({ type: k.type, params: k.params ?? {} }).w + 80);
        }
        const drop = new Set(fm.drop.map(pair));
        const factory = new Set(kitL.wiring.map(pair));
        S.spec.wiring = S.spec.wiring.filter((w) => !drop.has(pair(w)));
        for (const w of S.spec.wiring) {
          if (factory.has(pair(w))) continue;
          for (const k of ["from", "to"]) if (fm.ends[w[k]]) w[k] = fm.ends[w[k]];
        }
        const now = new Set(S.spec.wiring.map(pair));
        for (const w of kitL.wiring) if (!now.has(pair(w))) S.spec.wiring.push({ ...w });
      }
      S.snap = null;
      S.sel = null;
      S.fitted = false;
      S.rendered.clear();
      window.JwsimPneu?.onSpec();
      window.JwsimIec?.onSpec();
      window.JwsimStateDiag?.onSpec?.({ resetProject: true });
      if (!preserveView) {
        if (S.spec.devices.length) setView("scene");
        else if (S.view === "scene") setView("scene");
      } else {
        if (S.view === "scene") render(true);
        else if (S.view === "3d") window.Jwsim3D?.show(true);
      }
      if (!S.running) analyze();
    },
    // Para correr: solo si hay algo más que la placa sola.
    specForRun() {
      const sc = cleanSpec();
      return sc.devices.some((d) => d.type !== "jwsim/jwplc-basic") || sc.wiring.length ? sc : null;
    },
    specForSave() {
      const sc = cleanSpec();
      return sc.devices.length > 1 || sc.wiring.length ? sc : { devices: [], wiring: [] };
    },
    isDirty: () => !!S.dirty,
    markSaved: () => {
      S.dirty = false;
    },
    // Entradas de la placa que maneja la escena (la interfaz no las toca).
    // Para la vista 3D: la escena tal como está y si corre la simulación.
    specForView: () => S.spec,
    /** Sección de cada cable y sus avisos (mismo orden que el cableado). */
    revisarCables: () => revisarCables(),
    /** Nombre del tipo de un equipo («Contactor», «Final de carrera»…). */
    deviceName: (id) => S.defs.get(devById(id)?.type)?.name ?? "",
    /** Qué hay en cada E/S del PLC, siguiendo el cableado (tabla de E/S y modo Diagnóstico). */
    ioMap: () => ioMap(),
    editCircuit: (op) => editCircuit(op),
    // Un dato del equipo que no cambia su dibujo (p. ej. los bornes del PLC
    // que se escriben en el plano IEC). value undefined lo quita. Ctrl+Z deshace.
    setDeviceParam(id, key, value) {
      if (S.running) return false;
      const dev = S.spec.devices.find((d) => d.id === id);
      if (!dev) return false;
      pushHistory();
      const params = { ...(dev.params ?? {}) };
      if (value === undefined) delete params[key];
      else params[key] = value;
      dev.params = params;
      changed();
      return true;
    },
    // Para el cableado 3D: dónde está cada borne en su símbolo (fracción del
    // ancho y del alto, y de qué lado sale) y el color de cada cable.
    terminalOf(end) {
      const i = end.indexOf(".");
      const dev = devById(end.slice(0, i));
      if (!dev) return null;
      const sym = symbolFor(dev);
      const p = sym.terms[end.slice(i + 1)];
      if (!p) return null;
      return { fx: p[0] / sym.w, fy: p[1] / sym.h, side: sym.sides[end.slice(i + 1)] ?? (p[1] < sym.h / 2 ? "t" : "b") };
    },
    // Para la vista 3D: acciones del equipo (pulsar, girar, accionar…), su
    // estado actual y accionarlas (solo con la simulación en marcha).
    actionsOf(id) {
      const dev = devById(id);
      return dev ? (S.defs.get(dev.type)?.actions ?? []) : [];
    },
    actionState: (id, action) => out(id).actions?.[action],
    // Estado de un equipo en la simulación (salidas, contactos y acciones), para pruebas y la vista 3D.
    stateOf: (id) => ({ outputs: { ...out(id).outputs }, contacts: { ...out(id).contacts }, actions: { ...out(id).actions } }),
    act: (id, action, value) => act(id, action, value),
    // Para la vista 3D: el frente del equipo (su símbolo con el estado de la
    // simulación), para mostrarlo flotando junto a la planta.
    faceplate(id) {
      const dev = devById(id);
      if (!dev) return null;
      const sym = symbolFor(dev);
      const p = { ...defaultsOf(dev.type), ...(dev.params ?? {}) };
      const pre = `fp-${id}-`;
      const svg = window.JwsimSymbols.draw(dev.type, sym.lay, out(id), p, S.defs.get(dev.type))
        .replace(/\bid="([^"]+)"/g, `id="${pre}$1"`)
        .replace(/url\(#([^)]+)\)/g, `url(#${pre}$1)`)
        .replace(/href="#([^"]+)"/g, `href="#${pre}$1"`);
      return { svg, w: sym.w, h: sym.h };
    },
    devicesOfType: (type) => (S.spec?.devices ?? []).filter((d) => d.type === type).map((d) => d.id),
    running: () => !!S.running,
    wireColorName: (w) => wireColorName(w),
    wireHex: (w) => (S.busWires?.has(w) || (!w.color && BUS_POL(termOf(w.from)) && BUS_POL(termOf(w.from)) === BUS_POL(termOf(w.to))) ? busColor(w) : WIRE_COLORS[wireColorName(w)] ?? WIRE_COLORS.negro),
    // Pestañas de la ventana (tabs.js): cambian la vista del panel derecho.
    setView: (v) => setView(v),
    view: () => S.view,
    undo,
    redo,
    canUndo: () => !S.running && S.undoStack.length > 0,
    canRedo: () => !S.running && S.redoStack.length > 0,
    copy,
    paste,
    duplicate,
    cut,
    removeSelected,
    // Vista 3D vacía: agrega un equipo de planta a la escena, a la derecha
    // de lo que ya hay (sin cablear; se cablea en Esquema eléctrico).
    // Equipo nuevo de planta (o de campo). Desde el armado 3D llega con su
    // lugar en la planta (p3); en el esquema queda a la derecha, sin cablear.
    async addPlant(type, p3) {
      if (S.running) return null;
      await loadBoard();
      ensurePlc();
      const right = Math.max(0, ...S.spec.devices.map((d) => (d.x ?? 0) + 400));
      const id = addDevice(type, right + 80, 0);
      if (id && p3) {
        devById(id).p3 = { ...p3 };
        changed();
      }
      return id;
    },
    // Armado 3D: lugar de un equipo en la planta { x, z, r } (m y grados);
    // null lo devuelve al acomodo automático. Ctrl+Z deshace.
    place3d(id, p3) {
      if (S.running) return false;
      const ids = Array.isArray(id) ? id : [id];
      const devs = ids.map(devById).filter(Boolean);
      if (!devs.length) return false;
      pushHistory();
      for (const dev of devs) {
        if (p3) dev.p3 = { x: p3.x, z: p3.z, ...(p3.r ? { r: p3.r } : {}) };
        else delete dev.p3;
      }
      changed();
      return true;
    },
    // Armado 3D: piezas de ambiente, lugar del tablero y rejilla. fn recibe
    // una copia de scene.plant3d y la devuelve cambiada. Ctrl+Z deshace.
    editPlant3d(fn) {
      if (S.running) return false;
      pushHistory();
      S.spec.plant3d = fn(structuredClone(S.spec.plant3d ?? {})) ?? {};
      changed();
      return true;
    },
    // Precio de una fila de la lista de materiales (clave de scene/bom.mjs),
    // guardado en el proyecto; entry = null lo quita. Se puede en marcha:
    // no cambia el circuito. Ctrl+Z deshace.
    setBomPrice(key, entry) {
      pushHistory();
      const prices = { ...(S.spec.bom?.prices ?? {}) };
      if (entry) prices[key] = entry;
      else delete prices[key];
      S.spec.bom = { ...(S.spec.bom ?? {}), prices };
      S.dirty = true;
      window.JwsimIec?.refresh?.();
      render();
      return true;
    },
    // «Acomodo automático»: equipos y tablero vuelven a su lugar calculado
    // (las piezas de ambiente se quedan). Un solo paso de Ctrl+Z.
    resetPlant3d() {
      if (S.running) return false;
      pushHistory();
      for (const d of S.spec.devices) delete d.p3;
      if (S.spec.plant3d) {
        delete S.spec.plant3d.panel;
        delete S.spec.plant3d.pneuBoards;
      }
      changed();
      return true;
    },
    // Quita un equipo (y sus cables), como Supr en el esquema.
    removeDevice(id) {
      const dev = devById(id);
      if (S.running || !dev || dev.type === "jwsim/jwplc-basic" || dev.locked) return false;
      S.sel = { kind: "device", id };
      removeSelected();
      return true;
    },
    deviceInfo: (type) => {
      const d = S.defs.get(type);
      return d ? { name: d.name ?? type, category: d.category ?? "Otros" } : null;
    },
    selection: () => S.sel,
    selectAndFocus(id, { edit = false } = {}) {
      const dev = devById(id);
      if (!dev) return false;
      S.sel = { kind: "device", id };
      // Dentro de un bloque de planta se señala su grupo en la bornera.
      const host = blockHostOf(id);
      const grp = host && blocks().hosts.get(host.id)?.groups.find((m) => m.dev.id === id);
      const B = host && blocks().hosts.get(host.id);
      const box = grp
        ? { x: (host.x ?? 0) + grp.x, y: (host.y ?? 0) + B.labelY, w: grp.w, h: B.sym.h - B.labelY }
        : (() => {
            const sm = symbolFor(dev);
            return { x: dev.x ?? 0, y: dev.y ?? 0, w: sm?.w ?? 0, h: sm?.h ?? 0 };
          })();
      const sym = box;
      if (S.view === "scene") {
        focusOn(box.x + box.w / 2, box.y + box.h / 2);
        const hLayer = $("scene-handles");
        if (hLayer && sym) {
          hLayer.querySelector(".scene-ping")?.remove();
          const r = document.createElementNS(NS, "rect");
          r.setAttribute("class", "scene-ping");
          r.setAttribute("x", String(box.x - 6));
          r.setAttribute("y", String(box.y - 6));
          r.setAttribute("width", String(sym.w + 12));
          r.setAttribute("height", String(sym.h + 12));
          r.setAttribute("rx", "6");
          hLayer.appendChild(r);
          clearTimeout(S.pingTimer);
          S.pingTimer = setTimeout(() => r.remove(), 2600);
        }
      }
      if (edit) window.JwsimScenePane?.openProps?.();
      // En la vista IEC se resaltan todas sus partes (y lo que lleva acoplado).
      window.JwsimIec?.pick?.([id, ...guestsOf(id).map((g) => g.id)]);
      render();
      return true;
    },
    setLocked(kind, id, on) {
      if (S.running) return false;
      const val = !!on;
      if (kind === "piece") {
        const pcs = S.spec.plant3d?.pieces;
        if (!pcs?.some((p) => p.id === id)) return false;
        pushHistory();
        S.spec.plant3d = {
          ...(S.spec.plant3d ?? {}),
          pieces: pcs.map((p) => (p.id === id ? (val ? { ...p, locked: true } : (({ locked: _l, ...rest }) => rest)(p)) : p)),
        };
        changed();
        return true;
      }
      const dev = devById(id);
      if (!dev) return false;
      pushHistory();
      if (val) dev.locked = true;
      else delete dev.locked;
      changed();
      return true;
    },
    isRunning: () => S.running,
    // Gestor de dispositivos: vuelve a leer definiciones y símbolos (sin reiniciar).
    async reloadDevices() {
      const defs = await api.sceneDevices();
      S.defs.clear();
      for (const d of defs) S.defs.set(d.type, d);
      for (const [type, text] of Object.entries((await api.sceneSymbols?.()) ?? {})) window.JwsimSymbols.registerTemplate(type, text);
      layouts.clear();
      populatePalette();
      render(true);
      if (!S.running) analyze();
      return defs.length;
    },
    owns(signal) {
      return S.running && !!S.snap && signal in (S.snap.inputs ?? {});
    },
    onStatus(kind) {
      const run = kind === "running" || kind === "paused" || kind === "break";
      if (run === S.running) return;
      S.running = run;
      // Pantalla DWIN: al arrancar se vuelve a leer el paquete (pudo exportarse de nuevo).
      if (run) for (const d of S.spec?.devices ?? []) if (baseType(d.type) === "dwin-hmi") window.JwDwinScreen?.reload(String(d.params?.paquete ?? ""));
      if (!run) window.JwsimDiag?.onStop?.();
      updateUndoRedoButtons();
      window.Jwsim3D?.onRun?.();
      if (!run) analyze();
      render(true);
    },
    onStart(res) {
      S.error = res?.error ?? null;
      render(true);
    },
  };
  window.JwsimScene = Scene;

  window.jwsimTest = Object.assign(window.jwsimTest ?? {}, {
    scene: {
      view: (v) => setView(v),
      add: (type, x, y, id) => addDevice(type, x, y, id),
      // Paleta «Agregar»: estado (último clic, elegido con su modelo) y tamaño
      // del símbolo (para calcular dónde quedó el centro).
      palette: () => ({ hover: S.pal.hover, pinned: S.pal.pinned, armed: S.pal.armed && structuredClone(S.pal.armed) }),
      symbolSize: (type, params = {}) => {
        const s = symbolFor({ type, params });
        return { w: s.w, h: s.h };
      },
      toScreen: (x, y) => {
        const r = svgRect();
        return { x: r.left + S.pan.x + x * S.zoom, y: r.top + S.pan.y + y * S.zoom };
      },
      wire: (a, b) => addWire(a, b),
      arrange: () => arrange(),
      act: (id, action, value) => act(id, action, value),
      view3d: () => window.Jwsim3D?.objects() ?? [],
      // Encuadre: zoom y punto de la escena que queda arriba a la izquierda.
      camera: (zoom, x, y) => {
        S.manualView = true;
        S.zoom = zoom;
        S.pan = { x: -x * zoom, y: -y * zoom };
        commitView();
      },
      fps3d: () => window.Jwsim3D?.fps() ?? 0,
      spec: () => cleanSpec(),
      snapshot: () => S.snap,
      cables: () => structuredClone(cablesOf()),
      group: (indices) => groupWires(indices),
      select: (id) => {
        if (Array.isArray(id)) setSelectedDevices(id);
        else S.sel = id == null ? null : typeof id === "number" ? { kind: "wire", id } : String(id).startsWith("cable:") ? { kind: "cable", id: id.slice(6) } : { kind: "device", id };
        render();
      },
      analyze: () => analyze(),
      setParam: (id, key, value) => {
        const d = devById(id);
        d.params = { ...(d.params ?? {}), [key]: value };
        render(true);
        if (!S.running) analyze();
      },
      templateOf: (id) => {
        const d = devById(id);
        return window.JwsimSymbols.templateKey(d.type, S.defs.get(d.type), { ...defaultsOf(d.type), ...(d.params ?? {}) });
      },
      move: (id, x, y) => {
        const d = devById(id);
        d.x = x;
        d.y = y;
        render();
      },
      termScreen: (end) => {
        const el = document.querySelector(`.term[data-term="${CSS.escape(end)}"] circle`);
        const r = el?.getBoundingClientRect();
        return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
      },
      // Plantilla .svg en caliente: la registra y redibuja la escena.
      useSymbol: (type, text) => {
        const n = window.JwsimSymbols.warnings.length;
        window.JwsimSymbols.registerTemplate(type, text);
        layouts.clear();
        render(true);
        return window.JwsimSymbols.warnings.slice(n);
      },
      routes: () => (S.routes ?? []).map((r, i) => ({ wire: `${S.spec.wiring[i].from}-${S.spec.wiring[i].to}`, routed: r?.routed, mid: r?.mid })),
      wireColor: (i) => document.querySelector(`.wire[data-wire="${i}"]`)?.dataset.color ?? null,
      undo,
      redo,
      copy,
      paste,
      duplicate,
      removeSelected,
      wireLive: (i) => !!document.querySelector(`.wire[data-wire="${i}"]`)?.classList.contains("live"),
      // Punto medio del cable en pantalla (para hacer clic sobre él).
      wirePoint: (i) => {
        const path = document.querySelector(`.wire[data-wire="${i}"] .wire-core`);
        if (!path) return null;
        const p = path.getPointAtLength(path.getTotalLength() / 2);
        const m = path.getScreenCTM();
        return { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f };
      },
    },
  });

  async function init() {
    const defs = await api.sceneDevices();
    for (const d of defs) S.defs.set(d.type, d);
    // Símbolos en archivos .svg (assets/devices y dispositivos instalados).
    for (const [type, text] of Object.entries((await api.sceneSymbols?.()) ?? {})) window.JwsimSymbols.registerTemplate(type, text);
    populatePalette();
    wirePointer();
    for (const b of document.querySelectorAll("#board-view .seg")) b.addEventListener("click", () => setView(b.dataset.view));
    $("scene-undo")?.addEventListener("click", () => undo());
    $("scene-redo")?.addEventListener("click", () => redo());
    $("scene-fit").addEventListener("click", fit);
    $("scene-arrange")?.addEventListener("click", async () => {
      const r = await arrange();
      if (r?.error) console.warn(r.error);
    });
    $("scene-rearm").addEventListener("click", () => api.sceneRearm());
    api.onSceneSnapshot((snap) => {
      // Relés y contactores externos: clic al atraer y al soltar.
      for (const d of snap.devices) {
        if (typeof d.outputs?.closed !== "boolean") continue;
        const prev = S.snap?.devices.find((x) => x.id === d.id)?.outputs?.closed;
        if (prev !== undefined && prev !== d.outputs.closed) window.JwsimSound?.click(d.type === "jwsim/contactor" ? "contactor" : "relay", d.outputs.closed);
      }
      // Lo que el equipo reprogramó (teclado o Modbus del variador) queda en la escena.
      for (const d of snap.devices) {
        if (!d.params) continue;
        const dev = devById(d.id);
        if (dev && Object.entries(d.params).some(([k, v]) => dev.params?.[k] !== v)) {
          dev.params = { ...(dev.params ?? {}), ...d.params };
          S.dirty = true;
        }
      }
      // Modo Diagnóstico: la falla de la orden de trabajo no se delata.
      snap = window.JwsimDiag?.filter?.(snap) ?? snap;
      S.snap = snap;
      window.JwsimDiag?.onSnapshot?.(snap);
      window.Jwsim3D?.onSnapshot(snap);
      window.JwsimPneu?.onSnapshot(snap);
      window.JwsimIec?.onSnapshot(snap);
      window.JwsimStateDiag?.onSnapshot?.(snap, S.running);
      render();
    });
    const sound = $("scene-sound");
    const paintSound = () => {
      sound.textContent = window.JwsimSound?.enabled ? "🔊" : "🔇";
      sound.title = window.JwsimSound?.enabled ? "Sonido (relés, contactores y buzzer): activado" : "Sonido (relés, contactores y buzzer): apagado";
      sound.classList.toggle("off", !window.JwsimSound?.enabled);
    };
    sound.addEventListener("click", () => {
      window.JwsimSound.enabled = !window.JwsimSound.enabled;
    });
    window.JwsimSound?.onChange(paintSound);
    paintSound();
    api.onDisplay(() => requestAnimationFrame(copyTft));
    // Dibujo propio de una placa externa: su estado (señales y variables) y
    // el cambio de dibujo al compilar otro sketch.
    window.addEventListener("jwsim:dibujo", () => {
      if (S.boardExterno && S.view === "scene") for (const svg of document.querySelectorAll("#scene-board > .dev > svg")) window.JwsimDibujo?.aplicar(svg);
    });
    api.onSceneBoardChanged?.(async () => {
      S.boardSvg = null;
      S.boardExterno = false;
      for (const g of document.querySelectorAll("#scene-board > .dev")) g.textContent = "";
      S.rendered.clear();
      if (S.view !== "scene") return;
      await loadBoard();
      render(true);
      copyTft();
    });
    // Mientras no se movió la vista a mano, el esquema sigue encuadrado si
    // cambia el espacio (paneles que se abren o pliegan, ventana).
    new ResizeObserver(() => S.view === "scene" && (!S.fitted || !S.manualView) && fit()).observe($("scene-svg"));
  }

  init();
})();
