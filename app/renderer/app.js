// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Interfaz de JWPLC Sim (MVP de G2): editor, compilación, placa y consola.
"use strict";

const $ = (id) => document.getElementById(id);
const api = window.jwsim;

const state = {
  sketch: null, // { dir, name, files: [{ name, path, content }] }
  models: new Map(), // nombre -> modelo de Monaco
  saved: new Map(), // nombre -> contenido guardado
  active: null,
  exe: null,
  sim: "idle", // idle | building | running | paused | break | error
  speed: 1,
  inputMode: "toggle",
  levels: new Map(),
  packageRef: "",
  view: "console", // console | buses
  project: null, // { file, project, links, missing }
  pendingInputs: null, // niveles iniciales de entradas del proyecto
  // G3
  bpDecos: new Map(), // nombre de archivo -> ids de decoraciones de breakpoints
  bpVerified: new Map(), // nombre -> Set de líneas que gdb aceptó
  lineDecos: new Map(), // nombre -> ids de la decoración de línea actual
  dbgAttached: false,
  frameId: null,
  forced: new Map(), // señal -> 0 | 1
  record: [], // entradas aplicadas en la sesión: { t_ns, stim }
  watches: [], // expresiones de la tabla de observación
  replay: null, // { file, t_ns, hash } de la grabación que se reproduce
  hashWaiter: null,
};

// ------------------------------------------------------------- buses
// Decodificación en app/lib/bus-decode.cjs (la misma que usa el gate).
const MAX_BUS_ROWS = 1000;
let busDecoder = window.JwsimBus.createDecoder();

// La pestaña Comunicación muestra al usuario solo RS-485 (UART2) y Modbus RTU/TCP.
// I2C, SPI y las demás UART son internos de la placa: solo se ven en modo
// avanzado (window.jwsimTest.showAllBuses(true), lo usan las pruebas E2E).
let busAll = false;

function busKind(row) {
  if (/^Modbus/.test(row.dev) || row.fields?.modbus) return "Modbus";
  if (row.bus === "UART2") return "RS485";
  if (/^I2C/.test(row.bus)) return "I2C";
  if (/SPI/.test(row.bus)) return "SPI";
  return "UART";
}

const busForUser = (kind) => busAll || kind === "Modbus" || kind === "RS485";

function busRowHidden(tr, filter) {
  if (!busForUser(tr.dataset.kind)) return true;
  return !!filter && tr.dataset.kind !== filter;
}

function showAllBuses(on) {
  busAll = !!on;
  for (const o of document.querySelectorAll("#bus-filter option[data-advanced]")) o.hidden = !busAll;
  if (!busAll && document.querySelector("#bus-filter option:checked")?.hasAttribute("data-advanced")) $("bus-filter").value = "";
  applyBusFilter();
}

function resetBuses() {
  busDecoder = window.JwsimBus.createDecoder();
  $("bus-rows").textContent = "";
}

function applyBusFilter() {
  const f = $("bus-filter").value;
  for (const tr of $("bus-rows").children) tr.hidden = tr.dataset.kind ? busRowHidden(tr, f) : false;
}

function appendBus(items, dropped) {
  const body = $("bus-rows");
  const box = $("buses");
  const atBottom = box.scrollTop + box.clientHeight >= box.scrollHeight - 4;
  const filter = $("bus-filter").value;
  const frag = document.createDocumentFragment();
  for (const it of items) {
    for (const d of busDecoder.decode(it)) {
      const tr = document.createElement("tr");
      if (d.level !== "ok") tr.className = d.level === "err" ? "nack" : "warn";
      tr.dataset.kind = busKind(d);
      // Lo interno de la placa (I2C, SPI, consola) no se guarda en modo usuario.
      if (!busForUser(tr.dataset.kind)) continue;
      tr.hidden = busRowHidden(tr, filter);
      for (const [v, cls] of [[(d.t / 1e6).toFixed(3)], [d.bus], [d.dev], [d.op, "op"], [d.data, "data"]]) {
        const td = document.createElement("td");
        td.textContent = v;
        if (cls) td.className = cls;
        tr.appendChild(td);
      }
      frag.appendChild(tr);
    }
  }
  if (dropped) {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td colspan="5" class="data"></td>`;
    tr.firstChild.textContent = `… ${dropped} transacciones omitidas en este intervalo`;
    frag.appendChild(tr);
  }
  body.appendChild(frag);
  while (body.childNodes.length > MAX_BUS_ROWS) body.removeChild(body.firstChild);
  if (atBottom) box.scrollTop = box.scrollHeight;
}

const VIEW_NOTES = {
  problems: "",
  build: "",
  console: "USB · UART0 · 115200",
  buses: "RS-485 y Modbus en vivo",
  watch: "Forzar fija la señal aunque el programa o la escena la cambien",
  debug: "gdb",
  exercise: "Enunciado y calificación",
  ldvars: "Variables del programa Ladder: se guardan en el .ld, como en el OpenPLC Editor",
};
function setView(view) {
  state.view = view;
  if (view === "console") $("tab-console").classList.remove("fresh");
  for (const b of document.querySelectorAll(".ptab")) {
    const on = b.dataset.view === view;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", String(on));
  }
  for (const v of document.querySelectorAll(".view")) v.hidden = v.dataset.view !== view;
  $("view-note").textContent = VIEW_NOTES[view] ?? "";
  $("opt-ts").hidden = view !== "console";
  $("btn-view-clear").hidden = !["console", "buses"].includes(view);
  api.command({ type: "subscribe", buses: view === "buses" ? 1 : 0 });
  if (view === "ldvars") ldVarsRender();
}

let editor = null;
let monacoRef = null;

// ------------------------------------------------------------- utilidades
function fmtTime(ns) {
  const ms = Math.floor(ns / 1e6);
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const r = ms % 1000;
  const p = (v, n = 2) => String(v).padStart(n, "0");
  return `${p(h)}:${p(m)}:${p(s)}.${p(r, 3)}`;
}

function normPath(p) {
  return p.replaceAll("\\", "/").toLowerCase();
}

// Cronómetro en vivo de compilación y subida (como el «Compilado en N s» de
// los .bat de grabar del firmware): cuenta cada segundo mientras dura.
const fmtSecs = (sec) => (sec < 60 ? `${sec} s` : `${Math.floor(sec / 60)} min ${String(sec % 60).padStart(2, "0")} s`);
function stopwatch() {
  let id = 0;
  return {
    start(paint) {
      clearInterval(id);
      const t0 = performance.now();
      const f = () => paint(fmtSecs(Math.floor((performance.now() - t0) / 1000)));
      f();
      id = setInterval(f, 1000);
    },
    stop() {
      clearInterval(id);
      id = 0;
    },
    get on() {
      return !!id;
    },
  };
}
const buildWatch = stopwatch();
const upWatch = stopwatch();

function setStatus(kind, text) {
  const wasBuilding = state.sim === "building";
  state.sim = kind;
  const el = $("status");
  el.className = `status ${kind}`;
  el.textContent = text;
  const live = kind === "running" || kind === "paused" || kind === "break";
  if (!live) state.plcOff = false;
  const btnRun = $("btn-run");
  const btnPause = $("btn-pause");
  const btnStop = $("btn-stop");
  // En vivo el tiempo es el del equipo real: no se pausa.
  btnPause.disabled = !live || kind === "break" || !!state.live;
  btnStop.disabled = !live && kind !== "building";
  btnStop.title = kind === "building" ? "Cancelar la compilación (Mayús+F5)" : "Detener (Mayús+F5)";
  btnStop.innerHTML = kind === "building" ? '✕<span class="tb-lbl"> Cancelar</span>' : '■<span class="tb-lbl"> Detener</span>';
  btnRun.disabled = kind === "building";
  btnRun.dataset.state = kind;
  btnPause.dataset.state = kind;
  btnStop.dataset.state = kind;
  btnRun.className = `primary state-${kind}`;
  btnPause.className = kind === "paused" ? "is-paused" : kind === "break" ? "is-break" : "";
  btnStop.className = live ? "is-live" : kind === "building" ? "is-cancel" : "";
  paintPlcDiagram();
  if (kind !== "building") buildWatch.stop();
  if (kind === "building") {
    btnRun.title = "Compilando el programa…";
    if (!wasBuilding || !buildWatch.on)
      buildWatch.start((t) => {
        btnRun.textContent = `⟳ Compilando ${t}`;
        $("sb-build").textContent = `Compilando… ${t}`;
      });
  } else if (kind === "running" && state.live) {
    btnRun.textContent = `◉ En vivo · ${state.live.port}`;
    btnRun.title = "El Sim muestra el JWPLC real. Clic para volver a simular (F5); ■ Detener sale de en vivo.";
  } else if (kind === "running") {
    btnRun.textContent = text === "Reproduciendo" ? "● Replay" : "● Ejecutando";
    btnRun.title = `${text} — clic para recompilar y reiniciar (F5)`;
  } else if (kind === "paused") {
    btnRun.textContent = "↻ Reiniciar";
    btnRun.title = "Recompilar y reiniciar desde el principio (F5)";
  } else if (kind === "break") {
    btnRun.textContent = "● Depurando";
    btnRun.title = `${text} — clic para recompilar y reiniciar (F5)`;
  } else if (kind === "error") {
    btnRun.textContent = "⚠ Reintentar";
    btnRun.title = `${text} — clic para reintentar (F5)`;
  } else {
    btnRun.textContent = "▶ Ejecutar";
    btnRun.title = "Compilar y ejecutar (F5)";
  }
  // El rótulo va en .tb-lbl: en ventana angosta queda solo el ícono.
  const [ico, lbl] = kind === "paused" ? ["▶", "Continuar"] : kind === "break" ? ["⏸", "Break"] : ["❚❚", "Pausa"];
  btnPause.innerHTML = `${ico}<span class="tb-lbl"> ${lbl}</span>`;
  btnPause.title =
    kind === "paused"
      ? `${text} — clic para continuar (F6)`
      : kind === "break"
        ? text
        : "Pausar / continuar (F6)";
  $("led-pwr").classList.toggle("on", live && !state.plcOff);
  $("led-run").classList.toggle("on", kind === "running" && !state.plcOff);
  $("led-err").classList.toggle("on", kind === "error");
  if (kind !== "running") window.JwsimSound?.buzzerStop();
  if (!live) $("led-buz").classList.remove("on");
  for (const b of document.querySelectorAll("#inputs .io, #keypad .key, #sd-slot")) b.disabled = !live;
  $("fault-rtc").disabled = live;
  for (const id of ["btn-dbg-continue", "btn-dbg-next", "btn-dbg-in", "btn-dbg-out"]) $(id).disabled = kind !== "break";
  $("btn-dbg-pause").disabled = kind !== "running";
  $("btn-rec-save").disabled = !(kind === "running" || kind === "paused");
  $("btn-serial-send").disabled = !(kind === "running" || kind === "paused");
  window.JwsimScene?.onStatus(kind);
}

// La consola junta lo que llega y lo pinta como mucho cada kConsoleMs: un
// sketch que imprime sin pausa (más aún en ×10 o Máx) no traba la interfaz.
// Cada pintada es un nodo nuevo (modificar un nodo de texto grande obliga a
// recalcular todas sus líneas) y se borran nodos enteros del principio
// cuando se pasa de kConsoleMax caracteres.
const kConsoleMax = 100_000;
const kConsoleMs = 50;
const consoleQueue = [];
let consoleTimer = 0;
let consoleChars = 0;

let consoleQueued = 0;

function consoleWrite(text, cls) {
  // Plegado (o en otra vista): un punto en «Serie» avisa que llegó algo.
  if (state.view !== "console" || document.body.classList.contains("dock-collapsed")) $("tab-console")?.classList.add("fresh");
  // Error del firmware o de la escena: el panel se abre solo en Serie.
  if (cls === "fatal") {
    setView("console");
    setDockCollapsed(false);
  }
  const last = consoleQueue.at(-1);
  if (last && last.cls === cls) last.text += text;
  else consoleQueue.push({ text, cls });
  consoleQueued += text.length;
  // En Máx llega más de lo que se puede mostrar: se guarda solo lo último.
  if (consoleQueued > 2 * kConsoleMax) {
    while (consoleQueue.length > 1 && consoleQueued - consoleQueue[0].text.length > kConsoleMax) consoleQueued -= consoleQueue.shift().text.length;
    const first = consoleQueue[0];
    if (consoleQueued > kConsoleMax) {
      const cut = first.text.indexOf("\n", consoleQueued - kConsoleMax);
      const n = cut >= 0 ? cut + 1 : consoleQueued - kConsoleMax;
      first.text = first.text.slice(n);
      consoleQueued -= n;
    }
  }
  consoleTimer ||= setTimeout(() => requestAnimationFrame(consoleFlush), kConsoleMs);
}

function consoleClear() {
  consoleQueue.length = 0;
  consoleQueued = 0;
  consoleChars = 0;
  serialBol = true;
  serialPendingT = undefined;
  $("console").textContent = "";
}

// Texto de la UART0. Con «Marca de tiempo», cada línea lleva delante el
// tiempo virtual en que el firmware la empezó a enviar (el runner manda en
// "lines" el instante de cada línea que empieza en el fragmento).
const TS_KEY = "jwsim.serialTimestamps";
let serialBol = true;
let serialPendingT; // línea que empezó con un "\r" suelto
function serialWrite(raw, lines = []) {
  const text = raw.replaceAll("\r", "");
  if (!text) {
    if (serialBol && lines.length) serialPendingT = lines[0];
    return;
  }
  if (!state.serialTs) {
    serialBol = text.endsWith("\n");
    consoleWrite(text);
    return;
  }
  let out = "";
  let k = 0;
  let from = 0;
  while (from < text.length) {
    if (serialBol) {
      const t = serialPendingT ?? lines[k++];
      serialPendingT = undefined;
      out += `${t === undefined ? "            " : fmtTime(t)} > `;
    }
    const nl = text.indexOf("\n", from);
    const to = nl < 0 ? text.length : nl + 1;
    out += text.slice(from, to);
    serialBol = nl >= 0;
    from = to;
  }
  consoleWrite(out);
}

function consoleFlush() {
  consoleTimer = 0;
  const pre = $("console");
  const atBottom = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 4;
  // Lo nuevo ya llena la consola: lo anterior sobra entero.
  if (consoleQueued >= kConsoleMax) {
    pre.textContent = "";
    consoleChars = 0;
  }
  consoleQueued = 0;
  // Cada pintada va en su propio bloque: el navegador solo calcula las
  // líneas nuevas. Si el bloque anterior quedó a media línea, se sigue en él.
  let chunk = pre.lastElementChild;
  if (!chunk || chunk.textContent.endsWith("\n")) {
    chunk = document.createElement("div");
    chunk.className = "console-chunk";
    pre.appendChild(chunk);
  }
  for (const { text, cls } of consoleQueue.splice(0)) {
    // De un bloque más largo que el límite solo se ve el final.
    const t = text.length > kConsoleMax ? text.slice(-kConsoleMax) : text;
    if (cls) {
      const span = document.createElement("span");
      span.className = cls;
      span.textContent = t;
      chunk.appendChild(span);
    } else {
      chunk.appendChild(document.createTextNode(t));
    }
    consoleChars += t.length;
  }
  // La línea a medias pasa a un bloque propio (pequeño), que es el que se
  // completa en la siguiente pintada; el bloque de líneas enteras no se toca.
  const tail = chunk.lastChild;
  if (tail?.nodeType === Node.TEXT_NODE && !tail.data.endsWith("\n") && chunk.textContent.includes("\n")) {
    const nl = tail.data.lastIndexOf("\n");
    const rest = nl >= 0 ? tail.splitText(nl + 1) : tail;
    const next = document.createElement("div");
    next.className = "console-chunk";
    next.appendChild(rest);
    pre.appendChild(next);
    if (!chunk.firstChild) chunk.remove();
    chunk = next;
  }
  while (consoleChars > kConsoleMax && pre.firstElementChild && pre.firstElementChild !== chunk) {
    consoleChars -= pre.firstElementChild.textContent.length;
    pre.firstElementChild.remove();
  }
  if (atBottom) pre.scrollTop = pre.scrollHeight;
}

// ------------------------------------------------------------- placa
// Vista Placa: el SVG del JWPLC Basic (el mismo de la escena) con las
// entradas, salidas, teclas y la pantalla encima, en las posiciones que
// declara el dibujo (.borne, .led-ancla, .tecla, #tft).
function buildBoard() {
  const inputs = $("inputs");
  const outputs = $("outputs");
  for (let k = 0; k < 8; k++) {
    const b = document.createElement("button");
    b.className = "io input";
    b.dataset.signal = `I0_${k}`;
    b.disabled = true;
    b.title = `Entrada I0.${k} (24 VDC): clic para activarla`;
    b.innerHTML = `<span class="led"></span>`;
    b.addEventListener("click", () => {
      if (state.inputMode === "toggle") setInput(b.dataset.signal, !state.levels.get(b.dataset.signal));
    });
    b.addEventListener("pointerdown", () => state.inputMode === "push" && setInput(b.dataset.signal, true));
    const release = () => state.inputMode === "push" && state.levels.get(b.dataset.signal) && setInput(b.dataset.signal, false);
    b.addEventListener("pointerup", release);
    b.addEventListener("pointerleave", release);
    inputs.appendChild(b);

    const o = document.createElement("div");
    o.className = "io output";
    o.dataset.signal = `Q0_${k}`;
    o.title = `Salida a relé Q0.${k} (COM-NO)`;
    o.innerHTML = `<span class="lamp"></span><span class="io-label">Q0.${k}</span>`;
    outputs.appendChild(o);
  }
  placeBoard().catch((e) => consoleWrite(`[placa] ${e.message}\n`, "sys"));
}

// Pantalla DWIN de la escena dibujada en la tarjeta de una placa externa: se
// repinta con cada vista nueva de la pieza y se toca ahí mismo.
const boardDwin = (() => {
  let cv = null;
  let want = null; // null = sin hueco; "" = la primera DWIN; "HMI1" = esa
  let last = "";
  let timer = null;
  const dev = () => {
    const spec = window.JwsimScene?.specForView?.();
    return (spec?.devices ?? []).find((d) => d.type === "jwsim/dwin-hmi" && (!want || d.id === want)) ?? null;
  };
  const view = (d) => {
    const o = window.JwsimScene?.stateOf?.(d.id)?.outputs ?? {};
    return o.encendida && Array.isArray(o.pantalla) ? o.pantalla[0] : "";
  };
  const paint = () => {
    if (!cv || cv.hidden || !cv.isConnected) return;
    const d = dev();
    const file = String(d?.params?.paquete ?? "");
    const v = d ? view(d) : "";
    const px = window.JwDwinScreen?.size(file) ?? { width: 800, height: 480 };
    const key = `${file}|${v}|${px.width}`;
    if (key === last) return;
    if (cv.width !== px.width || cv.height !== px.height) Object.assign(cv, { width: px.width, height: px.height });
    const ok = v ? window.JwDwinScreen?.paintInto(cv, file, v) : false;
    if (!ok) {
      const x = cv.getContext("2d");
      x.setTransform(1, 0, 0, 1, 0, 0);
      x.fillStyle = "#06080a";
      x.fillRect(0, 0, cv.width, cv.height);
    }
    // Mientras carga el paquete se reintenta.
    last = ok || !v ? key : "";
  };
  // Toque en (fx, fy), fracciones 0..1 de la pantalla (también desde la vista ampliada).
  const touchAt = (fx, fy) => {
    const d = dev();
    if (!d || !cv || !window.JwsimScene?.running?.()) return;
    window.JwDwinScreen?.touch(String(d.params?.paquete ?? ""), view(d), fx * cv.width, fy * cv.height, (val) =>
      window.JwsimScene.act(d.id, "toque", val),
    );
  };
  const canvas = () => {
    if (cv) return cv;
    cv = document.createElement("canvas");
    cv.id = "plc-dwin";
    cv.className = "screen";
    cv.title = "Pantalla táctil DWIN (clic = toque)";
    cv.style.position = "absolute";
    cv.style.cursor = "pointer";
    cv.addEventListener("pointerdown", (e) => {
      const r = cv.getBoundingClientRect();
      touchAt((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
    });
    $("plc-stage").appendChild(cv);
    return cv;
  };
  return {
    canvas,
    touchAt,
    // Lienzo visible de la DWIN en la placa (la vista ampliada la copia).
    visible: () => (cv && !cv.hidden && cv.isConnected ? cv : null),
    show(id) {
      want = id;
      last = "";
      if (id === null) {
        if (cv) cv.hidden = true;
        clearInterval(timer);
        timer = null;
        return;
      }
      canvas().hidden = false;
      timer ??= setInterval(paint, 100);
      paint();
    },
  };
})();

// Lo que se acomoda según el dibujo actual (fit lo lee; placeBoard lo cambia
// al pasar del JWPLC Basic a la tarjeta de una placa externa y viceversa).
const plcView = { vw: 1, vh: 1, ready: false };
async function placeBoard() {
  // Pestaña Placa: el JWPLC Basic o, en modo desarrollador, la tarjeta propia
  // de una placa externa (placa.json "tarjeta", app/lib/placas-externas.mjs).
  const text = (await api.sceneBoardSvg("placa")).replace(/<\?xml[^>]*>/, "").replace(/<!--[\s\S]*?-->/g, "");
  // Ids propios (la app ya usa #tft y #btn-* en la barra).
  const art = $("plc-art");
  art.innerHTML = text.replace(/\bid="([^"]+)"/g, 'id="plcart-$1"').replace(/href="#/g, 'href="#plcart-').replace(/url\(#/g, "url(#plcart-");
  const svg = art.querySelector("svg");
  const externa = svg.hasAttribute("data-nombre");
  $("plc").classList.toggle("externa", externa);
  // Solo el frente (pantalla, botonera y LEDs de entrada): el recuadro del
  // panel frontal del dibujo, sin las borneras. Las salidas, cuyos LEDs están
  // en la bornera inferior, van en la tira de abajo (#outputs).
  const front = externa ? null : svg.querySelector('rect[rx="26"]');
  const full = svg.getAttribute("viewBox").split(/\s+/).map(Number);
  // Sin los bordes: arriba asoman las borneras (terminan 1 px dentro del
  // frente) y abajo el cuerpo inferior, que empieza antes del borde.
  const lower = [...svg.querySelectorAll(":scope > rect")].find((r) => Number(r.getAttribute("y")) > Number(front?.getAttribute("y")));
  const [vx, vy, vw, vh] = front
    ? (() => {
        const [x, y, w, h] = ["x", "y", "width", "height"].map((k) => Number(front.getAttribute(k)));
        const bottom = lower ? Math.min(y + h, Number(lower.getAttribute("y"))) : y + h;
        return [x + 2, y + 3, w - 4, bottom - y - 3];
      })()
    : full;
  svg.setAttribute("viewBox", `${vx} ${vy} ${vw} ${vh}`);
  svg.removeAttribute("width");
  svg.removeAttribute("height");
  Object.assign(plcView, { vw, vh });
  // El mayor tamaño que entra en el panel sin deformar el dibujo.
  // El alto libre es el del panel menos la fila de LEDs y las tiras de
  // entradas y salidas, que van pegadas arriba y abajo del frente; el conjunto
  // queda centrado (ver .plc). La tira escala con el frente (--plc-w): los 8
  // relés siempre en una fila.
  const fit = () => {
    const plc = $("plc");
    const cs = getComputedStyle(plc);
    const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
    const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    const used = [...plc.querySelectorAll(".plc-leds, .out-strip")].reduce((a, el) => a + el.offsetHeight, 0) + 8;
    const availH = plc.clientHeight - padY - used;
    const w = Math.min(plc.clientWidth - padX, (availH * plcView.vw) / plcView.vh, 900);
    if (w > 0) {
      Object.assign($("plc-stage").style, { width: `${w}px`, height: `${(w * plcView.vh) / plcView.vw}px` });
      plc.style.setProperty("--plc-w", `${w}px`);
      plc.style.setProperty("--plc-k", String(Math.round((w / 600) * 1000) / 1000));
    }
  };
  if (!plcView.ready) {
    plcView.ready = true;
    new ResizeObserver(fit).observe($("plc"));
    // Nitidez de la pantalla según el tamaño con que quedó (ver fitTftRendering).
    new ResizeObserver(() => fitTftRendering($("tft"))).observe($("tft"));
    matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`).addEventListener?.("change", () => fitTftRendering($("tft")));
  }
  const num = (el, k) => Number(el.getAttribute(k));
  const place = (el, x, y, w, h) =>
    Object.assign(el.style, { left: `${((x - vx) / vw) * 100}%`, top: `${((y - vy) / vh) * 100}%`, width: `${(w / vw) * 100}%`, height: `${(h / vh) * 100}%` });
  const tft = svg.querySelector("#plcart-tft");
  // Una tarjeta externa puede no tener pantalla de la placa (p. ej. solo la
  // pantalla DWIN): entonces el canvas de la TFT se oculta.
  $("tft").hidden = !tft;
  // Una tarjeta externa sin zócalo (#sd en su dibujo) no tiene microSD. Las
  // entradas, el buzzer y «Ampliar pantalla» (TFT o DWIN) siguen.
  $("sd-slot").style.display = !externa || svg.querySelector("#plcart-sd") ? "" : "none";
  // PWR, RUN y ERR son los LED del frente del JWPLC Basic; la tarjeta de una
  // placa externa (p. ej. la JWPLC Laundry) no los tiene. BUZ sigue.
  for (const id of ["led-pwr", "led-run", "led-err"]) {
    const show = !externa || svg.querySelector(`#plcart-${id}`);
    for (const el of [$(id), $(id).nextElementSibling]) el.style.display = show ? "" : "none";
  }
  if (tft) {
    // data-recorte="x y w h": solo esa parte del canvas de 320×170 cae en el
    // recuadro (el canvas se agranda y se recorta con clip-path).
    const rc = (tft.getAttribute("data-recorte") ?? "").split(/[\s,]+/).map(Number);
    const [rx, ry, rw, rh] = rc.length === 4 && rc.every(Number.isFinite) ? rc : [0, 0, 320, 170];
    const [tx, ty, tw, th] = ["x", "y", "width", "height"].map((k) => num(tft, k));
    const sx = tw / rw, sy = th / rh;
    place($("tft"), tx - rx * sx, ty - ry * sy, 320 * sx, 170 * sy);
    $("tft").style.clipPath = rw === 320 && rh === 170 ? "" : `inset(${(ry / 170) * 100}% ${((320 - rx - rw) / 320) * 100}% ${((170 - ry - rh) / 170) * 100}% ${(rx / 320) * 100}%)`;
  }
  // Pantalla táctil DWIN de la escena en la tarjeta (hueco #dwin, data-dwin =
  // id del equipo; sin él, la primera pantalla DWIN de la escena).
  const dw = svg.querySelector("#plcart-dwin");
  boardDwin.show(dw ? dw.getAttribute("data-dwin") || "" : null);
  if (dw) place(boardDwin.canvas(), num(dw, "x"), num(dw, "y"), num(dw, "width"), num(dw, "height"));
  for (const key of document.querySelectorAll("#keypad .key")) {
    const r = svg.querySelector(`.tecla[data-btn="${key.dataset.btn}"] rect`);
    key.hidden = !r;
    if (r) place(key, num(r, "x"), num(r, "y"), num(r, "width"), num(r, "height"));
  }
  // Entradas: sobre la bornera del dibujo o, si el dibujo no la tiene, en su tira.
  const inputs = $("inputs");
  $("in-strip").hidden = !externa;
  if (externa) {
    $("in-strip").appendChild(inputs);
    for (const b of inputs.querySelectorAll(".io")) {
      b.removeAttribute("style");
      b.querySelector(".led").removeAttribute("style");
      if (!b.querySelector(".io-label")) b.insertAdjacentHTML("beforeend", `<span class="io-label">${b.dataset.signal.replace("_", ".")}</span>`);
    }
    fit();
    return;
  }
  if (inputs.parentElement !== $("plc-stage")) $("plc-stage").appendChild(inputs);
  for (const l of inputs.querySelectorAll(".io-label")) l.remove();
  fit();
  const screw = (sig) => svg.querySelector(`.borne[data-senal="${sig}"]`);
  const led = (sig) => svg.querySelector(`.led-ancla[data-senal="${sig}"]`);
  const pitch = Number(svg.getAttribute("data-grid")) || 57;
  // Entradas: desde el borde del frente hasta debajo del LED (rótulo + LED).
  for (let k = 0; k < 8; k++) {
    const b = document.querySelector(`#inputs .io[data-signal="I0_${k}"]`);
    const g = screw(`I0_${k}`);
    const a = led(`I0_${k}`);
    if (g && a) {
      const x = num(g.querySelector("use"), "x");
      const y0 = Math.max(vy, Number(g.dataset.entrada));
      const [x0, w, h] = [x - pitch / 2, pitch, num(a, "cy") + 16 - y0];
      place(b, x0, y0, w, h);
      const r = num(a, "r");
      Object.assign(b.querySelector(".led").style, {
        left: `${((num(a, "cx") - x0) / w) * 100}%`, top: `${((num(a, "cy") - y0) / h) * 100}%`, width: `${((2 * r) / w) * 100}%`,
      });
      b.title = `${g.querySelector("title")?.textContent ?? `I0.${k}`}: clic para activarla`;
    }
  }
}
// Otra placa externa (o ninguna) al compilar: la pestaña Placa cambia de dibujo.
api.onSceneBoardChanged?.((info) => {
  BUZZER_PIN = Number.isInteger(info?.buzzer) ? info.buzzer : 26;
  placeBoard().catch((e) => consoleWrite(`[placa] ${e.message}\n`, "sys"));
});

