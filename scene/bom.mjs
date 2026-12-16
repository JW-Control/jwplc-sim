// Lista de materiales del tablero, generada de la escena: equipos agrupados
// por modelo (mismo tipo y parámetros que cambian la pieza que se compra),
// accesorios que se deducen del armado (bornes, puentes, riel, canaleta,
// gabinete) y conductores por sección y color, con su largo estimado.
//
// Los precios no viven aquí: cada fila tiene una clave estable (`key`) y el
// precio se busca primero en el proyecto (scene.bom.prices) y luego en la
// lista de precios que el usuario elija (un JSON fuera del proyecto, que se
// reutiliza entre proyectos). Los precios se guardan como se ven en la tienda,
// con IGV incluido; los totales separan el monto sin IGV y el IGV.

export const IGV = 0.18;

const base = (t) => String(t ?? "").split("/").pop();
const num = (v) => (v == null || v === "" ? NaN : Number(String(v).replace(",", ".")));

// Equipos que no se compran para el tablero: fuentes de la red, cargas de
// campo (motores, válvulas, sensores) y plantas simuladas.
const NOT_PANEL = /^(power-230vac|power-3ph|power-1ph|motor|motor-1ph|motor-3ph|motor-2v|water-valve|float-switch|pressure-switch|thermostat|limit-switch|sensor-.*|pt100.*|ph-rs485|chlorine-rs485|pressure-rs485|level-electrodes|usb-pc|pc-modbus-tcp|lift|fermentador|tank|signal-source)$/;

/** Parámetros que distinguen la pieza (los demás son ajustes o rótulos). */
const PART_PARAMS = {
  breaker: ["poles", "In", "curve"],
  rcd: ["In", "idn"],
  "motor-protector": ["range"],
  contactor: ["coil", "aux"],
  relay: ["coil"],
  "relay-4": ["coil"],
  "timer-relay": ["coil", "model"],
  "timer-cyclic": [],
  buzzer: ["rating"],
  "power-24vdc": ["model"],
  lamp: ["model", "rating", "color"],
  "pushbutton-lit": ["rating", "color"],
  "selector-2": ["spring"],
  "selector-3": ["spring"],
  "selector-key": [],
  "jwplc-basic": ["frente"],
  feedthrough: ["color"],
};

/** Descripción de compra de un equipo, en el idioma de un pedido. */
function describe(t, p, name) {
  switch (t) {
    case "breaker":
      return `Interruptor termomagnético ${p.poles ?? "1P"} ${p.curve ?? "C"}${p.In ?? 6} A, riel DIN`;
    case "rcd":
      return `Interruptor diferencial 2P ${p.In ?? 25} A ${p.idn ?? 30} mA, riel DIN`;
    case "motor-protector":
      return `Guardamotor 3P regulable ${p.range ?? ""}`.trim();
    case "contactor":
      return `Contactor 3P 9 A AC-3, bobina ${p.coil ?? ""}, auxiliar ${p.aux === "01" ? "1NC" : "1NA"}`;
    case "timer-relay":
      return `Relé temporizador riel DIN, 2 conmutados, alim. ${p.coil ?? ""}`;
    case "timer-cyclic":
      return "Temporizador cíclico asimétrico riel DIN, 2 conmutados, 24–240 VAC/DC, 0,1 s a 100 d";
    case "power-24vdc":
      return `Fuente de alimentación 24 VDC riel DIN${p.model ? ` (ref. ${p.model})` : ""}`;
    case "jwplc-basic":
      return p.frente && !/^JWPLC Basic/.test(p.frente) ? `Controlador ${p.frente}` : "Controlador JWPLC Basic";
    case "lamp":
      return `Piloto LED Ø22 mm ${p.color ?? ""} ${p.rating ?? ""}`.replace(/\s+/g, " ").trim();
    case "pushbutton-lit":
      return `Pulsador luminoso Ø22 mm ${p.color ?? ""} ${p.rating ?? ""}`.replace(/\s+/g, " ").trim();
    case "buzzer":
      return `Zumbador Ø22 mm ${p.rating === "230VAC" ? "230 VAC" : "24 VDC"}`;
    case "selector-3":
      return `Selector 3 posiciones${p.spring ? " con retorno" : " fijas"} Ø22 mm, 2NA`;
    case "selector-2":
      return `Selector 2 posiciones${p.spring ? " con retorno" : " fijas"} Ø22 mm`;
    case "selector-key":
      return "Selector de llave 2 posiciones Ø22 mm";
    case "pushbutton-no":
      return "Pulsador rasante Ø22 mm 1NA";
    case "pushbutton-nc":
      return "Pulsador rasante Ø22 mm 1NC";
    case "emergency-stop":
      return "Parada de emergencia hongo Ø40 mm, enclavamiento, 1NC";
    case "earth-bar":
      return "Barra de tierra (PE) con bornes";
    default:
      return name || t;
  }
}

