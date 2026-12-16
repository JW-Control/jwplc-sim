// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Pestañas de la ventana: Programa · Esquema eléctrico · Planta 3D · Placa.
//
//   Programa           el editor con la placa al lado
//   Esquema eléctrico  la escena a todo el ancho (vista "scene" de scene.js)
//   Planta 3D          la vista 3D a todo el ancho, con la mini placa
//   Placa              el JWPLC Basic a todo el ancho
//
// Las pestañas solo eligen qué se ve: la simulación es una sola y sigue
// corriendo al cambiar. scene.js avisa con onView() cuando cambia la vista
// por su cuenta (p. ej. al abrir un proyecto con escena).
(() => {
  const $ = (id) => document.getElementById(id);
  const TABS = ["program", "schematic", "plant", "board"];
  const VIEW = { schematic: "scene", plant: "3d", board: "board" };
  const KEY = "jwsim.tab";
  let tab = "program";
  let miniRaf = 0;

  const storeGet = () => {
    try {
      return localStorage.getItem(KEY);
    } catch {
      return null;
    }
  };
  const storeSet = (v) => {
    try {
      localStorage.setItem(KEY, v);
    } catch {}
  };

  function placeFaultsMenu() {
    const fm = $("faults-menu");
    if (!fm) return;
    if (tab === "schematic" || tab === "plant") {
      const sub = $("mtab-sub-schematic");
      if (fm.parentElement !== $("main-tabs")) $("main-tabs").insertBefore(fm, sub);
    } else {
      const head = document.querySelector(".board-card .panel-head");
      const mode = head?.querySelector(".mode:last-of-type");
      if (head && fm.parentElement !== head) head.insertBefore(fm, mode ?? null);
    }
  }

  function paint() {
    document.body.dataset.tab = tab;
    for (const b of document.querySelectorAll(".mtab")) {
      const on = b.dataset.tab === tab;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", String(on));
    }
    $("mtab-sub-program").hidden = tab !== "program";
    $("mtab-sub-schematic").hidden = tab !== "schematic";
    placeFaultsMenu();
    paintSchem();
    miniPlc(tab === "plant");
  }

  // ---- Esquema eléctrico: a colores o circuito neumático (pneumatic.js)
  let schem = "color";
  // Vista pedida (laboratorio: IEC) que se aplica cuando esté disponible.
  let wantSchem = null;
  function paintSchem() {
    const pn = window.JwsimPneu;
    const can = !!pn?.available();
    const iec = window.JwsimIec;
    const canIec = !!iec?.available();
    if (wantSchem && (wantSchem === "color" || (wantSchem === "iec" && canIec) || (wantSchem === "pneu" && can))) {
      schem = wantSchem;
      wantSchem = null;
    }
    if ((!can && schem === "pneu") || (!canIec && schem === "iec")) schem = "color";
    const bi = $("schem-iec");
    bi.disabled = !canIec;
    bi.title = canIec
      ? "Esquema normalizado (IEC 60617) generado del mismo circuito: potencia, mando, entradas y salidas del PLC"
      : "Esquema normalizado: agregue y cablee equipos en «A colores»";
    const b = $("schem-pneu");
    b.disabled = !can;
    b.title = can
      ? "Circuito neumático (ISO 1219) generado de la escena: válvulas, cilindros y aire en movimiento"
      : "Circuito neumático: la escena necesita una electroválvula con cilindro";
    for (const [id, v] of [["schem-color", "color"], ["schem-iec", "iec"], ["schem-pneu", "pneu"]]) {
      $(id).classList.toggle("active", schem === v);
      $(id).setAttribute("aria-checked", String(schem === v));
    }
    // Primero se oculta la que sale (cada una marca body.dataset.schem).
    const showPn = tab === "schematic" && schem === "pneu";
    const showIec = tab === "schematic" && schem === "iec";
    if (!showPn) pn?.show(false);
    if (!showIec) iec?.show(false);
    if (showPn) pn?.show(true);
    if (showIec) iec?.show(true);
  }
  $("schem-color").addEventListener("click", () => ((wantSchem = null), (schem = "color"), paintSchem()));
  $("schem-iec").addEventListener("click", () => ((wantSchem = null), (schem = "iec"), paintSchem()));
  $("schem-pneu").addEventListener("click", () => ((wantSchem = null), (schem = "pneu"), paintSchem()));

  async function select(next) {
    if (!TABS.includes(next)) return;
    tab = next;
    storeSet(tab);
    paint();
    const scene = window.JwsimScene;
    // Programa: editor y placa.
    const view = VIEW[tab] ?? "board";
    if (view && scene?.view?.() !== view) await scene?.setView(view);
    // El ancho cambió: Monaco y el lienzo 3D se reacomodan.
    window.dispatchEvent(new Event("resize"));
    plantHint();
  }

  // ---- mini placa (Planta 3D): copia de la TFT y de los LED en cada cuadro
  function miniPlc(on) {
    $("mini-plc").hidden = !on;
    miniDev(on);
    cancelAnimationFrame(miniRaf);
    if (!on) return;
    const dst = $("mini-tft").getContext("2d");
    const leds = [...document.querySelectorAll("#mini-plc [data-led]")];
    const step = () => {
      // Con la pantalla DWIN en la tarjeta (placa externa), esa; si no, la TFT.
      const dw = $("plc-dwin");
      if (dw && !dw.hidden && dw.width) {
        const k = Math.min(320 / dw.width, 170 / dw.height);
        const w = dw.width * k, h = dw.height * k;
        dst.fillStyle = "#06080a";
        dst.fillRect(0, 0, 320, 170);
        dst.drawImage(dw, (320 - w) / 2, (170 - h) / 2, w, h);
      } else {
        const src = $("tft");
        if (src) dst.drawImage(src, 0, 0, 320, 170);
      }
      for (const i of leds) i.classList.toggle("on", !!$(i.dataset.led)?.classList.contains("on"));
      miniRaf = requestAnimationFrame(step);
    };
    step();
  }

  // ---- frente del KR C4 (Planta 3D): el símbolo del robot con su estado y
  // sus botones (acusar, marcha, pallet, emergencia), sin cambiar de vista.
  let devTimer = 0;
  let devHtml = "";
  function miniDev(on) {
    clearInterval(devTimer);
    const card = $("mini-dev");
    if (!card) return;
    const id = on ? window.JwsimScene?.devicesOfType?.("jwsim/kuka-kr60")?.[0] : null;
    card.hidden = !id;
    if (!id) return;
    $("mini-dev-title").textContent = `${id} · Controlador KR C4`;
    const svg = $("mini-dev-svg");
    const step = () => {
      const fp = window.JwsimScene?.faceplate?.(id);
      if (!fp || fp.svg === devHtml) return;
      devHtml = fp.svg;
      svg.innerHTML = fp.svg;
      for (const el of svg.querySelectorAll(".jw-term")) el.setAttribute("opacity", "0");
    };
    devHtml = "";
    step();
    devTimer = setInterval(step, 150);
    svg.dataset.dev = id;
  }
  $("mini-dev-min")?.addEventListener("click", () => {
    const c = $("mini-dev");
    c.classList.toggle("min");
    $("mini-dev-min").textContent = c.classList.contains("min") ? "+" : "–";
  });
  // Espejo del KUKA real: el Sim abre el COM del JWPLC (que imprime
  // $AXIS_ACT) y el robot de la Planta 3D copia los ejes del robot real.
  const espejo = { on: false, n: 0 };
  const espejoUi = (txt) => {
    $("espejo-state").textContent = txt;
    $("espejo-go").textContent = espejo.on ? "Desconectar" : "Conectar";
    $("mini-dev-real").classList.toggle("on", espejo.on);
    $("mini-dev-real").setAttribute("aria-pressed", String(espejo.on));
    $("espejo-port").disabled = espejo.on;
  };
  $("mini-dev-real")?.addEventListener("click", async () => {
    const box = $("mini-dev-espejo");
    box.hidden = !box.hidden;
    if (box.hidden || espejo.on) return;
    const sel = $("espejo-port");
    const r = await window.jwsim.comList().catch(() => ({ ports: [] }));
    const ports = (r.ports ?? []).filter((p) => !/com0com/i.test(p.label));
    sel.innerHTML = ports.map((p) => `<option value="${p.path}">${p.label}</option>`).join("") || "<option value=''>Sin puertos COM</option>";
  });
  $("espejo-go")?.addEventListener("click", async () => {
    if (espejo.on) {
      await window.jwsim.espejoStop();
      espejo.on = false;
      window.Jwsim3D?.espejo?.(null);
      espejoUi("Desconectado: el robot vuelve a la simulación.");
      return;
    }
    const port = $("espejo-port").value;
    if (!port) return espejoUi("No hay puerto COM: conecta el JWPLC por USB.");
    espejoUi(`Abriendo ${port}…`);
    const r = await window.jwsim.espejoStart(port, 115200);
    if (r?.error) return espejoUi(r.error);
    espejo.on = true;
    espejo.n = 0;
    espejoUi(`${port}: esperando los ejes del robot…`);
  });
  window.jwsim.onEspejoEjes?.((ejes) => {
    if (!espejo.on) return;
    window.Jwsim3D?.espejo?.(ejes);
    espejo.n++;
    if (espejo.n % 5 === 1) espejoUi(`Robot real · A1 ${ejes[0].toFixed(1)}° A2 ${ejes[1].toFixed(1)}° A3 ${ejes[2].toFixed(1)}° A4 ${ejes[3].toFixed(1)}° A5 ${ejes[4].toFixed(1)}° A6 ${ejes[5].toFixed(1)}°`);
  });
  window.jwsim.onEspejoClosed?.(({ error }) => {
    if (!espejo.on) return;
    espejo.on = false;
    window.Jwsim3D?.espejo?.(null);
    espejoUi(error ? `Se cerró el COM: ${error}` : "Se cerró el COM.");
  });
  $("mini-dev-svg")?.addEventListener("pointerdown", (e) => {
    const el = e.target.closest?.("[data-action]");
    const id = $("mini-dev-svg").dataset.dev;
    const scene = window.JwsimScene;
    if (!el || !id || !scene?.running?.()) return;
    e.preventDefault();
    const action = el.dataset.action;
    if (el.dataset.kind === "momentary") {
      scene.act(id, action, true);
      const up = () => {
        scene.act(id, action, false);
        window.removeEventListener("pointerup", up);
      };
      window.addEventListener("pointerup", up);
    } else if (el.dataset.kind === "toggle") scene.act(id, action, !scene.actionState(id, action));
  });

  // ---- Planta 3D vacía: botones para agregar equipos de planta
  function plantHint() {
    const add = $("view3d-add");
    if (!add) return;
    const empty = !$("view3d-empty").hidden && !!window.Jwsim3D;
    add.hidden = !(tab === "plant" && empty);
    const running = !!window.JwsimScene?.isRunning?.();
    for (const b of add.querySelectorAll("button")) {
      b.disabled = running;
      b.title = running ? "Detenga la simulación para agregar equipos" : "Agrega el equipo a la escena; se cablea en Esquema eléctrico";
    }
  }

  window.JwsimTabs = {
    onView(view) {
      // Programa lleva siempre la placa al lado: la escena o el 3D elegidos
      // desde otro lado (abrir un proyecto con escena, las pruebas) se ven en
      // su pestaña, a todo el ancho.
      const want = view === "board" && tab === "program" ? "program" : Object.entries(VIEW).find(([, v]) => v === view)?.[0];
      if (want && want !== tab) {
        tab = want;
        paint();
      }
    },
    onProgram(openplc) {
      const cpp = $("lang-cpp");
      const iec = $("lang-iec");
      cpp.classList.toggle("active", !openplc);
      cpp.setAttribute("aria-checked", String(!openplc));
      iec.classList.toggle("active", openplc);
      iec.setAttribute("aria-checked", String(openplc));
      iec.title = openplc
        ? "Proyecto del OpenPLC Editor: se edita en el editor; aquí se ven sus POU y la vista Ladder con depuración en vivo llega en la fase 4"
        : "Para un proyecto del OpenPLC Editor: Abrir… y elija su project.json";
    },
    select,
    current: () => tab,
    // La escena cambió (proyecto abierto, equipos agregados): ¿hay neumática?
    refreshSchem: paintSchem,
    schem: () => schem,
    /** Pide una vista del esquema (color, iec, pneu); si aún no se puede, queda pendiente. */
    setSchem(v) {
      wantSchem = v;
      paintSchem();
    },
  };

  for (const b of document.querySelectorAll(".mtab")) b.addEventListener("click", () => select(b.dataset.tab));
  $("mini-plc").addEventListener("click", () => select("board"));
  for (const b of document.querySelectorAll("#view3d-add [data-plant]"))
    b.addEventListener("click", async () => {
      await window.JwsimScene?.addPlant(b.dataset.plant);
      window.Jwsim3D?.show(true);
      plantHint();
    });
  // Ctrl+1 … Ctrl+4 (en captura: también con el foco en el editor).
  document.addEventListener(
    "keydown",
    (e) => {
      if (!e.ctrlKey || e.shiftKey || e.altKey || e.metaKey) return;
      const i = ["1", "2", "3", "4"].indexOf(e.key);
      if (i < 0) return;
      e.preventDefault();
      e.stopPropagation();
      select(TABS[i]);
    },
    true,
  );
  // La vista 3D se arma al mostrarse; el aviso de vacío puede cambiar después.
  new MutationObserver(plantHint).observe($("view3d-empty"), { attributes: true, attributeFilter: ["hidden"] });

  paint();
  const saved = storeGet();
  // Se espera a que scene.js y scene3d.js (módulo) estén listos.
  if (saved && saved !== "program") window.addEventListener("load", () => select(saved));
})();