// ------------------------------------------------------------- pantalla y botonera
let tftCtx = null;
function drawDisplay(buf) {
  const b = new Uint8Array(buf);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const x = dv.getUint16(0, true), y = dv.getUint16(2, true), w = dv.getUint16(4, true), h = dv.getUint16(6, true);
  if (!w || !h) return;
  tftCtx ??= $("tft").getContext("2d");
  const img = tftCtx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const v = dv.getUint16(8 + i * 2, true);
    const r = (v >> 11) & 0x1f, g = (v >> 5) & 0x3f, bl = v & 0x1f;
    img.data[i * 4] = (r << 3) | (r >> 2);
    img.data[i * 4 + 1] = (g << 2) | (g >> 4);
    img.data[i * 4 + 2] = (bl << 3) | (bl >> 2);
    img.data[i * 4 + 3] = 255;
  }
  tftCtx.putImageData(img, x, y);
}

function clearDisplay() {
  tftCtx ??= $("tft").getContext("2d");
  tftCtx.fillStyle = "#000";
  tftCtx.fillRect(0, 0, 320, 170);
}

const KEYMAP = { ArrowLeft: "BTN_LEFT", ArrowUp: "BTN_UP", ArrowRight: "BTN_RIGHT", ArrowDown: "BTN_DOWN", Enter: "BTN_OK", Escape: "BTN_ESC" };
function pressKey(signal, down) {
  if (!["running", "paused", "break"].includes(state.sim)) return;
  if (!!state.levels.get(signal) === down) return;
  setInput(signal, down);
}

// Para la Planta 3D: las teclas de la placa dibujada en el tablero.
window.JwsimBoard = { press: (signal, down) => pressKey(signal, !!down), level: (signal) => !!state.levels.get(signal) };

// Dibujo propio de una placa externa (modo desarrollador, ver
// app/lib/placas-externas.mjs): las vistas Escena y 3D le aplican el estado
// con JwsimDibujo.aplicar(svg) y lo repintan con el evento "jwsim:dibujo".
// Las variables llegan del firmware simulado en líneas «@escena k=v …» por
// cualquier UART; esas líneas no van al monitor serie.
const dibujo = { vars: new Map(), uart: new Map(), pend: false };
function dibujoCambio() {
  if (dibujo.pend) return;
  dibujo.pend = true;
  requestAnimationFrame(() => {
    dibujo.pend = false;
    window.dispatchEvent(new Event("jwsim:dibujo"));
  });
}
/** Separa las líneas «@escena …» de un texto de UART; devuelve el resto. */
function dibujoSerie(port, text) {
  const prev = dibujo.uart.get(port) ?? "";
  if (!text || (!prev && !text.includes("@escena"))) return text;
  const lines = (prev + text).split("\n");
  const tail = lines.pop();
  let rest = "";
  for (const ln of lines) {
    if (!ln.startsWith("@escena")) {
      rest += `${ln}\n`;
      continue;
    }
    for (const kv of ln.slice(7).trim().split(/\s+/)) {
      const i = kv.indexOf("=");
      if (i > 0 && /^[a-z][\w-]*$/i.test(kv.slice(0, i))) dibujo.vars.set(kv.slice(0, i), kv.slice(i + 1));
    }
    dibujoCambio();
  }
  // Una línea «@escena» a medias espera al resto; lo demás sale ya.
  const held = tail.startsWith("@escena") || (tail.length > 0 && "@escena".startsWith(tail));
  dibujo.uart.set(port, held ? tail : "");
  return held ? rest : rest + tail;
}
window.JwsimDibujo = {
  aplicar(svg) {
    if (!svg) return;
    for (const el of svg.querySelectorAll("[data-senal]")) {
      const on = state.levels.get(el.dataset.senal) ? "1" : "0";
      if (el.getAttribute("data-on") !== on) el.setAttribute("data-on", on);
    }
    for (const [k, v] of dibujo.vars) svg.style.setProperty(`--${k}`, v);
    for (const el of svg.querySelectorAll("[data-texto]")) {
      const v = dibujo.vars.get(el.dataset.texto);
      if (v !== undefined && el.textContent !== v) el.textContent = v;
    }
  },
  vars: () => Object.fromEntries(dibujo.vars),
};

function wireKeypad() {
  for (const k of document.querySelectorAll("#keypad .key")) {
    const sig = k.dataset.btn;
    k.addEventListener("pointerdown", (e) => {
      k.setPointerCapture?.(e.pointerId);
      pressKey(sig, true);
    });
    const up = () => pressKey(sig, false);
    k.addEventListener("pointerup", up);
    k.addEventListener("pointercancel", up);
  }
  // Falla G9: ruido en la línea RS-485, en vivo (se graba como entrada).
  $("fault-noise").addEventListener("change", (e) => {
    if (["running", "paused", "break"].includes(state.sim)) api.command({ type: "noise", port: 2, rate: Number(e.target.value), seed: 1 });
  });
  // Zócalo microSD: quitar o poner la tarjeta (señal SD_CARD, se graba).
  $("sd-slot").addEventListener("click", () => {
    if (["running", "paused", "break"].includes(state.sim)) setInput("SD_CARD", !state.levels.get("SD_CARD"));
  });
  // Teclado sobre la pantalla (y sobre la pantalla ampliada).
  for (const tft of [$("tft"), $("tft-zoom-canvas")]) {
    tft.addEventListener("keydown", (e) => {
      const sig = KEYMAP[e.key];
      if (!sig) return;
      e.preventDefault();
      if (!e.repeat) pressKey(sig, true);
    });
    tft.addEventListener("keyup", (e) => {
      const sig = KEYMAP[e.key];
      if (sig) pressKey(sig, false);
    });
  }
  wireTftZoom();
}

// ------------------------------------------------------------- nitidez de la TFT
// El canvas guarda los 320×170 píxeles del ST7789 y el navegador lo escala al
// tamaño de la placa. Con «pixelated» al achicar (placa chica, ventana
// angosta) el vecino más cercano salta filas y columnas enteras: desaparecen
// líneas de 1 px y trazos de letras. Por eso: pixelated solo si cada píxel
// del ST7789 ocupa al menos un píxel físico; si no, suavizado (promedia y no
// pierde nada).
function fitTftRendering(canvas) {
  if (!canvas) return;
  const w = canvas.getBoundingClientRect().width * (window.devicePixelRatio || 1);
  const mode = w >= canvas.width - 0.5 ? "pixelated" : "auto";
  if (canvas.style.imageRendering !== mode) canvas.style.imageRendering = mode;
}
window.JwsimTft = { fitRendering: fitTftRendering };

// Pantalla ampliada a escala entera: k×k píxeles físicos por píxel de la
// pantalla (ST7789 de la placa o, si la tarjeta la muestra, la DWIN), sin
// bordes desparejos (para mirar de cerca o grabar un video).
function wireTftZoom() {
  const box = $("tft-zoom");
  const cv = $("tft-zoom-canvas");
  const ctx = cv.getContext("2d");
  let k = 0;
  let raf = 0;
  let src = $("tft");
  // DWIN: escala libre (llena la ventana; +/−, rueda del mouse) hasta 137 %:
  // más grande ya se ve borrosa. ST7789: entera.
  const DWIN_ZOOM_MAX = 1.37;
  const dwin = () => src !== $("tft");
  let z = 0;
  const fit = () => Math.min((innerWidth * 0.96) / src.width, (innerHeight - 90) / src.height);
  const kMax = () => {
    const dpr = window.devicePixelRatio || 1;
    return Math.max(1, Math.floor(Math.min((innerWidth * 0.94 * dpr) / src.width, ((innerHeight - 90) * dpr) / src.height)));
  };
  const size = () => {
    if (dwin()) {
      z = Math.min(DWIN_ZOOM_MAX, Math.max(0.25, z || fit()));
      Object.assign(cv.style, { width: `${src.width * z}px`, height: `${src.height * z}px`, imageRendering: "auto" });
      $("tft-zoom-scale").textContent = `${Math.round(z * 100)} % · ${src.width}×${src.height} px`;
      $("tft-zoom-minus").disabled = z <= 0.25;
      $("tft-zoom-plus").disabled = z >= DWIN_ZOOM_MAX - 1e-6;
      return;
    }
    const dpr = window.devicePixelRatio || 1;
    k = Math.min(Math.max(1, k || kMax()), kMax());
    Object.assign(cv.style, { width: `${(src.width * k) / dpr}px`, height: `${(src.height * k) / dpr}px`, imageRendering: "" });
    $("tft-zoom-scale").textContent = `${k}× · ${src.width * k}×${src.height * k} px`;
    $("tft-zoom-minus").disabled = k <= 1;
    $("tft-zoom-plus").disabled = k >= kMax();
  };
  const zoomBy = (f) => {
    if (dwin()) z *= f;
    else k += f > 1 ? 1 : -1;
    size();
  };
  const step = () => {
    if (cv.width !== src.width || cv.height !== src.height) {
      Object.assign(cv, { width: src.width, height: src.height });
      size();
    }
    ctx.drawImage(src, 0, 0);
    raf = requestAnimationFrame(step);
  };
  const open = () => {
    src = boardDwin.visible() ?? $("tft");
    cv.style.cursor = dwin() ? "pointer" : "";
    box.hidden = false;
    k = 0;
    z = 0;
    size();
    cancelAnimationFrame(raf);
    step();
    cv.focus();
  };
  const close = () => {
    box.hidden = true;
    cancelAnimationFrame(raf);
    $("tft").focus();
  };
  // La DWIN ampliada también se toca.
  cv.addEventListener("pointerdown", (e) => {
    if (!dwin()) return;
    const r = cv.getBoundingClientRect();
    boardDwin.touchAt((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
  });
  // Rueda del mouse sobre la pantalla: acercar / alejar.
  cv.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15);
    },
    { passive: false },
  );
  $("tft").addEventListener("dblclick", open);
  $("tft-zoom-open").addEventListener("click", open);
  $("tft-zoom-close").addEventListener("click", close);
  $("tft-zoom-minus").addEventListener("click", () => zoomBy(1 / 1.25));
  $("tft-zoom-plus").addEventListener("click", () => zoomBy(1.25));
  box.addEventListener("click", (e) => e.target === box && close());
  window.addEventListener("resize", () => !box.hidden && size());
}

function setInput(signal, value) {
  // Las entradas cableadas en la escena las maneja la escena (G7).
  if (window.JwsimScene?.owns(signal)) return;
  state.levels.set(signal, value);
  renderSignal(signal, value);
  api.command({ type: "set", signal, value: value ? 1 : 0 });
}

function renderSignal(name, level) {
  const el = document.querySelector(`.io[data-signal="${name}"], .key[data-btn="${name}"], #sd-slot[data-signal="${name}"]`);
  if (el) el.classList.toggle("on", !!level);
  if (name === "SD_CARD") $("sd-slot").title = level ? "microSD insertada: clic para quitarla" : "Sin tarjeta: clic para insertarla";
}

function resetBoard() {
  state.levels.clear();
  for (const el of document.querySelectorAll(".io, .key")) el.classList.remove("on");
  $("sd-slot").classList.add("on");   // la placa arranca con la tarjeta puesta
  clearDisplay();
}

// ------------------------------------------------------------- editor
function languageFor(name) {
  // ST/IL de OpenPLC: el resaltado de Pascal es el más parecido de Monaco.
  if (/\.(ino|c|cpp|h|hpp)$/i.test(name)) return "cpp";
  if (/\.(st|il)$/i.test(name)) return "pascal";
  return /\.md$/i.test(name) ? "markdown" : "plaintext";
}
// Código C/C++ del sketch (no las notas .md/.txt): autocompletado y breakpoints.
const isCodeFile = (name) => /\.(ino|c|cpp|h|hpp)$/i.test(name);
const mainFileName = () => (state.sketch && !state.sketch.openplc ? `${state.sketch.name}.ino` : null);

function addModel(f) {
  const model = monacoRef.editor.createModel(f.content, languageFor(f.name), monacoRef.Uri.file(f.path));
  model.onDidChangeContent(() => renderTabs());
  state.models.set(f.name, model);
  state.saved.set(f.name, f.content);
  return model;
}

function removeModel(name) {
  const model = state.models.get(name);
  if (!model) return;
  if (state.bpDecos.get(name)?.length) api.dbgSetBreakpoints(model.uri.fsPath, []).catch(() => {});
  if (state.lineDecos.has(name)) setCurrentLine(null);
  state.models.delete(name);
  state.saved.delete(name);
  state.bpDecos.delete(name);
  state.bpVerified.delete(name);
  if (state.active === name) showFile(state.models.keys().next().value);
  else renderTabs();
  model.dispose();
}

function loadSketch(sketch) {
  if (!sketch) return;
  stopSim();
  if (state.sim === "error") setStatus("idle", "Detenido");
  $("sb-build").textContent = "";
  state.project = null;
  state.pendingProjectReload = null;
  state.pendingInputs = null;
  api.watchProject?.(null);
  showProjectStatus();
  for (const m of state.models.values()) m.dispose();
  state.models.clear();
  state.bpDecos.clear();
  state.bpVerified.clear();
  state.lineDecos.clear();
  state.saved.clear();
  state.naming = null;
  state.sketch = sketch;
  if (state.guide) renderTheory(null); // la guía es de la lección abierta
  for (const f of sketch.files) addModel(f);
  state.exe = null;
  // Proyecto OpenPLC (G6): el texto estructurado (.st) se edita aquí; Ladder
  // y FBD, en el OpenPLC Editor (al guardar allí se recompila aquí).
  window.JwsimTabs?.onProgram(!!sketch.openplc);
  if (sketch.openplc) {
    const st = sketch.files.every((f) => /\.st$/i.test(f.name));
    consoleWrite(
      st
        ? `[jwsim] proyecto OpenPLC en texto estructurado: se edita aquí o en el OpenPLC Editor (${sketch.dir})\n`
        : `[jwsim] proyecto OpenPLC: se edita en el OpenPLC Editor (Abrir proyecto → ${sketch.dir}); al guardar allí se recompila aquí\n`,
      "sys",
    );
  }
  showFile(sketch.files[0].name);
  clearProblems();
  $("build-log").textContent = "";
  $("sb-sketch").textContent = sketch.dir;
  document.title = `${sketch.name} — JWPLC Sim`;
  window.JwsimScene?.markSaved?.();
  updateDirtyUi();
  api.watch(sketch.dir);
}

// En un proyecto OpenPLC solo el texto estructurado se edita en el Sim.
const isReadOnlyFile = (name) => !!state.sketch?.openplc && !/\.st$/i.test(name);

// Contactos y bobinas de E/S de la placa en el diagrama: en verde con la señal en 1.
function paintPlcDiagram(names) {
  if (typeof ldSidePaint === "function") ldSidePaint();
  const box = $("plc-diagram-body");
  if (!box || $("plc-diagram").hidden) return;
  if (state.ldView) return paintLadder();
  for (const el of box.querySelectorAll(names ? names.map((n) => `[data-sig="${n}"]`).join(",") : "[data-sig]")) {
    el.classList.toggle("on", !!state.levels.get(el.dataset.sig));
    const f = state.forced.get(el.dataset.sig);
    el.classList.toggle("forced", f !== undefined);
  }
}

// Ladder con el aspecto del OpenPLC Editor (plc-diagram.cjs ladderView): en
// vivo, como su depurador, verde lo que está en 1 y la corriente que pasa,
// azul lo que está en 0; forzado en verde oliva / azul claro. Solo mientras
// corre la simulación; se conocen las E/S de la placa (AT %IX0.n / %QX0.n).
function paintLadder(box = $("plc-diagram-body"), text = state.ldView) {
  const live = ["running", "paused", "break"].includes(state.sim);
  box.classList.toggle("ld-live", live);
  // E/S de la placa por su nivel; el resto (marcas, bloques) por el
  // depurador del OpenPLC (plcVal, ladder-edit.js).
  const valueOf = (d) => {
    if (!live) return undefined;
    const sig = ldSig(d);
    if (sig) return !!state.levels.get(sig);
    const v = plcVal(d.variable?.name);
    return typeof v === "boolean" ? v : undefined;
  };
  const pinValue = (inst, pin) => {
    const v = plcVal(`${inst}.${pin}`);
    return typeof v === "boolean" ? v : undefined;
  };
  const flow = live ? window.JwsimPlcDiagram.ladderFlow(text, valueOf, pinValue) : { edges: new Map(), nodes: new Map() };
  for (const el of box.querySelectorAll("[data-live]")) {
    const v = live ? plcVal(el.dataset.live) : undefined;
    el.textContent = plcFmt(v);
    el.classList.toggle("on", v === true);
  }
  for (const el of box.querySelectorAll(".ld-edge")) el.classList.toggle("on", flow.edges.get(el.dataset.edge) === true);
  for (const el of box.querySelectorAll(".ld-el")) {
    const v = flow.nodes.get(el.dataset.node);
    const neg = el.dataset.variant === "negated";
    const shown = v === undefined ? undefined : neg ? !v : v;
    const f = el.dataset.sig ? state.forced.get(el.dataset.sig) : undefined;
    el.classList.toggle("on", f === undefined && shown === true);
    el.classList.toggle("off", f === undefined && shown === false);
    el.classList.toggle("forced-1", live && f !== undefined && !!f);
    el.classList.toggle("forced-0", live && f !== undefined && !f);
    el.classList.toggle("forced", f !== undefined);
  }
}

// Forzar desde el Ladder/FBD en vivo (clic derecho en un contacto o bobina de
// E/S de la placa): Force True / Force False / Release, como en OpenPLC y en
// el plano IEC. Usa el mismo forzado que la tabla de E/S.
function plcSigAt(ev) {
  for (const el of $("plc-diagram-body").querySelectorAll("[data-sig]")) {
    const r = el.getBoundingClientRect();
    if (ev.clientX >= r.left - 2 && ev.clientX <= r.right + 2 && ev.clientY >= r.top - 2 && ev.clientY <= r.bottom + 2) return el.dataset.sig;
  }
  return null;
}
function openPlcForce(sig, ev) {
  const menu = $("plc-force-menu");
  const running = ["running", "paused", "break"].includes(state.sim);
  const now = state.forced.get(sig);
  const kind = sig.startsWith("I") ? "Entrada" : "Salida";
  const st = now === undefined ? "libre" : `forzada a ${now ? 1 : 0}`;
  menu.innerHTML =
    `<div class="iec-edit-h">Forzar ${kind} ${sig.replace("_", ".")} <span class="muted">(${st})</span></div>` +
    `<button data-v="1"${running ? "" : " disabled"}>Force True</button>` +
    `<button data-v="0"${running ? "" : " disabled"}>Force False</button>` +
    `<button data-v="x"${running && now !== undefined ? "" : " disabled"}>Release (liberar)</button>` +
    `<div class="iec-edit-foot">${running ? "Queda forzada hasta liberarla, como en OpenPLC." : "Pulse ▶ Ejecutar para forzar."}</div>`;
  menu.dataset.sig = sig;
  // También se abre desde el Ladder en vivo lateral (Esquema y Planta 3D), donde el
  // panel del programa está oculto: el menú vive en <body>.
  if (menu.parentElement !== document.body) document.body.appendChild(menu);
  menu.hidden = false;
  const w = menu.offsetWidth;
  const h = menu.offsetHeight;
  menu.style.left = `${Math.max(8, Math.min(ev.clientX + 8, window.innerWidth - w - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(ev.clientY + 8, window.innerHeight - h - 8))}px`;
}
function wirePlcForce() {
  const body = $("plc-diagram-body");
  plcFitObs ??= new ResizeObserver(() => fitPlcDiagram());
  plcFitObs.observe(body);
  const menu = $("plc-force-menu");
  body.addEventListener("contextmenu", (ev) => {
    const sig = plcSigAt(ev);
    if (!sig) return;
    ev.preventDefault();
    openPlcForce(sig, ev);
  });
  menu.addEventListener("click", (ev) => {
    const b = ev.target.closest("button[data-v]");
    if (!b || b.disabled) return;
    const sig = menu.dataset.sig;
    setForce(sig, b.dataset.v === "x" ? null : Number(b.dataset.v));
    menu.hidden = true;
    paintPlcDiagram([sig]);
  });
  document.addEventListener("pointerdown", (ev) => {
    if (!menu.hidden && !ev.target.closest("#plc-force-menu")) menu.hidden = true;
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") menu.hidden = true;
  });
}

// Tamaño del diagrama: un poco más grande que en la wiki (se lee a la
// distancia del editor). En Ladder todos los peldaños con la misma escala,
// achicada lo justo para que el más ancho entre en el panel sin barra.
function fitPlcDiagram() {
  const body = $("plc-diagram-body");
  const svgs = [...body.querySelectorAll("svg")];
  if (!svgs.length) return;
  const ld = body.classList.contains("is-ladder");
  if (!ld) {
    const vb = svgs[0].viewBox.baseVal;
    if (vb?.width) svgs[0].style.width = `${Math.round(vb.width * 1.35)}px`;
    return;
  }
  const widest = Math.max(...svgs.map((s) => s.viewBox.baseVal.width || 0));
  // Ancho útil: panel menos sus márgenes y los de la tarjeta (~64 px).
  const room = Math.max(240, body.clientWidth - 64);
  const k = Math.max(0.8, Math.min(1.25, room / widest));
  for (const svg of svgs) {
    const vb = svg.viewBox.baseVal;
    svg.style.width = `${Math.round(vb.width * k)}px`;
    svg.style.height = `${Math.round(vb.height * k)}px`;
  }
}
let plcFitObs = null;

// Ladder (.ld) y FBD (.fbd): se muestra el diagrama; «Ver como texto» deja el JSON.
const isDiagramFile = (name) => !!state.sketch?.openplc && /\.(ld|fbd)$/i.test(name) && !!window.JwsimPlcDiagram;
function renderPlcDiagram(name) {
  const box = $("plc-diagram");
  const diagram = isDiagramFile(name);
  const show = diagram && !state.plcText;
  ldEditSync(name, show && /\.ld$/i.test(name));
  box.hidden = !diagram;
  box.classList.toggle("as-text", diagram && !!state.plcText);
  $("plc-diagram-body").hidden = !show;
  $("plc-diagram-text").textContent = state.plcText ? "Ver el diagrama" : "Ver como texto";
  const wasHidden = $("editor").hidden;
  $("editor").hidden = show;
  if (!show) {
    if (wasHidden) requestAnimationFrame(() => editor.layout());
    return;
  }
  try {
    const text = state.models.get(name)?.getValue() ?? "";
    const ld = /\.ld$/i.test(name);
    state.ldView = ld ? text : null;
    // Ladder: vista o modo edición (ladder-edit.js).
    $("plc-diagram-body").innerHTML = ld ? ldHtml(text) : window.JwsimPlcDiagram.fbdSvg(text);
    $("plc-diagram-body").classList.toggle("is-ladder", ld);
    fitPlcDiagram();
    paintPlcDiagram();
  } catch (err) {
    state.ldView = null;
    $("plc-diagram-body").textContent = `No se pudo dibujar el diagrama: ${err.message}`;
  }
}

function showFile(name) {
  state.active = name;
  editor.updateOptions({ readOnly: isReadOnlyFile(name) });
  renderPlcDiagram(name);
  editor.setModel(state.models.get(name));
  renderTabs();
}

function renderTabs() {
  const tabs = $("tabs");
  tabs.textContent = "";
  for (const [name, model] of state.models) {
    const t = document.createElement("div");
    t.className = "tab";
    if (name === state.active) t.classList.add("active");
    if (model.getValue() !== state.saved.get(name)) t.classList.add("dirty");
    t.dataset.file = name;
    t.title = isCodeFile(name) ? name : `${name} · nota del sketch, no se compila`;
    const label = document.createElement("span");
    label.textContent = name;
    t.appendChild(label);
    t.addEventListener("click", () => showFile(name));
    if (mainFileName() && name !== mainFileName()) {
      const x = document.createElement("button");
      x.className = "tab-close";
      x.textContent = "×";
      x.title = `Eliminar ${name} del sketch`;
      x.setAttribute("aria-label", `Eliminar ${name}`);
      x.addEventListener("click", (e) => {
        e.stopPropagation();
        deleteSketchFile(name);
      });
      t.appendChild(x);
    }
    tabs.appendChild(t);
  }
  updateDirtyUi();
  if (!mainFileName()) return;
  if (state.naming) {
    tabs.appendChild(state.naming);
    return;
  }
  const add = document.createElement("button");
  add.className = "tab-add";
  add.id = "tab-add";
  add.textContent = "+";
  add.title = "Nuevo archivo en el sketch (Ctrl+Mayús+N): .ino, .h, .c, .cpp, .md o .txt";
  add.setAttribute("aria-label", "Nuevo archivo en el sketch");
  add.addEventListener("click", () => promptNewFile());
  tabs.appendChild(add);
}

// ------------------------------------------------------------- archivos del sketch
// Nuevo archivo: un campo en la barra de pestañas (Electron no tiene prompt()).
// Enter lo crea; Esc o perder el foco lo cancela.
function promptNewFile() {
  if (!mainFileName()) return;
  window.JwsimTabs?.select("program");
  if (state.naming) return state.naming.querySelector("input").focus();
  const box = document.createElement("form");
  box.className = "tab-naming";
  const input = document.createElement("input");
  input.id = "tab-new-name";
  input.placeholder = "nombre.h";
  input.spellcheck = false;
  input.title = "Sin extensión se crea una pestaña .ino. Enter para crear, Esc para cancelar";
  box.appendChild(input);
  const close = () => {
    state.naming = null;
    renderTabs();
  };
  let busy = false;
  box.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy) return;
    busy = true;
    try {
      await createSketchFile(input.value);
      close();
    } catch (err) {
      input.classList.add("invalid");
      input.title = cleanError(err);
      consoleWrite(`[jwsim] ${cleanError(err)}\n`, "fatal");
      input.focus();
    } finally {
      busy = false;
    }
  });
  input.addEventListener("input", () => input.classList.remove("invalid"));
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close();
  });
  input.addEventListener("blur", () => setTimeout(() => !busy && state.naming === box && close(), 0));
  state.naming = box;
  renderTabs();
  input.focus();
}