const CAT_ORDER = ["Protección", "Maniobra", "Control", "Mando y señalización", "Bornes", "Gabinete y montaje", "Conductores"];
const CAT = {
  breaker: "Protección",
  rcd: "Protección",
  "motor-protector": "Protección",
  contactor: "Maniobra",
  relay: "Maniobra",
  "relay-4": "Maniobra",
  "timer-relay": "Maniobra",
  "timer-cyclic": "Maniobra",
  "power-24vdc": "Control",
  "jwplc-basic": "Control",
  "earth-bar": "Bornes",
};
const catOf = (t) => CAT[t] ?? (/^(lamp|buzzer|selector|pushbutton|emergency)/.test(t) ? "Mando y señalización" : "Control");

/** Sección del conductor por su color (IEC 60204-1 como se usa en el tablero). */
function sectionOf(color) {
  const c = String(color ?? "").toLowerCase();
  if (/rojo/.test(c)) return 1; // mando AC
  if (/azul oscuro|azul$/.test(c) && !/celeste/.test(c)) return 0.75; // mando DC
  if (/blanco|naranja|violeta|morado|gris claro/.test(c)) return 0.75;
  return 2.5; // fases, neutro (celeste) y PE (verde-amarillo)
}

/**
 * Largo de un cable en el tablero (m), desde el armado 3D si se tiene:
 * recorrido en L por las canaletas más una holgura para peinar y conectar.
 * Los mandos de la puerta suman el paso por la bisagra.
 */
function wireLength(w, layout) {
  const dev = (end) => String(end).slice(0, String(end).indexOf("."));
  const a = dev(w.from);
  const b = dev(w.to);
  if (!layout) return 0.6;
  const pos = (id) => layout.plate?.find((x) => x.id === id) ?? null;
  const onDoor = (id) => layout.door?.find((x) => x.id === id) ?? null;
  const hinge = (d) => {
    // De la puerta a la bisagra (borde izquierdo) y de ahí a la placa.
    return Math.abs(d.x) + Math.abs(d.y - layout.H / 2) + 0.5;
  };
  const pa = pos(a);
  const pb = pos(b);
  const da = onDoor(a);
  const db = onDoor(b);
  let len;
  if (pa && pb) len = Math.abs(pa.x - pb.x) + Math.abs(pa.y - pb.y);
  else if ((pa || pb) && (da || db)) {
    const p = pa ?? pb;
    len = hinge(da ?? db) + Math.abs(p.x) + Math.abs(p.y - layout.H / 2);
  } else if (da && db) len = Math.abs(da.x - db.x) + Math.abs(da.y - db.y);
  else len = 0.6; // a un equipo de campo: hasta la bornera de salida
  return len + 0.2;
}

/**
 * Filas de la lista de materiales.
 * @param {{ devices: any[], wiring: any[], params?: (d:any)=>any, name?: (d:any)=>string, wired?: Set<string> }} src
 * @param {{ layout?: any }} [opts]
 */
/** Medidas comerciales de gabinete (alto × ancho × fondo, mm); la misma lista está en «Armar el tablero». */
export const CABINETS = [[300, 250, 150], [400, 300, 200], [500, 400, 200], [600, 400, 200], [600, 500, 250], [700, 500, 250], [800, 600, 250], [800, 600, 300], [1000, 800, 300], [1200, 800, 300]];

