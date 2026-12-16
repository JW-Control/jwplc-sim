// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Esquema normalizado (IEC 60617, designaciones IEC 81346) generado de la
// escena por scene/iec.mjs: hojas de potencia y de mando con columnas
// numeradas, contactos en su estado real, referencias cruzadas bobina ↔
// contactos y cajetín. Con la simulación corriendo, lo que tiene tensión se
// pinta en verde. Es una vista: se edita en «A colores».
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const S = { colors: "iec", shown: false, model: null, key: "", sheet: 0, doc: null, docZoom: 1, snap: null, vb: null, drag: null, loading: null, flash: null, flashDevs: null, forceDev: new Map(), press: null, force: null };
  const SYM = 18;

  const spec = () => window.JwsimScene?.specForSave?.() ?? { devices: [], wiring: [] };
  const has = () => (window.JwsimScene?.specForView?.()?.devices ?? []).some((d) => d.type !== "jwsim/jwplc-basic");
  // Título del plano (cajetín): el nombre del proyecto (.jwsim) si tiene uno;
  // si no, el del sketch (título de la ventana).
  const title = () => window.JwsimProject?.()?.name || document.title.replace(/^● /, "").replace(/\s+—\s+JWPLC Sim$/, "").replace(/^JWPLC Sim$/, "");

  // ---------- estado en vivo (snapshot)
  const polesOf = (rep) => S.snap?.poles?.[rep] ?? [];
  function live(sh, rep) {
    const ps = polesOf(rep);
    if (sh.srcKind === "AC3") return ps.some((p) => p.startsWith(`${sh.src}~`));
    return ps.includes(`${sh.src}+`) && !ps.includes(`${sh.src}-`);
  }
  // Color del conductor según IEC 60204-1 (13.2.4): potencia negro, mando
  // AC rojo, neutro azul claro, mando DC azul oscuro. «Negro»: todo en tinta.
  function wireCls(sh, rep) {
    if (S.colors === "mono") return "";
    if (sh.kind === "power" || sh.srcKind === "AC3") return " iec-c-pwr";
    if (sh.srcKind === "DC") return " iec-c-dc";
    if (sh.srcKind === "AC") return rep && rep === sh.rails?.bot.rep ? " iec-c-n" : " iec-c-ac";
    return "";
  }
  const devSnap = (id) => S.snap?.devices?.find((d) => d.id === id);
  function closed(e) {
    const c = devSnap(e.dev)?.contacts;
    if (c && e.cid in c) return !!c[e.cid];
    return !!(e.nc && !S.snap);
  }
  function loadOn(sh, e) {
    if (!S.snap) return false;
    return live(sh, e.top) && polesOf(e.bot).includes(`${sh.src}-`);
  }

  // ---------- símbolos (IEC 60617, en vertical, centrados en x, y)
  const T = (x, y, s, cls = "", anchor = "middle", extra = "") => `<text class="iec-t ${cls}" x="${x}" y="${y}" text-anchor="${anchor}"${extra}>${esc(s)}</text>`;
  const L = (x1, y1, x2, y2, cls = "") => `<line class="iec-l ${cls}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;

  function actuator(act, x, y, axAt, x1 = x - 5) {
    // Varilla de mando punteada desde la lengüeta hacia la izquierda y el
    // símbolo del accionamiento en su extremo.
    if (!act || act === "plc") return "";
    const ax = axAt ?? x - 24;
    let s = L(x1, y, ax, y, "iec-mech");
    switch (act) {
      case "push":
        s += `<path class="iec-l" d="M${ax} ${y - 6}h-4v12h4"/>`;
        break;
      case "mushroom":
        s += `<path class="iec-l" d="M${ax} ${y - 8}a8 8 0 0 0 0 16z"/>`;
        break;
      case "turn":
        s += `<path class="iec-l" d="M${ax - 4} ${y - 6}v6h4v6"/>`;
        break;
      case "key":
        s += `<circle class="iec-l iec-nofill" cx="${ax - 5}" cy="${y}" r="4"/>` + L(ax - 1, y, ax, y);
        break;
      case "roller":
        s += `<circle class="iec-l iec-nofill" cx="${ax - 5}" cy="${y}" r="4.5"/>`;
        break;
      case "prox":
        s += `<path class="iec-l iec-nofill" d="M${ax - 7} ${y}l7-7 7 7-7 7z" transform="translate(-6 0)"/>` + L(ax - 15, y - 3, ax - 11, y - 3);
        break;
      case "float":
        s += `<circle class="iec-l iec-nofill" cx="${ax - 6}" cy="${y}" r="5"/>` + L(ax - 14, y + 7, ax + 2, y + 7);
        break;
      case "pressure":
        s += `<rect class="iec-l iec-nofill" x="${ax - 12}" y="${y - 6}" width="12" height="12"/>` + T(ax - 6, y + 4, "p", "iec-tiny");
        break;
      case "temp":
        s += `<rect class="iec-l iec-nofill" x="${ax - 12}" y="${y - 6}" width="12" height="12"/>` + T(ax - 6, y + 4, "θ", "iec-tiny");
        break;
      case "thermal":
        s += `<path class="iec-l" d="M${ax} ${y - 5}h-4v5h-4v5h-4"/>`;
        break;
      case "timer":
        s += `<path class="iec-l" d="M${ax} ${y - 6}h-6v12h6M${ax - 6} ${y - 6}l-5 6 5 6"/>`;
        break;
      case "breaker":
        s += "";
        break;
    }
    return s;
  }

  // Polo de interruptor termomagnético como en QElectroTech (disjonct-m):
  // borne, × del interruptor con su tope, cuchilla en reposo, disparo
  // térmico (escalón) y magnético (semicírculo), en la rejilla de 50 de
  // alto del elemento (de -30 a 20) entre y0 y y1.
  function mcbPole(x, y0, y1, onTop, onBot, shut = false) {
    const k = (y1 - y0) / 50;
    const kx = Math.max(1.4 * k, 1.2);
    const Y = (v) => y0 + (v + 30) * k;
    const t = onTop ? "on" : "";
    const b = onBot ? "on" : "";
    let s = L(x, y0, x, Y(-20), t);
    s += L(x - 2 * kx, Y(-26), x + 2 * kx, Y(-22)) + L(x - 2 * kx, Y(-22), x + 2 * kx, Y(-26)) + L(x - 2 * kx, Y(-20), x + 2 * kx, Y(-20));
    s += L(shut ? x + 1.2 : x - 5 * kx, Y(-20), x, Y(0), `iec-blade ${b}`);
    s += `<path class="iec-l iec-nofill ${b}" d="M${x} ${Y(0)}V${Y(3)}h${5 * kx}V${Y(8)}h${-5 * kx}V${Y(10.5)}a${4 * kx} ${2.5 * k} 0 0 1 0 ${5 * k}V${y1}"/>`;
    return { s, yMech: Y(-10), xMech: x - 2.5 * kx };
  }

  // Diagrama de posiciones del selector (IEC 60617, como en QElectroTech):
  // las posiciones rotuladas sobre la varilla, con un punto en la que
  // cierra este contacto y un trazo en las demás.
  // Posición (índice, de izquierda a derecha) en que cierra cada contacto.
  const POS = {
    "selector-3": { n: 3, at: { "13-14": 0, "23-24": 2 } },
    "selector-2": { n: 2, at: { "13-14": 1, "21-22": 0 } },
    "selector-key": { n: 2, at: { "13-14": 1, "21-22": 0 } },
  };
  const posOf = (e) => POS[/selector-(2|3|key)$/.exec(e.type ?? "")?.[0] ?? ""];
  const hasPos = (e) => posOf(e)?.at[e.cid] != null;
  function positions(e, x, y) {
    const p = posOf(e);
    const here = p?.at[e.cid];
    if (here == null) return "";
    const names = e.pos?.length === p.n ? e.pos : p.n === 3 ? ["I", "0", "II"] : ["0", "I"];
    const dx = 9;
    const x0 = x - 14 - dx * (p.n - 1);
    let s = "";
    names.forEach((n, i) => {
      const px = x0 + i * dx;
      // Solo la posición en que cierra va marcada (punto y rótulo en negrita).
      s += T(px, y - 5, n, i === here ? "iec-pos iec-pos-at" : "iec-pos");
      s += i === here ? `<circle class="iec-l iec-fill" cx="${px}" cy="${y}" r="2.2"/>` : L(px, y - 2, px, y + 2);
    });
    return s;
  }

  function contact(e, on) {
    const { x, y } = e;
    const c = closed(e);
    const cls = on ? "on" : "";
    // Borne de paso (bloque X): no es un contacto; el conductor pasa de
    // largo por el borne (círculo), como el símbolo de borne de QElectroTech.
    if (/feedthrough/.test(e.type ?? "")) {
      const s = L(x, y - SYM, x, y - 4, on ? "on" : "") + L(x, y + 4, x, y + SYM, on ? "on" : "") + `<circle class="iec-l iec-body" cx="${x}" cy="${y}" r="4"/>`;
      return { s, cls };
    }
    // Termomagnético de 1 polo en el mando: su símbolo completo, sin varilla.
    if (e.act === "breaker" && /breaker/.test(e.type ?? "")) return { s: mcbPole(x, y - SYM, y + SYM, on, c && on, !!S.snap && c).s, cls };
    let s = L(x, y - SYM, x, y - 10, on ? "on" : "") + L(x, y + 10, x, y + SYM, c && on ? "on" : "");
    // Como en QElectroTech (IEC 60617): el contacto se dibuja siempre en
    // reposo, con la lengüeta inclinada fija (NA a la izquierda del borne;
    // NC a la derecha, cruzando el tope del contacto fijo). Si conduce se
    // ve por el color, no girando la lengüeta.
    if (e.nc) s += L(x, y - 9, x + 8, y - 9);
    // Simulando, un contacto accionado se ve cambiar: el NA cierra (lengüeta
    // contra el contacto fijo) y el NC abre (se separa del tope). El PDF y la
    // vista sin simular quedan en reposo, como pide la norma.
    const moved = !!S.snap && c !== !!e.nc;
    const tip = e.nc ? (moved ? x - 4 : x + 7) : moved ? x + 1.5 : x - 7;
    s += L(x, y + 10, tip, moved && !e.nc ? y - 11 : y - 10, `iec-blade ${c && on ? "on" : ""}`);
    const rodEnd = (x + tip) / 2 - 1.5;
    // Polo principal de contactor: semicírculo en el contacto fijo.
    if (!e.nc && /contactor/.test(e.type ?? "") && /^[135]-[246]$/.test(e.cid)) s += `<path class="iec-l iec-nofill" d="M${x} ${y - 15}a3.5 3.5 0 0 0 0 7"/>`;
    // Contactos de temporizador (QElectroTech con_simple_tmp_t / _tmp_r):
    // doble varilla con el semicírculo del retardo, abierto hacia afuera a
    // la conexión y hacia el contacto a la desconexión. En intermitente o
    // impulso el contacto es uno común del relé (la función va en la bobina).
    if (e.act === "timer") {
      const xb = e.nc ? x + 3.5 : x - 3.5;
      const dir = e.nc ? 1 : -1;
      if (/desconexi/.test(e.mode ?? "")) {
        s += L(xb, y - 1.5, xb + dir * 10, y - 1.5) + L(xb, y + 1.5, xb + dir * 10, y + 1.5);
        s += `<path class="iec-l iec-nofill" d="M${xb + dir * 15} ${y - 5}a5 5 0 0 ${dir < 0 ? 1 : 0} 0 10"/>`;
      } else if (/conexi/.test(e.mode ?? "")) {
        s += L(xb, y - 1.5, xb + dir * 12, y - 1.5) + L(xb, y + 1.5, xb + dir * 12, y + 1.5);
        s += `<path class="iec-l iec-nofill" d="M${xb + dir * 8} ${y - 5}a5 5 0 0 ${dir < 0 ? 0 : 1} 0 10"/>`;
      }
    } else if (e.linkFrom != null) {
      // Segundo contacto de la misma pieza (selector): sin mando propio, la
      // varilla a trazos lo une con la lengüeta del primero.
      s += L(rodEnd, y, e.linkFrom - 1.5, y, "iec-mech") + (hasPos(e) ? positions(e, x, y) : "");
    } else if (e.act !== "breaker") s += hasPos(e) ? actuator(e.act, x, y, x - 38, rodEnd) + positions(e, x, y) : actuator(e.act, x, y, undefined, rodEnd);
    if (e.act === "plc") s += `<rect class="iec-l iec-nofill iec-plcbox" x="${x - 16}" y="${y - SYM - 2}" width="32" height="${2 * SYM + 4}" rx="2"/>`;
    return { s, cls };
  }

  function loadSym(e, on) {
    const { x, y } = e;
    let s = L(x, y - SYM, x, y - 10) + L(x, y + 10, x, y + SYM);
    switch (e.kind) {
      case "coil":
      case "coiltimer":
      case "valve":
        s += `<rect class="iec-l iec-body" x="${x - 15}" y="${y - 10}" width="30" height="20"/>`;
        if (e.kind === "coiltimer") {
          // QElectroTech: a la conexión, casilla con aspa a la derecha; a la
          // desconexión, casilla llena; intermitente, casilla con onda
          // cuadrada a la izquierda (relais_clignoteur).
          if (/desconexi/.test(e.mode ?? "")) s += `<rect class="iec-l iec-fill" x="${x + 10}" y="${y - 10}" width="5" height="20"/>`;
          else if (/conexi/.test(e.mode ?? "")) s += `<rect class="iec-l iec-nofill" x="${x + 10}" y="${y - 10}" width="5" height="20"/>` + L(x + 10, y - 10, x + 15, y + 10) + L(x + 10, y + 10, x + 15, y - 10);
          else if (/intermit/.test(e.mode ?? "")) s += `<rect class="iec-l iec-nofill" x="${x + 15}" y="${y - 10}" width="7" height="20"/><path class="iec-l iec-nofill" d="M${x + 17} ${y + 5}V${y + 2}h3V${y - 2}h-3V${y - 5}"/>`;
          else s += `<rect class="iec-l iec-fill" x="${x - 15}" y="${y - 10}" width="7" height="20"/>`;
        }
        if (e.kind === "valve") s += L(x - 15, y + 10, x + 15, y - 10);
        break;
      case "lamp":
        s += `<circle class="iec-l iec-body" cx="${x}" cy="${y}" r="10"/>` + L(x - 7, y - 7, x + 7, y + 7) + L(x - 7, y + 7, x + 7, y - 7);
        break;
      case "buzzer":
        // QElectroTech (buzzer): el circuito entra por dos varillas a un
        // semicírculo cerrado por su diámetro, a la derecha del conductor.
        s = L(x, y - SYM, x, y - 5) + L(x, y + 5, x, y + SYM) + L(x, y - 5, x + 21, y - 5) + L(x, y + 5, x + 21, y + 5);
        s += `<path class="iec-l iec-body" d="M${x + 30} ${y - 10}a10 10 0 0 0 0 20z"/>`;
        break;
      case "supply":
        // Fuente AC/DC (QElectroTech): rectángulo con su diagonal, ~ y =.
        s += `<rect class="iec-l iec-body" x="${x - 15}" y="${y - 10}" width="30" height="20"/>` + L(x + 15, y - 10, x - 15, y + 10) + T(x - 8, y - 1, "~", "iec-tiny") + T(x + 8, y + 8, "=", "iec-tiny");
        break;
      case "motor1":
        s += `<circle class="iec-l iec-body" cx="${x}" cy="${y}" r="13"/>` + T(x, y - 1, "M", "iec-sym-t") + T(x, y + 9, "1~", "iec-tiny");
        break;
      case "plcin":
      case "plcpower":
        s += `<rect class="iec-l iec-body iec-plc" x="${x - 20}" y="${y - 11}" width="40" height="22" rx="2"/>` + T(x, y + 4, e.io ?? "", "iec-io");
        break;
      default:
        s += `<rect class="iec-l iec-body" x="${x - 15}" y="${y - 10}" width="30" height="20"/>`;
    }
    return { s, cls: on ? "on" : "" };
  }

  // Flecha de continuación (▽) con su destino «hoja-FilaColumna», clicable.
  const arrowDown = (x, y, on) => `<path class="iec-l iec-arrow${on ? " on" : ""}" d="M${x - 5} ${y}L${x + 5} ${y}L${x} ${y + 9}z"/>`;
  // Atributos de una referencia clicable: celda «hoja-FilaColumna» y, si se
  // conoce, el punto exacto del destino (para marcar el elemento mismo).
  const goA = (ref, pt) => ` data-goto="${ref}"${pt ? ` data-pt="${pt}"` : ""}`;
  const gotoT = (x, y, ref, anchor = "start", pt) => (ref ? T(x, y, ref, "iec-ref iec-xref", anchor, goA(ref, pt)) : "");
  const hitOf = (e) => `<rect class="iec-hitbox" x="${e.x - 26}" y="${e.y - SYM - 4}" width="52" height="${2 * SYM + 8}"/>`;
  const isFlashing = (dev) => !!S.flash && (S.flash.dev === dev || S.flashDevs?.has(dev));
  // Equipo elegido en la lista de componentes: se marcan todas sus partes.
  const pickCls = (dev) => (S.pick?.has(dev) ? " picked" : "");
  const wrapEl = (sh, e, inner) => {
    const flash = (isFlashing(e.dev) ? " flash" : "") + pickCls(e.dev);
    const sel = S.edit?.key === e.key && S.edit?.sheet === sh.n ? " sel" : "";
    const fz = forcedOf(sh, e);
    return `<g class="iec-el${flash}${sel}${fz ? " iec-forced" : ""}" data-dev="${esc(e.dev)}" data-cid="${esc(e.cid)}" data-key="${esc(e.key)}">${hitOf(e)}${inner}${forceTag(e, fz)}</g>`;
  };

  // Entrada del PLC en su circuito: el cable termina en una flecha hacia el
  // borne del módulo («-plc:I0.0», hoja del PLC).
  function plcInArrow(sh, e) {
    const on = live(sh, e.top);
    const y = e.y - 6;
    let s = L(e.x, e.y - SYM, e.x, y, `iec-lead${wireCls(sh, e.top)}${on ? " on" : ""}`) + arrowDown(e.x, y, on);
    s += T(e.x + 9, y + 8, `${e.label}:${e.io ?? e.cid}`, "iec-io", "start");
    s += gotoT(e.x + 9, y + 20, e.ref, "start", e.refPt);
    return wrapEl(sh, e, s);
  }

  // Salida a relé del PLC dentro de su circuito: el cable baja hasta el COM
  // del relé (flecha a la hoja del PLC) y sigue desde su NA (otra flecha).
  function plcOutBreak(sh, e) {
    const onT = live(sh, e.top);
    const onB = live(sh, e.bot);
    let s = L(e.x, e.y - SYM, e.x, e.y - 14, `iec-lead${wireCls(sh, e.top)}${onT ? " on" : ""}`) + arrowDown(e.x, e.y - 14, onT);
    s += arrowDown(e.x, e.y + 3, onB) + L(e.x, e.y + 12, e.x, e.y + SYM, `iec-lead${wireCls(sh, e.bot)}${onB ? " on" : ""}`);
    // A la izquierda el borne del módulo; a la derecha, dónde está.
    s += T(e.x - 9, e.y - 6, e.com ?? `${e.io} COM`, "iec-io", "end") + gotoT(e.x + 9, e.y - 6, e.ref, "start", e.refPt);
    s += T(e.x - 9, e.y + 12, `${e.io} NA`, "iec-io", "end") + gotoT(e.x + 9, e.y + 12, e.ref2, "start", e.ref2Pt);
    s += T(e.x - 9, e.y - 20, e.label, "iec-desig", "end");
    return wrapEl(sh, e, s);
  }

  function elem(sh, e) {
    if (e.kind === "plcin" && e.arrow) return plcInArrow(sh, e);
    if (e.kind === "contact" && e.act === "plc") return plcOutBreak(sh, e);
    const top = live(sh, e.top);
    const isC = e.kind === "contact";
    const { s, cls } = isC ? contact(e, top) : loadSym(e, loadOn(sh, e));
    const plcBox = e.kind === "plcin" || e.kind === "plcpower";
    const lx = e.x - (isC && e.act && e.act !== "plc" ? 42 : plcBox ? 26 : 20);
    // Dentro del módulo del PLC la designación va una vez, en el marco.
    // Con diagrama de posiciones la varilla es más larga: la designación sube.
    // La segunda parte de una pieza unida no repite la designación.
    let lab = e.inModule || e.linkFrom != null ? "" : T(lx, e.y - (isC && hasPos(e) ? 10 : 2), e.label, "iec-desig", "end");
    // La función va en la franja de arriba de su columna (colTexts).
    if (isC && e.io) lab += T(e.x + 19, e.y + 4, e.io, "iec-io", "start");
    if (e.ref) lab += T(lx, e.y + 11, `/${e.ref}`, "iec-ref", "end", goA(e.ref, e.refPt));
    // Bornes.
    const tt = T(e.x + 5, e.y - SYM + 7, e.tTop, "iec-term", "start") + (e.tBot !== e.tTop ? T(e.x + 5, e.y + SYM - 1, e.tBot, "iec-term", "start") : "");
    const flash = (isFlashing(e.dev) ? " flash" : "") + pickCls(e.dev);
    const sel = S.edit?.key === e.key && S.edit?.sheet === sh.n ? " sel" : "";
    const hit = `<rect class="iec-hitbox" x="${e.x - 26}" y="${e.y - SYM - 4}" width="52" height="${2 * SYM + 8}"/>`;
    const fz = forcedOf(sh, e);
    return `<g class="iec-el ${cls}${flash}${sel}${fz ? " iec-forced" : ""}" data-dev="${esc(e.dev)}" data-cid="${esc(e.cid)}" data-key="${esc(e.key)}">${hit}${s}${lab}${plcBox || e.act === "plc" ? "" : tt}${forceTag(e, fz)}</g>`;
  }

  // Tabla de referencias bajo la bobina: dónde están sus contactos.
  function xrefTable(e, y0) {
    if (!e.xref?.length) return "";
    let s = L(e.x - 22, y0, e.x + 22, y0, "iec-thin") + T(e.x - 11, y0 + 10, "NA", "iec-tiny") + T(e.x + 11, y0 + 10, "NC", "iec-tiny") + L(e.x, y0 + 2, e.x, y0 + 14 + 10 * Math.max(1, Math.max(e.xref.filter((r) => !r.nc).length, e.xref.filter((r) => r.nc).length)), "iec-thin");
    const rows = { na: 0, nc: 0 };
    for (const r of e.xref) {
      const k = r.nc ? "nc" : "na";
      const yy = y0 + 22 + rows[k]++ * 10;
      const xx = r.nc ? e.x + 3 : e.x - 3;
      s += T(xx, yy, `${r.cid} /${r.at}`, "iec-ref", r.nc ? "start" : "end", goA(r.at, r.pt));
    }
    return s;
  }

  // Conductor de protección: verde-amarillo a trazos (en «Negro», trazos).
  const pe = (x1, y1, x2, y2) =>
    S.colors === "mono" ? L(x1, y1, x2, y2, "iec-dash") : L(x1, y1, x2, y2, "iec-pe-g") + L(x1, y1, x2, y2, "iec-pe-y");

  function block(sh, b) {
    const on = b.poles.some((p) => live(sh, p.top));
    let s = "";
    const x0 = b.poles[0].x;
    const x1 = b.poles[b.poles.length - 1].x;
    const y = b.y;
    const snapC = devSnap(b.dev)?.contacts ?? {};
    if (b.kind === "motor3" || b.kind === "motor1") {
      const cx = (x0 + x1) / 2;
      const r = 26;
      const cy = y + 14 + r;
      for (const p of b.poles) {
        const yy = cy - Math.sqrt(Math.max(0, r * r - (p.x - cx) ** 2));
        s += L(p.x, y, p.x, yy, live(sh, p.top) ? "on" : "") + T(p.x + 3, y + 10, p.tTop, "iec-term", "start");
      }
      const spd = Number(devSnap(b.dev)?.outputs?.speed ?? 0);
      s += `<circle class="iec-l iec-body${spd > 0.01 ? " iec-run" : ""}" cx="${cx}" cy="${cy}" r="${r}"/>` + T(cx, cy + 1, "M", "iec-sym-t iec-big") + T(cx, cy + 14, b.kind === "motor1" ? "1~" : "3~", "iec-tiny");
      s += pe(cx + r * 0.7, cy + r * 0.7, cx + r + 10, cy + r + 4) + T(cx + r + 12, cy + r + 8, "PE", "iec-term", "start");
    } else if (b.kind === "qm3") {
      // Guardamotor (IEC 60617), con la geometría del elemento de
      // QElectroTech (disjoncteur moteur 3P) en una rejilla de 60 de alto:
      // borne, × del interruptor, contacto dibujado en reposo (abierto e
      // inclinado), disparo térmico (escalón) y magnético (I>) en dos filas
      // de casillas contiguas, y el mando giratorio unido a trazos.
      const k = b.h / 60;
      const Y = (v) => y + v * k;
      const half = (b.poles.length > 1 ? b.poles[1].x - b.poles[0].x : 26) / 2;
      const on = b.poles.some((p) => p.cid in snapC && snapC[p.cid]);
      for (const p of b.poles) {
        const pon = live(sh, p.top);
        const kk = pon && on ? "on" : "";
        const x = p.x;
        const d = 5 * k;
        s += L(x, y, x, Y(10), pon ? "on" : "");
        s += L(x - 3, Y(10) - 3, x + 3, Y(10) + 3) + L(x - 3, Y(10) + 3, x + 3, Y(10) - 3);
        s += L(S.snap && on ? x + 1.2 : x - d, Y(10), x, Y(24), `iec-blade ${kk}`);
        s += `<path class="iec-l iec-nofill ${kk}" d="M${x} ${Y(24)}V${Y(33)}h${d}V${Y(37)}h${-d}V${Y(40)}"/>`;
        s += `<rect class="iec-l iec-nofill" x="${x - half}" y="${Y(30)}" width="${2 * half}" height="${10 * k}"/>`;
        s += `<rect class="iec-l iec-nofill" x="${x - half}" y="${Y(40)}" width="${2 * half}" height="${10 * k}"/>` + T(x, Y(48) - 1, "I>", "iec-tiny");
        s += L(x, Y(50), x, y + b.h, kk);
        s += T(x + 4, y + 9, p.tTop, "iec-term", "start") + (p.tBot ? T(x + 4, y + b.h - 2, p.tBot, "iec-term", "start") : "");
      }
      // Mando giratorio: cuadro con cruz a la izquierda; a trazos hasta los
      // contactos (a la altura de la cuchilla) y bajando hasta los disparos.
      const xh = x0 - half - 12;
      const yh = Y(16);
      s += `<rect class="iec-l iec-nofill" x="${xh - 4}" y="${yh - 4}" width="8" height="8"/>` + L(xh - 4, yh, xh + 4, yh) + L(xh, yh - 4, xh, yh + 4);
      s += L(xh + 4, yh, x1 - 2.5 * k, yh, "iec-mech") + L(xh, yh + 4, xh, Y(44), "iec-mech") + L(xh, Y(44), x0 - half, Y(44), "iec-mech");
    } else {
      for (const p of b.poles) {
        const pon = live(sh, p.top);
        const c = p.cid in snapC ? !!snapC[p.cid] : false;
        const ym = y + b.h / 2;
        if (b.kind === "thermal3") {
          s += L(p.x, y, p.x, ym - 10, pon ? "on" : "") + `<path class="iec-l ${pon ? "on" : ""}" d="M${p.x} ${ym - 10}h-5v6h10v6h-5v8"/>` + L(p.x, ym + 10, p.x, y + b.h, pon ? "on" : "");
        } else {
          // Polo de potencia como en QElectroTech (com_puiss): borne,
          // contacto fijo (semicírculo de contactor o × de interruptor) y
          // lengüeta en reposo, inclinada siempre igual; conduce = color.
          const kk = pon && c ? "on" : "";
          const shut = !!S.snap && c;
          if (b.kind === "breaker3") s += mcbPole(p.x, y, y + b.h, pon, pon && c, shut).s;
          else if (b.kind === "rcd2") {
            // Diferencial (QElectroTech int_diff): cuchilla en reposo y el
            // toroide que abraza a todos los polos (abajo, con el relé IΔ).
            s += L(p.x, y, p.x, ym - 14, pon ? "on" : "") + L(p.x, ym + 14, p.x, y + b.h, kk);
            s += L(shut ? p.x + 1.5 : p.x - 7, ym - 14, p.x, ym + 14, `iec-blade ${kk}`);
          } else {
            s += L(p.x, y, p.x, ym - 10, pon ? "on" : "") + L(p.x, ym + 10, p.x, y + b.h, kk);
            s += L(shut ? p.x + 1.5 : p.x - 7, ym - 10, p.x, ym + 10, `iec-blade ${kk}`);
            if (b.kind === "poles3") s += `<path class="iec-l iec-nofill" d="M${p.x} ${ym - 15}a3.5 3.5 0 0 0 0 7"/>`;
          }
        }
        s += T(p.x + 4, y + 9, p.tTop, "iec-term", "start") + (p.tBot ? T(p.x + 4, y + b.h - 2, p.tBot, "iec-term", "start") : "");
      }
      if (b.kind === "thermal3") s += `<rect class="iec-l iec-nofill iec-dash" x="${x0 - 12}" y="${y + b.h / 2 - 15}" width="${x1 - x0 + 24}" height="30"/>`;
      else if (b.kind === "breaker3") {
        if (b.poles.length > 1) {
          const m = mcbPole(x0, y, y + b.h, false, false);
          s += L(m.xMech, m.yMech, x1 - (x0 - m.xMech), m.yMech, "iec-mech");
        }
      } else if (b.kind === "rcd2") {
        const ym = y + b.h / 2;
        const cx = (x0 + x1) / 2;
        const rx = (x1 - x0) / 2 + 10;
        const yt = ym + 19;
        const xr = x0 - rx + (cx - x0) - 22; // relé IΔ a la izquierda
        s += `<ellipse class="iec-l iec-nofill" cx="${cx}" cy="${yt}" rx="${rx}" ry="3.5"/>`;
        s += L(cx - rx, yt, xr + 9, yt) + `<rect class="iec-l iec-nofill" x="${xr - 9}" y="${yt - 7}" width="18" height="14"/>` + T(xr, yt + 4, "IΔ", "iec-tiny");
        s += L(xr, yt - 7, xr, ym, "iec-mech") + L(xr, ym, x1 - 3.5, ym, "iec-mech");
      }
      // Unión mecánica a trazos por el medio de las lengüetas (solo con 2+ polos).
      else if (b.poles.length > 1) s += L(x0 - 3.5, y + b.h / 2, x1 - 3.5, y + b.h / 2, "iec-mech");
    }
    const lx = b.kind === "qm3" ? x0 - 34 : b.kind === "rcd2" ? x0 - 36 : x0 - 16;
    let lab = T(lx, y + b.h / 2 - 2, b.label, "iec-desig", "end");
    if (b.ref) lab += T(lx, y + b.h / 2 + 11, `/${b.ref}`, "iec-ref", "end", goA(b.ref, b.refPt));
    const flash = (isFlashing(b.dev) ? " flash" : "") + pickCls(b.dev);
    return `<g class="iec-el iec-block ${on ? "on" : ""}${flash}" data-dev="${esc(b.dev)}">${s}${lab}</g>`;
  }

  // Texto de función de cada columna (como en los planos: arriba de la
  // columna): el rótulo de su carga o, si no tiene, el de su primer contacto.
  function colText(sh, c) {
    const es = sh.elems.filter((e) => e.col === c && e.text);
    const ld = es.find((e) => e.kind !== "contact");
    return (ld ?? es[0])?.text ?? (sh.blocks ?? []).find((b) => b.text && Math.floor((b.x - sh.x0) / sh.colW) === c)?.text ?? "";
  }

  // Marco con la rejilla fija del documento: columnas 1–10 arriba, filas
  // A–F a la izquierda y franja del cajetín abajo (igual en todas las hojas).
  function frame(sh) {
    const N = S.model.sheets.length;
    const g = sh.grid ?? { x0: 34, colW: (sh.w - 44) / 10, cols: 10, y0: 50, rowH: (sh.h - 128) / 6, rows: 6 };
    const yB = g.y0 + g.rowH * g.rows; // arriba de la franja del cajetín
    let s = `<rect class="iec-paper" x="0" y="0" width="${sh.w}" height="${sh.h}"/>`;
    s += `<rect class="iec-frame" x="10" y="10" width="${sh.w - 20}" height="${sh.h - 20}"/>`;
    s += L(g.x0, 10, g.x0, yB, "iec-thin") + L(g.x0, 30, sh.w - 10, 30, "iec-thin") + L(g.x0, 50, sh.w - 10, 50, "iec-thin") + L(10, yB, sh.w - 10, yB, "iec-thin");
    for (let c = 0; c < g.cols; c++) {
      const x = g.x0 + c * g.colW;
      if (c) s += L(x, 10, x, 30, "iec-thin");
      s += T(x + g.colW / 2, 24, String(c + 1), "iec-colnum");
      if (S.flash && !S.flash.pt && S.flash.sheet === sh.n && S.flash.col === c + 1) {
        s += `<rect class="iec-colflash" x="${x}" y="10" width="${g.colW}" height="20"/>`;
      }
    }
    for (let r = 0; r < g.rows; r++) {
      const y = g.y0 + r * g.rowH;
      if (r) s += L(10, y, g.x0, y, "iec-thin");
      s += T(22, y + g.rowH / 2 + 4, String.fromCharCode(65 + r), "iec-colnum");
      if (S.flash && !S.flash.pt && S.flash.sheet === sh.n && S.flash.row === r + 1) {
        s += `<rect class="iec-colflash" x="10" y="${y}" width="${g.x0 - 10}" height="${g.rowH}"/>`;
      }
    }
    // Texto de función de cada columna del circuito, en la franja de arriba.
    for (let c = 0; c < (sh.cols ?? 0); c++) {
      const ft = sh.kind === "control" || sh.kind === "power" ? colText(sh, c) : "";
      if (!ft) continue;
      const x = sh.x0 + c * sh.colW;
      s += T(x + sh.colW / 2, 43, ft.length > 18 ? `${ft.slice(0, 17)}…` : ft, "iec-coltext", "middle", ` data-full="${esc(ft)}"`);
    }
    // Cajetín.
    const bh = sh.h - 10 - yB;
    const bw = 400;
    const bx = sh.w - 10 - bw;
    const by = yB;
    s += `<rect class="iec-titleblock" x="${bx}" y="${by}" width="${bw}" height="${bh}"/>`;
    s += L(bx + 110, by, bx + 110, by + bh, "iec-thin") + L(bx + 110, by + bh / 2, bx + bw, by + bh / 2, "iec-thin") + L(bx + bw - 70, by, bx + bw - 70, by + bh, "iec-thin");
    s += T(bx + 55, by + bh / 2, "JW Control", "iec-brand") + T(bx + 55, by + bh / 2 + 16, "JWPLC Sim", "iec-tiny");
    // Si el título no cabe en su casilla (hasta la de «Hoja»), se comprime
    // a lo ancho de la casilla en lugar de montarse sobre ella.
    const tbW = bw - 70 - 118 - 8;
    const fit = (txt, px) => (String(txt).length * px > tbW ? ` textLength="${tbW}" lengthAdjust="spacingAndGlyphs"` : "");
    const pTitle = S.model.title || "Proyecto sin título";
    s += T(bx + 118, by + bh / 2 - 10, pTitle, "iec-tb", "start", fit(pTitle, 6)) + T(bx + 118, by + bh - 12, sh.title, "iec-tb iec-tb-strong", "start", fit(sh.title, 7.5));
    s += T(bx + bw - 35, by + bh / 2 - 10, "Hoja", "iec-tiny") + T(bx + bw - 35, by + bh - 12, `${sh.n} / ${N}`, "iec-tb iec-tb-strong");
    s += T(20, by + 18, "Generado del circuito de la escena · símbolos IEC 60617 · designaciones IEC 81346", "iec-tiny", "start");
    if (S.colors !== "mono") {
      // Leyenda de colores de conductores (IEC 60204-1).
      let lx = 20;
      for (const [cls, txt] of [["iec-c-pwr", "potencia"], ["iec-c-ac", "mando AC"], ["iec-c-n", "neutro"], ["iec-c-dc", "mando DC"]]) {
        s += `<line class="iec-w ${cls}" x1="${lx}" y1="${by + 47}" x2="${lx + 16}" y2="${by + 47}"/>` + T(lx + 20, by + 50, txt, "iec-tiny", "start");
        lx += 30 + txt.length * 5;
      }
      s += L(lx, by + 47, lx + 16, by + 47, "iec-pe-g") + L(lx, by + 47, lx + 16, by + 47, "iec-pe-y") + T(lx + 20, by + 50, "PE · colores IEC 60204-1", "iec-tiny", "start");
    }
    s += T(20, by + 32, `Referencias hoja-FilaColumna (p. ej. 4-C3: hoja 4, fila C, columna 3) · estado: ${S.snap ? "simulación en curso" : "reposo"}`, "iec-tiny", "start");
    return s;
  }

  // Módulo del PLC con sus bornes (como en los planos de tablero): arriba
  // entradas, COM y alimentación; abajo salidas a relé. Las flechas remiten
  // a la hoja.columna del circuito de cada borne.
  function plcModule(sh, m) {
    let s = `<rect class="iec-l iec-plcmod" x="${m.x}" y="${m.y}" width="${m.w}" height="${m.h}" rx="4"/>`;
    s += T(m.x + m.w / 2, m.y + m.h / 2 - 2, m.name, "iec-plcname") + T(m.x + m.w / 2, m.y + m.h / 2 + 14, m.label, "iec-desig");
    // Bornera real del controlador: un marco por regleta con su nombre.
    if (m.groups) {
      for (const g of m.groups) {
        const xa = g.x1 - 14;
        const xb = g.x2 + 14;
        const top = g.side === "top";
        s += `<rect class="iec-l iec-nofill iec-module" x="${xa}" y="${top ? m.y + 6 : m.y + m.h - 44}" width="${xb - xa}" height="38" rx="2"/>`;
        if (g.title) s += T(xa + 2, top ? m.y + 54 : m.y + m.h - 50, g.title, `iec-modt${g.free ? " iec-free" : ""}`, "start");
      }
    }
    for (const b of m.bridges ?? []) s += T(b.x1 - 8, b.y + 3, b.label, "iec-tiny", "end");
    const ins = m.groups ? [] : m.terms.filter((t) => t.side === "top" && t.kind === "in");
    if (ins.length) {
      const xa = ins[0].x - 18;
      const xb = m.terms.filter((t) => t.side === "top" && t.kind !== "pwr").at(-1).x + 18;
      s += `<rect class="iec-l iec-nofill iec-module" x="${xa}" y="${m.y + 6}" width="${xb - xa}" height="38" rx="2"/>` + T(xa + 4, m.y + 54, "Entradas digitales (DI)", "iec-modt", "start");
    }
    const outs = m.groups ? [] : m.terms.filter((t) => t.side === "bot");
    if (outs.length) {
      s += T(outs[0].x - 14, m.y + m.h - 58, "Salidas a relé (contacto seco: COM – NA)", "iec-modt", "start");
      // Un marco por salida con su nombre: Q0.0 = COM + NA.
      for (const io of [...new Set(outs.map((t) => t.io))]) {
        const ts = outs.filter((t) => t.io === io);
        const xa = ts[0].x - 12;
        const xb = ts.at(-1).x + 12;
        const free = ts.every((t) => t.free);
        s += `<rect class="iec-l iec-nofill iec-module" x="${xa}" y="${m.y + m.h - 50}" width="${xb - xa}" height="44" rx="2"/>`;
        s += T((xa + xb) / 2, m.y + m.h - 40, io, `iec-plcterm${free ? " iec-free" : ""}`);
      }
    }
    const pw = m.groups ? [] : m.terms.filter((t) => t.kind === "pwr");
    if (pw.length) {
      const xa = pw[0].x - 18;
      const xb = pw.at(-1).x + 18;
      s += `<rect class="iec-l iec-nofill iec-module" x="${xa}" y="${m.y + 6}" width="${xb - xa}" height="38" rx="2"/>` + T(xa + 4, m.y + 54, "Alimentación", "iec-modt", "start");
    }
    for (const t of m.terms) {
      const y = t.side === "top" ? m.y : m.y + m.h;
      const ty = t.side === "top" ? m.y + 16 : m.y + m.h - 16;
      const ly = t.side === "top" ? m.y + 36 : m.y + m.h - 26;
      s += L(t.x, y, t.x, ty + (t.side === "top" ? -5 : 5), t.free ? "iec-thin" : "");
      s += `<circle class="iec-l iec-body" cx="${t.x}" cy="${ty}" r="5"/>` + L(t.x - 3.5, ty - 3.5, t.x + 3.5, ty + 3.5) + L(t.x - 3.5, ty + 3.5, t.x + 3.5, ty - 3.5);
      s += T(t.x, ly, t.label, `iec-term iec-plcterm${t.free ? " iec-free" : ""}`);
    }
    for (const ln of m.links) {
      const up = ln.dir === "up";
      const y = ln.y;
      s += `<path class="iec-l iec-body" d="M${ln.x - 5} ${up ? y + 9 : y - 9}L${ln.x + 5} ${up ? y + 9 : y - 9}L${ln.x} ${y}z"/>`;
      if (ln.at) s += T(ln.x, up ? y - 6 : y + 20, ln.at, "iec-ref iec-xref", "middle", goA(ln.at, ln.pt));
      if (ln.desc) {
        // Texto a lo largo del cable, leído de abajo arriba (como en los planos).
        const yy = up ? y + 16 : y - 16;
        s += T(ln.x - 4, yy, ln.desc.length > 24 ? `${ln.desc.slice(0, 23)}…` : ln.desc, "iec-wiretext", up ? "end" : "start", ` transform="rotate(-90 ${ln.x - 4} ${yy})"`);
      }
    }
    const flash = (S.flash && S.flash.dev === m.dev ? " flash" : "") + pickCls(m.dev);
    return `<g class="iec-el iec-block${flash}" data-dev="${esc(m.dev)}">${s}</g>`;
  }

  // Tabla (lista de E/S y bornes): encabezado gris, filas, referencia clicable.
  function table(t) {
    if (t.note) return T(t.x, t.y, t.note, "iec-tiny", "start");
    const W = t.cw.reduce((a, v) => a + v, 0);
    const xs = t.cw.reduce((a, v) => [...a, a[a.length - 1] + v], [t.x]);
    const y0 = t.y + 20;
    const H = t.rowH * (t.rows.length + 1);
    let s = T(t.x, t.y + 12, t.title, "iec-tabt", "start");
    s += `<rect class="iec-tabhead" x="${t.x}" y="${y0}" width="${W}" height="${t.rowH}"/>`;
    s += `<rect class="iec-l iec-nofill" x="${t.x}" y="${y0}" width="${W}" height="${H}"/>`;
    t.head.forEach((h, i) => (s += T(xs[i] + 4, y0 + t.rowH - 4, h, "iec-tabh", "start")));
    const fit = (txt, w) => (txt.length * 5.4 > w - 8 ? `${txt.slice(0, Math.max(1, Math.floor((w - 8) / 5.4) - 1))}…` : txt);
    t.rows.forEach((r, k) => {
      const y = y0 + t.rowH * (k + 1);
      s += L(t.x, y, t.x + W, y, "iec-thin");
      r.cells.forEach((c, i) => {
        const last = i === r.cells.length - 1 && r.at;
        const cls = i === 0 ? "iec-io" : last ? "iec-ref" : "iec-tabc";
        const ed = r.edit && r.edit.col === i ? r.edit : null;
        if (ed?.bom) s += `<rect class="iec-cellhit" x="${xs[i]}" y="${y}" width="${t.cw[i]}" height="${t.rowH}" data-bom="${esc(ed.bom)}" data-desc="${esc(ed.desc)}" data-value="${esc(ed.value)}" data-brand="${esc(ed.brand)}" data-store="${esc(ed.store)}" data-date="${esc(ed.date)}" data-url="${esc(ed.url)}"><title>Clic: precio</title></rect>`;
        else if (ed) s += `<rect class="iec-cellhit" x="${xs[i]}" y="${y}" width="${t.cw[i]}" height="${t.rowH}" data-borne="${esc(ed.ch ?? "")}" data-dev="${esc(ed.dev)}" data-value="${esc(ed.value)}"><title>Clic: escribir el borne</title></rect>`;
        s += T(xs[i] + 4, y + t.rowH - 4, fit(String(c), t.cw[i]), `${cls}${r.free && !last ? " iec-free" : ""}`, "start", last ? goA(r.at, r.pt) : "");
      });
    });
    for (let i = 1; i < xs.length - 1; i++) s += L(xs[i], y0, xs[i], y0 + H, "iec-thin");
    return s;
  }

  // Distribución del tablero: placa (puerta abierta) y puerta por fuera, a
  // escala, con las medidas en mm. Coordenadas del armado 3D (m, desde la
  // esquina inferior izquierda, vista de frente).
  function layoutViews(lay) {
    const mm = (m) => String(Math.round(m * 1000));
    const top = 96;
    const k = Math.min(500 / lay.H, 820 / (2 * lay.W));
    const gap = Math.max(130, 1000 - 2 * lay.W * k - 120);
    const xA = 90;
    const xB = xA + lay.W * k + gap;
    const P = (x0, x, y) => [x0 + x * k, top + (lay.H - y) * k];
    const R = (x0, x, y, w, h, cls) => {
      const [px, py] = P(x0, x - w / 2, y + h / 2);
      return `<rect class="${cls}" x="${px.toFixed(1)}" y="${py.toFixed(1)}" width="${(w * k).toFixed(1)}" height="${(h * k).toFixed(1)}"/>`;
    };
    const dims = (x0) => {
      const yb = top + lay.H * k + 22;
      const xl = x0 - 22;
      let d = L(x0, yb, x0 + lay.W * k, yb, "iec-thin") + L(x0, yb - 5, x0, yb + 5, "iec-thin") + L(x0 + lay.W * k, yb - 5, x0 + lay.W * k, yb + 5, "iec-thin");
      d += T(x0 + (lay.W * k) / 2, yb - 4, mm(lay.W), "iec-lay-dim");
      d += L(xl, top, xl, top + lay.H * k, "iec-thin") + L(xl - 5, top, xl + 5, top, "iec-thin") + L(xl - 5, top + lay.H * k, xl + 5, top + lay.H * k, "iec-thin");
      d += `<text class="iec-t iec-lay-dim" x="${xl - 5}" y="${top + (lay.H * k) / 2}" text-anchor="middle" transform="rotate(-90 ${xl - 5} ${top + (lay.H * k) / 2})">${mm(lay.H)}</text>`;
      return d;
    };
    let s = T(xA, top - 16, "Placa de montaje (puerta abierta)", "iec-tabt", "start");
    s += R(xA, lay.W / 2, lay.H / 2, lay.W, lay.H, "iec-lay-box");
    s += R(xA, lay.W / 2, lay.H / 2, lay.W - 0.05, lay.H - 0.05, "iec-lay-plate");
    for (const d of lay.ducts ?? []) s += R(xA, (d.x1 + d.x2) / 2, (d.y1 + d.y2) / 2, Math.abs(d.x2 - d.x1), Math.abs(d.y2 - d.y1), "iec-lay-duct");
    for (const r of lay.rails ?? []) s += R(xA, (r.x1 + r.x2) / 2, r.y, Math.abs(r.x2 - r.x1), 0.035, "iec-lay-rail");
    for (const d of lay.plate ?? []) {
      s += R(xA, d.x, d.y, d.w, d.h, "iec-lay-dev");
      const [cx, cy] = P(xA, d.x, d.y);
      const small = d.w * k < 26;
      s += small ? `<text class="iec-t iec-lay-id" x="${cx}" y="${cy}" text-anchor="middle" transform="rotate(-90 ${cx} ${cy})" dy="3">${esc(`-${d.id}`)}</text>` : T(cx, cy + 3, `-${d.id}`, "iec-lay-id");
    }
    s += dims(xA);
    s += T(xB, top - 16, "Puerta (vista exterior)", "iec-tabt", "start");
    s += R(xB, lay.W / 2, lay.H / 2, lay.W, lay.H, "iec-lay-box");
    s += L(xB + 3, top + 20, xB + 3, top + 50, "iec-lay-hinge") + L(xB + 3, top + lay.H * k - 50, xB + 3, top + lay.H * k - 20, "iec-lay-hinge");
    for (const d of lay.door ?? []) {
      const [cx, cy] = P(xB, d.x, d.y);
      if (d.round) s += `<circle class="iec-lay-dev" cx="${cx}" cy="${cy}" r="${(0.015 * k).toFixed(1)}"/>` + T(cx, cy + 0.015 * k + 10, `-${d.id}`, "iec-lay-id");
      else s += R(xB, d.x, d.y, d.w, d.h, "iec-lay-dev") + T(cx, cy + 3, `-${d.id}`, "iec-lay-id");
    }
    s += dims(xB);
    const yN = top + lay.H * k + 44;
    const comercial = (window.JwsimCabinets ?? []).some((c) => c.join("x") === [lay.H, lay.W, lay.D].map(mm).join("x"));
    s += T(xA, yN, `Gabinete ${mm(lay.H)} × ${mm(lay.W)} × ${mm(lay.D)} mm (alto × ancho × fondo), ${comercial ? "medida comercial" : "medida no comercial (a pedido)"}. Canaletas ${mm(lay.duct ?? 0.06)}×${mm(lay.duct ?? 0.06)}. Medidas en mm.`, "iec-tabc", "start");
    s += T(xA, yN + 14, "Distribución tomada del armado de la Planta 3D: cambia al mover los equipos en «Armar el tablero». Bisagras a la izquierda.", "iec-tiny", "start");
    if (lay.overflow?.length) s += T(xA, yN + 28, `No entra: ${lay.overflow.join("; ")}`.slice(0, 160), "iec-tiny iec-warn", "start");
    return s;
  }

  function flashPtMatch(sh) {
    if (!S.flash?.pt || S.flash.sheet !== sh.n) return { wires: new Set(), leads: [], devs: new Set() };
    const [px, py] = S.flash.pt;
    const distSeg = (x, y, [x1, y1], [x2, y2]) => {
      const dx = x2 - x1;
      const dy = y2 - y1;
      const l2 = dx * dx + dy * dy;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / l2)) : 0;
      return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
    };
    const isBusWire = (w) =>
      (sh.bus && sh.bus.some((b) => b.rep === w.rep && w.pts[0][1] === b.y && w.pts[1]?.[1] === b.y)) ||
      (sh.rails && w.pts.every((p) => p[1] === sh.rails.top.y || p[1] === sh.rails.bot.y));
    const hitsAt = (x, y, tol = 6) => {
      const out = [];
      for (const w of sh.wires) {
        if (isBusWire(w)) continue;
        for (let i = 0; i + 1 < w.pts.length; i++) {
          if (distSeg(x, y, w.pts[i], w.pts[i + 1]) <= tol) {
            out.push(w);
            break;
          }
        }
      }
      return out;
    };
    const wires = new Set(hitsAt(px, py));
    const leads = [];
    const devs = new Set();
    for (const e of sh.elems) {
      const hitCenter = Math.hypot(e.x - px, e.y - py) <= 8;
      const hitTop = Math.hypot(e.x - px, e.y - SYM - py) <= 6;
      const hitBot = Math.hypot(e.x - px, e.y + SYM - py) <= 6;
      if (!hitCenter && !hitTop && !hitBot) continue;
      if (e.kind === "plcin" && e.arrow) {
        for (const w of hitsAt(e.x, e.y - SYM)) wires.add(w);
        leads.push([[e.x, e.y - SYM], [e.x, e.y - 6]]);
      } else if (e.kind === "contact" && e.act === "plc") {
        if (hitTop || hitCenter) {
          for (const w of hitsAt(e.x, e.y - SYM)) wires.add(w);
          leads.push([[e.x, e.y - SYM], [e.x, e.y - 14]]);
        }
        if (hitBot || hitCenter) {
          for (const w of hitsAt(e.x, e.y + SYM)) wires.add(w);
          leads.push([[e.x, e.y + 12], [e.x, e.y + SYM]]);
        }
      } else if (hitCenter) {
        devs.add(e.dev);
        for (const w of hitsAt(e.x, e.y - SYM)) wires.add(w);
        for (const w of hitsAt(e.x, e.y + SYM)) wires.add(w);
      }
    }
    for (const b of sh.blocks) {
      const hitB = px >= b.x - 4 && px <= b.x + b.w + 4 && py >= b.y - 4 && py <= b.y + b.h + 4;
      if (!hitB) continue;
      devs.add(b.dev);
      for (const p of b.poles ?? []) {
        if (Math.abs(p.x - px) <= 12 || hitB) {
          for (const w of hitsAt(p.x, b.y)) wires.add(w);
          for (const w of hitsAt(p.x, b.y + b.h)) wires.add(w);
        }
      }
    }
    return { wires, leads, devs };
  }

  function drawSheet(sh) {
    const hi = flashPtMatch(sh);
    if (S.flash) S.flashDevs = hi.devs;
    else S.flashDevs = null;
    let s = frame(sh);
    // Barras / rieles.
    if (sh.rails) {
      const { top, bot } = sh.rails;
      const xr = sh.railEnd ?? sh.w - 30;
      s += `<polyline class="iec-w iec-rail${wireCls(sh, top.rep)}${live(sh, top.rep) ? " on" : ""}" points="${sh.x0 - 10},${top.y} ${xr},${top.y}"/>`;
      s += `<line class="iec-hit" data-rail="top" x1="${sh.x0 - 10}" y1="${top.y}" x2="${xr}" y2="${top.y}"><title>Clic: columna nueva</title></line>`;
      // El riel de retorno solo si algo llega a él (p. ej. las entradas del
      // PLC terminan en flechas y su común va en la hoja del PLC).
      const usesBot = sh.dots.some((d) => d.y === bot.y) || sh.wires.some((w) => w.pts.some((p) => p[1] === bot.y));
      if (usesBot) s += `<polyline class="iec-w iec-rail${wireCls(sh, bot.rep)}" points="${sh.x0 - 10},${bot.y} ${xr},${bot.y}"/>` + T(sh.x0 - 14, bot.y + 4, bot.label, "iec-railt", "end");
      s += T(sh.x0 - 14, top.y + 4, top.label, "iec-railt", "end");
      s += T(xr, top.y - 6, top.desig ?? "", "iec-tiny", "end");
    }
    for (const b of sh.bus ?? []) {
      // Barras de salida (hoja de alimentación): rótulo al final, a la
      // derecha, con la hoja a la que siguen.
      if (b.out) s += T(b.x2 + 4, b.y + 4, b.label, "iec-railt", "start") + (b.note ? T(b.x2, b.y - 5, b.note, "iec-tiny", "end") : "");
      else s += T((b.x1 ?? sh.x0) - 4, b.y + 4, b.label, "iec-railt", "end");
    }
    if (sh.bus?.length) s += T(sh.bus[0].x2 ?? sh.w - 40, sh.bus[0].y - 8, sh.bus[0].desig ?? "", "iec-tiny", "end");
    // Sombreado suave sobre la línea de destino al seguir una referencia cruzada.
    for (const w of hi.wires) s += `<polyline class="iec-wire-hi" points="${w.pts.map((p) => p.join(",")).join(" ")}"/>`;
    for (const pts of hi.leads) s += `<polyline class="iec-wire-hi" points="${pts.map((p) => p.join(",")).join(" ")}"/>`;
    for (const w of sh.wires) s += `<polyline class="iec-w${wireCls(sh, w.rep)}${live(sh, w.rep) ? " on" : ""}${sh.bus && sh.bus.some((b) => b.rep === w.rep && w.pts[0][1] === b.y && w.pts[1][1] === b.y) ? " iec-rail" : ""}" points="${w.pts.map((p) => p.join(",")).join(" ")}"/>`;
    for (const d of sh.dots) s += `<circle class="iec-dot${wireCls(sh, d.rep)}${live(sh, d.rep) ? " on" : ""}" cx="${d.x}" cy="${d.y}" r="2.6"/>`;
    for (const t of sh.tables ?? []) s += table(t);
    if (sh.layout) s += layoutViews(sh.layout);
    if (sh.plc) s += plcModule(sh, sh.plc);
    for (const b of sh.blocks) s += block(sh, b);
    for (const e of sh.elems) s += elem(sh, e);
    if (sh.rails) for (const e of sh.elems) if (/^coil/.test(e.kind)) s += xrefTable(e, sh.rails.bot.y + 14);
    return s;
  }

  // ---- En marcha: accionar los mandos y forzar entradas desde el plano.
  // Pulsadores, selectores y demás equipos con acción se accionan con un
  // clic (el pulsador, mientras se mantiene apretado). Clic derecho: forzar
  // como en OpenPLC (Force True / Force False / Release). Un pulsador
  // forzado queda apretado o suelto; un sensor no se puede accionar desde
  // el plano, así que se fuerza la entrada del PLC que alimenta.
  const running = () => !!window.JwsimScene?.isRunning?.();
  // Solo los equipos de campo: el PLC (sus entradas ▽, sus salidas) no se acciona desde aquí.
  const actionOf = (dev) => (dev === plcId() ? null : (window.JwsimScene?.actionsOf?.(dev) ?? []).find((a) => a.kind !== "value"));
  const plcId = () => (window.JwsimScene?.specForView?.()?.devices ?? []).find((d) => d.type === "jwsim/jwplc-basic")?.id;
  /** Entrada del PLC que alimenta el elemento (o la suya, si es la entrada). */
  function ioOf(sh, e) {
    const norm = (x) => String(x.io ?? x.cid ?? "").replace(".", "_");
    if (e.kind === "plcin") return norm(e);
    if (e.kind !== "contact" || e.act === "plc") return null;
    const f = sh.elems.filter((x) => x.kind === "plcin" && x.col === e.col && x.y > e.y).sort((a, b) => a.y - b.y)[0];
    return f ? norm(f) : null;
  }
  /** Forzado que se ve en el elemento: del equipo (pulsador) o de su entrada. */
  function forcedOf(sh, e) {
    if (S.forceDev.has(e.dev)) return S.forceDev.get(e.dev) ? "ON" : "OFF";
    const io = ioOf(sh, e);
    const v = io ? window.JwsimForce?.get(io) : undefined;
    return v === undefined ? "" : v ? "ON" : "OFF";
  }
  const forceTag = (e, fz) => (fz ? T(e.x + 14, e.y - SYM - 4, `F:${fz}`, `iec-forcetag ${fz === "ON" ? "on" : "off"}`, "start") : "");
  function actDev(dev, a, v) {
    window.JwsimScene?.act(dev, a.id, v);
  }
  function openForce(key, ev) {
    const sh = S.model.sheets[S.sheet];
    const e = sh.elems.find((x) => x.key === key);
    if (!e) return;
    const a = actionOf(e.dev);
    const io = ioOf(sh, e);
    if (!(a && (a.kind === "momentary" || a.kind === "toggle")) && !io) return;
    S.force = { dev: e.dev, a, io: a && (a.kind === "momentary" || a.kind === "toggle") ? null : io };
    const name = S.force.io ? `Entrada ${S.force.io.replace("_", ".")}` : `${e.label}`;
    const now = S.force.io ? window.JwsimForce?.get(S.force.io) : S.forceDev.get(e.dev);
    const st = now === undefined ? "libre" : now ? "forzada a 1" : "forzada a 0";
    const box = $("iec-edit");
    box.innerHTML =
      `<div class="iec-edit-h">Forzar ${esc(name)} <span class="muted">(${st})</span></div>` +
      `<button data-act="force-1">Force True${S.force.io ? "" : " (apretado)"}</button>` +
      `<button data-act="force-0">Force False${S.force.io ? "" : " (suelto)"}</button>` +
      `<button data-act="force-x"${now === undefined ? " disabled" : ""}>Release (liberar)</button>` +
      `<div class="iec-edit-foot">${S.force.io ? "Fuerza la entrada del PLC, como en OpenPLC" : "Queda así hasta liberarlo"}</div>`;
    box.hidden = false;
    placeMenu(box, ev);
  }
  function doForce(v) {
    const f = S.force;
    if (!f) return;
    if (f.io) window.JwsimForce?.set(f.io, v === null ? null : v);
    else if (v === null) {
      S.forceDev.delete(f.dev);
      actDev(f.dev, f.a, false);
    } else {
      S.forceDev.set(f.dev, !!v);
      actDev(f.dev, f.a, !!v);
    }
    S.force = null;
    $("iec-edit").hidden = true;
    draw();
  }
  function placeMenu(box, ev) {
    const view = $("iec-view").getBoundingClientRect();
    const x = Math.min(ev.clientX - view.left + 12, view.width - 250);
    const y = Math.min(ev.clientY - view.top + 12, view.height - box.offsetHeight - 10);
    box.style.left = `${Math.max(8, x)}px`;
    box.style.top = `${Math.max(48, y)}px`;
  }

  function datasheetHtml() {
    return `<article class="iec-ds">
      <header class="iec-ds-head">
        <div>
          <span class="iec-ds-kicker">Ficha técnica · JWPLC-BASIC-R2</span>
          <h2>JWPLC Basic</h2>
          <p>Controlador compacto para riel DIN, 24 V DC, con 8 entradas digitales y 8 salidas a relé. Comunicación industrial por Modbus RTU (RS-485) y, en el formato Basic, Modbus TCP sobre Ethernet 10/100; además Wi-Fi 2.4 GHz y Bluetooth. Memoria FRAM, microSD y reloj de tiempo real; pantalla TFT a color con botonera de 6 teclas y buzzer. Se programa en Arduino IDE con el package <strong>JW Control ESP32 Boards</strong>, o en lenguajes IEC 61131-3 con <strong>OpenPLC Editor JWPLC Edition</strong>.</p>
        </div>
        <div class="iec-ds-hero">
          <img src="assets/jwplc-basic.svg" alt="JWPLC Basic, vista frontal" draggable="false"/>
          <span class="iec-ds-meta">Rev. 2.0 · 2026-10 · © JW Control 2026</span>
        </div>
      </header>
      <section>
        <h3>Resumen</h3>
        <div class="iec-ds-grid">
          <table><tbody>
            <tr><th>Alimentación</th><td>24 V DC (16.8–28 V)</td></tr>
            <tr><th>Consumo típico</th><td>96 mA (4 relés ON)</td></tr>
            <tr><th>Procesador</th><td>ESP32, 2 × 240 MHz</td></tr>
            <tr><th>Flash / SRAM</th><td>4 MB / 520 KB</td></tr>
            <tr><th>FRAM / microSD</th><td>8 KB / hasta 32 GB *</td></tr>
            <tr><th>Reloj</th><td>DS3232M, ±5 ppm</td></tr>
            <tr><th>Montaje</th><td>Riel DIN 35 mm, IP20</td></tr>
          </tbody></table>
          <table><tbody>
            <tr><th>Entradas digitales</th><td>8 × 24 V DC, sinking</td></tr>
            <tr><th>Salidas</th><td>8 relés SPST-NO, 5 A</td></tr>
            <tr><th>RS-485</th><td>Modbus RTU maestro/esclavo</td></tr>
            <tr><th>Ethernet</th><td>10/100, Modbus TCP *</td></tr>
            <tr><th>Inalámbrico</th><td>Wi-Fi 2.4 GHz y Bluetooth</td></tr>
            <tr><th>Interfaz</th><td>TFT 1.9" y 6 teclas **</td></tr>
            <tr><th>Medidas</th><td>110 × 132 × 70 mm</td></tr>
          </tbody></table>
        </div>
        <p class="iec-ds-note">* Solo en el formato JWPLC Basic. ** No incluido en el formato JWPLC I/O.</p>
        <h4>Hardware principal</h4>
        <ul class="iec-ds-bullets">
          <li><strong>SoC:</strong> ESP32-WROOM-32E, dos núcleos Xtensa LX6 a 240 MHz.</li>
          <li><strong>Ethernet:</strong> WIZnet W5500, 10/100BASE-T.</li>
          <li><strong>RTC:</strong> DS3232M, MEMS compensado por temperatura, ±5 ppm.</li>
          <li><strong>Expansor de E/S:</strong> TCA6424A por I²C.</li>
          <li><strong>Pantalla:</strong> ST7789, TFT IPS de 1.9", 320 × 170 px.</li>
        </ul>
      </section>
      <section>
        <h3>1. Información general</h3>
        <table><tbody>
          <tr><th>Nombre del producto</th><td>JWPLC Basic, JWPLC Core y JWPLC I/O (tres formatos de la misma base)</td></tr>
          <tr><th>Número de parte</th><td>JWPLC-BASIC-R2 (Basic) · JWPLC-CORE-R2 (Core) · JWPLC-IO-R2 (I/O)</td></tr>
          <tr><th>Revisión de hardware</th><td>v2.0.0</td></tr>
          <tr><th>Package para Arduino</th><td>JW Control ESP32 Boards: estable v2.0.0 · desarrollo v2.1.0-alpha.14</td></tr>
          <tr><th>Entorno de programación</th><td>Arduino IDE 2.3.10 o superior (recomendado), Arduino CLI</td></tr>
          <tr><th>Programación IEC 61131-3</th><td>OpenPLC Editor JWPLC Edition (instalador aparte)</td></tr>
          <tr><th>Diseño de pantallas</th><td>JWPLC HMI Designer para Windows, gratuito</td></tr>
          <tr><th>Licencia del package</th><td>GPL-3.0</td></tr>
          <tr><th>Estado de certificación</th><td>Sin certificar</td></tr>
          <tr><th>Fabricante</th><td>JW Control, Lima, Perú</td></tr>
        </tbody></table>
      </section>
      <section>
        <h3>2. Formatos</h3>
        <p class="iec-ds-note">La misma base de hardware se ofrece en tres formatos.</p>
        <table>
          <thead><tr><th>Incluye</th><th>Basic</th><th>Core</th><th>I/O</th></tr></thead>
          <tbody>
            <tr><td>8 entradas digitales y 8 relés</td><td>Sí</td><td>Sí</td><td>Sí</td></tr>
            <tr><td>RS-485 con Modbus RTU</td><td>Sí</td><td>Sí</td><td>Sí</td></tr>
            <tr><td>Wi-Fi y Bluetooth</td><td>Sí</td><td>Sí</td><td>Sí</td></tr>
            <tr><td>Reloj de tiempo real (RTC)</td><td>Sí</td><td>Sí</td><td>Sí</td></tr>
            <tr><td>Pantalla TFT, botonera y buzzer</td><td>Sí</td><td>Sí</td><td>—</td></tr>
            <tr><td>Ethernet con Modbus TCP</td><td>Sí</td><td>—</td><td>—</td></tr>
            <tr><td>FRAM de 8 KB</td><td>Sí</td><td>—</td><td>—</td></tr>
            <tr><td>microSD</td><td>Sí</td><td>—</td><td>—</td></tr>
            <tr><td>Placa en Arduino IDE</td><td>JWPLC Basic</td><td>JWPLC Basic Core</td><td>JWPLC Basic Core</td></tr>
          </tbody>
        </table>
        <div class="iec-ds-callout">En el package v2.1.0-alpha.14, la placa JWPLC Basic Core se compila sin Ethernet, sin FRAM y sin microSD, y con reloj de tiempo real. La usan el JWPLC Core y el JWPLC I/O, que es un Core sin pantalla ni botonera.</div>
      </section>
      <section>
        <h3>3. Entradas digitales</h3>
        <table>
          <thead><tr><th>Parámetro</th><th>Mín.</th><th>Típ.</th><th>Máx.</th><th>Unidad / notas</th></tr></thead>
          <tbody>
            <tr><td>Cantidad de entradas</td><td>—</td><td>8</td><td>—</td><td>I0_0 … I0_7</td></tr>
            <tr><td>Tensión nominal</td><td>—</td><td>24</td><td>—</td><td>V DC</td></tr>
            <tr><td>Rango de tensión</td><td>0</td><td>24</td><td>28</td><td>V DC</td></tr>
            <tr><td>Tensión que garantiza L=0</td><td>0</td><td>—</td><td>2.5</td><td>V DC (<code>digitalRead() = LOW</code>)</td></tr>
            <tr><td>Tensión que garantiza L=1</td><td>4.0</td><td>24</td><td>27</td><td>V DC (<code>digitalRead() = HIGH</code>)</td></tr>
            <tr><td>Corriente de entrada a 24 V</td><td>—</td><td>4.06</td><td>—</td><td>mA por canal</td></tr>
            <tr><td>Impedancia de entrada</td><td>—</td><td>5.6</td><td>—</td><td>kΩ</td></tr>
            <tr><td>Retardo de hardware 0→1</td><td>—</td><td>0.28</td><td>—</td><td>ms (RC + optoacoplador)</td></tr>
            <tr><td>Retardo total con debounce</td><td>0.38</td><td>5.68</td><td>—</td><td>ms (debounce típico de 5 ms)</td></tr>
            <tr><td>Tipo de entrada</td><td colspan="4">Sinking, para sensores PNP/sourcing; común 1M a GND</td></tr>
            <tr><td>Longitud de cable</td><td colspan="4">≤ 100 m con cable apantallado de 24 AWG</td></tr>
            <tr><td>Protección</td><td colspan="4">Optoacoplador (aislamiento galvánico de la lógica)</td></tr>
          </tbody>
        </table>
      </section>
      <section>
        <h3>4. Salidas digitales (relé)</h3>
        <table>
          <thead><tr><th>Parámetro</th><th>Mín.</th><th>Típ.</th><th>Máx.</th><th>Notas</th></tr></thead>
          <tbody>
            <tr><td>Cantidad de salidas</td><td>—</td><td>8</td><td>—</td><td>Q0_0 … Q0_7</td></tr>
            <tr><td>Tipo de contacto</td><td>—</td><td>—</td><td>—</td><td>1 Form A (SPST-NO), contacto seco</td></tr>
            <tr><td>Tensión máxima (AC)</td><td>—</td><td>—</td><td>250</td><td>V AC</td></tr>
            <tr><td>Tensión máxima (DC)</td><td>—</td><td>—</td><td>30</td><td>V DC</td></tr>
            <tr><td>Corriente resistiva</td><td>—</td><td>—</td><td>5</td><td>A por canal (AC o DC)</td></tr>
            <tr><td>Corriente total simultánea</td><td>—</td><td>—</td><td>10</td><td>A (8 salidas, límite térmico de la PCB)</td></tr>
            <tr><td>Corriente inductiva (AC-15)</td><td>—</td><td>—</td><td>2</td><td>A con cos φ = 0.4</td></tr>
            <tr><td>Vida mecánica</td><td colspan="4">20 × 10⁶ operaciones sin carga</td></tr>
            <tr><td>Vida eléctrica</td><td colspan="4">100 000 operaciones a 5 A / 250 V AC resistiva</td></tr>
            <tr><td>Tiempo de actuación (ON)</td><td>—</td><td>5</td><td>10</td><td>ms</td></tr>
            <tr><td>Tiempo de liberación (OFF)</td><td>—</td><td>8</td><td>12</td><td>ms</td></tr>
            <tr><td>Frecuencia recomendada</td><td colspan="4">0.33 Hz resistiva · 0.1 Hz inductiva</td></tr>
          </tbody>
        </table>
      </section>
      <section>
        <h3>5. Alimentación</h3>
        <table>
          <thead><tr><th>Parámetro</th><th>Mín.</th><th>Típ.</th><th>Máx.</th><th>Unidad / notas</th></tr></thead>
          <tbody>
            <tr><td>Tensión nominal</td><td>—</td><td>24</td><td>—</td><td>V DC</td></tr>
            <tr><td>Rango admisible</td><td>16.8</td><td>—</td><td>28</td><td>V DC</td></tr>
            <tr><td>Ondulación máxima</td><td>—</td><td>—</td><td>1.2</td><td>Vpp (≤ 5 %)</td></tr>
            <tr><td>Consumo en reposo</td><td>—</td><td>59</td><td>—</td><td>mA (Wi-Fi apagado, sin carga)</td></tr>
            <tr><td>Consumo típico</td><td>—</td><td>96</td><td>—</td><td>mA (4 relés ON, Modbus RTU)</td></tr>
            <tr><td>Consumo máximo</td><td>—</td><td>141</td><td>—</td><td>mA (8 relés, Ethernet y Wi-Fi)</td></tr>
            <tr><td>Potencia disipada</td><td>—</td><td>—</td><td>3.4</td><td>W</td></tr>
            <tr><td>Protección de polaridad</td><td colspan="4">Sí, diodo en serie</td></tr>
            <tr><td>Protección de sobretensión</td><td colspan="4">Sí, varistor y fusible reseteable</td></tr>
            <tr><td>Fusible externo</td><td colspan="4">1–2 A de acción rápida (tipo F) en L+</td></tr>
          </tbody>
        </table>
      </section>
      <section>
        <h3>6. Comunicaciones e interfaces</h3>
        <table>
          <thead><tr><th>Interfaz</th><th>Componente</th><th>Características</th></tr></thead>
          <tbody>
            <tr><td>Ethernet *</td><td>WIZnet W5500</td><td>10/100BASE-T, RJ-45, DHCP o IP fija, TCP y UDP; 8 sockets por hardware</td></tr>
            <tr><td>RS-485</td><td>MAX13487</td><td>Half-duplex con dirección automática, polarización en la PCB, terminación de 120 Ω integrada</td></tr>
            <tr><td>Modbus RTU</td><td>JWPLC_ModbusRTU</td><td>Maestro y esclavo; FC01–FC06, FC15 y FC16; hasta 115.2 kbps; atención asíncrona</td></tr>
            <tr><td>Modbus TCP *</td><td>JWPLC_ModbusTCP</td><td>Servidor y cliente sobre Ethernet</td></tr>
            <tr><td>Wi-Fi</td><td>ESP32</td><td>802.11 b/g/n 2.4 GHz, hasta +20 dBm con antena exterior, DHCP o IP fija</td></tr>
            <tr><td>Bluetooth</td><td>ESP32</td><td>Bluetooth Classic 4.2 y BLE</td></tr>
            <tr><td>USB</td><td>CH340C</td><td>USB-C para programación y monitor serie</td></tr>
          </tbody>
        </table>
        <p class="iec-ds-note">* Solo en el formato JWPLC Basic.</p>
      </section>
      <section>
        <h3>7. Memoria, almacenamiento y periféricos</h3>
        <table>
          <thead><tr><th>Parámetro</th><th>Valor</th></tr></thead>
          <tbody>
            <tr><td>Flash interna</td><td>4 MB (módulo ESP32-WROOM-32E)</td></tr>
            <tr><td>SRAM interna</td><td>520 KB</td></tr>
            <tr><td>FRAM externa *</td><td>8 KB, 10¹⁴ ciclos, retención de 151 años a 65 °C</td></tr>
            <tr><td>microSD *</td><td>FAT32, validada hasta 32 GB</td></tr>
            <tr><td>Reloj de tiempo real</td><td>DS3232M, ±5 ppm (−40 a +85 °C), pila CR2032 con autonomía estimada &gt; 8 años</td></tr>
            <tr><td>Pantalla **</td><td>TFT IPS ST7789, 320 × 170 px, 1.9", SPI</td></tr>
            <tr><td>Botonera **</td><td>6 teclas: 4 de navegación, OK y ESC</td></tr>
            <tr><td>Buzzer **</td><td>Pitidos y melodías sin detener el programa (<code>JWPLC_Buzzer</code>)</td></tr>
            <tr><td>LED indicadores</td><td>RUN (verde), ERR (rojo), BUS y ETH</td></tr>
          </tbody>
        </table>
        <p class="iec-ds-note">* Solo en el formato JWPLC Basic. ** No incluido en el formato JWPLC I/O.</p>
      </section>
      <section>
        <h3>8. Condiciones ambientales y mecánicas</h3>
        <table>
          <thead><tr><th>Parámetro</th><th>Mín.</th><th>Típ.</th><th>Máx.</th><th>Notas</th></tr></thead>
          <tbody>
            <tr><td>Temperatura de operación</td><td>0</td><td>25</td><td>55</td><td>°C (pruebas internas; no certificado)</td></tr>
            <tr><td>Temperatura de almacenamiento</td><td>−20</td><td>—</td><td>+70</td><td>°C (estimado)</td></tr>
            <tr><td>Humedad relativa</td><td>10</td><td>—</td><td>90</td><td>%RH sin condensación</td></tr>
            <tr><td>Grado de protección</td><td colspan="4">IP20, para el interior de un tablero eléctrico</td></tr>
            <tr><td>Grado de contaminación</td><td colspan="4">2 (IEC 60664-1), objetivo de diseño</td></tr>
            <tr><td>Montaje</td><td colspan="4">Riel DIN de 35 mm, en posición horizontal</td></tr>
            <tr><td>Medidas (an × al × p)</td><td colspan="4">110 × 132 × 70 mm (127 mm de ancho con antena)</td></tr>
            <tr><td>Peso</td><td colspan="4">≈ 400 g sin cableado</td></tr>
            <tr><td>Espacio libre</td><td colspan="4">50 mm arriba y abajo</td></tr>
            <tr><td>Sección de conductor</td><td colspan="4">0.2–2.5 mm² (28–12 AWG), borneras enchufables</td></tr>
          </tbody>
        </table>
        <div class="iec-ds-callout">El rango de 0 a 55 °C sale de pruebas internas sobre prototipo y no es una especificación garantizada. Las certificaciones CE, FCC e IEC 61131-2 están en la hoja de ruta del producto. El módulo ESP32-WROOM-32E cuenta con precertificación de Espressif (FCC ID 2AC7Z-ESPWROOM32), aplicable solo al módulo de radio.</div>
      </section>
      <section>
        <h3>9. Asignación de bornes</h3>
        <table>
          <thead><tr><th>Bloque</th><th>Pin</th><th>Etiqueta</th><th>Función</th></tr></thead>
          <tbody>
            <tr><td>Alimentación</td><td>1</td><td>L+</td><td>24 V DC positivo</td></tr>
            <tr><td>Alimentación</td><td>2</td><td>M</td><td>0 V DC (masa)</td></tr>
            <tr><td>RS-485</td><td>1</td><td>GND</td><td>Masa de referencia</td></tr>
            <tr><td>RS-485</td><td>2</td><td>A (D+)</td><td>Línea diferencial positiva</td></tr>
            <tr><td>RS-485</td><td>3</td><td>B (D−)</td><td>Línea diferencial negativa</td></tr>
            <tr><td>RS-485</td><td>4</td><td>SHIELD</td><td>Blindaje del cable</td></tr>
            <tr><td>Entradas</td><td>1</td><td>1M</td><td>Común de sensores (GND)</td></tr>
            <tr><td>Entradas</td><td>2–9</td><td>I0.0–I0.7</td><td>Entradas de 24 V DC</td></tr>
          </tbody>
        </table>
        <p class="iec-ds-note">Salidas a relé: 16 terminales (COM y NO por canal), de Q0.0 COM / Q0.0 NO a Q0.7 COM / Q0.7 NO. Contacto seco independiente por canal; la fuente de la carga es externa.</p>
      </section>
      <section>
        <h3>10. Información de pedido</h3>
        <table>
          <thead><tr><th>Número de parte</th><th>Descripción</th><th>Contenido del paquete</th></tr></thead>
          <tbody>
            <tr><td>JWPLC-BASIC-R2</td><td>JWPLC Basic, formato completo</td><td>Equipo, borneras enchufables, antena Wi-Fi exterior, guía rápida impresa</td></tr>
            <tr><td>JWPLC-CORE-R2</td><td>JWPLC Core, sin Ethernet, FRAM ni microSD</td><td>Equipo, borneras enchufables, antena Wi-Fi exterior, guía rápida impresa</td></tr>
            <tr><td>JWPLC-IO-R2</td><td>JWPLC I/O, sin pantalla ni botonera</td><td>Equipo, borneras enchufables, antena Wi-Fi exterior, guía rápida impresa</td></tr>
          </tbody>
        </table>
      </section>
      <div class="iec-ds-callout"><strong>Cotizaciones, integraciones a medida y soporte técnico:</strong> jw-control.com · jw.control.peru@gmail.com · WhatsApp +51 918 449 114</div>
      <section>
        <h3>11. Registro de revisiones</h3>
        <table>
          <thead><tr><th>Revisión</th><th>Fecha</th><th>Descripción</th></tr></thead>
          <tbody>
            <tr><td>1.0</td><td>2026-08</td><td>Borrador inicial, separado del documento maestro.</td></tr>
            <tr><td>2.0</td><td>2026-10</td><td>Tres formatos: JWPLC Basic, JWPLC Core y JWPLC I/O, todos con reloj. Package v2.1.0-alpha.14: Ethernet con TCP y UDP, Modbus TCP servidor y cliente, buzzer y JWPLC HMI Designer. Contacto oficial actualizado.</td></tr>
          </tbody>
        </table>
      </section>
    </article>`;
  }

  function renderDoc(docEl) {
    if (S.doc === "pinout") {
      if (docEl.dataset.kind !== "pinout") {
        docEl.dataset.kind = "pinout";
        S.docZoom = 1;
        docEl.innerHTML = `<div class="iec-pinout-wrap"><img id="iec-pinout-img" src="assets/pinout-frente.svg" alt="JWPLC Basic: bornes, vista frontal" draggable="false"/></div>`;
      }
      const img = $("iec-pinout-img");
      const wrap = img?.parentElement;
      if (img && wrap) {
        wrap.style.height = "auto";
        img.style.width = `${Math.round(S.docZoom * 100)}%`;
        img.style.maxWidth = S.docZoom === 1 ? "940px" : "none";
        img.style.maxHeight = "none";
      }
    } else if (S.doc === "datasheet") {
      if (docEl.dataset.kind !== "datasheet") {
        docEl.dataset.kind = "datasheet";
        docEl.innerHTML = datasheetHtml();
      }
    }
  }

  /** ¿La hoja dibuja alguno de estos equipos (símbolo, bloque o borne)? */
  const sheetHas = (sh, devs) => (sh.elems ?? []).some((e) => devs.has(e.dev)) || (sh.blocks ?? []).some((b) => devs.has(b.dev)) || devs.has(sh.plc?.dev);
  /**
   * Elegir un equipo en la lista: se resaltan sus partes y se abre la hoja
   * donde está. Si ya se ve aquí, volver a elegirlo pasa a la siguiente hoja
   * donde aparece (un guardamotor tiene polos en potencia y su contacto 13-14
   * en mando).
   */
  function pickDevs(ids) {
    const want = new Set(ids ?? []);
    const again = S.pick && want.size && [...want].every((d) => S.pick.has(d)) && S.pick.size === want.size;
    S.pick = want.size ? want : null;
    const sheets = S.model?.sheets ?? [];
    if (S.pick && sheets.length && !S.doc) {
      const hits = sheets.map((sh, i) => (sheetHas(sh, want) ? i : -1)).filter((i) => i >= 0);
      if (hits.length) {
        const here = hits.includes(S.sheet);
        const next = !here ? hits[0] : again ? (hits.find((i) => i > S.sheet) ?? hits[0]) : S.sheet;
        if (next !== S.sheet) {
          S.sheet = next;
          S.vb = null;
        }
      }
    }
    draw();
  }

  function draw() {
    if (!S.shown) return;
    if (!running() && S.forceDev.size) S.forceDev.clear();
    const svg = $("iec-svg");
    const docEl = $("iec-doc");
    const tabs = $("iec-sheets");
    const m = S.model;
    const sheets = m?.sheets ?? [];
    for (const b of document.querySelectorAll("[data-folio-doc]")) {
      b.classList.toggle("active", (b.dataset.folioDoc || null) === (S.doc || null));
    }
    const tabsHtml = sheets.map((x, i) => `<button class="seg${i === S.sheet ? " active" : ""}${S.pick && sheetHas(x, S.pick) ? " has-pick" : ""}" data-sheet="${i}" title="${esc(x.title)}">${x.n} · ${esc(x.title)}</button>`).join("");
    if (tabs.dataset.html !== tabsHtml) {
      tabs.innerHTML = tabsHtml;
      tabs.dataset.html = tabsHtml;
    }
    const leg = document.querySelector(".iec-legend");
    const exp = document.querySelector(".iec-export");
    const hint = $("iec-doc-hint");
    if (S.doc) {
      $("iec-empty").hidden = true;
      svg.style.display = "none";
      tabs.hidden = true;
      if (leg) leg.hidden = true;
      if (exp) exp.hidden = true;
      if (hint) hint.hidden = S.doc !== "pinout";
      if (docEl) {
        docEl.hidden = false;
        renderDoc(docEl);
      }
      return;
    }
    if (docEl) docEl.hidden = true;
    if (hint) hint.hidden = true;
    tabs.hidden = !sheets.length;
    svg.style.display = "";
    if (leg) leg.hidden = false;
    if (exp) exp.hidden = false;
    if (!sheets.length) {
      svg.innerHTML = "";
      $("iec-empty").hidden = false;
      $("iec-empty").textContent = m?.error ? `No se pudo generar el esquema: ${m.error}` : S.loading ? "Generando el esquema…" : "Sin circuitos para dibujar: cablee una fuente con sus cargas en «A colores».";
      return;
    }
    $("iec-empty").hidden = true;
    S.sheet = Math.min(S.sheet, sheets.length - 1);
    const sh = sheets[S.sheet];
    svg.innerHTML = `<g id="iec-root">${drawSheet(sh)}${probes(sh)}</g>`;
    if (!S.vb || S.vb.sheet !== S.sheet) fit();
    else svg.setAttribute("viewBox", S.vb.box.join(" "));
  }

  /**
   * Modo Diagnóstico: con el multímetro abierto, cada borne del plano (y el
   * inicio de cada riel o barra) es un punto donde apoyar las puntas, como en
   * el tablero; las puntas puestas se dibujan encima.
   */
  function probes(sh) {
    const Dg = window.JwsimDiag;
    if (!Dg?.measuring?.()) return "";
    const Sc = window.JwsimScene;
    const pts = [];
    const add = (end, x, y) => {
      if (!end || (Sc?.terminalOf && !Sc.terminalOf(end))) return;
      pts.push({ end, x, y });
    };
    for (const e of sh.elems ?? []) {
      if (e.tTop) add(`${e.dev}.${e.tTop}`, e.x, e.y - SYM);
      if (e.tBot) add(`${e.dev}.${e.tBot}`, e.x, e.y + SYM);
    }
    for (const b of sh.blocks ?? []) {
      for (const p of b.poles ?? []) {
        if (p.tTop) add(`${b.dev}.${p.tTop}`, p.x, b.y);
        if (p.tBot && !/^motor/.test(b.kind)) add(`${b.dev}.${p.tBot}`, p.x, b.y + b.h);
      }
    }
    if (sh.rails) for (const r of [sh.rails.top, sh.rails.bot]) add(r.rep, sh.x0 - 10, r.y);
    for (const r of sh.bus ?? []) add(r.rep, sh.x0 - 10, r.y);
    const st = Dg.state();
    const at = new Map();
    for (const p of pts) if (!at.has(p.end)) at.set(p.end, p);
    let s = pts.map((p) => `<circle class="iec-probe" data-probe="${esc(p.end)}" cx="${p.x}" cy="${p.y}" r="4.5"><title>${esc(p.end)}</title></circle>`).join("");
    if (st.mode !== "A") {
      const vb = S.vb?.box ?? [0, 0, sh.w, sh.h];
      const pr = st.red && at.get(st.red);
      const pb = st.black && at.get(st.black);
      // Cada punta hacia su lado: nunca se cruzan.
      const redLeft = !pr || !pb || pr.x <= pb.x;
      for (const [p, cls, txt, left] of [[pr, "red", "+", redLeft], [pb, "black", "COM", !redLeft]]) {
        if (p) s += `<g transform="translate(${p.x} ${p.y})">${Dg.probeSvg(cls, txt, 0.8, p.y < vb[1] + vb[3] * 0.35, left)}</g>`;
      }
    } else if (st.wire != null) {
      const w = window.JwsimScene?.specForView?.()?.wiring?.[st.wire];
      const p = w && (at.get(w.from) ?? at.get(w.to));
      if (p) s += `<g class="diag-clamp" transform="translate(${p.x} ${p.y})"><circle r="10"/><text y="-15" style="font-size:11px">A</text></g>`;
    }
    return `<g class="iec-probes">${s}</g>`;
  }

  function fit() {
    if (S.doc === "pinout") {
      S.docZoom = 1;
      const docEl = $("iec-doc");
      if (docEl) {
        docEl.scrollTo?.(0, 0);
        renderDoc(docEl);
      }
      return;
    }
    if (S.doc === "datasheet") {
      $("iec-doc")?.scrollTo?.(0, 0);
      return;
    }
    const sh = S.model?.sheets[S.sheet];
    if (!sh) return;
    // La barra de hojas va en su propia franja (CSS): la hoja entera, con margen.
    S.vb = { sheet: S.sheet, box: [-10, -10, sh.w + 20, sh.h + 20] };
    $("iec-svg").setAttribute("viewBox", S.vb.box.join(" "));
  }

  function goto(at, pt) {
    // «4-C3» (hoja-FilaColumna); también acepta el formato viejo «4.3».
    const m = /^(\d+)-([A-Z])(\d+)$/.exec(String(at)) ?? /^(\d+)\.(\d+)$/.exec(String(at));
    if (!m) return;
    const n = Number(m[1]);
    const row = m.length === 4 ? m[2].charCodeAt(0) - 64 : 0;
    const col = Number(m[m.length - 1]);
    const i = S.model.sheets.findIndex((s) => s.n === n);
    if (i < 0) return;
    S.doc = null;
    S.sheet = i;
    S.vb = null;
    const p = /^(-?\d+),(-?\d+)$/.exec(String(pt ?? ""));
    S.flash = { sheet: n, col, row, pt: p ? [Number(p[1]), Number(p[2])] : null };
    draw();
    clearTimeout(S.flashT);
    // Con punto exacto la marca dura más: hay que encontrarla con la vista.
    S.flashT = setTimeout(
      () => {
        S.flash = null;
        draw();
      },
      p ? 2600 : 1400,
    );
  }

  async function load() {
    const sp = spec();
    const key = JSON.stringify({ d: sp.devices.map(({ id, type, version, params, mount }) => ({ id, type, version, params, mount })), w: sp.wiring.map((w) => [w.from, w.to, w.color, w.seccion]), t: title(), b: sp.bom ?? null, p: sp.plant3d?.panel ?? null, l: S.listVer ?? 0 });
    if (key === S.key && S.model) return draw();
    S.key = key;
    const ticket = (S.loading = {});
    draw();
    const m = await window.jwsim.sceneIec(sp, title(), panelLayout(sp));
    if (S.loading !== ticket) return;
    S.loading = null;
    S.model = m;
    S.vb = null;
    // Recién cableado (laboratorio, cable banana en 3D): se abre la hoja donde quedó.
    // Del cable más reciente al más viejo: el primero que ya cierra un circuito
    // (un cable suelto todavía no se dibuja).
    if (S.focusDevs?.length) {
      for (const ids of [...S.focusDevs].reverse()) {
        const want = new Set(ids);
        const i = (m.sheets ?? []).findIndex((s) => (s.elems ?? []).some((e) => want.has(e.dev)));
        if (i >= 0) {
          S.sheet = i;
          S.doc = null;
          break;
        }
      }
      S.focusDevs = null;
    }
    draw();
  }

  // ---------- PDF: todas las hojas en reposo (sin el estado en vivo).
  function printCss() {
    let css = "";
    for (const ss of document.styleSheets) {
      let rules;
      try {
        rules = ss.cssRules;
      } catch {
        continue;
      }
      for (const r of rules) if (/\.iec-/.test(r.selectorText ?? r.cssText.split("{")[0])) css += r.cssText;
    }
    return css;
  }
  async function exportPdf() {
    if (!S.model?.sheets.length) return null;
    const keep = { snap: S.snap, flash: S.flash };
    S.snap = null;
    S.flash = null;
    let pages;
    try {
      pages = S.model.sheets.map((sh) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${sh.w} ${sh.h}" preserveAspectRatio="xMidYMid meet" font-family="Segoe UI, Arial, sans-serif">${drawSheet(sh)}</svg>`);
    } finally {
      Object.assign(S, keep);
    }
    const name = (S.model.title || "esquema").replace(/[\\/:*?"<>|]+/g, "_");
    const btn = $("iec-pdf");
    btn.disabled = true;
    try {
      return await window.jwsim.iecPdf(pages, printCss(), name, $("iec-size").value);
    } finally {
      btn.disabled = false;
    }
  }

  // ---------- edición: lo que se hace en el plano cambia la escena (scene.js editCircuit)
  const NEW = [
    { label: "Pulsador NA", type: "jwsim/pushbutton-no", io: ["13", "14"] },
    { label: "Pulsador NC", type: "jwsim/pushbutton-nc", io: ["11", "12"] },
    { label: "Final de carrera NA", type: "jwsim/limit-switch", io: ["13", "14"] },
    { label: "Final de carrera NC", type: "jwsim/limit-switch", io: ["21", "22"] },
  ];
  const RUNGS = [
    { label: "Pulsador NA + piloto", chain: [NEW[0], { type: "jwsim/lamp", io: ["X1", "X2"] }] },
    { label: "Pulsador NA + contactor", chain: [NEW[0], { type: "jwsim/contactor", io: ["A1", "A2"] }] },
    { label: "Piloto", chain: [{ type: "jwsim/lamp", io: ["X1", "X2"] }] },
  ];
  function contactChoices() {
    const own = (S.model?.free ?? []).map((f) => ({ label: `Contacto ${f.nc ? "NC" : "NA"} ${f.cid} de -${f.dev}`, dev: f.dev, io: [f.a, f.b] }));
    return [...NEW, ...own];
  }
  function closeEdit() {
    S.edit = null;
    const box = $("iec-edit");
    if (box) {
      box.hidden = true;
      box.classList.remove("iec-edit-wide");
    }
    draw();
  }
  function openEdit(what, ev) {
    if (window.JwsimScene?.isRunning?.()) return;
    const sh = S.model.sheets[S.sheet];
    const box = $("iec-edit");
    const view = $("iec-view").getBoundingClientRect();
    let html = "";
    const btns = (list, act) => list.map((c, i) => `<button data-act="${act}" data-i="${i}">${esc(c.label)}</button>`).join("");
    if (what.rail) {
      if (sh.kind !== "control" || sh.srcKind !== "DC") return;
      S.edit = { sheet: sh.n, rail: true };
      html = `<div class="iec-edit-h">Columna nueva desde ${esc(sh.rails.top.label)}</div>${btns(RUNGS, "rung")}`;
    } else {
      const e = sh.elems.find((x) => x.key === what.key);
      if (!e) return;
      S.edit = { sheet: sh.n, key: e.key, e };
      const isC = e.kind === "contact";
      const plcLoad = e.kind === "plcin" || e.kind === "plcpower";
      html =
        `<div class="iec-edit-h">${esc(e.label)} ${esc(e.io ?? e.cid)}</div>` +
        `<div class="iec-edit-s">En serie, arriba</div>${btns(contactChoices(), "series")}` +
        (plcLoad ? "" : `<div class="iec-edit-s">En paralelo</div>${btns(contactChoices(), "parallel")}`) +
        (isC && e.act !== "plc" ? `<div class="iec-edit-s">Quitar</div><button data-act="bridge" class="danger">Quitar este contacto (se unen sus lados)</button>` : "") +
        (!isC && !plcLoad ? `<div class="iec-edit-s">Quitar</div><button data-act="cut" class="danger">Quitar esta carga del circuito</button>` : "");
    }
    box.innerHTML = html + `<div class="iec-edit-foot">Cambia la escena · Ctrl+Z deshace</div>`;
    box.hidden = false;
    const x = Math.min(ev.clientX - view.left + 12, view.width - 250);
    const y = Math.min(ev.clientY - view.top + 12, view.height - box.offsetHeight - 10);
    box.style.left = `${Math.max(8, x)}px`;
    box.style.top = `${Math.max(48, y)}px`;
    draw();
  }
  // ---- Lista de materiales: precio unitario de una fila. Se guarda en el
  // proyecto y, si se marca, también en la lista de precios del usuario
  // (un JSON que se reutiliza entre proyectos). Con internet se puede buscar
  // en una tienda en línea y tomar su precio (queda la tienda y la fecha).
  function panelLayout(sp) {
    try {
      return window.Jwsim3D?.panelLayout?.(sp) ?? null;
    } catch {
      return null;
    }
  }
  const today = () => new Date().toISOString().slice(0, 10);
  function openPrice(ds, ev) {
    const box = $("iec-edit");
    const view = $("iec-view").getBoundingClientRect();
    S.edit = { sheet: S.model.sheets[S.sheet].n, bom: ds.bom, desc: ds.desc };
    S.found = [];
    box.innerHTML =
      `<div class="iec-edit-h">${esc(ds.desc)}</div>` +
      `<label class="iec-price-l">Precio unitario S/ (IGV incluido)<input id="iec-pr-price" class="iec-borne-in" inputmode="decimal" value="${esc(ds.value ?? "")}"></label>` +
      `<label class="iec-price-l">Marca / código<input id="iec-pr-brand" class="iec-borne-in" value="${esc(ds.brand ?? "")}"></label>` +
      `<label class="iec-price-l">Tienda<input id="iec-pr-store" class="iec-borne-in" value="${esc(ds.store ?? "")}"></label>` +
      `<label class="iec-price-l">Fecha<input id="iec-pr-date" class="iec-borne-in" type="date" value="${esc(ds.date || today())}"></label>` +
      `<input id="iec-pr-url" type="hidden" value="${esc(ds.url ?? "")}">` +
      `<label class="iec-price-chk"><input id="iec-pr-list" type="checkbox" checked> Guardar también en la lista de precios</label>` +
      `<button data-act="price-ok">Guardar</button>` +
      `<button data-act="price-clear" class="danger">Quitar el precio del proyecto</button>` +
      `<div class="iec-edit-s">Buscar en tienda en línea</div>` +
      `<input id="iec-pr-q" class="iec-borne-in" placeholder="código o descripción" value="${esc(searchText(ds.desc))}">` +
      `<button data-act="price-search">Buscar en SyZ Cominsa</button>` +
      `<div id="iec-pr-res" class="iec-price-res"></div>` +
      `<div class="iec-edit-s">Lista de precios: <span id="iec-pr-path" class="muted">…</span></div>` +
      `<button data-act="price-choose">Elegir lista…</button><button data-act="price-new">Nueva lista…</button>` +
      `<div class="iec-edit-foot">Precio de tienda = referencia de mercado; confirmar stock y precio antes de comprar.</div>`;
    box.classList.add("iec-edit-wide");
    box.hidden = false;
    box.style.left = `${Math.max(8, Math.min(ev.clientX - view.left + 12, view.width - 330))}px`;
    box.style.top = `${Math.max(48, Math.min(ev.clientY - view.top - 120, view.height - 520))}px`;
    const inp = $("iec-pr-price");
    inp.focus();
    inp.select();
    for (const el of box.querySelectorAll("input")) {
      el.addEventListener("keydown", (k) => {
        if (k.key === "Enter") priceAct(el.id === "iec-pr-q" ? "search" : "ok", {});
        else if (k.key === "Escape") closeEdit();
        k.stopPropagation();
      });
    }
    window.jwsim.bomList?.().then((l) => {
      const el = $("iec-pr-path");
      if (el) el.textContent = l?.path ? l.path.split(/[\\/]/).pop() : "ninguna";
      if (el && l?.path) el.title = l.path;
    });
  }
  /** Texto de búsqueda a partir de la descripción: lo que suele estar en el título de la tienda. */
  function searchText(desc) {
    const d = String(desc ?? "");
    const m = /(\d+(?:[.,]\d+)?)\s*-\s*(\d+(?:[.,]\d+)?)\s*A/.exec(d);
    if (/^Guardamotor/.test(d) && m) return `guardamotor ${m[1]}-${m[2]}A`;
    if (/^Contactor/.test(d)) return "contactor 9A 220";
    if (/^Interruptor termomagnético/.test(d)) return d.replace(/Interruptor termomagnético (\S+) ([BCD])(\d+) A.*/, "termomagnético $1 $3A curva $2");
    if (/^Interruptor diferencial/.test(d)) return d.replace(/Interruptor diferencial (\S+) (\d+) A (\d+) mA.*/, "diferencial $1 $2A $3mA");
    if (/^Piloto/.test(d)) return d.replace(/Piloto LED Ø22 mm (\S+) (\d+)VAC/, "piloto $1 $2");
    if (/^Selector 3/.test(d)) return "selector 3 posiciones 22mm";
    if (/^Zumbador/.test(d)) return "zumbador 24V";
    if (/^Fuente/.test(d)) return "fuente 24V";
    if (/^Relé temporizador/.test(d)) return "temporizador";
    if (/^Cable flexible/.test(d)) return d.replace(/Cable flexible ([\d,]+) mm² (\S+).*/, "cable $1mm2 $2").replace(",", ".");
    if (/^Borne de paso/.test(d)) return "borne 2.5";
    if (/^Canaleta/.test(d)) return "canaleta 60";
    if (/^Riel DIN/.test(d)) return "riel din";
    if (/^Gabinete/.test(d)) return "tablero mural";
    if (/^Prensaestopa/.test(d)) return "prensa estopa";
    return d.split(",")[0];
  }
  async function priceAct(act, ds) {
    const ed = S.edit;
    if (!ed?.bom) return;
    const v = (id) => String($(id)?.value ?? "").trim();
    if (act === "ok" || act === "pick") {
      if (act === "pick") {
        const f = S.found[Number(ds.i)];
        if (!f) return;
        $("iec-pr-price").value = String(f.price);
        $("iec-pr-brand").value = `${f.brand} ${f.title.split(" ")[0]}`.trim();
        $("iec-pr-store").value = f.store;
        $("iec-pr-date").value = today();
        $("iec-pr-url").value = f.url;
        return;
      }
      const price = Number(v("iec-pr-price").replace(",", "."));
      if (!Number.isFinite(price) || price < 0) return $("iec-pr-price").focus();
      const entry = { price, brand: v("iec-pr-brand") || undefined, store: v("iec-pr-store") || undefined, date: v("iec-pr-date") || today(), url: v("iec-pr-url") || undefined, status: "reportado", desc: ed.desc };
      for (const k of Object.keys(entry)) if (entry[k] === undefined) delete entry[k];
      if ($("iec-pr-list")?.checked) {
        const r = await window.jwsim.bomSave?.(ed.bom, entry);
        if (r?.error) return showPathMsg(r.error);
        S.listVer = (S.listVer ?? 0) + 1;
      }
      window.JwsimScene?.setBomPrice?.(ed.bom, entry);
      closeEdit();
      return;
    }
    if (act === "clear") {
      window.JwsimScene?.setBomPrice?.(ed.bom, null);
      closeEdit();
      return;
    }
    if (act === "choose" || act === "new") {
      const l = await window.jwsim.bomChoose?.(act === "new");
      if (!l) return;
      S.listVer = (S.listVer ?? 0) + 1;
      showPathMsg(l.path.split(/[\\/]/).pop());
      S.key = "";
      load();
      return;
    }
    if (act === "search") {
      const res = $("iec-pr-res");
      res.textContent = "Buscando…";
      const r = await window.jwsim.bomSearch?.(v("iec-pr-q"));
      S.found = r?.results ?? [];
      if (r?.error) return (res.textContent = `Sin conexión con la tienda (${r.error})`);
      if (!S.found.length) return (res.textContent = "Sin resultados: pruebe con el código del fabricante.");
      res.innerHTML = S.found.map((f, i) => `<button data-act="price-pick" data-i="${i}" title="${esc(f.url)}"><b>S/ ${f.price.toFixed(2)}</b> ${f.available ? "" : "<span class='muted'>(sin stock)</span> "}${esc(f.title)}</button>`).join("");
    }
  }
  function showPathMsg(t) {
    const el = $("iec-pr-path");
    if (el) el.textContent = t;
  }

  // Borne de un canal del PLC (hoja de bornes): se guarda en el equipo.
  function openBorne(ds, ev) {
    if (window.JwsimScene?.isRunning?.()) return;
    const box = $("iec-edit");
    const view = $("iec-view").getBoundingClientRect();
    S.edit = { sheet: S.model.sheets[S.sheet].n, borne: ds.borne, dev: ds.dev };
    box.innerHTML =
      `<div class="iec-edit-h">Borne de -${esc(ds.dev)} ${esc(ds.borne.replace("_", "."))}</div>` +
      `<input id="iec-borne-in" class="iec-borne-in" maxlength="16" placeholder="p. ej. XI:00" value="${esc(ds.value ?? "")}">` +
      `<button data-act="borne-ok">Guardar</button><button data-act="borne-auto">Usar el propuesto</button>` +
      `<div class="iec-edit-foot">Se guarda en el proyecto · Ctrl+Z deshace</div>`;
    box.hidden = false;
    box.style.left = `${Math.max(8, Math.min(ev.clientX - view.left + 12, view.width - 250))}px`;
    box.style.top = `${Math.max(48, Math.min(ev.clientY - view.top + 12, view.height - 160))}px`;
    const inp = $("iec-borne-in");
    inp.focus();
    inp.select();
    inp.addEventListener("keydown", (k) => {
      if (k.key === "Enter") saveBorne(inp.value);
      else if (k.key === "Escape") closeEdit();
      k.stopPropagation();
    });
  }
  function saveBorne(value) {
    const ed = S.edit;
    if (!ed?.borne) return;
    const dev = (spec().devices ?? []).find((d) => d.id === ed.dev);
    const cur = { ...(dev?.params?.bornes ?? {}) };
    const v = value == null ? "" : String(value).trim();
    if (v) cur[ed.borne] = v;
    else delete cur[ed.borne];
    window.JwsimScene?.setDeviceParam?.(ed.dev, "bornes", Object.keys(cur).length ? cur : undefined);
    closeEdit();
  }

  function doEdit(act, i) {
    const sh = S.model.sheets[S.sheet];
    const ed = S.edit;
    if (!ed) return;
    const api = window.JwsimScene;
    let r;
    if (act === "rung") {
      const k = RUNGS[i];
      r = api.editCircuit({ kind: "rung", pos: sh.rails.top.rep, neg: sh.rails.bot.rep, chain: k.chain.map((c) => ({ type: c.type, dev: c.dev, io: c.io })) });
    } else {
      const e = ed.e;
      const top = `${e.dev}.${e.tTop}`;
      const bot = `${e.dev}.${e.tBot}`;
      const c = contactChoices()[i];
      if (act === "series") r = api.editCircuit({ kind: "series", before: top, type: c.type, dev: c.dev, io: c.io });
      else if (act === "parallel") r = api.editCircuit({ kind: "parallel", top, bot, type: c.type, dev: c.dev, io: c.io });
      else r = api.editCircuit({ kind: act, top, bot });
    }
    if (r?.error) console.warn(r.error);
    closeEdit();
    return r;
  }

  function setup() {
    const svg = $("iec-svg");
    if (!svg || svg.dataset.ready) return;
    svg.dataset.ready = "1";
    svg.addEventListener(
      "wheel",
      (e) => {
        if (!S.vb) return;
        e.preventDefault();
        const r = svg.getBoundingClientRect();
        const [x, y, w, h] = S.vb.box;
        const k = e.deltaY < 0 ? 1 / 1.15 : 1.15;
        const sx = Math.max(w / r.width, h / r.height);
        const ox = x + (e.clientX - r.left - (r.width - w / sx) / 2) * sx;
        const oy = y + (e.clientY - r.top - (r.height - h / sx) / 2) * sx;
        S.vb.box = [ox - (ox - x) * k, oy - (oy - y) * k, w * k, h * k];
        svg.setAttribute("viewBox", S.vb.box.join(" "));
      },
      { passive: false },
    );
    svg.addEventListener("pointerdown", (e) => {
      const g = e.target.closest?.("[data-goto]");
      if (g) return goto(g.dataset.goto, g.dataset.pt);
      const el = e.button === 0 && running() ? e.target.closest?.(".iec-el[data-dev]") : null;
      const a = el && !S.forceDev.has(el.dataset.dev) ? actionOf(el.dataset.dev) : null;
      if (a) {
        e.stopPropagation();
        const dev = el.dataset.dev;
        const Sc = window.JwsimScene;
        if (a.kind === "momentary") {
          actDev(dev, a, true);
          S.press = { dev, a };
          svg.setPointerCapture(e.pointerId);
        } else if (a.kind === "toggle") actDev(dev, a, !Sc.actionState(dev, a.id));
        else if (a.options?.length) {
          const opts = a.options.map(Number);
          actDev(dev, a, opts[(opts.indexOf(Number(Sc.actionState(dev, a.id) ?? opts[0])) + 1) % opts.length]);
        }
        return;
      }
      // Solo el botón izquierdo arrastra: con el derecho, la captura del
      // puntero se llevaría el clic del menú de forzar.
      if (!S.vb || e.button !== 0) return;
      S.drag = { x: e.clientX, y: e.clientY, box: [...S.vb.box], target: e.target, moved: false };
      svg.setPointerCapture(e.pointerId);
    });
    // Clic sin arrastrar: sobre un elemento o sobre el riel +, el menú de edición.
    const release = () => {
      if (!S.press) return;
      actDev(S.press.dev, S.press.a, false);
      S.press = null;
    };
    svg.addEventListener("pointercancel", release);
    svg.addEventListener("contextmenu", (e) => {
      if (!running()) return;
      const el = e.target.closest?.(".iec-el[data-key]");
      if (!el) return;
      e.preventDefault();
      openForce(el.dataset.key, e);
    });
    svg.addEventListener("pointerup", (e) => {
      if (S.press) return release();
      // El botón derecho es del menú de forzar (contextmenu), no del de edición.
      if (e.button !== 0) return;
      const d = S.drag;
      if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return;
      const pr = d.target.closest?.("[data-probe]");
      if (pr) {
        window.JwsimDiag?.probe?.(pr.dataset.probe);
        return draw();
      }
      const el = d.target.closest?.(".iec-el[data-key]");
      const rail = d.target.closest?.("[data-rail]");
      const borne = d.target.closest?.("[data-borne]");
      const bom = d.target.closest?.("[data-bom]");
      if (bom) openPrice(bom.dataset, e);
      else if (borne) openBorne(borne.dataset, e);
      else if (el) openEdit({ key: el.dataset.key }, e);
      else if (rail) openEdit({ rail: rail.dataset.rail }, e);
      else closeEdit();
    });
    svg.addEventListener("pointermove", (e) => {
      if (!S.drag) return;
      const r = svg.getBoundingClientRect();
      const [x, y, w, h] = S.drag.box;
      const sx = Math.max(w / r.width, h / r.height);
      S.vb.box = [x - (e.clientX - S.drag.x) * sx, y - (e.clientY - S.drag.y) * sx, w, h];
      svg.setAttribute("viewBox", S.vb.box.join(" "));
    });
    const end = () => (S.drag = null);
    svg.addEventListener("pointerup", end);
    svg.addEventListener("pointercancel", end);
    $("iec-fit")?.addEventListener("click", fit);
    $("iec-pdf")?.addEventListener("click", () => exportPdf());
    const col = $("iec-colors");
    if (col) {
      try {
        const v = localStorage.getItem("jwsim.iec.colors");
        if (v === "mono" || v === "iec") col.value = v;
      } catch {}
      S.colors = col.value;
      col.addEventListener("change", () => {
        S.colors = col.value;
        try {
          localStorage.setItem("jwsim.iec.colors", S.colors);
        } catch {}
        draw();
      });
    }
    $("iec-edit")?.addEventListener("click", (e) => {
      const b = e.target.closest("[data-act]");
      if (!b) return;
      if (b.dataset.act.startsWith("force-")) return doForce(b.dataset.act === "force-x" ? null : Number(b.dataset.act.slice(6)));
      if (b.dataset.act === "borne-ok") return saveBorne($("iec-borne-in")?.value);
      if (b.dataset.act === "borne-auto") return saveBorne("");
      if (b.dataset.act.startsWith("price-")) return priceAct(b.dataset.act.slice(6), b.dataset);
      doEdit(b.dataset.act, Number(b.dataset.i ?? 0));
    });
    window.addEventListener("keydown", (e) => e.key === "Escape" && S.edit && closeEdit());
    $("iec-doc")?.addEventListener(
      "wheel",
      (e) => {
        if (S.doc !== "pinout" || !e.ctrlKey) return;
        e.preventDefault();
        const docEl = $("iec-doc");
        const prevW = docEl.scrollWidth || 1;
        const prevH = docEl.scrollHeight || 1;
        const rx = (docEl.scrollLeft + e.clientX - docEl.getBoundingClientRect().left) / prevW;
        const ry = (docEl.scrollTop + e.clientY - docEl.getBoundingClientRect().top) / prevH;
        S.docZoom = Math.max(0.5, Math.min(4, S.docZoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
        renderDoc(docEl);
        docEl.scrollLeft = rx * docEl.scrollWidth - (e.clientX - docEl.getBoundingClientRect().left);
        docEl.scrollTop = ry * docEl.scrollHeight - (e.clientY - docEl.getBoundingClientRect().top);
      },
      { passive: false },
    );
    document.addEventListener("click", (e) => {
      const b = e.target.closest?.("[data-folio-doc]");
      if (!b) return;
      S.doc = b.dataset.folioDoc || null;
      draw();
    });
    $("iec-sheets")?.addEventListener("click", (e) => {
      const b = e.target.closest("[data-sheet]");
      if (!b) return;
      S.doc = null;
      S.sheet = Number(b.dataset.sheet);
      S.vb = null;
      draw();
    });
    window.addEventListener("keydown", (e) => {
      if (!S.shown || e.target.closest?.("input, textarea, .monaco-editor")) return;
      if (e.key === "PageDown" || e.key === "PageUp") {
        const n = S.model?.sheets.length ?? 0;
        if (!n) return;
        S.sheet = (S.sheet + (e.key === "PageDown" ? 1 : n - 1)) % n;
        S.vb = null;
        draw();
        e.preventDefault();
      }
    });
  }

  window.JwsimIec = {
    available: has,
    show(on) {
      setup();
      S.shown = !!on;
      $("iec-view").hidden = !on;
      if (on) {
        document.body.dataset.schem = "iec";
        load();
      }
    },
    shown: () => S.shown,
    /** Resalta en el plano los equipos elegidos en la lista de componentes. */
    pick(ids) {
      if (!S.shown) {
        S.pick = ids?.length ? new Set(ids) : null;
        return;
      }
      pickDevs(ids);
    },
    /** La próxima vez que se genere, abre la hoja donde están estos equipos. */
    focusDevs(ids) {
      if (!ids?.length) return;
      S.focusDevs = [...(S.focusDevs ?? []), [...ids]].slice(-12);
    },
    onSnapshot(snap) {
      S.snap = snap;
      if (!S.shown) return;
      // Editando (sin simular) el circuito pudo cambiar: se regenera si hace falta.
      if (!window.JwsimScene?.isRunning?.()) load();
      else if (S.model) draw();
    },
    /** Vuelve a generar las hojas quedándose en la misma (precios, lista de precios). */
    refresh() {
      S.key = "";
      if (S.shown) load();
    },
    onSpec() {
      S.key = "";
      S.doc = null;
      S.sheet = 0;
      if (S.shown) load();
      window.JwsimTabs?.refreshSchem?.();
    },
    // Para las pruebas.
    debug: () => ({
      shown: S.shown,
      sheets: (S.model?.sheets ?? []).map((s) => ({ n: s.n, title: s.title, kind: s.kind, elems: s.elems.length, blocks: s.blocks.length, devs: [...new Set(s.elems.map((e) => e.dev))] })),
      sheet: S.sheet,
      on: document.querySelectorAll("#iec-root .iec-w.on").length,
      error: S.model?.error ?? null,
      // Celdas «Borne» de la hoja de bornes (E/S → texto).
      bornes: Object.fromEntries((S.model?.sheets.at(-1)?.tables ?? []).flatMap((t) => t.rows.filter((r) => r.edit).map((r) => [r.cells[0], r.cells[1]]))),
    }),
    goto,
    exportPdf,
    // Para las pruebas: abre el menú de un elemento (o del riel) y aplica una opción.
    edit: (what, act, i = 0) => {
      const r = $("iec-view").getBoundingClientRect();
      openEdit(what, { clientX: r.left + 200, clientY: r.top + 200 });
      return S.edit ? doEdit(act, i) : { error: "sin menú" };
    },
    // Para las pruebas: escribe el borne de un canal como lo haría el usuario.
    borne: (dev, ch, value) => {
      S.edit = { borne: ch, dev };
      saveBorne(value);
    },
    elems: () => (S.model?.sheets[S.sheet]?.elems ?? []).map((e) => ({ key: e.key, dev: e.dev, cid: e.cid, kind: e.kind, col: e.col })),
    free: () => S.model?.free ?? [],
    sheet: (i) => {
      S.sheet = i;
      S.vb = null;
      draw();
    },
  };
})();