async function createSketchFile(name) {
  const f = await api.addFile(state.sketch.dir, name);
  addModel(f);
  showFile(f.name);
  consoleWrite(`[jwsim] ${f.name} agregado al sketch${isCodeFile(f.name) ? "" : " (nota: no se compila)"}\n`, "sys");
  return f.name;
}

async function importSketchFiles() {
  if (!mainFileName()) return;
  try {
    const { added, skipped } = await api.importFiles(state.sketch.dir);
    for (const f of added) addModel(f);
    if (added.length) showFile(added[added.length - 1].name);
    for (const f of added) consoleWrite(`[jwsim] ${f.name} agregado al sketch\n`, "sys");
    for (const s of skipped) consoleWrite(`[jwsim] no se agregó ${s}\n`, "fatal");
  } catch (err) {
    consoleWrite(`[jwsim] ${cleanError(err)}\n`, "fatal");
  }
}

async function deleteSketchFile(name, { ask = true } = {}) {
  if (!state.models.has(name)) return false;
  if (ask && !confirm(`¿Eliminar ${name} del sketch?\n\nEl archivo se mueve a la papelera.`)) return false;
  try {
    await api.deleteFile(state.sketch.dir, name);
    removeModel(name);
    consoleWrite(`[jwsim] ${name} eliminado del sketch (está en la papelera)\n`, "sys");
    return true;
  } catch (err) {
    consoleWrite(`[jwsim] ${cleanError(err)}\n`, "fatal");
    return false;
  }
}

async function saveSketch() {
  if (!state.sketch) return;
  // Los .ld se guardan también: se editan en el editor Ladder del Sim.
  const files = [...state.models].filter(([name, m]) => !isReadOnlyFile(name) || (/\.ld$/i.test(name) && m.getValue() !== state.saved.get(name))).map(([name, m]) => ({ name, content: m.getValue() }));
  if (!files.length) return;
  await api.save({ dir: state.sketch.dir, files });
  for (const f of files) state.saved.set(f.name, f.content);
  renderTabs();
}

// ------------------------------------------------------------- diagnósticos
function clearProblems() {
  $("problems").textContent = "";
  $("problems-count").textContent = "";
  $("problems-count").className = "badge";
  for (const m of state.models.values()) monacoRef.editor.setModelMarkers(m, "gcc", []);
}

function showProblems(diags) {
  clearProblems();
  const byFile = new Map();
  const relevant = diags.filter((d) => d.severity !== "note");
  for (const d of relevant) {
    const fileName = [...state.models.keys()].find((n) => normPath(state.models.get(n).uri.fsPath) === normPath(d.file));
    const li = document.createElement("li");
    li.className = d.severity;
    li.textContent = `${fileName ?? d.file}:${d.line}:${d.column}  ${d.message}`;
    if (fileName) {
      li.addEventListener("click", () => {
        showFile(fileName);
        editor.revealLineInCenter(d.line);
        editor.setPosition({ lineNumber: d.line, column: d.column });
        editor.focus();
      });
      if (!byFile.has(fileName)) byFile.set(fileName, []);
      byFile.get(fileName).push({
        severity: d.severity === "error" ? monacoRef.MarkerSeverity.Error : monacoRef.MarkerSeverity.Warning,
        message: d.message,
        startLineNumber: d.line,
        startColumn: d.column,
        endLineNumber: d.line,
        endColumn: d.column + 1,
      });
    }
    $("problems").appendChild(li);
  }
  for (const [name, markers] of byFile) monacoRef.editor.setModelMarkers(state.models.get(name), "gcc", markers);
  const errors = relevant.filter((d) => d.severity === "error").length;
  $("problems-count").textContent = relevant.length ? String(relevant.length) : "";
  $("problems-count").className = `badge ${errors ? "error" : relevant.length ? "warning" : ""}`;
  $("problems-count").title = `${errors} error${errors === 1 ? "" : "es"} · ${relevant.length - errors} aviso${relevant.length - errors === 1 ? "" : "s"}`;
  const first = relevant.find((d) => d.severity === "error");
  if (first) $("problems").firstChild?.click();
}

// ------------------------------------------------------------- simulación
// Niveles de entradas a conservar al recompilar ("la escena").
function currentInputs() {
  const out = {};
  for (let k = 0; k < 8; k++) if (state.levels.get(`I0_${k}`)) out[`I0_${k}`] = 1;
  return out;
}

async function buildAndRun({ keepScene = false, replay = null } = {}) {
  if (!state.sketch || state.sim === "building") return false;
  // Ejecutar vuelve al simulador: se sale de en vivo.
  if (state.live) await liveStop("En vivo detenido");
  const scene = replay ? {} : keepScene ? currentInputs() : (state.pendingInputs ?? {});
  state.pendingInputs = null;
  await saveSketch();
  await api.stop();
  resetBoard();
  resetSession();
  setStatus("building", "Compilando…");
  // El panel inferior sigue a la compilación: Compilación mientras compila,
  // Problemas si falla y, si compila, Serie (o la vista que tenía el usuario).
  const before = state.view;
  setView("build");
  $("build-log").textContent = "";
  clearProblems();
  const r = await api.build(state.sketch.dir);
  buildWatch.stop();
  $("sb-build").textContent = r.ok ? `Compilado en ${(r.ms / 1000).toFixed(1)} s` : r.cancelled ? "Compilación cancelada" : "Compilación con errores";
  if (r.ms) $("build-log").textContent += `\n[build] ${r.ok ? "compilado" : "terminó"} en ${(r.ms / 1000).toFixed(1)} s\n`;
  if (r.cancelled) {
    setStatus("idle", "Compilación cancelada");
    setView(before);
    return false;
  }
  if (!r.ok) {
    setStatus("error", "Error de compilación");
    $("build-log").textContent += `\n${r.message}\n${r.output}`;
    $("build-log").scrollTop = $("build-log").scrollHeight;
    showProblems(r.diagnostics ?? []);
    // Error sin línea del sketch (librería que falta, enlace…): igual va a Problemas.
    if (!$("problems").childElementCount && r.message) {
      const li = document.createElement("li");
      li.className = "error";
      li.textContent = r.message.trim();
      $("problems").appendChild(li);
      $("problems-count").textContent = "1";
      $("problems-count").className = "badge error";
    }
    setView("problems");
    setDockCollapsed(false);
    return false;
  }
  if (r.diagnostics?.length) showProblems(r.diagnostics);
  setView(["problems", "build"].includes(before) ? "console" : before);
  state.exe = r.exe;
  $("build-log").textContent += `\nOK · ${r.libraries.length} librerías del package\n`;
  consoleClear();
  resetBuses();
  // Breakpoints con las líneas actuales (las ediciones los desplazan).
  for (const name of state.models.keys()) await api.dbgSetBreakpoints(state.models.get(name).uri.fsPath, bpLines(name));
  state.replay = replay;
  if (replay) consoleWrite(`[jwsim] reproduciendo ${replay.file}${replay.t_ns ? ` hasta t=${fmtTime(replay.t_ns)}` : ""}\n`, "sys");
  const sceneSpec = replay ? null : (window.JwsimScene?.specForRun() ?? null);
  // Falla G9 "RTC sin batería": vale para el arranque.
  const rtc = replay?.rtc ?? ($("fault-rtc").checked ? "sin-bateria" : null);
  const started = await api.start(r.exe, replay?.file, sceneProjectFile(), rtc, sceneSpec);
  window.JwsimScene?.onStart(started);
  if (started?.error) {
    setStatus("error", "Escena inválida");
    consoleWrite(`[jwsim] ${started.error}\n`, "fatal");
    return false;
  }
  state.sessionRtc = started?.rtc ?? null;
  // Falla G9 "ruido en RS-485" elegida antes de iniciar (se graba como entrada).
  if (!replay && Number($("fault-noise").value) > 0) api.command({ type: "noise", port: 2, rate: Number($("fault-noise").value), seed: 1 });
  if (state.view === "buses") api.command({ type: "subscribe", buses: 1 });
  // La escena se aplica en t = 0, antes de que corra el firmware.
  for (const [signal, v] of Object.entries(scene)) {
    if (!v) continue;
    state.levels.set(signal, true);
    renderSignal(signal, true);
    api.command({ type: "set", signal, value: 1 });
  }
  api.command({ type: "run", speed: state.speed, ...(replay?.t_ns ? { until_ns: replay.t_ns } : {}) });
  setStatus("running", replay ? "Reproduciendo" : "Ejecutando");
  return true;
}

function togglePause() {
  if (state.sim === "running") {
    api.command({ type: "pause" });
    setStatus("paused", "En pausa");
  } else if (state.sim === "paused") {
    api.command({ type: "run", speed: state.speed });
    setStatus("running", "Ejecutando");
  }
}

function stopSim() {
  if (state.live) {
    liveStop("En vivo detenido");
    return;
  }
  // Mientras compila, Detener cancela la compilación (como en Arduino IDE).
  if (state.sim === "building") {
    api.buildCancel?.();
    return;
  }
  api.stop();
  clearDebugView();
  if (state.sim === "running" || state.sim === "paused" || state.sim === "break") setStatus("idle", "Detenido");
}

function setInputMode(mode) {
  state.inputMode = mode;
  for (const o of document.querySelectorAll(".mode .seg[data-mode]")) {
    o.classList.toggle("active", o.dataset.mode === mode);
    o.setAttribute("aria-checked", String(o.dataset.mode === mode));
  }
}

function setSpeed(speed) {
  state.speed = speed;
  window.JwsimSound?.buzzerStop();   // el agendado del buzzer se recalibra
  $("sel-speed").value = String(speed);
  if (state.sim === "running") api.command({ type: "run", speed });
}

// ------------------------------------------------------------- depuración (G3)
// Líneas con breakpoint según las decoraciones (siguen las ediciones).
function bpLines(name) {
  const model = state.models.get(name);
  const ids = state.bpDecos.get(name) ?? [];
  const lines = ids.map((id) => model.getDecorationRange(id)?.startLineNumber).filter(Boolean);
  return [...new Set(lines)].sort((a, b) => a - b);
}

function renderBreakpoints(name, lines) {
  const model = state.models.get(name);
  const verified = state.dbgAttached ? state.bpVerified.get(name) : null;
  const decos = lines.map((line) => ({
    range: new monacoRef.Range(line, 1, line, 1),
    options: {
      glyphMarginClassName: verified && !verified.has(line) ? "bp-glyph unverified" : "bp-glyph",
      glyphMarginHoverMessage: { value: verified && !verified.has(line) ? "Breakpoint sin código asociado" : "Breakpoint" },
      stickiness: monacoRef.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
    },
  }));
  state.bpDecos.set(name, model.deltaDecorations(state.bpDecos.get(name) ?? [], decos));
}

async function toggleBreakpoint(name, line) {
  if (!state.models.has(name)) return;
  const lines = bpLines(name);
  const i = lines.indexOf(line);
  if (i >= 0) lines.splice(i, 1);
  else lines.push(line);
  renderBreakpoints(name, lines);
  try {
    const verified = await api.dbgSetBreakpoints(state.models.get(name).uri.fsPath, lines);
    if (Array.isArray(verified)) {
      state.bpVerified.set(name, new Set(verified));
      renderBreakpoints(name, bpLines(name));
    }
  } catch (err) {
    consoleWrite(`[jwsim] ${cleanError(err)}\n`, "fatal");
  }
}

function cleanError(err) {
  return String(err.message ?? err).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
}

function fileNameOf(path) {
  if (!path) return null;
  return [...state.models.keys()].find((n) => normPath(state.models.get(n).uri.fsPath) === normPath(path)) ?? null;
}

function setCurrentLine(name, line) {
  for (const [n, ids] of state.lineDecos) state.models.get(n)?.deltaDecorations(ids, []);
  state.lineDecos.clear();
  if (!name) return;
  if (state.active !== name) showFile(name);
  const ids = state.models.get(name).deltaDecorations([], [
    { range: new monacoRef.Range(line, 1, line, 1), options: { isWholeLine: true, className: "dbg-line", linesDecorationsClassName: "dbg-arrow" } },
  ]);
  state.lineDecos.set(name, ids);
  editor.revealLineInCenterIfOutsideViewport(line);
}

function clearDebugView() {
  setCurrentLine(null);
  state.frameId = null;
  $("dbg-stack").textContent = "";
  $("dbg-vars").innerHTML = `<div class="empty">${state.dbgAttached ? "En ejecución: se muestran al detenerse." : "Ponga un breakpoint (F9 o clic en el margen) o interrumpa con Ctrl+F8."}</div>`;
}

async function onDbgStopped({ reason }) {
  const labels = { breakpoint: "En breakpoint", step: "Paso a paso", pause: "Interrumpido" };
  setStatus("break", labels[reason] ?? "Detenido (depurador)");
  let frames = [];
  try {
    frames = await api.dbgStack();
  } catch (err) {
    consoleWrite(`[jwsim] ${cleanError(err)}\n`, "fatal");
  }
  const list = $("dbg-stack");
  list.textContent = "";
  // Los marcos sin símbolo (arranque de las fibras del planificador) no aportan.
  for (const f of frames.filter((x) => !/^\?+$/.test(x.name))) {
    const li = document.createElement("li");
    li.dataset.id = f.id;
    li.textContent = f.name;
    const loc = document.createElement("span");
    loc.className = "loc";
    loc.textContent = f.path ? `${f.path.split(/[\\/]/).pop()}:${f.line}` : "";
    li.appendChild(loc);
    li.addEventListener("click", () => selectFrame(f));
    list.appendChild(li);
  }
  // Primer marco con código del sketch (al interrumpir puede estar en el HAL).
  const mine = frames.find((f) => fileNameOf(f.path)) ?? frames[0];
  if (mine) await selectFrame(mine);
  if (state.view !== "watch") setView("debug");
}

async function selectFrame(f) {
  state.frameId = f.id;
  for (const li of $("dbg-stack").children) li.classList.toggle("active", Number(li.dataset.id) === f.id);
  const name = fileNameOf(f.path);
  setCurrentLine(name, f.line);
  const box = $("dbg-vars");
  box.textContent = "";
  try {
    const names = { Locals: "Locales", Arguments: "Argumentos", Globals: "Globales", Static: "Estáticas" };
    for (const sc of await api.dbgScopes(f.id)) {
      if (sc.lazy) {
        // Ámbito grande (p. ej. globales): plegado hasta que se abra.
        box.appendChild(varNode({ name: names[sc.name] ?? sc.name, value: "", type: "", ref: sc.ref }, 0, true));
        continue;
      }
      const head = document.createElement("div");
      head.className = "node scope";
      head.textContent = names[sc.name] ?? sc.name;
      box.appendChild(head);
      for (const v of sc.vars) box.appendChild(varNode(v, 1));
      if (!sc.vars.length) head.textContent += " (vacío)";
    }
  } catch (err) {
    box.innerHTML = `<div class="empty"></div>`;
    box.firstChild.textContent = cleanError(err);
  }
  await refreshWatchValues();
}

function varNode(v, depth, isScope = false) {
  const wrap = document.createElement("div");
  const row = document.createElement("div");
  row.className = "node";
  row.style.paddingLeft = `${8 + depth * 12}px`;
  const tog = document.createElement("span");
  tog.className = "toggle";
  tog.textContent = v.ref ? "▸" : "";
  const name = document.createElement("span");
  name.className = "name";
  name.textContent = v.name;
  const val = document.createElement("span");
  val.className = "val";
  val.textContent = isScope ? "" : ` = ${v.value}`;
  if (isScope) name.className = "scope";
  const type = document.createElement("span");
  type.className = "type";
  type.textContent = v.type;
  row.append(tog, name, val, type);
  wrap.appendChild(row);
  if (v.ref) {
    let open = false;
    let kids = null;
    tog.addEventListener("click", async () => {
      open = !open;
      tog.textContent = open ? "▾" : "▸";
      if (open && !kids) {
        kids = document.createElement("div");
        for (const c of await api.dbgVariables(v.ref)) kids.appendChild(varNode(c, depth + 1));
        wrap.appendChild(kids);
      }
      if (kids) kids.hidden = !open;
    });
  }
  return wrap;
}

function dbgCommand(cmd) {
  if (cmd === "pause" ? state.sim !== "running" : state.sim !== "break") return;
  if (cmd !== "pause") {
    setCurrentLine(null);
    setStatus("running", "Ejecutando");
  }
  api.dbgCommand(cmd).catch((err) => consoleWrite(`[jwsim] ${cleanError(err)}\n`, "fatal"));
}

// ------------------------------------------------------------- observación y forzado
const IO_SIGNALS = [...Array(8).keys()].map((k) => `I0_${k}`).concat([...Array(8).keys()].map((k) => `Q0_${k}`));
const watchCells = new Map(); // señal o expresión -> celda de valor

// Pestaña «E/S y variables»: entradas y salidas en tablas al estilo de la
// tabla de forzado de un PLC (valor, estado y Forzar 0/1 · Liberar) y, al
// lado, las variables del sketch que se observan.
/** Descripción de cada E/S según la escena (SQ1 · Final de carrera, KM1 · Contactor…). */
window.updateIoDescriptions = () => {
  const map = window.JwsimScene?.ioMap?.() ?? {};
  for (const td of document.querySelectorAll(".io-table td.io-desc")) {
    const sig = td.parentElement.dataset.signal;
    const text = map[sig]?.text ?? "";
    if (td.textContent !== text) td.textContent = text;
    td.title = text;
  }
};
/** Proyecto abierto (para el modo Diagnóstico: órdenes de trabajo del .jwsim). */
window.JwsimProject = () => state.project?.project ?? null;
// Carpeta contra la que se resuelven las rutas relativas de la escena (p. ej.
// el paquete de una pantalla DWIN). Abrir otro código (loadSketch) cierra el
// proyecto pero deja la escena cargada: sus rutas siguen siendo las del
// proyecto del que vino, o al volver a ejecutar se buscarían en la carpeta
// del Sim («PAQUETE NO ENCONTRADO»).
const sceneProjectFile = () => state.project?.file ?? state.sceneProjectFile ?? null;
window.JwsimProjectFile = sceneProjectFile;

function renderWatch() {
  watchCells.clear();
  for (const id of ["io-in-rows", "io-out-rows"]) $(id).textContent = "";
  for (const sig of IO_SIGNALS) {
    const tr = document.createElement("tr");
    tr.dataset.signal = sig;
    const name = document.createElement("td");
    name.className = "sig";
    name.textContent = sig.replace("_", ".");
    // Qué equipo está en esa E/S (siguiendo el cableado de la escena).
    const desc = document.createElement("td");
    desc.className = "io-desc";
    const val = document.createElement("td");
    val.className = "value";
    const st = document.createElement("td");
    st.className = "state";
    const f = document.createElement("td");
    f.className = "force";
    for (const [label, v] of [["0", 0], ["1", 1], ["Liberar", null]]) {
      const b = document.createElement("button");
      b.className = `seg ${v === null ? "free" : `f${v}`}`;
      b.textContent = label;
      b.title = v === null ? "Quitar el forzado: la señal vuelve a seguir al programa o a la escena" : `Forzar a ${v}`;
      b.addEventListener("click", () => setForce(sig, v));
      f.appendChild(b);
    }
    tr.append(name, desc, val, st, f);
    $(sig.startsWith("I") ? "io-in-rows" : "io-out-rows").appendChild(tr);
    watchCells.set(sig, val);
    updateWatchSignal(sig);
  }
  window.updateIoDescriptions();
  const body = $("watch-rows");
  body.textContent = "";
  if (!state.watches.length) {
    const tr = document.createElement("tr");
    tr.className = "empty";
    tr.innerHTML = `<td colspan="3"></td>`;
    tr.firstChild.textContent = "Agregue una variable global del sketch para ver su valor mientras corre.";
    body.appendChild(tr);
  }
  for (const expr of state.watches) {
    const tr = document.createElement("tr");
    const name = document.createElement("td");
    name.textContent = expr;
    const val = document.createElement("td");
    val.className = "value";
    val.textContent = "—";
    const del = document.createElement("td");
    const b = document.createElement("button");
    b.className = "ghost small del";
    b.textContent = "Quitar";
    b.addEventListener("click", () => {
      state.watches = state.watches.filter((w) => w !== expr);
      renderWatch();
    });
    del.appendChild(b);
    tr.append(name, val, del);
    body.appendChild(tr);
    watchCells.set(`expr:${expr}`, val);
  }
}

function updateWatchSignal(sig) {
  const cell = watchCells.get(sig);
  if (!cell) return;
  const forced = state.forced.get(sig);
  const on = !!state.levels.get(sig);
  cell.innerHTML = `<span class="lvl ${on ? "on" : "off"}"></span>`;
  cell.firstChild.textContent = on ? "1 · ON" : "0 · OFF";
  const tr = cell.parentElement;
  tr.classList.toggle("forced", forced !== undefined);
  tr.querySelector(".state").textContent = forced !== undefined ? `Forzada a ${forced}` : "Libre";
  for (const b of tr.querySelectorAll(".force .seg")) {
    const v = b.classList.contains("free") ? undefined : b.classList.contains("f1") ? 1 : 0;
    b.classList.toggle("active", v !== undefined && v === forced);
    if (v === undefined) b.disabled = forced === undefined;
  }
}

function setForce(signal, value) {
  if (!["running", "paused", "break"].includes(state.sim)) return;
  if (value === null) {
    state.forced.delete(signal);
    api.command({ type: "unforce", signal });
  } else {
    state.forced.set(signal, value);
    api.command({ type: "force", signal, value });
  }
  const el = document.querySelector(`.io[data-signal="${signal}"]`);
  el?.classList.toggle("forced", value !== null);
  paintPlcDiagram([signal]);
  if (el) el.title = value === null ? el.title.replace(/ · forzada.*$/, "") : `${el.title.replace(/ · forzada.*$/, "")} · forzada a ${value}`;
  updateWatchSignal(signal);
}

// Forzado de E/S para el plano IEC (clic derecho: Force True/False/Release).
window.JwsimForce = { set: (signal, value) => setForce(signal, value), get: (signal) => state.forced.get(signal) };

function setWatchValues(values) {
  if (!values) return;
  for (const [expr, v] of Object.entries(values)) {
    const cell = watchCells.get(`expr:${expr}`);
    if (cell) cell.textContent = v;
  }
}

async function refreshWatchValues() {
  if (!state.watches.length) return;
  try {
    if (state.sim === "break") setWatchValues(await api.dbgEvaluate(state.watches, state.frameId));
    else if (state.sim === "running" && state.view === "watch") setWatchValues(await api.dbgSample(state.watches));
  } catch (err) {
    for (const w of state.watches) {
      const cell = watchCells.get(`expr:${w}`);
      if (cell) cell.textContent = `‹${cleanError(err)}›`;
    }
  }
}

// Sesión nueva: sin forzados, grabación vacía.
function resetSession() {
  state.forced.clear();
  for (const el of document.querySelectorAll(".io.forced")) el.classList.remove("forced");
  state.record = [];
  $("rec-info").textContent = "● 0 eventos";
  state.replay = null;
  clearDebugView();
  renderWatch();
}

// ------------------------------------------------------------- grabación
function requestHash() {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      state.hashWaiter = null;
      reject(new Error("la simulación no respondió (¿detenida en el depurador?)"));
    }, 3000);
    state.hashWaiter = (m) => {
      clearTimeout(t);
      resolve(m);
    };
    api.command({ type: "hash" });
  });
}

// Consola: el texto entra por la UART0 del firmware (como el monitor serie
// del IDE). El runner lo devuelve como entrada y queda en la grabación.
const EOL = { lf: "\n", crlf: "\r\n", cr: "\r", none: "" };
function sendSerial() {
  const input = $("serial-text");
  const bytes = new TextEncoder().encode(input.value + EOL[$("serial-eol").value]);
  if (!bytes.length || !(state.sim === "running" || state.sim === "paused")) return;
  api.command({ type: "uart", port: 0, hex: Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("") });
  input.value = "";
}

async function saveRecording() {
  if (!state.sketch || !(state.sim === "running" || state.sim === "paused")) return null;
  try {
    const h = await requestHash();
    const lines = [
      `# Grabación de JWPLC Sim · sketch ${state.sketch.name} · package ${state.packageRef}`,
      `# fin t_ns=${h.t_ns} hash=${h.trace_hash}`,
      ...(state.sessionRtc ? [`# rtc ${state.sessionRtc}`] : []),
      ...state.record.filter((e) => e.t_ns <= h.t_ns).map((e) => `${(e.t_ns / 1e6).toFixed(6)} ${e.stim}`),
    ];
    const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
    const file = await api.saveStim(lines.join("\n") + "\n", `${state.sketch.name}-${stamp}`);
    if (file) consoleWrite(`[jwsim] grabación guardada: ${file} (t=${fmtTime(h.t_ns)}, hash ${h.trace_hash})\n`, "sys");
    return file ? { file, t_ns: h.t_ns, hash: h.trace_hash } : null;
  } catch (err) {
    consoleWrite(`[jwsim] no se pudo guardar la grabación: ${cleanError(err)}\n`, "fatal");
    return null;
  }
}