export function bomRows(src, opts = {}) {
  const layout = opts.layout ?? null;
  const devs = src.devices ?? [];
  const params = (d) => src.params?.(d) ?? d.params ?? {};
  const wired = src.wired ?? new Set((src.wiring ?? []).flatMap((w) => [w.from, w.to]));
  /** @type {Map<string, any>} */
  const rows = new Map();
  const add = (key, cat, desc, qty, unit, ref = null, est = false) => {
    const r = rows.get(key) ?? { key, cat, desc, qty: 0, unit, refs: [], est };
    r.qty += qty;
    if (ref) r.refs.push(ref);
    r.est = r.est || est;
    rows.set(key, r);
    return r;
  };
  let ftBlocks = 0;
  for (const d of devs) {
    const t = base(d.type);
    if (NOT_PANEL.test(t) || /^jwcontrol\//.test(d.type)) continue;
    const p = params(d);
    if (t === "feedthrough") {
      ftBlocks++;
      const color = p.color ?? "gris";
      add(`borne-paso|2.5|${color}`, "Bornes", `Borne de paso 2,5 mm² ${color}`, 4, "u", d.id);
      if (p.puente && p.puente !== "sin puente") add("puente-4", "Bornes", "Puente enchufable 4 polos para borne 2,5 mm²", 1, "u", d.id);
      continue;
    }
    const sig = (PART_PARAMS[t] ?? []).map((k) => `${k}=${p[k] ?? ""}`).join(";");
    const key = `${t}${sig ? `|${sig}` : ""}`;
    add(key, catOf(t), describe(t, p, src.name?.(d)), 1, "u", d.id);
    // Contacto auxiliar del guardamotor: si su 13-14 / 21-22 va cableado.
    if (t === "motor-protector" && ["13", "14", "21", "22"].some((k) => wired.has(`${d.id}.${k}`))) add("motor-protector-aux", "Protección", "Contacto auxiliar frontal 1NA+1NC para guardamotor", 1, "u", d.id);
  }
  // Bornera de salida a campo (motores, sensores): un borne por punta que sale
  // del tablero, como la arma la Planta 3D.
  const fieldEnds = layout?.fieldEnds ?? [];
  const pe = fieldEnds.filter((e) => /\.(PE|GND|SH|SHIELD)$/.test(e)).length;
  if (fieldEnds.length - pe) add("borne-paso|2.5|gris", "Bornes", "Borne de paso 2,5 mm² gris", fieldEnds.length - pe, "u", "X0 (salida)");
  if (pe) add("borne-tierra|2.5", "Bornes", "Borne de tierra 2,5 mm² verde-amarillo", pe, "u", "X0 (salida)");
  const stops = (ftBlocks ? 2 : 0) + (fieldEnds.length ? 2 : 0);
  if (stops) add("tope-final", "Bornes", "Tope final para riel DIN", stops, "u", null, true);

  // Gabinete, riel y canaleta: del armado 3D (o una estimación).
  if (layout) {
    const mm = (m) => Math.round(m * 1000);
    const [h, w, d] = [mm(layout.H), mm(layout.W), mm(layout.D)];
    const commercial = CABINETS.some((c) => c[0] === h && c[1] === w && c[2] === d);
    add(`gabinete|${h}x${w}x${d}`, "Gabinete y montaje", `Gabinete ${h <= 800 ? "mural " : ""}metálico IP66 con placa de montaje, ${h}×${w}×${d} mm (alto×ancho×fondo)${commercial ? "" : " · medida no comercial (a pedido)"}`, 1, "u");
    const rail = (layout.rails ?? []).reduce((a, r) => a + Math.abs(r.x2 - r.x1), 0);
    if (rail > 0) add("riel-din", "Gabinete y montaje", "Riel DIN 35 mm perforado, tira de 2 m", Math.ceil(rail / 2), "u", null, true).note = `${rail.toFixed(2)} m`;
    const duct = (layout.ducts ?? []).reduce((a, r) => a + Math.max(Math.abs(r.x2 - r.x1), Math.abs(r.y2 - r.y1)), 0);
    const ds = Math.round((layout.duct ?? 0.06) * 1000);
    if (duct > 0) add(`canaleta|${ds}x${ds}`, "Gabinete y montaje", `Canaleta ranurada ${ds}×${ds} mm con tapa, tira de 2 m`, Math.ceil(duct / 2), "u", null, true).note = `${duct.toFixed(2)} m`;
  }
  // Conductores: largo por sección y color, redondeado al metro, +10 %.
  const wires = (src.wiring ?? []).filter((w) => {
    const ends = [w.from, w.to].map((e) => devs.find((d) => d.id === String(e).split(".")[0]));
    return ends.every((d) => d && !/^jwcontrol\//.test(d.type)) && ends.some((d) => !NOT_PANEL.test(base(d.type)));
  });
  /** @type {Map<string, number>} */
  const bySec = new Map();
  let ends = 0;
  // Con el cableado del armado 3D (gabinete mural): sección y largo de cada
  // cable por la red de canaletas, en vez de la estimación.
  const tendido = new Map((layout?.cableado?.cables ?? []).map((c) => [`${c.de}|${c.a}`, c]));
  for (const w of wires) {
    const c = tendido.get(`${w.from}|${w.to}`) ?? null;
    const sec = Number(w.seccion) > 0 ? Number(w.seccion) : c?.seccion ?? sectionOf(w.color);
    const k = `${sec}|${w.color ?? c?.color ?? "negro"}`;
    bySec.set(k, (bySec.get(k) ?? 0) + (c?.largo > 0 ? c.largo : wireLength(w, layout)));
    ends += 2;
  }
  for (const [k, len] of [...bySec].sort((a, b) => Number(b[0].split("|")[0]) - Number(a[0].split("|")[0]) || a[0].localeCompare(b[0]))) {
    const [sec, color] = k.split("|");
    add(`cable|${sec}|${color}`, "Conductores", `Cable flexible ${String(sec).replace(".", ",")} mm² ${color} (NH-80 / H07Z1-K)`, Math.ceil(len * 1.1), "m", null, true);
  }
  if (ends) {
    add("punteras", "Conductores", "Terminales tipo puntera aislados (surtido 0,75–2,5 mm²)", Math.ceil(ends / 10) * 10, "u", null, true);
    add("marcadores", "Conductores", "Anillos marcadores de cable (numeración)", Math.ceil(ends / 10) * 10, "u", null, true);
  }
  const fieldCables = new Set(
    (src.wiring ?? [])
      .flatMap((w) => [w.from, w.to])
      .map((e) => String(e).split(".")[0])
      .filter((id) => {
        const d = devs.find((x) => x.id === id);
        return d && NOT_PANEL.test(base(d.type)) && !/^power-/.test(base(d.type));
      }),
  );
  if (fieldCables.size) add("prensaestopa|pg13.5", "Gabinete y montaje", "Prensaestopa PG13,5 / M20 para cable de salida", fieldCables.size + 1, "u", null, true);

  const order = (r) => CAT_ORDER.indexOf(r.cat);
  return [...rows.values()]
    .map((r) => ({ ...r, refs: r.refs.sort((a, b) => String(a).localeCompare(String(b), "es", { numeric: true })) }))
    .sort((a, b) => order(a) - order(b) || String(a.refs[0] ?? "~").localeCompare(String(b.refs[0] ?? "~"), "es", { numeric: true }) || a.desc.localeCompare(b.desc));
}

/** Designaciones en corto: QM1…QM5, X3, X4… */
export function refsText(refs) {
  const out = [];
  const groups = new Map();
  for (const r of refs) {
    const m = /^([A-Za-z]+)(\d+)$/.exec(r);
    if (!m) {
      out.push(r);
      continue;
    }
    if (!groups.has(m[1])) groups.set(m[1], []);
    groups.get(m[1]).push(Number(m[2]));
  }
  for (const [p, ns] of groups) {
    ns.sort((a, b) => a - b);
    let i = 0;
    while (i < ns.length) {
      let j = i;
      while (j + 1 < ns.length && ns[j + 1] === ns[j] + 1) j++;
      out.push(j - i >= 2 ? `${p}${ns[i]}…${p}${ns[j]}` : ns.slice(i, j + 1).map((n) => `${p}${n}`).join(", "));
      i = j + 1;
    }
  }
  return out.join(", ");
}

/**
 * Precio de una fila: el del proyecto manda; si no, el de la lista de precios.
 * @returns {{ price: number, brand?: string, store?: string, date?: string, url?: string, origin: "proyecto"|"lista"|"", status?: string } | null}
 */
export function priceOf(row, projectPrices = {}, list = {}) {
  const pick = (e, origin) => (e && Number.isFinite(num(e.price)) ? { ...e, price: num(e.price), origin } : null);
  return pick(projectPrices?.[row.key], "proyecto") ?? pick(list?.[row.key], "lista");
}

/** Totales con IGV incluido en los precios. */
export function bomTotals(rows, projectPrices, list) {
  let withIgv = 0;
  let missing = 0;
  for (const r of rows) {
    const p = priceOf(r, projectPrices, list);
    if (!p) missing++;
    else withIgv += p.price * r.qty;
  }
  const net = withIgv / (1 + IGV);
  return { withIgv, net, igv: withIgv - net, missing };
}
