// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Iconos vectoriales lineales (estilo técnico 16×16) y color por categoría
// para diferenciar cada componente en el árbol y en el panel de armado.
(() => {
  const CAT_COLORS = {
    Alimentación: "#f59e0b",
    Controladores: "#3b82f6",
    Protección: "#ef4444",
    Mando: "#22c55e",
    Señalización: "#a855f7",
    Actuadores: "#06b6d4",
    "Motores y avisos": "#06b6d4",
    Transporte: "#14b8a6",
    Fluidos: "#0ea5e9",
    Neumática: "#6366f1",
    Sensores: "#10b981",
    Instrumentos: "#14b8a6",
    "Red y PC": "#64748b",
    Comunicación: "#64748b",
    "Piezas 3D": "#94a3b8",
    Tablero: "#f59e0b",
    Puerta: "#8b5cf6",
    Otros: "#94a3b8",
  };

  // Rutas SVG en viewBox 0 0 24 24 (trazo fino 1.75).
  const PATHS = {
    plc: '<rect x="3" y="4" width="18" height="16" rx="2"/><rect x="6" y="7" width="8" height="5" rx="1"/><path d="M17 8h1M17 11h1M6 16h2M10 16h2M14 16h4"/>',
    powerDc: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M7 10h4M9 8v4M13 15h4M5 18l14-12"/>',
    powerAc: '<circle cx="12" cy="12" r="8"/><path d="M7 12c1.5-3 3.5-3 5 0s3.5 3 5 0"/>',
    breaker: '<rect x="5" y="3" width="14" height="18" rx="1.5"/><path d="M12 6v3l3 5M12 15v3M9 11h6"/>',
    rcd: '<rect x="4" y="3" width="16" height="18" rx="1.5"/><path d="M9 6v4l3 4v4M15 6v12M8 10h2"/>',
    protector: '<rect x="5" y="3" width="14" height="18" rx="1.5"/><circle cx="12" cy="11" r="3"/><path d="M12 11l2-2M9 17h6"/>',
    contactor: '<rect x="4" y="4" width="16" height="16" rx="1.5"/><path d="M8 8v8M12 8v8M16 8v8M6 12h12"/>',
    relay: '<rect x="5" y="4" width="14" height="16" rx="1.5"/><path d="M9 9h6v6H9zM12 4v5M12 15v5"/>',
    timer: '<rect x="5" y="4" width="14" height="16" rx="1.5"/><circle cx="12" cy="12" r="4"/><path d="M12 10v2l1.5 1.5"/>',
    thermal: '<rect x="5" y="4" width="14" height="16" rx="1.5"/><path d="M8 13c1.5-3 2.5 3 4 0s2.5-3 4 0M9 8h6"/>',
    terminal: '<rect x="7" y="3" width="10" height="18" rx="1.5"/><circle cx="12" cy="8" r="1.5"/><circle cx="12" cy="16" r="1.5"/><path d="M12 9.5v5"/>',
    earth: '<path d="M12 4v9M6 13h12M8 16h8M10 19h4"/>',
    pushbutton: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="3.5"/><path d="M12 3v2M12 19v2"/>',
    estop: '<circle cx="12" cy="12" r="8"/><path d="M7 10a5 4 0 0110 0v2H7v-2zM10 12v4h4v-4"/>',
    selector: '<circle cx="12" cy="12" r="7"/><path d="M12 12l4-4M8 8l1 1"/>',
    lamp: '<circle cx="12" cy="12" r="7"/><path d="M8.5 8.5l7 7M15.5 8.5l-7 7"/>',
    vfd: '<rect x="5" y="3" width="14" height="18" rx="2"/><rect x="8" y="6" width="8" height="4" rx="0.5"/><path d="M8 14h2M14 14h2M9 17h6"/>',
    motor: '<circle cx="12" cy="12" r="7.5"/><path d="M8.5 15V9l3.5 4 3.5-4v6M3 10v4M21 10v4"/>',
    buzzer: '<path d="M6 10h3l5-4v12l-5-4H6zM17 9a4 4 0 010 6M19.5 7a7 7 0 010 10"/>',
    conveyor: '<rect x="3" y="9" width="18" height="6" rx="3"/><circle cx="7" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="17" cy="12" r="1.3"/><path d="M6 15v3M18 15v3"/>',
    feeder: '<path d="M5 4h14l-3 7H8zM9 11v8M15 11v8M7 19h10"/>',
    bin: '<path d="M4 9l2 10h12l2-10M7 9l2-4h6l2 4M8 14h8"/>',
    lift: '<rect x="5" y="3" width="14" height="18" rx="1"/><path d="M8 14h8v4H8zM12 5v9M10 7l2-2 2 2"/>',
    door: '<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M12 4v16M9 12H5M7 10l-2 2 2 2M15 12h4M17 10l2 2-2 2"/>',
    tank: '<path d="M6 7c0-2 12-2 12 0v10c0 2-12 2-12 0z"/><path d="M6 12c2.5 1.2 9.5 1.2 12 0M9 19v2M15 19v2"/>',
    pump: '<circle cx="11" cy="13" r="5.5"/><path d="M11 7.5h8v3h-4M6 18.5h10M11 13l3-3"/>',
    filter: '<rect x="6" y="4" width="12" height="16" rx="3"/><path d="M6 9h12M6 15h12M9 12h6"/>',
    valve: '<path d="M4 9l8 4-8 4zM20 9l-8 4 8 4zM12 13V7M8 7h8"/>',
    cylinder: '<rect x="3" y="8" width="11" height="8" rx="1"/><path d="M14 12h7M19 9v6M6 16v3M11 16v3"/>',
    compressor: '<rect x="4" y="8" width="16" height="9" rx="4"/><circle cx="12" cy="5.5" r="2.2"/><path d="M7 17v3M17 17v3"/>',
    limit: '<circle cx="8" cy="7" r="2.2"/><path d="M9.5 8.5l4.5 3.5h5v7H9v-7z"/>',
    sensor: '<rect x="4" y="9" width="11" height="6" rx="1"/><path d="M15 12h3M19.5 9.5a3.5 3.5 0 010 5M21.5 8a5.5 5.5 0 010 8"/>',
    photo: '<rect x="4" y="7" width="8" height="10" rx="1"/><path d="M12 10h8M12 14h8M18 8l2 2-2 2M18 12l2 2-2 2"/>',
    floatSw: '<path d="M12 4v6M12 10l5 4"/><circle cx="17.5" cy="15.5" r="2.8"/><path d="M4 18c2-1 4 1 6 0s4-1 6 0"/>',
    gauge: '<circle cx="12" cy="11" r="6.5"/><path d="M12 11l3-3M12 17.5V21"/>',
    thermo: '<path d="M12 4a2.5 2.5 0 00-2.5 2.5v7.2a4 4 0 105 0V6.5A2.5 2.5 0 0012 4z"/><circle cx="12" cy="16.5" r="1.5"/>',
    pc: '<rect x="3" y="4" width="18" height="12" rx="1.5"/><path d="M8 20h8M12 16v4"/>',
    panel: '<rect x="4" y="3" width="16" height="18" rx="1.5"/><path d="M8 7h8M8 11h8M16 14v3"/>',
    robot: '<path d="M5 20h14M8 20l2-7 5-5 3 2M18 10l2 3M18 10l-2 3"/><circle cx="10" cy="13" r="1.5"/><circle cx="15" cy="8" r="1.5"/>',
    piece: '<path d="M4 8l8-4 8 4-8 4zM4 8v8l8 4v-8M20 8v8l-8 4"/>',
    stairs: '<path d="M4 19h4v-4h4v-4h4V7h4"/>',
    fence: '<path d="M4 5v14M12 5v14M20 5v14M4 9h16M4 15h16"/>',
    meter: '<rect x="5" y="4" width="14" height="16" rx="1.5"/><circle cx="12" cy="11" r="3.5"/><path d="M12 11l2-1.8M8 17h8"/>',
    hmi: '<rect x="3" y="5" width="18" height="13" rx="1.5"/><rect x="5.5" y="7.5" width="13" height="8" rx="0.5"/><path d="M10 21h4M12 18v3"/>',
  };

  function keyFor(typeOrKind) {
    const t = String(typeOrKind ?? "").toLowerCase();
    if (!t) return "piece";
    if (t === "panel") return "panel";
    if (t.includes("jwplc")) return "plc";
    if (t.includes("power-24")) return "powerDc";
    if (t.includes("ac-230")) return "powerAc";
    if (t.includes("rcd")) return "rcd";
    if (t.includes("motor-protector")) return "protector";
    if (t.includes("breaker")) return "breaker";
    if (t.includes("contactor")) return "contactor";
    if (t.includes("timer-relay") || t.includes("timer-cyclic")) return "timer";
    if (t.includes("overload")) return "thermal";
    if (t.includes("relay") || t.includes("ssr")) return "relay";
    if (t.includes("feedthrough")) return "terminal";
    if (t.includes("earth")) return "earth";
    if (t.includes("emergency")) return "estop";
    if (t.includes("pushbutton")) return "pushbutton";
    if (t.includes("selector")) return "selector";
    if (t.includes("pilot-lamp")) return "lamp";
    if (t.includes("vfd")) return "vfd";
    if (t.includes("dwin")) return "hmi";
    if (t.includes("motor")) return "motor";
    if (t.includes("buzzer")) return "buzzer";
    if (t.includes("conveyor")) return "conveyor";
    if (t.includes("feeder")) return "feeder";
    if (t.includes("bin")) return "bin";
    if (t.includes("lift")) return "lift";
    if (t.includes("door")) return "door";
    if (t.includes("tank") || t.includes("fermentador")) return "tank";
    if (t.includes("building-water")) return "pump";
    if (t.includes("sand-filter") || t.includes("chlorinator")) return "filter";
    if (t.includes("water-valve")) return "valve";
    if (t.includes("solenoid-valve")) return "cylinder";
    if (t.includes("compressor") || t.includes("service-unit")) return "compressor";
    if (t.includes("limit-switch")) return "limit";
    if (t.includes("photoelectric")) return "photo";
    if (t.includes("float") || t.includes("level-electrodes") || t.includes("capacitive")) return "floatSw";
    if (t.includes("inductive") || t.includes("sensor-cylinder")) return "sensor";
    if (t.includes("pressure")) return "gauge";
    if (t.includes("thermostat") || t.includes("pt100")) return "thermo";
    if (t.includes("ph-rs485") || t.includes("chlorine-rs485")) return "sensor";
    if (t.includes("ammeter") || t.includes("voltmeter") || t.includes("energy") || t.includes("potentiometer") || t.includes("signal")) return "meter";
    if (t.includes("pc-") || t.includes("usb-")) return "pc";
    if (t.includes("kuka")) return "robot";
    if (t.includes("escalera")) return "stairs";
    if (t.includes("baranda") || t.includes("cerco") || t.includes("poste")) return "fence";
    return "piece";
  }

  function svg(typeOrKind, cls = "comp-ico") {
    const body = PATHS[keyFor(typeOrKind)] ?? PATHS.piece;
    return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
  }

  function catColor(cat) {
    return CAT_COLORS[cat] ?? CAT_COLORS.Otros;
  }

  window.JwsimComponentIcons = { svg, catColor, keyFor };
})();