function parseStimHeader(text) {
  const m = text.match(/^# fin t_ns=(\d+) hash=(0x[0-9a-f]+)/m);
  const rtc = text.match(/^# rtc (fijo:\S+|sin-bateria)/m)?.[1] ?? null;
  return m ? { t_ns: Number(m[1]), hash: m[2], rtc } : { t_ns: 0, hash: null, rtc };
}

async function replayFile(file, text) {
  const h = parseStimHeader(text);
  return buildAndRun({ replay: { file, ...h } });
}

function onReplayEnd(m) {
  const rp = state.replay;
  setStatus("paused", "Reproducida");
  const ok = rp?.hash ? m.trace_hash === rp.hash : null;
  consoleWrite(
    `[jwsim] reproducción terminada en t=${fmtTime(m.t_ns)} · hash ${m.trace_hash}` +
      (ok === null ? "\n" : ok ? " · coincide con la grabación ✓\n" : ` · NO coincide con la grabación (${rp.hash})\n`),
    ok === false ? "fatal" : "sys",
  );
  state.lastReplay = { t_ns: m.t_ns, hash: m.trace_hash, match: ok };
}

// Buzzer de la placa (GPIO26, LEDC): sonido con los instantes del runner y
// LED «BUZ» con el último estado de cada tanda.
// GPIO del buzzer: 26 en el JWPLC Basic; una placa externa puede traer otro
// (placa.json "buzzer", llega con scene:boardChanged).
let BUZZER_PIN = 26;
function onPwm(items) {
  const bz = items.filter((i) => i[1] === BUZZER_PIN);
  if (!bz.length) return;
  window.JwsimSound?.buzzer(bz, state.speed);
  const [, , hz, duty] = bz[bz.length - 1];
  $("led-buz").classList.toggle("on", hz > 0 && duty > 0);
}

function paintBuzSound() {
  const on = !!window.JwsimSound?.enabled;
  const b = $("buz-sound");
  b.textContent = on ? "🔊" : "🔇";
  b.title = on ? "Sonido (buzzer, relés y contactores): activado" : "Sonido (buzzer, relés y contactores): apagado";
  b.classList.toggle("off", !on);
}

function onMessage(m) {
  switch (m.type) {
    case "hello":
      dibujo.vars.clear();
      dibujo.uart.clear();
      dibujoCambio();
      if (state.plcOff) {
        state.plcOff = false;
        consoleWrite(`[jwsim] vuelven los 24 VDC: arranque en frío del JWPLC en ${fmtTime(m.t_ns)}\n`, "sys");
        $("led-pwr").classList.add("on");
        $("led-run").classList.toggle("on", state.sim === "running");
      }
      for (const [name, level] of m.signals ?? []) {
        // Las entradas que la interfaz ya fijó (escena reaplicada al
        // reiniciar) mandan sobre el estado inicial que informa el runner.
        if (name.startsWith("I0_") && state.levels.has(name)) continue;
        state.levels.set(name, !!level);
        renderSignal(name, level);
      }
      break;
    case "signals":
      for (const [name, level] of m.changes) {
        // Relés de salida de la placa: clic al conmutar.
        if (name.startsWith("Q0_") && !!state.levels.get(name) !== !!level) window.JwsimSound?.click("relay", !!level);
        state.levels.set(name, !!level);
        renderSignal(name, level);
        updateWatchSignal(name);
      }
      if (m.changes.length) paintPlcDiagram(m.changes.map(([n]) => n));
      if (m.changes.length) dibujoCambio();
      $("clock").textContent = fmtTime(m.t_ns);
      break;
    case "status":
      $("clock").textContent = fmtTime(m.t_ns);
      break;
    case "bus":
      appendBus(m.items, m.dropped);
      break;
    case "pwm":
      onPwm(m.items);
      break;
    case "serial":
      // La consola es UART0; el resto (RS-485 en UART2) se ve en Tráfico.
      // Las líneas «@escena …» son para el dibujo de una placa externa.
      {
        const text = dibujoSerie(m.port ?? 0, m.text);
        if (!m.port && text) serialWrite(text, m.lines);
      }
      break;
    case "restart":
      if (m.cold) {
        // La escena cortó los 24 VDC: pantalla negra, LED y relés apagados
        // hasta que vuelva la alimentación (la escena sigue corriendo).
        state.plcOff = true;
        consoleWrite(`\n[jwsim] sin 24 VDC en 24VDC/M0: el JWPLC se apaga en ${fmtTime(m.t_ns)}\n`, "sys");
        clearDisplay();
        for (const id of ["led-pwr", "led-run", "led-err", "led-buz"]) $(id).classList.remove("on");
        window.JwsimSound?.buzzerStop();
        for (const [name, level] of state.levels) {
          if (name.startsWith("Q0_") && level) {
            state.levels.set(name, false);
            renderSignal(name, 0);
          }
        }
        break;
      }
      // esp_restart(): el runner relanza el firmware conservando lo externo.
      consoleWrite(`\n[jwsim] esp_restart(): reinicio del ESP32 en ${fmtTime(m.boot_ns)}\n`, "sys");
      break;
    case "fatal":
      consoleWrite(`\n${m.message}\n`, "fatal");
      setStatus("error", "Error del firmware");
      break;
    case "input":
      state.record.push({ t_ns: m.t_ns, stim: m.stim });
      $("rec-info").textContent = `● ${state.record.length} evento${state.record.length === 1 ? "" : "s"}`;
      break;
    case "hash":
      state.hashWaiter?.(m);
      state.hashWaiter = null;
      break;
    case "reached":
      onReplayEnd(m);
      break;
    case "stopped":
      consoleWrite(`[jwsim] sesión terminada en t=${fmtTime(m.t_ns)} · hash de traza ${m.trace_hash} (${m.trace_events} eventos)\n`, "sys");
      break;
    default:
      break;
  }
}

// ------------------------------------------------------------- proyectos
function speedFromFactor(f) {
  if (f === 0) return 0;
  return f >= 5 ? 10 : 1;
}

function showProjectStatus() {
  const el = $("sb-project");
  const p = state.project;
  if (!p) {
    el.textContent = "";
    return;
  }
  const name = (path) => path.split(/[\\/]/).pop();
  const parts = [`Proyecto: ${p.project.name ?? name(p.file)}`];
  for (const [k, label] of [["openplc", "OpenPLC"], ["hmi", "HMI"]]) {
    if (!p.links[k]) continue;
    const missing = p.missing.some((m) => m.link === k);
    parts.push(`${label}: ${name(p.links[k])}${missing ? " (no encontrado)" : ""}`);
  }
  el.textContent = parts.join(" · ");
  if (state.pendingProjectReload) {
    const btn = document.createElement("button");
    btn.id = "sb-project-reload";
    btn.type = "button";
    btn.textContent = "Recargar .jwsim";
    btn.title = "El archivo .jwsim cambió en disco: haz clic para recargarlo";
    btn.style.marginLeft = "8px";
    btn.addEventListener("click", () => {
      const next = state.pendingProjectReload;
      if (!next) return;
      applyProject(next, { keepSketch: next.sketch?.dir === state.sketch?.dir, preserveView: true });
      consoleWrite(`[jwsim] proyecto recargado desde disco: ${next.file}\n`, "sys");
    });
    el.appendChild(btn);
  }
}

function applyProject(res, { keepSketch = false, preserveView = false } = {}) {
  if (!res) return;
  if (!keepSketch) loadSketch(res.sketch);
  state.project = res;
  state.pendingProjectReload = null;
  const sim = res.project.simulation ?? {};
  if (typeof sim.realtimeFactor === "number") setSpeed(speedFromFactor(sim.realtimeFactor));
  const scene = res.project.scene ?? {};
  if (scene.inputMode) setInputMode(scene.inputMode);
  state.pendingInputs = scene.inputs ?? null;
  for (const [signal, v] of Object.entries(state.pendingInputs ?? {})) renderSignal(signal, !!v);
  window.JwsimScene?.load(scene, { preserveView });
  state.sceneProjectFile = res.file ?? null;
  window.JwsimStart?.rememberProject?.(res.file, state.sketch);
  // Laboratorio virtual: se cablea en 3D; el esquema se lee en IEC.
  if (scene.plant3d?.lab?.kind && !preserveView) window.JwsimTabs?.setSchem?.("iec");
  window.updateIoDescriptions?.();
  window.JwsimDiag?.onProject?.();
  api.watchProject?.(res.file);
  showProjectStatus();
  showExercise(res.file);
  updateDirtyUi();
  if (res.migratedFrom !== null) {
    consoleWrite(`[jwsim] proyecto migrado de la versión ${res.migratedFrom} a la 1; se guardará como v1\n`, "sys");
  }
}

async function openProject() {
  try {
    const res = await api.openProject();
    if (res && (await guardUnsaved("abrir otro proyecto"))) applyProject(res);
  } catch (err) {
    consoleWrite(`[jwsim] ${err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "")}\n`, "fatal");
  }
}
window.openProject = openProject;
// Recientes (start.js): abre un .jwsim ya conocido. false si ya no existe.
window.openProjectFileGuarded = async (file) => {
  let res;
  try {
    res = await api.openProjectFile(file);
  } catch {
    return false;
  }
  if (res && (await guardUnsaved("abrir el proyecto reciente"))) applyProject(res);
  return !!res;
};

// Botón «Simular» del OpenPLC Editor (G6 SIMULATE_BUTTON). Si ese proyecto ya
// está abierto no se recarga: lo que se guardó ya llegó por el vigilante de
// archivos, y así se conservan la simulación y la escena.
async function openFromEditor(target) {
  try {
    const sketch = await api.openPlcProject(target);
    if (state.sketch?.dir === sketch.dir) return;
    if (!(await guardUnsaved(`abrir ${sketch.name}`))) return;
    loadSketch(sketch);
  } catch (err) {
    consoleWrite(`[jwsim] ${err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "")}
`, "fatal");
  }
}

async function saveProjectFile() {
  if (!state.sketch) return;
  await saveSketch();
  const res = await api.saveProject({
    file: state.project?.file ?? null,
    project: state.project?.project ?? null,
    sketchDir: state.sketch.dir,
    simulation: { realtimeFactor: state.speed },
    scene: { inputMode: state.inputMode, inputs: currentInputs(), ...(window.JwsimScene?.specForSave() ?? {}) },
  });
  if (!res) return;
  state.project = { links: {}, missing: [], ...state.project, file: res.file, project: res.project };
  state.pendingProjectReload = null;
  window.JwsimScene?.markSaved?.();
  api.watchProject?.(res.file);
  showProjectStatus();
  consoleWrite(`[jwsim] proyecto guardado: ${res.file}\n`, "sys");
}

// ------------------------------------------------------- cambios sin guardar
// Qué hay sin guardar: archivos del sketch (código y notas) y la escena (esquema y planta 3D).
function dirtyInfo() {
  const files = [...state.models].filter(([name, m]) => m.getValue() !== state.saved.get(name)).map(([name]) => name);
  const scene = !!window.JwsimScene?.isDirty?.();
  return { files, scene, any: files.length > 0 || scene };
}

// Marca el trabajo sin guardar: ● en el título de la ventana y el botón Guardar resaltado.
function updateDirtyUi() {
  if (!state.sketch) return;
  const d = dirtyInfo();
  document.title = `${d.any ? "● " : ""}${state.sketch.name} — JWPLC Sim`;
  const btn = $("btn-save");
  if (!btn) return;
  btn.classList.toggle("dirty", d.any);
  const que = [d.files.length ? `código (${d.files.join(", ")})` : "", d.scene ? "escena" : ""].filter(Boolean).join(" y ");
  btn.title = d.any ? `Guardar (Ctrl+S): hay cambios sin guardar en ${que}` : "Guardar (Ctrl+S)";
}
window.addEventListener("jwsim:scenedirty", updateDirtyUi);

// Guardar (Ctrl+S): el sketch y, si hay un .jwsim abierto o cambios en la escena, también en el .jwsim.
async function saveCurrent() {
  if (state.project?.file || window.JwsimScene?.isDirty?.()) return saveProjectFile();
  return saveSketch();
}

// Diálogo propio con el estilo de la app (Guardar / No guardar / Cancelar).
let unsavedModalPromise = null;
function askUnsavedModal({ nombre, items, accion }) {
  if (unsavedModalPromise) return unsavedModalPromise;
  unsavedModalPromise = new Promise((resolve) => {
    const prevFocus = document.activeElement;
    const ov = document.createElement("div");
    ov.id = "unsaved-modal";
    ov.className = "unsaved";
    ov.setAttribute("role", "dialog");
    ov.setAttribute("aria-modal", "true");
    ov.setAttribute("aria-labelledby", "unsaved-title");
    const chips = items.map((it) => `<li>${esc(it)}</li>`).join("");
    ov.innerHTML =
      `<div class="unsaved-card">` +
      `<header class="unsaved-head">` +
      `<img class="app-logo" src="../icon/icon.svg" alt="" width="20" height="20"/>` +
      `<b>Cambios sin guardar</b>` +
      `<button type="button" class="icon" data-ans="cancel" title="Cancelar (Esc)" aria-label="Cancelar">✕</button>` +
      `</header>` +
      `<div class="unsaved-body">` +
      `<div class="unsaved-ico" aria-hidden="true">` +
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">` +
      `<path d="M12 3L2.5 19.5h19L12 3z"/><path d="M12 9.5v4.5"/><circle cx="12" cy="16.8" r="0.7" fill="currentColor" stroke="none"/>` +
      `</svg>` +
      `</div>` +
      `<div class="unsaved-copy">` +
      `<h3 id="unsaved-title">¿Guardar los cambios de «${esc(nombre)}»?</h3>` +
      `<ul class="unsaved-list">${chips}</ul>` +
      `<p class="unsaved-note">Si no los guarda, se perderán al ${esc(accion)}.</p>` +
      `</div>` +
      `</div>` +
      `<footer class="unsaved-foot">` +
      `<button type="button" class="ghost" data-ans="cancel">Cancelar</button>` +
      `<button type="button" class="unsaved-discard" data-ans="discard">No guardar</button>` +
      `<button type="button" class="primary" data-ans="save">Guardar</button>` +
      `</footer>` +
      `</div>`;
    const finish = (ans) => {
      document.removeEventListener("keydown", onKey, true);
      ov.remove();
      unsavedModalPromise = null;
      if (prevFocus?.isConnected) prevFocus.focus?.();
      resolve(ans);
    };
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        finish("cancel");
      }
    };
    ov.addEventListener("pointerdown", (e) => {
      if (e.target === ov) finish("cancel");
    });
    ov.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-ans]");
      if (btn) finish(btn.dataset.ans);
    });
    document.addEventListener("keydown", onKey, true);
    document.body.appendChild(ov);
    ov.querySelector('[data-ans="save"]')?.focus();
  });
  return unsavedModalPromise;
}

// Antes de reemplazar o cerrar lo que está abierto: si hay cambios sin guardar pregunta
// Guardar / No guardar / Cancelar. Devuelve true si se puede seguir (guardó o descartó).
// `accion` completa «…se perderán al <accion>».
let askBeforeLosing = null;
async function guardUnsaved(accion) {
  const d = dirtyInfo();
  if (!d.any) return true;
  askBeforeLosing ??= !!(await api.unsavedPrompt?.().catch(() => false));
  if (!askBeforeLosing) return true;
  const items = [
    ...d.files,
    ...(d.scene ? ["Escena (esquema eléctrico y planta 3D)"] : []),
  ];
  const nombre = state.project?.project?.name ?? state.sketch?.name ?? "el proyecto";
  const r = await askUnsavedModal({ nombre, items, accion });
  if (r === "discard") return true;
  if (r !== "save") return false;
  try {
    // La escena solo se guarda en un .jwsim (pide dónde si todavía no existe).
    if (d.scene || state.project?.file) await saveProjectFile();
    else await saveSketch();
  } catch (err) {
    consoleWrite(`[jwsim] no se pudo guardar: ${cleanError(err)}\n`, "fatal");
    return false;
  }
  return !dirtyInfo().any;
}
window.guardUnsaved = guardUnsaved;

function onExternalProjectChange({ file, res }) {
  if (!state.project?.file || !res) return;
  const norm = (p) => String(p).replace(/\\/g, "/").toLowerCase();
  if (norm(file) !== norm(state.project.file)) return;
  const codeDirty = [...state.models].some(([name, model]) => model.getValue() !== state.saved.get(name));
  const sceneDirty = !!window.JwsimScene?.isDirty?.();
  const running = state.sim === "running" || state.sim === "paused" || state.sim === "building";
  if (!codeDirty && !sceneDirty && !running) {
    applyProject(res, { keepSketch: res.sketch?.dir === state.sketch?.dir, preserveView: true });
    consoleWrite(`[jwsim] proyecto recargado desde disco: ${res.file}\n`, "sys");
    return;
  }
  state.pendingProjectReload = res;
  showProjectStatus();
  consoleWrite(`[jwsim] el proyecto cambió en disco; haz clic en «Recargar .jwsim» para aplicar sin perder cambios locales\n`, "sys");
}

// Edición externa (Arduino IDE u otro editor): se recarga el archivo y, si
// la simulación estaba activa, se recompila y reinicia conservando la escena.
async function onExternalChange({ name, path, content, deleted, at, openplc }) {
  if (openplc) return onOpenPlcChange({ name, content, at });
  if (!state.sketch || state.sketch.openplc) return;
  const model = state.models.get(name);
  // Archivo borrado o creado fuera (Explorador, Arduino IDE): las pestañas lo siguen.
  if (deleted) {
    if (!model || name === mainFileName()) return;
    if (model.getValue() !== state.saved.get(name)) {
      consoleWrite(`[jwsim] ${name} se borró fuera del simulador, pero tiene cambios sin guardar aquí: Guardar lo vuelve a crear\n`, "sys");
      return;
    }
    removeModel(name);
    consoleWrite(`[jwsim] ${name} se borró fuera del simulador\n`, "sys");
    return;
  }
  if (!model) {
    addModel({ name, path, content });
    renderTabs();
    consoleWrite(`[jwsim] ${name} apareció en la carpeta del sketch\n`, "sys");
    return;
  }
  if (model.getValue() === content) return;
  if (model.getValue() !== state.saved.get(name)) {
    consoleWrite(`[jwsim] ${name} cambió fuera del simulador, pero tiene cambios sin guardar aquí: se conservan los suyos\n`, "sys");
    return;
  }
  model.setValue(content);
  state.saved.set(name, content);
  renderTabs();
  const live = state.sim === "running" || state.sim === "paused";
  consoleWrite(`[jwsim] ${name} cambió fuera del simulador; ${live ? "recompilando" : "recargado"}\n`, "sys");
  if (!live) return;
  const ok = await buildAndRun({ keepScene: true });
  if (ok) {
    const ms = Date.now() - at;
    $("sb-build").textContent = `Recargado en ${(ms / 1000).toFixed(2)} s tras edición externa`;
    $("sb-build").dataset.reloadMs = String(ms);
  }
}

// Proyecto OpenPLC (G6 RELOAD_FROM_EDITOR): el editor guardó un POU, la
// configuración o los pines. Las pestañas son de solo lectura, así que se
// actualizan sin preguntar; con la simulación en marcha se recompila con la
// cadena del editor y se reinicia conservando la escena.
// El editor guarda varios archivos seguidos: se agrupan (300 ms) y se
// compila una vez; si llega otro guardado durante la compilación, se repite.
const plcReload = { timer: null, first: 0, names: new Set(), again: false };
function onOpenPlcChange({ name, content, at }) {
  const model = state.models.get(name);
  if (model && content !== null && model.getValue() !== content) {
    model.setValue(content);
    state.saved.set(name, content);
    renderTabs();
    if (state.active === name) renderPlcDiagram(name);
  }
  if (!plcReload.names.size) plcReload.first = at;
  plcReload.names.add(name);
  clearTimeout(plcReload.timer);
  plcReload.timer = setTimeout(reloadOpenPlc, 300);
}
async function reloadOpenPlc() {
  if (state.sim === "building") {
    plcReload.again = true;
    return;
  }
  const names = [...plcReload.names];
  const at = plcReload.first;
  plcReload.names.clear();
  const live = state.sim === "running" || state.sim === "paused";
  consoleWrite(`[jwsim] guardado en el OpenPLC Editor (${names.join(", ")}); ${live ? "recompilando" : "recargado"}\n`, "sys");
  if (!live) return;
  const ok = await buildAndRun({ keepScene: true });
  if (ok) {
    const ms = Date.now() - at;
    $("sb-build").textContent = `Recargado en ${(ms / 1000).toFixed(2)} s tras guardar en el OpenPLC Editor`;
    $("sb-build").dataset.reloadMs = String(ms);
  }
  if (plcReload.again || plcReload.names.size) {
    plcReload.again = false;
    plcReload.timer = setTimeout(reloadOpenPlc, 0);
  }
}

// ------------------------------------------------------------- ejercicios (G9)
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// Markdown mínimo de los enunciados: títulos, párrafos, listas, tablas,
// negrita y código.
// Markdown corto de enunciados y guías: títulos, párrafos, listas, tablas,
// código, enlaces y alertas de GitHub («> [!TIP] Título»). Opciones:
//   comment(texto) → html para un comentario <!-- … --> (por defecto, nada)
//   skipAlert(título) → true para no mostrar esa alerta
/** Un <figure> de la clase (SVG y pie), sin scripts, eventos ni enlaces externos. */
function safeFigure(html) {
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  for (const el of tpl.content.querySelectorAll("script, foreignObject, iframe, object, embed, use, image, a, style")) el.remove();
  for (const el of tpl.content.querySelectorAll("*"))
    for (const a of [...el.attributes]) if (/^on/i.test(a.name) || /href$/i.test(a.name) || /url\(|expression/i.test(a.value)) el.removeAttribute(a.name);
  const fig = tpl.content.querySelector("figure");
  if (!fig) return "";
  fig.classList.add("th-figure");
  return fig.outerHTML;
}

function mdToHtml(text, opts = {}) {
  const inline = (t) =>
    esc(t)
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label, href) => `<a href="${href}" data-md-link>${label}</a>`)
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?![*\w])/g, "$1<em>$2</em>")
      .replace(/`([^`]+)`/g, "<code>$1</code>");
  const out = [];
  const lines = String(text).split(/\r?\n/);
  const special = /^(#|\||\d+\. |- |\s*```|>|<!--|<figure)/;
  for (let i = 0; i < lines.length; ) {
    const l = lines[i];
    if (/^<figure/.test(l)) {
      // Esquemas de la wiki: <figure> con un SVG dibujado a mano.
      const fig = [];
      for (; i < lines.length; i++) {
        fig.push(lines[i]);
        if (lines[i].includes("</figure>")) break;
      }
      i++;
      out.push(safeFigure(fig.join("\n")));
    } else if (/^\s*```/.test(l)) {
      const lang = l.trim().slice(3).trim();
      const code = [];
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) code.push(lines[i]);
      i++;
      out.push(`<pre${lang ? ` data-lang="${esc(lang)}"` : ""}><code>${esc(code.join("\n"))}</code></pre>`);
    } else if (/^<!--/.test(l)) {
      let c = l;
      while (!c.includes("-->") && i + 1 < lines.length) c += `\n${lines[++i]}`;
      i++;
      out.push(opts.comment?.(c.replace(/^<!--\s*|\s*-->$/g, "")) ?? "");
    } else if (/^>/.test(l)) {
      const body = [];
      while (i < lines.length && /^>/.test(lines[i])) body.push(lines[i++].replace(/^>\s?/, ""));
      const m = /^\[!(\w+)\]\s*(.*)$/.exec(body[0] ?? "");
      const kind = m ? m[1].toLowerCase() : "note";
      const title = m ? m[2] : "";
      if (m) body.shift();
      if (title && opts.skipAlert?.(title)) continue;
      out.push(`<aside class="md-alert ${esc(kind)}">${title ? `<b>${inline(title)}</b>` : ""}${mdToHtml(body.join("\n"), opts)}</aside>`);
    } else if (/^#{1,4} /.test(l)) {
      const n = l.match(/^#+/)[0].length;
      out.push(`<h${n + 2}>${inline(l.slice(n + 1))}</h${n + 2}>`);
      i++;
    } else if (/^\|/.test(l)) {
      const rows = [];
      while (i < lines.length && /^\|/.test(lines[i])) rows.push(lines[i++]);
      const cells = (r) => r.replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const body = rows.filter((r) => !/^\|[\s:|-]+\|$/.test(r));
      out.push(`<table><thead><tr>${cells(body[0]).map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>${body.slice(1).map((r) => `<tr>${cells(r).map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`);
    } else if (/^(\d+\.|-) /.test(l)) {
      const ordered = /^\d/.test(l);
      const items = [];
      while (i < lines.length && /^(\d+\.|-) /.test(lines[i])) {
        let item = lines[i++].replace(/^(\d+\.|-) /, "");
        // Renglones sangrados que siguen a la viñeta son su continuación.
        while (i < lines.length && /^\s{2,}\S/.test(lines[i])) item += ` ${lines[i++].trim()}`;
        items.push(item);
      }
      // Una lista numerada cortada por un bloque de código sigue en su número.
      const start = ordered ? Number(/^\d+/.exec(l)[0]) : 1;
      out.push(`<${ordered ? `ol${start > 1 ? ` start="${start}"` : ""}` : "ul"}>${items.map((x) => `<li>${inline(x)}</li>`).join("")}</${ordered ? "ol" : "ul"}>`);
    } else if (l.trim()) {
      const para = [];
      while (i < lines.length && lines[i].trim() && !special.test(lines[i])) para.push(lines[i++]);
      if (!para.length) para.push(lines[i++]);
      out.push(`<p>${inline(para.join(" "))}</p>`);
    } else i++;
  }
  return out.join("");
}

// ---- Objetivos en vivo (rubrica.json "goals"): la barra de cada objetivo se
// llena mientras su condición se sostiene en la simulación.
const goalUi = { goals: [], progress: null, error: null, hist: new Map() };

// «Ver en el tiempo»: las lecturas de cada objetivo con condición («when») en
// los últimos segundos simulados, para explicar por qué todavía no se cumple.
const GOAL_WINDOW_MS = 10000;
function recordGoalHistory(p) {
  const last = goalUi.lastT ?? -1;
  if (p.t_ms < last) goalUi.hist.clear(); // corrida nueva
  goalUi.lastT = p.t_ms;
  for (const s of p.goals) {
    const g = goalUi.goals.find((x) => x.id === s.id);
    if (!g?.when || !s.reading) continue;
    const h = goalUi.hist.get(g.id) ?? [];
    const r = {};
    for (const k of Object.keys(g.when)) r[k] = s.reading[k];
    h.push({ t: p.t_ms, r });
    while (h.length > 2 && h[0].t < p.t_ms - 3 * GOAL_WINDOW_MS) h.shift();
    goalUi.hist.set(g.id, h);
  }
}
const goalNum = (v) => (typeof v === "boolean" ? (v ? 1 : 0) : Number(v ?? 0));
function goalChart(g, h) {
  const keys = Object.keys(g.when);
  const t1 = h.at(-1).t;
  const t0 = Math.max(h[0].t, t1 - GOAL_WINDOW_MS);
  const pts = h.filter((x) => x.t >= t0);
  const W = 200;
  const L = 34;
  const RH = 20;
  const H = keys.length * RH + 16;
  const x = (t) => L + ((t - t0) / Math.max(1, t1 - t0)) * (W - L - 4);
  const ok = (e) => keys.every((k) => window.JwsimGoalMatch(e.r[k], g.when[k]));
  // Franjas en que se cumplía todo a la vez, y la racha más larga.
  let bands = "";
  let best = 0;
  let start = null;
  for (let i = 0; i < pts.length; i++) {
    const m = ok(pts[i]);
    if (m && start === null) start = pts[i].t;
    const end = i === pts.length - 1 || !ok(pts[i + 1]);
    if (m && end) {
      const stop = i < pts.length - 1 ? pts[i + 1].t : pts[i].t;
      bands += `<rect class="gc-ok" x="${x(start).toFixed(1)}" y="2" width="${Math.max(1.5, x(stop) - x(start)).toFixed(1)}" height="${H - 16}"/>`;
      best = Math.max(best, stop - start);
      start = null;
    }
  }
  let rows = "";
  keys.forEach((k, i) => {
    const want = g.when[k];
    const vals = pts.map((e) => goalNum(e.r[k]));
    const digital = !Array.isArray(want) && vals.every((v) => v === 0 || v === 1);
    const y0 = i * RH + 4;
    let lo = 0;
    let hi = 1;
    if (!digital) {
      lo = Math.min(...vals, Array.isArray(want) ? want[0] : goalNum(want));
      hi = Math.max(...vals, Array.isArray(want) ? want[1] : goalNum(want));
      if (hi - lo < 1e-9) hi = lo + 1;
    }
    const y = (v) => y0 + RH - 6 - ((v - lo) / (hi - lo)) * (RH - 10);
    let d = "";
    pts.forEach((e, j) => {
      const v = goalNum(e.r[k]);
      d += j ? `H${x(e.t).toFixed(1)}V${y(v).toFixed(1)}` : `M${x(e.t).toFixed(1)} ${y(v).toFixed(1)}`;
    });
    if (Array.isArray(want)) rows += `<rect class="gc-want" x="${L}" y="${y(want[1]).toFixed(1)}" width="${W - L - 4}" height="${Math.max(1, y(want[0]) - y(want[1])).toFixed(1)}"/>`;
    else rows += `<line class="gc-want-line" x1="${L}" x2="${W - 4}" y1="${y(goalNum(want)).toFixed(1)}" y2="${y(goalNum(want)).toFixed(1)}"/>`;
    rows += `<text class="gc-key" x="2" y="${y0 + RH / 2 + 1}">${esc(k)}</text><path class="gc-line" d="${d}"/>`;
  });
  const axis = `<text class="gc-axis" x="${L}" y="${H - 2}">${(t0 / 1000).toFixed(1)} s</text><text class="gc-axis" x="${W - 4}" y="${H - 2}" text-anchor="end">${(t1 / 1000).toFixed(1)} s</text>`;
  const svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Lecturas del objetivo en los últimos segundos">${bands}${rows}${axis}</svg>`;
  // Explicación en palabras.
  const hold = Number(g.hold_ms ?? 0);
  let text;
  if (!pts.some(ok)) {
    const never = keys.filter((k) => !pts.some((e) => window.JwsimGoalMatch(e.r[k], g.when[k])));
    text = never.length
      ? `En estos segundos ${never.map((k) => `${k} nunca estuvo en ${fmtWant(k, g.when[k])}`).join(" y ")}.`
      : "Cada condición se cumplió alguna vez, pero nunca todas a la vez.";
  } else if (hold > 0 && best < hold) {
    text = `Se cumplió a la vez como máximo ${(best / 1000).toFixed(1)} s seguidos; se piden ${(hold / 1000).toFixed(1)} s.`;
  } else text = "Las franjas verdes marcan cuándo se cumplía todo a la vez.";
  return { svg, text };
}

function fmtReading(key, v) {
  if (v === undefined) return "—";
  if (typeof v === "boolean") return v ? "sí" : "no";
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v);
  return /Pct$/.test(key) ? `${n.toFixed(0)} %` : String(Math.round(n * 10) / 10);
}

function fmtWant(key, w) {
  if (Array.isArray(w)) return /Pct$/.test(key) ? `${w[0]}–${w[1]} %` : `${w[0]}–${w[1]}`;
  return typeof w === "boolean" ? (w ? "sí" : "no") : String(w);
}

/** Ritmo pedido por un objetivo "period", en palabras cortas. */
function fmtPeriod(g) {
  const r = (x) => `${x[0]}–${x[1]} ms`;
  const parts = [];
  if (g.cycle_ms) parts.push(`cada ${r(g.cycle_ms)}`);
  if (g.on_ms) parts.push(`encendido ${r(g.on_ms)}`);
  if (g.off_ms) parts.push(`apagado ${r(g.off_ms)}`);
  return parts.join(", ");
}

// El panel se arma una vez por ejercicio (buildGoals) y cada snapshot solo
// cambia clases, textos y anchos: las barras se deslizan y el aviso de reto
// completado se anima una sola vez.
function buildGoals() {
  const box = $("ex-goals");
  box.hidden = !goalUi.goals.length && !goalUi.error;
  if (box.hidden) return;
  if (goalUi.error) {
    box.innerHTML = `<div class="goals-head"><b>Objetivos en vivo</b></div><p class="bad">${esc(goalUi.error)}</p>`;
    return;
  }
  const extraLabel = { merit: "Mérito", distinction: "Distinción" };
  let html = `<div class="goals-head"><b>Objetivos en vivo</b><span class="goals-count"></span><span class="goals-time muted"></span></div>`;
  html += `<div class="goals-bar"><i></i></div><div class="goals-done" hidden><b>¡Reto completado!</b> Cumplió todos los objetivos en la misma corrida.<div class="learn-after"></div></div><ol class="goals">`;
  for (const g of goalUi.goals) {
    let sigs = Object.entries(g.when ?? {})
      .map(([k, w]) => `<span class="goal-sig" data-sig="${esc(k)}"><code>${esc(k)}</code> <span class="goal-read"></span><small>→ ${esc(fmtWant(k, w))}</small></span>`)
      .join("");
    // La expresión regular no se muestra: la descripción dice qué se espera.
    if (g.console !== undefined) sigs += `<span class="goal-sig goal-console" data-sig="consola"><code>Monitor Serie</code> <span class="goal-read"></span></span>`;
    if (g.delay !== undefined) sigs += `<span class="goal-sig" data-sig="retardo"><code>${esc(Object.keys(g.delay.to).join(" "))}</code> <span class="goal-read"></span><small>→ ${esc(`${g.delay_ms[0]}–${g.delay_ms[1]} ms después`)}</small></span>`;
    if (g.period !== undefined) sigs += `<span class="goal-sig" data-sig="ritmo"><code>${esc(typeof g.period === "string" ? g.period : "Monitor Serie")}</code> <span class="goal-read"></span><small>→ ${esc(fmtPeriod(g))}</small></span>`;
    html += `<li class="goal${g.extra ? " extra" : ""}" data-goal="${esc(g.id)}"><span class="goal-icon"></span><div class="goal-body">`;
    html += `<div class="goal-title">${esc(g.description)}${g.extra ? ` <span class="goal-extra">${extraLabel[g.extra]}</span>` : ""}</div><div class="goal-sigs">${sigs}</div>`;
    if (Number(g.hold_ms ?? 0) > 0 || g.period !== undefined || (g.delay !== undefined && (g.cycles ?? 1) > 1)) html += `<div class="goal-hold"><i></i><small></small></div>`;
    if (g.when && Object.keys(g.when).length) html += `<details class="goal-time"><summary>Ver en el tiempo</summary><div class="goal-chart"></div><p class="goal-explain"></p></details>`;
    if (g.hint) html += `<details class="goal-hint"><summary>Pista</summary>${esc(g.hint)}</details>`;
    if (g.why) html += `<div class="goal-why" hidden>${esc(g.why)}</div>`;
    html += `</div></li>`;
  }
  box.innerHTML = html + `</ol>`;
  renderGoals();
}

function renderGoals() {
  const box = $("ex-goals");
  if (box.hidden || goalUi.error) return;
  const p = goalUi.progress;
  const byId = new Map((p?.goals ?? []).map((g) => [g.id, g]));
  const required = goalUi.goals.filter((g) => !g.extra);
  const done = required.filter((g) => byId.get(g.id)?.state === "done").length;
  const icon = { done: "✓", active: "◔", pending: "○", blocked: "🔒" };
  box.querySelector(".goals-count").textContent = `${done}/${required.length}`;
  box.querySelector(".goals-time").textContent = p ? `t = ${(p.t_ms / 1000).toFixed(1)} s` : "Pulse Ejecutar para empezar";
  box.querySelector(".goals-bar i").style.width = `${required.length ? (100 * done) / required.length : 0}%`;
  // Lograda solo si están cumplidos los objetivos de ESTE ejercicio.
  const complete = !!p && required.length > 0 && done === required.length;
  box.querySelector(".goals-done").hidden = !complete;
  if (complete && !goalUi.reported && state.exercise?.id) {
    goalUi.reported = true;
    reportDone("goals").then((r) => fillAfter(box.querySelector(".learn-after"), r));
  }
  for (const g of goalUi.goals) {
    const li = box.querySelector(`[data-goal="${CSS.escape(g.id)}"]`);
    const s = byId.get(g.id);
    const st = s?.state ?? (g.after ? "blocked" : "pending");
    li.classList.remove("done", "active", "pending", "blocked");
    li.classList.add(st);
    li.querySelector(".goal-icon").textContent = icon[st];
    for (const [k, w] of Object.entries(g.when ?? {})) {
      const el = li.querySelector(`[data-sig="${CSS.escape(k)}"]`);
      // Cumplido: se deja la condición, no la lectura que siguió cambiando.
      el.querySelector(".goal-read").textContent = st === "done" ? "" : fmtReading(k, s?.reading?.[k]);
      el.classList.toggle("ok", st === "done" || (!!s && st !== "blocked" && window.JwsimGoalMatch(s.reading[k], w)));
    }
    for (const k of ["consola", "ritmo", "retardo"]) {
      const el = li.querySelector(`[data-sig="${k}"]`);
      if (!el) continue;
      const r = s?.reading?.[k];
      el.querySelector(".goal-read").textContent = st === "done" || r === undefined ? "" : k === "consola" ? `«${r}»` : r;
      el.classList.toggle("ok", st === "done");
    }
    const hint = li.querySelector(".goal-hint");
    if (hint) hint.hidden = st === "done";
    const tl = li.querySelector(".goal-time");
    if (tl) {
      const h = goalUi.hist.get(g.id);
      tl.hidden = st === "done" || st === "blocked" || !h || h.length < 2;
      if (!tl.hidden && tl.open) {
        const c = goalChart(g, h);
        tl.querySelector(".goal-chart").innerHTML = c.svg;
        tl.querySelector(".goal-explain").textContent = c.text;
      }
    }
    const why = li.querySelector(".goal-why");
    if (why) why.hidden = st !== "done";
    const hold = Number(g.hold_ms ?? 0);
    if (g.delay !== undefined) {
      const n = g.cycles ?? 1;
      const bar = li.querySelector(".goal-hold");
      if (bar) {
        bar.querySelector("i").style.width = `${Math.round((s?.fraction ?? 0) * 100)}%`;
        bar.querySelector("small").textContent = `${Math.round((s?.fraction ?? 0) * n)} / ${n} veces`;
      }
    } else if (g.period !== undefined) {
      const n = g.cycles ?? 3;
      li.querySelector(".goal-hold i").style.width = `${Math.round((s?.fraction ?? 0) * 100)}%`;
      li.querySelector(".goal-hold small").textContent = `${Math.round((s?.fraction ?? 0) * n)} / ${n} ciclos`;
    } else if (hold > 0) {
      li.querySelector(".goal-hold i").style.width = `${Math.round((s?.fraction ?? 0) * 100)}%`;
      li.querySelector(".goal-hold small").textContent = `${((s?.held_ms ?? 0) / 1000).toFixed(1)} / ${(hold / 1000).toFixed(1)} s`;
    }
  }
}

window.JwsimGoalMatch = (got, want) => {
  if (got === undefined) return false;
  const n = (v) => (typeof v === "boolean" ? (v ? 1 : 0) : Number(v ?? 0));
  return Array.isArray(want) ? n(got) >= want[0] && n(got) <= want[1] : Math.abs(n(got) - n(want)) < 1e-6;
};

api.onGoalsProgress((p) => {
  // Un avance de otros objetivos (los del ejercicio anterior, que seguían
  // en el proceso principal) no cuenta: se descarta y se vuelven a mandar
  // los de este ejercicio.
  const mine = new Set(goalUi.goals.map((g) => g.id));
  if (!p?.goals?.length || p.goals.some((g) => !mine.has(g.id))) {
    if (goalUi.goals.length && !goalUi.resent) {
      goalUi.resent = true;
      api.setGoals(goalUi.goals);
    }
    return;
  }
  // Al empezar a correr, la ficha se pliega para que se vean los objetivos.
  if (!goalUi.progress && !$("ex-brief").classList.contains("collapsed")) renderBrief(false);
  goalUi.progress = p;
  recordGoalHistory(p);
  renderGoals();
});

async function showExercise(file) {
  const info = file ? await api.exerciseInfo(file) : null;
  goalUi.goals = info?.goals ?? [];
  goalUi.error = info?.goalsError ?? null;
  goalUi.progress = null;
  goalUi.resent = false;
  goalUi.hist.clear();
  goalUi.lastT = -1;
  await api.setGoals(goalUi.goals.length ? goalUi.goals : null);
  buildGoals();
  state.exercise = info ? { file, id: info.id, brief: info.brief, lesson: !!info.lesson } : null;
  goalUi.reported = false;
  renderBrief(true);
  $("tab-exercise").hidden = !info;
  $("scene-tab-reto").hidden = !info;
  $("ex-reto-hint").hidden = !info;
  // Un reto también trae su clase en Teoría: su enunciado, sin la parte de
  // cómo se califica desde la línea de comandos.
  const reto = info && !info.lesson && info.statement
    ? { id: info.id, eyebrow: `Reto · Nivel ${info.level}`, title: info.title, readme: dropSection(info.statement.replace(/^#\s+[^\n]*\n/, ""), "Cómo se califica"), card: false }
    : null;
  renderTheory(info?.lesson ?? reto);
  const doneMsg = $("ex-goals").querySelector(".goals-done b");
  if (doneMsg && info?.lesson) doneMsg.textContent = "¡Práctica lograda!";
  mandosSig = "";
  placeReto();
  // En media pantalla el reto no se abre solo: taparía la placa.
  if (info && !NARROW.matches) window.JwsimShowReto?.();
  // Lecciones y retos se hacen en Programa: teoría a la izquierda, reto a la derecha.
  if (info) window.JwsimTabs?.select("program");
  if (!info && document.querySelector(".scene-main").dataset.pane === "reto") window.JwsimScenePane && document.querySelector('.side-tab[data-pane="props"]').click();
  $("grade-result").innerHTML = "";
  $("grade-note").textContent = "";
  if (!info) {
    if (state.view === "exercise") setView("console");
    return;
  }
  $("ex-statement").innerHTML = mdToHtml(info.statement);
  setView("exercise");
}

// ---- Guía de la lección. La clase completa (GUIA.md, traída de la wiki) va
// a la izquierda del código en Programa y en la pestaña Teoría del esquema; la
// ficha corta (README.md: qué vas a aprender, qué necesitas) sale como ventana
// al abrir la lección. Cada trozo de código de la clase, y cada título que los
// tiene, se puede pulsar para resaltar esas líneas en el editor. En una
// práctica evaluada, «Para practicar» no se repite: son los objetivos.
const GUIDE_FOLD_KEY = "jwsim.guideFolded";
const GUIDE_W_KEY = "jwsim.guideW";
const sectionRe = (title) => new RegExp(`^##\\s+${title}\\s*\\n([\\s\\S]*?)(?=^##\\s|(?![\\s\\S]))`, "m");
const dropSection = (md, title) => md.replace(sectionRe(title), "");

// La clase de la wiki está escrita para el equipo físico (cable USB-C, puerto,
// Subir, Monitor Serie). Dentro del Sim se adapta: sin «Lo que necesitas»;
// «Súbelo y pruébalo» pasa a ser la sección «En JWPLC Sim» del README de la
// lección; de «Si algo no funciona» quedan solo los consejos del programa.
const PHYSICAL = /puerto|cable|USB|baudios|Monitor Serie|símbolos raros|\b1M\b|NPN|\+24 V|bornes|cablead|fuente|etiqueta del sensor|placa elegida/i;
function simGuide(md, l) {
  md = dropSection(md, "Lo que necesitas");
  const sim = sectionRe("En JWPLC Sim").exec(String(l.readme ?? ""))?.[1]?.replace(/<!--[\s\S]*?-->\s*/g, "").trim();
  md = md.replace(sectionRe("Súbelo y pruébalo"), sim ? `## Pruébalo aquí\n\n${sim}\n\n` : "");
  md = md.replace(sectionRe("Si algo no funciona"), (_m, body) => {
    const keep = body.split("\n").filter((x) => /^- /.test(x) && !PHYSICAL.test(x));
    return keep.length ? `## Si algo no funciona\n\n${keep.join("\n")}\n\n` : "";
  });
  md = md.replace(/^## Conexiones\s*\n/m, "## Conexiones\n\n> [!NOTE] En el simulador\n> El banco de esta lección ya viene cableado así. Míralo en **Esquema eléctrico**.\n\n");
  const intro =
    "> [!NOTE] Esta clase, en el simulador\n> Es la clase de la wiki, hecha para el equipo real. Aquí el JWPLC es virtual: **Ejecutar** hace lo que «Subir» en Arduino IDE, la pestaña **Serie** de abajo es el Monitor Serie, y los pulsadores del banco están en **Mandos**, dentro del panel **Reto**.\n\n";
  return intro + md;
}

function guideHtml(l, graded) {
  const head = `<small class="th-eyebrow">${esc(l.eyebrow ?? `Lección ${l.num}`)}</small><h3>${esc(l.title)}</h3>`;
  if (l.guia) {
    let md = l.guia.replace(/^<!--[\s\S]*?-->\s*/, "").replace(/^#\s+[^\n]*\n/, "");
    md = simGuide(md, l);
    if (graded) md = dropSection(md, "Para practicar");
    const body = mdToHtml(md, {
      comment: (c) =>
        c.trim() === "programa"
          ? `<button class="th-program" data-guide-program>El programa completo está en el editor ${graded ? "(es tu punto de partida)" : ""} →</button>`
          : "",
      // La guía ya se lee dentro del Sim.
      // «Pruébalo en JWPLC Sim» y «En Arduino IDE» (dónde está el ejemplo): aquí sobran.
      skipAlert: (t) => /JWPLC Sim|En Arduino IDE/i.test(t),
    });
    return `<div class="th-body th-class">${head}<p class="th-howto muted">Pulsa un trozo de código, o su título, para verlo resaltado en tu programa.</p>${body}</div>`;
  }
  let md = String(l.readme ?? "").replace(/^#\s+Curso JWPLC Basic[^\n]*\n/, "");
  if (graded) md = dropSection(md, "Para practicar");
  return `<div class="th-body">${head}${mdToHtml(md)}</div>`;
}

function renderTheory(l, graded = !!l) {
  const pane = $("theory-pane");
  window.JwsimScenePane?.setTheoryAvailable(!!l);
  const prev = state.guide;
  state.guide = l ?? null;
  clearGuideHighlight();
  if (!l) {
    pane.innerHTML = "";
    $("guide-body").innerHTML = "";
    closeLessonCard();
    showGuide();
    return;
  }
  $("guide-card").hidden = l.card === false;
  $("guide-reset").hidden = !state.exercise;
  const html = guideHtml(l, graded);
  pane.innerHTML = `<div class="side-title">Teoría</div>${html}`;
  $("guide-body").innerHTML = html;
  $("guide-body").scrollTop = 0;
  for (const box of [pane, $("guide-body")]) markGuideSnippets(box);
  showGuide();
  // La ficha se abre al entrar a la lección, no cuando el proyecto se recarga.
  if (prev?.id !== l.id && l.card !== false) openLessonCard(l, graded);
}
window.showLessonGuide = (l) => renderTheory(l, false);
// Media pantalla (≤ 1280 px): la Teoría y el Reto de Programa se abren
// encima del código y la placa en lugar de quitarles ancho; empiezan
// cerrados, se abren con su botón y uno cierra al otro.
const NARROW = window.matchMedia("(max-width: 1280px)");
const narrowOpen = { guide: false, reto: false };
function showGuide() {
  const has = !!state.guide;
  const folded = NARROW.matches ? !narrowOpen.guide : storeGet(GUIDE_FOLD_KEY) === "1";
  $("guide-pane").hidden = !has || folded;
  $("prog-rail-left").hidden = !has;
  $("guide-open").classList.toggle("active", has && !folded);
  $("guide-open").setAttribute("aria-pressed", String(has && !folded));
  window.dispatchEvent(new Event("resize"));
}

// Trozos de código C++ de la clase: se pueden pulsar. Un título que tiene
// trozos debajo resalta todos los de su parte.
function markGuideSnippets(box) {
  const heads = [...box.querySelectorAll("h4, h5, h6")];
  for (const pre of box.querySelectorAll('pre[data-lang="cpp"]')) {
    pre.classList.add("th-snippet");
    pre.title = "Ver en mi programa";
    pre.tabIndex = 0;
  }
  for (const h of heads) {
    const level = Number(h.tagName[1]);
    let n = 0;
    for (let el = h.nextElementSibling; el && !(/^H[3-6]$/.test(el.tagName) && Number(el.tagName[1]) <= level); el = el.nextElementSibling)
      if (el.classList.contains("th-snippet")) n++;
    if (n) {
      h.classList.add("th-part");
      h.title = "Ver esta parte en mi programa";
    }
  }
}

function snippetsOf(target) {
  if (target.classList.contains("th-snippet")) return [target];
  const level = Number(target.tagName[1]);
  const out = [];
  for (let el = target.nextElementSibling; el && !(/^H[3-6]$/.test(el.tagName) && Number(el.tagName[1]) <= level); el = el.nextElementSibling)
    if (el.classList.contains("th-snippet")) out.push(el);
  return out;
}

/**
 * Líneas del programa que corresponden a un trozo de código: busca sus
 * renglones (sin comentarios ni blancos) en orden, con hasta 12 renglones de
 * distancia entre uno y otro. Devuelve [primera, última] (base 1) o null.
 */
function findSnippetLines(code, snippet) {
  const clean = (x) => x.replace(/\/\/.*$/, "").trim();
  // \r\n en Windows: «.» no abarca \r, así que un comentario al final de un
  // renglón con \r no se quitaba y el trozo «no estaba» en el programa.
  const want = snippet.split(/\r?\n/).map(clean).filter(Boolean);
  const lines = code.split(/\r?\n/).map(clean);
  if (!want.length) return null;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] !== want[0]) continue;
    let j = i;
    let ok = true;
    for (let k = 1; k < want.length && ok; k++) {
      let hit = -1;
      for (let x = j + 1; x < Math.min(lines.length, j + 13); x++)
        if (lines[x] === want[k]) {
          hit = x;
          break;
        }
      if (hit < 0) ok = false;
      else j = hit;
    }
    if (ok) return [i + 1, j + 1];
  }
  return null;
}

function clearGuideHighlight() {
  const name = state.guideHl?.name;
  if (name) state.models.get(name)?.deltaDecorations(state.guideHl.ids, []);
  state.guideHl = null;
  for (const el of document.querySelectorAll(".th-on")) el.classList.remove("th-on");
}

function highlightFromGuide(target) {
  const main = mainFileName();
  const model = main && state.models.get(main);
  if (!model) return;
  const parts = snippetsOf(target);
  const ranges = parts.map((p) => findSnippetLines(model.getValue(), p.textContent)).filter(Boolean);
  const again = target.classList.contains("th-on");
  clearGuideHighlight();
  if (again) return; // segundo clic: se apaga
  if (window.JwsimTabs?.current() !== "program") window.JwsimTabs?.select("program");
  if (state.active !== main) showFile(main);
  if (!ranges.length) {
    guideNote("Esa parte ya no está igual en tu programa: la cambiaste o la borraste.");
    return;
  }
  target.classList.add("th-on");
  const ids = model.deltaDecorations(
    [],
    ranges.map(([a, b]) => ({ range: new monacoRef.Range(a, 1, b, 1), options: { isWholeLine: true, className: "guide-hl", linesDecorationsClassName: "guide-hl-bar" } })),
  );
  state.guideHl = { name: main, ids };
  editor.revealLinesInCenterIfOutsideViewport(ranges[0][0], ranges[0][1]);
}

// «Reiniciar código»: vuelve cada archivo del sketch al código de partida del
// ejercicio (el ejemplo de la lección o el .ino inicial del reto). Es una
// edición más del editor: Ctrl+Z la deshace y queda sin guardar.
async function resetToStarter() {
  const ex = state.exercise;
  if (!ex) return;
  try {
    const files = await api.exerciseStarter(ex.id, ex.lesson);
    let n = 0;
    for (const f of files) {
      const model = state.models.get(f.name);
      if (!model || model.getValue() === f.content) continue;
      model.pushStackElement();
      model.pushEditOperations([], [{ range: model.getFullModelRange(), text: f.content }], () => null);
      model.pushStackElement();
      n++;
    }
    clearGuideHighlight();
    guideNote(n ? "Volviste al código de partida. Ctrl+Z lo deshace; guarda para quedarte con él." : "Tu programa ya es el código de partida.");
  } catch (err) {
    guideNote(`No se pudo reiniciar: ${cleanError(err)}`);
  }
}

function guideNote(text) {
  const el = $("guide-note");
  el.textContent = text;
  el.hidden = false;
  clearTimeout(guideNote.t);
  guideNote.t = setTimeout(() => (el.hidden = true), 3500);
}

// ---- Ficha de la lección: ventana al centro que se cierra para empezar.
function openLessonCard(l, graded) {
  closeLessonCard();
  const ul = (xs) => (xs?.length ? `<ul>${xs.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : "");
  const sec = (t, body) => (body ? `<div class="lc-sec"><div class="lc-k">${esc(t)}</div>${body}</div>` : "");
  const connect = (l.sections ?? []).find((x) => /^qué conectar/i.test(x.title));
  const brief = graded ? state.exercise?.brief : null;
  const box = document.createElement("div");
  box.className = "lesson-card-back";
  box.id = "lesson-card";
  box.innerHTML =
    `<div class="lesson-card" role="dialog" aria-modal="true" aria-labelledby="lc-title">` +
    `<button class="icon lc-close" data-lc-close aria-label="Cerrar">✕</button>` +
    `<small class="th-eyebrow">Lección ${esc(String(l.num))}${l.unitName ? ` · ${esc(l.unitName)}` : ""}</small>` +
    `<h2 id="lc-title">${esc(l.title)}</h2>` +
    sec("Qué vas a aprender", ul(l.learn)) +
    sec("Qué necesitas", ul(l.need)) +
    sec("Qué conectar", ul(connect?.items)) +
    (brief ? sec("La práctica", `<p>${esc(brief.goal ?? "")}</p>`) : "") +
    `<p class="muted lc-tip">La clase completa queda a la izquierda del código${brief ? " y los objetivos, en el panel Reto del esquema eléctrico" : ""}.</p>` +
    `<div class="lc-foot"><button class="primary" data-lc-close>Empezar</button></div></div>`;
  document.body.appendChild(box);
  box.addEventListener("click", (e) => {
    if (e.target === box || e.target.closest("[data-lc-close]")) closeLessonCard();
  });
  box.querySelector(".lc-foot button").focus();
}
function closeLessonCard() {
  $("lesson-card")?.remove();
}
window.jwsimLessonCard = { close: closeLessonCard, open: () => state.guide && openLessonCard(state.guide, !!state.exercise?.lesson) };

function wireGuide() {
  const pane = $("guide-pane");
  // Trozos de código y títulos de la clase → resaltado en el editor; enlaces.
  for (const box of [$("guide-body"), $("theory-pane")])
    box.addEventListener("click", (e) => {
      const a = e.target.closest("a[data-md-link]");
      if (a) {
        e.preventDefault();
        const m = /\/curso-jwplc-basic\/unidad-\d+\/(\d+)-/.exec(a.getAttribute("href"));
        if (m && !/#/.test(a.getAttribute("href"))) window.openLessonById?.(`curso-${m[1]}`);
        else api.openExternal?.(a.href);
        return;
      }
      if (e.target.closest("[data-guide-program]")) {
        if (window.JwsimTabs?.current() !== "program") window.JwsimTabs?.select("program");
        editor?.focus();
        return;
      }
      const t = e.target.closest(".th-snippet, .th-part");
      if (t) highlightFromGuide(t);
    });
  $("guide-card").addEventListener("click", () => window.jwsimLessonCard.open());
  $("guide-reset").addEventListener("click", () => resetToStarter());
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && $("lesson-card")) closeLessonCard();
  });
  const saved = Number(storeGet(GUIDE_W_KEY));
  if (saved > 0) pane.style.setProperty("--guide-w", `${saved}px`);
  $("guide-fold").addEventListener("click", () => {
    if (NARROW.matches) narrowOpen.guide = false;
    else storeSet(GUIDE_FOLD_KEY, "1");
    showGuide();
  });
  // Botón «Teoría» de la barra izquierda de Programa: abre y pliega la clase.
  $("guide-open").addEventListener("click", () => {
    const open = $("guide-pane").hidden;
    if (NARROW.matches) {
      narrowOpen.guide = open;
      if (open) narrowOpen.reto = false;
      placeReto();
    } else storeSet(GUIDE_FOLD_KEY, open ? null : "1");
    showGuide();
  });
  NARROW.addEventListener("change", () => {
    showGuide();
    placeReto();
  });
  const grip = $("guide-grip");
  grip.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    grip.classList.add("dragging");
    document.body.classList.add("resizing");
    const left = pane.getBoundingClientRect().left;
    const total = document.querySelector(".code-pane").getBoundingClientRect().width;
    const width = (x) => Math.round(Math.max(200, Math.min(x - left, total - 260)));
    const move = (ev) => pane.style.setProperty("--guide-w", `${width(ev.clientX)}px`);
    const up = (ev) => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      grip.removeEventListener("pointercancel", up);
      grip.classList.remove("dragging");
      document.body.classList.remove("resizing");
      storeSet(GUIDE_W_KEY, String(width(ev.clientX)));
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
    grip.addEventListener("pointercancel", up);
  });
  grip.addEventListener("dblclick", () => {
    pane.style.removeProperty("--guide-w");
    storeSet(GUIDE_W_KEY, null);
  });
}

// ---- Tamaño de letra de la teoría, del reto y del código (A− / A+), el
// mismo en los paneles, en las dos pestañas y en el editor; se recuerda.
// En el tamaño por defecto el código va a 13 px.
const READ_KEY = "jwsim.readZoom";
const READ_DEF = 0.9;
function readZoom() {
  const z = Number(storeGet(READ_KEY));
  return z >= 0.7 && z <= 1.5 ? z : READ_DEF;
}
function setReadZoom(z) {
  z = Math.round(Math.max(0.7, Math.min(1.5, z)) * 10) / 10;
  storeSet(READ_KEY, z === READ_DEF ? null : String(z));
  document.documentElement.style.setProperty("--read-zoom", String(z));
  editor?.updateOptions({ fontSize: codeFontSize(z) });
  for (const b of document.querySelectorAll("[data-read-size]")) b.disabled = (b.dataset.readSize === "-1" && z <= 0.7) || (b.dataset.readSize === "1" && z >= 1.5);
}
function codeFontSize(z = readZoom()) {
  return Math.round((13 * z) / READ_DEF);
}
function wireReadSize() {
  setReadZoom(readZoom());
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-read-size]");
    if (b) setReadZoom(readZoom() + 0.1 * Number(b.dataset.readSize));
  });
}

// ---- Reto en Programa: el panel del esquema (ficha, objetivos, mandos) se
// muda al lado de la placa mientras Programa está a la vista, para no tener
// que ir y venir entre pestañas. Se abre y se pliega con su botón.
const PROG_RETO_KEY = "jwsim.progReto";
function placeReto() {
  const body = $("reto-body");
  const prog = mainTab() === "program";
  const dest = prog ? $("prog-reto-slot") : document.querySelector(".reto-pane");
  if (body.parentElement !== dest) dest.appendChild(body);
  const has = !!state.exercise;
  const open = has && (NARROW.matches ? narrowOpen.reto : storeGet(PROG_RETO_KEY) !== "0");
  $("prog-rail-right").hidden = !has;
  $("prog-side").hidden = !open;
  const t = $("prog-tab-reto");
  t.classList.toggle("active", open);
  t.setAttribute("aria-pressed", String(open));
}
function setProgReto(open) {
  if (NARROW.matches) {
    narrowOpen.reto = open;
    if (open) narrowOpen.guide = false;
    showGuide();
  } else storeSet(PROG_RETO_KEY, open ? null : "0");
  placeReto();
  window.dispatchEvent(new Event("resize"));
}
function wireProgReto() {
  $("prog-tab-reto").addEventListener("click", () => setProgReto($("prog-side").hidden));
  new MutationObserver(placeReto).observe(document.body, { attributes: true, attributeFilter: ["data-tab"] });
  placeReto();
  setInterval(refreshMandos, 100);
}

// Mandos del banco: los pulsadores, selectores y demás equipos accionables de
// la escena, como botones (lo mismo que un clic en el esquema o en la planta).
let mandosSig = "";
function mandosDevices() {
  const Sc = window.JwsimScene;
  if (!Sc || !state.exercise) return [];
  const out = [];
  for (const d of Sc.specForView()?.devices ?? []) {
    const acts = (Sc.actionsOf(d.id) ?? []).filter((a) => a.kind !== "value" && a.mando !== false);
    if (acts.length) out.push({ id: d.id, label: d.params?.label ?? "", name: Sc.deviceName(d.id), acts });
  }
  return out;
}
function buildMandos(devs) {
  const box = $("ex-mandos");
  box.hidden = !devs.length;
  if (!devs.length) return (box.innerHTML = "");
  const btn = (d, a) => {
    const kind = a.kind === "momentary" ? "mantén apretado" : a.kind === "toggle" ? "clic: cambia" : "clic: siguiente posición";
    const what = devs.filter((x) => x.id === d.id)[0].acts.length > 1 ? ` · ${esc(a.label ?? a.id)}` : "";
    return `<button class="mando" data-dev="${esc(d.id)}" data-act="${esc(a.id)}" data-kind="${esc(a.kind ?? "")}" title="${esc(`${d.name}: ${a.label ?? a.id} (${kind})`)}"><b>${esc(d.id)}</b>${d.label ? ` ${esc(d.label)}` : ""}${what}<small></small></button>`;
  };
  box.innerHTML =
    `<div class="mandos-head">Mandos del banco</div><p class="mandos-off muted">Pulsa <b>Ejecutar</b> para accionarlos.</p>` +
    `<div class="mandos">${devs.flatMap((d) => d.acts.map((a) => btn(d, a))).join("")}</div>`;
}
function refreshMandos() {
  const devs = mandosDevices();
  const sig = JSON.stringify(devs.map((d) => [d.id, d.label, d.acts.map((a) => a.id)]));
  if (sig !== mandosSig) {
    mandosSig = sig;
    buildMandos(devs);
  }
  const Sc = window.JwsimScene;
  if (!devs.length || !Sc) return;
  const run = !!Sc.running?.();
  $("ex-mandos").classList.toggle("off", !run);
  for (const b of $("ex-mandos").querySelectorAll(".mando")) {
    b.disabled = !run;
    const v = run ? Sc.actionState(b.dataset.dev, b.dataset.act) : undefined;
    // Mientras se mantiene apretado, o hasta que la simulación confirme el
    // cambio de un interruptor, manda lo que hizo el alumno.
    if (b.classList.contains("held")) continue;
    if (b.dataset.pending !== undefined) {
      if (String(!!v) !== b.dataset.pending && run) continue;
      delete b.dataset.pending;
    }
    b.classList.toggle("on", v === true || (typeof v === "number" && v > 0));
    b.querySelector("small").textContent = typeof v === "number" ? ` · ${v}` : "";
  }
}
function wireMandos() {
  const box = $("ex-mandos");
  const act = (b, v) => window.JwsimScene?.act(b.dataset.dev, b.dataset.act, v);
  box.addEventListener("pointerdown", (e) => {
    const b = e.target.closest(".mando");
    if (!b || b.disabled || e.button !== 0) return;
    const Sc = window.JwsimScene;
    const kind = b.dataset.kind;
    if (kind === "momentary") {
      // Se ve apretado al instante; la lectura real llega con la simulación.
      b.classList.add("on", "held");
      act(b, true);
      b.setPointerCapture(e.pointerId);
      const up = () => {
        b.classList.remove("on", "held");
        act(b, false);
        b.removeEventListener("pointerup", up);
        b.removeEventListener("pointercancel", up);
      };
      b.addEventListener("pointerup", up);
      b.addEventListener("pointercancel", up);
    } else if (kind === "toggle") {
      const v = !Sc.actionState(b.dataset.dev, b.dataset.act);
      b.classList.toggle("on", v);
      b.dataset.pending = String(v);
      act(b, v);
    }
    else {
      const a = Sc.actionsOf(b.dataset.dev).find((x) => x.id === b.dataset.act);
      const opts = (a?.options ?? []).map(Number);
      if (opts.length) act(b, opts[(opts.indexOf(Number(Sc.actionState(b.dataset.dev, b.dataset.act) ?? opts[0])) + 1) % opts.length]);
    }
  });
}

// ---- Ficha del reto (exercise.brief) y paso al siguiente (centro de aprendizaje).
function renderBrief(expanded) {
  const box = $("ex-brief");
  const b = state.exercise?.brief;
  box.hidden = !b;
  if (!b) return;
  const list = (xs) => (xs ?? []).map((x) => `<li>${esc(x)}</li>`).join("");
  box.classList.toggle("collapsed", !expanded);
  if (!expanded) $("scene-side").scrollTop = 0;
  box.innerHTML = expanded
    ? `<div class="brief-sec"><div class="brief-k">El objetivo</div><p>${esc(b.goal ?? "")}</p></div>` +
      `<div class="brief-sec"><div class="brief-k">Pasos</div><ol>${list(b.steps)}</ol></div>` +
      `<div class="brief-sec"><div class="brief-k">Con qué trabaja</div><ul class="brief-uses">${list(b.uses)}</ul></div>` +
      `<div class="brief-nav"><button class="primary" data-brief="start">Empezar</button><span class="muted">Programe y pulse ▶ Ejecutar; los pulsadores del banco están en Mandos. Los objetivos se marcan en vivo.</span></div>`
    : `<button class="link" data-brief="show">Ver ficha del reto</button><span class="muted"> · ${esc(b.goal ?? "")}</span>`;
}

async function reportDone(via, grade) {
  try {
    const r = await api.learnComplete(state.exercise.id, via, grade);
    window.dispatchEvent(new CustomEvent("jwsim:learnchange"));
    return r;
  } catch {
    return null;
  }
}

function fillAfter(el, r, lead = "") {
  if (!el || !r) return;
  el.innerHTML =
    (lead ? `<b>${esc(lead)}</b> ` : "") +
    (r.teaches ? `<span class="learn-teaches">Qué enseña: ${esc(r.teaches)}</span>` : "") +
    (r.lesson
      ? r.next
        ? ` <button class="primary small" data-next-lesson="${esc(r.next)}">Siguiente lección →</button>`
        : ` <span class="muted">Terminó las prácticas de esta unidad.</span>`
      : r.next
        ? ` <button class="primary small" data-next="${esc(r.next)}">Siguiente reto →</button>`
        : ` <span class="muted">Terminó todos los retos abiertos.</span>`);
}

window.openLessonById = async (id, lang) => {
  if (!(await guardUnsaved("abrir la lección"))) return;
  try {
    applyProject(await api.openLesson(id, lang));
  } catch (err) {
    consoleWrite(`[jwsim] ${cleanError(err)}\n`, "fatal");
  }
};

window.openExerciseById = async (id) => {
  if (!(await guardUnsaved("abrir el ejercicio"))) return;
  try {
    applyProject(await api.openExercise(id));
  } catch (err) {
    consoleWrite(`[jwsim] ${cleanError(err)}
`, "fatal");
  }
};

window.openLabById = async (id) => {
  if (!(await guardUnsaved("abrir el laboratorio"))) return;
  try {
    const res = await api.openLab(id);
    applyProject(res);
    if (res?.guide) consoleWrite(`${res.guide.trim()}
`, "sys");
    // Se arma en la Planta 3D: se abre ahí.
    window.JwsimTabs?.select?.("plant");
  } catch (err) {
    consoleWrite(`[jwsim] ${cleanError(err)}
`, "fatal");
  }
};

window.openArchById = async (id) => {
  if (!(await guardUnsaved("abrir la arquitectura"))) return;
  try {
    const res = await api.openArch(id);
    applyProject(res);
    if (res?.showcase) consoleWrite(`${res.showcase.trim()}\n`, "sys");
  } catch (err) {
    consoleWrite(`[jwsim] ${cleanError(err)}\n`, "fatal");
  }
};

document.addEventListener("click", (e) => {
  if (e.target.closest("#scene-devmgr")) return window.JwsimDevices?.open();
  if (e.target.closest('[data-reto="show"]')) return window.JwsimShowReto?.();
  const b = e.target.closest("[data-brief], [data-next], [data-next-lesson]");
  if (!b) return;
  if (b.dataset.next) window.openExerciseById(b.dataset.next);
  else if (b.dataset.nextLesson) window.openLessonById(b.dataset.nextLesson);
  else if (b.dataset.brief === "start") renderBrief(false);
  else renderBrief(true);
});

function renderGrade(g) {
  if (!g.ok) {
    const diag = (g.diagnostics ?? []).map((d) => `<li>${esc(d.file?.split(/[\\/]/).pop() ?? "")}:${d.line}: ${esc(d.message)}</li>`).join("");
    return `<div class="grade bad"><div class="grade-num">0<small>/20</small></div><div>${g.stage === "build" ? "El sketch no compila." : esc(g.error ?? "No se pudo calificar.")}${diag ? `<ul>${diag}</ul>` : ""}</div></div>`;
  }
  const cls = g.grade >= 14 ? "ok" : g.grade >= 11 ? "mid" : "bad";
  let html = `<div class="grade ${cls}"><div class="grade-num">${String(g.grade).replace(".", ",")}<small>/20</small></div><div>${g.score} de ${g.max} puntos</div></div>`;
  for (const c of g.cases) {
    html += `<div class="grade-case"><div class="grade-case-head"><span>${esc(c.name)}</span><span>${c.score}/${c.max}</span></div><ul>`;
    for (const k of c.checks) html += `<li class="${k.ok ? "ok" : "bad"}">${k.ok ? "✓" : "✗"} ${esc(k.description)} <span class="muted">(${k.ok ? k.points : 0}/${k.points})</span>${!k.ok && k.detail ? `<div class="muted">${esc(k.detail)}</div>` : ""}</li>`;
    html += "</ul></div>";
  }
  return html;
}

async function gradeExercise() {
  if (!state.exercise || !state.sketch) return;
  await saveSketch();
  $("btn-grade").disabled = true;
  $("grade-note").textContent = "Calificando: compila y corre cada caso con la escena…";
  $("grade-result").innerHTML = "";
  try {
    const g = await api.gradeExercise(state.exercise.file, state.sketch.dir);
    $("grade-result").innerHTML = renderGrade(g);
    $("grade-note").textContent = g.ok ? `Calificado en ${(g.wall_ms / 1000).toFixed(1)} s` : "";
    // Una lección solo se da por hecha con sus objetivos en vivo.
    if (g.ok && g.grade >= 14 && state.exercise?.id && !state.exercise.lesson) {
      const box = document.createElement("div");
      box.className = "learn-after grade-pass";
      $("grade-result").prepend(box);
      fillAfter(box, await reportDone("grade", g.grade), "Reto aprobado.");
    }
  } catch (err) {
    $("grade-note").textContent = cleanError(err);
  } finally {
    $("btn-grade").disabled = false;
  }
}

async function populateExercises() {
  state.exercises = (await api.listExercises()) ?? [];
  return state.exercises;
}

async function populateArchs() {
  state.archs = (await api.listArchs?.()) ?? [];
  return state.archs;
}

// ------------------------------------------------------------- arranque
async function populateExamples() {
  return (await api.listExamples()) ?? [];
}

// ------------------------------------------------------------- autoformato
// Ctrl+T (Herramientas > Autoformato), como Arduino IDE: formatea la pestaña
// activa con clang-format. Es una sola edición: Ctrl+Z la deshace entera.
async function formatModel(model) {
  const name = model.uri.path.split("/").pop();
  const r = await api.formatCode(model.getValue(), name, state.sketch?.dir ?? null);
  if (r?.error) throw new Error(r.error);
  return r;
}
async function autoFormat() {
  if (!editor || !state.active || state.sketch?.openplc) return;
  const model = editor.getModel();
  if (!model || model.getLanguageId() !== "cpp" || editor.getOption(monacoRef.editor.EditorOption.readOnly)) return;
  try {
    const before = model.getValue();
    const { text, style } = await formatModel(model);
    if (model.getValue() !== before) return; // cambió mientras se formateaba
    const note = $("sb-build");
    if (text === before) {
      note.textContent = "Autoformato: sin cambios";
      return;
    }
    const pos = editor.getPosition();
    editor.pushUndoStop();
    editor.executeEdits("autoformato", [{ range: model.getFullModelRange(), text }]);
    editor.pushUndoStop();
    // El cursor queda en la misma línea (el formato rara vez la mueve mucho).
    const line = Math.min(pos.lineNumber, model.getLineCount());
    editor.setPosition({ lineNumber: line, column: model.getLineFirstNonWhitespaceColumn(line) || 1 });
    editor.revealLineInCenterIfOutsideViewport(line);
    note.textContent = `Autoformato aplicado (${style})`;
  } catch (err) {
    consoleWrite(`[jwsim] autoformato: ${err.message}\n`, "sys");
  }
}

// ------------------------------------------------------------- divisor
// Divisor entre el editor y la simulación: arrastrar cambia el ancho del
// editor (con flechas, de a 24 px); doble clic vuelve al reparto inicial.
// El ancho se recuerda en este equipo (localStorage).
const SPLIT_KEY = "jwsim.codeWidth";
const SPLIT_MIN = 320; // editor
const SPLIT_MIN_SIM = 360; // simulación
function storeGet(k) {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
function storeSet(k, v) {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* sin almacenamiento: solo dura la sesión */
  }
}
function setCodeWidth(px, save = true) {
  const ws = document.querySelector(".workspace");
  if (px === null) {
    ws.style.removeProperty("--code-w");
    ws.classList.remove("code-w");
    if (save) storeSet(SPLIT_KEY, null);
    return;
  }
  const max = ws.clientWidth - SPLIT_MIN_SIM - 6;
  const w = Math.round(Math.max(SPLIT_MIN, Math.min(px, max)));
  ws.style.setProperty("--code-w", `${w}px`);
  ws.classList.add("code-w");
  if (save) storeSet(SPLIT_KEY, String(w));
}
function wireSplitter() {
  const bar = $("splitter");
  const ws = document.querySelector(".workspace");
  const saved = Number(storeGet(SPLIT_KEY));
  if (saved > 0) setCodeWidth(saved, false);
  bar.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    bar.setPointerCapture(e.pointerId);
    bar.classList.add("dragging");
    document.body.classList.add("resizing");
    const left = ws.getBoundingClientRect().left;
    const move = (ev) => setCodeWidth(ev.clientX - left, false);
    const up = (ev) => {
      bar.removeEventListener("pointermove", move);
      bar.removeEventListener("pointerup", up);
      bar.removeEventListener("pointercancel", up);
      bar.classList.remove("dragging");
      document.body.classList.remove("resizing");
      setCodeWidth(ev.clientX - left);
    };
    bar.addEventListener("pointermove", move);
    bar.addEventListener("pointerup", up);
    bar.addEventListener("pointercancel", up);
  });
  bar.addEventListener("dblclick", () => setCodeWidth(null));
  bar.addEventListener("keydown", (e) => {
    const step = e.key === "ArrowLeft" ? -24 : e.key === "ArrowRight" ? 24 : 0;
    if (!step) return;
    e.preventDefault();
    setCodeWidth(document.querySelector(".code-pane").getBoundingClientRect().width + step);
  });
  // Al achicar la ventana, el ancho guardado no debe dejar sin lugar a la simulación.
  window.addEventListener("resize", () => {
    const cur = parseFloat(ws.style.getPropertyValue("--code-w"));
    if (cur > 0) setCodeWidth(cur, false);
  });
}

// Paneles laterales de la escena (tipo Altium): barra izquierda (Diagrama de
// estados) y barra derecha (Reto, Equipos, Propiedades), ambos con ancho
// ajustable por divisor y plegado en un clic.
const SIDE_KEY = "jwsim.scenePane";
const SIDE_W_KEY = "jwsim.sceneSideW";
const LEFT_KEY = "jwsim.sceneLeftPane";
const LEFT_W_KEY = "jwsim.sceneLeftW";
const PLANT_LEFT_KEY = "jwsim.plantLeftPane";
const PLANT_LEFT_W_TREE_KEY = "jwsim.plantTreeW";
const PLANT_LEFT_W_STATES_KEY = "jwsim.plantStatesW";
const PLANT_RIGHT_W_KEY = "jwsim.plantRightW";
const SCENE_MIN_STAGE = 260;
const SCENE_LEFT_DEF = 440;
const SCENE_TREE_DEF = 270;
const SCENE_LEFT_MIN = 220;
const SCENE_LEFT_MAX = 680;
const SCENE_SIDE_MIN = 240;
const SCENE_SIDE_MAX = 560;
// Paneles izquierdos disponibles: árbol de componentes (siempre), diagrama de
// estados (escena con cilindros), Ladder en vivo y teoría de la lección abierta.
const leftAvail = { tree: true, states: false, teoria: false, ladder: false };
const liveSideW = { left: null, right: null };

function scenePaneWidth(side, fallback) {
  if (liveSideW[side] != null) return liveSideW[side];
  const raw = Number(storeGet(side === "left" ? LEFT_W_KEY : SIDE_W_KEY));
  return raw > 0 ? raw : fallback;
}
function clampSideWidths() {
  const main = document.querySelector(".scene-main");
  if (!main) return;
  const total = main.getBoundingClientRect().width;
  const leftOpen = !main.classList.contains("left-collapsed");
  const sideOpen = !main.classList.contains("side-collapsed");
  const rails = 72 + (leftOpen ? 5 : 0) + (sideOpen ? 5 : 0);
  const avail = total > 0 ? Math.max(0, total - rails - SCENE_MIN_STAGE) : 1200;

  const leftDef = main.dataset.leftPane === "tree" ? SCENE_TREE_DEF : SCENE_LEFT_DEF;
  const sideDef = main.dataset.pane === "reto" ? 380 : 340;
  let lw = leftOpen ? Math.max(SCENE_LEFT_MIN, Math.min(SCENE_LEFT_MAX, scenePaneWidth("left", leftDef))) : 0;
  let rw = sideOpen ? Math.max(SCENE_SIDE_MIN, Math.min(SCENE_SIDE_MAX, scenePaneWidth("right", sideDef))) : 0;

  if (total > 0 && lw + rw > avail) {
    if (leftOpen && sideOpen) {
      const minL = Math.min(SCENE_LEFT_MIN, Math.floor(avail / 2));
      const minR = Math.min(SCENE_SIDE_MIN, Math.floor(avail / 2));
      const excess = lw + rw - avail;
      const dl = Math.min(Math.max(0, lw - minL), Math.round(excess * 0.6));
      lw -= dl;
      rw = Math.max(minR, rw - (excess - dl));
      if (lw + rw > avail) lw = Math.max(0, avail - rw);
    } else if (leftOpen) {
      lw = avail;
    } else if (sideOpen) {
      rw = avail;
    }
  }
  if (leftOpen) main.style.setProperty("--scene-left-w", `${Math.round(lw)}px`);
  else main.style.removeProperty("--scene-left-w");
  if (sideOpen && (liveSideW.right != null || storeGet(SIDE_W_KEY) || (total > 0 && rw < sideDef))) {
    main.style.setProperty("--scene-side-w", `${Math.round(rw)}px`);
  } else {
    main.style.removeProperty("--scene-side-w");
  }
  return { lw: Math.round(lw), rw: Math.round(rw) };
}
function setSideWidth(side, px, save = true) {
  const key = side === "left" ? LEFT_W_KEY : SIDE_W_KEY;
  if (px === null) {
    liveSideW[side] = null;
    try {
      localStorage.removeItem(key);
    } catch {}
    clampSideWidths();
    window.JwsimStateDiag?.resize?.();
    return;
  }
  const min = side === "left" ? SCENE_LEFT_MIN : SCENE_SIDE_MIN;
  const max = side === "left" ? SCENE_LEFT_MAX : SCENE_SIDE_MAX;
  liveSideW[side] = Math.round(Math.max(min, Math.min(max, px)));
  const clamped = clampSideWidths();
  const applied = side === "left" ? clamped?.lw : clamped?.rw;
  if (save) {
    liveSideW[side] = null;
    if (applied != null) storeSet(key, String(applied));
  }
  window.JwsimStateDiag?.resize?.();
}
function wireSceneSplitter(id, side) {
  const bar = $(id);
  const main = document.querySelector(".scene-main");
  if (!bar || !main) return;
  bar.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    bar.setPointerCapture(e.pointerId);
    bar.classList.add("dragging");
    document.body.classList.add("resizing");
    const widthAt = (ev) => {
      const r = main.getBoundingClientRect();
      return side === "left" ? ev.clientX - r.left - 36 : r.right - 36 - ev.clientX;
    };
    const move = (ev) => setSideWidth(side, widthAt(ev), false);
    const finish = (ev, commit) => {
      bar.removeEventListener("pointermove", move);
      bar.removeEventListener("pointerup", onUp);
      bar.removeEventListener("pointercancel", onCancel);
      bar.classList.remove("dragging");
      document.body.classList.remove("resizing");
      if (commit) {
        setSideWidth(side, widthAt(ev), true);
      } else {
        liveSideW[side] = null;
        clampSideWidths();
        window.JwsimStateDiag?.resize?.();
      }
    };
    const onUp = (ev) => finish(ev, true);
    const onCancel = (ev) => finish(ev, false);
    bar.addEventListener("pointermove", move);
    bar.addEventListener("pointerup", onUp);
    bar.addEventListener("pointercancel", onCancel);
  });
  bar.addEventListener("dblclick", () => setSideWidth(side, null));
  bar.addEventListener("keydown", (e) => {
    const dir = e.key === "ArrowLeft" ? -24 : e.key === "ArrowRight" ? 24 : 0;
    if (!dir) return;
    e.preventDefault();
    const el = $(side === "left" ? "scene-left" : "scene-side");
    const cur = el?.getBoundingClientRect().width ?? (side === "left" ? SCENE_LEFT_DEF : 340);
    setSideWidth(side, cur + (side === "left" ? dir : -dir), true);
  });
}
function setLeftPane(pane, save = true) {
  const main = document.querySelector(".scene-main");
  const open = pane && leftAvail[pane] ? pane : null;
  main.classList.toggle("left-collapsed", !open);
  for (const t of document.querySelectorAll("#scene-left-bar .side-tab-left")) {
    const on = t.dataset.leftPane === open;
    t.classList.toggle("active", on);
    t.setAttribute("aria-pressed", String(on));
  }
  for (const p of document.querySelectorAll("#scene-left .left-pane")) p.hidden = p.dataset.leftPane !== open;
  main.dataset.leftPane = open ?? "";
  // Media pantalla: los paneles flotan sobre el lienzo, solo uno a la vez.
  if (open && NARROW.matches && !main.classList.contains("side-collapsed")) setScenePane(null, false);
  if (save) storeSet(LEFT_KEY, pane || "none");
  clampSideWidths();
  if (document.body.dataset.tab !== "plant") {
    window.JwsimStateDiag?.setVisible?.(document.body.dataset.tab === "schematic" && open === "states");
    window.JwsimStateDiag?.resize?.();
  }
  if (open === "tree") window.JwsimComponentTree?.refresh?.();
}
function setLeftAvailability(hasPneu) {
  leftAvail.states = !!hasPneu;
  const btn = $("scene-tab-states");
  if (btn) {
    btn.disabled = !leftAvail.states;
    btn.title = leftAvail.states
      ? "Diagrama de estados en vivo (FluidSIM): cilindros, bobinas, sensores y presión"
      : "Diagrama de estados: la escena necesita una electroválvula con cilindro";
  }
  window.JwsimPlantPane?.setStatesAvailable?.(leftAvail.states);
  const saved = storeGet(LEFT_KEY);
  // Con una lección abierta manda la teoría.
  if (leftAvail.teoria) return;
  const pick =
    saved === "none"
      ? null
      : saved === "states" && leftAvail.states
        ? "states"
        : saved === "ladder" && leftAvail.ladder
          ? "ladder"
          : !NARROW.matches
            ? "tree"
            : null;
  setLeftPane(pick, false);
}
function setScenePane(pane, save = true) {
  const main = document.querySelector(".scene-main");
  main.classList.toggle("side-collapsed", !pane);
  for (const t of document.querySelectorAll("#scene-view .side-tab")) {
    const on = t.dataset.pane === pane;
    t.classList.toggle("active", on);
    t.setAttribute("aria-pressed", String(on));
  }
  for (const p of document.querySelectorAll("#scene-side .side-pane")) p.hidden = p.dataset.pane !== pane;
  main.dataset.pane = pane ?? "";
  if (pane && NARROW.matches && !main.classList.contains("left-collapsed")) setLeftPane(null, false);
  if (save) storeSet(SIDE_KEY, pane || "none");
  clampSideWidths();
  if (pane === "add") $("scene-add-filter").focus();
}
// Al pasar a media pantalla (p. ej. la ventana a la mitad del monitor) con
// los dos paneles del esquema abiertos, queda uno solo: en angosto flotan
// sobre el lienzo y juntos lo tapaban entero.
NARROW.addEventListener("change", () => {
  const main = document.querySelector(".scene-main");
  if (NARROW.matches && main && !main.classList.contains("left-collapsed") && !main.classList.contains("side-collapsed")) setScenePane(null, false);
});
function wireSceneSide() {
  const saved = storeGet(SIDE_KEY);
  setScenePane(NARROW.matches || saved === "none" ? null : saved === "add" ? "add" : "props", false);
  setLeftAvailability(false);
  wireSceneSplitter("scene-left-splitter", "left");
  wireSceneSplitter("scene-side-splitter", "right");
  const mainEl = document.querySelector(".scene-main");
  if (mainEl) new ResizeObserver(() => clampSideWidths()).observe(mainEl);
  window.addEventListener("resize", () => {
    clampSideWidths();
    window.JwsimStateDiag?.resize?.();
  });
  // Ir al reto: la vista del esquema con su pestaña abierta.
  // Ir al reto: en Programa, su panel al lado de la placa; en el esquema, su
  // pestaña del panel derecho; desde la planta o la placa, se va a Programa.
  window.JwsimShowReto = () => {
    setScenePane("reto", false);
    if (!["program", "schematic"].includes(mainTab())) window.JwsimTabs?.select("program");
    setProgReto(true);
  };
  for (const t of document.querySelectorAll("#scene-view .side-tab"))
    t.addEventListener("click", () => setScenePane(document.querySelector(".scene-main").dataset.pane === t.dataset.pane ? null : t.dataset.pane));
  for (const t of document.querySelectorAll("#scene-left-bar .side-tab-left"))
    t.addEventListener("click", () => {
      if (t.disabled) return;
      setLeftPane(document.querySelector(".scene-main").dataset.leftPane === t.dataset.leftPane ? null : t.dataset.leftPane, true);
    });
  // Al seleccionar un equipo o un cable con el panel abierto, se ven sus propiedades.
  // Con el reto abierto no se cambia: el alumno opera la escena mirando los objetivos.
  window.JwsimScenePane = {
    showProps: () => !["", "reto"].includes(document.querySelector(".scene-main").dataset.pane ?? "") && setScenePane("props", false),
    openProps: () => setScenePane("props", true),
    setLeftAvailability,
    setLeftPane,
    setTheoryAvailable(on) {
      leftAvail.teoria = !!on;
      $("scene-tab-teoria").hidden = !on;
      if (on && !NARROW.matches) setLeftPane("teoria", false);
      else if (document.querySelector(".scene-main").dataset.leftPane === "teoria") setLeftPane("tree", false);
    },
    // Ladder en vivo (ladder-edit.js): la pestaña aparece con un programa
    // Ladder; se reabre si quedó abierta y no manda la teoría.
    setLadderAvailable(on) {
      on = !!on;
      if (leftAvail.ladder === on) return;
      leftAvail.ladder = on;
      $("scene-tab-ladder").hidden = !on;
      const cur = document.querySelector(".scene-main").dataset.leftPane;
      if (on && (!cur || cur === "tree") && storeGet(LEFT_KEY) === "ladder" && !NARROW.matches) setLeftPane("ladder", false);
      else if (!on && cur === "ladder") setLeftPane(NARROW.matches ? null : "tree", false);
    },
    isLeftOpen: () => !document.querySelector(".scene-main")?.classList.contains("left-collapsed"),
  };
  wirePlantSide();
}

function wirePlantSide() {
  const row = $("plant-row");
  if (!row) return;
  let leftPane = null;
  let rightPane = null;
  let ladderAvail = false;
  let statesAvail = false;

  const applyLeftWidth = (pane) => {
    if (!pane) {
      row.style.removeProperty("--plant-left-w");
      return;
    }
    if (pane === "ladder") {
      const w = Number(storeGet("jwsim.ldSideW"));
      row.style.setProperty("--plant-left-w", `${w > 0 ? w : 460}px`);
    } else if (pane === "states") {
      const w = Number(storeGet(PLANT_LEFT_W_STATES_KEY));
      row.style.setProperty("--plant-left-w", `${w > 0 ? w : SCENE_LEFT_DEF}px`);
    } else {
      const w = Number(storeGet(PLANT_LEFT_W_TREE_KEY));
      row.style.setProperty("--plant-left-w", `${w > 0 ? w : SCENE_TREE_DEF}px`);
    }
  };
  const syncRightWidth = () => {
    const w = Number(storeGet(PLANT_RIGHT_W_KEY));
    if (w > 0) row.style.setProperty("--plant-right-w", `${w}px`);
    else row.style.removeProperty("--plant-right-w");
  };

  const syncStateDiagHost = () => {
    const sdEl = $("state-diag-pane");
    if (!sdEl) return;
    const inPlant = document.body.dataset.tab === "plant";
    if (inPlant) {
      const plantLeft = $("plant-left");
      const grip = $("plant-left-grip");
      if (plantLeft && sdEl.parentElement !== plantLeft) plantLeft.insertBefore(sdEl, grip ?? null);
      const show = statesAvail && leftPane === "states";
      sdEl.hidden = !show;
      window.JwsimStateDiag?.setVisible?.(show);
      if (show) window.JwsimStateDiag?.resize?.();
    } else {
      const sceneLeft = $("scene-left");
      const theory = $("theory-pane");
      if (sceneLeft && sdEl.parentElement !== sceneLeft) sceneLeft.insertBefore(sdEl, theory ?? null);
      const scenePane = document.querySelector(".scene-main")?.dataset.leftPane;
      const show = scenePane === "states";
      sdEl.hidden = !show;
      window.JwsimStateDiag?.setVisible?.(document.body.dataset.tab === "schematic" && show);
      if (show) window.JwsimStateDiag?.resize?.();
    }
  };

  const setPlantLeft = (pane, save = true) => {
    const open = pane === "ladder" ? (ladderAvail ? "ladder" : null) : pane === "states" ? (statesAvail ? "states" : null) : pane === "tree" ? "tree" : null;
    leftPane = open;
    const nextAttr = open ?? "";
    row.classList.toggle("left-open", !!open);
    if (row.dataset.leftPane !== nextAttr) row.dataset.leftPane = nextAttr;
    const treeBtn = $("plant-tab-tree");
    const statesBtn = $("plant-tab-states");
    const ldBtn = $("plant-tab-ladder");
    if (treeBtn) {
      treeBtn.classList.toggle("active", open === "tree");
      treeBtn.setAttribute("aria-pressed", String(open === "tree"));
    }
    if (statesBtn) {
      statesBtn.classList.toggle("active", open === "states");
      statesBtn.setAttribute("aria-pressed", String(open === "states"));
    }
    if (ldBtn) {
      ldBtn.classList.toggle("active", open === "ladder");
      ldBtn.setAttribute("aria-pressed", String(open === "ladder"));
    }
    const treePane = $("plant-tree-pane");
    if (treePane) treePane.hidden = open !== "tree";
    const ldEl = $("ld-side");
    if (ldEl && ldEl.parentElement === $("plant-left")) ldEl.hidden = open !== "ladder";
    applyLeftWidth(open);
    if (save) storeSet(PLANT_LEFT_KEY, open || "none");
    if (open === "tree") window.JwsimComponentTree?.refresh?.();
    window.JwsimPlcDiagram?.syncPlantLeft?.();
    syncStateDiagHost();
  };

  const setPlantRight = (pane) => {
    const prev = rightPane;
    const next = pane === "diag" || pane === "armar" ? pane : null;
    if (prev === next) return;
    rightPane = next;
    row.classList.toggle("right-open", !!next);
    row.dataset.rightPane = next ?? "";
    if (prev === "diag" && next !== "diag") window.JwsimDiag?.show3d?.(false);
    if (prev === "armar" && next !== "armar") window.Jwsim3D?.armar?.(false);
    const diagBtn = $("view3d-diag-btn");
    const armarBtn = $("view3d-armar");
    const diagPane = $("view3d-diag");
    const buildPane = $("view3d-build");
    diagBtn?.classList.toggle("active", next === "diag");
    diagBtn?.classList.toggle("on", next === "diag");
    diagBtn?.setAttribute("aria-pressed", String(next === "diag"));
    armarBtn?.classList.toggle("active", next === "armar");
    armarBtn?.classList.toggle("on", next === "armar");
    armarBtn?.setAttribute("aria-pressed", String(next === "armar"));
    if (diagPane) diagPane.hidden = next !== "diag";
    if (buildPane) buildPane.hidden = next !== "armar";
    syncRightWidth();
  };

  $("plant-tab-tree")?.addEventListener("click", () => {
    setPlantLeft(leftPane === "tree" ? null : "tree", true);
  });
  $("plant-tab-states")?.addEventListener("click", () => {
    if (!statesAvail) return;
    setPlantLeft(leftPane === "states" ? null : "states", true);
  });
  new MutationObserver(() => syncStateDiagHost()).observe(document.body, { attributes: true, attributeFilter: ["data-tab"] });

  // Divisor derecho del panel de Planta 3D.
  const rgrip = $("plant-side-grip");
  if (rgrip) {
    rgrip.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      const x0 = ev.clientX;
      const w0 = $("plant-side")?.getBoundingClientRect().width || 340;
      rgrip.setPointerCapture(ev.pointerId);
      rgrip.classList.add("dragging");
      document.body.classList.add("resizing");
      const move = (e) => row.style.setProperty("--plant-right-w", `${Math.max(240, Math.min(row.clientWidth - 260, w0 + x0 - e.clientX))}px`);
      const up = () => {
        rgrip.removeEventListener("pointermove", move);
        rgrip.classList.remove("dragging");
        document.body.classList.remove("resizing");
        const w = Math.round($("plant-side")?.getBoundingClientRect().width || 340);
        storeSet(PLANT_RIGHT_W_KEY, String(w));
      };
      rgrip.addEventListener("pointermove", move);
      rgrip.addEventListener("pointerup", up, { once: true });
      rgrip.addEventListener("pointercancel", up, { once: true });
    });
    rgrip.addEventListener("dblclick", () => {
      try {
        localStorage.removeItem(PLANT_RIGHT_W_KEY);
      } catch {}
      syncRightWidth();
    });
  }

  const savedLeft = storeGet(PLANT_LEFT_KEY);
  setPlantLeft(savedLeft === "none" || NARROW.matches ? null : "tree", false);

  window.JwsimPlantPane = {
    setLeftPane: setPlantLeft,
    setRightPane: setPlantRight,
    leftPane: () => leftPane,
    rightPane: () => rightPane,
    setLadderAvailable(on) {
      on = !!on;
      if (ladderAvail === on) return;
      ladderAvail = on;
      const btn = $("plant-tab-ladder");
      if (btn) btn.hidden = !ladderAvail;
      if (ladderAvail && storeGet(PLANT_LEFT_KEY) === "ladder" && !NARROW.matches) setPlantLeft("ladder", false);
      else if (!ladderAvail && leftPane === "ladder") setPlantLeft(storeGet(PLANT_LEFT_KEY) === "none" || NARROW.matches ? null : "tree", false);
    },
    setStatesAvailable(on) {
      statesAvail = !!on;
      const btn = $("plant-tab-states");
      if (btn) {
        btn.disabled = !statesAvail;
        btn.title = statesAvail
          ? "Diagrama de estados en vivo (FluidSIM): cilindros, bobinas, sensores y presión"
          : "Diagrama de estados: la escena necesita una electroválvula con cilindro";
      }
      if (statesAvail && storeGet(PLANT_LEFT_KEY) === "states" && !NARROW.matches) setPlantLeft("states", false);
      else if (!statesAvail && leftPane === "states") setPlantLeft(storeGet(PLANT_LEFT_KEY) === "none" || NARROW.matches ? null : "tree", false);
      else syncStateDiagHost();
    },
    saveLeftWidth(w) {
      if (leftPane === "tree") storeSet(PLANT_LEFT_W_TREE_KEY, String(w));
      else if (leftPane === "states") storeSet(PLANT_LEFT_W_STATES_KEY, String(w));
    },
    resetLeftWidth() {
      if (leftPane === "tree") {
        try {
          localStorage.removeItem(PLANT_LEFT_W_TREE_KEY);
        } catch {}
      } else if (leftPane === "states") {
        try {
          localStorage.removeItem(PLANT_LEFT_W_STATES_KEY);
        } catch {}
      }
      applyLeftWidth(leftPane);
      window.JwsimStateDiag?.resize?.();
    },
  };
}

// Panel inferior: alto ajustable con su divisor y plegable a una barra con
// sus pestañas. Cada pestaña principal recuerda su estado: en Programa empieza
// abierto; en Esquema, Planta 3D y Placa, plegado (el lienzo usa toda la
// altura). Se abre solo con un error de compilación o del firmware.
const DOCK_KEY = "jwsim.dock.";
const DOCK_MIN = 120;
const DOCK_MIN_TOP = 300; // editor y placa
const mainTab = () => document.body.dataset.tab || "program";
function dockState(tab = mainTab()) {
  try {
    const v = JSON.parse(storeGet(DOCK_KEY + tab) ?? "null");
    if (v && typeof v === "object") return v;
  } catch {}
  return { collapsed: tab !== "program", h: 0 };
}
function saveDock(patch) {
  storeSet(DOCK_KEY + mainTab(), JSON.stringify({ ...dockState(), ...patch }));
}
function setDockHeight(px, save = true) {
  if (px === null) {
    document.body.style.removeProperty("--dock-h");
    if (save) saveDock({ h: 0 });
    return;
  }
  const max = window.innerHeight - DOCK_MIN_TOP;
  const h = Math.round(Math.max(DOCK_MIN, Math.min(px, max)));
  document.body.style.setProperty("--dock-h", `${h}px`);
  if (save) saveDock({ h });
}
function setDockCollapsed(collapsed, save = true) {
  if (save) saveDock({ collapsed });
  if (document.body.classList.contains("dock-collapsed") === collapsed) return;
  document.body.classList.toggle("dock-collapsed", collapsed);
  const t = $("btn-dock-toggle");
  t.setAttribute("aria-expanded", String(!collapsed));
  t.textContent = collapsed ? "▴" : "▾";
  t.title = collapsed ? "Abrir el panel inferior (Ctrl+J)" : "Plegar el panel inferior (Ctrl+J)";
  window.dispatchEvent(new Event("resize"));
}
/** Aplica el estado guardado de la pestaña principal visible. */
function applyDockForTab() {
  const st = dockState();
  setDockHeight(st.h > 0 ? st.h : null, false);
  setDockCollapsed(!!st.collapsed, false);
}
function wireDock() {
  const bar = $("dock-splitter");
  applyDockForTab();
  new MutationObserver(applyDockForTab).observe(document.body, { attributes: true, attributeFilter: ["data-tab"] });
  const toggle = () => setDockCollapsed(!document.body.classList.contains("dock-collapsed"));
  $("btn-dock-toggle").addEventListener("click", toggle);
  $("sb-dock").addEventListener("click", toggle);

  bar.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    bar.setPointerCapture(e.pointerId);
    bar.classList.add("dragging");
    document.body.classList.add("resizing", "resizing-v");
    const move = (ev) => setDockHeight(window.innerHeight - ev.clientY - statusbarH(), false);
    const up = (ev) => {
      bar.removeEventListener("pointermove", move);
      bar.removeEventListener("pointerup", up);
      bar.removeEventListener("pointercancel", up);
      bar.classList.remove("dragging");
      document.body.classList.remove("resizing", "resizing-v");
      setDockHeight(window.innerHeight - ev.clientY - statusbarH());
    };
    bar.addEventListener("pointermove", move);
    bar.addEventListener("pointerup", up);
    bar.addEventListener("pointercancel", up);
  });
  bar.addEventListener("dblclick", () => setDockHeight(null));
  bar.addEventListener("keydown", (e) => {
    const step = e.key === "ArrowUp" ? 24 : e.key === "ArrowDown" ? -24 : 0;
    if (!step) return;
    e.preventDefault();
    setDockHeight($("dock").getBoundingClientRect().height + step);
  });
  window.addEventListener("resize", () => {
    const cur = parseFloat(document.body.style.getPropertyValue("--dock-h"));
    if (cur > 0) setDockHeight(cur, false);
  });
}
function statusbarH() {
  return document.querySelector(".statusbar").getBoundingClientRect().height;
}

function wireUi() {
  wirePlcForce();
  $("plc-diagram-text").addEventListener("click", () => {
    state.plcText = !state.plcText;
    renderPlcDiagram(state.active);
    if (state.plcText) editor.layout();
  });
  wireSplitter();
  wireGuide();
  wireDock();
  wireSceneSide();
  wireReadSize();
  wireProgReto();
  wireMandos();
  $("btn-save").addEventListener("click", saveCurrent);
  $("btn-grade").addEventListener("click", gradeExercise);
  $("btn-run").addEventListener("click", buildAndRun);
  $("btn-pause").addEventListener("click", togglePause);
  $("btn-stop").addEventListener("click", stopSim);
  $("sel-speed").addEventListener("change", (e) => setSpeed(Number(e.target.value)));
  $("buz-sound").addEventListener("click", () => {
    if (!window.JwsimSound) return;
    window.JwsimSound.enabled = !window.JwsimSound.enabled;
    paintBuzSound();
  });
  // sound.js carga después de app.js: el botón se engancha cuando ya existe.
  const hookBuzSound = () => {
    window.JwsimSound?.onChange(paintBuzSound);
    paintBuzSound();
  };
  if (window.JwsimSound || document.readyState !== "loading") hookBuzSound();
  else window.addEventListener("DOMContentLoaded", hookBuzSound, { once: true });
  for (const b of document.querySelectorAll(".mode .seg[data-mode]")) b.addEventListener("click", () => setInputMode(b.dataset.mode));
  api.onFileChanged(onExternalChange);
  api.onProjectChanged?.(onExternalProjectChange);
  api.onOpenTarget(openFromEditor);
  $("btn-dbg-continue").addEventListener("click", () => dbgCommand("continue"));
  $("btn-dbg-next").addEventListener("click", () => dbgCommand("next"));
  $("btn-dbg-in").addEventListener("click", () => dbgCommand("stepIn"));
  $("btn-dbg-out").addEventListener("click", () => dbgCommand("stepOut"));
  $("btn-dbg-pause").addEventListener("click", () => dbgCommand("pause"));
  $("btn-rec-save").addEventListener("click", saveRecording);
  $("serial-send").addEventListener("submit", (e) => {
    e.preventDefault();
    sendSerial();
  });
  $("bus-filter").addEventListener("change", applyBusFilter);
  $("watch-add").addEventListener("submit", (e) => {
    e.preventDefault();
    const expr = $("watch-expr").value.trim();
    if (expr && !state.watches.includes(expr)) {
      state.watches.push(expr);
      renderWatch();
      refreshWatchValues();
    }
    $("watch-expr").value = "";
  });
  setInterval(() => state.sim === "running" && state.view === "watch" && refreshWatchValues(), 500);
  api.onDbgStopped(onDbgStopped);
  api.onDbgContinued(() => {
    if (state.sim !== "break") return;
    setCurrentLine(null);
    setStatus("running", "Ejecutando");
  });
  api.onDbgAttached(({ verified }) => {
    state.dbgAttached = true;
    for (const [path, lines] of verified) {
      const name = fileNameOf(path);
      if (!name) continue;
      state.bpVerified.set(name, new Set(lines));
      renderBreakpoints(name, bpLines(name));
    }
    consoleWrite("[jwsim] depurador (gdb) adjunto\n", "sys");
    clearDebugView();
  });
  api.onDbgDetached(() => {
    state.dbgAttached = false;
    for (const name of state.models.keys()) renderBreakpoints(name, bpLines(name));
    if (state.sim === "break") setStatus("running", "Ejecutando");
    clearDebugView();
  });
  $("btn-com").addEventListener("click", async (e) => {
    e.stopPropagation();
    await comPopover($("com-panel").hidden);
  });
  // El panel del COM se cierra con Esc o con un clic fuera de él.
  document.addEventListener("pointerdown", (e) => {
    if (!$("com-panel").hidden && !e.target.closest("#com-panel, #btn-com")) comPopover(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("com-panel").hidden) comPopover(false);
  });
  window.addEventListener("resize", () => !$("com-panel").hidden && comPlace());
  $("com-refresh").addEventListener("click", comRefresh);
  $("btn-upload").addEventListener("click", async (e) => {
    e.stopPropagation();
    await upPopover($("up-panel").hidden);
  });
  document.addEventListener("pointerdown", (e) => {
    if (!$("up-panel").hidden && !e.target.closest("#up-panel, #btn-upload")) upPopover(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("up-panel").hidden) upPopover(false);
  });
  window.addEventListener("resize", () => !$("up-panel").hidden && upPlace());
  $("up-refresh").addEventListener("click", upRefresh);
  $("up-tools").addEventListener("click", upInstallTools);
  $("up-tools").title = "Compilador, librerías del ESP-IDF y esptool: unos 480 MB, una sola vez. Con 10 Mbps tarda unos 7 minutos y luego unos minutos más en instalar. Se puede cancelar y retomar.";
  $("up-go").addEventListener("click", upGo);
  $("up-live").addEventListener("click", liveGo);
  api.onLiveClosed(({ error }) => {
    if (!state.live) return;
    state.live = null;
    delete document.body.dataset.live;
    resetBoard();
    setStatus(error ? "error" : "idle", error ? "Se perdió el JWPLC" : "En vivo detenido");
    if (error) consoleWrite(`[en vivo] ${error}\n`, "fatal");
  });
  $("up-cancel").addEventListener("click", () => {
    $("up-cancel").disabled = true;
    $("up-note").textContent = "Cancelando…";
    api.jwplcUploadCancel();
  });
  $("up-first").addEventListener("click", () => {
    upPopover(false);
    miJwplc(true);
  });
  $("mi-close").addEventListener("click", () => miJwplc(false));
  $("mi-jwplc").addEventListener("pointerdown", (e) => e.target === e.currentTarget && miJwplc(false));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("mi-jwplc").hidden) miJwplc(false);
  });
  $("mi-open-test").addEventListener("click", async () => {
    const { pruebaDir } = await api.equipoInfo();
    if (!(await guardUnsaved("abrir la prueba de recepción"))) return;
    loadSketch(await api.openExample(pruebaDir));
    $("mi-note").textContent = "Prueba de recepción abierta. Ahora pulse «Subir al JWPLC».";
  });
  $("mi-upload").addEventListener("click", async () => {
    miJwplc(false);
    await upPopover(true);
  });
  $("mi-pdf").addEventListener("click", () => api.equipoOpen("pdf"));
  $("mi-web").addEventListener("click", () => api.equipoOpen("web"));
  $("com-connect").addEventListener("click", comToggle);
  $("com-install").addEventListener("click", async () => {
    $("com-note").textContent = "Instalando el puerto COM virtual (acepta el permiso de administrador)…";
    const r = await api.comInstall();
    await comRefresh();
    if (r.error) $("com-note").textContent = r.error;
  });
  api.onComClosed?.((path) => comShow(null, `Se cerró ${path}.`));
  $("btn-view-clear").addEventListener("click", () => {
    if (state.view === "console") consoleClear();
    else if (state.view === "buses") resetBuses();
  });
  for (const b of document.querySelectorAll(".ptab"))
    b.addEventListener("click", () => {
      setView(b.dataset.view);
      setDockCollapsed(false);
    });
  state.serialTs = storeGet(TS_KEY) === "1";
  $("serial-ts").checked = state.serialTs;
  $("serial-ts").addEventListener("change", (e) => {
    state.serialTs = e.target.checked;
    storeSet(TS_KEY, state.serialTs ? "1" : "0");
  });

  // Precalentado del compilador al abrir la app (app/main.mjs warmCompiler).
  api.onBuildWarmup?.(({ state: st, ok }) => {
    const sb = $("sb-build");
    if (st === "start") {
      sb.textContent = "Preparando el compilador…";
      sb.dataset.warmup = "1";
    } else if (sb.dataset.warmup) {
      delete sb.dataset.warmup;
      sb.textContent = ok ? "Compilador listo" : "";
    }
  });
  // Actualización desde el programa: solo se muestra mientras hay algo que
  // decir (descargando o lista para instalar).
  const showUpdate = (u) => {
    const b = $("sb-update");
    if (!b || !u) return;
    b.dataset.state = u.state;
    if (u.state === "downloading" || u.state === "available") {
      b.hidden = false;
      b.disabled = true;
      b.textContent = `Descargando JWPLC Sim ${u.version ?? ""}${u.percent != null ? ` · ${u.percent} %` : "…"}`;
      b.title = "La nueva versión se descarga en segundo plano; puede seguir trabajando.";
    } else if (u.state === "ready") {
      b.hidden = false;
      b.disabled = false;
      b.textContent = `⟳ Actualizar a ${u.version}`;
      b.title = "La nueva versión ya está descargada. Clic para reiniciar e instalar (o se instala sola al cerrar JWPLC Sim).";
    } else {
      b.hidden = true;
    }
  };
  api.onUpdateState?.(showUpdate);
  api.updateStatus?.().then(showUpdate).catch(() => {});
  $("sb-update")?.addEventListener("click", () => api.updateInstall?.());
  // Una línea que empieza con «\r» es avance (descarga de las herramientas
  // del ESP32, cli/lib/esp32.mjs, «  esp-x32@2601: 20 / 319 MB (6 %)»):
  // reemplaza a la anterior si era avance de lo mismo (el texto antes de «:»).
  let buildLogProgress = null;
  api.onBuildLog((line) => {
    const log = $("build-log");
    const progress = line.startsWith("\r") ? line.slice(1).split(":")[0] : null;
    const text = progress ? line.slice(1) : line;
    if (progress && progress === buildLogProgress) {
      const t = log.textContent;
      const cut = t.lastIndexOf("\n", t.length - 2);
      log.textContent = `${t.slice(0, cut + 1)}${text}\n`;
    } else log.textContent += `${text}\n`;
    buildLogProgress = progress;
    log.scrollTop = log.scrollHeight;
    if (progress && upInstalling) $("up-note").textContent = text.trim();
  });
  api.onMessage(onMessage);
  api.onDisplay(drawDisplay);
  wireKeypad();
  api.onStderr((t) => consoleWrite(t, /FATAL|no está soportad/.test(t) ? "fatal" : "sys"));
  api.onIoBridgeStatus(iobShow);
  api.onExit(({ code }) => {
    if (state.sim === "running" || state.sim === "paused" || state.sim === "break") {
      clearDebugView();
      if (code === 0 || code === null) setStatus("idle", "Detenido");
      else {
        consoleWrite(`\n[jwsim] el firmware terminó (código ${code})\n`, "fatal");
        setStatus("error", "Error del firmware");
      }
    }
  });
  // Cerrar la ventana (✕ o Archivo ▸ Salir): el proceso principal la retiene y pregunta aquí.
  let closing = false;
  api.onCloseRequest?.(async () => {
    if (closing) return;
    closing = true;
    try {
      if (await guardUnsaved("cerrar el programa")) await api.closeConfirm();
    } finally {
      closing = false;
    }
  });
  api.onMenu(async (cmd) => {
    if (typeof cmd !== "string") return;
    if (cmd === "new") {
      if (await guardUnsaved("crear un sketch nuevo")) {
        loadSketch(await api.newSketch());
        window.JwsimScene?.load?.({});
        state.sceneProjectFile = null;
      }
    } else if (cmd === "open") {
      const s = await api.openDialog();
      if (s && (await guardUnsaved("abrir otro código"))) loadSketch(s);
    } else if (cmd.startsWith("example:")) {
      if (await guardUnsaved("abrir el ejemplo")) loadSketch(await api.openExample(cmd.slice(8)));
    } else if (cmd === "save") saveCurrent();
    else if (cmd === "miJwplc") miJwplc(true);
    else if (cmd === "newFile") promptNewFile();
    else if (cmd === "importFiles") importSketchFiles();
    else if (cmd === "format") autoFormat();
    else if (cmd === "undo") {
      if (document.body.dataset.tab === "schematic") window.JwsimScene?.undo?.();
      else editor?.trigger("menu", "undo");
    } else if (cmd === "redo") {
      if (document.body.dataset.tab === "schematic") window.JwsimScene?.redo?.();
      else editor?.trigger("menu", "redo");
    } else if (cmd === "duplicate") {
      if (document.body.dataset.tab === "schematic") window.JwsimScene?.duplicate?.();
      else editor?.trigger("menu", "editor.action.duplicateSelection");
    } else if (cmd === "delete") {
      if (document.body.dataset.tab === "schematic") window.JwsimScene?.removeSelected?.();
    }
    else if (cmd === "dock") $("sb-dock").click();
    else if (cmd.startsWith("tab:")) window.JwsimTabs?.select(cmd.slice(4));
    else if (cmd === "run") buildAndRun();
    else if (cmd === "pause") togglePause();
    else if (cmd === "stop") stopSim();
    else if (cmd === "openProject") openProject();
    else if (cmd === "saveProject") saveProjectFile();
    else if (cmd === "dbgToggle" && state.active && isCodeFile(state.active)) toggleBreakpoint(state.active, editor.getPosition().lineNumber);
    else if (cmd === "dbgContinue") dbgCommand("continue");
    else if (cmd === "dbgNext") dbgCommand("next");
    else if (cmd === "dbgStepIn") dbgCommand("stepIn");
    else if (cmd === "dbgStepOut") dbgCommand("stepOut");
    else if (cmd === "dbgPause") dbgCommand("pause");
    else if (cmd === "dbgDetach") api.dbgCommand("detach");
    else if (cmd === "replay") {
      api.openStim().then((r) => r && replayFile(r.file, r.text));
    }
  });
}

function initMonaco() {
  return new Promise((resolveInit) => {
    const base = new URL("../node_modules/monaco-editor/min/", location.href).href;
    window.require.config({ paths: { vs: `${base}vs` } });
    window.require(["vs/editor/editor.main"], () => {
      monacoRef = window.monaco;
      // Colores del código como en Arduino IDE 2 (claro y oscuro).
      window.JwsimEditorSyntax.install(monacoRef);
      editor = monacoRef.editor.create($("editor"), {
        theme: isDarkTheme() ? "jwsim-dark" : "jwsim-light",
        automaticLayout: true,
        fontSize: codeFontSize(),
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        // 4 espacios: el estilo de los ejemplos del package y del autoformato.
        tabSize: 4,
        insertSpaces: true,
        detectIndentation: false,
        glyphMargin: true,
        // Como Arduino IDE: llaves y paréntesis del color del texto.
        bracketPairColorization: { enabled: false },
        // Autocompletado propio (completion.js): sin la lista de palabras de
        // Monaco, que mezcla todo lo que aparece en el archivo.
        wordBasedSuggestions: "off",
        quickSuggestions: { other: true, comments: false, strings: false },
        suggestOnTriggerCharacters: true,
      });
      api
        .apiCatalog()
        .then((catalog) => window.JwsimCompletion?.install(monacoRef, catalog, () => [...state.models].filter(([n]) => isCodeFile(n)).map(([, m]) => m)))
        .catch((err) => consoleWrite(`[jwsim] autocompletado no disponible: ${err.message}\n`, "sys"));
      // Autoformato también desde el menú contextual del editor ("Dar formato
      // al documento", Mayús+Alt+F). Ctrl+T llega por el menú Herramientas.
      monacoRef.languages.registerDocumentFormattingEditProvider("cpp", {
        provideDocumentFormattingEdits: async (model) => {
          try {
            const { text } = await formatModel(model);
            return [{ range: model.getFullModelRange(), text }];
          } catch (err) {
            consoleWrite(`[jwsim] autoformato: ${err.message}\n`, "sys");
            return [];
          }
        },
      });
      // Ctrl+T con el foco en el editor (el menú Herramientas también lo atiende).
      editor.addCommand(monacoRef.KeyMod.CtrlCmd | monacoRef.KeyCode.KeyT, () => autoFormat());
      // Clic en el margen: alterna un breakpoint en esa línea.
      editor.onMouseDown((e) => {
        if (e.target.type === monacoRef.editor.MouseTargetType.GUTTER_GLYPH_MARGIN && state.active && isCodeFile(state.active)) {
          toggleBreakpoint(state.active, e.target.position.lineNumber);
        }
      });
      resolveInit();
    });
  });
}

// ------------------------------------------------------------- puente de E/S (OIP)
// Indicador de la barra de estado inferior con el estado del puente Modbus TCP
// (app/lib/io-bridge.mjs): oculta sin puente; gris esperando; verde con un
// cliente que pide (Open Industry Project u otro); ámbar si está conectado
// pero callado (Stop en OIP); rojo si el puerto no se pudo abrir.
function iobShow(st) {
  const el = $("iob-status");
  el.hidden = !st || st.state === "off";
  if (el.hidden) return;
  const oip = st.clients?.some((c) => c.kind === "oip");
  const others = (st.clients ?? []).filter((c) => c.kind !== "oip").length;
  const name = oip ? "OIP" : others ? "Modbus" : "OIP";
  const addr = st.host ? `${st.host}:${st.port}` : "";
  const label = {
    waiting: "OIP: esperando",
    connected: `${name} conectado`,
    quiet: `${name} en pausa`,
    error: "OIP: error",
  }[st.state] ?? "OIP";
  $("iob-label").textContent = label;
  el.classList.toggle("on", st.state === "connected");
  el.classList.toggle("quiet", st.state === "quiet");
  el.classList.toggle("error", st.state === "error");
  const who = (st.clients ?? []).map((c) => `${c.kind === "oip" ? "Open Industry Project" : c.kind === "modbus" ? "cliente Modbus" : "cliente"} (${c.remote})`).join(", ");
  el.title = {
    waiting: `Puente de E/S abierto en ${addr}. En OIP: PLC Controllers… → An external PLC → The simulator polls the PLC, ${addr}.`,
    connected: `Conectado en ${addr}: ${who}. Sensores %IX0.n = I0.n, actuadores %QX2.n = Q0.n.`,
    quiet: `Conectado en ${addr} pero sin pedidos desde hace más de 1,5 s: ${who}. ¿OIP está en Stop?`,
    error: st.message ?? "No se pudo abrir el puente de E/S.",
  }[st.state] ?? "";
}

// ------------------------------------------------------------- panel desde el celular
// Botón de la barra (y Herramientas > Panel web desde el celular): el Sim
// publica los puertos del PLC en la red de la PC y el QR de JWPLC_Web usa esa IP.
function celularShow(st) {
  const on = !!st?.on;
  $("btn-celular").classList.toggle("on", on);
  $("btn-celular").setAttribute("aria-pressed", String(on));
  // Texto corto (la barra no tiene lugar): la IP y los pasos van en el globo.
  $("celular-label").textContent = "Celular";
  $("btn-celular").title = on
    ? st.lan
      ? `Activo: el panel web se abre desde el celular en http://${st.lan}:1080/ (mismo Wi-Fi). Escanea el QR de la pantalla del equipo. Se aplica al iniciar la simulación; si Windows pregunta, permitir en redes privadas. Clic para apagar.`
      : "Activo, pero la PC no tiene una red local (Wi-Fi o cable). Clic para apagar."
    : "Apagado: el panel web solo se abre desde esta PC. Clic para abrirlo también desde el celular (mismo Wi-Fi).";
}
if ($("btn-celular") && window.jwsim.celular) {
  window.jwsim.celular().then(celularShow).catch(() => {});
  window.jwsim.onCelular(celularShow);
  $("btn-celular").addEventListener("click", async () => celularShow(await window.jwsim.celular(!$("btn-celular").classList.contains("on"))));
}

// ------------------------------------------------------------- puerto COM virtual
// El instalador de Windows crea el par com0com COM20 ↔ COM21: el Sim abre
// COM20 y JW Serial (u otro programa) abre COM21.
const COM_DEFAULT = "COM20";
let comCurrent = null;

function comShow(current, note = "") {
  comCurrent = current;
  const on = !!current;
  $("com-label").textContent = on ? `${current.path} ↔ ${current.uart === 2 ? "RS-485" : "USB"}` : "Sin COM";
  $("btn-com").classList.toggle("on", on);
  $("btn-com").title = on
    ? `Conectado: ${current.path} unido al ${current.uart === 2 ? "RS-485" : "USB (Monitor serie)"} del JWPLC simulado. Clic para cambiar.`
    : "Une el USB o el RS-485 del JWPLC simulado con un puerto COM de la PC (JW Serial u otro programa)";
  $("com-connect").textContent = on ? "Desconectar" : "Conectar";
  $("com-port").disabled = on;
  $("com-uart").disabled = on;
  $("com-note").textContent = note || (on ? `Conectado: el otro programa abre el par de ${current.path}.` : "");
}

// ------------------------------------------------------------- Subir al JWPLC
// Panel bajo su botón: puerto USB, herramientas del ESP32 y «Compilar y subir».
// El registro va al panel Compilación (app/main.mjs jwplc:upload).
const UP_PORT_KEY = "jwsim.subir.puerto";
let upBusy = false;
function upPlace() {
  const r = $("btn-upload").getBoundingClientRect();
  const panel = $("up-panel");
  panel.style.top = `${Math.round(r.bottom + 6)}px`;
  panel.style.left = `${Math.max(8, Math.min(Math.round(r.left), window.innerWidth - panel.offsetWidth - 8))}px`;
}
async function upPopover(open) {
  $("up-panel").hidden = !open;
  $("btn-upload").setAttribute("aria-expanded", String(open));
  if (!open) return;
  upPlace();
  await upRefresh();
}
async function upRefresh() {
  const info = await api.jwplcUploadInfo();
  const sel = $("up-port");
  const prev = sel.value || storeGet(UP_PORT_KEY);
  sel.textContent = "";
  for (const p of info.ports ?? []) {
    const o = document.createElement("option");
    o.value = p.path;
    o.textContent = p.label;
    sel.appendChild(o);
  }
  if (prev && info.ports?.some((p) => p.path === prev)) sel.value = prev;
  const missing = info.missing ?? [];
  $("up-tools").hidden = !missing.length || !info.cli;
  $("up-tools").textContent = `Descargar herramientas del ESP32 (unos ${info.downloadMb ?? 500} MB, una sola vez)`;
  const iec = !!state.sketch?.openplc;
  $("up-go").disabled = upBusy || info.busy || !info.cli || !!missing.length || !info.ports?.length || !state.sketch || iec;
  // En vivo: proyectos IEC (el depurador del OpenPLC viene en su firmware).
  $("up-live").disabled = upBusy || !info.ports?.length || !iec;
  $("up-live").textContent = state.live ? "■ Salir de en vivo" : "◉ Ejecutar en vivo";
  if (state.live) $("up-live").disabled = false;
  $("up-note").textContent = info.error
    ? info.error
    : iec && state.sketch
      ? state.live
        ? `En vivo con el JWPLC en ${state.live.port}.`
        : info.ports?.length
          ? "Proyecto IEC: cárguelo con el OpenPLC Editor y use «Ejecutar en vivo» para verlo y forzarlo desde el Sim."
          : "No se ve ningún puerto USB. Conecte el JWPLC y pulse ↻."
      : !info.cli
      ? "Esta instalación no trae arduino-cli."
      : missing.length
        ? `Falta: ${missing.join(", ")}. Si ya usa el JWPLC en Arduino IDE, instale la placa JWPLC allí y vuelva a abrir este panel.`
        : !info.ports?.length
          ? "No se ve ningún puerto USB. Conecte el JWPLC y pulse ↻."
          : !state.sketch
            ? "Abra un programa para subirlo."
            : `Se compila con el package ${info.version}, el mismo que usa el simulador. «Ejecutar en vivo» es para proyectos IEC.`;
}
// Descarga de las herramientas del ESP32: el avance va al panel Compilación y
// a la nota del panel; Cancelar la corta (lo bajado se reutiliza).
let upInstalling = false;
async function upInstallTools() {
  upBusy = true;
  upInstalling = true;
  $("up-tools").disabled = true;
  $("up-go").hidden = true;
  $("up-cancel").hidden = false;
  $("up-cancel").disabled = false;
  $("up-note").textContent = "Descargando… el avance se ve aquí y en el panel Compilación.";
  setView("build");
  setDockCollapsed(false);
  $("build-log").textContent = "";
  const r = await api.jwplcInstallTools();
  upBusy = false;
  upInstalling = false;
  $("up-tools").disabled = false;
  $("up-go").hidden = false;
  $("up-cancel").hidden = true;
  await upRefresh();
  if (!r.ok) $("up-note").textContent = r.message;
}
async function upGo() {
  const port = $("up-port").value;
  if (!port || !state.sketch || upBusy) return;
  storeSet(UP_PORT_KEY, port);
  upBusy = true;
  $("up-go").disabled = true;
  $("up-note").textContent = "Compilando para el ESP32 y cargando… (la primera vez tarda más)";
  await saveSketch();
  setView("build");
  setDockCollapsed(false);
  $("build-log").textContent = "";
  upWatch.start((t) => {
    $("sb-build").textContent = `Subiendo al JWPLC… ${t}`;
    $("up-note").textContent = `Compilando para el ESP32 y cargando… ${t} (la primera vez tarda más)`;
  });
  $("up-go").hidden = true;
  $("up-cancel").hidden = false;
  $("up-cancel").disabled = false;
  const r = await api.jwplcUpload({ dir: state.sketch.dir, port }).finally(() => upWatch.stop());
  upBusy = false;
  $("up-go").hidden = false;
  $("up-cancel").hidden = true;
  $("sb-build").textContent = r.ok ? `Subido al JWPLC en ${(r.ms / 1000).toFixed(0)} s` : r.cancelled ? "Subida cancelada" : "No se pudo subir al JWPLC";
  $("up-note").textContent = r.ok ? `Listo en ${port}: el JWPLC ya corre el programa.` : r.message;
  if (!r.ok && r.message) {
    $("build-log").textContent += `\n${r.message}\n`;
    $("build-log").scrollTop = $("build-log").scrollHeight;
  }
  if (r.needTools) await upRefresh();
  else $("up-go").disabled = false;
}

// ------------------------------------------------------- Ejecutar en vivo
// El Sim se vuelve la pantalla del JWPLC real: compila el mismo proyecto
// (para el mapa de variables y el MD5), se conecta por el COM y pinta lo que
// lee. Detener (o ■ Salir de en vivo) libera lo forzado y suelta el puerto.
async function liveGo() {
  if (state.live) return liveStop("En vivo detenido");
  const port = $("up-port").value;
  if (!port || !state.sketch?.openplc || upBusy) return;
  storeSet(UP_PORT_KEY, port);
  upBusy = true;
  $("up-live").disabled = true;
  $("up-note").textContent = "Compilando el proyecto para conocer sus variables…";
  try {
    await saveSketch();
    await api.stop();
    resetBoard();
    setStatus("building", "Compilando…");
    const r = await api.build(state.sketch.dir);
    if (!r.ok) {
      setStatus(r.cancelled ? "idle" : "error", r.cancelled ? "Compilación cancelada" : "Error de compilación");
      $("up-note").textContent = r.cancelled ? "Cancelado." : "El proyecto no compila: revise Problemas antes de ir en vivo.";
      return;
    }
    state.exe = r.exe;
    setStatus("building", "Conectando…");
    $("up-note").textContent = `Conectando con el JWPLC en ${port}…`;
    const c = await api.liveStart({ exe: r.exe, port, scene: window.JwsimScene?.specForRun() ?? null, projectFile: sceneProjectFile() });
    if (!c.ok) {
      setStatus("error", "Sin conexión en vivo");
      $("up-note").textContent = c.message;
      consoleWrite(`[en vivo] ${c.message}\n`, "fatal");
      return;
    }
    state.live = { port };
    document.body.dataset.live = "1";
    setStatus("running", `En vivo · ${port}`);
    $("up-note").textContent = `En vivo con el JWPLC en ${port}. Un clic en una entrada la fuerza en el equipo.`;
    consoleWrite(`[en vivo] conectado al JWPLC en ${port}: el Sim muestra el equipo real\n`, "sys");
    upPopover(false);
  } finally {
    upBusy = false;
    await upRefresh();
  }
}
async function liveStop(text, error) {
  if (!state.live) return;
  state.live = null;
  delete document.body.dataset.live;
  await api.liveStop();
  resetBoard();
  setStatus(error ? "error" : "idle", text);
  if (error) consoleWrite(`[en vivo] ${error}\n`, "fatal");
  if (!$("up-panel").hidden) upRefresh();
}

// ------------------------------------------------------------- Mi JWPLC
async function miJwplc(open) {
  $("mi-jwplc").hidden = !open;
  if (!open) return;
  const info = await api.equipoInfo();
  $("mi-pdf").title = info.pdf ? "Abre la ficha técnica incluida" : "Abre la ficha técnica en la página de JW Control";
  $("mi-note").textContent = info.pdf ? "" : "La ficha técnica se abre en la página de JW Control (necesita internet).";
  $("mi-close").focus();
}

// Panel del COM: se abre bajo su botón de la barra superior.
function comPlace() {
  const r = $("btn-com").getBoundingClientRect();
  const panel = $("com-panel");
  panel.style.top = `${Math.round(r.bottom + 6)}px`;
  panel.style.right = `${Math.max(8, Math.round(window.innerWidth - r.right))}px`;
}
async function comPopover(open) {
  $("com-panel").hidden = !open;
  $("btn-com").setAttribute("aria-expanded", String(open));
  if (!open) return;
  comPlace();
  await comRefresh();
}

async function comRefresh() {
  const { available, ports, current, canInstall } = await api.comList();
  $("com-install").hidden = !canInstall || ports.some((p) => p.path === COM_DEFAULT);
  const sel = $("com-port");
  const prev = sel.value || current?.path;
  sel.textContent = "";
  for (const p of ports) {
    const o = document.createElement("option");
    o.value = p.path;
    o.textContent = p.label;
    sel.appendChild(o);
  }
  if (prev && ports.some((p) => p.path === prev)) sel.value = prev;
  else if (ports.some((p) => p.path === COM_DEFAULT)) sel.value = COM_DEFAULT;
  if (current) $("com-uart").value = String(current.uart);
  $("com-connect").disabled = !available || (!current && !ports.length);
  comShow(current, !available ? "Puerto COM no disponible en esta instalación." : !ports.length ? "No hay puertos COM. En Windows, usa «Instalar COM20 ↔ COM21»." : "");
}

async function comToggle() {
  if (comCurrent) {
    const r = await api.comSet(null);
    return comShow(r.current);
  }
  const path = $("com-port").value;
  if (!path) return;
  const r = await api.comSet({ path, uart: Number($("com-uart").value) });
  comShow(r.current, r.error ?? "");
}

const systemDarkQuery = window.matchMedia("(prefers-color-scheme: dark)");
function storedTheme() {
  try {
    const v = localStorage.getItem("jwsim-theme");
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}
function isDarkTheme(mode = storedTheme()) {
  if (mode === "dark") return true;
  if (mode === "light") return false;
  return systemDarkQuery.matches;
}
function syncThemeUi(mode) {
  const dark = isDarkTheme(mode);
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) meta.content = mode === "light" || mode === "dark" ? mode : "light dark";
  const btn = $("btn-theme");
  if (btn) {
    btn.innerHTML = `<span class="theme-ico" aria-hidden="true">${dark ? "☾" : "☀"}</span><span class="theme-lbl">${dark ? "Oscuro" : "Claro"}</span>`;
    btn.title = dark ? "Tema actual: oscuro (clic para cambiar a claro)" : "Tema actual: claro (clic para cambiar a oscuro)";
    btn.setAttribute("aria-label", btn.title);
  }
  monacoRef?.editor?.setTheme(dark ? "jwsim-dark" : "jwsim-light");
  window.dispatchEvent(new CustomEvent("jwsim:themechange", { detail: { theme: mode, dark } }));
}
async function setThemeMode(mode, { persist = true } = {}) {
  const next = mode === "light" || mode === "dark" ? mode : "system";
  try {
    if (next === "system") localStorage.removeItem("jwsim-theme");
    else localStorage.setItem("jwsim-theme", next);
  } catch {}
  syncThemeUi(next);
  if (persist) await api.setTheme?.(next);
}
function toggleThemeQuick() {
  const target = isDarkTheme() ? "light" : "dark";
  const matchesSystem = (target === "dark") === systemDarkQuery.matches;
  return setThemeMode(matchesSystem ? "system" : target);
}

// Ganchos para las pruebas E2E (abrir un proyecto sin el diálogo del SO).
window.jwsimTest = {
  getTheme: () => ({ theme: storedTheme(), dark: isDarkTheme() }),
  setTheme: (mode) => setThemeMode(mode),
  // Pantalla ampliada: abierta y ancho en píxeles físicos; modo de la TFT.
  tftZoom: () => ({
    open: !$("tft-zoom").hidden,
    px: Math.round($("tft-zoom-canvas").getBoundingClientRect().width * (window.devicePixelRatio || 1)),
    rendering: $("tft").style.imageRendering,
    tftPx: Math.round($("tft").getBoundingClientRect().width * (window.devicePixelRatio || 1)),
  }),
  autoFormat: () => autoFormat(),
  setActiveText: (text) => editor.getModel().setValue(text),
  activeText: () => editor.getModel().getValue(),
  comConnect: async (path, uart) => {
    await comRefresh();
    const r = await api.comSet(path ? { path, uart } : null);
    comShow(r.current, r.error ?? "");
    return r;
  },
  showAllBuses: (on) => showAllBuses(on),
  openProjectFile: async (file) => applyProject(await api.openProjectFile(file)),
  openSketchDir: async (dir) => loadSketch(await api.openExample(dir)),
  miJwplc: (open = true) => miJwplc(open),
  forced: (sig) => state.forced.get(sig),
  openExampleNamed: async (name) => loadSketch(await api.openExample(state.examples.find((e) => e.name === name).dir)),
  saveProject: () => saveProjectFile(),
  toggleBreakpoint: (name, line) => toggleBreakpoint(name, line),
  breakpoints: (name) => bpLines(name),
  dbg: (cmd) => dbgCommand(cmd),
  status: () => state.sim,
  currentLine: () => {
    const [name, ids] = [...state.lineDecos][0] ?? [];
    return name ? { name, line: state.models.get(name).getDecorationRange(ids[0])?.startLineNumber } : null;
  },
  frameName: () => document.querySelector("#dbg-stack li.active")?.firstChild?.textContent ?? null,
  variables: () => [...document.querySelectorAll("#dbg-vars .node:not(.scope)")].map((n) => n.textContent),
  addWatch: (expr) => {
    $("watch-expr").value = expr;
    $("watch-add").requestSubmit();
  },
  watchValue: (key) => watchCells.get(key)?.textContent ?? null,
  setForce: (signal, value) => setForce(signal, value),
  saveRecording: () => saveRecording(),
  replay: (file, text) => replayFile(file, text),
  lastReplay: () => state.lastReplay ?? null,
  clock: () => $("clock").textContent,
  // Píxel de la pantalla en la vista (RGB).
  tftPixel: (x, y) => Array.from($("tft").getContext("2d").getImageData(x, y, 1, 1).data.slice(0, 3)),
  tftDataUrl: () => $("tft").toDataURL("image/png"),
  // Ejercicios (G9): abrir por la lista, reemplazar el código del .ino
  // principal y calificar con el botón.
  examples: () => state.examples ?? [],
  exercises: () => state.exercises ?? [],
  archs: () => state.archs ?? [],
  pickArch: (id) => window.openArchById(id),
  pickLab: (id) => window.openLabById(id),
  pickExercise: (id) => window.openExerciseById(id),
  setSource: (text) => state.models.get(state.sketch.name + ".ino")?.setValue(text),
  getSource: () => state.models.get(state.sketch.name + ".ino")?.getValue() ?? "",
  // Líneas resaltadas desde la guía: [[desde, hasta], …].
  guideHighlight: () => {
    const m = state.guideHl && state.models.get(state.guideHl.name);
    return m ? state.guideHl.ids.map((id) => m.getDecorationRange(id)).filter(Boolean).map((r) => [r.startLineNumber, r.endLineNumber]) : [];
  },
  grade: () => gradeExercise(),
  sketchDir: () => state.sketch?.dir ?? null,
  // Archivos adicionales del sketch.
  fileNames: () => [...state.models.keys()],
  addFile: (name) => createSketchFile(name),
  deleteFile: (name) => deleteSketchFile(name, { ask: false }),
  showFile: (name) => showFile(name),
  language: () => editor.getModel()?.getLanguageId() ?? null,
  // Proyectos OpenPLC: cualquier archivo por su nombre y si el editor lo deja cambiar.
  setFile: (name, text) => state.models.get(name)?.setValue(text),
  readOnly: () => editor.getOption(monacoRef.editor.EditorOption.readOnly),
  // Nivel de una señal de la placa (I0_0…, Q0_0…) según el último snapshot.
  level: (name) => !!state.levels.get(name),
};

async function main() {
  buildBoard();
  wireUi();
  $("btn-theme")?.addEventListener("click", () => toggleThemeQuick());
  systemDarkQuery.addEventListener("change", () => {
    if (storedTheme() === "system") syncThemeUi("system");
  });
  api.onThemeChanged?.(({ theme }) => setThemeMode(theme, { persist: false }));
  const pref = await api.getTheme?.().catch(() => null);
  if (pref?.theme) {
    try {
      if (pref.theme === "system") localStorage.removeItem("jwsim-theme");
      else localStorage.setItem("jwsim-theme", pref.theme);
    } catch {}
    syncThemeUi(pref.theme);
  } else {
    syncThemeUi(storedTheme());
  }
  setStatus("idle", "Detenido");
  // La versión del package va en la ayuda emergente del logo; con el package
  // local (Herramientas → Package JWPLC) se ve además la etiqueta «JWPLC local».
  const showPackage = (info) => {
    state.packageRef = info.packageRef;
    document.querySelector(".brand").title = `JWPLC Sim · package platform-jwplc ${info.packageRef} (${info.packageCommit})${info.local ? ` · local: ${info.root}` : ""}`;
    const badge = document.getElementById("pkg-badge");
    if (badge) {
      badge.textContent = info.local ? "JWPLC local" : "JWPLC publicado";
      badge.classList.toggle("is-local", !!info.local);
      badge.title = `${info.local ? `Package de desarrollo: ${info.root}` : "Package publicado"} (${info.packageRef}). Clic para cambiar.`;
    }
  };
  document.getElementById("pkg-badge")?.addEventListener("click", (ev) => {
    const r = ev.currentTarget.getBoundingClientRect();
    api.packageMenu?.({ x: r.left, y: r.bottom + 2 });
  });
  showPackage(await api.info());
  api.onPackageChanged?.((info) => {
    showPackage(info);
    if (info.error) consoleWrite(`[jwsim] ${info.error}\n`, "sys");
    else consoleWrite(`[jwsim] package: ${info.local ? `JWPLC local (${info.root}, ${info.packageRef})` : `JWPLC publicado (${info.packageRef})`}. Se usa desde la próxima compilación.\n`, "sys");
  });
  await initMonaco();
  renderWatch();
  clearDebugView();
  // Un package que no se puede usar no debe dejar la app muda: el error se
  // muestra en la consola y el resto arranca igual.
  const fail = (what, err) =>
    consoleWrite(`[jwsim] ${what}: ${String(err?.message ?? err).replace(/^Error invoking remote method '[^']+': (Error: )?/, "")}\n`, "fatal");
  try {
    state.examples = await populateExamples();
  } catch (err) {
    state.examples = [];
    fail("no se pudieron cargar los ejemplos del package", err);
  }
  try {
    await populateExercises();
  } catch (err) {
    fail("no se pudieron cargar los ejercicios", err);
  }
  try {
    await populateArchs();
  } catch (err) {
    fail("no se pudieron cargar las arquitecturas", err);
  }
  let blankPromise = null;
  window.ensureBlankSketch = async () => {
    if (state.sketch) return state.sketch;
    if (!blankPromise) {
      blankPromise = api
        .newSketch()
        .then((sk) => {
          if (!state.sketch) loadSketch(sk);
          return sk;
        })
        .finally(() => {
          blankPromise = null;
        });
    }
    return blankPromise;
  };
  const target = await api.takeOpenTarget();
  let startShown = false;
  if (target) {
    try {
      await openFromEditor(target);
    } catch (err) {
      fail("no se pudo abrir el proyecto indicado", err);
    }
  } else {
    // Pantalla «Proyectos» (start.js): si se muestra, evita crear en disco una
    // carpeta sketch_AAAAMMDD vacía hasta que el usuario cierre Inicio en blanco.
    startShown = !!(await window.JwsimStart?.onReady({ openedFromEditor: false }));
  }
  if (!startShown && !state.sketch) {
    // Como Arduino IDE: arranca con un sketch nuevo (setup y loop vacíos).
    try {
      await window.ensureBlankSketch();
    } catch (err) {
      fail("no se pudo crear el sketch nuevo", err);
    }
  }
  if (target) await window.JwsimStart?.onReady({ openedFromEditor: true });
}

main();
