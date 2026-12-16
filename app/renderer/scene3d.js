// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Vista 3D (G8 3D_SCENES): los equipos de planta de la escena (cinta, tanque,
// puerta, el cilindro de la electroválvula 5/2, el compresor y la unidad FR) en three.js, movidos por
// las instantáneas de la escena. Entre instantáneas, lo que se mueve a
// velocidad conocida (piezas, nivel, puerta, vástago) se extrapola para que
// la animación sea continua. Los sensores enlazados a un equipo de planta
// (source) aparecen como balizas que se encienden al detectar; los sensores
// magnéticos de cilindro, montados sobre el tubo en su extremo.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { setupCaminar } from "./scene3d-caminar.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { buildPiece, footprint, gridAlign, setupArmar } from "./scene3d-armar.js";
import { bornesPara, borneDe, cajaDe, pendientesDe, piezaPara } from "./biblioteca-piezas.mjs";
import { camino, diametroCable, entrada, esquinas, llenado, ranura, redCanaletas, salidaBorne } from "./tablero-ruteo.mjs";

const COL = {
  frame: 0x5b6470, belt: 0x23272d, roller: 0x9aa3ad, piece: 0xf08a24, floor: 0x1b1f24, grid: 0x2c333b,
  tank: 0xb8c4d0, water: 0x2f8cff, pump: 0x3f7fbf, door: 0xc9cfd6, post: 0x4b5563, rod: 0xdfe3e8, body: 0x7b8794,
  on: 0x37d67a, off: 0x3a4048, warn: 0xffb020, person: 0xe2b48c,
};
const CYLINDERS = new Set(["jwsim/solenoid-valve", "jwsim/solenoid-valve-2"]);
const AIR = new Set(["jwsim/compressor", "jwsim/service-unit"]);
const CONVEYORS = new Set(["jwsim/conveyor", "jwsim/conveyor-physics"]);
const FLOW = new Set(["jwsim/feeder", "jwsim/bin"]);
const PLANT = new Set([...CONVEYORS, ...FLOW, "jwsim/tank", "jwsim/door", "jwsim/solenoid-valve", "jwsim/solenoid-valve-2", "jwsim/building-water", "jwsim/lift", "jwsim/sand-filter", "jwsim/chlorinator", "jwsim/kuka-kr60", ...AIR]);
const SENSORS = new Set(["jwsim/limit-switch", "jwsim/sensor-inductive", "jwsim/sensor-photoelectric", "jwsim/sensor-cylinder", "jwsim/sensor-capacitive", "jwsim/float-switch"]);
/** Equipo.salida que acciona un sensor (el magnético de cilindro lo arma con su cilindro). */
const sourceOf = (s) => (s.type === "jwsim/sensor-cylinder" ? (s.params?.cylinder ? `${s.params.cylinder}.position` : "") : String(s.params?.source ?? ""));
const q25 = (v) => Math.round(v / 0.025) * 0.025;
const ceil25 = (v) => Math.ceil(v / 0.025 - 1e-6) * 0.025;
const mat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.15, ...extra });
// Cajas con bisel: el filo recto de BoxGeometry se ve «de juguete». Un chaflán
// de 1 segmento (108 triángulos) en las cajas de más de 6 cm; las láminas y
// los perfiles delgados quedan rectos.
const box = (w, h, d, m) => {
  const t = Math.min(w, h, d);
  if (t < 0.06) return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  return new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 1, Math.min(0.018, t * 0.12)), m);
};
/**
 * Texturas livianas pintadas en canvas (una imagen por tipo, compartida):
 * concreto con poro, baldosa de azotea y metal cepillado. tex(kind, rx, ry)
 * devuelve un clon con su repetición (mismo lienzo, sin costo extra).
 */
const TEX_IMG = {};
function texImage(kind) {
  if (TEX_IMG[kind]) return TEX_IMG[kind];
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d");
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  if (kind === "concreto" || kind === "baldosa") {
    g.fillStyle = "#e6e6e6";
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 2600; i++) {
      const v = 200 + Math.floor(rnd() * 55);
      g.fillStyle = `rgba(${v},${v},${v},0.55)`;
      g.fillRect(rnd() * 256, rnd() * 256, 1 + rnd() * 2.5, 1 + rnd() * 2.5);
    }
    for (let i = 0; i < 260; i++) {
      g.fillStyle = `rgba(120,120,120,${0.12 + rnd() * 0.18})`;
      g.fillRect(rnd() * 256, rnd() * 256, 1, 1);
    }
    if (kind === "baldosa") {
      g.strokeStyle = "rgba(110,110,110,0.55)";
      g.lineWidth = 2;
      for (const k of [0, 128]) {
        g.beginPath();
        g.moveTo(k + 1, 0);
        g.lineTo(k + 1, 256);
        g.moveTo(0, k + 1);
        g.lineTo(256, k + 1);
        g.stroke();
      }
    }
  } else if (kind === "cepillado") {
    g.fillStyle = "#d8d8d8";
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 700; i++) {
      const v = 170 + Math.floor(rnd() * 85);
      g.strokeStyle = `rgba(${v},${v},${v},0.5)`;
      g.lineWidth = 0.6 + rnd();
      const x = rnd() * 256;
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x + (rnd() - 0.5) * 3, 256);
      g.stroke();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  TEX_IMG[kind] = t;
  return t;
}
function tex(kind, rx = 1, ry = 1) {
  const t = texImage(kind).clone();
  t.repeat.set(rx, ry);
  t.needsUpdate = true;
  return t;
}
const cyl = (r, h, m, seg = 24) => new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg), m);

/** Texto en un plano siempre de frente (rótulo del equipo). */
// Todos los rótulos miden lo mismo en pantalla (sizeAttenuation: false), sin
// importar la distancia ni el equipo, y su ancho sigue al texto. Lienzo a 2×
// con mipmaps: nítido al acercar y sin parpadeo al alejar. Se ocultan todos
// juntos con el botón «Etiquetas» (V.labelsOn).
const LABEL_H = 0.027; // alto en pantalla: fracción de tan(fov/2) (≈ 3 % del alto de la vista)
function label(text, { bg = "rgba(20,24,29,0.58)", edge = "rgba(255,255,255,0.16)", fg = "#f3f6f9" } = {}) {
  const H = 128;
  const font = "500 60px 'Segoe UI', system-ui, sans-serif";
  const c = document.createElement("canvas");
  let g = c.getContext("2d");
  g.font = font;
  const W = Math.max(H * 1.4, Math.ceil(g.measureText(String(text)).width) + 72);
  c.width = W;
  c.height = H;
  g = c.getContext("2d");
  // Liviano: fondo translúcido y filo tenue (el verde JW queda para lo activo).
  g.fillStyle = bg;
  g.beginPath();
  g.roundRect(2, 18, W - 4, H - 36, 30);
  g.fill();
  g.strokeStyle = edge;
  g.lineWidth = 2;
  g.stroke();
  g.fillStyle = fg;
  g.font = font;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(String(text), W / 2, H / 2 + 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = V.renderer?.capabilities.getMaxAnisotropy?.() ?? 4;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, sizeAttenuation: false }));
  s.renderOrder = 10;
  s.scale.set((LABEL_H * W) / H, LABEL_H, 1);
  s.center.set(0.5, 0);
  s.userData.isLabel = true;
  s.userData.base = [(LABEL_H * W) / H, LABEL_H];
  s.visible = V.labelsOn !== false;
  return s;
}

/**
 * Aviso rojo sobre la planta (p. ej. «⚠ COLISIÓN»): como un rótulo, pero no
 * se oculta con el botón «Etiquetas» ni en la Presentación. Quien lo usa
 * compensa la escala del padre (ver normalizeLabels).
 */
function alertLabel(text) {
  const s = label(text, { bg: "rgba(214,24,24,0.92)", edge: "rgba(255,255,255,0.85)", fg: "#ffffff" });
  s.userData.isLabel = false;
  s.userData.isAlert = true;
  s.renderOrder = 12;
  s.visible = true;
  return s;
}

/**
 * Interruptor de nivel montado en la pared del tanque (origen = punto de la
 * pared a la altura que detecta): cabezal con su LED afuera, prensaestopa y
 * varilla con flotador hacia adentro (+X).
 */
function levelSwitch() {
  const g = new THREE.Group();
  const steelM = mat(0xb8c0c8, { metalness: 0.75, roughness: 0.3 });
  const gland = cyl(0.03, 0.07, steelM, 16);
  gland.rotation.z = Math.PI / 2;
  gland.position.x = -0.035;
  const head = box(0.09, 0.09, 0.09, mat(0x3a4048, { metalness: 0.3 }));
  head.position.x = -0.115;
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.022, 12, 10), mat(COL.off, { emissive: 0x000000 }));
  lamp.position.set(-0.165, 0.02, 0);
  const rod = cyl(0.008, 0.2, steelM, 8);
  rod.rotation.z = Math.PI / 2;
  rod.position.x = 0.1;
  const fl = cyl(0.035, 0.06, mat(0xf2f2f2, { roughness: 0.5 }), 14);
  fl.position.set(0.19, -0.02, 0);
  const cable = cyl(0.008, 0.25, mat(0x23272d), 6);
  cable.position.set(-0.115, -0.17, 0);
  g.add(gland, head, lamp, rod, fl, cable);
  g.userData.lamp = lamp;
  return g;
}

/** Baliza de un sensor enlazado: poste y luz. */
function beacon() {
  const g = new THREE.Group();
  const post = cyl(0.03, 0.5, mat(COL.post));
  post.position.y = 0.25;
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.07, 16, 12), mat(COL.off, { emissive: 0x000000 }));
  lamp.position.y = 0.55;
  g.add(post, lamp);
  g.userData.lamp = lamp;
  return g;
}
/** Sensor magnético montado en la ranura del cilindro, con su LED (medidas en múltiplos de 2,5 cm). */
function slotSensor() {
  const g = new THREE.Group();
  const bodyS = box(0.05, 0.025, 0.025, mat(0x1f2328));
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.008, 12, 8), mat(COL.off, { emissive: 0x000000 }));
  lamp.position.set(0.015, 0.014, 0);
  const cable = cyl(0.005, 0.15, mat(0x2a2e33), 8);
  cable.rotation.z = Math.PI / 2;
  cable.position.set(-0.1, 0, 0);
  g.add(bodyS, lamp, cable);
  g.userData.lamp = lamp;
  return g;
}
function lightBeacon(b, on) {
  const beam = b.userData.beam;
  // Fotocelda: LED naranja y haz más visible al detectar (como en OIP).
  const led = beam ? 0xff5a00 : COL.on;
  b.userData.lamp.material.color.setHex(on ? led : COL.off);
  b.userData.lamp.material.emissive.setHex(on ? (beam ? 0xff5a00 : 0x1f8a46) : 0x000000);
  if (beam) beam.material.opacity = on ? 0.9 : 0.35;
}

// ------------------------------------------------------------ modelos
function buildConveyor(p) {
  const L = Math.max(0.2, Number(p.largo ?? 2));
  const W = 0.5;
  const g = new THREE.Group();
  const frame = mat(COL.frame);
  for (const z of [-W / 2 - 0.03, W / 2 + 0.03]) {
    const rail = box(L + 0.1, 0.12, 0.05, frame);
    rail.position.set(L / 2, 0.7, z);
    g.add(rail);
  }
  for (const x of [0.1, L - 0.1]) {
    for (const z of [-W / 2, W / 2]) {
      const leg = box(0.06, 0.7, 0.06, frame);
      leg.position.set(x, 0.35, z);
      g.add(leg);
    }
  }
  // Banda con franjas que se desplazan con el avance.
  const tc = document.createElement("canvas");
  tc.width = 64;
  tc.height = 64;
  const tg = tc.getContext("2d");
  tg.fillStyle = "#23272d";
  tg.fillRect(0, 0, 64, 64);
  tg.fillStyle = "#353b43";
  tg.fillRect(0, 0, 10, 64);
  const tex = new THREE.CanvasTexture(tc);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(L / 0.2, 1);
  const belt = box(L, 0.04, W, mat(0xffffff, { map: tex }));
  belt.position.set(L / 2, 0.72, 0);
  g.add(belt);
  const rollers = [];
  for (const x of [0, L]) {
    const r = cyl(0.05, W, mat(COL.roller), 16);
    r.rotation.x = Math.PI / 2;
    r.position.set(x, 0.7, 0);
    g.add(r);
    rollers.push(r);
  }
  const pieces = new THREE.Group();
  g.add(pieces);
  // Tope: lámina que sube entre los rodillos en su punto (cilindro debajo).
  let blade = null;
  if (p.tope) {
    const xT = Number(p.puntoTope ?? 1);
    blade = box(0.02, 0.14, W - 0.04, mat(0xd9a92a, { metalness: 0.3 }));
    blade.position.set(xT + 0.01, 0.62, 0);
    const body = cyl(0.035, 0.32, mat(COL.rod, { metalness: 0.6 }), 16);
    body.position.set(xT + 0.01, 0.4, 0);
    g.add(blade, body);
  }
  // Desviador: cilindro al costado (-Z) con una paleta que barre la banda hacia +Z.
  let paddle = null;
  if (p.desvio) {
    const xD = Number(p.puntoDesvio ?? 1.4);
    const body = cyl(0.04, 0.42, mat(COL.rod, { metalness: 0.6 }), 16);
    body.rotation.x = Math.PI / 2;
    body.position.set(xD, 0.85, -W / 2 - 0.3);
    const bracket = box(0.08, 0.2, 0.06, mat(COL.frame));
    bracket.position.set(xD, 0.76, -W / 2 - 0.1);
    paddle = new THREE.Group();
    const plate = box(Number(p.pieza ?? 0.2) * 1.3, 0.12, 0.02, mat(0xd9a92a, { metalness: 0.3 }));
    const rod = cyl(0.012, 0.5, mat(0xdfe3e8, { metalness: 0.8 }), 10);
    rod.rotation.x = Math.PI / 2;
    rod.position.z = -0.25;
    paddle.add(plate, rod);
    paddle.position.set(xD, 0.81, -W / 2 + 0.02);
    // Rampa de salida al otro lado (+Z), hacia lo que recibe las desviadas.
    const ramp = box(Number(p.pieza ?? 0.2) * 1.5, 0.02, 0.32, mat(COL.roller, { metalness: 0.5 }));
    ramp.position.set(xD, 0.62, W / 2 + 0.18);
    ramp.rotation.x = 0.45;
    g.add(body, bracket, paddle, ramp);
  }
  return { group: g, belt: tex, rollers, pieces, blade, paddle, L, W, len: Number(p.pieza ?? 0.2), sA: Number(p.sensorA ?? 0.4), sB: Number(p.sensorB ?? 1.7), size: [L, W] };
}

// ---- Alimentador y caja de llegada (como el generador y el retiro de cajas
// de Open Industry Project). Huella de 0,5 × 0,5 m: entran justas en una
// celda de la rejilla. El alimentador entrega por su borde +X (x = 0,5) y la
// caja recibe en su centro (x = 0,25): Armar las une a la cinta por lugar.
const FLOW_W = 0.5;
/** Fotocelda pequeña en ménsula (lleno/vacío del alimentador y de la caja). */
function flowEye(x, y, z) {
  const b = new THREE.Group();
  const body = box(0.05, 0.08, 0.045, mat(0x2b2f36));
  const lens = box(0.006, 0.025, 0.025, mat(0xd23c3c, { emissive: 0x5a0d0d }));
  lens.position.x = -0.028;
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.012, 12, 8), mat(COL.off, { emissive: 0x000000 }));
  led.position.set(0, 0.045, 0);
  b.add(body, lens, led);
  b.userData.lamp = led;
  b.position.set(x, y, z);
  return b;
}
function buildFeeder(p = {}, spec = null) {
  if (p.empujador) return buildFeederPusher(p, spec);
  const g = new THREE.Group();
  const frame = mat(COL.frame);
  const w = FLOW_W;
  // Mesa con patas y una rampa que baja a la altura de la banda.
  for (const x of [0.05, w - 0.05]) {
    for (const z of [-0.2, 0.2]) {
      const leg = box(0.05, 0.8, 0.05, frame);
      leg.position.set(x, 0.4, z);
      g.add(leg);
    }
  }
  const top = box(w, 0.04, 0.46, mat(COL.roller, { metalness: 0.4 }));
  top.position.set(w / 2, 0.82, 0);
  g.add(top);
  const ramp = box(0.2, 0.02, 0.4, mat(COL.roller, { metalness: 0.5 }));
  ramp.position.set(w - 0.02, 0.79, 0);
  ramp.rotation.z = -0.35;
  g.add(ramp);
  // Cargador: cuatro guías verticales con las piezas apiladas dentro.
  const S = 0.28;
  for (const x of [w / 2 - S / 2, w / 2 + S / 2]) {
    for (const z of [-S / 2, S / 2]) {
      const post = box(0.025, 0.9, 0.025, frame);
      post.position.set(x, 0.84 + 0.45, z);
      g.add(post);
    }
  }
  const stack = new THREE.Group();
  const pm = mat(COL.piece);
  for (let i = 0; i < 6; i++) {
    const b = box(0.2, 0.14, 0.2, pm);
    b.position.set(w / 2, 0.84 + 0.075 + i * 0.145, 0);
    stack.add(b);
  }
  g.add(stack);
  // Piloto: verde entregando, ámbar sin piezas.
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.035, 16, 12), mat(COL.off, { emissive: 0x000000 }));
  lamp.position.set(w / 2, 1.78, 0);
  g.add(lamp);
  return {
    group: g, size: [w, 0.5], lamp,
    sensor: () => flowEye(w / 2 + S / 2 + 0.05, 0.95, 0),
    update(o) {
      const q = Number(o.quedan ?? -1);
      const n = q < 0 ? 6 : Math.min(6, q);
      stack.children.forEach((b, i) => { b.visible = i < n; });
      const c = o.vacio ? COL.warn : o.activo ? COL.on : COL.off;
      lamp.material.color.setHex(c);
      lamp.material.emissive.setHex(c === COL.off ? 0x000000 : c);
      lamp.material.emissiveIntensity = 0.6;
    },
  };
}

/**
 * Cargador por gravedad con empujador neumático, como en una línea real: las
 * cajas se apilan en un cargador de cuatro guías, la de abajo descansa a la
 * altura de la banda y el cilindro (el de «Empujador», p. ej. Y1) la empuja
 * a la cinta. Al volver el vástago, la pila cae una caja. Los sensores del
 * cilindro (reed de retraído y extendido) van en su camisa.
 */
function buildFeederPusher(p, spec) {
  const g = new THREE.Group();
  const pusherId = String(p.empujador).split(".")[0];
  // Caja: la misma que la cinta que recibe de este alimentador.
  const myId = spec?.devices?.find((f) => f.params === p)?.id;
  const belt = spec?.devices?.find((d) => CONVEYORS.has(d.type) && myId && String(d.params?.desde ?? "").split(".")[0] === myId);
  const len = Math.max(0.05, Number(belt?.params?.pieza ?? 0.3));
  const H = belt?.type === "jwsim/conveyor-physics" ? (len * 2) / 3 : len * 0.8;
  const D = belt?.type === "jwsim/conveyor-physics" ? H : len;
  const make = () => (belt?.type === "jwsim/conveyor-physics" ? cardboardBox(len, H, D) : box(len, H, D, mat(COL.piece)));
  const w = len + 0.95; // largo total: cilindro + cargador
  const mx = w - len / 2 - 0.02; // centro de la caja de abajo del cargador
  const stroke = w + len / 2 - mx; // hasta el centro de la primera caja en la cinta
  const frame = mat(COL.frame, { metalness: 0.35 });
  const steel = mat(0xc9ced5, { metalness: 0.5, roughness: 0.35 });
  // Mesa de deslizamiento a la altura de la banda, con patas.
  const top = box(w - 0.02, 0.03, BELT_W, steel);
  top.position.set(w / 2, DECK_Y - 0.015, 0);
  g.add(top);
  for (const x of [0.06, w - 0.06]) {
    for (const z of [-BELT_W / 2 + 0.04, BELT_W / 2 - 0.04]) {
      const leg = box(0.05, DECK_Y - 0.03, 0.05, frame);
      leg.position.set(x, (DECK_Y - 0.03) / 2, z);
      g.add(leg);
    }
  }
  // Guías laterales del tramo de empuje.
  for (const z of [-D / 2 - 0.03, D / 2 + 0.03]) {
    const rail = box(w - (mx - len / 2) + 0.02, 0.05, 0.012, steel);
    rail.position.set((mx - len / 2 + w) / 2, DECK_Y + 0.025, z);
    g.add(rail);
  }
  // Cargador: cuatro ángulos verticales con las cajas apiladas dentro.
  const tall = 0.95;
  for (const x of [mx - len / 2 - 0.015, mx + len / 2 + 0.015]) {
    for (const z of [-D / 2 - 0.015, D / 2 + 0.015]) {
      const post = box(0.03, tall, 0.03, frame);
      post.position.set(x, DECK_Y + H + 0.02 + tall / 2, z);
      g.add(post);
    }
  }
  const ring = box(len + 0.08, 0.03, D + 0.08, frame);
  ring.position.set(mx, DECK_Y + H + 0.02 + tall, 0);
  g.add(ring);
  const NMAX = 4;
  const stack = new THREE.Group();
  for (let i = 0; i < NMAX; i++) {
    const b = make();
    b.position.set(mx, DECK_Y + H / 2 + i * (H + 0.002), 0);
    stack.add(b);
  }
  g.add(stack);
  // Caja que empuja el vástago (se dibuja aparte de la pila mientras avanza).
  const carried = make();
  carried.visible = false;
  g.add(carried);
  // Cilindro: camisa, tapas, vástago y placa de empuje (eje a media caja).
  const cy = DECK_Y + H / 2;
  const rear = 0.04;
  const plate0 = mx - len / 2 - 0.012; // cara de la placa con el vástago adentro
  // Bloque empujador del largo de la caja: al salir sostiene la pila.
  const bodyL = plate0 - len - 0.06 - rear;
  const alu = mat(0xc9ced5, { metalness: 0.3, roughness: 0.45 });
  const body = cyl(0.04, bodyL, alu, 24);
  body.rotation.z = Math.PI / 2;
  body.position.set(rear + bodyL / 2, cy, 0);
  g.add(body);
  body.userData.focusId = pusherId;
  for (const x of [rear, rear + bodyL]) {
    const cap = box(0.035, 0.1, 0.1, mat(0x3a5f8f, { roughness: 0.45 }));
    cap.position.set(x, cy, 0);
    g.add(cap);
  }
  const bracket = box(0.04, cy - DECK_Y + 0.05, 0.12, frame);
  bracket.position.set(rear, (cy + DECK_Y) / 2 - 0.02, 0);
  g.add(bracket);
  const rod = cyl(0.012, 1, mat(0xf2f4f6, { metalness: 0.45, roughness: 0.15 }), 16);
  rod.rotation.z = Math.PI / 2;
  g.add(rod);
  const plate = box(len, H - 0.006, D * 0.92, steel);
  g.add(plate);
  const rodX0 = rear + bodyL;
  const setRod = (pos) => {
    const px = plate0 + pos * stroke;
    plate.position.set(px - len / 2, DECK_Y + (H - 0.006) / 2, 0);
    rod.scale.y = Math.max(0.01, px - len - rodX0);
    rod.position.set((rodX0 + px - len) / 2, cy, 0);
  };
  setRod(0);
  // Reed de retraído (atrás) y extendido (adelante) sobre la camisa.
  const reed = (end) => {
    const b = slotSensor();
    b.position.set(end === "extendido" ? rear + bodyL - 0.08 : rear + 0.08, cy + 0.04 + 0.012, 0);
    return b;
  };
  // Estado de la animación.
  let delivered = false;
  let lastSal = null;
  let lastPos = null;
  let drop = 0; // caída pendiente de la pila (m)
  let vDrop = 0;
  let lastT = performance.now();
  return {
    group: g,
    size: [w, BELT_W],
    pusherId,
    reed,
    lamp: null,
    sensor: () => flowEye(mx, DECK_Y + H * 1.5, D / 2 + 0.06),
    update(o, py = null, dt = 0) {
      const now = performance.now();
      const step = Math.min(0.1, (now - lastT) / 1000);
      lastT = now;
      const pv = py?.position;
      const pos = Math.max(0, Math.min(1, pv && typeof pv === "object" ? Number(pv.value ?? 0) + Number(pv.rate ?? 0) * dt : Number(pv ?? 0)));
      setRod(pos);
      const q = Number(o.quedan ?? -1);
      const n = q < 0 ? NMAX : Math.min(NMAX, q);
      // Empuje: la caja de abajo sale con la placa; al llegar ya es de la
      // cinta. Se da por entregada al contar el alimentador una pieza más o
      // en cuanto el vástago empieza a volver (una instantánea puede no
      // mostrar el vástago justo afuera).
      const sal = Number(o.salidas ?? 0);
      if (lastSal !== null && sal > lastSal) delivered = true;
      lastSal = sal;
      if (pos >= 0.995 || (lastPos !== null && pos < lastPos - 1e-4 && lastPos > 0.05)) delivered = true;
      lastPos = pos;
      if (pos <= 0.01 && delivered) {
        delivered = false;
        drop = H + 0.002; // la pila baja una caja (cae por gravedad)
        vDrop = 0;
      }
      if (drop > 0) {
        vDrop += 9.81 * step;
        drop = Math.max(0, drop - vDrop * step);
      }
      const moving = pos > 0.01 && !delivered && n > 0;
      carried.visible = moving;
      if (moving) carried.position.set(mx + pos * stroke, DECK_Y + H / 2, 0);
      // La pila queda apoyada en la placa mientras el vástago está afuera.
      const from = moving || delivered ? 1 : 0;
      const to = moving ? n : delivered ? n + 1 : n;
      stack.children.forEach((b, i) => {
        b.visible = i >= from && i < to;
        b.position.y = DECK_Y + H / 2 + i * (H + 0.002) + (from ? 0 : drop);
      });
    },
  };
}

function buildBin(p) {
  const g = new THREE.Group();
  const w = FLOW_W;
  const H = 0.4;
  const wall = mat(0x3d6585, { roughness: 0.7 });
  // Caja plástica abierta (cuatro paredes y fondo) sobre una tarima.
  const pallet = box(w, 0.1, w, mat(0x9a7b52, { roughness: 0.9 }));
  pallet.position.set(w / 2, 0.05, 0);
  g.add(pallet);
  const floor = box(w - 0.04, 0.03, w - 0.04, wall);
  floor.position.set(w / 2, 0.115, 0);
  g.add(floor);
  for (const [x, z, a, b] of [[0.02, 0, 0.03, w - 0.04], [w - 0.02, 0, 0.03, w - 0.04], [w / 2, -w / 2 + 0.02, w - 0.04, 0.03], [w / 2, w / 2 - 0.02, w - 0.04, 0.03]]) {
    const m = box(a, H, b, wall);
    m.position.set(x, 0.1 + H / 2, z);
    g.add(m);
  }
  // Borde: ámbar cuando está llena.
  const rimM = mat(COL.off);
  for (const [x, z, a, d] of [[0.02, 0, 0.045, w], [w - 0.02, 0, 0.045, w], [w / 2, -w / 2 + 0.02, w, 0.045], [w / 2, w / 2 - 0.02, w, 0.045]]) {
    const r = box(a, 0.025, d, rimM);
    r.position.set(x, 0.1 + H + 0.012, z);
    g.add(r);
  }
  // Piezas dentro: hasta 8, en dos capas de 2 × 2.
  const pieces = new THREE.Group();
  const pm = mat(COL.piece);
  for (let i = 0; i < 8; i++) {
    const b = box(0.18, 0.13, 0.18, pm);
    const k = i % 4;
    b.position.set(w / 2 + (k % 2 ? 0.1 : -0.1), 0.13 + 0.07 + Math.floor(i / 4) * 0.14, k < 2 ? -0.1 : 0.1);
    b.rotation.y = (i * 0.37) % 0.5;
    pieces.add(b);
  }
  g.add(pieces);
  const cap = Math.max(0, Number(p.capacidad ?? 10));
  return {
    group: g, size: [w, w],
    sensor: () => flowEye(w + 0.05, 0.1 + H + 0.06, 0),
    update(o) {
      const n = Number(o.piezas ?? 0);
      const show = cap > 0 ? Math.ceil((Math.min(n, cap) / cap) * 8) : Math.min(8, n);
      pieces.children.forEach((b, i) => { b.visible = i < show; });
      rimM.color.setHex(o.llena ? COL.warn : COL.off);
    },
  };
}

// ---- Cinta con física (planta 3D, etapa 1). Formas propias con las medidas
// de Open Industry Project como referencia (bastidor de 0,17 m, barandas,
// fotocelda de 45 × 73 × 160 mm con el haz a 0,10 m) y sus texturas (MIT,
// app/renderer/assets/oip/LEEME.md).
const DECK_Y = 0.75; // altura de la banda
const FRAME_H = 0.17; // alto del bastidor
const GUARD_H = 0.06; // baranda sobre la banda (más baja que en OIP: se ve la caja)
const BELT_W = 0.6; // ancho de la banda
const TEX = {};
/** Textura de assets/oip, cargada una vez (color en sRGB). */
function oipTex(name, { srgb = true, repeat } = {}) {
  const key = `${name}|${repeat ?? ""}`;
  if (!TEX[key]) {
    const t = new THREE.TextureLoader().load(`assets/oip/${name}`);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    if (repeat) {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(repeat[0], repeat[1]);
    }
    TEX[key] = t;
  }
  return TEX[key];
}

/** Banda: la tela de OIP con líneas transversales tenues (se ve el avance). */
function beltTexture(L) {
  const c = document.createElement("canvas");
  c.width = c.height = 512;
  const g = c.getContext("2d");
  g.fillStyle = "#2a2826";
  g.fillRect(0, 0, 512, 512);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(L / 0.5, BELT_W / 0.5);
  const img = new Image();
  img.onload = () => {
    g.drawImage(img, 0, 0, 512, 512);
    g.fillStyle = "rgba(255,255,255,0.06)";
    g.fillRect(0, 0, 6, 512);
    g.fillRect(256, 0, 3, 512);
    tex.needsUpdate = true;
  };
  img.src = "assets/oip/BeltFabric.jpg";
  return tex;
}

// Atlas de cartón de OIP (1024 px): zonas usadas por cara de la caja (sin la
// etiqueta con la marca de OIP). [x0, y0, x1, y1] en píxeles.
const CARDBOARD = {
  side: [[4, 4, 506, 336], [518, 4, 1020, 336]], // ±z: largo × alto, con símbolos
  top: [4, 349, 506, 676], // +y: con la cinta adhesiva
  bottom: [518, 349, 1020, 686],
  end: [346, 694, 684, 1020], // ±x: con cinta y paraguas
};
const cardboardGeo = new Map();
let cardboardMat = null;
/** Caja de cartón L × H × W con el atlas mapeado cara por cara. */
function cardboardBox(L, H, W) {
  const k = [L, H, W].join("x");
  if (!cardboardGeo.has(k)) {
    const geo = new THREE.BoxGeometry(L, H, W);
    const uv = geo.attributes.uv;
    // Orden de caras de BoxGeometry: +x, -x, +y, -y, +z, -z (4 vértices c/u).
    const rects = [CARDBOARD.end, CARDBOARD.end, CARDBOARD.top, CARDBOARD.bottom, CARDBOARD.side[0], CARDBOARD.side[1]];
    rects.forEach(([x0, y0, x1, y1], face) => {
      for (let i = face * 4; i < face * 4 + 4; i++) {
        const u = uv.getX(i);
        const v = uv.getY(i);
        uv.setXY(i, (x0 + u * (x1 - x0)) / 1024, 1 - (y1 - v * (y1 - y0)) / 1024);
      }
    });
    uv.needsUpdate = true;
    cardboardGeo.set(k, geo);
  }
  cardboardMat ??= new THREE.MeshStandardMaterial({
    map: oipTex("BoxCardboard.webp"),
    normalMap: oipTex("BoxCardboardNormal.webp", { srgb: false }),
    roughnessMap: oipTex("BoxCardboardRoughness.webp", { srgb: false }),
    roughness: 1,
    metalness: 0,
  });
  return new THREE.Mesh(cardboardGeo.get(k), cardboardMat);
}

/**
 * Fotocelda: carcasa naranja con tapa negra, ventana, LED y el haz (+z del
 * grupo, desde la cara de la lente). Origen en la cara de la lente, 20 mm
 * bajo la banda, como la monta OIP sobre el bastidor.
 */
function photoEye(range) {
  const g = new THREE.Group();
  const body = box(0.045, 0.114, 0.073, mat(0xd17f32, { metalness: 0.5, roughness: 0.36 }));
  body.position.set(0, 0.093, -0.0365);
  const cap = box(0.045, 0.01, 0.073, mat(0x0b0b0b, { roughness: 0.55, metalness: 0 }));
  cap.position.set(0, 0.155, -0.0365);
  const lens = box(0.032, 0.032, 0.004, mat(0x10161c, { roughness: 0.1, metalness: 0.3 }));
  lens.position.set(0, 0.1, 0.001);
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.005, 10, 8), mat(COL.off, { emissive: 0x000000 }));
  lamp.position.set(0, 0.124, 0.002);
  const bracket = box(0.06, 0.004, 0.05, mat(0x8a9099, { metalness: 0.6, roughness: 0.4 }));
  bracket.position.set(0, 0.034, -0.03);
  const beamM = new THREE.MeshBasicMaterial({ color: 0xff3b2f, transparent: true, opacity: 0.35, depthWrite: false });
  const beam = cyl(0.005, range, beamM, 8);
  beam.rotation.x = Math.PI / 2;
  beam.position.set(0, 0.1, range / 2);
  g.add(body, cap, lens, lamp, bracket, beam);
  g.userData.lamp = lamp;
  g.userData.beam = beam;
  return g;
}

function buildConveyorPhysics(p) {
  const q = { largo: 3, pieza: 0.3, sensorA: 2, sensorB: 2.7, ...p };
  const L = Math.max(0.2, Number(q.largo));
  const W = BELT_W;
  const g = new THREE.Group();
  const metal = new THREE.MeshStandardMaterial({ map: oipTex("Metal.webp", { repeat: [L / 1.5, 1] }), metalness: 0.6, roughness: 0.45, color: 0xc4cad1 });
  // Bastidor: dos perfiles laterales a todo el largo, con su baranda.
  for (const z of [-W / 2 - 0.012, W / 2 + 0.012]) {
    const rail = box(L + 0.04, FRAME_H, 0.024, metal);
    rail.position.set(L / 2, DECK_Y - FRAME_H / 2, z);
    const guard = box(L, GUARD_H, 0.005, mat(0xb9c0c8, { metalness: 0.55, roughness: 0.4 }));
    guard.position.set(L / 2, DECK_Y + GUARD_H / 2, z + Math.sign(z) * 0.006);
    g.add(rail, guard);
  }
  // Banda y tambores de los extremos (radio = medio bastidor).
  const tex = beltTexture(L);
  const belt = box(L, 0.012, W, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, metalness: 0 }));
  belt.position.set(L / 2, DECK_Y - 0.006, 0);
  g.add(belt);
  const rollers = [];
  const R = FRAME_H / 2 - 0.005;
  const rollerM = new THREE.MeshStandardMaterial({ map: oipTex("RollerMetal.webp"), metalness: 0.7, roughness: 0.35 });
  for (const x of [0, L]) {
    const r = cyl(R, W, rollerM, 24);
    r.rotation.x = Math.PI / 2;
    r.position.set(x, DECK_Y - R, 0);
    g.add(r);
    rollers.push(r);
  }
  // Patas cada ~1,5 m con travesaño.
  const n = Math.max(2, Math.ceil(L / 1.5) + 1);
  const legH = DECK_Y - FRAME_H;
  for (let i = 0; i < n; i++) {
    const x = 0.1 + (i * (L - 0.2)) / (n - 1);
    for (const z of [-W / 2 + 0.03, W / 2 - 0.03]) {
      const leg = box(0.05, legH, 0.05, metal);
      leg.position.set(x, legH / 2, z);
      g.add(leg);
    }
    const brace = box(0.04, 0.04, W - 0.06, metal);
    brace.position.set(x, 0.18, 0);
    g.add(brace);
  }
  // Tope.
  const stop = Number(q.tope ?? 0);
  if (stop > 0 && stop < L) {
    const post = box(0.04, GUARD_H + 0.08, W + 0.06, mat(COL.warn));
    post.position.set(stop + 0.02, DECK_Y + (GUARD_H + 0.08) / 2, 0);
    g.add(post);
  }
  const pieces = new THREE.Group();
  g.add(pieces);
  const len = Math.max(0.02, Number(q.pieza));
  const H = (len * 2) / 3;
  return {
    group: g,
    belt: tex,
    rollers,
    rollerR: R,
    pieces,
    L,
    W,
    len,
    sA: Number(q.sensorA),
    sB: Number(q.sensorB),
    size: [L, W],
    makePiece: () => cardboardBox(len, H, H),
    pieceY: DECK_Y + H / 2,
    // Fotocelda montada en el bastidor del lado +z, con el haz cruzando la banda.
    sensor: (key) => {
      const eye = photoEye(W + 0.06);
      eye.rotation.y = Math.PI;
      eye.position.set(key === "sensorB" ? Number(q.sensorB) : Number(q.sensorA), DECK_Y - 0.02, W / 2 + 0.02 + 0.037);
      return eye;
    },
  };
}

function buildTank(p, spec) {
  const R = 0.6;
  const H = 1.6;
  const g = new THREE.Group();
  // Tolva: cono hacia abajo sobre cuatro patas, con la salida al pie.
  const cone = /cono|tolva/i.test(String(p?.forma ?? ""));
  const rb = cone ? 0.14 : R;
  const shellM = mat(COL.tank, { transparent: true, opacity: 0.28, roughness: 0.2, depthWrite: false });
  const shell = new THREE.Mesh(new THREE.CylinderGeometry(R, rb, H, 40, 1, cone), shellM);
  shell.position.y = H / 2 + 0.2;
  const water = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.97, rb * 0.97, 1, 40), mat(COL.water, { transparent: true, opacity: 0.85 }));
  water.position.y = 0.2;
  const base = cone ? new THREE.Group() : cyl(R + 0.05, 0.2, mat(COL.frame), 40);
  base.position.y = 0.1;
  if (cone) {
    for (const [lx, lz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const leg = box(0.05, H * 0.75, 0.05, mat(COL.frame));
      leg.position.set(lx * R * 0.72, H * 0.375 - 0.1, lz * R * 0.72);
      g.add(leg);
    }
    const ring = new THREE.Mesh(new THREE.TorusGeometry(R * 0.98, 0.025, 8, 40), mat(COL.frame));
    ring.rotation.x = Math.PI / 2;
    ring.position.y = H * 0.75 + 0.2;
    const outlet = cyl(0.05, 0.25, mat(COL.roller), 14);
    outlet.position.y = 0.08;
    g.add(ring, outlet);
  }
  const rim = new THREE.Mesh(new THREE.TorusGeometry(R, 0.02, 8, 48), mat(COL.frame));
  rim.rotation.x = Math.PI / 2;
  rim.position.y = H + 0.2;
  if (!cone) {
    // Tapa con boca de inspección, base de concreto y escalera de gato atrás.
    const lid = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.4, R + 0.01, 0.12, 40, 1, true), mat(COL.tank, { roughness: 0.4, side: THREE.DoubleSide }));
    lid.position.y = H + 0.26;
    const hatch = cyl(R * 0.4, 0.05, mat(0x3a4048, { metalness: 0.4 }), 32);
    hatch.position.y = H + 0.34;
    const pad = box(2 * R + 0.3, 0.12, 2 * R + 0.3, mat(0xa9adb2, { roughness: 0.95, metalness: 0, map: tex("concreto", 1.5, 1.5) }));
    pad.position.y = 0.06;
    base.position.y = 0.14;
    base.scale.y = 0.6;
    const lad = new THREE.Group();
    const ladM = mat(0x9aa3ad, { metalness: 0.6 });
    for (const lx of [-0.17, 0.17]) {
      const rail = box(0.03, H + 0.35, 0.03, ladM);
      rail.position.set(lx, (H + 0.35) / 2 + 0.1, 0);
      lad.add(rail);
    }
    for (let y = 0.35; y < H + 0.4; y += 0.3) {
      const rung = cyl(0.012, 0.34, ladM, 8);
      rung.rotation.z = Math.PI / 2;
      rung.position.y = y;
      lad.add(rung);
    }
    lad.position.set(0, 0, -R - 0.06);
    g.add(lid, hatch, pad, lad);
  }
  // Bomba al costado con su caño al tanque.
  // Electrobomba al costado (la misma de la sala de bombas) con su descarga al
  // tanque, si lo llena un motor; si lo llena otro equipo (un filtro), solo la entrada.
  const pumpId = String(p?.bomba ?? "").split(".")[0];
  const motorFed = !spec || (spec.devices ?? []).some((q) => q.id === pumpId && FIELD.motor.has(q.type));
  const ep = electroPump(pumpId || "P", 0.36);
  ep.group.visible = motorFed;
  if (motorFed) ep.group.userData.focusId = pumpId;
  const px = R + 0.5;
  const pz = 0.12;
  ep.group.position.set(px, 0, pz);
  ep.group.scale.setScalar(0.85);
  const holder = new THREE.Group();
  holder.rotation.y = Math.PI / 2;
  holder.position.set(px, 0.36 * 0.85, pz - 0.02 * 0.85);
  const impeller = new THREE.Group();
  const hub = cyl(0.04, 0.05, PUMP.black, 16);
  hub.rotation.z = Math.PI / 2;
  const key = box(0.05, 0.09, 0.016, mat(0xffb020));
  impeller.add(hub, key);
  holder.add(impeller);
  const zd = pz - 0.16 * 0.85;
  const pipeM = mat(0x3d6585, { metalness: 0.3 });
  const pipe = run([[px, ep.dischargeY * 0.85, zd], [px, H + 0.35, zd], [R * 0.55, H + 0.35, zd], [R * 0.55, H + 0.15, zd]], 0.035, pipeM);
  const pipeTop = checkValve(0.035);
  pipeTop.position.set(px, 0.75, zd);
  holder.visible = pipe.visible = pipeTop.visible = motorFed;
  g.add(shell, water, base, rim, ep.group, holder, pipe, pipeTop);
  // Radio de la pared a una altura relativa (0 = fondo, 1 = borde), para montar sensores.
  const wallR = (k) => rb + (R - rb) * Math.max(0, Math.min(1, k));
  return { group: g, water, impeller, fan: ep.fan, H, R, cone, wallR, size: [2 * R + 0.8, 2 * R] };
}

function buildDoor(p) {
  const A = Math.max(1, Number(p.ancho ?? 3));
  const Hd = 2.2;
  const g = new THREE.Group();
  const post = mat(COL.post);
  for (const x of [0, A]) {
    const s = box(0.12, Hd + 0.2, 0.12, post);
    s.position.set(x, (Hd + 0.2) / 2, 0);
    g.add(s);
  }
  const beam = box(2 * A + 0.3, 0.12, 0.12, post);
  beam.position.set(A, Hd + 0.26, 0);
  g.add(beam);
  const panel = box(A - 0.1, Hd, 0.06, mat(COL.door, { metalness: 0.4 }));
  panel.position.set(A / 2, Hd / 2 + 0.05, 0.12);
  g.add(panel);
  // Haz de la fotocelda y la persona.
  const ray = box(A - 0.12, 0.02, 0.02, new THREE.MeshBasicMaterial({ color: 0xff3b26, transparent: true, opacity: 0.8 }));
  ray.position.set(A / 2, 0.6, -0.2);
  const person = new THREE.Group();
  const torso = cyl(0.18, 1.1, mat(0x4a6f99), 16);
  torso.position.y = 0.95;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.15, 16, 12), mat(COL.person));
  head.position.y = 1.65;
  person.add(torso, head);
  person.position.set(A / 2, 0, -0.5);
  g.add(ray, person);
  return { group: g, panel, ray, person, A, size: [2 * A, 1] };
}

// Cilindro de doble efecto ISO 15552 (Ø 50 mm, carrera 300 mm) sobre panel
// ranurado de aluminio tipo Learnline (1,10 × 0,70 m para 1 cilindro, o
// banco compartido personalizable en ancho/alto y posición de cada cilindro).
// Todas las medidas principales son múltiplos de 2,5 cm (0,025 m).
const CYL_SLOT = 1.0;
const CYL_BOX = { w: 0.85, h: 0.25, yOff: 0.175 }; // envolvente del cilindro + sensores (desde [lx, ly])
const CYL = { y: 1.15, z: 0.075, capSize: 0.075, capLen: 0.05, tubeR: 0.025, rear: 0.15, front: 0.6, S: 0.3, rodOut: 0.05, headR: 0.025 };
function buildCylinder(_p, _spec, count = 1, boardCfg = null) {
  const { y, z, S, capSize, capLen, tubeR, rear, front } = CYL;
  const g = new THREE.Group();
  const alu = mat(0xc9ced5, { metalness: 0.3, roughness: 0.45 });
  const dark = mat(0x23272d, { roughness: 0.5 });
  const blue = mat(0x3a5f8f, { roughness: 0.45 });
  const steel = mat(0xd5dbe1, { metalness: 0.35, roughness: 0.3 });
  const chrome = mat(0xf2f4f6, { metalness: 0.45, roughness: 0.15 });
  const n = Math.max(1, Math.round(count));
  const sz = Array.isArray(boardCfg?.size) ? boardCfg.size : null;
  const PW = sz ? Math.max(1.0, Math.min(4.5, q25(Number(sz[0]) || n * CYL_SLOT + 0.1))) : n * CYL_SLOT + 0.1;
  const PH = sz ? Math.max(0.4, Math.min(1.6, q25(Number(sz[1]) || 0.7))) : 0.7;
  // Laboratorio: la placa va montada en el tablero del banco (sin patas, desde y = 0).
  const onLab = !!boardCfg?.lab;
  const yBottom = onLab ? 0 : Math.max(0.25, q25(1.45 - PH));
  const yTop = yBottom + PH;
  const panel = box(PW, PH, 0.025, alu);
  panel.position.set(PW / 2, yBottom + PH / 2, -0.025);
  // Laboratorio: los cilindros van directo sobre el tablero (sin placa ranurada propia).
  if (!onLab) g.add(panel);
  for (let sy = yBottom + 0.05; !onLab && sy <= yTop - 0.05 + 1e-6; sy += 0.1) {
    const slot = box(PW - 0.1, 0.0125, 0.006, mat(0x8a929c));
    slot.position.set(PW / 2, +sy.toFixed(4), -0.011);
    g.add(slot);
  }
  for (const px of onLab ? [] : [0.025, PW - 0.025]) {
    const post = box(0.05, yTop, 0.05, alu);
    post.position.set(px, yTop / 2, -0.025);
    const foot = box(0.05, 0.05, 0.45, alu);
    foot.position.set(px, 0.025, 0.05);
    g.add(post, foot);
  }
  const midCount = onLab ? 0 : Math.max(0, Math.floor((PW - 0.5) / 1.5));
  for (let m = 1; m <= midCount; m++) {
    const mx = q25((m * PW) / (midCount + 1));
    const midPost = box(0.05, yTop, 0.025, alu);
    midPost.position.set(mx, yTop / 2, -0.05);
    g.add(midPost);
  }
  if (!onLab) {
    const beam = box(PW - 0.1, 0.05, 0.05, alu);
    beam.position.set(PW / 2, 0.025, -0.025);
    g.add(beam);
  }
  const tubeLen = front - rear - 2 * capLen;
  const slots = [];
  for (let i = 0; i < n; i++) {
    const c = new THREE.Group();
    const pos = boardCfg?.coords?.[i];
    const lx = pos ? Math.max(0.05, Math.min(PW - CYL_BOX.w - 0.05, q25(Number(pos[0]) || 0.15))) : 0.15 + i * CYL_SLOT;
    const ly = pos ? Math.max(0.2, Math.min(PH - 0.075, q25(Number(pos[1]) || 0.4))) : Math.min(PH - 0.075, 0.4);
    c.position.set(lx - rear, yBottom + ly - y, 0);
    g.add(c);
    // Soportes con perilla azul de fijación rápida al panel ranurado.
    for (const x of [rear + capLen / 2, front - capLen / 2]) {
      const brk = box(0.05, 0.075, 0.075, dark);
      brk.position.set(x, y - 0.05, z - 0.05);
      const knob = cyl(0.025, 0.025, blue, 16);
      knob.rotation.x = Math.PI / 2;
      knob.position.set(x, y - 0.075, z);
      c.add(brk, knob);
    }
    // Tapas cuadradas ISO 15552, tubo de aluminio/acero y conectores azules.
    const capA = box(capLen, capSize, capSize, dark);
    capA.position.set(rear + capLen / 2, y, z);
    const tube = cyl(tubeR, tubeLen, steel, 32);
    tube.rotation.z = Math.PI / 2;
    tube.position.set(rear + capLen + tubeLen / 2, y, z);
    const capB = box(capLen, capSize, capSize, dark);
    capB.position.set(front - capLen / 2, y, z);
    const neck = cyl(0.025, 0.025, dark, 24);
    neck.rotation.z = Math.PI / 2;
    neck.position.set(front + 0.0125, y, z);
    c.add(capA, tube, capB, neck);
    for (const x of [rear + capLen / 2, front - capLen / 2]) {
      const fit = cyl(0.0125, 0.025, blue, 12);
      fit.position.set(x, y + capSize / 2 + 0.0125, z);
      c.add(fit);
    }
    // Vástago cromado (Ø 2,5 cm, se escala con la carrera) y cabeza redondeada.
    const rod = cyl(0.0125, 1, chrome, 20);
    rod.rotation.z = Math.PI / 2;
    const tip = new THREE.Group();
    const nut = cyl(0.025, 0.025, steel, 6);
    nut.rotation.z = Math.PI / 2;
    const head = new THREE.Mesh(new THREE.SphereGeometry(CYL.headR, 24, 16), chrome);
    head.position.x = 0.025;
    tip.add(nut, head);
    c.add(rod, tip);
    slots.push({ cyl: c, rod, tip, lx, ly, slotX: lx - rear });
  }
  return { group: g, slots, w: PW, h: PH, yBottom, yTop, cyl: slots[0].cyl, rod: slots[0].rod, tip: slots[0].tip, S, size: [PW, 0.45] };
}

/** Posición x de la cabeza del vástago para una posición 0..1. */
const headX = (pos) => CYL.front + CYL.rodOut + pos * CYL.S;

/**
 * Final de carrera de rodillo (tipo XCKJ, 5 × 7,5 × 5 cm): cuerpo metálico con
 * su tapa y piloto al frente, cabezal giratorio negro arriba y prensaestopa
 * abajo. La palanca sale del eje del cabezal y apunta a +y con el rodillo en
 * y = 0.05; el cuerpo queda debajo. Origen: a la altura del eje, detrás de la
 * palanca.
 */
function rollerSwitch() {
  const g = new THREE.Group();
  const metal = mat(0x9aa3ad, { metalness: 0.6, roughness: 0.35 });
  const body = box(0.05, 0.075, 0.05, metal);
  body.position.y = -0.0675;
  const cover = box(0.04, 0.06, 0.004, mat(0x5b6470, { metalness: 0.4, roughness: 0.4 }));
  cover.position.set(0, -0.0675, 0.026);
  const head = box(0.05, 0.025, 0.05, mat(0x1b1e22, { roughness: 0.5 }));
  head.position.y = -0.0175;
  const shaft = cyl(0.008, 0.012, metal, 12);
  shaft.rotation.x = Math.PI / 2;
  shaft.position.set(0, -0.0175, 0.028);
  const gland = cyl(0.0125, 0.025, mat(0x1b1e22, { roughness: 0.6 }), 12);
  gland.position.y = -0.1175;
  const lever = new THREE.Group();
  lever.position.set(0, -0.0175, 0.034);
  const arm = box(0.01, 0.0675, 0.006, metal);
  arm.position.y = 0.03375;
  const roller = cyl(0.0125, 0.0125, mat(0x2a2e33), 16);
  roller.rotation.x = Math.PI / 2;
  roller.position.set(0, 0.0675, 0.004);
  lever.add(arm, roller);
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.006, 10, 8), mat(COL.off, { emissive: 0x000000 }));
  lamp.position.set(0.01, -0.05, 0.029);
  g.add(body, cover, head, shaft, gland, lever, lamp);
  g.userData.lamp = lamp;
  g.userData.lever = lever;
  return g;
}

// ------------------------------------------------------------ vista
const V = {
  ready: false,
  visible: false,
  objects: new Map(), // id -> { type, model, beacons }
  sig: "",
  snap: null,
  snapWall: 0,
  simRate: 1,
  frames: [],
};

/** Cielo: degradado vertical de la parte alta al horizonte. */
function skyTexture(p) {
  const c = document.createElement("canvas");
  c.width = 4;
  c.height = 256;
  const g = c.getContext("2d");
  const gr = g.createLinearGradient(0, 0, 0, 256);
  gr.addColorStop(0, p.top);
  gr.addColorStop(0.62, p.horizon);
  gr.addColorStop(1, p.horizon);
  g.fillStyle = gr;
  g.fillRect(0, 0, 4, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Losa de concreto: grano fino y juntas de dilatación cada 2 m (una baldosa = 2 m). */
function slabTexture(p) {
  const N = 256;
  const c = document.createElement("canvas");
  c.width = c.height = N;
  const g = c.getContext("2d");
  g.fillStyle = p.slab;
  g.fillRect(0, 0, N, N);
  // Grano determinista (no cambia entre aperturas).
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 2600; i++) {
    const v = rnd() < 0.5 ? 0 : 255;
    g.fillStyle = `rgba(${v},${v},${v},${p.grain * rnd()})`;
    g.fillRect(rnd() * N, rnd() * N, 1 + rnd() * 2, 1 + rnd() * 2);
  }
  g.strokeStyle = p.joint;
  g.lineWidth = 2;
  g.strokeRect(1, 1, N - 2, N - 2);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(80, 80);
  t.anisotropy = V.renderer?.capabilities.getMaxAnisotropy?.() ?? 4;
  return t;
}

let SHADOW_TEX = null;
/** Sombra de contacto horneada bajo cada equipo: un degradado radial sobre el piso. */
/**
 * Sombra de contacto: mancha oscura difusa con la forma de la huella
 * (rectángulo con bordes muy suaves), compartida por todas. softShadow(w, d)
 * devuelve el plano listo para poner a ras del piso o de la losa.
 */
function softShadowTex() {
  if (!SHADOW_TEX) {
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const g = c.getContext("2d");
    g.filter = "blur(14px)";
    g.fillStyle = "rgba(0,0,0,0.42)";
    g.beginPath();
    g.roundRect(28, 28, 72, 72, 16);
    g.fill();
    SHADOW_TEX = new THREE.CanvasTexture(c);
  }
  return SHADOW_TEX;
}
let SHADOW_MAT = null;
function softShadow(w, d, strength = 1) {
  // Más tenue que antes: el sol ya proyecta sombras reales; esta solo asienta el equipo en la losa.
  SHADOW_MAT ??= new THREE.MeshBasicMaterial({ map: softShadowTex(), transparent: true, opacity: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  const m = strength === 1 ? SHADOW_MAT : SHADOW_MAT.clone();
  if (strength !== 1) m.opacity = 0.6 * strength;
  // La mancha ocupa el 56 % central del lienzo: se agranda para que el
  // centro oscuro cubra la huella y el borde difuso la rodee.
  const sh = new THREE.Mesh(new THREE.PlaneGeometry(w / 0.62 + 0.15, d / 0.62 + 0.15), m);
  sh.rotation.x = -Math.PI / 2;
  sh.userData.isShadow = true;
  sh.renderOrder = -1;
  return sh;
}
/** true si el objeto es solo tubos o cables (grupos hechos con run/flowRun). */
function onlyRuns(obj) {
  let any = false;
  let other = false;
  const walk = (o, inRun) => {
    const r = inRun || !!o.userData?.isRun;
    if (o.isMesh) {
      if (r) any = true;
      else other = true;
    }
    for (const c of o.children) walk(c, r);
  };
  walk(obj, false);
  return any && !other;
}
function contactShadows(root) {
  const box3 = new THREE.Box3();
  for (const obj of [...root.children]) {
    if (obj.userData.isLabel || obj.userData.isShadow) continue;
    box3.setFromObject(obj, true);
    if (box3.isEmpty() || box3.min.y > 0.6) continue; // solo lo que apoya en el piso
    const w = box3.max.x - box3.min.x;
    const d = box3.max.z - box3.min.z;
    const h = box3.max.y - box3.min.y;
    // Tuberías y canalizaciones a ras de piso no proyectan sombra.
    if (!(w > 0.05 && d > 0.05) || h < 0.25) continue;
    // Recorridos largos y angostos (canalizaciones con soportes): la mancha
    // sería una franja negra; los soportes ya proyectan la sombra del sol.
    if (Math.max(w, d) / Math.min(w, d) > 5 && Math.min(w, d) < 1.2) continue;
    // Solo tubos y cables (recorridos): su caja es casi toda aire.
    if (onlyRuns(obj)) continue;
    // Lo muy grande (el edificio) lleva una sombra más tenue, solo de borde.
    const sh = softShadow(w, d, w > 8 || d > 8 ? 0.7 : 1);
    sh.position.set((box3.min.x + box3.max.x) / 2, 0.004, (box3.min.z + box3.max.z) / 2);
    root.add(sh);
  }
}

/**
 * Sombras del sol: los equipos las proyectan sobre la losa y entre ellos. El
 * tablero solo las proyecta (por dentro se ve con la luz ambiente, sin la
 * sombra de su propio techo). La cámara de sombra encuadra la planta.
 */
function sunShadows(root) {
  const sun = V.sun;
  if (!sun) return;
  root.traverse((o) => {
    if (!o.isMesh || o.userData.isLabel || o.userData.isShadow) return;
    const m = o.material;
    o.castShadow = !(m?.transparent && (m.opacity ?? 1) < 0.6);
    o.receiveShadow = true;
  });
  V.panel?.group.traverse((o) => {
    if (o.isMesh) o.receiveShadow = false;
  });
  const bb = new THREE.Box3();
  for (const o of root.children) if (!o.userData.isLabel && !o.userData.isShadow) bb.expandByObject(o);
  if (bb.isEmpty()) return;
  const c = bb.getCenter(new THREE.Vector3());
  const sz = bb.getSize(new THREE.Vector3());
  const r = Math.min(30, Math.max(3, Math.hypot(sz.x, sz.z) / 2 + sz.y * 0.4 + 0.5));
  const dir = V.sunDir;
  sun.target.position.copy(c);
  sun.position.copy(c).addScaledVector(dir, r * 2 + sz.y);
  const cam = sun.shadow.camera;
  cam.left = -r;
  cam.right = r;
  cam.top = r;
  cam.bottom = -r;
  cam.near = 0.1;
  cam.far = r * 4 + sz.y * 2;
  cam.updateProjectionMatrix();
  sun.shadow.needsUpdate = true;
}

/**
 * Con sizeAttenuation: false la escala del padre sigue multiplicando al rótulo:
 * se compensa para que todos midan lo mismo en pantalla.
 */
function normalizeLabels(root) {
  const ws = new THREE.Vector3();
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!o.userData?.isLabel || !o.parent) return;
    o.parent.getWorldScale(ws);
    const [bw, bh] = o.userData.base;
    o.scale.set(bw / (Math.abs(ws.x) || 1), bh / (Math.abs(ws.y) || 1), 1);
  });
}

/**
 * Laboratorio: selector del módulo PLC que va en la mesa del banco
 * (JwsimLab.plcOptions: JWPLC Basic, otros a futuro, o sin PLC con relés).
 * Solo se ve con un banco que admite módulos.
 */
function setupLabPlc(canvas) {
  const host = canvas.parentElement;
  const box = document.createElement("label");
  box.className = "view3d-labplc";
  box.hidden = true;
  box.title = "Módulo PLC de la mesa: cambiarlo quita los cables banana del PLC anterior";
  box.innerHTML = `<span class="lp-plc">Módulo PLC</span><select id="view3d-labplc" class="lp-plc"></select><button type="button" id="view3d-labedit" class="small" title="Editor de bornes: arrastre un borne para moverlo; elíjalo para cambiar su rótulo">Editar bornes</button>`;
  host.append(box);
  const sel = box.querySelector("select");
  const editBtn = box.querySelector("#view3d-labedit");
  // Panel del editor de bornes (arriba a la izquierda, bajo «Caminar»).
  const ed = document.createElement("div");
  ed.className = "view3d-labedit";
  ed.hidden = true;
  host.append(ed);
  V.labEdit = { on: false, sel: null };
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  V.labPlcUi = () => {
    const kit = V.panel?.kit;
    const opts = kit ? (window.JwsimLab?.plcOptions?.(kit.kind) ?? []) : [];
    box.hidden = !kit;
    if (!kit) {
      V.labEdit.on = false;
      V.labEditUi();
      return;
    }
    for (const el of box.querySelectorAll(".lp-plc")) el.hidden = !opts.length;
    if (opts.length) {
      sel.innerHTML = opts.map((o) => `<option value="${esc(o.id)}">${esc(o.name)}</option>`).join("");
      sel.value = kit.plc ?? opts[0].id;
    }
    V.labEditUi();
  };
  V.labEditUi = () => {
    editBtn.classList.toggle("on", V.labEdit.on);
    editBtn.textContent = V.labEdit.on ? "Terminar edición" : "Editar bornes";
    ed.hidden = !V.labEdit.on;
    if (!V.labEdit.on) return;
    const j = (V.panel?.labJacks ?? []).find((q) => q.key === V.labEdit.sel);
    const n = Object.keys(window.JwsimScene?.lab?.()?.jacks ?? {}).length;
    ed.innerHTML =
      `<b>Editor de bornes</b><p>Arrastre un borne para moverlo (paso 5 mm). Elíjalo para cambiar su rótulo o su lugar exacto.</p>` +
      (j
        ? `<div class="le-row"><span>Borne</span><code>${esc(j.key)}</code></div>` +
          `<label class="le-row"><span>Rótulo</span><input data-le="short" maxlength="12" value="${esc(j.short)}"></label>` +
          `<label class="le-row"><span>X (m)</span><input data-le="x" type="number" step="0.005" value="${+j.x.toFixed(3)}"></label>` +
          `<label class="le-row"><span>Y (m)</span><input data-le="y" type="number" step="0.005" value="${+j.y.toFixed(3)}"></label>` +
          `<div class="le-row"><button type="button" class="small" data-le-act="reset" ${j.edited ? "" : "disabled"}>Restablecer</button></div>`
        : `<p class="le-none">Ningún borne elegido.</p>`) +
      `<div class="le-row le-foot"><span>${n} borne${n === 1 ? "" : "s"} cambiado${n === 1 ? "" : "s"}</span><button type="button" class="small" data-le-act="copy" ${n ? "" : "disabled"}>Copiar disposición</button><button type="button" class="small" data-le-act="all" ${n ? "" : "disabled"}>Restablecer todo</button></div>`;
  };
  editBtn.addEventListener("click", () => {
    V.labEdit.on = !V.labEdit.on;
    V.lab.from = null;
    V.lab.cord = null;
    if (!V.labEdit.on) V.labEdit.sel = null;
    V.paintLab?.();
    V.labEditUi();
  });
  ed.addEventListener("change", (e) => {
    const k = e.target?.dataset?.le;
    if (!k || !V.labEdit.sel) return;
    const v = e.target.value;
    const r = window.JwsimScene?.setLabJack?.(V.labEdit.sel, k === "short" ? { short: v } : { [k]: Number(v) });
    if (r?.error) window.consoleWrite?.(`[jwsim] ${r.error}\n`, "fatal");
  });
  ed.addEventListener("click", async (e) => {
    const act = e.target?.dataset?.leAct;
    if (!act) return;
    const Sc = window.JwsimScene;
    if (act === "reset" && V.labEdit.sel) Sc?.setLabJack?.(V.labEdit.sel, null);
    else if (act === "all") for (const k of Object.keys(Sc?.lab?.()?.jacks ?? {})) Sc?.setLabJack?.(k, null);
    else if (act === "copy") {
      const txt = JSON.stringify(Sc?.lab?.()?.jacks ?? {}, null, 2);
      try {
        await navigator.clipboard.writeText(txt);
        window.consoleWrite?.(`[jwsim] Laboratorio: disposición de los bornes copiada (plant3d.lab.jacks).\n`, "sys");
      } catch {
        window.consoleWrite?.(`${txt}\n`, "sys");
      }
    }
  });
  sel.addEventListener("change", () => {
    const r = window.JwsimScene?.setLabPlc?.(sel.value);
    if (r?.error) {
      window.consoleWrite?.(`[jwsim] ${r.error}
`, "fatal");
      V.labPlcUi();
      return;
    }
    const name = sel.selectedOptions[0]?.textContent ?? sel.value;
    window.consoleWrite?.(`[jwsim] Laboratorio: módulo PLC «${name}». Los cables banana del PLC anterior se quitaron.
`, "sys");
  });
}

/**
 * Modo «Presentación» (para mostrarle la planta a un cliente): la cámara gira
 * despacio alrededor de la planta, sin rótulos ni botones, con la marca abajo.
 * Cualquier clic, rueda o tecla lo termina.
 */
function setupShowcase(canvas) {
  const host = canvas.parentElement;
  const btn = document.createElement("button");
  btn.id = "view3d-show";
  btn.type = "button";
  btn.className = "view3d-show";
  btn.textContent = "▶ Presentación";
  btn.title = "Presentación: la cámara recorre la planta sola, sin rótulos (clic o Esc para salir). Arrástrelo para moverlo; doble clic lo devuelve arriba al centro";
  btn.setAttribute("aria-pressed", "false");
  const brand = document.createElement("div");
  brand.className = "view3d-brand";
  brand.hidden = true;
  brand.innerHTML = `<b>JW CONTROL</b><span>JWPLC Sim · Planta 3D</span>`;
  host.append(btn, brand);
  // Se arrastra a otro lugar (arriba al centro a veces tapa); recuerda dónde.
  const POS_KEY = "jwsim.view3d.showPos";
  const placeBtn = (fx, fy) => {
    const r = host.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const x = Math.max(4, Math.min(r.width - btn.offsetWidth - 4, fx * r.width));
    const y = Math.max(4, Math.min(r.height - btn.offsetHeight - 4, fy * r.height));
    btn.style.left = `${x}px`;
    btn.style.top = `${y}px`;
    btn.style.transform = "none";
  };
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(POS_KEY) ?? "null");
  } catch {}
  if (Array.isArray(saved)) requestAnimationFrame(() => placeBtn(saved[0], saved[1]));
  new ResizeObserver(() => Array.isArray(saved) && placeBtn(saved[0], saved[1])).observe(host);
  let drag = null;
  let dragged = false;
  btn.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const b = btn.getBoundingClientRect();
    drag = { x: e.clientX, y: e.clientY, dx: e.clientX - b.left, dy: e.clientY - b.top, on: false };
    dragged = false;
    btn.setPointerCapture(e.pointerId);
  });
  btn.addEventListener("pointermove", (e) => {
    if (!drag) return;
    if (!drag.on && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
    drag.on = true;
    btn.classList.add("dragging");
    const r = host.getBoundingClientRect();
    saved = [(e.clientX - drag.dx - r.left) / r.width, (e.clientY - drag.dy - r.top) / r.height];
    placeBtn(saved[0], saved[1]);
  });
  const endDrag = () => {
    if (drag?.on) {
      dragged = true;
      try {
        localStorage.setItem(POS_KEY, JSON.stringify(saved));
      } catch {}
    }
    drag = null;
    btn.classList.remove("dragging");
  };
  btn.addEventListener("pointerup", endDrag);
  btn.addEventListener("pointercancel", endDrag);
  // Doble clic: vuelve arriba al centro.
  btn.addEventListener("dblclick", (e) => {
    e.preventDefault();
    saved = null;
    try {
      localStorage.removeItem(POS_KEY);
    } catch {}
    btn.style.left = btn.style.top = btn.style.transform = "";
  });
  let labelsBefore = true;
  const set = (on) => {
    if (on === !!V.showcase) return;
    if (on && V.walk?.active) return;
    V.showcase = on;
    btn.classList.toggle("on", on);
    btn.setAttribute("aria-pressed", String(on));
    btn.textContent = on ? "■ Salir" : "▶ Presentación";
    host.classList.toggle("showcase", on);
    brand.hidden = !on;
    if (on) {
      labelsBefore = V.labelsOn;
      setLabels(false);
      V.armarUi?.setOn(false);
      V.userMoved = true;
      // Centro de la planta (o del tablero si es un banco de trabajo).
      const bb = V.fitBox ?? new THREE.Box3().setFromObject(V.root);
      if (!bb.isEmpty()) {
        const c = bb.getCenter(new THREE.Vector3());
        const sz = bb.getSize(new THREE.Vector3());
        V.controls.target.set(c.x, V.focus ? V.focus - 0.4 : Math.min(c.y, Math.max(0.8, sz.y * 0.35)), c.z);
      }
    } else setLabels(labelsBefore);
    V.controls.autoRotate = on;
    V.controls.autoRotateSpeed = 0.55;
    V.controls.update();
  };
  btn.addEventListener("click", () => {
    // Al soltarlo tras arrastrarlo no se activa.
    if (dragged) {
      dragged = false;
      return;
    }
    set(!V.showcase);
  });
  const stop = () => V.showcase && set(false);
  canvas.addEventListener("pointerdown", stop, { capture: true });
  canvas.addEventListener("wheel", stop, { passive: true });
  window.addEventListener("keydown", (e) => {
    if (V.showcase && e.key === "Escape") {
      set(false);
      e.preventDefault();
    }
  });
  V.setShowcase = set;
}

/** Muestra u oculta todos los rótulos de la planta. */
function setLabels(on) {
  V.labelsOn = on;
  V.root?.traverse((o) => {
    if (o.userData?.isLabel) o.visible = on;
  });
  try {
    localStorage.setItem("jwsim.3dLabels", on ? "1" : "0");
  } catch {}
  const b = document.getElementById("view3d-labels");
  if (b) {
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", String(on));
  }
}

function init() {
  const canvas = document.getElementById("view3d-canvas");
  try {
    V.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  } catch {
    V.failed = true;
    const msg = document.getElementById("view3d-empty");
    msg.textContent = "La vista 3D necesita WebGL y este equipo no lo ofrece (controlador de video o acceso remoto). La simulación sigue igual en Placa y Escena.";
    msg.hidden = false;
    return;
  }
  V.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  const isDark = () => {
    const m = document.querySelector('meta[name="color-scheme"]')?.content;
    if (m === "dark") return true;
    if (m === "light") return false;
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  };
  // Entorno: cielo en degradado, losa de concreto con juntas, luz de día con
  // reflejos suaves (RoomEnvironment) y tono fílmico. Sin sombras en tiempo
  // real: cada equipo lleva una sombra de contacto horneada (contactShadows).
  const pal = (dark) =>
    dark
      ? { top: "#0b0e12", horizon: "#1d232b", fog: 0x1d232b, slab: "#2a2f36", joint: "rgba(0,0,0,0.35)", grain: 0.10, hemi: 0.55, sun: 1.1, env: 0.35 }
      : { top: "#8db4de", horizon: "#e3eaf2", fog: 0xe3eaf2, slab: "#c3c6ca", joint: "rgba(70,75,82,0.35)", grain: 0.07, hemi: 0.45, sun: 2.8, env: 0.32 };
  const c0 = pal(isDark());
  V.renderer.toneMapping = THREE.ACESFilmicToneMapping;
  V.renderer.toneMappingExposure = 0.82;
  V.scene = new THREE.Scene();
  V.scene.background = skyTexture(c0);
  V.scene.fog = new THREE.Fog(c0.fog, 26, 70);
  const pmrem = new THREE.PMREMGenerator(V.renderer);
  V.envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  V.scene.environment = V.envMap;
  V.scene.environmentIntensity = c0.env;
  V.palette = pal;
  V.isDark = isDark;
  V.camera = new THREE.PerspectiveCamera(45, 1, 0.05, 200);
  V.camera.position.set(4, 5, 9);
  V.controls = new OrbitControls(V.camera, canvas);
  V.controls.target.set(3, 0.6, 0);
  V.controls.maxPolarAngle = Math.PI / 2 - 0.05;
  // Si el usuario giró o acercó, el encuadre automático ya no lo pisa.
  V.controls.addEventListener("start", () => {
    V.userMoved = true;
    V.afterDoor = null;
  });
  const hemi = new THREE.HemisphereLight(0xe8f0fa, 0x3a3f46, c0.hemi);
  V.scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff4e2, c0.sun);
  // Sol de media mañana, adelante a la izquierda: ilumina el frente de los
  // equipos y la sombra cae hacia atrás a la derecha, donde se ve.
  V.sunDir = new THREE.Vector3(-5, 11, 7).normalize();
  sun.position.copy(V.sunDir).multiplyScalar(14);
  V.scene.add(sun, sun.target);
  // Sombras del sol en tiempo real (suaves); si la vista no llega a 24 FPS se
  // apagan junto con los reflejos (checkQuality).
  V.renderer.shadowMap.enabled = true;
  V.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  sun.shadow.radius = 3;
  V.sun = sun;
  const floorMat = new THREE.MeshStandardMaterial({ map: slabTexture(c0), roughness: 0.92, metalness: 0, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 });
  // El piso de la escena cede ante cualquier losa importada a ras de 0 (sin parpadeo entre los dos).
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(160, 160), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  V.scene.add(floor);
  const apply3dTheme = (dark) => {
    const p = pal(dark);
    V.scene.background?.dispose?.();
    V.scene.background = skyTexture(p);
    V.scene.fog.color.setHex(p.fog);
    V.scene.environmentIntensity = p.env;
    hemi.intensity = V.lowQuality ? p.hemi * 1.6 : p.hemi;
    sun.intensity = p.sun;
    floorMat.map?.dispose?.();
    floorMat.map = slabTexture(p);
    floorMat.needsUpdate = true;
  };
  window.addEventListener("jwsim:themechange", (e) => apply3dTheme(!!e.detail?.dark));
  V.root = new THREE.Group();
  V.scene.add(V.root);
  try {
    V.labelsOn = localStorage.getItem("jwsim.3dLabels") !== "0";
  } catch {
    V.labelsOn = true;
  }
  document.getElementById("view3d-labels")?.addEventListener("click", () => setLabels(!V.labelsOn));
  setLabels(V.labelsOn);
  new ResizeObserver(resize).observe(canvas.parentElement);
  setupPicking(canvas);
  setupShowcase(canvas);
  setupLabPlc(canvas);
  V.armarUi = setupArmar({ V, refresh: () => window.Jwsim3D.show(true) });
  V.walk = setupCaminar({ V, host: canvas.parentElement, canvas });
  V.ready = true;
  loadBoard();
  requestAnimationFrame(frame);
}

/**
 * Clic sobre un mando o un equipo de campo en 3D: lo acciona igual que en el
 * esquema (pulsar mientras se mantiene, alternar, o pasar a la posición
 * siguiente). Solo con la simulación en marcha; si no, el clic gira la vista.
 */
function setupPicking(canvas) {
  const ray = new THREE.Raycaster();
  const ptr = new THREE.Vector2();
  const pickRay = (r) => {
    if (!V.hits?.length) return null;
    const hit = r.intersectObjects(V.hits.map((h) => h.mesh), false)[0];
    if (!hit) return null;
    // Evita accionar o resaltar mandos tapados por la puerta cerrada, la trasera del tablero o un muro.
    // Las piezas del mismo equipo (su contacto auxiliar, testigo o rótulo)
    // no tapan sus propios mandos: el guardamotor con el auxiliar al costado
    // no se podía accionar mirando de lado.
    const hid = V.hits.find((h) => h.mesh === hit.object)?.id;
    const delMismo = (o) => {
      for (let q = o; q; q = q.parent) if (q.userData?.panelDev != null || q.userData?.doorDev != null) return (q.userData.panelDev ?? q.userData.doorDev) === hid;
      return false;
    };
    const blockers = [];
    // traverseVisible: un grupo oculto (el candado de bloqueo cuando no está
    // puesto) dejaba sus mallas tapando lo que hay detrás.
    V.root?.traverseVisible((o) => {
      if (!o.isMesh || o.material?.visible === false || o.userData?.isLabel || o.userData?.isShadow || o.userData?.__isHi) return;
      if (o.material?.transparent && (o.material.opacity ?? 1) < 0.9) return;
      if (o === hit.object || o.parent === hit.object || delMismo(o)) return;
      blockers.push(o);
    });
    // Solo tapa una cara que mira a la cámara: con materiales de dos caras
    // (modelos GLB) el rayo que sale desde dentro de una pieza (p. ej. caminando
    // pegado a la puerta abierta) chocaba con su cara de atrás.
    // Tampoco tapa lo que queda más cerca que el plano de recorte de la cámara
    // (no se dibuja): pegado a la puerta abierta, su canto invisible bloqueaba
    // los guardamotores del extremo.
    const n = new THREE.Vector3();
    const fwd = V.camera.getWorldDirection(new THREE.Vector3());
    const camP = V.camera.getWorldPosition(new THREE.Vector3());
    const dibujado = (b) => n.copy(b.point).sub(camP).dot(fwd) > V.camera.near;
    const block = r.intersectObjects(blockers, false).find((b) => dibujado(b) && (!b.face || n.copy(b.face.normal).transformDirection(b.object.matrixWorld).dot(r.ray.direction) < 0));
    if (block && block.distance < hit.distance - 0.005) return null;
    return V.hits.find((h) => h.mesh === hit.object) ?? null;
  };
  V.pickRay = pickRay;
  const pick = (e) => {
    if (!V.hits?.length) return null;
    const r = canvas.getBoundingClientRect();
    ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ptr, V.camera);
    return pickRay(ray);
  };
  const pickIn = (e, meshes) => {
    if (!meshes.length) return null;
    const r = canvas.getBoundingClientRect();
    ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ptr, V.camera);
    return ray.intersectObjects(meshes, false)[0]?.object ?? null;
  };
  // Bornes del tablero cuando el multímetro está abierto en la planta.
  const termHit = (e) => {
    const ts = (V.panel?.diagTerms ?? []).filter((t) => t.mesh.visible);
    const o = pickIn(e, ts.map((t) => t.mesh));
    return o ? ts.find((t) => t.mesh === o) : null;
  };
  const folioHit = (e) => !!pickIn(e, V.panel?.folio ?? []);
  const rayCable = new THREE.Raycaster();
  rayCable.layers.set(5);
  // Gabinete mural: cable bajo el puntero (su índice en el esquema) o null.
  // Cada cable tiene un tubo invisible más grueso para acertarle; lo tapa lo
  // que esté delante (la puerta cerrada, un equipo).
  const cableHit = (e) => {
    const R = V.panel?.group.userData.rastro;
    if (!R?.cables.size) return null;
    if (!R.proxies) {
      R.proxies = [];
      const inv = new THREE.MeshBasicMaterial({ visible: false });
      const prox = (geo, padre, i) => {
        const m = new THREE.Mesh(geo, inv);
        m.visible = false;
        m.layers.set(5); // fuera de los demás rayos (caminar, mandos)
        m.userData.__proxy = i;
        padre.add(m);
        m.updateMatrixWorld(true);
        R.proxies.push(m);
      };
      for (const [i, r] of R.cables) {
        for (const t of r.tubos) prox(new THREE.TubeGeometry(t.c, Math.max(8, Math.ceil(t.c.getLength() / 0.006)), 0.006, 5, false), t.padre, i);
        const ruta = r.ruta ?? [];
        for (let k = 1; k < ruta.length; k++) prox(new THREE.TubeGeometry(new THREE.LineCurve3(new THREE.Vector3(...ruta[k - 1]), new THREE.Vector3(...ruta[k])), 1, 0.004, 5, false), V.panel.group, i);
      }
    }
    const r = canvas.getBoundingClientRect();
    ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ptr, V.camera);
    rayCable.setFromCamera(ptr, V.camera);
    // Primero los tubos propios de cada cable (salidas de borne, puerta), luego su camino por la canaleta.
    const hit = rayCable.intersectObjects(R.proxies, false)[0];
    if (!hit) return null;
    // Con la puerta cerrada no se ve el interior. Con la puerta abierta, el
    // cable se elige aunque pase por detrás de la tapa de una canaleta o de
    // un equipo (como en EPLAN): al tablero sin simulación no se lo acciona.
    if (V.panel.group.userData.door && !V.doorOpen) return null;
    return hit.object.userData.__proxy;
  };
  V.cableAt = (clientX, clientY) => cableHit({ clientX, clientY });
  // Laboratorio virtual: bornes banana y cables banana del tablero.
  // Borne bajo el puntero: su zona de clic o una clavija enchufada en él (la más cercana).
  const jackHit = (e) => {
    const js = V.panel?.labJacks ?? [];
    if (!js.length) return null;
    // Una clavija enchufada (va por delante): cuenta como su borne.
    const plugs = (V.panel?.cords ?? []).flatMap((c) => c.plugs ?? []);
    const po = plugs.length ? pickIn(e, plugs.map((q) => q.mesh)) : null;
    if (po) return js.find((j) => j.key === plugs.find((q) => q.mesh === po)?.end) ?? null;
    // Punto del plano de cada borne bajo el puntero (el tablero o la cara
    // inclinada del maletín del PLC): el borne más cercano dentro de su contorno.
    const r = canvas.getBoundingClientRect();
    ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ptr, V.camera);
    let best = null;
    let bd = 0.0135; // radio del contorno del borne
    const inv = new THREE.Matrix4();
    for (const j of js) {
      const jg = j.group ?? j.mesh.parent;
      jg.updateWorldMatrix(true, false);
      const local = ray.ray.clone().applyMatrix4(inv.copy(jg.matrixWorld).invert());
      if (Math.abs(local.direction.z) < 1e-6) continue;
      const tz = (0.012 - local.origin.z) / local.direction.z;
      if (tz < 0) continue;
      const d = Math.hypot(local.origin.x + local.direction.x * tz, local.origin.y + local.direction.y * tz);
      if (d < bd) {
        bd = d;
        best = j;
      }
    }
    if (!best) return null;
    // Tapado por otra cosa (la vista desde atrás, un poste): no cuenta. Los
    // cables banana no tapan: son finos y cuelgan justo delante de los bornes.
    const wp = best.mesh.getWorldPosition(new THREE.Vector3());
    const dist = ray.ray.origin.distanceTo(wp);
    const cordMeshes = new Set((V.panel?.cords ?? []).flatMap((c) => [...c.meshes, ...(c.plugs ?? []).map((q) => q.mesh)]));
    const blockers = [];
    // traverseVisible: un grupo oculto (el candado de bloqueo cuando no está
    // puesto) dejaba sus mallas tapando lo que hay detrás.
    V.root?.traverseVisible((o) => {
      if (!o.isMesh || o.material?.visible === false || o.userData?.isLabel || o.userData?.isShadow || o.userData?.__isHi || cordMeshes.has(o)) return;
      if (o.material?.visible === false || (o.material?.transparent && (o.material.opacity ?? 1) < 0.9)) return;
      if (o.parent === best.mesh.parent) return;
      blockers.push(o);
    });
    const hitB = ray.intersectObjects(blockers, false)[0];
    if (hitB && hitB.distance < dist - 0.02) return null;
    return best;
  };
  const cordHit = (e) => {
    const cs = V.panel?.cords ?? [];
    const o = cs.length ? pickIn(e, cs.flatMap((c) => c.meshes)) : null;
    return o ? cs.find((c) => c.meshes.includes(o)) : null;
  };
  const hoverMat = new THREE.MeshBasicMaterial({ color: 0x37d67a, transparent: true, opacity: 0.9, depthTest: false });
  const tip = document.createElement("div");
  tip.id = "view3d-tip";
  tip.className = "view3d-tip";
  tip.hidden = true;
  canvas.parentElement?.appendChild(tip);
  // Nombre de la parte de un equipo de la biblioteca (gana sobre la acción).
  const PARTE3D = { boton_marcha: "pulsador de marcha (I)", boton_paro: "pulsador de paro (O)", boton_test: "TEST", perilla_ajuste: "perilla de ajuste (clic: sube un paso)" };
  const ACT3D = { lever: "palanca", knob: "perilla", ajuste: "perilla de ajuste (clic: sube un paso)", push: "empujador manual", r1: "perilla rango T1", t1: "perilla ajuste T1", r2: "perilla rango T2", t2: "perilla ajuste T2", run: "RUN", stop: "STOP", enter: "ENTER", test: "TEST", reset: "RESET" };
  const showTip = (e, msg, warn = false) => {
    const r = canvas.parentElement.getBoundingClientRect();
    tip.textContent = msg;
    tip.classList.toggle("warn", warn);
    tip.hidden = false;
    tip.style.left = `${Math.min(r.width - tip.offsetWidth - 10, Math.max(8, e.clientX - r.left + 14))}px`;
    tip.style.top = `${Math.min(r.height - tip.offsetHeight - 10, Math.max(8, e.clientY - r.top + 14))}px`;
  };
  // Laboratorio: borne de donde sale el cable en curso y cable elegido.
  V.lab = { from: null, cord: null, hover: null };
  const jackHiMat = new THREE.MeshBasicMaterial({ color: 0x00d9ff });
  const cordHiMat = new THREE.MeshBasicMaterial({ color: 0x00d9ff });
  // Bornes unidos por dentro con el elegido: mismo tono, más tenue.
  const jackLinkMat = new THREE.MeshBasicMaterial({ color: 0x5c8e98 });
  /**
   * Puntas unidas por dentro con un borne: las otras filas del mismo punto
   * (filas en paralelo, barras de 24 V) y lo cableado de fábrica (p. ej. la
   * barra de +24 V con el +24V del módulo PLC). Recorre los cables de fábrica
   * del banco, también a través de bornes que no salen a banana.
   */
  const linkedEnds = (end) => {
    const kit = window.JwsimLab?.kitOf?.(window.JwsimScene?.specForView?.());
    const adj = new Map();
    const add = (a, b) => adj.set(a, [...(adj.get(a) ?? []), b]);
    for (const w of kit?.wiring ?? []) {
      add(w.from, w.to);
      add(w.to, w.from);
    }
    const seen = new Set([end]);
    const todo = [end];
    while (todo.length) for (const n of adj.get(todo.pop()) ?? []) if (!seen.has(n)) seen.add(n), todo.push(n);
    return seen;
  };
  const paintLab = () => {
    const jacks = V.panel?.labJacks ?? [];
    const selKey = V.lab.from ?? (V.labEdit?.on ? V.labEdit.sel : null);
    const selEnd = selKey ? jacks.find((j) => j.key === selKey)?.end : null;
    const linked = selEnd ? linkedEnds(selEnd) : null;
    for (const j of jacks) {
      j.mesh.userData.base ??= j.mesh.material;
      const sel = j.key === V.lab.from || (V.labEdit?.on && j.key === V.labEdit.sel);
      const link = !sel && !!linked?.has(j.end);
      j.mesh.material = sel ? jackHiMat : link ? jackLinkMat : j.mesh.userData.base;
      if (j.halo) {
        const on = sel || link || j.key === V.lab.hover;
        j.halo.visible = on;
        if (on) j.halo.material = sel ? JACK_HALO.from : j.key === V.lab.hover ? JACK_HALO.hover : JACK_HALO.link;
      }
    }
    for (const c of V.panel?.cords ?? []) {
      const on = !!V.lab.cord && c.from === V.lab.cord.from && c.to === V.lab.cord.to;
      for (const m of [...c.meshes, ...(c.plugs ?? []).map((q) => q.mesh)]) {
        m.userData.base ??= m.material;
        m.material = on ? cordHiMat : m.userData.base;
      }
    }
  };
  V.paintLab = paintLab;
  // Caminar: borne o cable banana en un punto de la pantalla (la mira o el puntero).
  V.labJackAt = (clientX, clientY) => jackHit({ clientX, clientY });
  V.labCordAt = (clientX, clientY) => cordHit({ clientX, clientY });
  const labJackClick = (j, e) => {
    const Sc = window.JwsimScene;
    V.lab.cord = null;
    if (Sc?.running?.()) {
      showTip(e, "Detenga la simulación para cablear", true);
      return;
    }
    if (!V.lab.from || V.lab.from === j.key) {
      V.lab.from = V.lab.from === j.key ? null : j.key;
      paintLab();
      if (V.lab.from) showTip(e, `Cable banana desde ${j.label} (${j.end}) · clic en otro borne (Esc cancela)`);
      return;
    }
    const a = (V.panel?.labJacks ?? []).find((q) => q.key === V.lab.from);
    V.lab.from = null;
    paintLab();
    const ok = a && Sc?.addWire?.(a.end, j.end, window.JwsimLab?.cordColor?.(a.color) ?? null, { lab: [a.idx, j.idx] });
    if (!ok) showTip(e, "Ya hay un cable entre esos dos bornes", true);
  };
  /**
   * Editor de bornes: elige el borne y, si se arrastra, lo mueve por su plano
   * (el tablero o la cara del maletín) con paso de 5 mm; al soltar se guarda
   * en el proyecto (plant3d.lab.jacks).
   */
  const labJackDrag = (j, e) => {
    const Sc = window.JwsimScene;
    V.labEdit.sel = j.key;
    paintLab();
    V.labEditUi?.();
    if (Sc?.running?.()) return;
    const parent = j.group.parent;
    const inv = new THREE.Matrix4();
    const at = (ev) => {
      const r = canvas.getBoundingClientRect();
      ptr.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ptr, V.camera);
      parent.updateWorldMatrix(true, false);
      const local = ray.ray.clone().applyMatrix4(inv.copy(parent.matrixWorld).invert());
      if (Math.abs(local.direction.z) < 1e-6) return null;
      const t = -local.origin.z / local.direction.z;
      if (t < 0) return null;
      const snap = (v) => Math.round(v / 0.005) * 0.005;
      return [snap(local.origin.x + local.direction.x * t), snap(local.origin.y + local.direction.y * t)];
    };
    const p0 = at(e);
    if (!p0) return;
    const off = [j.group.position.x - p0[0], j.group.position.y - p0[1]];
    let moved = null;
    V.controls.enabled = false;
    const move = (ev) => {
      const p = at(ev);
      if (!p) return;
      moved = [+(p[0] + off[0]).toFixed(3), +(p[1] + off[1]).toFixed(3)];
      j.group.position.set(moved[0], moved[1], j.group.position.z);
      showTip(ev, `${j.label} · x ${moved[0].toFixed(3)} · y ${moved[1].toFixed(3)} m`);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      V.controls.enabled = true;
      tip.hidden = true;
      if (moved && (Math.abs(moved[0] - j.x) > 1e-4 || Math.abs(moved[1] - j.y) > 1e-4)) Sc?.setLabJack?.(j.key, { x: moved[0], y: moved[1] });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  // Ctrl+Z deshace y Ctrl+Y (o Ctrl+Mayús+Z) rehace también en la Planta 3D:
  // cables banana, bornes movidos, módulo PLC, lo armado… (el mismo historial
  // del esquema).
  window.addEventListener("keydown", (e) => {
    const ctrl = e.ctrlKey || e.metaKey;
    if (!ctrl || e.altKey) return;
    const k = e.key.toLowerCase();
    const isUndo = k === "z" && !e.shiftKey;
    const isRedo = k === "y" || (k === "z" && e.shiftKey);
    if (!isUndo && !isRedo) return;
    if (document.getElementById("view3d")?.hidden || !V.visible) return;
    if (e.target?.closest?.("input, textarea, select, [contenteditable], .monaco-editor")) return;
    if (document.querySelector("#unsaved-modal:not([hidden]), #start:not([hidden])")) return;
    const Sc = window.JwsimScene;
    e.preventDefault();
    if (Sc?.running?.()) {
      if (V.lastPtr) showTip(V.lastPtr, "Detenga la simulación para deshacer o rehacer", true);
      return;
    }
    const can = isUndo ? Sc?.canUndo?.() : Sc?.canRedo?.();
    V.lab.from = null;
    V.lab.cord = null;
    // La vista se rearma con el proyecto como quedó (sin mover la cámara).
    V.keepCamera = true;
    try {
      if (isUndo) Sc?.undo?.();
      else Sc?.redo?.();
      window.Jwsim3D?.show?.(true);
    } finally {
      V.keepCamera = false;
    }
    V.labEditUi?.();
    if (V.lastPtr) showTip(V.lastPtr, can === false ? (isUndo ? "Nada para deshacer" : "Nada para rehacer") : isUndo ? "Deshecho (Ctrl+Z)" : "Rehecho (Ctrl+Y)", can === false);
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && V.cableSel != null && !document.getElementById("view3d")?.hidden && !V.lab.from && !V.lab.cord) {
      if (e.target?.closest?.("input, textarea, select, [contenteditable], .monaco-editor")) return;
      seguirCable(null);
      return;
    }
  });
  window.addEventListener("keydown", (e) => {
    if (!V.lab.from && !V.lab.cord) return;
    if (document.getElementById("view3d")?.hidden) return;
    if (e.target?.closest?.("input, textarea, select, [contenteditable], .monaco-editor")) return;
    if (e.key === "Escape") {
      V.lab.from = null;
      V.lab.cord = null;
      paintLab();
      tip.hidden = true;
    } else if ((e.key === "Delete" || e.key === "Backspace") && V.lab.cord) {
      e.preventDefault();
      const { from, to } = V.lab.cord;
      V.lab.cord = null;
      window.JwsimScene?.removeWire?.(from, to);
      tip.hidden = true;
    }
  });
  const hiMats = {
    active: {
      shell: new THREE.MeshBasicMaterial({ color: 0x00d9ff, side: THREE.BackSide, transparent: true, opacity: 0.95, depthWrite: false }),
      edge: new THREE.LineBasicMaterial({ color: 0x80f2ff, transparent: true, opacity: 0.98, depthWrite: false }),
      tint: new THREE.MeshBasicMaterial({
        color: 0x00d9ff,
        transparent: true,
        opacity: 0.26,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    },
    idle: {
      shell: new THREE.MeshBasicMaterial({ color: 0xff5a1f, side: THREE.BackSide, transparent: true, opacity: 0.95, depthWrite: false }),
      edge: new THREE.LineBasicMaterial({ color: 0xffa07a, transparent: true, opacity: 0.98, depthWrite: false }),
      tint: new THREE.MeshBasicMaterial({
        color: 0xff5a1f,
        transparent: true,
        opacity: 0.26,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    },
  };
  const sameHit = (a, b) =>
    !!a &&
    !!b &&
    (a === b || (a.door && b.door) || (a.folio && b.folio) || (!a.door && !b.door && !a.folio && !b.folio && a.id === b.id && a.act === b.act && a.key === b.key && (a.parte ?? null) === (b.parte ?? null)));
  const makeOutlineGeo = (src) => {
    const g = src.clone();
    g.computeBoundingBox();
    const sz = g.boundingBox?.getSize(new THREE.Vector3()) ?? new THREE.Vector3(0.03, 0.03, 0.03);
    const pad = Math.max(0.0035, Math.min(0.012, Math.min(sz.x, sz.y, sz.z) * 0.14));
    const p = g.attributes.position;
    const n = g.attributes.normal;
    if (!p || !n) return g;
    const avg = new Map();
    const kOf = (i) => `${Math.round(p.getX(i) * 1e4)},${Math.round(p.getY(i) * 1e4)},${Math.round(p.getZ(i) * 1e4)}`;
    for (let i = 0; i < p.count; i++) {
      const k = kOf(i);
      let v = avg.get(k);
      if (!v) {
        v = [0, 0, 0];
        avg.set(k, v);
      }
      v[0] += n.getX(i);
      v[1] += n.getY(i);
      v[2] += n.getZ(i);
    }
    for (let i = 0; i < p.count; i++) {
      const v = avg.get(kOf(i));
      const len = Math.hypot(v[0], v[1], v[2]) || 1;
      p.setXYZ(i, p.getX(i) + (v[0] / len) * pad, p.getY(i) + (v[1] / len) * pad, p.getZ(i) + (v[2] / len) * pad);
    }
    p.needsUpdate = true;
    return g;
  };
  const cajaHi = (src) => {
    src.computeBoundingBox();
    const bb = src.boundingBox;
    if (!bb || bb.isEmpty()) return null;
    const sz = bb.getSize(new THREE.Vector3()).addScalar(0.002);
    const c = bb.getCenter(new THREE.Vector3());
    return new THREE.BoxGeometry(sz.x, sz.y, sz.z).translate(c.x, c.y, c.z);
  };
  const ensureHi = (mesh) => {
    if (!mesh?.geometry) return null;
    if (!mesh.userData.__hi) {
      // Modelos de la biblioteca (mallas con mucho detalle): caja de la pieza,
      // no la malla inflada (que se ve corrida e hinchada).
      const caja = mesh.userData.hiCaja ? cajaHi(mesh.geometry) : null;
      const shell = new THREE.Mesh(caja ?? makeOutlineGeo(mesh.geometry), hiMats.active.shell);
      shell.userData.__isHi = true;
      shell.raycast = () => {};
      shell.renderOrder = 18;
      const lines = new THREE.LineSegments(new THREE.EdgesGeometry(caja ?? mesh.geometry, 24), hiMats.active.edge);
      lines.userData.__isHi = true;
      lines.scale.setScalar(1.006);
      lines.raycast = () => {};
      lines.renderOrder = 20;
      const tint = new THREE.Mesh(mesh.geometry, hiMats.active.tint);
      tint.userData.__isHi = true;
      tint.raycast = () => {};
      tint.renderOrder = 19;
      mesh.add(shell, lines, tint);
      mesh.userData.__hi = { shell, lines, tint };
    }
    return mesh.userData.__hi;
  };
  const setHighlight = (h) => {
    const running = !!window.JwsimScene?.running?.();
    const key = h ? `${h.door ? "door" : h.folio ? "folio" : h.id}|${h.act ?? ""}|${h.key ?? ""}|${h.parte ?? ""}|${running ? 1 : 0}` : "";
    if (key === (V.hiKey ?? "")) return;
    V.hiKey = key;
    for (const m of V.hiMeshes ?? []) {
      if (m.userData?.__hi) {
        m.userData.__hi.shell.visible = false;
        m.userData.__hi.lines.visible = false;
        m.userData.__hi.tint.visible = false;
      }
    }
    V.hiMeshes = [];
    if (!h) return;
    const tone = h.door || h.folio || running ? hiMats.active : hiMats.idle;
    for (const item of V.hits ?? []) {
      if (!sameHit(item, h) || item.zona) continue;
      const hi = ensureHi(item.mesh);
      if (!hi) continue;
      hi.shell.material = tone.shell;
      hi.lines.material = tone.edge;
      hi.tint.material = tone.tint;
      hi.shell.visible = true;
      hi.lines.visible = true;
      hi.tint.visible = true;
      V.hiMeshes.push(item.mesh);
    }
  };
  V.setHighlight = setHighlight;
  const clearFocusHi = () => {
    clearTimeout(V.focusTimer);
    if (V.focusBox) {
      V.focusBox.removeFromParent();
      V.focusBox.geometry?.dispose?.();
      V.focusBox = null;
    }
    for (const m of V.focusMeshes ?? []) {
      if (m.userData?.__hi && !(V.hiMeshes ?? []).includes(m)) {
        m.userData.__hi.shell.visible = false;
        m.userData.__hi.lines.visible = false;
        m.userData.__hi.tint.visible = false;
      }
    }
    V.focusMeshes = [];
  };
  V.clearFocusHi = clearFocusHi;
  V.focusFlash = (obj) => {
    clearFocusHi();
    if (!obj) return;
    obj.traverse((m) => {
      if (!m.isMesh || m.userData?.isLabel || m.userData?.isShadow || m.userData?.__isHi) return;
      const hi = ensureHi(m);
      if (!hi) return;
      hi.shell.material = hiMats.active.shell;
      hi.lines.material = hiMats.active.edge;
      hi.tint.material = hiMats.active.tint;
      hi.shell.visible = true;
      hi.lines.visible = true;
      hi.tint.visible = true;
      V.focusMeshes.push(m);
    });
    const box = new THREE.BoxHelper(obj, 0x00d9ff);
    box.material.transparent = true;
    box.material.opacity = 0.9;
    box.material.depthTest = false;
    box.renderOrder = 25;
    V.scene.add(box);
    V.focusBox = box;
    V.focusTimer = setTimeout(clearFocusHi, 2800);
  };
  canvas.addEventListener("pointerleave", () => {
    tip.hidden = true;
    if (V.lab?.hover) {
      V.lab.hover = null;
      V.paintLab?.();
    }
    if (!V.walking) setHighlight(null);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (V.folioOpen) {
      tip.hidden = true;
      if (!V.walking) setHighlight(null);
      canvas.style.cursor = "";
      return;
    }
    if (e.buttons) {
      tip.hidden = true;
      return;
    }
    V.lastPtr = { clientX: e.clientX, clientY: e.clientY };
    // Laboratorio: ayuda sobre bornes y cables banana.
    // En Caminar con el mouse capturado, la mira la resuelve scene3d-caminar.js.
    const walkLock = V.walking && !!document.pointerLockElement;
    const jh = !walkLock && !V.diagOn ? jackHit(e) : null;
    if (!walkLock && (jh?.key ?? null) !== V.lab.hover) {
      V.lab.hover = jh?.key ?? null;
      paintLab();
    }
    const ch = jh || (V.walking && document.pointerLockElement) ? null : cordHit(e);
    if (jh || ch) {
      setHighlight(null);
      const run = !!window.JwsimScene?.running?.();
      const msg = jh
        ? V.labEdit?.on
          ? `${jh.label} (${jh.key}) · arrastre para moverlo`
          : run
          ? `${jh.label} (${jh.end}) · detenga la simulación para cablear`
          : V.lab.from
            ? V.lab.from === jh.key
              ? `${jh.label} · clic de nuevo para soltar`
              : `${jh.label} (${jh.end}) · clic: cable banana desde ${V.lab.from.split("#")[0]}`
            : `${jh.label} (${jh.end})`
        : `Cable banana ${ch.from} → ${ch.to} · clic para elegirlo, Supr para quitarlo`;
      showTip(e, msg, run && !!jh);
      canvas.style.cursor = "pointer";
      return;
    }
    // Gabinete mural: un cable bajo el puntero (y ningún mando) se puede seguir.
    const wcH = !walkLock && !V.diagOn && !(window.JwsimScene?.running?.() && pick(e)) ? cableHit(e) : null;
    if (wcH != null) {
      setHighlight(null);
      const cb = V.panel?.group.userData.cableado?.cables.find((x) => x.i === wcH);
      showTip(e, `Cable ${cb ? `${cb.de} → ${cb.a}` : ""} · clic para seguirlo${V.cableSel === wcH ? " (otro clic lo suelta)" : ""}`);
      canvas.style.cursor = "pointer";
      return;
    }
    const t = termHit(e);
    // Solo se resalta el borne bajo el mouse.
    if (V.hoverTerm && V.hoverTerm !== t?.mesh) {
      V.hoverTerm.material = V.hoverTerm.userData.mat;
      V.hoverTerm = null;
    }
    if (t && V.hoverTerm !== t.mesh) {
      t.mesh.userData.mat ??= t.mesh.material;
      t.mesh.material = hoverMat;
      V.hoverTerm = t.mesh;
    }
    const ph = pick(e);
    const running = !!window.JwsimScene?.running?.();
    if (!V.walking) {
      setHighlight(ph);
      let msg = "";
      if (ph?.folio || (!t && folioHit(e))) msg = "Clic: abrir planos del tablero";
      else if (ph?.door) msg = `Clic: ${V.doorOpen ? "cerrar" : "abrir"} la puerta del tablero`;
      else if (ph && !running) msg = `${ph.id}${ph.act ? ` · ${ph.etq ?? PARTE3D[ph.parte] ?? ACT3D[ph.act] ?? ph.act}` : ""} · Inicia la simulación para accionar`;
      if (msg) {
        const r = canvas.parentElement.getBoundingClientRect();
        tip.textContent = msg;
        tip.classList.toggle("warn", !!ph && !ph.door && !ph.folio && !running);
        tip.hidden = false;
        tip.style.left = `${Math.min(r.width - tip.offsetWidth - 10, Math.max(8, e.clientX - r.left + 14))}px`;
        tip.style.top = `${Math.min(r.height - tip.offsetHeight - 10, Math.max(8, e.clientY - r.top + 14))}px`;
      } else {
        tip.hidden = true;
      }
    } else {
      tip.hidden = true;
    }
    canvas.style.cursor = folioHit(e) || t || ph?.door || ph?.folio || (running && ph) ? "pointer" : "";
  });
  // Con Planos abiertos: clic fuera (en la vista 3D o fuera del panel) los cierra sin mover la cámara.
  window.addEventListener(
    "pointerdown",
    (e) => {
      if (!V.folioOpen) return;
      const t = e.target;
      if (t?.closest?.("#view3d-folio, #view3d-diag, #view3d-diag-btn")) return;
      tip.hidden = true;
      if (t?.closest?.("#view3d")) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
      openFolio(false);
    },
    { capture: true },
  );
  window.addEventListener(
    "wheel",
    (e) => {
      if (!V.folioOpen) return;
      const t = e.target;
      if (t?.closest?.("#view3d-folio") || !t?.closest?.("#view3d")) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    { capture: true, passive: false },
  );
  window.addEventListener("keydown", (e) => {
    if (!V.folioOpen || e.key !== "Escape") return;
    if (document.querySelector("#unsaved-modal, #start:not([hidden]), #mi-jwplc:not([hidden]), .iec-edit:not([hidden])")) return;
    e.preventDefault();
    openFolio(false);
  });
  canvas.addEventListener(
    "pointerdown",
    (e) => {
      tip.hidden = true;
      const Sc = window.JwsimScene;
      if (e.button !== 0) return;
      // Laboratorio: clic en un borne banana y en otro tiende el cable; clic
      // en un cable lo elige (Supr lo quita).
      const jk = jackHit(e);
      // Editor de bornes: clic elige el borne y arrastrarlo lo mueve en su plano.
      if (V.labEdit?.on) {
        if (!jk) return;
        e.stopImmediatePropagation();
        labJackDrag(jk, e);
        return;
      }
      if (jk && !termHit(e)) {
        e.stopImmediatePropagation();
        labJackClick(jk, e);
        return;
      }
      const cd = !jk ? cordHit(e) : null;
      if (cd) {
        e.stopImmediatePropagation();
        V.lab.from = null;
        // Otro clic en el mismo cable lo suelta.
        const same = V.lab.cord && V.lab.cord.from === cd.from && V.lab.cord.to === cd.to;
        V.lab.cord = same ? null : { from: cd.from, to: cd.to };
        paintLab();
        if (same) tip.hidden = true;
        else showTip(e, `Cable ${cd.from} → ${cd.to} elegido · Supr para quitarlo, Esc o otro clic en él para soltarlo`);
        return;
      }
      // Un clic en otro lado (para girar o acercar la vista) no suelta el borne
      // ni el cable elegidos: se sueltan con Esc o con otro clic en el mismo.
      const t = termHit(e);
      if (t) {
        e.stopImmediatePropagation();
        probeTerm(t.end);
        return;
      }
      const h = pick(e);
      if (h?.folio || folioHit(e)) {
        e.stopImmediatePropagation();
        if (e.__walk && document.pointerLockElement) document.exitPointerLock?.();
        openFolio(true);
        return;
      }
      if (h?.door) {
        // Clic (sin arrastrar) en la puerta: abre o cierra; arrastrando sigue girando la vista.
        const x0 = e.clientX, y0 = e.clientY;
        const up = (u) => {
          window.removeEventListener("pointerup", up);
          if (e.__walk || Math.hypot(u.clientX - x0, u.clientY - y0) < 6) setDoor(!V.doorOpen);
        };
        window.addEventListener("pointerup", up);
        if (e.__walk) up(e);
        return;
      }
      // Gabinete mural: clic (sin arrastrar) en un cable lo sigue; en otro
      // lado, lo suelta. Arrastrando sigue girando la vista. Con la simulación
      // en marcha, los mandos tienen prioridad.
      // En Caminar cuenta el cable bajo la mira, con un solo clic.
      if (!h || !Sc?.running?.()) {
        const wc = cableHit(e);
        if (e.__walk) {
          if (wc != null) {
            e.stopImmediatePropagation();
            seguirCable(wc === V.cableSel ? null : wc);
            return;
          }
        } else if (wc != null || V.cableSel != null) {
          const x0 = e.clientX, y0 = e.clientY;
          const up = (u) => {
            window.removeEventListener("pointerup", up);
            if (Math.hypot(u.clientX - x0, u.clientY - y0) < 6) seguirCable(wc === V.cableSel ? null : wc);
          };
          window.addEventListener("pointerup", up);
        }
      }
      if (!Sc?.running?.()) return;
      if (!h) return;
      if (h.dwin) {
        // Pantalla DWIN: el punto tocado en píxeles de la pantalla (uv del plano).
        e.stopImmediatePropagation();
        const uv = ray.intersectObject(h.mesh, false)[0]?.uv;
        if (!uv) return;
        V.controls.enabled = false;
        const up = () => {
          V.controls.enabled = true;
          window.removeEventListener("pointerup", up);
        };
        window.addEventListener("pointerup", up);
        const view = outOf(h.id).pantalla?.[0];
        window.JwDwinScreen?.touch(h.dwin.file, view, uv.x * h.dwin.w, (1 - uv.y) * h.dwin.h, (v) => Sc.act(h.id, "toque", v));
        return;
      }
      if (h.key) {
        // Tecla del JWPLC Basic: apretada mientras se mantiene el clic.
        e.stopImmediatePropagation();
        V.controls.enabled = false;
        window.JwsimBoard?.press(h.key, true);
        const up = () => {
          window.JwsimBoard?.press(h.key, false);
          V.controls.enabled = true;
          window.removeEventListener("pointerup", up);
        };
        window.addEventListener("pointerup", up);
        return;
      }
      const a = (Sc.actionsOf(h.id) ?? []).find((x) => x.kind !== "value" && (!h.act || x.id === h.act));
      if (!a) return;
      e.stopImmediatePropagation();
      V.controls.enabled = false;
      const cur = Sc.actionState(h.id, a.id);
      if (a.kind === "momentary") {
        Sc.act(h.id, a.id, true);
        const up = () => {
          Sc.act(h.id, a.id, false);
          V.controls.enabled = true;
          window.removeEventListener("pointerup", up);
        };
        window.addEventListener("pointerup", up);
        return;
      }
      // Marcha/paro (valor): la palanca es un flanco, solo se acciona si el
      // equipo no está ya en ese estado.
      if (a.kind === "toggle") {
        if (h.valor == null || (Sc.stateOf?.(h.id)?.outputs?.on !== false) !== h.valor) Sc.act(h.id, a.id, !cur);
      }
      else if (a.options) {
        // Sin girar aún: parte de lo configurado en el equipo (p. ej. las perillas del temporizador).
        // Con «rel», el punto de partida es esa salida del equipo (p. ej. el dial
        // del guardamotor, fracción del rango), redondeada a la opción más cercana.
        const pv = cur ?? (a.rel ? outOf(h.id)[a.rel] : a.param ? Sc.specForView?.()?.devices?.find((d) => d.id === h.id)?.params?.[a.param] : undefined);
        const li = a.labels && pv != null ? a.labels.map(String).indexOf(String(pv)) : -1;
        const cerca = (v) => a.options.map(Number).reduce((b, o, k, arr) => (Math.abs(o - v) < Math.abs(arr[b] - v) ? k : b), 0);
        const i = li >= 0 && typeof pv === "string" ? li : a.rel && pv != null ? cerca(Number(pv)) : a.options.map(Number).indexOf(Number(pv ?? a.options[0]));
        Sc.act(h.id, a.id, Number(a.options[(i + 1) % a.options.length]));
      }
      const up = () => {
        V.controls.enabled = true;
        window.removeEventListener("pointerup", up);
      };
      window.addEventListener("pointerup", up);
    },
    { capture: true },
  );
}

/**
 * Seguimiento de un cable en el gabinete mural (como la ruta resaltada de
 * EPLAN Pro Panel): su recorrido de borne a borne en rojo, visible a través de
 * la tapa de las canaletas y de los equipos, el espiral de la puerta por donde
 * pasa, y una ficha con de/a, sección, largo y canaletas. `i` es el índice del
 * cable en el esquema; null lo suelta.
 */
/**
 * Cable de taller: tramos rectos y quiebres de 90° o 45° (los `pts`), cada
 * quiebre doblado con radio `r`. Devuelve la curva para TubeGeometry.
 */
function curvaTaller(pts, r = 0.006) {
  const q = esquinas(pts, r).map((v) => new THREE.Vector3(...v));
  const c = new THREE.CurvePath();
  for (let k = 1; k < q.length; k++) c.add(new THREE.LineCurve3(q[k - 1], q[k]));
  return c;
}
/** Tubo a lo largo de una curva de taller, con un anillo cada 2 mm (los dobleces salen lisos). */
function tuboTaller(c, radio, lados = 6) {
  return new THREE.TubeGeometry(c, Math.max(8, Math.ceil(c.getLength() / 0.002)), radio, lados, false);
}
// Opaco: con transparencia, donde dos tramos se pisan se veía un corte más oscuro.
const HI_CABLE = new THREE.MeshBasicMaterial({ color: 0xff2d2d, depthTest: false, depthWrite: false });
const HI_MAZO = new THREE.MeshBasicMaterial({ color: 0xff2d2d, transparent: true, opacity: 0.3, depthTest: false, depthWrite: false });
function seguirCable(i) {
  V.cableSel = i ?? null;
  const g = V.panel?.group;
  for (const m of V.cableHi ?? []) {
    m.removeFromParent();
    m.geometry.dispose();
  }
  V.cableHi = [];
  for (const l of Object.values(g?.userData.mazos ?? {}))
    for (const k of ["hi", "hc"])
      if (l[k]) {
        l[k].removeFromParent();
        l[k].geometry.dispose();
        l[k] = null;
      }
  const r = i == null ? null : g?.userData.rastro?.cables.get(i);
  const card = cableCard();
  if (!r) {
    if (card) card.hidden = true;
    return false;
  }
  const add = (geo, padre, mat = HI_CABLE) => {
    const m = new THREE.Mesh(geo, mat);
    m.renderOrder = 990;
    m.raycast = () => {};
    m.userData.__isHi = true;
    padre.add(m);
    V.cableHi.push(m);
    return m;
  };
  const RH = 0.0022;
  // Cada tramo con sus puntas cerradas (una bolita del mismo grosor): sin
  // bocas huecas ni cortes en los empalmes con el camino por la canaleta.
  const bola = (v, padre, rr) => add(new THREE.SphereGeometry(rr, 10, 8), padre).position.copy(v);
  for (const t of r.tubos) {
    add(tuboTaller(t.c, RH, 8), t.padre);
    bola(t.c.getPoint(0), t.padre, RH);
    bola(t.c.getPoint(1), t.padre, RH);
  }
  // Por las canaletas: tramos rectos con sus esquinas.
  const ruta = r.ruta ?? [];
  for (let k = 1; k < ruta.length; k++) {
    const a = new THREE.Vector3(...ruta[k - 1]);
    const b = new THREE.Vector3(...ruta[k]);
    add(new THREE.TubeGeometry(new THREE.LineCurve3(a, b), 1, RH, 8, false), g);
  }
  for (const q of ruta) add(new THREE.SphereGeometry(RH, 10, 8), g).position.set(...q);
  const l = r.mazo && g.userData.mazos?.[r.mazo];
  if (l) {
    l.hi = new THREE.Mesh(new THREE.TubeGeometry(l.curva(), 48, l.radio * 1.15, 8), HI_MAZO);
    l.hi.renderOrder = 989;
    l.hi.raycast = () => {};
    l.hi.userData.__isHi = true;
    g.add(l.hi);
    // El hilo del cable por dentro del espiral, de corrido desde la boca de la
    // puerta hasta la canaleta del tablero (sigue al espiral al mover la puerta).
    const c0 = l.curva();
    const pe = c0.getPoint(1);
    const fin = ruta.length ? [ruta[0], ruta.at(-1)].sort((a, b) => pe.distanceTo(new THREE.Vector3(...a)) - pe.distanceTo(new THREE.Vector3(...b)))[0] : null;
    const hingeG = g.userData.rastro?.hinge;
    l.hilo = () => {
      let pts = l.curva().getPoints(60);
      // Empieza donde termina el cable en la puerta (su lugar dentro del
      // espiral) y se junta con el centro del espiral más adelante: sin escalón.
      if (r.boca && hingeG) {
        hingeG.updateMatrix();
        const b0 = new THREE.Vector3(...r.boca).applyMatrix4(hingeG.matrix);
        const p0 = pts[0];
        pts = [b0, ...pts.filter((p) => p.distanceTo(p0) > 0.012)];
      }
      // Sale del espiral derecho hacia la placa y entra a la canaleta.
      if (fin) pts.push(new THREE.Vector3(pe.x, pe.y, fin[2]), new THREE.Vector3(...fin));
      return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, "centripetal"), 120, RH, 8, false);
    };
    l.hc = new THREE.Mesh(l.hilo(), HI_CABLE);
    l.hc.renderOrder = 991;
    l.hc.raycast = () => {};
    l.hc.userData.__isHi = true;
    g.add(l.hc);
    bola(c0.getPoint(0), g, RH);
  }
  if (card) {
    const c = g.userData.cableado?.cables.find((x) => x.i === i);
    const w = window.JwsimScene?.specForView?.()?.wiring?.[i];
    const coma = (v, n = 2) => Number(v).toFixed(n).replace(".", ",");
    const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);
    const por = [
      ...(c?.canaletas ?? []).map((id) => `canaleta ${id}`),
      ...(r.mazo ? [`espiral de ${r.mazo === "dc" ? "arriba (24 VDC, entradas)" : "abajo (salidas, 220 VAC)"}`] : []),
      ...(c?.puerta ? ["solo por la puerta"] : []),
    ];
    card.innerHTML =
      `<div class="v3c-head"><b>${esc(c?.de ?? w?.from)} → ${esc(c?.a ?? w?.to)}</b><button type="button" class="icon" data-v3c="cerrar" title="Soltar el cable (Esc)" aria-label="Soltar el cable">✕</button></div>` +
      `<div>${c?.color ? `${esc(c.color)} · ` : ""}${c ? `${String(c.seccion).replace(".", ",")} mm²${c.auto ? " (automática)" : ""}` : ""}${c?.largo > 0 ? ` · ${coma(c.largo)} m${c.aprox ? " aprox." : ""}` : ""}</div>` +
      (por.length ? `<div class="v3c-por">Por: ${esc(por.join(", "))}</div>` : "") +
      (c?.avisos?.length ? `<div class="v3c-warn">⚠ ${esc(c.avisos.join("; "))}</div>` : "");
    card.hidden = false;
  }
  return true;
}
function cableCard() {
  const host = document.getElementById("view3d");
  if (!host) return null;
  let card = document.getElementById("view3d-cable");
  if (!card) {
    card = document.createElement("div");
    card.id = "view3d-cable";
    card.className = "view3d-cable";
    card.hidden = true;
    card.addEventListener("click", (e) => {
      if (e.target.closest('[data-v3c="cerrar"]')) seguirCable(null);
    });
    host.appendChild(card);
  }
  return card;
}

/**
 * Clic en un borne con el multímetro abierto: en tensión u ohmios es una punta
 * (roja y después negra); con la pinza, se abraza el cable que sale de ese
 * borne (si llegan varios, cada clic pasa al siguiente).
 */
function probeTerm(end) {
  window.JwsimDiag?.probe?.(end);
}

/** Puntas del multímetro y pinza dibujadas sobre los bornes del tablero 3D. */
function diagMarks() {
  const group = new THREE.Group();
  // Puntas grandes y siempre por encima: van en una escena aparte que se
  // dibuja después de la planta con la profundidad limpia (se ven aunque el
  // borne quede tapado y sus piezas se tapan bien entre sí).
  const basic = (hex) => new THREE.MeshBasicMaterial({ color: hex });
  const probe = (hex, tilt) => {
    const p = new THREE.Group();
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.0045, 0.05, 12), basic(0xd5dade));
    tip.rotation.x = Math.PI;
    tip.position.y = 0.025;
    const guard = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.012, 16), basic(hex));
    guard.position.y = 0.056;
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.013, 0.16, 16), basic(hex));
    grip.position.y = 0.142;
    // Aro blanco alrededor del mango.
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.0122, 0.0022, 8, 24), basic(0xf2f3f4));
    band.rotation.x = Math.PI / 2;
    band.position.y = 0.2;
    const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.18, 8), basic(hex));
    cable.position.y = 0.31;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.012, 0.0028, 8, 24), basic(hex));
    ring.rotation.x = Math.PI / 2;
    p.add(tip, guard, grip, band, cable, ring);
    p.rotation.set(0.55, 0, tilt);
    p.visible = false;
    group.add(p);
    return p;
  };
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.026, 0.006, 10, 28), basic(0xf2cf1d));
  ring.visible = false;
  group.add(ring);
  return { group, red: probe(0xd8282d, 0.35), black: probe(0x1a1d21, -0.35), ring };
}

function paintDiag() {
  const P = V.panel;
  const M = V.diagMarks;
  if (!P || !M) return;
  const Dg = window.JwsimDiag;
  const on = !!Dg?.in3d?.() && !!window.JwsimScene?.running?.();
  for (const t of P.diagTerms ?? []) t.mesh.visible = on;
  const st = on ? Dg.state() : {};
  const byEnd = new Map((P.diagTerms ?? []).map((t) => [t.end, t.mesh]));
  const v = new THREE.Vector3();
  const place = (o, end) => {
    const m = end && byEnd.get(end);
    o.visible = !!m;
    if (m) {
      m.getWorldPosition(v);
      o.position.copy(v);
    }
  };
  place(M.red, st.mode !== "A" ? st.red : null);
  place(M.black, st.mode !== "A" ? st.black : null);
  orientProbes();
  // Pinza: en el borne del tablero por donde sale el cable abrazado.
  const w = st.mode === "A" && st.wire != null ? window.JwsimScene?.specForView?.()?.wiring?.[st.wire] : null;
  place(M.ring, w ? [w.from, w.to].find((e) => byEnd.has(e)) : null);
  if (M.ring.visible) M.ring.lookAt(V.camera.position);
}

/**
 * Las puntas apuntan hacia el borde de la pantalla más lejano: con el borne
 * en la mitad de arriba, el mango va hacia abajo, así no sale de la vista.
 */
function orientProbes() {
  const M = V.diagMarks;
  if (!M || !V.camera) return;
  const sx = (o) => (o.visible ? new THREE.Vector3().copy(o.position).project(V.camera) : null);
  const r = sx(M.red);
  const b = sx(M.black);
  // Cada punta se inclina hacia su lado (la de la izquierda a la izquierda):
  // nunca se cruzan. Con una sola, o a la par, la roja va a la izquierda.
  const redLeft = !r || !b || r.x <= b.x + 0.002;
  for (const [o, p, left] of [[M.red, r, redLeft], [M.black, b, !redLeft]]) {
    if (!p) continue;
    const down = p.y > 0.1;
    const key = `${down}|${left}`;
    if (o.userData.key === key) continue;
    o.userData.key = key;
    o.userData.down = down;
    // Como las sostiene el técnico: el mango sale hacia el frente del tablero
    // (casi perpendicular a él) y apenas se abre a su lado, así no atraviesa
    // los equipos vecinos. La inclinación en z lleva el mango hacia -x
    // (izquierda) con signo +, también con el mango hacia abajo.
    o.rotation.set(down ? Math.PI - 1.15 : 1.15, 0, left ? 0.12 : -0.12);
  }
}

/**
 * Folio de planos: clic en el bolsillo de la puerta abre el esquema normalizado
 * (IEC) sobre la vista 3D, como el plano que se saca del tablero.
 */
function openFolio(on) {
  const holder = document.getElementById("view3d-folio");
  const view = document.getElementById("iec-view");
  const iec = window.JwsimIec;
  if (!holder || !view || !iec) return;
  if (on && !iec.available()) return;
  // Caminando con el mouse capturado: soltarlo para poder usar los planos.
  if (on && document.pointerLockElement) document.exitPointerLock?.();
  V.folioOpen = !!on;
  if (on) {
    if (!V.folioHome) V.folioHome = { parent: view.parentElement, next: view.nextElementSibling };
    holder.appendChild(view);
    const pt = window.Jwsim3D?.folioScreen?.();
    const wrap = holder.parentElement?.getBoundingClientRect();
    if (pt && wrap && wrap.width > 0 && wrap.height > 0) {
      const cx = wrap.left + wrap.width / 2;
      const cy = wrap.top + wrap.height / 2;
      holder.style.setProperty("--folio-ox", `${Math.round(pt[0] - cx)}px`);
      holder.style.setProperty("--folio-oy", `${Math.round(pt[1] - cy)}px`);
    } else {
      holder.style.removeProperty("--folio-ox");
      holder.style.removeProperty("--folio-oy");
    }
    holder.classList.remove("is-opening");
    holder.hidden = false;
    void holder.offsetWidth;
    holder.classList.add("is-opening");
    iec.show(true);
    window.dispatchEvent(new Event("resize"));
    document.getElementById("iec-fit")?.click();
    return;
  }
  if (holder.hidden) return;
  holder.classList.remove("is-opening");
  holder.hidden = true;
  iec.show(false);
  if (V.folioHome) V.folioHome.parent.insertBefore(view, V.folioHome.next);
  window.JwsimTabs?.refreshSchem?.();
}

/** Cámara que encuadra toda la planta (ancho V.extent) desde arriba y adelante. */
function fitView() {
  // Banco de trabajo: se mira de frente a la altura del alumno sentado.
  if (V.panel?.bench && !V.fitBox) {
    const bb = new THREE.Box3().setFromObject(V.root);
    const c = bb.getCenter(new THREE.Vector3());
    const sz = bb.getSize(new THREE.Vector3());
    const halfFov = THREE.MathUtils.degToRad(V.camera.fov / 2);
    const d = Math.max(2.2, (sz.x / 2 + 0.6) / (Math.tan(halfFov) * Math.max(0.5, V.camera.aspect)), (sz.y * 0.62) / Math.tan(halfFov));
    const ty = Math.min(c.y + 0.1, V.panel.bottom + V.panel.H * 0.55);
    V.controls.target.set(c.x, ty, 0);
    V.camera.position.set(c.x, ty + d * 0.22, d);
    V.controls.update();
    return;
  }
  if (V.fitBox) {
    const c = V.fitBox.getCenter(new THREE.Vector3());
    const sz = V.fitBox.getSize(new THREE.Vector3());
    const halfFov = THREE.MathUtils.degToRad(V.camera.fov / 2);
    const d = Math.max(4, (Math.max(sz.x, sz.z) / 2 + 1.2) / (Math.tan(halfFov) * Math.max(0.5, V.camera.aspect)), (sz.y * 0.75) / Math.tan(halfFov));
    V.controls.target.set(c.x, Math.max(0.8, sz.y * 0.4), c.z);
    V.camera.position.set(c.x, Math.max(0.8, sz.y * 0.4) + d * 0.45, c.z + d * 0.9);
    V.controls.update();
    return;
  }
  const w = V.extent ?? 4;
  const halfFov = THREE.MathUtils.degToRad(V.camera.fov / 2);
  const fitW = (w / 2 + 1.2) / (Math.tan(halfFov) * Math.max(0.5, V.camera.aspect));
  // Alto: el del equipo más alto (el pozo del montacargas, el edificio).
  const tall = Math.max(2.2, V.height ?? 0);
  const fitH = (tall * 0.75) / Math.tan(halfFov);
  // Con un edificio, la cámara mira la azotea (bombas y tablero) desde arriba.
  if (V.focus) {
    const d = Math.max(fitW * 1.35, 5);
    V.controls.target.set(w / 2, V.focus - 0.4, 0);
    V.camera.position.set(w / 2 + d * 0.1, V.focus + d * 0.5, d * 0.85);
    V.controls.update();
    return;
  }
  const d = Math.max(fitW, fitH, 4);
  const cx = w / 2;
  const cy = Math.max(0.8, tall * 0.4);
  // La fila de campo va adelante: se encuadra el medio entre ella y la planta.
  const cz = (V.zFront ?? 0) / 2;
  V.controls.target.set(cx, cy, cz);
  V.camera.position.set(cx, cy + d * 0.45, cz + d * 0.9);
  V.controls.update();
}

function resize() {
  const host = document.getElementById("view3d-canvas").parentElement;
  const w = host.clientWidth;
  const h = host.clientHeight;
  if (!w || !h) return;
  V.renderer.setSize(w, h, false);
  V.camera.aspect = w / h;
  V.camera.updateProjectionMatrix();
  if (!V.userMoved) fitView();
}

/**
 * Tuberías de proceso del filtro de arena: bomba → entrada del filtro; salida
 * → válvula de servicio → tanque; válvula de retrolavado → desagüe; y la
 * manguera del clorador inyectando en la línea al tanque.
 */
function processPipes(plant) {
  const fieldOf = (ref) => V.field.find((f) => f.id === String(ref ?? "").split(".")[0])?.m;
  const pipeM = mat(0x3d6585, { metalness: 0.3 });
  // Tanque a tanque («Recibe de»): succión desde el pie del tanque de origen,
  // con su llave, hasta la boca de la bomba del destino; bandas de flujo
  // mientras esa bomba da caudal.
  V.pipeFlows = [];
  for (const d of plant.filter((q) => q.type === "jwsim/tank" && q.params?.desde)) {
    const src = V.objects.get(String(d.params.desde).split(".")[0]);
    const dst = V.objects.get(d.id);
    if (src?.type !== "jwsim/tank" || !dst) continue;
    const sm = src.model;
    const dm = dst.model;
    sm.group.updateMatrixWorld(true);
    dm.group.updateMatrixWorld(true);
    const px = dm.R + 0.5;
    const y = 0.3;
    const suc = dm.group.localToWorld(new THREE.Vector3(px, y, 0.12 - 0.33 * 0.85));
    const near = dm.group.localToWorld(new THREE.Vector3(px, y, 0.12 - 0.75));
    const S = sm.group.getWorldPosition(new THREE.Vector3());
    const dir = new THREE.Vector3(near.x - S.x, 0, near.z - S.z).normalize();
    const out = S.clone().addScaledVector(dir, sm.R + 0.06);
    const fm = flowMat(0xb8c0c8, 0x9fd8ff, { metalness: 0.6, roughness: 0.35 });
    V.root.add(flowRun([[out.x, y, out.z], [near.x, y, out.z], [near.x, y, near.z], [suc.x, y, suc.z]], 0.035, fm));
    const valve = gateValve(0.035);
    valve.rotation.z = Math.PI / 2;
    valve.position.set(out.x + Math.sign(near.x - out.x || 1) * 0.18, y, out.z);
    V.root.add(valve);
    V.pipeFlows.push({ fm, id: d.id });
  }
  for (const d of plant.filter((q) => q.type === "jwsim/sand-filter")) {
    const F = V.objects.get(d.id).model.group.position;
    const pm = fieldOf(d.params?.bomba);
    if (pm?.discharge) {
      const p0 = pm.group.position;
      const a = [p0.x + pm.discharge[0], pm.discharge[1], p0.z + pm.discharge[2]];
      V.root.add(run([a, [a[0], 2.05, a[2]], [F.x - 0.3, 2.05, a[2]], [F.x - 0.3, 2.05, 0], [F.x - 0.3, 1.85, 0]], 0.035, pipeM));
      // Succión desde el pozo de agua cruda (atrás), con su tapa de registro.
      V.root.add(run([[p0.x, 0.36, p0.z - 0.31], [p0.x, 0.36, -0.95], [p0.x, 0.05, -0.95]], 0.035, mat(0xb8c0c8, { metalness: 0.6, roughness: 0.35 })));
      const well = box(0.5, 0.06, 0.5, mat(0x8e959d, { roughness: 0.95 }));
      well.position.set(p0.x, 0.03, -0.95);
      const lid = box(0.3, 0.012, 0.3, mat(0x3a4048, { metalness: 0.4 }));
      lid.position.set(p0.x + 0.08, 0.066, -0.95);
      const tagW = label("Agua cruda");
      tagW.position.set(p0.x, 0.3, -1.2);
      V.root.add(well, lid, tagW);
    }
    const y1 = fieldOf(d.params?.servicio);
    const tank = plant.find((q) => q.type === "jwsim/tank" && String(q.params?.bomba ?? "").startsWith(`${d.id}.`));
    let feed = null;
    if (y1) {
      const v = y1.group.position;
      const vz = v.z + 0.05;
      V.root.add(run([[F.x + 1.55, 0.3, 0], [F.x + 1.65, 0.3, 0], [F.x + 1.65, 0.45, 0], [F.x + 1.65, 0.45, vz], [v.x - 0.25, 0.45, vz]], 0.03, pipeM));
      if (tank) {
        const T = V.objects.get(tank.id).model.group.position;
        const up = v.x + 0.45;
        V.root.add(run([[v.x + 0.25, 0.45, vz], [up, 0.45, vz], [up, 2.0, vz], [T.x - 0.3, 2.0, vz], [T.x - 0.3, 2.0, 0], [T.x - 0.3, 1.85, 0]], 0.03, pipeM));
        feed = [up, 1.2, vz];
      }
    }
    const y2 = fieldOf(d.params?.retrolavado);
    if (y2) {
      const v = y2.group.position;
      const vz = v.z + 0.05;
      V.root.add(run([[F.x + 0.6, 0.12, 0], [F.x + 0.6, 0.12, vz - 0.25], [v.x - 0.35, 0.12, vz - 0.25], [v.x - 0.35, 0.45, vz - 0.25], [v.x - 0.35, 0.45, vz], [v.x - 0.25, 0.45, vz]], 0.03, pipeM));
      V.root.add(run([[v.x + 0.25, 0.45, vz], [v.x + 0.35, 0.45, vz], [v.x + 0.35, 0.05, vz]], 0.03, pipeM));
      const drain = box(0.22, 0.02, 0.22, mat(0x3a4048));
      drain.position.set(v.x + 0.35, 0.01, vz);
      V.root.add(drain);
    }
    const cl = plant.find((q) => q.type === "jwsim/chlorinator");
    if (cl && feed) {
      const C = V.objects.get(cl.id).model.group.position;
      V.root.add(run([[C.x + 0.43, 0.64, 0], [C.x + 0.6, 0.64, 0], [C.x + 0.6, 2.25, 0], [feed[0], 2.25, 0], [feed[0], 2.25, feed[2]], [feed[0], 2.03, feed[2]]], 0.008, mat(0xf2f4f7)));
    }
  }
}

/** Piso que nombra un pulsador de llamada («Llamar PB», «Llamar P2», «Piso 1»), o null. */
function callFloor(d) {
  if (d.type !== "jwsim/pushbutton-no") return null;
  const t = String(d.params?.label ?? "");
  if (!/llam|piso|^P\d|^PB/i.test(t)) return null;
  if (/\bPB\b|baja/i.test(t)) return 0;
  const m = t.match(/P(?:iso)?\s*(\d)/i);
  return m ? Number(m[1]) : null;
}
/** Arma la planta a partir de la escena (equipos de planta en el orden de su x en 2D). */
function rebuild(spec) {
  V.root.clear();
  V.objects.clear();
  // La cisterna que abastece a un edificio va en su azotea (la dibuja el edificio).
  const onRoof = new Set(
    spec.devices.filter((d) => d.type === "jwsim/building-water").map((d) => String(d.params?.cisterna ?? "").split(".")[0]),
  );
  // El cilindro de un tope o desviador va dibujado en su cinta.
  const onBelt = new Set(
    spec.devices.filter((d) => CONVEYORS.has(d.type) || d.type === "jwsim/feeder").flatMap((d) => [d.params?.tope, d.params?.desvio, d.params?.empujador]).filter((r) => r && Number.isNaN(Number(r))).map((r) => String(r).split(".")[0]),
  );
  const plant = spec.devices.filter((d) => PLANT.has(d.type) && !(d.type === "jwsim/tank" && onRoof.has(d.id)) && !(CYLINDERS.has(d.type) && onBelt.has(d.id))).sort((a, b) => (a.x ?? 0) - (b.x ?? 0));
  let x = 0;
  const huds = [];
  V.panel = null;
  queueMicrotask(() => V.labPlcUi?.());
  // El cable que se sigue queda resaltado en el tablero rearmado.
  queueMicrotask(() => {
    if (V.cableSel != null) seguirCable(V.cableSel);
  });
  V.pneuBoards = [];
  V.field = [];
  V.hits = [];
  V.hiMeshes = [];
  V.hiKey = "";
  V.zFront = 0;
  V.armIndex = new Map();
  // Todo apoya en la rejilla del piso (0,5 m o 0,25 m): la esquina de cada
  // huella cae en una línea, también en el acomodo automático.
  const G = Number(spec.plant3d?.grid) || 0.5;
  const align = (g, p3) => gridAlign(g, G, p3 ? "round" : "ceil");
  // Sin edificio (que lleva el suyo en la azotea), el tablero va al inicio de la planta.
  if (!plant.some((d) => d.type === "jwsim/building-water") && spec.devices.some((d) => d.type === "jwsim/jwplc-basic")) {
    // Sin planta y solo con equipos de riel y de frente (las prácticas del
    // curso): banco de trabajo en vez de tablero. plant3d.banco lo fuerza.
    const BENCH_OK = /\/(power-3ph|power-230vac|power-24vdc|transformer|igniter|rcd|breaker|motor-protector|jwplc-basic|contactor|overload-relay|relay|relay-4|timer-relay|timer-cyclic|ssr|lamp|pushbutton-lit|pushbutton-latch|pushbutton-no|pushbutton-nc|pushbutton-nono|pushbutton-nonc|selector-2|selector-3|selector-key|emergency-stop|buzzer)$/;
    // Laboratorio virtual: el módulo prearmado se arma como banco sobre la mesa.
    const kit = window.JwsimLab?.kitOf?.(spec) ?? null;
    const bench = kit ? true : spec.plant3d?.banco ?? (!plant.length && spec.devices.every((d) => BENCH_OK.test(d.type)));
    // Placa externa con máquina propia: la máquina, de pie en el piso, en vez del tablero.
    const maq = BOARD.ready && BOARD.maquina && !kit ? maquinaExterna(spec.devices.find((d) => d.type === "jwsim/jwplc-basic")?.id ?? "plc", spec) : null;
    const panel = maq ?? buildPanel(spec, { bench, kit });
    panel.bench = maq ? false : bench;
    panel.group.position.set(panel.W / 2, 0, 0);
    // Sin x/z (sólo se armó la placa o la puerta) el tablero queda en su sitio automático.
    const pp = spec.plant3d?.panel;
    if (pp && Number.isFinite(pp.x) && Number.isFinite(pp.z)) placeAt(panel.group, pp);
    align(panel.group, spec.plant3d?.panel);
    armTag(panel.group, "panel", "panel");
    const tag = label(maq ? BOARD.svg.getAttribute("data-nombre") || "Máquina" : kit ? `Laboratorio · ${kit.name}${kit.plcModules ? ` · ${kit.module ? kit.module.short : "sin PLC"}` : ""}` : bench ? "Banco de trabajo" : "Tablero");
    tag.position.set(0, panel.bottom + panel.H + 0.2, 0);
    panel.group.add(tag);
    V.root.add(panel.group);
    V.panel = panel;
    x = panel.group.position.x + panel.W / 2 + 1.0;
  }
  // Agrupar cilindros neumáticos en bancos horizontales de 2 o 3 (p. ej. 4 → 2+2),
  // o usar bancos personalizados definidos en scene.plant3d.pneuBoards.
  const cylRacks = new Map(); // id líder -> { devs, cfg }
  const cylSkip = new Set();
  const plantCyls = plant.filter((d) => CYLINDERS.has(d.type));
  const plantCylMap = new Map(plantCyls.map((d) => [d.id, d]));
  const assignedCyl = new Set();
  const usedBoardIds = new Set();
  // Laboratorio electroneumático: sus cilindros en una placa sobre el tablero.
  const labPneu = window.JwsimLab?.kitOf?.(spec)?.pneu ?? null;
  if (labPneu && V.panel) {
    const devs = labPneu.cylinders.map((id) => plantCylMap.get(id)).filter(Boolean);
    if (devs.length) {
      for (const q of devs) assignedCyl.add(q.id);
      cylRacks.set(devs[0].id, { devs, cfg: { id: "LAB", custom: true, lab: labPneu, size: labPneu.size, grid: 0.05, p3: null, coords: labPneu.coords } });
      for (let j = 1; j < devs.length; j++) cylSkip.add(devs[j].id);
    }
  }
  for (const b of spec.plant3d?.pneuBoards ?? []) {
    if (!b || typeof b !== "object") continue;
    if (labPneu && b.id === "LAB") continue; // la del laboratorio es parte del tablero
    const devs = Object.keys(b.layout ?? {})
      .filter((id) => plantCylMap.has(id) && !assignedCyl.has(id))
      .map((id) => plantCylMap.get(id));
    if (!devs.length) continue;
    for (const q of devs) assignedCyl.add(q.id);
    const bid = String(b.id || "");
    if (bid) usedBoardIds.add(bid);
    const p3 = Number.isFinite(Number(b.x)) && Number.isFinite(Number(b.z)) ? { x: Number(b.x), z: Number(b.z), r: Number(b.r) || 0 } : null;
    cylRacks.set(devs[0].id, {
      devs,
      cfg: { id: bid || null, custom: true, size: b.size, grid: Number(b.grid) || 0.05, p3, coords: devs.map((q) => b.layout[q.id]) },
    });
    for (let j = 1; j < devs.length; j++) cylSkip.add(devs[j].id);
  }
  const nextBoardId = () => {
    for (let i = 1; ; i++) {
      const id = `BN${i}`;
      if (!usedBoardIds.has(id)) {
        usedBoardIds.add(id);
        return id;
      }
    }
  };
  const batchCounts = (n) => {
    const k = Math.ceil(n / 3);
    const out = [];
    let rem = n;
    for (let i = 0; i < k; i++) {
      const c = Math.ceil(rem / (k - i));
      out.push(c);
      rem -= c;
    }
    return out;
  };
  const assignBatches = (list) => {
    let idx = 0;
    for (const c of batchCounts(list.length)) {
      const grp = list.slice(idx, idx + c);
      cylRacks.set(grp[0].id, {
        devs: grp,
        cfg: { id: nextBoardId(), custom: false, size: null, grid: 0.05, p3: grp[0].p3 ?? null, coords: null },
      });
      for (let j = 1; j < grp.length; j++) cylSkip.add(grp[j].id);
      idx += c;
    }
  };
  const autoCyls = [];
  const p3Groups = new Map();
  for (const d of plantCyls) {
    if (assignedCyl.has(d.id)) continue;
    if (!d.p3) {
      autoCyls.push(d);
    } else {
      const key = `${Number(d.p3.x) || 0}|${Number(d.p3.z) || 0}|${Number(d.p3.r) || 0}`;
      if (!p3Groups.has(key)) p3Groups.set(key, []);
      p3Groups.get(key).push(d);
    }
  }
  if (autoCyls.length) assignBatches(autoCyls);
  for (const grp of p3Groups.values()) assignBatches(grp);

  for (const d of plant) {
    if (cylSkip.has(d.id)) continue;
    const rackInfo = cylRacks.get(d.id);
    const rackDevs = rackInfo?.devs;
    const p = d.params ?? {};
    const xBefore = x;
    const BUILD = {
      "jwsim/conveyor": buildConveyor,
      "jwsim/conveyor-physics": buildConveyorPhysics,
      "jwsim/feeder": buildFeeder,
      "jwsim/bin": buildBin,
      "jwsim/tank": buildTank,
      "jwsim/door": buildDoor,
      "jwsim/building-water": buildBuilding,
      "jwsim/lift": buildLift,
      "jwsim/sand-filter": buildFilter,
      "jwsim/chlorinator": buildChlorinator,
      "jwsim/compressor": buildCompressor,
      "jwsim/service-unit": buildServiceUnit,
      "jwsim/kuka-kr60": buildKukaKr60,
    };
    const model = rackDevs ? buildCylinder(p, spec, rackDevs.length, rackInfo.cfg) : (BUILD[d.type] ?? buildCylinder)(p, spec);
    if (model.panel?.vfds) V.panel = model.panel;
    // Montacargas: los pulsadores de llamada van en la botonera de su piso.
    if (model.station) {
      model.calls = [];
      for (const q of spec.devices) {
        const f = callFloor(q);
        if (f == null || f >= model.n) continue;
        const c = model.station(f, q.id);
        model.calls.push({ id: q.id, btn: c.btn });
        V.hits.push({ mesh: c.btn, id: q.id });
      }
    }
    const [w] = model.size;
    // El tanque se dibuja centrado en su eje; el resto desde su borde izquierdo.
    model.group.position.set(d.type === "jwsim/tank" ? x + 0.6 : x, 0, 0);
    const placeP3 = rackDevs ? rackInfo.cfg.p3 : d.p3;
    if (placeP3) placeAt(model.group, placeP3);
    const sh = align(model.group, placeP3);
    if (!placeP3) x += sh.dx;
    // Cinta que recibe de un alimentador: arranca pegada a su mesa.
    if (CONVEYORS.has(d.type) && !d.p3 && p.desde) {
      const f = V.objects.get(String(p.desde).split(".")[0]);
      if (f && f.type === "jwsim/feeder" && f.model.pusherId) {
        model.group.position.x = f.model.group.position.x + f.model.size[0];
        model.group.position.z = f.model.group.position.z;
        x = model.group.position.x;
      }
    }
    // Robot con sensor en la cinta: toma la caja parada contra el tope.
    if (d.type === "jwsim/kuka-kr60" && !d.p3 && p.sensor) {
      const c = V.objects.get(String(p.sensor).split(".")[0]);
      if (c && CONVEYORS.has(c.type)) {
        const cp = spec.devices.find((q) => q.id === String(p.sensor).split(".")[0])?.params ?? {};
        const stop = Number(cp.tope ?? 0);
        const at = stop > 0 ? stop - c.model.len / 2 : c.model.sB;
        model.group.position.x = c.model.group.position.x + at - model.tomaX;
        model.group.position.z = c.model.group.position.z;
        x = model.group.position.x;
      }
    }
    // Robot: la mesa de toma queda justo bajo el final de la cinta que lo alimenta.
    if (d.type === "jwsim/kuka-kr60" && !d.p3 && p.desde && !p.sensor) {
      const c = V.objects.get(String(p.desde).split(".")[0]);
      if (c && CONVEYORS.has(c.type)) {
        model.group.position.x = c.model.group.position.x + c.model.size[0] + 0.12 - model.tomaX;
        model.group.position.z = c.model.group.position.z;
        x = model.group.position.x;
      }
    }
    armTag(model.group, "dev", d.id);
    if (!rackDevs) {
      const tag = label(d.id);
      tag.position.set(w / 2 - (d.type === "jwsim/tank" ? 0.6 : 0), d.type === "jwsim/door" ? 2.9 : d.type === "jwsim/building-water" ? model.height + 0.2 : d.type === "jwsim/lift" ? model.tall + 0.6 : d.type === "jwsim/bin" ? 0.9 : d.type === "jwsim/feeder" ? 2.0 : d.type === "jwsim/kuka-kr60" ? 3.2 : d.type === "jwsim/compressor" ? 0.9 : d.type === "jwsim/service-unit" ? 1.35 : 2.2, 0);
      model.group.add(tag);
    }
    V.root.add(model.group);
    const mountSensorsFor = (dev, slotModel) => {
      const beacons = [];
      for (const s of spec.devices.filter((q) => SENSORS.has(q.type) && (sourceOf(q).startsWith(`${dev.id}.`) || (slotModel.pusherId && sourceOf(q).startsWith(`${slotModel.pusherId}.`))))) {
        const key = sourceOf(s).slice(dev.id.length + 1);
        if (slotModel.reed && s.type === "jwsim/sensor-cylinder") {
          const b = slotModel.reed(s.params.end);
          const t = label(s.id);
          t.position.y = 0.08;
          b.add(t);
          slotModel.group.add(b);
          beacons.push({ id: s.id, b });
          continue;
        }
        if (s.type === "jwsim/sensor-cylinder") {
          const b = slotSensor();
          b.position.set(s.params.end === "extendido" ? CYL.front - CYL.capLen - 0.025 : CYL.rear + CYL.capLen + 0.025, CYL.y + CYL.tubeR + 0.0125, CYL.z);
          const t = label(s.id);
          t.position.y = 0.05;
          b.add(t);
          (slotModel.cyl ?? slotModel.group).add(b);
          beacons.push({ id: s.id, b });
          continue;
        }
        const min = Number(s.params.min ?? (s.params.alto != null ? Number(s.params.alto) / 100 : 1));
        if (CYLINDERS.has(dev.type) && s.type === "jwsim/limit-switch") {
          const max = Number(s.params.max ?? min);
          const cylPos = Math.max(0, Math.min(1, (min + max) / 2));
          const b = rollerSwitch();
          b.position.set(headX(cylPos) + 0.0125, CYL.y - CYL.headR - 0.0125 - 0.05, CYL.z);
          const t = label(s.id);
          t.position.y = -0.155;
          b.add(t);
          slotModel.cyl.add(b);
          beacons.push({ id: s.id, b });
          continue;
        }
        if (slotModel.liftSwitch && s.type === "jwsim/limit-switch") {
          const b = slotModel.liftSwitch(s, key, LIFT_K);
          if (b) {
            beacons.push({ id: s.id, b });
            continue;
          }
        }
        if (slotModel.sensor) {
          const b = slotModel.sensor(key);
          const t = label(s.id);
          t.position.set(0, -0.1, -0.12);
          b.add(t);
          slotModel.group.add(b);
          beacons.push({ id: s.id, b });
          continue;
        }
        const onTank = dev.type === "jwsim/tank";
        const sw = s.type === "jwsim/limit-switch" && !CONVEYORS.has(dev.type) && !onTank;
        const b = onTank ? levelSwitch() : sw ? rollerSwitch() : beacon();
        if (sw) b.scale.setScalar(2.2);
        if (CONVEYORS.has(dev.type)) b.position.set(key === "sensorB" ? slotModel.sB : slotModel.sA, 0.7, slotModel.W / 2 + 0.25);
        else if (onTank) b.position.set(-slotModel.wallR(min), 0.2 + Math.max(0.04, Math.min(0.97, min)) * slotModel.H, 0);
        else if (dev.type === "jwsim/lift") {
          const k = key === "altura" ? Math.max(-0.4, Math.min(Number(dev.params?.entrePisos ?? 3) * 5, min)) * LIFT_K : Number(key.replace(/\D/g, "") || 0) * Number(dev.params?.entrePisos ?? 3) * LIFT_K;
          b.position.set(key === "altura" ? -0.35 : 1.5, Math.max(0, k), key === "altura" ? 0.6 : -0.65);
          slotModel.usedSw ??= [];
          const near = slotModel.usedSw.filter((q) => q.x === b.position.x && Math.abs(q.y - b.position.y) < 0.3).length;
          if (near) b.position.z += (key === "altura" ? -0.42 : 0.42) * near;
          slotModel.usedSw.push({ x: b.position.x, y: b.position.y });
        } else if (dev.type === "jwsim/door") b.position.set(key === "persona" ? 0.2 : min > 0.5 ? 2 * slotModel.A - 0.2 : slotModel.A - 0.2, 0, 0.35);
        else b.position.set(min > 0.5 ? 1.4 : 0.9, 0, 0.35);
        if (sw) b.position.y += 0.25;
        if (sw && dev.type === "jwsim/lift") {
          const px = b.position.x < 0.55 ? 0 : 1.1;
          const len = Math.abs(b.position.x - px);
          const br = box(len, 0.03, 0.03, mat(0x5b6470, { metalness: 0.4 }));
          br.position.set((b.position.x + px) / 2, b.position.y - 0.13, b.position.z);
          slotModel.group.add(br);
        }
        const t = label(s.id);
        t.position.y = onTank ? 0.08 : sw ? 0.1 : 0.8;
        if (onTank) t.position.x = -0.12;
        b.add(t);
        slotModel.group.add(b);
        beacons.push({ id: s.id, b });
      }
      return beacons;
    };
    if (rackDevs) {
      const boardId = rackInfo.cfg.id || nextBoardId();
      model.group.userData.arm.ids = rackDevs.map((q) => q.id);
      model.group.userData.arm.pneuId = boardId;
      for (const q of rackDevs) V.armIndex.set(`dev:${q.id}`, model.group);
      const multiRow = model.slots.some((sl) => Math.abs(sl.ly - model.slots[0].ly) > 0.15);
      model.group.userData.pneu = {
        id: boardId,
        custom: rackInfo.cfg.custom,
        w: model.w,
        h: model.h,
        yBottom: model.yBottom,
        yTop: model.yTop,
        zPanel: -0.0125,
        grid: rackInfo.cfg.grid,
        cylBox: CYL_BOX,
        items: rackDevs.map((q, idx) => ({
          id: q.id,
          cyl: model.slots[idx].cyl,
          lx: model.slots[idx].lx,
          ly: model.slots[idx].ly,
        })),
      };
      V.pneuBoards.push(model.group);
      rackDevs.forEach((q, idx) => {
        const sl = model.slots[idx];
        sl.cyl.userData.pneuCyl = q.id;
        const tag = label(q.id);
        // Laboratorio: cada válvula ya lleva su placa (Y1…) en el tablero.
        if (rackInfo.cfg.lab) tag.visible = false;
        if (multiRow) {
          tag.position.set(CYL.rear + 0.225, CYL.y + 0.135, CYL.z);
          sl.cyl.add(tag);
        } else {
          tag.position.set(sl.lx + 0.4, model.yTop + 0.2, 0);
          model.group.add(tag);
        }
        const slotModel = { group: model.group, focusObj: sl.cyl, cyl: sl.cyl, rod: sl.rod, tip: sl.tip, S: model.S, size: model.size };
        const beacons = mountSensorsFor(q, slotModel);
        V.objects.set(q.id, { type: q.type, model: slotModel, beacons, motor: String(q.params?.motor ?? "").split(".")[0] });
        huds.push(q.id);
      });
    } else {
      const beacons = mountSensorsFor(d, model);
      V.objects.set(d.id, { type: d.type, model, beacons, motor: String(p.motor ?? "").split(".")[0] });
      // Cisterna en la azotea: es su propio equipo (nivel, rebalse) aunque la dibuje el edificio.
      if (model.tank) {
        const tt = label(model.tankId);
        tt.position.set(0, model.tank.H + 0.6, 0);
        model.tank.group.add(tt);
        V.objects.set(model.tankId, { type: "jwsim/tank", model: model.tank, beacons: [], motor: "" });
      }
      huds.push(d.id);
    }
    // Laboratorio: la placa de cilindros va en el tablero del banco (no en la fila de la planta).
    if (rackInfo?.cfg?.lab && V.panel?.hinge) {
      const L = rackInfo.cfg.lab;
      for (const q of rackDevs) V.armIndex.delete(`dev:${q.id}`);
      V.pneuBoards = V.pneuBoards.filter((b) => b !== model.group);
      // Es parte del tablero: no se elige ni se mueve en «Armar».
      delete model.group.userData.arm;
      delete model.group.userData.pneu;
      V.panel.hinge.add(model.group);
      model.group.scale.setScalar(L.scale);
      model.group.rotation.set(0, 0, 0);
      model.group.position.set(L.x, L.y, 0.004);
      x = xBefore;
      continue;
    }
    x += w + 1.2;
  }
  // Campo: lo que no dibuja ninguna planta va en una fila adelante, con su
  // canalización desde el tablero.
  const plantIds = new Set(plant.map((d) => d.id));
  const drawn = new Set();
  for (const d of plant) {
    const pp = d.params ?? {};
    const keys = d.type === "jwsim/building-water" ? ["bombas"] : d.type === "jwsim/tank" && spec.devices.some((q) => q.id === String(pp.bomba ?? "").split(".")[0] && FIELD.motor.has(q.type)) ? ["bomba"] : ["motor"];
    for (const k of keys) for (const id of String(pp[k] ?? "").split(/[\s,;]+/)) if (id) drawn.add(id.split(".")[0]);
  }
  const building = plant.some((d) => d.type === "jwsim/building-water");
  const field = spec.devices.filter((d) => {
    if (!FIELD.kinds.has(d.type) || drawn.has(d.id)) return false;
    if ((V.panel?.bench || compactPanel(spec, !!V.panel?.bench, V.panel?.kit)) && d.type === "jwsim/buzzer") return false; // va al frente del banco o en la puerta del gabinete mural
    if (SENSORS.has(d.type) && plantIds.has(sourceOf(d).split(".")[0])) return false;
    if (building && (d.type === "jwsim/pressure-rs485" || d.type === "jwsim/float-switch")) return false;
    return true;
  });
  const lampsBy = (c) => spec.devices.find((d) => d.type === "jwsim/lamp" && d.params?.color === c);
  // En el laboratorio los pilotos van en el tablero: sin semáforo.
  const traffic = !plant.length && !window.JwsimLab?.kitOf?.(spec) && ["rojo", "amarillo", "verde"].every(lampsBy);
  const items = [];
  if (traffic) items.push({ id: "semaforo", label: "Semáforo", model: buildTrafficLight(["rojo", "amarillo", "verde"].map((c) => ({ id: lampsBy(c).id, hex: LAMP_HEX[c] }))), w: 0.7 });
  const pumpIds = new Set(plant.filter((q) => q.type === "jwsim/sand-filter").map((q) => String(q.params?.bomba ?? "").split(".")[0]));
  for (const d of field) items.push({ id: d.id, label: d.id, model: buildField(d, pumpIds.has(d.id) ? "pump" : null), w: d.type === "jwsim/sensor-photoelectric" ? 1.3 : FIELD.motor.has(d.type) ? 0.8 : 0.6 });
  // Cada equipo de campo va junto a la planta con la que trabaja (la que lo
  // nombra en sus parámetros o a la que mide); el resto, en la fila de campo.
  const refs = (d) => Object.values(d.params ?? {}).filter((v) => typeof v === "string").map((v) => v.split(".")[0]);
  const hostOf = (d) => {
    const own = refs(d).find((id) => plantIds.has(id));
    if (own) return own;
    return plant.find((pd) => refs(pd).includes(d.id))?.id ?? null;
  };
  const centerOf = (id) => {
    const o = V.objects.get(id);
    const gx = o.model.group.position.x;
    return o.type === "jwsim/tank" ? gx : gx + o.model.size[0] / 2;
  };
  const zOf = (id) => V.objects.get(id).model.group.position.z;
  const hosted = new Map();
  for (const it of items) {
    const d = spec.devices.find((q) => q.id === it.id);
    const h = d && V.objects.has(hostOf(d) ?? "") ? hostOf(d) : null;
    it.host = h;
    if (h) hosted.set(h, [...(hosted.get(h) ?? []), it]);
  }
  for (const list of hosted.values()) list.forEach((it, j) => (it.slot = j - (list.length - 1) / 2));
  const inModel = modelLinked(spec);
  if (items.length) {
    const side = !plant.length && !!V.panel;
    const free = items.filter((it) => !it.host);
    const fz = side ? 0.2 : hosted.size ? 2.1 : V.panel ? 1.6 : 0;
    let fx = side ? V.panel.W + 0.5 : 0.3;
    const conduitM = mat(0x5f6670, { roughness: 0.6 });
    items.forEach((it, k) => {
      const m = it.model;
      const px = it.host ? centerOf(it.host) + it.slot * 1.0 - 0.15 : fx;
      const pz = it.host ? zOf(it.host) + 1.05 : fz;
      m.group.position.set(px + 0.15, 0, pz);
      // Banco de trabajo: el semáforo es un módulo didáctico, más chico.
      if (V.panel?.bench && it.id === "semaforo") m.group.scale.setScalar(0.6);
      const fd = spec.devices.find((q) => q.id === it.id);
      if (fd?.p3) placeAt(m.group, fd.p3);
      const sh = align(m.group, fd?.p3);
      if (!it.host && !fd?.p3) fx += sh.dx;
      // Equipo que ya se ve dentro de un modelo importado (extractor M1…): sin
      // su modelo genérico; se lista y se enfoca dentro del modelo.
      if (fd && !inModel.has(it.id)) armTag(m.group, "dev", fd.id);
      V.root.add(m.group);
      if (inModel.has(it.id)) {
        m.group.visible = false;
        V.field.push({ id: it.id, m });
        return;
      }
      const tag = label(it.label);
      tag.position.set(0, it.id === "semaforo" ? 2.5 : 1.05, 0);
      m.group.add(tag);
      for (const h of m.hit ?? []) V.hits.push({ mesh: h, id: it.id });
      V.field.push({ id: it.id, m });
      // Canalización: baja del tablero, va por el piso y sube al equipo.
      if (V.panel && !building) {
        const P = V.panel;
        const gx = P.group.position.x + P.glandX(k, items.length);
        const gz = P.D / 2 - 0.08;
        // Entrada del equipo (girada con él si se armó a mano).
        const ap = new THREE.Vector3(...m.anchor).multiplyScalar(m.group.scale.x).applyAxisAngle(new THREE.Vector3(0, 1, 0), m.group.rotation.y).add(m.group.position);
        const ax = ap.x;
        const az = ap.z;
        const lane = side ? fz + 0.55 + k * 0.05 : m.group.position.z - 0.4 - k * 0.04;
        V.root.add(run([[gx, P.bottom, gz], [gx, 0.03, gz], [gx, 0.03, lane], [ax, 0.03, lane], [ax, 0.03, az], [ax, ap.y, az]], 0.016, conduitM));
      }
      if (!it.host) fx += it.w + 0.3;
    });
    x = Math.max(x, fx + 0.9);
    V.zFront = side ? 0.3 : free.length ? fz : 1.05;
  }
  processPipes(plant);
  for (const h of V.panel?.hits ?? []) V.hits.push(h);
  V.overlay ??= new THREE.Scene();
  V.overlay.clear();
  V.diagMarks = diagMarks();
  V.overlay.add(V.diagMarks.group);
  paintDiag();
  // Piezas de ambiente de la planta armada a mano (sin E/S).
  const pieces = spec.plant3d?.pieces ?? [];
  V.modelRotors = [];
  V.modelParts = new Map();
  V.modelFocus = new Map();
  for (const pc of pieces) {
    const g = pc.kind === "modelo" ? buildImported(pc, spec) : buildPiece(pc.kind, pc.params, { mat, box, cyl, meshPanel });
    placeAt(g, pc);
    align(g, pc);
    armTag(g, "piece", pc.id);
    V.root.add(g);
  }
  V.extent = Math.max(2, x - 1.2);
  // Armada a mano: el encuadre sigue a lo que hay, no a la fila automática.
  V.fitBox = null;
  if (pieces.length || spec.plant3d?.panel || spec.devices.some((d) => d.p3)) {
    const bb = new THREE.Box3().setFromObject(V.root);
    if (!bb.isEmpty()) V.fitBox = bb;
  }
  const roof = [...V.objects.values()].find((o) => o.model.roofY);
  V.focus = roof ? roof.model.roofY + 0.5 : null;
  if (V.scene.fog) {
    V.scene.fog.near = roof ? 42 : 26;
    V.scene.fog.far = roof ? 115 : 70;
  }
  V.height = Math.max(0, ...[...V.objects.values()].map((o) => o.model.height ?? 0));
  contactShadows(V.root);
  sunShadows(V.root);
  normalizeLabels(V.root);
  if (!V.keepCamera && !V.keepOnce) fitView();
  V.armarUi?.afterRebuild();
  const empty = document.getElementById("view3d-empty");
  if (empty) empty.hidden = plant.length > 0 || !!V.panel || items.length > 0 || pieces.length > 0;
}

/**
 * Modelos 3D importados (.glb). Se cargan una vez por archivo; al terminar se
 * vuelve a dibujar la planta. Cada nodo con extras.jwsim (GLTFLoader lo deja
 * en userData) es una parte reconocida: un «extractor» se enlaza a un motor
 * de la escena (extras.jwsim.motor o el enlace elegido en Armar) y su
 * «rotor» gira con la velocidad de ese motor.
 */
const GLB = new Map();
function loadGlb(src) {
  let e = GLB.get(src);
  if (e) return e;
  e = { scene: null, error: null };
  GLB.set(src, e);
  // Sin fetch: la CSP del renderer no permite connect-src data:.
  Promise.resolve()
    .then(() => {
      const bin = atob(String(src).slice(String(src).indexOf(",") + 1));
      const buf = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
      return new Promise((res, rej) => new GLTFLoader().parse(buf.buffer, "", res, rej));
    })
    .then((gl) => {
      e.scene = gl.scene;
      V.sig = null;
      if (V.visible) window.Jwsim3D?.show(true);
    })
    .catch((err) => {
      e.error = String(err?.message ?? err);
      window.consoleWrite?.(`[jwsim] No se pudo abrir el modelo 3D: ${e.error}\n`, "err");
    });
  return e;
}
/** Equipos de la escena que se ven dentro de un modelo importado ya cargado. */
function modelLinked(spec) {
  const out = new Set();
  for (const pc of spec.plant3d?.pieces ?? []) {
    const sc = pc.kind === "modelo" && pc.params?.src ? GLB.get(pc.params.src)?.scene : null;
    sc?.traverse((n) => {
      const j = n.userData?.jwsim;
      if (j?.rol !== "extractor") return;
      const id = pc.enlaces?.[n.name] ?? j.motor ?? "";
      if (id) out.add(id);
    });
  }
  return out;
}
function buildImported(pc, spec) {
  const g = new THREE.Group();
  const src = pc.params?.src;
  if (!src) return g;
  const e = loadGlb(src);
  if (!e.scene) {
    // Marcador mientras carga (o si el archivo no abre).
    const m = box(1, 0.05, 1, mat(e.error ? 0xc0392b : 0x9aa1a5));
    m.position.set(0.5, 0.025, 0.5);
    g.add(m);
    return g;
  }
  const s = Number(pc.params?.escala) || 1;
  const model = e.scene.clone(true);
  model.scale.setScalar(s);
  g.add(model);
  const ids = new Set(spec.devices.map((d) => d.id));
  const parts = [];
  model.traverse((n) => {
    const j = n.userData?.jwsim;
    if (n.isMesh) n.castShadow = n.receiveShadow = !n.material?.transparent;
    // Mallas y láminas transparentes: sin escribir profundidad (dos mallas
    // superpuestas no se tapan a parches) y con filtrado anisótropo para que
    // la cuadrícula no haga moiré al verse de lejos o rasante.
    if (n.isMesh && n.material?.transparent && !n.material.userData.jwMalla) {
      const m = n.material;
      m.userData.jwMalla = true;
      m.depthWrite = false;
      if (m.map) {
        m.map.anisotropy = V.renderer?.capabilities.getMaxAnisotropy?.() ?? 8;
        m.map.needsUpdate = true;
      }
    }
    if (!j?.rol) return;
    const linkable = j.rol === "extractor";
    const device = linkable ? (pc.enlaces?.[n.name] ?? j.motor ?? "") : "";
    parts.push({ name: n.name, rol: j.rol, linkable, device });
    if (linkable && device && ids.has(device)) {
      V.modelFocus.set(device, n);
      n.traverse((k) => {
        if (k !== n && k.userData?.jwsim?.rol === "rotor") V.modelRotors.push({ node: k, id: device, axis: k.userData.jwsim.eje || "z" });
      });
    }
  });
  V.modelParts.set(pc.id, parts);
  return g;
}

/** Lugar armado a mano { x, z, r } (m y grados, giro en sentido antihorario visto desde arriba). */
function placeAt(g, p) {
  g.position.set(Number(p.x) || 0, g.position.y, Number(p.z) || 0);
  g.rotation.y = THREE.MathUtils.degToRad(Number(p.r) || 0);
}
/** Marca un grupo como movible en el modo «Armar» (equipo, tablero o pieza). */
function armTag(g, kind, id) {
  g.userData.arm = { kind, id };
  V.armIndex.set(`${kind}:${id}`, g);
}

/** Manómetro de frente: esfera blanca y aguja que gira con la presión. */
function gauge(r) {
  const g = new THREE.Group();
  const rim = cyl(r, 0.025, mat(0x2a2e33, { metalness: 0.6 }), 32);
  rim.rotation.x = Math.PI / 2;
  const face = new THREE.Mesh(new THREE.CircleGeometry(r * 0.86, 32), mat(0xf4f5f6, { roughness: 0.4 }));
  face.position.z = 0.0135;
  const needle = new THREE.Group();
  const n = box(Math.max(0.003, r * 0.12), r * 0.75, 0.003, mat(0xd8282d));
  n.position.y = (r * 0.75) / 2;
  needle.add(n);
  needle.position.z = 0.0155;
  g.add(rim, face, needle);
  g.userData.needle = needle;
  return g;
}
/** Aguja a 0..max bar sobre un arco de ±130°. */
const needleTo = (gg, bar, max) => (gg.userData.needle.rotation.z = THREE.MathUtils.degToRad(130 - (Math.max(0, Math.min(max, bar)) / max) * 260));

/** Compresor de pistón de 50 L sobre tanque horizontal (medidas reales en múltiplos de 2,5 cm). */
function buildCompressor() {
  const g = new THREE.Group();
  const red = mat(0xc8312f, { metalness: 0.3, roughness: 0.45 });
  const tank = cyl(0.15, 0.6, red, 32);
  tank.rotation.z = Math.PI / 2;
  tank.position.set(0.45, 0.275, 0);
  const capL = new THREE.Mesh(new THREE.SphereGeometry(0.15, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), red);
  capL.rotation.z = Math.PI / 2;
  capL.position.set(0.15, 0.275, 0);
  const capR = capL.clone();
  capR.rotation.z = -Math.PI / 2;
  capR.position.x = 0.75;
  for (const x of [0.25, 0.65]) {
    const foot = box(0.05, 0.15, 0.3, mat(COL.post));
    foot.position.set(x, 0.075, 0);
    g.add(foot);
  }
  const plate = box(0.5, 0.025, 0.25, mat(0x3a4048));
  plate.position.set(0.45, 0.4375, 0);
  const motor = cyl(0.075, 0.225, mat(0x3d6585, { metalness: 0.35 }), 24);
  motor.rotation.z = Math.PI / 2;
  motor.position.set(0.3, 0.525, 0.025);
  const pump = box(0.15, 0.175, 0.15, mat(0xa8b0b8, { metalness: 0.55, roughness: 0.35 }));
  pump.position.set(0.575, 0.5375, 0.025);
  const head = box(0.175, 0.05, 0.175, mat(0x7b8794, { metalness: 0.5 }));
  head.position.set(0.575, 0.65, 0.025);
  const wheel = new THREE.Group();
  const disc = cyl(0.1, 0.025, mat(0x23272d), 28);
  disc.rotation.x = Math.PI / 2;
  const spoke = box(0.175, 0.025, 0.025, mat(0xe7ebef));
  spoke.position.z = 0.015;
  wheel.add(disc, spoke);
  wheel.position.set(0.45, 0.55, 0.125);
  const stem = cyl(0.0125, 0.075, mat(0x7b8794, { metalness: 0.5 }), 12);
  stem.position.set(0.775, 0.425, 0.05);
  const sw = box(0.075, 0.075, 0.05, mat(0x1f2328));
  sw.position.set(0.775, 0.5, 0.05);
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.0125, 12, 8), mat(COL.off, { emissive: 0x000000 }));
  led.position.set(0.775, 0.5, 0.075);
  const ggStem = cyl(0.0125, 0.05, mat(0x7b8794, { metalness: 0.5 }), 12);
  ggStem.rotation.x = Math.PI / 2;
  ggStem.position.set(0.8, 0.4, 0.0625);
  const gg = gauge(0.025);
  gg.position.set(0.8, 0.4, 0.0875);
  g.add(tank, capL, capR, plate, motor, pump, head, wheel, stem, sw, led, ggStem, gg);
  return { group: g, wheel, led, gauge: gg, size: [0.9, 0.35] };
}

/**
 * Robot KUKA KR 60-3 sobre su pedestal, con el KR C4 y el smartPAD, la mesa
 * de toma al final de la cinta y el pallet. Las cotas son las de la ficha
 * (815, 350, 850, 145, 820, 170 mm) y los ejes siguen a a1..a6 del modelo
 * (scene/devices/robot.mjs). Dentro de «rf» se trabaja en el marco del robot
 * (X adelante = +z del mundo, Y izquierda = +x, Z arriba = +y).
 */
function buildKukaKr60(p) {
  const num0 = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
  const g = new THREE.Group();
  const PED = 0.5; // pedestal negro, como el de la foto del laboratorio
  const BX = 1.7; // eje A1 desde el borde izquierdo (la cinta termina en x = 0)
  const orange = mat(0xf26a1b, { metalness: 0.25, roughness: 0.42 });
  const black = mat(0x1d2024, { metalness: 0.3, roughness: 0.55 });
  const grey = mat(0x8c939b, { metalness: 0.6, roughness: 0.35 });
  const dark = mat(0x34393f, { metalness: 0.45, roughness: 0.5 });
  // Pedestal: placa octogonal y columna negra.
  const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.05, 8), dark);
  plate.position.set(BX, 0.025, 0);
  const column = cyl(0.36, PED - 0.05, black, 32);
  column.position.set(BX, 0.05 + (PED - 0.05) / 2, 0);
  g.add(plate, column);
  const rf = new THREE.Group();
  rf.matrixAutoUpdate = false;
  rf.matrix.makeBasis(new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0));
  rf.matrix.setPosition(BX, PED, 0);
  g.add(rf);
  /** Cilindro con eje a lo largo de x, y o z del marco del robot. */
  const cylAx = (r, h, m, axis, seg = 28) => {
    const c = cyl(r, h, m, seg);
    if (axis === "x") c.rotation.z = Math.PI / 2;
    if (axis === "z") c.rotation.x = Math.PI / 2;
    return c;
  };
  const at = (o, x, y, z) => {
    o.position.set(x, y, z);
    return o;
  };
  // Base fija (anillo naranja) y carrusel (A1).
  rf.add(at(cylAx(0.38, 0.12, orange, "z", 40), 0, 0, 0.06));
  const j1 = new THREE.Group();
  rf.add(j1);
  j1.add(at(cylAx(0.33, 0.3, orange, "z", 40), 0, 0, 0.27));
  j1.add(at(box(0.55, 0.5, 0.3, orange), 0.12, 0, 0.55));
  j1.add(at(cylAx(0.2, 0.62, orange, "y", 32), 0.35, 0, 0.815)); // cubo del eje A2
  const motA1 = at(box(0.22, 0.2, 0.26, black), -0.25, 0.18, 0.45);
  const motA2 = at(cylAx(0.11, 0.26, black, "y"), 0.35, -0.42, 0.815);
  j1.add(motA1, motA2);
  // Brazo (A2): de 0 a 850 mm en x.
  const j2 = new THREE.Group();
  j2.position.set(0.35, 0, 0.815);
  j1.add(j2);
  j2.add(at(box(0.85, 0.24, 0.26, orange), 0.425, 0.12, 0));
  j2.add(at(cylAx(0.17, 0.3, orange, "y", 32), 0, 0.12, 0));
  j2.add(at(cylAx(0.15, 0.36, orange, "y", 32), 0.85, 0.05, 0));
  // Compensador de peso (cilindro negro paralelo al brazo).
  j2.add(at(cylAx(0.06, 0.6, black, "x", 16), 0.35, 0.3, -0.12));
  // Antebrazo (A3): carcasa con motores atrás y tubo hasta la muñeca.
  const j3 = new THREE.Group();
  j3.position.set(0.85, 0, 0);
  j2.add(j3);
  j3.add(at(box(0.42, 0.3, 0.3, orange), 0.0, 0, 0.12));
  j3.add(at(box(0.26, 0.24, 0.22, black), -0.3, 0, 0.16)); // motores A4-A6
  j3.add(at(cylAx(0.1, 0.62, orange, "x", 28), 0.5, 0, 0.145));
  // Muñeca (A4, A5) y brida (A6).
  const j4 = new THREE.Group();
  j4.position.set(0.82, 0, 0.145);
  j3.add(j4);
  j4.add(at(box(0.16, 0.2, 0.16, orange), -0.06, 0, 0));
  const j5 = new THREE.Group();
  j4.add(j5);
  j5.add(at(cylAx(0.085, 0.2, orange, "y", 24), 0, 0, 0));
  j5.add(at(cylAx(0.07, 0.12, orange, "x", 24), 0.08, 0, 0));
  const j6 = new THREE.Group();
  j6.position.set(0.17, 0, 0);
  j5.add(j6);
  j6.add(at(cylAx(0.07, 0.03, grey, "x", 24), -0.015, 0, 0));
  // Pinza neumática: bloque y dos dedos (el TCP queda 230 mm bajo la brida).
  // Pinza de dos mordazas paralelas para la caja de 300 mm: cuerpo en la
  // brida, guía transversal y dos mordazas que bajan por los costados de la
  // caja (la caja cuelga con su cara superior en el TCP).
  j6.add(at(box(0.12, 0.16, 0.14, grey), 0.06, 0, 0));
  j6.add(at(box(0.05, 0.42, 0.09, grey), 0.145, 0, 0));
  const fingers = [-1, 1].map(() => {
    const f = new THREE.Group();
    f.add(at(box(0.05, 0.06, 0.11, dark), 0.175, 0, 0)); // carro sobre la guía
    f.add(at(box(0.2, 0.02, 0.1, dark), 0.29, 0, 0)); // mordaza: de 190 a 390 mm de la brida
    return f;
  });
  j6.add(...fingers);
  // Caja en la pinza: la misma caja de cartón de la cinta (300 mm de largo,
  // alto = «Alto de la caja»). Cuelga bajo el TCP y gira con la pinza.
  const boxOf = (hb) => cardboardBox(0.3, hb, hb);
  let heldH = 0.24;
  let held = boxOf(heldH);
  held.visible = false;
  g.add(held);
  let yaw0 = null;
  const toolYaw = () => {
    const q = new THREE.Quaternion();
    j6.getWorldQuaternion(q);
    const v = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    return Math.atan2(-v.z, v.x);
  };
  const tcp = new THREE.Object3D(); // punto TCP (pruebas: debe coincidir con x, y, z del modelo)
  tcp.position.set(0.23, 0, 0);
  j6.add(tcp);
  // Mesa de toma al final de la cinta y caja que espera.
  const w2r = (q) => new THREE.Vector3(BX + q[1] / 1000, PED + q[2] / 1000, q[0] / 1000);
  const stand = new THREE.Group();
  g.add(stand);
  const zonasG = new THREE.Group();
  zonasG.visible = false;
  g.add(zonasG);
  let zonasKey = "";
  // Zona tocada: relleno rojo que late, contorno visible a través de todo y
  // rótulo «⚠ COLISIÓN»; las otras zonas, tenues y sin rótulo.
  const zonaMat = new THREE.MeshBasicMaterial({ color: 0xff1a1a, transparent: true, opacity: 0.7, depthWrite: false });
  const zonaMatOtra = new THREE.MeshBasicMaterial({ color: 0xff1a1a, transparent: true, opacity: 0.18, depthWrite: false });
  const zonaEdge = new THREE.LineBasicMaterial({ color: 0xff0000, transparent: true, depthTest: false });
  const ZONA_PAD = 0.012; // m: el relleno envuelve al obstáculo y no se mezcla con su cara
  const zonaWs = new THREE.Vector3();
  let waiting = boxOf(0.24);
  waiting.visible = false;
  g.add(waiting);
  // Pallet de madera y sus cajas.
  const wood = mat(0xb58a55, { roughness: 0.85, metalness: 0 });
  const palletG = new THREE.Group();
  g.add(palletG);
  const stacked = [];
  // Controlador KR C4 (gabinete naranja con marco gris) y smartPAD encima.
  const kr = new THREE.Group();
  kr.add(at(box(0.62, 0.95, 0.56, dark), 0, 0.5, 0));
  kr.add(at(box(0.5, 0.75, 0.02, orange), -0.02, 0.48, 0.285));
  kr.add(at(box(0.16, 0.05, 0.01, black), -0.1, 0.78, 0.3));
  const pad = new THREE.Group();
  pad.add(at(box(0.34, 0.05, 0.22, black), 0, 0, 0));
  const screen = at(box(0.2, 0.01, 0.13, mat(0x2a6f97, { emissive: 0x0b2236 })), 0.02, 0.03, 0);
  const estop = at(cyl(0.022, 0.03, mat(0xd62828), 16), -0.12, 0.04, -0.07);
  pad.add(screen, estop);
  pad.position.set(0.05, 1.0, 0);
  pad.rotation.y = 0.3;
  kr.add(pad);
  kr.position.set(BX + 2.1, 0, -1.5);
  g.add(kr);
  const krTag = label("KR C4");
  krTag.position.set(0, 1.35, 0);
  kr.add(krTag);
  let geom = "";
  // Reloj propio de la vista. Avanza con el reloj de pared (a la velocidad
  // de la simulación) y se corrige con suavidad (cambia su ritmo, no salta)
  // hacia el tiempo de las instantáneas. El robot se dibuja RETRASO segundos
  // atrás con el historial de tramos: así un tramo que llega tarde ya está en
  // la lista cuando se dibuja su comienzo y la pose nunca brinca.
  const RETRASO = 0.5;
  let clk = null;
  let wall0 = 0;
  let rPrev = -Infinity;
  const clockAt = (target, running) => {
    const w = performance.now();
    const dw = Math.min(0.25, (w - wall0) / 1000);
    wall0 = w;
    if (clk === null || !running || Math.abs(target - clk) > 3.0) clk = target;
    else {
      // El reloj del robot sigue al de la simulación sin saltos: la corrección
      // por cuadro se limita a ±40 % del avance normal (las instantáneas llegan
      // a rachas y una corrección grande se vería como un brinco del brazo); solo
      // con más de 3 s de diferencia (pausa, salto de tiempo) se iguala de golpe.
      const base = dw * (V.simRate || 1);
      const fix = Math.max(-0.4 * base, Math.min(0.4 * base, (target - clk) * Math.min(1, dw * 2)));
      clk += Math.max(0, base + fix);
    }
    return clk;
  };
  const RAMPA = 0.2;
  const perfil = (u) => {
    if (u <= 0) return 0;
    if (u >= 1) return 1;
    const f = RAMPA, v = 1 / (1 - f);
    if (u < f) return (v * u * u) / (2 * f);
    if (u > 1 - f) return 1 - (v * (1 - u) * (1 - u)) / (2 * f);
    return v * (u - f / 2);
  };
  /** Historial: tramos { de, a, t0, t1 } y poses quietas { t, pose } en orden de tiempo. */
  let hist = [];
  const poseOf = (o) => [1, 2, 3, 4, 5, 6].map((i) => {
    const v = o[`a${i}`];
    return v && typeof v === "object" ? Number(v.value ?? 0) : Number(v ?? 0);
  });
  const record = (o, tSnap) => {
    const trs = [...(o.tramos ?? []), ...(o.tramo ? [o.tramo] : [])];
    for (const tr of trs) {
      if (hist.some((h) => h.t0 === tr.t0 && h.t1 === tr.t1)) continue;
      // Un tramo nuevo manda sobre las poses quietas anotadas después de su inicio.
      hist = hist.filter((h) => h.t0 !== undefined || h.t < tr.t0);
      // Un paro (tramo de largo cero) corta el tramo que estaba en curso.
      for (const h of hist) if (h.t0 !== undefined && h.t0 < tr.t0 && h.t1 > tr.t0 && tr.t1 === tr.t0) h.cut = tr.t0;
      hist.push({ de: tr.de, a: tr.a, t0: tr.t0, t1: tr.t1 });
    }
    if (!o.tramo) {
      const last = hist.at(-1);
      const pose = poseOf(o);
      if (!last || last.t0 !== undefined || pose.some((v, i) => Math.abs(v - last.pose[i]) > 1e-6)) {
        // Quieta: rige desde el final del último tramo (si lo hubo), no desde la instantánea.
        const tEnd = last?.t1 !== undefined && last.t1 <= tSnap ? last.t1 : tSnap;
        hist.push({ t: tEnd, pose });
      }
    }
    hist.sort((p, q) => (p.t0 ?? p.t) - (q.t0 ?? q.t));
    if (hist.length > 24) hist = hist.slice(-24);
  };
  const poseAt = (t) => {
    let pose = null;
    for (const h of hist) {
      if (h.t0 !== undefined) {
        if (t < h.t0) return pose ?? h.de;
        if (t <= h.t1 && (h.cut === undefined || t < h.cut)) {
          const k = perfil((t - h.t0) / Math.max(1e-6, h.t1 - h.t0));
          return h.de.map((v, i) => v + (h.a[i] - v) * k);
        }
        if (h.cut === undefined) pose = h.a;
      } else {
        if (t < h.t) return pose ?? h.pose;
        pose = h.pose;
      }
    }
    return pose;
  };
  // Estados que cambian de golpe (caja en la pinza, pinza, cajas en el
  // pallet): se muestran con el mismo retraso que el brazo, para que la caja
  // pase a la pinza cuando la pinza dibujada llega a ella.
  let espJ = null;
  const late = {};
  const lateOf = (k, v, tSnap, rT) => {
    const L = (late[k] ??= { v, prev: v, t: -Infinity });
    if (v !== L.v) {
      L.prev = L.v;
      L.v = v;
      L.t = tSnap;
    }
    return rT === null || rT >= L.t ? L.v : L.prev;
  };
  const update = (o, dt = 0, simNow = null, running = false) => {
    let J = null;
    let rTs = null;
    if (simNow != null) {
      const tSnap = Number(V.snap?.t_ms ?? 0) / 1000;
      if (!running || tSnap < (hist.at(-1)?.t0 ?? hist.at(-1)?.t ?? -Infinity) - 1) {
        hist = [];
        rPrev = -Infinity;
      }
      record(o, tSnap);
      const now = clockAt(simNow, running);
      const rT = running ? Math.max(rPrev, now - RETRASO) : tSnap;
      rPrev = rT;
      J = running ? poseAt(rT) : null;
      rTs = running ? rT : null;
      o = {
        ...o,
        conCaja: lateOf("conCaja", !!o.conCaja, tSnap, rTs),
        pinza: lateOf("pinza", !!o.pinza, tSnap, rTs),
        enPallet: lateOf("enPallet", Number(o.enPallet ?? 0), tSnap, rTs),
        cargas: o.cargas ? JSON.parse(lateOf("cargas", JSON.stringify(o.cargas), tSnap, rTs)) : undefined,
        // El aviso de colisión sale cuando la pinza dibujada llega al obstáculo.
        choque: lateOf("choque", Number(o.falla) === 7, tSnap, rTs),
        // La caja que ya salió de la cinta pero que la pinza dibujada aún no alcanzó.
        fantasma: !!o.conCaja && !lateOf("conCaja", !!o.conCaja, tSnap, rTs),
      };
    }
    // Espejo del KUKA real: los ejes que llegan por el COM mandan sobre el
    // modelo; entre lecturas se acerca de a poco (sin saltos).
    const real = V.espejo?.ejes;
    if (real) {
      espJ = espJ ? espJ.map((v, i) => v + (real[i] - v) * 0.25) : [...real];
      J = espJ;
    } else espJ = null;
    const pose = J ?? poseOf(o);
    const a = (k) => pose[Number(k.slice(1)) - 1];
    const R = Math.PI / 180;
    j1.rotation.z = -a("a1") * R;
    j2.rotation.y = a("a2") * R;
    j3.rotation.y = a("a3") * R;
    j4.rotation.x = a("a4") * R;
    j5.rotation.y = a("a5") * R;
    j6.rotation.x = a("a6") * R;
    if (o.conCaja) {
      if (yaw0 === null) yaw0 = toolYaw();
      g.updateMatrixWorld(true);
      const p = tcp.getWorldPosition(new THREE.Vector3());
      g.worldToLocal(p);
      held.position.set(p.x, p.y - heldH / 2, p.z);
      held.rotation.y = toolYaw() - yaw0;
    } else yaw0 = null;
    held.visible = !!o.conCaja;
    // Toma la caja por sus caras largas (giro 90): abierta 160 mm por lado;
    // cerrada aprieta la caja (medio ancho + mordaza) o, sin caja, se cierra del todo.
    const half = o.pinza ? (o.conCaja ? heldH / 2 + 0.011 : 0.04) : 0.16;
    // Las mordazas se mueven en ~0,2 s (cilindro de la pinza), no de golpe.
    for (const [i, f] of fingers.entries()) {
      const goal = (i ? 1 : -1) * half;
      f.position.y += simNow == null ? goal - f.position.y : (goal - f.position.y) * 0.35;
    }
    screen.material.emissive.setHex(o.emergencia ? 0x5a0d0d : 0x0b2236);
    // Detección de colisión: las zonas de obstáculo se ven en rojo mientras
    // el robot está en falla 7 (hasta Acusar en el KR C4).
    const zk = JSON.stringify(o.zonas ?? []);
    if (zk !== zonasKey) {
      zonasKey = zk;
      zonasG.clear();
      for (const [x0, x1, y0, y1, z0, z1] of o.zonas ?? []) {
        const a = w2r([x0, y0, z0]), b = w2r([x1, y1, z1]);
        const geo = new THREE.BoxGeometry(Math.abs(b.x - a.x) + 2 * ZONA_PAD, Math.abs(b.y - a.y) + 2 * ZONA_PAD, Math.abs(b.z - a.z) + 2 * ZONA_PAD);
        const zg = new THREE.Group();
        zg.position.set((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
        const fill = new THREE.Mesh(geo, zonaMat);
        fill.renderOrder = 8;
        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), zonaEdge);
        edges.renderOrder = 9;
        const tag = alertLabel("⚠ COLISIÓN");
        tag.position.y = Math.abs(b.y - a.y) / 2 + ZONA_PAD + 0.05;
        zg.add(fill, edges, tag);
        zg.userData = { fill, tag };
        zonasG.add(zg);
      }
    }
    const choque = o.choque ?? Number(o.falla) === 7;
    zonasG.visible = choque;
    if (choque) {
      const k = 0.5 + 0.5 * Math.sin(performance.now() / 150);
      zonaMat.opacity = 0.45 + 0.4 * k;
      zonaEdge.opacity = 0.6 + 0.4 * k;
      // Sin dato de qué zona fue (modelo anterior), se marcan todas.
      const hit = Number(o.zonaChoque ?? -1);
      zonasG.getWorldScale(zonaWs);
      for (const [i, zg] of zonasG.children.entries()) {
        const es = hit < 0 || i === hit;
        zg.userData.fill.material = es ? zonaMat : zonaMatOtra;
        const { tag } = zg.userData;
        tag.visible = es;
        const [bw, bh] = tag.userData.base;
        tag.scale.set(bw / (Math.abs(zonaWs.x) || 1), bh / (Math.abs(zonaWs.y) || 1), 1);
      }
    }
    // Geometría de la celda (cambia solo con los parámetros).
    // Pallets: los de «pallets» (uno o más) o, en instantáneas anteriores, el único de pallet/slots.
    const pallets = o.pallets ?? (o.pallet ? [{ centro: o.pallet, slots: o.slots ?? [] }] : []);
    const key = JSON.stringify([o.toma, pallets.map((q) => [q.centro, q.slots.length]), o.caja, !!o.conSensor]);
    if (o.toma && key !== geom) {
      geom = key;
      stand.clear();
      const pt = w2r(o.toma);
      const hb = Number(o.caja ?? 240) / 1000;
      const top = pt.y - hb;
      if (hb !== heldH) {
        heldH = hb;
        g.remove(held, waiting);
        held = boxOf(hb);
        waiting = boxOf(hb);
        held.visible = waiting.visible = false;
        g.add(held, waiting);
      }
      // Con sensor, la toma es la cinta (la caja la dibuja la cinta): sin mesa.
      if (!o.conSensor) {
        const table = box(0.45, top, 0.45, mat(COL.frame));
        table.position.set(pt.x, top / 2, pt.z);
        stand.add(table);
      }
      waiting.position.set(pt.x, top + hb / 2, pt.z);
      palletG.clear();
      stacked.length = 0;
      for (const q of pallets) {
        const pp = w2r(q.centro);
        const deck = box(1.2, 0.04, 1.0, wood);
        deck.position.set(pp.x, pp.y - 0.02, pp.z);
        palletG.add(deck);
        for (const dz of [-0.4, 0, 0.4]) {
          const blk = box(1.2, Math.max(0.02, pp.y - 0.04), 0.1, wood);
          blk.position.set(pp.x, (pp.y - 0.04) / 2, pp.z + dz);
          palletG.add(blk);
        }
        const cajas = [];
        for (const s of q.slots) {
          const qq = w2r(s);
          const b = boxOf(hb);
          b.position.set(qq.x, qq.y - hb / 2, qq.z);
          b.visible = false;
          palletG.add(b);
          cajas.push(b);
        }
        stacked.push(cajas);
      }
    }
    waiting.visible = (!o.conSensor && Number(o.enToma ?? 0) > 0) || !!o.fantasma;
    const cargas = o.cargas ?? [Number(o.enPallet ?? 0)];
    stacked.forEach((cajas, k) => cajas.forEach((b, i) => (b.visible = i < Number(cargas[k] ?? 0))));
  };
  update({ a1: 0, a2: -90, a3: 90, a4: 0, a5: 0, a6: 0 });
  return { group: g, update, tcp, rf, size: [BX + 2.4, 3.2], tomaX: BX + num0(p.tomaY, -1500) / 1000 };
}

/** Unidad de mantenimiento FR en su soporte (medidas reales en múltiplos de 2,5 cm): regulador con perilla, manómetro y vaso del filtro. */
function buildServiceUnit() {
  const g = new THREE.Group();
  const base = box(0.3, 0.025, 0.3, mat(COL.post));
  base.position.set(0.175, 0.0125, 0);
  const post = box(0.05, 1.1, 0.05, mat(COL.post));
  post.position.set(0.175, 0.575, -0.075);
  const bracket = box(0.05, 0.05, 0.05, mat(COL.post));
  bracket.position.set(0.175, 1.0, -0.025);
  const pipe = cyl(0.0125, 0.3, mat(0xb8c0c8, { metalness: 0.6 }), 12);
  pipe.rotation.z = Math.PI / 2;
  pipe.position.set(0.175, 1.0, 0);
  const bodyR = box(0.075, 0.075, 0.075, mat(0x2c3138));
  bodyR.position.set(0.175, 1.0, 0);
  const knob = cyl(0.025, 0.05, mat(0x45709a), 20);
  knob.position.set(0.175, 1.0625, 0);
  const bowl = new THREE.Mesh(
    new THREE.CylinderGeometry(0.025, 0.0125, 0.1, 20),
    new THREE.MeshPhysicalMaterial({ color: 0xcfe6ff, transparent: true, opacity: 0.45, roughness: 0.1 }),
  );
  bowl.position.set(0.175, 0.9125, 0);
  const gg = gauge(0.025);
  gg.position.set(0.175, 1.0, 0.05);
  g.add(base, post, bracket, pipe, bodyR, knob, bowl, gg);
  return { group: g, gauge: gg, size: [0.35, 0.3] };
}

// ------------------------------------------------------------ tablero, tubos y canalizaciones
/** Velocidad de un motor (la salida puede venir como tramo { value, rate }). */
const valOf = (v) => (v && typeof v === "object" ? Number(v.value ?? 0) : Number(v ?? 0)) || 0;

/** Tramo recto de tubo (caño o canalización) entre dos puntos. */
function segment(a, b, r, m) {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const len = va.distanceTo(vb);
  const c = cyl(r, len, m, 12);
  c.position.copy(va.clone().add(vb).multiplyScalar(0.5));
  c.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize());
  return c;
}
/**
 * Material de tubo con flujo: bandas claras (emissiveMap) que avanzan en el
 * sentido del recorrido mientras corre agua. flow(fm, v, dt): v en m/s (0 =
 * quieto y sin bandas). Las bandas van cada FLOW_PITCH m en todos los tramos.
 */
const FLOW_PITCH = 0.3;
function flowMat(color, glow = 0x9fd8ff, extra = {}) {
  const c = document.createElement("canvas");
  c.width = 8;
  c.height = 64;
  const g2 = c.getContext("2d");
  g2.fillStyle = "#000";
  g2.fillRect(0, 0, 8, 64);
  const gr = g2.createLinearGradient(0, 0, 0, 64);
  gr.addColorStop(0, "#000");
  gr.addColorStop(0.55, "#000");
  gr.addColorStop(0.8, "#fff");
  gr.addColorStop(0.86, "#000");
  g2.fillStyle = gr;
  g2.fillRect(0, 0, 8, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  const m = mat(color, { emissive: glow, emissiveMap: tex, emissiveIntensity: 0, ...extra });
  return { mat: m, elbow: mat(color, extra), tex };
}
/** Avanza las bandas de un material de flujo (v en m/s, dt en s). */
function flow(fm, v, dt) {
  const on = Math.abs(v) > 0.005;
  fm.mat.emissiveIntensity = on ? 0.5 : 0;
  if (on) fm.tex.offset.y = (fm.tex.offset.y - (v * dt) / FLOW_PITCH) % 1;
}
/** Como run(), pero con el material de flujo: las bandas avanzan de un punto al siguiente. */
function flowRun(points, r, fm) {
  const g = new THREE.Group();
  g.userData.isRun = true;
  for (let i = 1; i < points.length; i++) {
    const sg = segment(points[i - 1], points[i], r, fm.mat);
    const len = new THREE.Vector3(...points[i - 1]).distanceTo(new THREE.Vector3(...points[i]));
    const uv = sg.geometry.attributes.uv;
    for (let k = 0; k < uv.count; k++) uv.setY(k, uv.getY(k) * (len / FLOW_PITCH));
    g.add(sg);
  }
  for (const q of points.slice(1, -1)) {
    const k = new THREE.Mesh(new THREE.SphereGeometry(r * 1.25, 12, 8), fm.elbow);
    k.position.set(...q);
    g.add(k);
  }
  return g;
}
/** Pone un cilindro de alto 1 (cyl(r, 1, …)) entre a y b: para cables que se mueven. */
function aim(mesh, a, b) {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const d = vb.clone().sub(va);
  mesh.position.copy(va).addScaledVector(d, 0.5);
  mesh.scale.set(1, Math.max(0.001, d.length()), 1);
  if (d.lengthSq() > 1e-9) mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
}
/** Recorrido de tubo por varios puntos, con un codo en cada quiebre. */
function run(points, r, m) {
  const g = new THREE.Group();
  g.userData.isRun = true;
  for (let i = 1; i < points.length; i++) g.add(segment(points[i - 1], points[i], r, m));
  for (const q of points.slice(1, -1)) {
    const k = new THREE.Mesh(new THREE.SphereGeometry(r * 1.25, 12, 8), m);
    k.position.set(...q);
    g.add(k);
  }
  return g;
}

/** Texto pintado en un plano (pantallas y placas): devuelve el plano y su función de repintado. */
function screen(w, h, { bg = "#0b0d10", fg = "#ff3b30", font = "bold 72px monospace", px = 256 } = {}) {
  const c = document.createElement("canvas");
  c.width = px;
  c.height = Math.round((px * h) / w);
  const g2 = c.getContext("2d");
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const clear = /^rgba\(.*,\s*0\)$/.test(bg); // fondo transparente: solo el texto
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, transparent: clear, depthWrite: !clear }));
  let last = null;
  const paint = (text) => {
    if (text === last) return;
    last = text;
    g2.clearRect(0, 0, c.width, c.height);
    g2.fillStyle = bg;
    g2.fillRect(0, 0, c.width, c.height);
    g2.fillStyle = fg;
    g2.font = font;
    g2.textAlign = "center";
    g2.textBaseline = "middle";
    g2.fillText(text, c.width / 2, c.height / 2 + 2, c.width * 0.92);
    tex.needsUpdate = true;
  };
  return { plane, paint };
}

/** Color de una lente apagada: el mismo tono, oscurecido. */
const dimHex = (hex) => new THREE.Color(hex).multiplyScalar(0.38).getHex();
const LAMP_HEX = { verde: 0x2fd05a, rojo: 0xff3b30, amarillo: 0xffcc00, azul: 0x2f8cff, blanco: 0xf5f7fa };

// Modelos de equipos de tablero (escala ×2 del real, para que se lean desde la
// cámara de la planta): frente hacia +z, origen en el centro del equipo sobre el riel.
const PM = {
  white: mat(0xeef0f2, { roughness: 0.55 }),
  grey: mat(0xc9ced4, { roughness: 0.55 }),
  dark: mat(0x2b2f35, { roughness: 0.6 }),
  black: mat(0x16191d, { roughness: 0.5 }),
  screw: mat(0xb8c0c8, { metalness: 0.7, roughness: 0.3 }),
  green: mat(0x2fae4f, { roughness: 0.5 }),
  termGreen: mat(0x3fa35a, { roughness: 0.6 }),
  orange: mat(0xf08a24, { roughness: 0.5 }),
  red: mat(0xd8282d, { roughness: 0.5 }),
  blueBtn: mat(0x2f8be0, { roughness: 0.5 }),
};
const WIRE_HEX = { negro: 0x23272d, azul: 0x2f62d6, rojo: 0xe0392b, "marrón": 0x8a5a2b, celeste: 0x55aef0, gris: 0x8b929b };
/** Fila de tornillos en el frente de un equipo. */
function screwRow(g, xs, y, z, r = 0.006) {
  for (const x of xs) {
    const s = cyl(r, 0.006, PM.screw, 12);
    s.rotation.x = Math.PI / 2;
    s.position.set(x, y, z);
    const slot = box(r * 1.4, r * 0.35, 0.002, PM.dark);
    slot.position.set(x, y, z + 0.004);
    g.add(s, slot);
  }
}
/** Placa con texto (plano con textura de lienzo). */
/** Nombres cortos de las posiciones de un selector, del rótulo si trae una por posición («Auto/0/Man» → A, 0, M). */
function posNames(three, label) {
  const def = three ? ["I", "0", "II"] : ["0", "I"];
  const parts = String(label ?? "").trim().split(/\s+/).reverse().find((w) => /[/-]/.test(w) && !/^izq\/0\/der$/i.test(w))?.split(/[/-]/) ?? [];
  if (parts.length !== def.length || parts.some((p) => !p)) return def;
  return parts.map((p) => (/^[0IO]+$/i.test(p) ? p.toUpperCase().replace(/O/g, "0") : p[0].toUpperCase()));
}

/**
 * Manija de un selector según su posición: el de 3 posiciones gira a I
 * (izquierda, -1), 0 (vertical) o II (derecha, +1); el de 2, a 0 o I.
 */
function paintRot(c, v) {
  const p = Number(v ?? 0) || 0;
  c.mesh.rotation.z = c.three ? -Math.sign(p) * (Math.PI / 4) : p ? -Math.PI / 4 : Math.PI / 4;
}

function plate(w, h, text, opts) {
  const sc = screen(w, h, opts);
  sc.paint(text);
  return sc.plane;
}
/**
 * Placa con el logo de JW Control (assets/jw-control-logo.svg) sobre fondo
 * oscuro. Mientras carga la imagen se ve el nombre en texto.
 */
function logoPlate(w, h) {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = Math.round((1024 * h) / w);
  const x = c.getContext("2d");
  const fondo = () => {
    x.fillStyle = "#23272d";
    x.fillRect(0, 0, c.width, c.height);
  };
  fondo();
  x.fillStyle = "#ffffff";
  x.font = `bold ${Math.round(c.height * 0.55)}px sans-serif`;
  x.textAlign = "center";
  x.textBaseline = "middle";
  x.fillText("JW CONTROL", c.width / 2, c.height / 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const img = new Image();
  img.onload = () => {
    fondo();
    // El logo ocupa el 78 % del alto, centrado.
    const lh = c.height * 0.78;
    const lw = (lh * (img.naturalWidth || 407)) / (img.naturalHeight || 132);
    x.drawImage(img, (c.width - lw) / 2, (c.height - lh) / 2, lw, lh);
    tex.needsUpdate = true;
  };
  img.src = "assets/jw-control-logo.svg";
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55 }));
}
/** Candado de bloqueo con su tarjeta «PELIGRO · NO OPERAR» (bloqueo y etiquetado). */
function padlock() {
  const g = new THREE.Group();
  const shackle = new THREE.Mesh(new THREE.TorusGeometry(0.011, 0.0025, 8, 16, Math.PI), mat(0xc9ced4, { metalness: 0.8, roughness: 0.25 }));
  shackle.position.y = 0.012;
  const bodyL = box(0.03, 0.026, 0.014, mat(0xd8282d, { roughness: 0.45 }));
  bodyL.position.y = -0.002;
  const cord = box(0.002, 0.03, 0.002, PM.black);
  cord.position.set(0, -0.028, 0);
  const card = box(0.056, 0.074, 0.002, mat(0xd8282d, { roughness: 0.7 }));
  card.position.set(0, -0.08, 0);
  const t1 = plate(0.05, 0.016, "PELIGRO", { bg: "#d8282d", fg: "#ffffff", font: "bold 64px sans-serif" });
  t1.position.set(0, -0.058, 0.0015);
  const t2 = plate(0.05, 0.03, "NO OPERAR", { bg: "#ffffff", fg: "#1a1d21", font: "bold 56px sans-serif" });
  t2.position.set(0, -0.085, 0.0015);
  g.add(shackle, bodyL, cord, card, t1, t2);
  return g;
}
/** Termomagnético o interruptor de entrada: módulo múltiplo de 2,5 cm por polo. */
function dinBreaker(poles, label, { test = false } = {}) {
  const g = new THREE.Group();
  const w = Math.max(0.025, q25(0.036 * poles));
  const h = 0.175;
  const pitch = w / poles;
  const body = box(w, h, 0.06, PM.white);
  body.position.z = 0.03;
  const front = box(w - 0.004, 0.09, 0.016, PM.white);
  front.position.set(0, 0, 0.068);
  g.add(body, front);
  const levers = [];
  // Ventanita del estado (IEC): rojo = cerrado (I), verde = abierto (O).
  const winM = mat(0xd8282d, { roughness: 0.5 });
  for (let i = 0; i < poles; i++) {
    const x = -w / 2 + pitch / 2 + i * pitch;
    const lever = box(0.014, 0.03, 0.022, PM.black);
    lever.position.set(x, 0.008, 0.085);
    const win = box(0.012, 0.008, 0.002, winM);
    win.position.set(x, 0.034, 0.077);
    g.add(lever, win);
    levers.push(lever);
    if (i) {
      const sep = box(0.001, h, 0.062, PM.grey);
      sep.position.set(-w / 2 + i * pitch, 0, 0.031);
      g.add(sep);
    }
  }
  if (poles > 1) {
    const bar = box(w - 0.02, 0.006, 0.012, PM.black);
    bar.position.set(0, 0.008, 0.098);
    g.add(bar);
    levers.push(bar);
  }
  const xs = Array.from({ length: poles }, (_, i) => -w / 2 + pitch / 2 + i * pitch);
  screwRow(g, xs, 0.072, 0.061);
  screwRow(g, xs, -0.072, 0.061);
  const lb = plate(Math.min(w - 0.006, 0.06), 0.014, label, { bg: "#eef0f2", fg: "#1e2226", font: "bold 64px sans-serif" });
  lb.position.set(0, -0.032, 0.0765);
  g.add(lb);
  // Diferencial: botón T de prueba (amarillo) bajo la ventanita.
  const keys = [];
  if (test) {
    const tb = box(0.012, 0.01, 0.006, mat(0xf2cf1d, { roughness: 0.5 }));
    tb.position.set(0, -0.055, 0.079);
    g.add(tb);
    keys.push([tb, "test"]);
  }
  // Palanca arriba = cerrado (I); abajo = abierto o disparado (O).
  let state = null;
  const update = (o) => {
    const on = o?.on !== false;
    if (on === state) return;
    state = on;
    for (const l of levers) l.position.y = on ? 0.016 : 0;
    winM.color.setHex(on ? 0xd8282d : 0x2fae4f);
  };
  update({ on: true });
  return { group: g, w, h, top: xs, bottom: xs, levers, parts: [body, front, ...levers], keys, update, live: [...levers, ...g.children.filter((c) => c.material === winM)] };
}
/**
 * Guardamotor de riel (tipo GV2 / NS2-25 / 3RV): 45 mm de ancho, cuerpo
 * gris oscuro con frente escalonado, perilla giratoria negra (I vertical,
 * O a 90°, TRIP a 45°), dial de ajuste con su escala debajo, botón TEST y
 * tres bornes arriba (1-3-5) y abajo (2-4-6).
 */
/** Posición relativa del dial (0…1) dentro del rango del guardamotor. */
function qmAjuste(p = {}) {
  const [lo, hi] = String(p.range ?? "2.5-4 A").replace(" A", "").split("-").map(Number);
  const a = Number(p.ajuste ?? lo);
  return hi > lo ? Math.min(1, Math.max(0, (a - lo) / (hi - lo))) : 0.5;
}
function dinMotorProtector(label = "QM", ajuste = 0.5) {
  const g = new THREE.Group();
  const w = 0.045;
  const h = 0.1;
  const body = box(w, h, 0.07, mat(0x3c4147, { roughness: 0.6 }));
  body.position.z = 0.035;
  const front = box(w - 0.006, 0.056, 0.014, mat(0x51575e, { roughness: 0.55 }));
  front.position.set(0, -0.002, 0.077);
  g.add(body, front);
  // Perilla: disco negro con su barra y una marca blanca que apunta a I/O.
  const knob = new THREE.Group();
  const disk = cyl(0.0145, 0.008, PM.black, 28);
  disk.rotation.x = Math.PI / 2;
  const grip = box(0.007, 0.03, 0.009, PM.black);
  grip.position.z = 0.006;
  const mark = box(0.002, 0.01, 0.001, PM.white);
  mark.position.set(0, 0.009, 0.011);
  knob.add(disk, grip, mark);
  knob.position.set(0, 0.008, 0.088);
  g.add(knob);
  const io = plate(0.03, 0.007, "O        I", { bg: "#51575e", fg: "#f2f4f6", font: "bold 60px sans-serif" });
  io.position.set(-0.002, 0.03, 0.0845);
  g.add(io);
  // Dial de ajuste (destornillador) con su escala y botón TEST rojo.
  const dial = cyl(0.0045, 0.003, PM.white, 20);
  dial.rotation.x = Math.PI / 2;
  dial.position.set(-0.008, -0.019, 0.085);
  const ptr = box(0.0011, 0.0065, 0.001, mat(0xe07a1f, { roughness: 0.5 }));
  ptr.position.set(-0.008, -0.019, 0.087);
  ptr.rotation.z = (0.5 - ajuste) * 2.2;
  const tb = box(0.006, 0.006, 0.004, mat(0xd8282d, { roughness: 0.5 }));
  tb.position.set(0.011, -0.019, 0.085);
  g.add(dial, ptr, tb);
  const lb = plate(0.032, 0.008, label, { bg: "#eef0f2", fg: "#1e2226", font: "bold 64px sans-serif" });
  lb.position.set(0, -0.034, 0.0845);
  g.add(lb);
  const xs = [-0.0135, 0, 0.0135];
  screwRow(g, xs, 0.041, 0.071, 0.0045);
  screwRow(g, xs, -0.041, 0.071, 0.0045);
  let state = null;
  const update = (o) => {
    const k = o?.on !== false ? "I" : o?.tripped ? "T" : "O";
    if (k === state) return;
    state = k;
    knob.rotation.z = k === "I" ? 0 : k === "T" ? Math.PI / 4 : Math.PI / 2;
  };
  update({ on: true });
  return { group: g, w, h, top: xs, bottom: xs, levers: [knob], parts: [body, front, disk, grip], keys: [[tb, "test"]], update, live: [disk, grip, mark] };
}
function dinContactor(overload, coilTxt = "24VDC") {
  const g = new THREE.Group();
  const w = 0.1;
  const body = box(w, 0.15, 0.08, PM.grey);
  body.position.z = 0.04;
  const face = box(w - 0.012, 0.07, 0.02, PM.white);
  face.position.set(0, 0, 0.09);
  // Indicador de estado (como la ventanita de un contactor real): «O» sobre
  // gris con el contactor abierto, «I» sobre verde encendido al cerrar. El
  // portacontactos (pieza oscura de arriba) se hunde al cerrar.
  const win = box(0.034, 0.02, 0.004, mat(0x5b6168, { roughness: 0.6 }));
  win.position.set(0, 0.014, 0.101);
  const sign = screen(0.03, 0.018, { bg: "rgba(0,0,0,0)", fg: "#ffffff", font: "bold 110px sans-serif" });
  sign.paint("O");
  sign.plane.position.set(0, 0.014, 0.1032);
  const slider = box(0.03, 0.014, 0.012, mat(0x3a4048, { roughness: 0.5 }));
  slider.position.set(0, 0.052, 0.086);
  const coil = plate(0.04, 0.012, coilTxt, { bg: "#ffffff", fg: "#1e2226", font: "bold 60px sans-serif" });
  coil.position.set(0, -0.018, 0.1005);
  g.add(body, face, win, sign.plane, slider, coil);
  const ind = { win, sign, slider, z0: 0.086, on: null };
  // Empujador de prueba: el frente blanco y el portacontactos se aprietan con clic.
  const keys = [[face, "push"], [slider, "push"]];
  const xs = [-0.032, 0, 0.032];
  screwRow(g, xs, 0.062, 0.081);
  screwRow(g, xs, -0.062, 0.081);
  let h = 0.15;
  if (overload) {
    const ob = box(w, 0.1, 0.075, PM.grey);
    ob.position.set(0, -0.125, 0.0375);
    const dial = cyl(0.012, 0.006, PM.blueBtn, 16);
    dial.rotation.x = Math.PI / 2;
    dial.position.set(-0.025, -0.115, 0.078);
    const stop = box(0.014, 0.014, 0.006, PM.red);
    stop.position.set(0.01, -0.115, 0.078);
    const rst = cyl(0.007, 0.006, PM.blueBtn, 12);
    rst.rotation.x = Math.PI / 2;
    rst.position.set(0.03, -0.115, 0.078);
    g.add(ob, dial, stop, rst);
    screwRow(g, xs, -0.16, 0.076);
    h = 0.25;
  }
  // Con térmico, el contactor sigue sobre el riel y el térmico cuelga debajo.
  return { group: g, w, h, top: xs, bottom: xs, up: 0.075, down: overload ? 0.175 : 0.075, ind, keys };
}
function dinPsu() {
  const g = new THREE.Group();
  const w = 0.075;
  const h = 0.175;
  const body = box(w, h, 0.1, mat(0xd8dce0, { metalness: 0.3, roughness: 0.4 }));
  body.position.z = 0.05;
  g.add(body);
  for (let i = 0; i < 7; i++) {
    const v = box(w - 0.02, 0.003, 0.002, PM.dark);
    v.position.set(0, -0.05 + i * 0.012, 0.101);
    g.add(v);
  }
  // LED DC OK: verde con salida, apagado sin 230 VAC en la entrada o disparada.
  const ledOn = mat(0x22d33a, { emissive: 0x1f8a46 });
  const ledOff = mat(0x2a3a2e, { roughness: 0.6 });
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.004, 8, 6), ledOn);
  led.position.set(-0.024, 0.045, 0.102);
  const lb = plate(0.046, 0.016, "24 V", { bg: "#d8dce0", fg: "#1e2226", font: "bold 72px sans-serif" });
  lb.position.set(0.008, 0.045, 0.1015);
  g.add(led, lb);
  const xs = [-0.025, -0.008, 0.009, 0.025];
  // Entrada L/N/PE arriba y salida +V/−V abajo (entradas arriba, salidas abajo).
  screwRow(g, xs.slice(1), 0.075, 0.101, 0.005);
  screwRow(g, xs, -0.075, 0.101, 0.005);
  const update = (o) => {
    led.material = o?.on === false ? ledOff : ledOn;
  };
  return { group: g, w, h, top: xs.slice(1), bottom: xs, live: [led], update };
}
/** JWPLC Basic: cuerpo negro, borneras verdes arriba y abajo, pantalla y teclado. */
/** PLC genérico mientras carga el dibujo de la placa. */
function plcPlaceholder() {
  const g = new THREE.Group();
  const w = 0.3;
  const h = 0.2;
  const body = box(w, h, 0.07, PM.black);
  body.position.z = 0.035;
  g.add(body);
  for (const y of [h / 2 - 0.014, -h / 2 + 0.014]) {
    const strip = box(w - 0.03, 0.022, 0.02, PM.termGreen);
    strip.position.set(0, y, 0.075);
    g.add(strip);
    for (let i = 0; i < 14; i++) {
      const hole = box(0.008, 0.008, 0.002, PM.dark);
      hole.position.set(-w / 2 + 0.03 + i * 0.0185, y, 0.0855);
      g.add(hole);
    }
  }
  const sc = screen(0.1, 0.055, { bg: "#0b1a10", fg: "#7dff9a", font: "bold 64px monospace" });
  sc.plane.position.set(-0.06, 0.01, 0.0705);
  const logo = plate(0.06, 0.03, "JW", { bg: "#16191d", fg: "#ffffff", font: "bold 150px sans-serif" });
  logo.position.set(-0.06, -0.045, 0.0705);
  g.add(sc.plane, logo);
  // cruz de flechas, X roja y OK verde
  for (const [dx, dy] of [[0, 0.022], [0, -0.022], [-0.022, 0], [0.022, 0]]) {
    const k = box(0.016, 0.016, 0.006, mat(0x3a4048));
    k.position.set(0.07 + dx, 0.005 + dy, 0.073);
    g.add(k);
  }
  const x = box(0.016, 0.016, 0.006, PM.red);
  x.position.set(0.035, -0.035, 0.073);
  const ok = box(0.016, 0.016, 0.006, PM.green);
  ok.position.set(0.105, -0.035, 0.073);
  g.add(x, ok);
  const xs = Array.from({ length: 6 }, (_, i) => -0.1 + i * 0.04);
  return { group: g, w, h, top: xs, bottom: xs, screen: sc };
}
/** Variador: cuerpo gris oscuro, rejilla arriba, teclado con pantalla roja y tapa de bornes. */
function vfdModel() {
  const g = new THREE.Group();
  const w = 0.15;
  const h = 0.3;
  const body = box(w, h, 0.13, mat(0x4b4e52, { roughness: 0.55 }));
  body.position.z = 0.065;
  g.add(body);
  for (let i = 0; i < 6; i++) {
    const v = box(0.014, 0.006, 0.002, PM.dark);
    v.position.set(-0.05 + i * 0.02, h / 2 - 0.02, 0.131);
    g.add(v);
  }
  const pad = box(0.12, 0.1, 0.006, mat(0x23262a));
  pad.position.set(0, 0.04, 0.133);
  const sc = screen(0.07, 0.022, { bg: "#140303", fg: "#ff3b30", font: "bold 80px monospace" });
  sc.plane.position.set(-0.012, 0.068, 0.1365);
  const knob = cyl(0.012, 0.01, mat(0x3a4048), 16);
  knob.rotation.x = Math.PI / 2;
  knob.position.set(0.04, 0.068, 0.138);
  const run = box(0.022, 0.012, 0.005, PM.green);
  run.position.set(-0.03, 0.03, 0.137);
  const stop = box(0.022, 0.012, 0.005, PM.red);
  stop.position.set(-0.03, 0.012, 0.137);
  const ent = box(0.022, 0.012, 0.005, PM.blueBtn);
  ent.position.set(0.035, 0.012, 0.137);
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.004, 8, 6), mat(COL.off, { emissive: 0x000000 }));
  led.position.set(-0.052, 0.068, 0.137);
  const cover = box(0.13, 0.09, 0.008, mat(0x5b5f64));
  cover.position.set(0, -0.09, 0.134);
  const lb = plate(0.07, 0.016, "JW variador", { bg: "#4b4e52", fg: "#ffffff", font: "bold 52px sans-serif" });
  lb.position.set(0, -0.03, 0.1315);
  g.add(pad, sc.plane, knob, run, stop, ent, led, cover, lb);
  const xs = [-0.045, -0.015, 0.015, 0.045];
  return { group: g, w, h, top: xs.slice(0, 3), bottom: xs, screen: sc, led, keys: [[run, "run"], [stop, "stop"], [ent, "enter"]] };
}
/** Controlador de temperatura (48×96): PV en rojo, SV en verde y LED de salida. */
function tempCtrlModel() {
  const g = new THREE.Group();
  const w = 0.1;
  const h = 0.175;
  const body = box(w, h, 0.09, PM.black);
  body.position.z = 0.045;
  const face = box(w - 0.01, h - 0.04, 0.004, mat(0x23262a));
  face.position.set(0, 0.004, 0.092);
  const pv = screen(0.08, 0.036, { bg: "#140303", fg: "#ff3b30", font: "bold 120px monospace" });
  pv.plane.position.set(0, 0.046, 0.0945);
  const sv = screen(0.08, 0.026, { bg: "#03140a", fg: "#3dff7a", font: "bold 110px monospace" });
  sv.plane.position.set(0, 0.008, 0.0945);
  const led = statusLed(0.0045, 0x2fd05a);
  led.position.set(-0.032, -0.018, 0.0955);
  const alm = statusLed(0.0045, 0xff3b30);
  alm.position.set(-0.018, -0.018, 0.0955);
  g.add(body, face, pv.plane, sv.plane, led, alm);
  for (let i = 0; i < 4; i++) {
    const k = box(0.014, 0.01, 0.005, mat(0x3a4048));
    k.position.set(-0.03 + i * 0.02, -0.042, 0.095);
    g.add(k);
  }
  const xs = [-0.03, -0.01, 0.01, 0.03];
  screwRow(g, xs, 0.077, 0.091, 0.005);
  screwRow(g, xs, -0.077, 0.091, 0.005);
  return {
    group: g,
    w,
    h,
    top: xs,
    bottom: xs,
    live: [pv.plane, sv.plane, led, alm],
    update(o) {
      pv.paint(String(o.pvTxt ?? ""));
      sv.paint(String(o.svTxt ?? ""));
      setLed(led, !!o.salida);
      setLed(alm, !!o.alarma);
    },
  };
}
/** Módulo de E/S remotas (RS-485 o Modbus TCP): 8 LED de entradas y 8 de salidas. */
function remoteIoModel(tcp) {
  const g = new THREE.Group();
  const w = 0.1;
  const h = 0.175;
  const body = box(w, h, 0.08, mat(0xd8dce0, { metalness: 0.2, roughness: 0.45 }));
  body.position.z = 0.04;
  const face = box(w - 0.01, 0.1, 0.004, mat(0x2b2f35));
  face.position.set(0, 0.012, 0.082);
  const lb = plate(0.09, 0.014, tcp ? "E/S Modbus TCP" : "E/S RS-485", { bg: "#2b2f35", fg: "#ffffff", font: "bold 60px sans-serif" });
  lb.position.set(0, 0.048, 0.0845);
  g.add(body, face, lb);
  const pwr = statusLed(0.004, 0x2fd05a);
  pwr.position.set(-0.04, 0.03, 0.085);
  g.add(pwr);
  const di = [];
  const dq = [];
  for (let i = 0; i < 8; i++) {
    const x = -0.035 + i * 0.01;
    const a = statusLed(0.0035, 0x2fd05a);
    a.position.set(x, 0.012, 0.085);
    const b = statusLed(0.0035, 0xffb020);
    b.position.set(x, -0.006, 0.085);
    di.push(a);
    dq.push(b);
    g.add(a, b);
  }
  for (const [t, y] of [["DI", 0.012], ["DO", -0.006]]) {
    const tl = plate(0.012, 0.008, t, { bg: "#2b2f35", fg: "#c9ced4", font: "bold 90px sans-serif" });
    tl.position.set(-0.045, y, 0.0845);
    g.add(tl);
  }
  // Conector de bus: RJ45 (TCP) o bornera verde de 2 polos (RS-485).
  const jack = tcp ? box(0.018, 0.016, 0.01, mat(0x9aa3ad, { metalness: 0.5 })) : box(0.02, 0.012, 0.012, PM.termGreen);
  jack.position.set(0.032, -0.03, 0.086);
  g.add(jack);
  if (tcp) {
    const hole = box(0.012, 0.009, 0.002, PM.black);
    hole.position.set(0.032, -0.03, 0.0915);
    g.add(hole);
  }
  const xs = Array.from({ length: 6 }, (_, i) => -0.045 + i * 0.018);
  screwRow(g, xs, 0.077, 0.081, 0.005);
  screwRow(g, xs, -0.077, 0.081, 0.005);
  return {
    group: g,
    w,
    h,
    top: xs,
    bottom: xs,
    live: [pwr, ...di, ...dq],
    update(o) {
      setLed(pwr, !!(o.powered ?? o.connected));
      di.forEach((m, i) => setLed(m, !!o[`di${i + 1}`]));
      dq.forEach((m, i) => setLed(m, !!o[`do${i + 1}`]));
    },
  };
}
/** Equipo de riel con pantalla: instrumentos, fuente de señal, potenciómetro y adaptador. */
function dinMeter(t) {
  const g = new THREE.Group();
  const spec = {
    ammeter: { w: 0.075, label: "A", fg: "#ff3b30" },
    voltmeter: { w: 0.075, label: "V", fg: "#ff3b30" },
    "energy-meter": { w: 0.1, label: "kWh", fg: "#7dff9a" },
    "signal-source": { w: 0.075, label: "Señal", fg: "#ffcc00" },
    potentiometer: { w: 0.05, label: "Pot", fg: "#7dff9a" },
    "usb-rs485": { w: 0.05, label: "USB/485", fg: "#ffffff" },
  }[t];
  const w = spec.w;
  const body = box(w, 0.175, 0.07, PM.white);
  body.position.z = 0.035;
  g.add(body);
  let sc = null;
  if (t !== "usb-rs485") {
    sc = screen(w - 0.012, 0.03, { bg: "#0b0d10", fg: spec.fg, font: "bold 90px monospace" });
    sc.plane.position.set(0, 0.035, 0.0705);
    g.add(sc.plane);
  }
  const lb = plate(w - 0.012, 0.014, spec.label, { bg: "#eef0f2", fg: "#1e2226", font: "bold 60px sans-serif" });
  lb.position.set(0, 0.06, 0.0705);
  g.add(lb);
  if (t === "potentiometer" || t === "signal-source") {
    const knob = cyl(0.014, 0.012, mat(0x3a4048), 20);
    knob.rotation.x = Math.PI / 2;
    knob.position.set(0, -0.012, 0.076);
    g.add(knob);
  }
  if (t === "usb-rs485") {
    const usb = box(0.014, 0.008, 0.012, mat(0x9aa3ad, { metalness: 0.5 }));
    usb.position.set(0, 0.02, 0.074);
    const led = statusLed(0.003, 0x2fd05a);
    led.position.set(0, -0.005, 0.071);
    g.add(usb, led);
  }
  const xs = w > 0.1 ? [-0.036, -0.012, 0.012, 0.036] : [-0.012, 0.012];
  screwRow(g, xs, 0.075, 0.071, 0.005);
  screwRow(g, xs, -0.075, 0.071, 0.005);
  const text = (o) =>
    t === "energy-meter" ? (o.powered ? `${Math.round(o.watts ?? 0)} W` : "----")
    : t === "potentiometer" ? `${Number(o.pos ?? 0).toFixed(0)} %`
    : String(o.texto ?? o.lcd ?? "---").replace(/ (V|A|mA)$/, "");
  return { group: g, w, h: 0.175, top: xs, bottom: xs, live: sc ? [sc.plane] : [], update: (o) => sc?.paint(text(o)) };
}
/** Relé térmico suelto (no acoplado a un contactor): dial azul, TEST rojo y RESET. */
function dinOverload() {
  const g = new THREE.Group();
  const w = 0.1;
  const body = box(w, 0.125, 0.08, PM.white);
  body.position.z = 0.04;
  const dial = cyl(0.012, 0.006, mat(0x2f8be0), 16);
  dial.rotation.x = Math.PI / 2;
  dial.position.set(-0.02, 0.01, 0.083);
  const test = box(0.012, 0.008, 0.006, PM.red);
  test.position.set(0.02, 0.02, 0.083);
  const reset = cyl(0.008, 0.008, PM.blueBtn, 14);
  reset.rotation.x = Math.PI / 2;
  reset.position.set(0.02, -0.01, 0.084);
  g.add(body, dial, test, reset);
  const xs = [-0.032, 0, 0.032];
  screwRow(g, xs, 0.052, 0.081, 0.005);
  screwRow(g, xs, -0.052, 0.081, 0.005);
  return { group: g, w, h: 0.125, top: xs, bottom: xs, keys: [[test, "test"], [reset, "reset"]] };
}
// Barra de tierra (PE): pletina de cobre sobre dos aisladores verde-amarillo
// con 8 tornillos; los conductores PE llegan desde la canaleta de abajo.
function earthBarModel() {
  const g = new THREE.Group();
  const w = 0.175;
  const gy = mat(0x3fae49, { roughness: 0.5 });
  for (const x of [-w / 2 + 0.012, w / 2 - 0.012]) {
    const ins = box(0.018, 0.025, 0.03, gy);
    ins.position.set(x, 0, 0.015);
    const band = box(0.0185, 0.008, 0.0305, mat(0xf2cf1d, { roughness: 0.5 }));
    band.position.set(x, 0, 0.015);
    g.add(ins, band);
  }
  const bar = box(w, 0.014, 0.006, mat(0xc98a4b, { metalness: 0.75, roughness: 0.3 }));
  bar.position.z = 0.033;
  g.add(bar);
  const xs = Array.from({ length: 8 }, (_, i) => -w / 2 + 0.03 + (i * (w - 0.06)) / 7);
  screwRow(g, xs, 0, 0.037, 0.0045);
  const terms = {};
  xs.forEach((x, i) => (terms[`PE${i + 1}`] = [x, 0.006, 0.04, true]));
  return { group: g, w, h: 0.025, terms };
}

/**
 * Transformador de mando (220 VAC → 24/110 VAC): placa base gris, núcleo de
 * chapas E-I, dos bobinas de cobre y la bornera arriba; LED verde con el
 * secundario en tensión.
 */
function transformerModel(p = {}) {
  const g = new THREE.Group();
  const w = 0.1;
  const h = 0.125;
  const base = box(w, h, 0.004, mat(0xc4c9cf, { metalness: 0.4, roughness: 0.4 }));
  base.position.z = 0.002;
  g.add(base);
  const core = box(0.082, 0.07, 0.06, mat(0x4a5058, { metalness: 0.5, roughness: 0.45 }));
  core.position.set(0, -0.008, 0.034);
  g.add(core);
  for (let i = 0; i < 9; i++) {
    const l = box(0.0825, 0.0012, 0.0605, mat(0x3a4048, { metalness: 0.5, roughness: 0.5 }));
    l.position.set(0, -0.04 + i * 0.008, 0.034);
    g.add(l);
  }
  const copper = mat(0xc77a3a, { metalness: 0.6, roughness: 0.35 });
  for (const x of [-0.019, 0.019]) {
    const c = box(0.032, 0.05, 0.068, copper);
    c.position.set(x, -0.008, 0.034);
    g.add(c);
  }
  const lb = plate(0.07, 0.016, `220/${String(p.secondary ?? "24VAC").replace("VAC", "")} V`, { bg: "#ffffff", fg: "#1e2226", font: "bold 64px sans-serif" });
  lb.position.set(0, -0.008, 0.0685);
  g.add(lb);
  // Bornera de entrada (H1 H2 PE) arriba y de salida (X1 X2) abajo.
  const tb = box(0.09, 0.016, 0.02, PM.dark);
  tb.position.set(0, h / 2 - 0.012, 0.012);
  const tb2 = box(0.07, 0.016, 0.02, PM.dark);
  tb2.position.set(0, -h / 2 + 0.012, 0.012);
  g.add(tb, tb2);
  screwRow(g, [-0.03, 0, 0.03], h / 2 - 0.012, 0.023, 0.0045);
  screwRow(g, [-0.02, 0.02], -h / 2 + 0.012, 0.023, 0.0045);
  const ledOn = mat(0x22d33a, { emissive: 0x1f8a46 });
  const ledOff = mat(0x2a3a2e, { roughness: 0.6 });
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.004, 8, 6), ledOff);
  led.position.set(0.038, -0.045, 0.012);
  g.add(led);
  const update = (o) => {
    led.material = o?.on ? ledOn : ledOff;
  };
  return { group: g, w, h, live: [led], update };
}

/**
 * Chispero (encendedor de llama): caja negra con placa de datos, aislador de
 * salida AT, cable rojo de alta tensión y el electrodo sobre un tramo de
 * quemador; energizado y con PE, la chispa parpadea entre electrodo y masa.
 */
function igniterModel(p = {}) {
  const g = new THREE.Group();
  const w = 0.075;
  const h = 0.15;
  const bodyM = mat(0x23272c, { metalness: 0.35, roughness: 0.45 });
  const body = box(w, 0.075, 0.045, bodyM);
  body.position.set(0, 0.03, 0.0225);
  g.add(body);
  const tag = plate(0.06, 0.03, `CHISPERO ${String(p.rating ?? "24VAC").replace("VAC", " V")}`, { bg: "#f1f3f5", fg: "#1e2226", font: "bold 44px sans-serif" });
  tag.position.set(0, 0.035, 0.0455);
  g.add(tag);
  screwRow(g, [-0.022, 0, 0.022], 0.06, 0.046, 0.004);
  const ins = cyl(0.007, 0.014, mat(0xefe9dc, { roughness: 0.5 }), 12);
  ins.position.set(0.02, -0.014, 0.022);
  g.add(ins);
  const hv = run([[0.02, -0.02, 0.022], [0.02, -0.04, 0.03], [0, -0.05, 0.04], [-0.005, -0.058, 0.04]], 0.0028, mat(0xb3261e, { roughness: 0.5 }));
  g.add(hv);
  const burner = cyl(0.009, 0.07, mat(0x8f969e, { metalness: 0.6, roughness: 0.4 }), 16);
  burner.rotation.z = Math.PI / 2;
  burner.position.set(0, -0.068, 0.03);
  g.add(burner);
  const tip = box(0.002, 0.006, 0.002, mat(0x5b6168, { metalness: 0.7 }));
  tip.position.set(-0.005, -0.06, 0.04);
  g.add(tip);
  const sparkM = new THREE.MeshBasicMaterial({ color: 0xbfe6ff, transparent: true, opacity: 0.9 });
  const spark = new THREE.Mesh(new THREE.SphereGeometry(0.004, 8, 6), sparkM);
  spark.position.set(-0.005, -0.0635, 0.04);
  spark.visible = false;
  g.add(spark);
  const ledOn = mat(0xffb020, { emissive: 0xcc7a00 });
  const ledOff = mat(0x3a2a10, { roughness: 0.6 });
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.003, 8, 6), ledOff);
  led.position.set(0.027, 0.008, 0.046);
  g.add(led);
  const update = (o) => {
    led.material = o?.energized ? ledOn : ledOff;
    spark.visible = !!o?.spark && Math.random() > 0.25;
    const k = 0.7 + Math.random() * 0.9;
    spark.scale.set(k, k * 1.4, k);
  };
  return { group: g, w, h, live: [led, spark], update };
}

/**
 * Un borne de paso para riel DIN visto de frente (perfil tipo UT 2,5 / UK 2,5):
 * cuerpo delgado con dos hombros (tornillo arriba y abajo, entrada del cable
 * en cada extremo) y la cresta del medio con el canal del puente y el
 * marcador. Lo usan los bloques de bornes de paso y la bornera de salida.
 */
function passBorne(g, x, pitch, h, col, opts = {}) {
  const bodyM = mat(col, { roughness: 0.55 });
  const t = pitch * 0.9; // entre borne y borne queda una ranura (se ve cada uno)
  const base = box(t, h, 0.024, bodyM);
  base.position.set(x, 0, 0.012);
  g.add(base);
  // Hombros con el tornillo: arriba y abajo, un poco más bajos que la cresta.
  const ys = h * 0.3;
  for (const sy of [ys, -ys]) {
    const sh = box(t, h * 0.34, 0.01, bodyM);
    sh.position.set(x, sy, 0.029);
    const hole = cyl(pitch * 0.36, 0.004, PM.dark, 14);
    hole.rotation.x = Math.PI / 2;
    hole.position.set(x, sy, 0.0335);
    // Boca del cable en el extremo (cuadradito oscuro en la cara de arriba/abajo).
    const mouth = box(t * 0.6, 0.002, 0.007, PM.dark);
    mouth.position.set(x, Math.sign(sy) * (h / 2 + 0.0008), 0.014);
    g.add(sh, hole, mouth);
  }
  screwRow(g, [x], ys, 0.032, pitch * 0.3);
  screwRow(g, [x], -ys, 0.032, pitch * 0.3);
  // Cresta del medio: canal del puente (ranura oscura) y lugar del marcador.
  const ridge = box(t, h * 0.2, 0.016, bodyM);
  ridge.position.set(x, 0, 0.032);
  const slot = box(t * 0.5, h * 0.06, 0.002, PM.dark);
  slot.position.set(x, -h * 0.05, 0.0405);
  g.add(ridge, slot);
  if (opts.pe) {
    const st = box(pitch * 0.92, h * 0.12, 0.0405, mat(0xf2cf1d));
    st.position.set(x, h * 0.05, 0.02);
    g.add(st);
  }
}

/**
 * Bloque de 4 bornes de paso (6,2 mm cada uno: 2,5 cm el bloque), con su tapa
 * final, marcador blanco numerado y el puente enchufable rojo si lo lleva.
 */
function feedthroughModel(p = {}) {
  const g = new THREE.Group();
  const pitch = 0.0062;
  const w = pitch * 4 + 0.0012; // 2,5 cm con la tapa final
  const h = 0.05;
  const col = { azul: 0x2f6fd0, "verde-amarillo": 0x3fae49 }[p.color] ?? 0x9aa3ad;
  const xs = [0, 1, 2, 3].map((i) => -w / 2 + pitch / 2 + i * pitch);
  for (const x of xs) passBorne(g, x, pitch, h, col, { pe: p.color === "verde-amarillo" });
  const cap = box(0.0012, h * 0.95, 0.034, mat(0x7c848d));
  cap.position.set(w / 2 - 0.0006, 0, 0.017);
  g.add(cap);
  xs.forEach((x, i) => {
    const mk = plate(pitch * 0.8, 0.007, String(i + 1), { bg: "#ffffff", fg: "#1a1d21", font: "bold 150px sans-serif" });
    mk.position.set(x, h * 0.06, 0.0405);
    g.add(mk);
  });
  // Puente: peine rojo enchufado en el canal de la cresta de los bornes unidos.
  const groups = p.puente && p.puente !== "sin puente" ? String(p.puente).split(" y ").map((q) => q.split("-").map(Number)) : [];
  for (const gr of groups) {
    const a = xs[gr[0] - 1];
    const z = xs[gr.at(-1) - 1];
    const br = box(z - a + pitch * 0.6, 0.004, 0.003, mat(0xd8282d, { roughness: 0.4 }));
    br.position.set((a + z) / 2, -h * 0.05, 0.0425);
    g.add(br);
    for (const n of gr) {
      const tooth = box(pitch * 0.3, 0.003, 0.003, mat(0xd8282d, { roughness: 0.4 }));
      tooth.position.set(xs[n - 1], -h * 0.05, 0.0405);
      g.add(tooth);
    }
  }
  const terms = {};
  xs.forEach((x, i) => {
    // El cable entra por la boca del extremo (no tapa los tornillos del frente).
    terms[`${i + 1}A`] = [x, h / 2, 0.014, true];
    terms[`${i + 1}B`] = [x, -h / 2, 0.014, false];
  });
  return { group: g, w, h, terms };
}

/**
 * Bloque de 4 bornes de paso con la ficha de la biblioteca (gris, azul o
 * verde-amarillo según el color de la escena), uno pegado al otro a su ancho
 * real, con el marcador numerado y el puente del Sim. null sin ficha.
 */
function libFeedthrough(d) {
  const p = d.params ?? {};
  const re = p.color === "azul" ? /azul/ : p.color === "verde-amarillo" ? /tierra/ : /gris/;
  const f = libTipo("terminal", (x) => re.test(x.id));
  const sc = f && LIB.escenas.get(f.modelo.glb);
  const b1 = (f?.bornes ?? []).find((b) => b.pos_mm?.[1] > 0);
  const b2 = (f?.bornes ?? []).find((b) => b.pos_mm?.[1] < 0);
  if (!sc || !b1 || !b2) return null;
  const pitch = Number(f.medidas_mm.ancho) / 1000;
  const h = Number(f.medidas_mm.alto) / 1000;
  const AP = libApoyo();
  const w = pitch * 4;
  const g = new THREE.Group();
  const xs = [0, 1, 2, 3].map((i) => -w / 2 + pitch / 2 + i * pitch);
  for (const x of xs) {
    const b = sc.clone(true);
    b.position.set(x, 0, AP);
    g.add(b);
  }
  const zTop = (Number(f.medidas_mm.fondo) || 43.8) / 1000 + AP;
  xs.forEach((x, i) => {
    const mk = plate(pitch * 0.8, 0.006, String(i + 1), { bg: "#ffffff", fg: "#1a1d21", font: "bold 150px sans-serif" });
    mk.position.set(x, 0.004, zTop + 0.0004);
    g.add(mk);
  });
  const groups = p.puente && p.puente !== "sin puente" ? String(p.puente).split(" y ").map((q) => q.split("-").map(Number)) : [];
  for (const gr of groups) {
    const a = xs[gr[0] - 1];
    const z = xs[gr.at(-1) - 1];
    if (a == null || z == null) continue;
    const br = box(z - a + pitch * 0.6, 0.004, 0.003, mat(0xd8282d, { roughness: 0.4 }));
    br.position.set((a + z) / 2, -0.004, zTop + 0.0015);
    g.add(br);
  }
  const terms = {};
  xs.forEach((x, i) => {
    terms[`${i + 1}A`] = [x, b1.pos_mm[1] / 1000, b1.pos_mm[2] / 1000 + AP, true, b1.dir];
    terms[`${i + 1}B`] = [x, b2.pos_mm[1] / 1000, b2.pos_mm[2] / 1000 + AP, false, b2.dir];
  });
  return { group: g, w, h, terms, lib: f.id, pendientes: pendientesDe(f) };
}

function dinRelay() {
  const g = new THREE.Group();
  const w = 0.05;
  const body = box(w, 0.175, 0.07, PM.white);
  body.position.z = 0.035;
  const dial = cyl(0.01, 0.006, mat(0xfbfbfc), 16);
  dial.rotation.x = Math.PI / 2;
  dial.position.set(0, 0, 0.073);
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.003, 8, 6), mat(0xffae00));
  led.position.set(0, 0.04, 0.071);
  g.add(body, dial, led);
  const xs = [-0.012, 0.012];
  screwRow(g, xs, 0.072, 0.071, 0.005);
  screwRow(g, xs, -0.072, 0.071, 0.005);
  return { group: g, w, h: 0.175, top: xs, bottom: xs };
}

/**
 * Temporizador cíclico asimétrico de 1 módulo (18 mm): A1 S A2 arriba; abajo
 * dos filas, 28 25 26 y 18 15 16. Perillas naranjas en columna (rango T1,
 * ajuste T1, rango T2, ajuste T2), giradas según los parámetros; LED verde
 * (alimentado) y rojo (relé).
 */
const CYC_RANGES = ["1 s", "10 s", "1 min", "10 min", "1 h", "10 h", "1 d", "10 d", "30 d", "100 d"];
function dinTimerCyclic(p = {}) {
  const g = new THREE.Group();
  const w = 0.018;
  const h = 0.09;
  const body = box(w, h, 0.064, mat(0xe4e6e9));
  body.position.z = 0.032;
  const front = box(w - 0.002, 0.046, 0.006, mat(0xd2d5d9));
  front.position.set(0, 0.002, 0.066);
  g.add(body, front);
  const ledU = statusLed(0.0016, 0x2fd05a);
  ledU.position.set(0.0055, 0.02, 0.0695);
  const ledR = statusLed(0.0016, 0xff3b30);
  ledR.position.set(0.0055, 0.012, 0.0695);
  g.add(ledU, ledR);
  const pivots = {};
  const keys = [];
  // Zona de clic de cada perilla (más grande que la perilla, invisible).
  const hitM = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
  const knob = (y, frac, id) => {
    const k = cyl(0.0034, 0.004, mat(0xf28a1e), 16);
    const zone = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.0105, 0.01), hitM);
    zone.position.set(-0.001, y, 0.072);
    g.add(zone);
    keys.push([zone, id]);
    k.rotation.x = Math.PI / 2;
    k.position.set(-0.002, y, 0.07);
    const pivot = new THREE.Group();
    pivot.position.set(-0.002, y, 0.0722);
    const mark = box(0.0007, 0.0028, 0.0008, mat(0x111111));
    mark.position.set(0, 0.0015, 0);
    pivot.add(mark);
    pivot.rotation.z = -(-135 + 270 * Math.max(0, Math.min(1, frac))) * (Math.PI / 180);
    pivots[id] = pivot;
    g.add(k, pivot);
  };
  const rf = (r) => Math.max(0, CYC_RANGES.indexOf(String(r))) / (CYC_RANGES.length - 1);
  const af = (v) => (Math.max(0.1, Math.min(1, Number(v) || 0.1)) - 0.1) / 0.9;
  knob(0.016, rf(p.r1 ?? "10 min"), "r1");
  knob(0.005, af(p.t1 ?? 0.5), "t1");
  knob(-0.006, rf(p.r2 ?? "1 h"), "r2");
  knob(-0.017, af(p.t2 ?? 1), "t2");
  const turn = (id, frac) => (pivots[id].rotation.z = -(-135 + 270 * Math.max(0, Math.min(1, frac))) * (Math.PI / 180));
  const xs = [-0.0055, 0, 0.0055];
  screwRow(g, xs, 0.039, 0.065, 0.0018);
  // Dos filas abajo: la de 28 25 26 un escalón más adentro que la de 18 15 16.
  screwRow(g, xs, -0.031, 0.06, 0.0018);
  screwRow(g, xs, -0.04, 0.065, 0.0018);
  return {
    group: g,
    w,
    h,
    top: xs,
    bottom: xs,
    live: [ledU, ledR, ...Object.values(pivots), ...keys.map(([m]) => m)],
    keys,
    update(o) {
      setLed(ledU, !!o.energized);
      setLed(ledR, !!o.closed);
      // Perillas giradas a mano en la simulación.
      if (o.r1 != null) turn("r1", rf(o.r1));
      if (o.t1 != null) turn("t1", af(o.t1));
      if (o.r2 != null) turn("r2", rf(o.r2));
      if (o.t2 != null) turn("t2", af(o.t2));
    },
  };
}

/**
 * Biblioteca de piezas JW Panel (carpeta aparte, app/lib/biblioteca.mjs). Si
 * está instalada, el gabinete mural usa sus fichas: medidas, modelo y bornes
 * reales de cada pieza, y el riel DIN y la canaleta. Lo que no tiene ficha (o
 * todo, sin biblioteca) se dibuja con los modelos genéricos de siempre.
 */
let LIB = { ready: false, loading: false, piezas: [], escenas: new Map(), version: "", nota: "" };
function loadLib() {
  if (LIB.ready || LIB.loading || !window.jwsim?.biblioteca) return;
  LIB.loading = true;
  const mine = LIB;
  window.jwsim
    .biblioteca()
    .then(async (lib) => {
      if (mine !== LIB || !lib) return;
      for (const [nombre, b64] of Object.entries(lib.modelos ?? {})) {
        try {
          // Sin fetch: la CSP del renderer no permite connect-src data:.
          const bin = atob(b64);
          const buf = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
          const gl = await new Promise((res, rej) => new GLTFLoader().parse(buf.buffer, "", res, rej));
          LIB.escenas.set(nombre, gl.scene);
        } catch (err) {
          window.consoleWrite?.(`[jwsim] Biblioteca: no se pudo abrir ${nombre}: ${err?.message ?? err}\n`, "err");
        }
      }
      LIB.piezas = (lib.piezas ?? []).filter((f) => !f.modelo?.glb || LIB.escenas.has(f.modelo.glb));
      LIB.version = lib.version;
      LIB.nota = lib.nota;
      LIB.ready = true;
      for (const a of lib.avisos ?? []) window.consoleWrite?.(`[jwsim] Biblioteca: ${a}\n`, "err");
      V.sig = null;
      if (V.visible) window.Jwsim3D?.show(true);
    })
    .catch(() => {});
}
/** Rango de sección [mín, máx] en mm² del borne «equipo.borne» según su ficha, o null. */
function rangoBorneDe(end, spec) {
  if (!LIB.ready || typeof end !== "string") return null;
  const i = end.indexOf(".");
  const d = (spec?.devices ?? []).find((x) => x.id === end.slice(0, i));
  const ficha = d ? piezaPara(d, LIB.piezas) : null;
  const r = ficha ? borneDe(d, ficha, end.slice(i + 1))?.seccion_mm2 : null;
  return Array.isArray(r) && r.length === 2 ? r.map(Number) : null;
}
/** Ficha de la biblioteca por clase de pieza («din-rail», «duct»…), o null. */
const libTipo = (tipo, ok = () => true) => (LIB.ready ? LIB.piezas.find((f) => f.tipo === tipo && f.modelo?.glb && ok(f)) ?? null : null);
/** Plano donde apoyan los aparatos de riel, sobre la placa (m): sale de la ficha del riel. */
const libApoyo = () => (Number(libTipo("din-rail")?.apoyo_aparatos?.plano_z_mm) || 7.5) / 1000;
/**
 * Pieza lineal de la biblioteca (riel DIN, canaleta) de x1 a x2: el tramo del
 * modelo se repite y el último se recorta. Queda con el origen de la ficha
 * (eje del tramo, Z = 0 en la placa). null si no hay ficha.
 */
function libLineal(ficha, largo) {
  const sc = ficha && LIB.escenas.get(ficha.modelo.glb);
  const tramo = Number(ficha?.lineal?.tramo_mm) / 1000;
  if (!sc || !(tramo > 0) || !(largo > 0)) return null;
  const g = new THREE.Group();
  for (let x = 0; x < largo - 1e-6; x += tramo) {
    const k = Math.min(1, (largo - x) / tramo);
    const t = sc.clone(true);
    t.scale.x = k;
    t.position.x = -largo / 2 + x + (tramo * k) / 2;
    g.add(t);
  }
  g.userData.lib = ficha.id;
  return g;
}
/**
 * Modelo de riel hecho con una ficha de la biblioteca, con la misma interfaz
 * que los genéricos (dinBreaker…): grupo centrado en la caja de la pieza y
 * apoyado en la placa, ancho y alto reales, y `terms` con cada borne del Sim
 * en su lugar de la ficha. La palanca (nodo «maneta» del modelo) sigue al
 * estado. El testigo de simulación usa el anclaje de la ficha cuando existe.
 */
function libModel(d, ficha, tids, { testigo = false, rotulo = "" } = {}) {
  const sc = LIB.escenas.get(ficha.modelo?.glb);
  if (!sc) return null;
  const c = cajaDe(ficha);
  const AP = libApoyo();
  const g = new THREE.Group();
  const inner = sc.clone(true);
  inner.position.set(-c.cx, -c.cy, AP);
  g.add(inner);
  const meshes = [];
  let man = null;
  // Partes móviles con nombre (pulsadores, armadura del contactor…), según la ficha.
  const nodos = {};
  inner.traverse((o) => {
    if (o.isMesh) {
      meshes.push(o);
      o.userData.hiCaja = true; // resaltado con la caja de la pieza
    }
    if (o.userData?.jwsim?.rol === "maneta") man = o;
    const rol = o.userData?.jwsim?.rol;
    if (rol && rol !== "borne" && o.name) nodos[o.name] = o;
  });
  const terms = libTerms(d, ficha, tids, c, AP);
  const zF = (Number(ficha.medidas_mm?.fondo_frente) || Number(ficha.medidas_mm?.fondo) || c.d * 1000) / 1000 + AP;
  // Cara del modelo en (x, y): rayo desde el frente (el frente no es plano).
  const caraZ = (x, y) => {
    g.updateMatrixWorld(true);
    const ray = new THREE.Raycaster(new THREE.Vector3(x, y, c.d + AP + 0.05), new THREE.Vector3(0, 0, -1));
    return ray.intersectObjects(meshes, false)[0]?.point.z ?? zF;
  };
  const extra = [];
  let luz = null;
  const vista = ficha.testigo_sim;
  if (testigo && vista?.modo !== "pulsador") {
    if (vista?.modo === "ventana") {
      const [ancho, alto] = vista.tam_mm.map((mm) => mm / 1000);
      const posicion = new THREE.Vector3(...vista.pos_mm).multiplyScalar(0.001).add(inner.position);
      luz = new THREE.Mesh(new THREE.PlaneGeometry(ancho, alto), mat(vista.apagado_hex ?? 0x5b6168, { roughness: 0.5 }));
      luz.position.copy(posicion);
      luz.position.z += 0.00012;
    } else {
      // Compatibilidad con las fichas anteriores que carecen de anclaje.
      const lx = Math.min(c.w / 2 - 0.005, 0.012);
      const ly = Math.min(c.h / 2 - 0.012, 0.03);
      luz = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.0035, 0.0012), mat(0x5b6168, { roughness: 0.5 }));
      luz.position.set(lx, ly, caraZ(lx, ly) + 0.0008);
    }
    g.add(luz);
    extra.push(luz);
  }
  // Rótulo (C16, ajuste del guardamotor…): en el recuadro que marca la ficha
  // (rotulo_sim) o, si no lo trae, al medio del frente.
  let rot = null;
  if (rotulo) {
    const rs = ficha.rotulo_sim;
    const [rw, rh] = rs?.tam_mm ? rs.tam_mm.map((v) => v / 1000) : [Math.min(c.w - 0.008, 0.024), 0.006];
    rot = screen(rw, rh, { bg: "#eef0f2", fg: "#1e2226", font: "bold 64px sans-serif" });
    rot.paint(rotulo);
    if (rs?.pos_mm) rot.plane.position.copy(new THREE.Vector3(...rs.pos_mm).multiplyScalar(0.001).add(inner.position)).add(new THREE.Vector3(0, 0, 0.0002));
    else rot.plane.position.set(0, -0.017, zF + 0.0005);
    g.add(rot.plane);
  }
  const pm = (ficha.partes_moviles ?? []).find((p) => p.rol === "maneta");
  const rad = (k) => ((Number(pm?.angulos_deg?.[k]) || 0) * Math.PI) / 180;
  const eje = pm?.eje === "y" ? "y" : pm?.eje === "z" ? "z" : "x";
  return {
    group: g, w: c.w, h: c.h, up: c.h / 2, down: c.h / 2, terms, lib: ficha.id, pendientes: pendientesDe(ficha), meshes, luz, nodos,
    /** Mallas de un nodo móvil (para su zona de clic propia). */
    mallasDe(nodo) {
      const r = [];
      nodo?.traverse((o) => o.isMesh && r.push(o));
      return r;
    },
    levers: meshes, parts: meshes, keys: [], live: [...meshes, ...extra],
    /** Cambia el texto del rótulo (p. ej. el ajuste del guardamotor). */
    rotulo(txt) {
      rot?.paint(txt);
    },
    /** Palanca a «cerrado» o «abierto» según la ficha. */
    maneta(cerrado) {
      if (man && pm) man.rotation[eje] = rad(cerrado ? "cerrado" : "abierto");
    },
    testigo(hex, emis = 0x000000) {
      if (!luz) return;
      luz.material.color.setHex(hex);
      luz.material.emissive.setHex(emis);
    },
  };
}
/**
 * Temporizador cíclico con el modelo de la ficha: sus perillas (nodos
 * «perilla_r1», «perilla_t1»…) giran con los valores de la escena, igual que
 * las del modelo genérico, y llevan zona de clic. Los testigos U y R del Sim
 * van sobre los del modelo. null si la ficha no trae las cuatro perillas.
 */
function libTimerCyclic(d, ficha, tids, p = {}) {
  const ids = ["r1", "t1", "r2", "t2"];
  const pms = new Map((ficha.partes_moviles ?? []).filter((q) => q.rol === "perilla").map((q) => [q.nodo, q]));
  if (!ids.every((k) => pms.has(`perilla_${k}`))) return null;
  const m = libModel(d, ficha, tids);
  if (!m) return null;
  const inner = m.group.children[0];
  const nodos = {};
  inner.traverse((o) => {
    const k = /^perilla_(r1|t1|r2|t2)$/.exec(o.name ?? "")?.[1];
    if (k && o.userData?.jwsim?.rol === "perilla") nodos[k] = o;
  });
  if (!ids.every((k) => nodos[k])) return null;
  const at = (q) => new THREE.Vector3(q.pivote_mm[0] / 1000, q.pivote_mm[1] / 1000, q.pivote_mm[2] / 1000).add(inner.position);
  // Mismo recorrido que el genérico: de −135° a +135° visto de frente.
  const turn = (k, frac) => (nodos[k].rotation.z = -(-135 + 270 * Math.max(0, Math.min(1, frac))) * (Math.PI / 180));
  const rf = (r) => Math.max(0, CYC_RANGES.indexOf(String(r))) / (CYC_RANGES.length - 1);
  const af = (v) => (Math.max(0.1, Math.min(1, Number(v) || 0.1)) - 0.1) / 0.9;
  const hitM = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
  const keys = [];
  for (const k of ids) {
    const c = at(pms.get(`perilla_${k}`));
    const zone = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.0095, 0.008), hitM);
    zone.position.set(c.x, c.y, c.z + 0.003);
    m.group.add(zone);
    keys.push([zone, k]);
  }
  turn("r1", rf(p.r1 ?? "10 min"));
  turn("t1", af(p.t1 ?? 0.5));
  turn("r2", rf(p.r2 ?? "1 h"));
  turn("t2", af(p.t2 ?? 1));
  // Testigos del Sim sobre los del modelo (verde = alimentado, rojo = relé).
  const zF = (Number(ficha.medidas_mm?.fondo_frente) || 60) / 1000 + inner.position.z;
  const ledU = statusLed(0.0011, 0x2fd05a);
  ledU.position.set(0.006 + inner.position.x, 0.016 + inner.position.y, zF + 0.0016);
  const ledR = statusLed(0.0011, 0xff3b30);
  ledR.position.set(0.006 + inner.position.x, 0.01 + inner.position.y, zF + 0.0016);
  m.group.add(ledU, ledR);
  m.keys = keys;
  m.live = [...m.live, ledU, ledR, ...keys.map(([z]) => z)];
  m.update = (o) => {
    setLed(ledU, !!o.energized);
    setLed(ledR, !!o.closed);
    if (o.r1 != null) turn("r1", rf(o.r1));
    if (o.t1 != null) turn("t1", af(o.t1));
    if (o.r2 != null) turn("r2", rf(o.r2));
    if (o.t2 != null) turn("t2", af(o.t2));
  };
  return m;
}
/** Bornes de la ficha en los ejes del modelo del tablero: { tid: [x, y, z, sale hacia arriba] }. */
function libTerms(d, ficha, tids, c = cajaDe(ficha), AP = libApoyo()) {
  const terms = {};
  for (const [tid, b] of Object.entries(bornesPara(d, ficha, tids))) terms[tid] = [b.pos[0] - c.cx, b.pos[1] - c.cy, b.pos[2] + AP, b.arriba, b.dir];
  return terms;
}

// JWPLC Basic en 3D: el frente es el mismo dibujo de la pestaña Placa
// (assets/jwplc-basic.svg) pintado como textura; encima van el cuerpo
// escalonado, las borneras enchufables en relieve, la TFT en vivo (copia del
// canvas de la app) y los LED de E/S.
let BOARD = { ready: false, loading: false };
function loadBoard() {
  if (BOARD.ready || BOARD.loading || !window.jwsim?.sceneBoardSvg) return;
  BOARD.loading = true;
  const mine = BOARD;
  window.jwsim
    // Escena y 3D: el JWPLC Basic o el dibujo propio de una placa externa
    // (modo desarrollador, app/lib/placas-externas.mjs).
    .sceneBoardSvg("escena")
    .then((text) => {
      if (mine !== BOARD) return;
      const doc = new DOMParser().parseFromString(text, "image/svg+xml");
      const svg = doc.documentElement;
      const [vx, vy, vw, vh] = svg.getAttribute("viewBox").split(/\s+/).map(Number);
      // Máquina con la placa en su frente: va de pie en el piso (maquinaExterna).
      if (svg.hasAttribute("data-maquina")) return loadMaquina(svg, vw, vh);
      const bornes = [...svg.querySelectorAll(".borne")].map((b) => {
        const u = b.querySelector("use");
        const sig = b.dataset.senal;
        return {
          id: /^Q0_/.test(sig) ? `${sig}.${b.dataset.pos}` : sig,
          block: b.dataset.bloque,
          x: Number(u.getAttribute("x")) - vx,
          y: Number(u.getAttribute("y")) - vy,
          entry: Number(b.dataset.entrada) - vy,
        };
      });
      const keys = [...svg.querySelectorAll(".tecla")].map((k) => {
        const r = k.querySelector("rect");
        return { sig: k.dataset.btn, x: Number(r.getAttribute("x")) - vx, y: Number(r.getAttribute("y")) - vy, w: Number(r.getAttribute("width")), h: Number(r.getAttribute("height")) };
      });
      const leds = [...svg.querySelectorAll(".led-ancla")].map((c) => ({ sig: c.dataset.senal, x: Number(c.getAttribute("cx")) - vx, y: Number(c.getAttribute("cy")) - vy }));
      const t = svg.querySelector("#tft");
      const tft = { x: Number(t.getAttribute("x")) - vx, y: Number(t.getAttribute("y")) - vy, w: Number(t.getAttribute("width")), h: Number(t.getAttribute("height")) };
      const img = new Image();
      img.onload = () => {
        const k = 1.5;
        const c = document.createElement("canvas");
        c.width = Math.round(vw * k);
        c.height = Math.round(vh * k);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        Object.assign(BOARD, { ready: true, canvas: c, vw, vh, bornes, leds, tft, keys });
        // Si la vista ya está armada, se rearma con el PLC fiel.
        if (V.visible) {
          V.sig = null;
          window.Jwsim3D.show(true);
        }
      };
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`;
    })
    .catch(() => (BOARD.loading = false));
}
/**
 * Dibujo propio de una placa externa con data-maquina="ancho alto fondo" (m):
 * el frente se pinta del SVG y se vuelve a pintar cuando cambian sus señales
 * o variables (JwsimDibujo, app.js).
 */
function loadMaquina(svg, vw, vh) {
  const [w, h, d] = (svg.getAttribute("data-maquina") ?? "").split(/[\s,]+/).map(Number);
  const t = svg.querySelector("#tft");
  const rc = (t?.getAttribute("data-recorte") ?? "").split(/[\s,]+/).map(Number);
  const [vx, vy] = svg.getAttribute("viewBox").split(/\s+/).map(Number);
  // Pantalla táctil DWIN en el frente (opcional): <rect id="dwin" data-dwin="HMI1">.
  const dw = svg.querySelector("#dwin");
  const keys = [...svg.querySelectorAll(".tecla")].map((k) => {
    const r = k.querySelector("rect");
    return { sig: k.dataset.btn, x: Number(r.getAttribute("x")) - vx, y: Number(r.getAttribute("y")) - vy, w: Number(r.getAttribute("width")), h: Number(r.getAttribute("height")) };
  });
  // Resolución de la textura: suficiente para leer los rótulos sin cargar la
  // GPU (se vuelve a pintar varias veces por segundo).
  const k = Math.min(1.25, 900 / vw);
  const c = document.createElement("canvas");
  c.width = Math.round(vw * k);
  c.height = Math.round(vh * k);
  Object.assign(BOARD, {
    maquina: { w: w > 0 ? w : 0.6, h: h > 0 ? h : 0.85, d: d > 0 ? d : 0.6 },
    svg, vw, vh, keys, canvas: c,
    tft: t ? { x: Number(t.getAttribute("x")) - vx, y: Number(t.getAttribute("y")) - vy, w: Number(t.getAttribute("width")), h: Number(t.getAttribute("height")) } : null,
    dwin: dw ? { id: dw.getAttribute("data-dwin") || "", x: Number(dw.getAttribute("x")) - vx, y: Number(dw.getAttribute("y")) - vy, w: Number(dw.getAttribute("width")), h: Number(dw.getAttribute("height")) } : null,
    recorte: rc.length === 4 && rc.every(Number.isFinite) ? rc : [0, 0, 320, 170],
    tex: null, pintando: false, otra: false,
  });
  pintarMaquina(() => {
    BOARD.ready = true;
    if (V.visible) {
      V.sig = null;
      window.Jwsim3D.show(true);
    }
  });
}
function pintarMaquina(done) {
  const B = BOARD;
  if (!B.maquina) return;
  if (B.pintando) {
    B.otra = true;
    return;
  }
  B.pintando = true;
  window.JwsimDibujo?.aplicar(B.svg);
  const img = new Image();
  const fin = () => {
    B.pintando = false;
    if (B !== BOARD) return;
    done?.();
    if (B.otra) {
      B.otra = false;
      setTimeout(() => pintarMaquina(), 60);
    }
  };
  img.onload = () => {
    const ctx = B.canvas.getContext("2d");
    ctx.clearRect(0, 0, B.canvas.width, B.canvas.height);
    ctx.drawImage(img, 0, 0, B.canvas.width, B.canvas.height);
    if (B.tex) B.tex.needsUpdate = true;
    fin();
  };
  img.onerror = fin;
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(B.svg))}`;
}
// A lo más 4 veces por segundo: pintar el SVG en la textura cuesta (decodificar
// la imagen y subirla a la GPU) y las variables llegan cada 100 ms.
let pintarTimer = null;
window.addEventListener("jwsim:dibujo", () => {
  if (!BOARD.ready || !BOARD.maquina || !V.visible || pintarTimer) return;
  pintarTimer = setTimeout(() => {
    pintarTimer = null;
    pintarMaquina();
  }, 250);
});
window.jwsim?.onSceneBoardChanged?.(() => {
  BOARD = { ready: false, loading: false };
  loadBoard();
  if (V.visible) {
    V.sig = null;
    window.Jwsim3D.show(true);
  }
});
/** La máquina de una placa externa: cuerpo, frente pintado, pantalla en vivo y teclas. */
function maquinaExterna(id, spec) {
  const B = BOARD;
  const M = B.maquina;
  const g = new THREE.Group();
  const S = M.w / B.vw;
  const H = B.vh * S;
  const body = box(M.w * 0.995, H * 0.995, M.d, mat(0xe6e9ed, { roughness: 0.45, metalness: 0.25 }));
  body.position.set(0, H / 2, 0);
  g.add(body);
  B.tex = new THREE.CanvasTexture(B.canvas);
  B.tex.colorSpace = THREE.SRGBColorSpace;
  B.tex.anisotropy = 4;
  const front = new THREE.Mesh(new THREE.PlaneGeometry(M.w, H), new THREE.MeshStandardMaterial({ map: B.tex, transparent: true, alphaTest: 0.05, roughness: 0.5 }));
  front.position.set(0, H / 2, M.d / 2 + 0.001);
  g.add(front);
  const X = (px) => (px - B.vw / 2) * S;
  const Y = (py) => H - py * S;
  const zF = M.d / 2 + 0.002;
  const appTft = document.getElementById("tft");
  let tex = null;
  if (B.tft && appTft) {
    tex = new THREE.CanvasTexture(appTft);
    tex.colorSpace = THREE.SRGBColorSpace;
    const [rx, ry, rw, rh] = B.recorte;
    tex.repeat.set(rw / 320, rh / 170);
    tex.offset.set(rx / 320, 1 - (ry + rh) / 170);
    const t = B.tft;
    const tp = new THREE.Mesh(new THREE.PlaneGeometry(t.w * S, t.h * S), new THREE.MeshBasicMaterial({ map: tex }));
    tp.position.set(X(t.x + t.w / 2), Y(t.y + t.h / 2), zF);
    g.add(tp);
  }
  const keyM = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
  const hits = B.keys.map((k) => {
    const m = box(k.w * S, k.h * S, 0.004, keyM);
    m.position.set(X(k.x + k.w / 2), Y(k.y + k.h / 2), zF + 0.002);
    g.add(m);
    return { mesh: m, id: k.sig, key: k.sig };
  });
  // Pantalla táctil DWIN de la escena en el hueco #dwin del frente (la del
  // data-dwin o la primera): se pinta y se toca como la de la puerta del tablero.
  const dwins = [];
  const D = B.dwin;
  const dd = D ? (spec?.devices ?? []).find((d) => d.type === "jwsim/dwin-hmi" && (!D.id || d.id === D.id)) : null;
  if (D && dd && D.w > 0 && D.h > 0) {
    const file = String(dd.params?.paquete ?? "");
    const px = window.JwDwinScreen?.size(file) ?? { width: 800, height: 480 };
    const c = document.createElement("canvas");
    c.width = px.width;
    c.height = px.height;
    const dtex = new THREE.CanvasTexture(c);
    dtex.colorSpace = THREE.SRGBColorSpace;
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(D.w * S, D.h * S), new THREE.MeshBasicMaterial({ map: dtex, toneMapped: false }));
    screen.position.set(X(D.x + D.w / 2), Y(D.y + D.h / 2), zF + 0.001);
    g.add(screen);
    hits.push({ mesh: screen, id: dd.id, dwin: { file, w: px.width, h: px.height } });
    let last = null;
    dwins.push({
      id: dd.id,
      screen,
      update(o) {
        const view = o.encendida && Array.isArray(o.pantalla) ? o.pantalla[0] : "";
        const key = `${view}|${window.JwDwinScreen ? 1 : 0}`;
        if (key === last) return;
        const painted = view ? window.JwDwinScreen?.paintInto(c, file, view) : false;
        if (!painted) {
          const x = c.getContext("2d");
          x.setTransform(1, 0, 0, 1, 0, 0);
          x.fillStyle = "#06080a";
          x.fillRect(0, 0, c.width, c.height);
        }
        last = painted || !view ? key : null;
        dtex.needsUpdate = true;
      },
    });
  }
  const mods = [{ id, live: dwins.map((d) => d.screen), update: () => tex && window.JwsimScene?.running?.() && (tex.needsUpdate = true) }];
  return { group: g, W: M.w, D: M.d, H, legH: 0, bottom: 0, bench: false, maquina: true, vfds: [], plcs: [], contactors: [], mods, lamps: [], fuses: [], hits, controls: [], diagTerms: [], folio: [], labJacks: [], cords: [], dwins };
}
/** Recorte [y1, y2] (px del dibujo) de la textura del frente, en un plano. */
function boardSlice(S, y1, y2, z) {
  const tex = new THREE.CanvasTexture(BOARD.canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.repeat.set(1, (y2 - y1) / BOARD.vh);
  tex.offset.set(0, 1 - y2 / BOARD.vh);
  const pl = new THREE.Mesh(new THREE.PlaneGeometry(BOARD.vw * S, (y2 - y1) * S), new THREE.MeshStandardMaterial({ map: tex, transparent: true, alphaTest: 0.5, roughness: 0.6 }));
  pl.position.set(0, (BOARD.vh / 2 - (y1 + y2) / 2) * S, z);
  return pl;
}
let TFT_TEX = null;
function plcBasic() {
  if (!BOARD.ready) return plcPlaceholder();
  const g = new THREE.Group();
  const w = 0.275;
  const S = w / BOARD.vw;
  const h = q25(BOARD.vh * S);
  const X = (px) => (px - BOARD.vw / 2) * S;
  const Y = (py) => (BOARD.vh / 2 - py) * S;
  const zU = 0.062; // frente del cuerpo alto (pantalla y teclas)
  const zL = 0.044; // frente de la base (relés y RS-485)
  // Cuerpo escalonado: base con los relés y cuerpo alto con la pantalla.
  const upper = box((1690 - 449) * S, (1398 - 517) * S, zU, PM.dark);
  upper.position.z = zU / 2;
  upper.position.x = X((449 + 1690) / 2 - 421);
  upper.position.y = Y((517 + 1398) / 2 - 403);
  const lower = box((1690 - 449) * S, (1771 - 1380) * S, zL, mat(0x262a2f));
  lower.position.set(X((449 + 1690) / 2 - 421), Y((1380 + 1771) / 2 - 403), zL / 2);
  g.add(upper, lower);
  // Borneras enchufables en relieve (una caja por bloque, detrás del dibujo).
  const blocks = new Map();
  for (const b of BOARD.bornes) {
    if (b.id === "USB") continue;
    const k = blocks.get(b.block) ?? { x1: Infinity, x2: -Infinity, y: b.y };
    k.x1 = Math.min(k.x1, b.x);
    k.x2 = Math.max(k.x2, b.x);
    blocks.set(b.block, k);
  }
  for (const k of blocks.values()) {
    const top = k.y < 990;
    const zf = top ? zU : zL;
    const tb = box((k.x2 - k.x1 + 58) * S, 112 * S, zf, PM.termGreen);
    tb.position.set(X((k.x1 + k.x2) / 2), Y(k.y), zf / 2);
    g.add(tb);
  }
  // Frente: el dibujo en dos planos, uno por escalón (con un borde que los separa).
  g.add(boardSlice(S, 0, 990, zU + 0.0015), boardSlice(S, 990, BOARD.vh, zL + 0.0015));
  // TFT en vivo: copia el canvas de la app.
  const appTft = document.getElementById("tft");
  if (appTft && !TFT_TEX) {
    TFT_TEX = new THREE.CanvasTexture(appTft);
    TFT_TEX.colorSpace = THREE.SRGBColorSpace;
  }
  let tftMesh = null;
  if (TFT_TEX) {
    const t = BOARD.tft;
    const tp = tftMesh = new THREE.Mesh(new THREE.PlaneGeometry(t.w * S, t.h * S), new THREE.MeshBasicMaterial({ map: TFT_TEX }));
    tp.position.set(X(t.x + t.w / 2), Y(t.y + t.h / 2), zU + 0.0025);
    g.add(tp);
  }
  const leds = BOARD.leds.map((l) => {
    const m = new THREE.Mesh(new THREE.CircleGeometry(12 * S, 12), new THREE.MeshBasicMaterial({ color: 0x24272b }));
    m.position.set(X(l.x), Y(l.y), (l.y < 990 ? zU : zL) + 0.0025);
    g.add(m);
    return { sig: l.sig, mesh: m };
  });
  // Teclas de la botonera: una tapa apenas en relieve sobre el dibujo (se hunde al apretar).
  const keyM = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
  const keys = (BOARD.keys ?? []).map((k) => {
    const m = box(k.w * S, k.h * S, 0.004, keyM);
    m.position.set(X(k.x + k.w / 2), Y(k.y + k.h / 2), zU + 0.004);
    g.add(m);
    return { sig: k.sig, mesh: m };
  });
  // Bornes: el cable entra por el borde de la bornera (arriba, o abajo en relés y RS-485).
  const terms = {};
  // (el cable del RS-485 baja por delante de la base, como en la placa real).
  for (const b of BOARD.bornes) terms[b.id] = [X(b.x), Y(b.entry < b.y ? b.y - 50 : b.y + 50), b.block === "med" ? zL + 0.012 : (b.y < 990 ? zU : zL) - 0.01, b.entry < b.y];
  return { group: g, w, h, up: h / 2, down: h / 2, terms, leds, keys, tft: !!TFT_TEX, tftMesh, top: [], bottom: [] };
}

// ------------------------------------------------------------------ campo
// Equipos de campo que no son parte de una planta: motores, finales de
// carrera, sensores, sirena, válvulas, presostatos… Cada uno va sobre su
// soporte en la fila de campo, con su canalización desde el tablero, y se
// acciona con clic (como en el esquema) cuando la simulación corre.
const FIELD = {
  motor: new Set(["jwsim/motor", "jwsim/motor-1ph", "jwsim/motor-3ph", "jwsim/motor-2v"]),
  kinds: new Set(["jwsim/motor", "jwsim/motor-1ph", "jwsim/motor-3ph", "jwsim/motor-2v", "jwsim/pt100-rs485", "jwsim/ph-rs485", "jwsim/fermentador", "jwsim/usb-pc", "jwsim/limit-switch", "jwsim/sensor-inductive", "jwsim/sensor-photoelectric", "jwsim/sensor-capacitive", "jwsim/buzzer", "jwsim/water-valve", "jwsim/pressure-switch", "jwsim/float-switch", "jwsim/chlorine-rs485", "jwsim/pressure-rs485", "jwsim/thermostat", "jwsim/level-electrodes", "jwsim/pc-modbus-tcp"]),
};
const FM = {
  post: mat(0x4b5563, { metalness: 0.4, roughness: 0.5 }),
  galv: mat(0xb8c0c8, { metalness: 0.6, roughness: 0.35 }),
  dark: mat(0x23272d, { roughness: 0.5 }),
  red: mat(0xd8282d, { roughness: 0.45 }),
  yellow: mat(0xf2cf1d, { roughness: 0.5 }),
  brass: mat(0xc9a14a, { metalness: 0.6, roughness: 0.35 }),
  grey: mat(0x9aa3ad, { roughness: 0.5 }),
  concrete: mat(0x8e959d, { roughness: 0.95 }),
};
/** Pedestal de concreto con un poste y una ménsula a la altura h. */
function fieldStand(h) {
  const g = new THREE.Group();
  const foot = box(0.26, 0.06, 0.26, FM.concrete);
  foot.position.y = 0.03;
  const post = box(0.05, h, 0.05, FM.post);
  post.position.y = h / 2 + 0.06;
  g.add(foot, post);
  return g;
}
/** LED de estado (esfera chica que se enciende). */
function statusLed(r = 0.014, hex = 0xffb020) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), new THREE.MeshStandardMaterial({ color: 0x3a3a3a, emissive: 0x000000 }));
  m.userData.hex = hex;
  return m;
}
const setLed = (m, on) => {
  m.material.color.setHex(on ? m.userData.hex : 0x3a3a3a);
  m.material.emissive.setHex(on ? m.userData.hex : 0x000000);
};
/** Motor de campo sobre su base, con un volante pintado para ver el giro y el sentido. */
function fieldMotor(d) {
  const g = new THREE.Group();
  const three = d.type === "jwsim/motor-3ph" || d.type === "jwsim/motor-2v" || (d.type === "jwsim/motor" && !/DC/i.test(String(d.params?.rating ?? "")));
  const bodyM = mat(three ? 0x3d6585 : 0x8b939c, { metalness: 0.35, roughness: 0.45 });
  const base = box(0.5, 0.08, 0.36, FM.concrete);
  base.position.y = 0.04;
  const bed = box(0.4, 0.04, 0.26, PUMP.base);
  bed.position.y = 0.1;
  g.add(base, bed);
  const ay = 0.27;
  const R = 0.11;
  const body = cyl(R, 0.26, bodyM, 28);
  body.rotation.z = Math.PI / 2;
  body.position.set(-0.03, ay, 0);
  g.add(body);
  for (let k = 0; k < 14; k++) {
    const a = (k / 14) * Math.PI * 2;
    if (Math.abs(a - Math.PI * 1.5) < 0.5) continue;
    const fin = box(0.22, 0.022, 0.007, bodyM);
    fin.position.set(-0.03, ay + Math.sin(a) * (R + 0.008), Math.cos(a) * (R + 0.008));
    fin.rotation.x = -a;
    g.add(fin);
  }
  for (const x of [-0.08, 0.04]) {
    const foot = box(0.05, ay - R - 0.12, 0.22, bodyM);
    foot.position.set(x, (ay - R + 0.12) / 2, 0);
    g.add(foot);
  }
  const fan = cyl(R + 0.004, 0.08, FM.dark, 28);
  fan.rotation.z = Math.PI / 2;
  fan.position.set(-0.2, ay, 0);
  g.add(fan);
  const tb = box(0.1, 0.07, 0.1, mat(three ? 0x2f4f6b : 0x6f7882));
  tb.position.set(-0.03, ay + R + 0.035, 0);
  const gland = cyl(0.014, 0.03, FM.dark, 10);
  gland.rotation.x = Math.PI / 2;
  gland.position.set(-0.03, ay + R + 0.035, -0.062);
  g.add(tb, gland);
  const np = plate(0.08, 0.04, three ? `${d.id} 3~` : `${d.id} 1~`, { bg: "#d9dde2", fg: "#1a1d21", font: "bold 40px sans-serif" });
  np.position.set(-0.03, ay, R + 0.03);
  g.add(np);
  // Eje con un volante a franjas (se ve girar y en qué sentido).
  const rotor = new THREE.Group();
  const shaft = cyl(0.015, 0.1, FM.galv, 10);
  shaft.rotation.z = Math.PI / 2;
  shaft.position.x = -0.04;
  const disk = cyl(0.09, 0.03, mat(0xe8eaed), 24);
  disk.rotation.z = Math.PI / 2;
  const stripe = box(0.032, 0.17, 0.03, mat(0xf08a24));
  const dot = box(0.033, 0.03, 0.03, FM.dark);
  dot.position.y = 0.06;
  rotor.add(shaft, disk, stripe, dot);
  rotor.position.set(0.2, ay, 0);
  g.add(rotor);
  return {
    group: g,
    anchor: [-0.03, ay + R + 0.035, -0.08],
    update(o) {
      rotor.rotation.x -= valOf(o.speed) * 0.5;
    },
  };
}
/** Final de carrera de palanca con rodillo sobre su soporte; una leva lo acciona. */
function fieldLimit(d) {
  const g = fieldStand(0.55);
  const compact = d.params?.model === "compacto";
  const body = box(0.07, compact ? 0.08 : 0.12, 0.05, compact ? FM.dark : FM.galv);
  body.position.set(0, 0.5, 0.05);
  const head = cyl(0.025, 0.03, FM.dark, 16);
  head.rotation.x = Math.PI / 2;
  head.position.set(0, compact ? 0.56 : 0.58, 0.06);
  const lever = new THREE.Group();
  const arm = box(0.012, 0.11, 0.012, FM.galv);
  arm.position.y = 0.055;
  const roller = cyl(0.02, 0.016, FM.dark, 16);
  roller.rotation.x = Math.PI / 2;
  roller.position.y = 0.11;
  lever.add(arm, roller);
  lever.position.set(0, compact ? 0.56 : 0.58, 0.085);
  const cam = box(0.16, 0.025, 0.06, FM.yellow);
  cam.position.set(0.12, 0.7, 0.085);
  const led = statusLed();
  led.position.set(0, 0.47, 0.078);
  g.add(body, head, lever, cam, led);
  return {
    group: g,
    anchor: [0, 0.44, 0.05],
    hit: [body, head, lever, cam],
    update(o) {
      const on = !!o.actuated;
      lever.rotation.z = on ? 0.5 : 0;
      cam.position.x = on ? 0.05 : 0.14;
      setLed(led, on);
    },
  };
}
/** Sensor de proximidad cilíndrico M18 (inductivo o capacitivo) mirando a su objetivo. */
function fieldProx(d) {
  const g = fieldStand(0.5);
  const cap = d.type === "jwsim/sensor-capacitive";
  const barrel = cyl(0.025, 0.12, cap ? mat(0x6f7882, { roughness: 0.4 }) : FM.brass, 18);
  barrel.rotation.z = Math.PI / 2;
  barrel.position.set(0.05, 0.5, 0.05);
  const nuts = [0.02, 0.08].map((x) => {
    const n = cyl(0.033, 0.012, FM.galv, 6);
    n.rotation.z = Math.PI / 2;
    n.position.set(x, 0.5, 0.05);
    return n;
  });
  const face = cyl(0.023, 0.006, cap ? mat(0xf08a24) : mat(0x3d6585), 18);
  face.rotation.z = Math.PI / 2;
  face.position.set(0.113, 0.5, 0.05);
  const led = statusLed(0.01);
  led.position.set(-0.012, 0.5, 0.05);
  const target = box(0.04, 0.1, 0.1, cap ? mat(0x2f8cff, { transparent: true, opacity: 0.6 }) : FM.galv);
  target.position.set(0.3, 0.5, 0.05);
  g.add(barrel, ...nuts, face, led, target);
  return {
    group: g,
    anchor: [-0.03, 0.5, 0.05],
    hit: [barrel, face, target],
    update(o) {
      const on = !!o.detecting;
      setLed(led, on);
      target.position.x = on ? 0.15 : 0.3;
    },
  };
}
/** Fotocélula con reflector enfrente y el haz visible. */
function fieldPhoto() {
  const g = fieldStand(0.5);
  const body = box(0.05, 0.08, 0.04, mat(0x2b2f35));
  body.position.set(0.03, 0.5, 0.05);
  const lens = box(0.004, 0.05, 0.03, mat(0x161a1f, { metalness: 0.3 }));
  lens.position.set(0.057, 0.5, 0.05);
  const led = statusLed(0.008);
  led.position.set(0.03, 0.545, 0.05);
  const post2 = fieldStand(0.5);
  post2.position.x = 0.9;
  const refl = box(0.01, 0.06, 0.06, mat(0xd8282d, { roughness: 0.2 }));
  refl.position.set(0.875, 0.5, 0.05);
  const beam = cyl(0.004, 0.81, new THREE.MeshBasicMaterial({ color: 0xff3b30, transparent: true, opacity: 0.55 }), 6);
  beam.rotation.z = Math.PI / 2;
  beam.position.set(0.465, 0.5, 0.05);
  const person = new THREE.Group();
  const torso = cyl(0.09, 0.5, mat(0x3d6585), 14);
  torso.position.y = 0.55;
  const headM = new THREE.Mesh(new THREE.SphereGeometry(0.08, 14, 10), mat(COL.person));
  headM.position.y = 0.92;
  person.add(torso, headM);
  person.position.set(0.45, 0, 0.05);
  g.add(body, lens, led, post2, refl, beam, person);
  return {
    group: g,
    anchor: [-0.03, 0.5, 0.05],
    hit: [body, refl, torso],
    update(o) {
      const on = !!o.detecting;
      setLed(led, on);
      person.visible = on;
      beam.scale.y = on ? 0.5 : 1;
      beam.position.x = on ? 0.26 : 0.465;
    },
  };
}
/** Sirena de pared: caja, cono rojo y destello mientras suena. */
function fieldBuzzer() {
  const g = new THREE.Group();
  const wall = box(0.5, 0.9, 0.06, mat(0xd9dee4, { roughness: 0.9 }));
  wall.position.set(0, 0.75, -0.06);
  const bx = box(0.16, 0.16, 0.08, FM.red);
  bx.position.set(0, 0.85, 0.01);
  const horn = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.09, 0.12, 20, 1, true), mat(0xb51e22, { side: THREE.DoubleSide }));
  horn.rotation.x = Math.PI / 2;
  horn.position.set(0, 0.85, 0.11);
  const strobe = new THREE.Mesh(new THREE.SphereGeometry(0.05, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x8a2a2a, emissive: 0x000000, transparent: true, opacity: 0.9 }));
  strobe.position.set(0, 0.94, 0.01);
  g.add(wall, bx, horn, strobe);
  let t = 0;
  return {
    group: g,
    anchor: [0, 0.77, 0.0],
    update(o) {
      const on = !!o.sounding;
      t += 0.2;
      const blink = on && Math.sin(t * 2) > 0;
      strobe.material.emissive.setHex(blink ? 0xff2a2a : 0x000000);
      horn.scale.setScalar(on ? 1 + 0.06 * Math.sin(t * 6) : 1);
    },
  };
}
/** Electroválvula de agua en un tramo de tubería (cuerpo de bronce y bobina). */
function fieldWaterValve() {
  const g = fieldStand(0.35);
  const pipe = cyl(0.03, 0.5, mat(0x3d6585, { metalness: 0.3 }), 14);
  pipe.rotation.z = Math.PI / 2;
  pipe.position.set(0, 0.45, 0.05);
  const bodyV = box(0.1, 0.07, 0.07, FM.brass);
  bodyV.position.set(0, 0.45, 0.05);
  const coil = cyl(0.03, 0.07, FM.dark, 16);
  coil.position.set(0, 0.52, 0.05);
  const led = statusLed(0.01, 0x39e46a);
  led.position.set(0.03, 0.54, 0.08);
  const flow = cyl(0.012, 0.18, new THREE.MeshBasicMaterial({ color: 0x55aef0, transparent: true, opacity: 0.8 }), 8);
  flow.position.set(0.25, 0.36, 0.05);
  g.add(pipe, bodyV, coil, led, flow);
  return {
    group: g,
    anchor: [0, 0.56, 0.0],
    update(o) {
      const open = !!o.open;
      setLed(led, open);
      flow.visible = open;
    },
  };
}
/** Presostato / termostato / instrumento genérico sobre un tramo de tubería. */
function fieldInstrument(d) {
  const g = fieldStand(0.4);
  const pipe = cyl(0.03, 0.4, mat(0x3d6585, { metalness: 0.3 }), 14);
  pipe.rotation.z = Math.PI / 2;
  pipe.position.set(0, 0.45, 0.05);
  const stem = cyl(0.01, 0.08, FM.galv, 8);
  stem.position.set(0, 0.52, 0.05);
  const head = box(0.1, 0.12, 0.07, d.type === "jwsim/pressure-switch" ? mat(0x2b2f35) : mat(0xe7ebef));
  head.position.set(0, 0.62, 0.05);
  const sc = screen(0.07, 0.03, { bg: "#0b1a10", fg: "#7dff9a", font: "bold 80px monospace" });
  sc.plane.position.set(0, 0.64, 0.0855);
  const led = statusLed(0.009);
  led.position.set(0.035, 0.585, 0.087);
  g.add(pipe, stem, head, sc.plane, led);
  const q = { "jwsim/pressure-switch": "presion", "jwsim/thermostat": "temperatura", "jwsim/chlorine-rs485": "cloro", "jwsim/pressure-rs485": "presion", "jwsim/pt100-rs485": "temp", "jwsim/ph-rs485": "ph" }[d.type];
  return {
    group: g,
    anchor: [0, 0.62, 0.0],
    hit: [head],
    update(o) {
      const v = o[q];
      sc.paint(v == null ? "---" : typeof v === "number" ? v.toFixed(v < 10 ? 2 : 1) : String(v));
      setLed(led, !!(o.closed ?? o.powered));
    },
  };
}
/** PC con JW Modbus Tool: laptop sobre una mesita; la pantalla muestra holding y bobinas. */
function fieldLaptop(_d, mode = "modbus") {
  const g = new THREE.Group();
  const top = box(0.6, 0.03, 0.4, mat(0xc9a77c, { roughness: 0.7 }));
  top.position.y = 0.72;
  g.add(top);
  for (const x of [-0.26, 0.26])
    for (const z of [-0.16, 0.16]) {
      const leg = box(0.03, 0.705, 0.03, FM.post);
      leg.position.set(x, 0.3525, z);
      g.add(leg);
    }
  const lap = new THREE.Group();
  lap.position.set(0, 0.735, 0.02);
  const base = box(0.34, 0.016, 0.23, mat(0x3a3f46, { metalness: 0.4, roughness: 0.4 }));
  base.position.y = 0.008;
  const keys = box(0.28, 0.002, 0.1, PM.black);
  keys.position.set(0, 0.017, 0.02);
  const lid = new THREE.Group();
  lid.position.set(0, 0.016, -0.11);
  lid.rotation.x = -0.25;
  const shell = box(0.34, 0.22, 0.01, mat(0x3a3f46, { metalness: 0.4, roughness: 0.4 }));
  shell.position.y = 0.11;
  // Pantalla: lienzo de varias líneas (título, holding y bobinas).
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 320;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.31, 0.194), new THREE.MeshBasicMaterial({ map: tex }));
  scr.position.set(0, 0.11, 0.0055);
  lid.add(shell, scr);
  lap.add(base, keys, lid);
  g.add(lap);
  let last = "";
  const paint = (o) => {
    if (mode === "serial") return paintSerial(o);
    const on = !!o.connected;
    const hs = Array.from({ length: 8 }, (_, k) => o[`h${k}`]);
    const cs = Array.from({ length: 8 }, (_, k) => !!o[`c${k}`]);
    const key = JSON.stringify([on, o.estado, hs, cs]);
    if (key === last) return;
    last = key;
    const x = c.getContext("2d");
    x.fillStyle = "#f4f6f8";
    x.fillRect(0, 0, 512, 320);
    x.fillStyle = "#1f8a46";
    x.fillRect(0, 0, 512, 44);
    x.fillStyle = "#ffffff";
    x.font = "bold 26px sans-serif";
    x.textBaseline = "middle";
    x.fillText("JW Modbus Tool", 14, 22);
    x.font = "20px sans-serif";
    x.textAlign = "right";
    x.fillText(String(o.estado ?? "sin conexión"), 498, 22);
    x.textAlign = "left";
    x.fillStyle = "#1e2226";
    x.font = "bold 22px monospace";
    hs.forEach((v, k) => {
      const cx = 14 + (k % 4) * 124;
      const cy = 76 + Math.floor(k / 4) * 50;
      x.fillStyle = "#5b6470";
      x.font = "16px monospace";
      x.fillText(`H${k + 1}`, cx, cy - 12);
      x.fillStyle = on ? "#1e2226" : "#9aa3ad";
      x.font = "bold 24px monospace";
      x.fillText(v == null ? "---" : String(v), cx, cy + 10);
    });
    cs.forEach((v, k) => {
      const cx = 30 + k * 60;
      x.beginPath();
      x.arc(cx, 250, 16, 0, Math.PI * 2);
      x.fillStyle = v ? "#2fd05a" : "#c9ced4";
      x.fill();
      x.fillStyle = "#5b6470";
      x.font = "15px monospace";
      x.textAlign = "center";
      x.fillText(`B${k + 1}`, cx, 290);
      x.textAlign = "left";
    });
    tex.needsUpdate = true;
  };
  // PC por USB: monitor serie del puerto COM.
  const paintSerial = (o) => {
    const key = String(o.com ?? "");
    if (key === last) return;
    last = key;
    const x = c.getContext("2d");
    x.fillStyle = "#1e2226";
    x.fillRect(0, 0, 512, 320);
    x.fillStyle = "#2b2f35";
    x.fillRect(0, 0, 512, 44);
    x.fillStyle = "#ffffff";
    x.font = "bold 24px sans-serif";
    x.textBaseline = "middle";
    x.fillText(`Monitor serie · ${key || "COM"}`, 14, 22);
    x.fillStyle = "#7dff9a";
    x.font = "20px monospace";
    ["115200 baudios", "> _"].forEach((l, i) => x.fillText(l, 14, 80 + i * 34));
    tex.needsUpdate = true;
  };
  paint({});
  return {
    group: g,
    anchor: [0, 0.72, -0.18],
    hit: [shell, base],
    update: paint,
  };
}
/** Fermentador: tanque de acero inoxidable con camisa, válvula y lectura de temperatura. */
function fieldFermenter() {
  const g = new THREE.Group();
  const steel = mat(0xd5dae0, { metalness: 0.45, roughness: 0.3 });
  for (const [x, z] of [[-0.22, -0.22], [0.22, -0.22], [-0.22, 0.22], [0.22, 0.22]]) {
    const leg = cyl(0.02, 0.4, steel, 10);
    leg.position.set(x, 0.2, z);
    g.add(leg);
  }
  const shell = cyl(0.34, 0.9, steel, 32);
  shell.position.y = 0.85;
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.34, 0.25, 32), steel);
  cone.rotation.x = Math.PI;
  cone.position.y = 0.275;
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.34, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2), steel);
  dome.position.y = 1.3;
  const jacket = cyl(0.348, 0.45, mat(0x9aa3ad, { metalness: 0.6, roughness: 0.4 }), 32);
  jacket.position.y = 0.75;
  const valve = box(0.08, 0.06, 0.06, FM.galv);
  valve.position.set(0, 0.13, 0);
  const head = box(0.14, 0.08, 0.03, mat(0xe7ebef));
  head.position.set(0, 1.05, 0.35);
  const sc = screen(0.12, 0.05, { bg: "#0b1a10", fg: "#7dff9a", font: "bold 80px monospace" });
  sc.plane.position.set(0, 1.05, 0.3655);
  const led = statusLed(0.012, 0x2f8be0);
  led.position.set(0.1, 0.13, 0.04);
  g.add(shell, cone, dome, jacket, valve, head, sc.plane, led);
  return {
    group: g,
    anchor: [0, 0.6, 0.0],
    hit: [shell],
    update(o) {
      const v = o.tMosto ?? o.tMasa;
      sc.paint(v == null ? "---" : `${Number(v).toFixed(1)}°C`);
      setLed(led, !!o.valvula);
    },
  };
}
/** Flotador colgado de su cable en una cámara (pozo) abierta. */
function fieldFloat() {
  const g = new THREE.Group();
  const sump = cyl(0.25, 0.5, mat(0x9aa0a6, { transparent: true, opacity: 0.35, depthWrite: false }), 24, true);
  sump.position.y = 0.25;
  const water = cyl(0.23, 0.3, mat(COL.water, { transparent: true, opacity: 0.7 }), 24);
  water.position.y = 0.15;
  const arm = box(0.4, 0.03, 0.03, FM.post);
  arm.position.set(0, 0.62, 0);
  const fl = new THREE.Mesh(new THREE.CapsuleGeometry(0.04, 0.08, 6, 12), mat(0xe7ebef));
  g.add(sump, water, arm, fl);
  return {
    group: g,
    anchor: [-0.2, 0.62, 0],
    hit: [fl, sump],
    update(o) {
      const up = !!o.up;
      fl.position.set(0.05, up ? 0.42 : 0.2, 0);
      fl.rotation.z = up ? 1.2 : 0.2;
      water.scale.y = up ? 2.2 : 1;
      water.position.y = up ? 0.33 : 0.15;
    },
  };
}
/** Electrobomba de campo (la de la sala de bombas) para un motor que mueve agua. */
function fieldPump(d) {
  const ep = electroPump(d.id, 0.36);
  const rotor = new THREE.Group();
  const hub = cyl(0.045, 0.06, PUMP.black, 16);
  hub.rotation.x = Math.PI / 2;
  const key = box(0.11, 0.018, 0.07, mat(0xffb020));
  rotor.add(hub, key);
  rotor.position.set(0, 0.36, -0.02);
  ep.group.add(rotor);
  return {
    group: ep.group,
    anchor: ep.gland,
    discharge: [0, ep.dischargeY, -0.16],
    update(o) {
      rotor.rotation.z += valOf(o.speed) * 0.6;
    },
  };
}
function buildField(d, role) {
  if (role === "pump") return fieldPump(d);
  const t = d.type;
  if (FIELD.motor.has(t)) return fieldMotor(d);
  if (t === "jwsim/limit-switch") return fieldLimit(d);
  if (t === "jwsim/sensor-inductive" || t === "jwsim/sensor-capacitive") return fieldProx(d);
  if (t === "jwsim/sensor-photoelectric") return fieldPhoto(d);
  if (t === "jwsim/buzzer") return fieldBuzzer(d);
  if (t === "jwsim/water-valve") return fieldWaterValve(d);
  if (t === "jwsim/float-switch") return fieldFloat(d);
  if (t === "jwsim/pc-modbus-tcp") return fieldLaptop(d);
  if (t === "jwsim/usb-pc") return fieldLaptop(d, "serial");
  if (t === "jwsim/fermentador") return fieldFermenter(d);
  return fieldInstrument(d);
}
/** Semáforo de poste para los pilotos rojo/ámbar/verde del ejercicio. */
function buildTrafficLight(ids) {
  const g = new THREE.Group();
  const post = cyl(0.04, 1.4, FM.post, 12);
  post.position.y = 0.7;
  const housing = box(0.3, 0.84, 0.22, mat(0x1d2126));
  housing.position.set(0, 1.85, 0);
  g.add(post, housing);
  const lenses = ids.map(({ id, hex }, i) => {
    const visor = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.12, 20, 1, true, 0, Math.PI), FM.dark);
    visor.rotation.x = Math.PI / 2;
    visor.rotation.y = Math.PI;
    visor.position.set(0, 2.12 - i * 0.27 + 0.03, 0.16);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.1, 24), new THREE.MeshStandardMaterial({ color: 0x2a2a2a, emissive: 0x000000 }));
    lens.position.set(0, 2.12 - i * 0.27, 0.111);
    g.add(visor, lens);
    return { id, lens, hex };
  });
  return {
    group: g,
    anchor: [0, 0.3, -0.05],
    lenses,
    update() {
      for (const l of lenses) {
        const on = !!outOf(l.id).lit;
        l.lens.material.color.setHex(on ? l.hex : 0x2a2a2a);
        l.lens.material.emissive.setHex(on ? l.hex : 0x000000);
      }
    },
  };
}

/**
 * Junta en una sola malla por material las piezas fijas de un conjunto (el
 * tablero tiene cientos: tornillos, cables, borneras…). Menos llamadas de
 * dibujo y la vista sigue fluida en equipos modestos. `skip`: objetos que se
 * mueven, cambian de color o se pueden clicar (se dejan con todo su
 * subárbol); `keepMat`: materiales que cambian en vivo (no se mezclan con
 * otros aunque se vean iguales).
 */
/**
 * Marca un objeto como «aquí está el equipo id» para enfocarlo desde el árbol
 * de componentes aunque lo dibuje otra planta. Lleva una caja invisible con su
 * tamaño (capa 31: no la toca el puntero) porque bakeStatic puede fundir sus
 * mallas en las del conjunto y dejar el grupo vacío.
 */
function focusTag(obj, id) {
  if (!obj || !id) return obj;
  obj.userData.focusId = id;
  focusProxy(obj);
  return obj;
}
function focusProxy(obj, size = null) {
  if (obj.userData.focusProxy) return;
  obj.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(obj.matrixWorld).invert();
  const bb = new THREE.Box3();
  if (size) bb.setFromCenterAndSize(new THREE.Vector3(), new THREE.Vector3(...size));
  else
    obj.traverse((o) => {
      if (!o.isMesh || o.material?.visible === false || o.userData?.isLabel) return;
      o.geometry.computeBoundingBox?.();
      if (o.geometry.boundingBox) bb.union(o.geometry.boundingBox.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld)));
    });
  if (bb.isEmpty()) return;
  const sz = bb.getSize(new THREE.Vector3());
  const px = new THREE.Mesh(new THREE.BoxGeometry(Math.max(sz.x, 0.01), Math.max(sz.y, 0.01), Math.max(sz.z, 0.01)), new THREE.MeshBasicMaterial({ visible: false }));
  bb.getCenter(px.position);
  px.visible = false;
  px.layers.set(31);
  px.userData.isFocusProxy = true;
  obj.add(px);
  obj.userData.focusProxy = px;
}
function bakeStatic(root, skip = [], keepMat = new Set()) {
  root.updateMatrixWorld(true);
  // Equipos del tablero y marcados con focusTag: conservan su caja para enfocarlos.
  root.traverse((o) => {
    if (o.userData?.panelDev || o.userData?.doorDev || o.userData?.focusId) focusProxy(o);
  });
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const skipSet = new Set();
  for (const o of skip) o?.traverse?.((q) => skipSet.add(q));
  const groups = new Map();
  root.traverse((o) => {
    if (!o.isMesh || skipSet.has(o) || Array.isArray(o.material) || !o.visible) return;
    const g = o.geometry;
    if (!g.index || !g.attributes.position || !g.attributes.normal || !g.attributes.uv) return;
    const m = o.material;
    const key = m.map || keepMat.has(m) ? m.uuid : [m.type, m.color?.getHex(), m.emissive?.getHex(), m.roughness, m.metalness, m.transparent, m.opacity, m.side, m.depthWrite, m.alphaTest].join("|");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(o);
  });
  const mtx = new THREE.Matrix4();
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    let nv = 0;
    let ni = 0;
    for (const o of list) {
      nv += o.geometry.attributes.position.count;
      ni += o.geometry.index.count;
    }
    const pos = new Float32Array(nv * 3);
    const nor = new Float32Array(nv * 3);
    const uv = new Float32Array(nv * 2);
    const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
    let v0 = 0;
    let i0 = 0;
    const nm = new THREE.Matrix3();
    const p = new THREE.Vector3();
    for (const o of list) {
      const g = o.geometry;
      mtx.multiplyMatrices(inv, o.matrixWorld);
      nm.getNormalMatrix(mtx);
      const P = g.attributes.position;
      const N = g.attributes.normal;
      const U = g.attributes.uv;
      for (let i = 0; i < P.count; i++) {
        p.fromBufferAttribute(P, i).applyMatrix4(mtx);
        pos.set([p.x, p.y, p.z], (v0 + i) * 3);
        p.fromBufferAttribute(N, i).applyMatrix3(nm).normalize();
        nor.set([p.x, p.y, p.z], (v0 + i) * 3);
        uv.set([U.getX(i), U.getY(i)], (v0 + i) * 2);
      }
      const I = g.index;
      for (let i = 0; i < I.count; i++) idx[i0 + i] = I.getX(i) + v0;
      v0 += P.count;
      i0 += I.count;
      o.parent.remove(o);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
    geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeBoundingSphere();
    root.add(new THREE.Mesh(geo, list[0].material));
  }
}

/**
 * Tablero eléctrico con la puerta abierta: en la placa de montaje los equipos
 * de la escena sobre dos rieles DIN, canaletas ranuradas con tapa, cables de
 * cada equipo a la canaleta y borneras al pie; en la puerta (con bisagras,
 * burlete y manija) los pilotos, selectores y pulsadores. Frente hacia +z,
 * origen en el centro de la base del soporte.
 */
/**
 * Tablero del proyecto. Con `bench` es un banco de trabajo (prácticas del
 * curso): mesa con un tablero didáctico vertical, el riel arriba y los mandos
 * y pilotos al frente, a la vista y al alcance.
 */
// Zona de clic de los bornes banana del laboratorio (no se dibuja) y su aro de
// resalte: naranja bajo el mouse (como los equipos), celeste el elegido.
const JACK_HIT_MAT = new THREE.MeshBasicMaterial({ visible: false });
const JACK_HALO = {
  hover: new THREE.MeshBasicMaterial({ color: 0xff5a1f, depthTest: false, transparent: true, opacity: 0.95 }),
  from: new THREE.MeshBasicMaterial({ color: 0x00d9ff, depthTest: false, transparent: true, opacity: 0.95 }),
  link: new THREE.MeshBasicMaterial({ color: 0x00d9ff, depthTest: false, transparent: true, opacity: 0.2 }),
};
/**
 * Controlador montado en la tapa (variante del JWPLC Basic que declara una
 * placa externa, parámetro «Controlador»): lámina de 160 × 130 mm con la
 * ventana de la GLCD 128×64 (77,8 × 48 mm). La imagen real de cada frente es
 * privada: solo se usa en modo desarrollador, si la placa externa la trae
 * (placa.json "controladores" … "tapa": "….png", 1024 × 832 con la ventana
 * transparente); si no, se dibuja un frente genérico. Sin firmware, la GLCD
 * muestra el estado de las salidas Q1…Q4.
 */
const LAUNDRY = { w: 0.16, h: 0.13, win: { w: 0.0778, h: 0.048, y: 0.0191 } };
/**
 * Bornes 3D de una variante del controlador (placa externa privada,
 * placa.json "controladores" … "bornes3d"): se piden una vez por nombre y,
 * al llegar, la planta se vuelve a armar.
 */
const CTRL3D = new Map();
function bornes3dDe(nombre) {
  if (!nombre || !window.jwsim?.sceneBornes3d) return null;
  if (CTRL3D.has(nombre)) return CTRL3D.get(nombre) || null;
  CTRL3D.set(nombre, null);
  window.jwsim
    .sceneBornes3d(nombre)
    .then((b) => {
      if (!b) return;
      CTRL3D.set(nombre, b);
      V.sig = null;
      if (V.visible) window.Jwsim3D?.show(true);
    })
    .catch(() => {});
  return null;
}
/**
 * Regletas enchufables (verde, paso de la ficha) en el canto del cuerpo del
 * controlador de la tapa. Devuelve { borne: [x, y, z, arriba, sale] } en
 * coordenadas del frente (x a la derecha visto desde afuera, y arriba, z
 * hacia afuera de la puerta).
 */
function laundryBornes(g, b3) {
  const { w, h } = LAUNDRY;
  const hb = (h - 0.02) / 2;
  const wb = (w - 0.02) / 2;
  const SAL = 0.011; // lo que sobresale el bloque del cuerpo
  const PROF = 0.014; // fondo del bloque
  // Pegado a la tapa trasera del cuerpo: los tornillos se ven y se aprietan
  // desde adentro del tablero.
  const zc = -0.05 + PROF / 2 + 0.002;
  const verde = mat(0x2f9e57, { roughness: 0.55 });
  const tornillo = mat(0xc9ced4, { metalness: 0.6, roughness: 0.35 });
  const hueco = mat(0x16301f, { roughness: 0.9 });
  const terms = {};
  for (const r of b3.regletas ?? []) {
    const n = r.bornes.length;
    const paso = r.paso_mm / 1000;
    const horiz = r.lado === "arriba" || r.lado === "abajo";
    const sg = r.lado === "arriba" || r.lado === "derecha" ? 1 : -1;
    // Centro del primer tornillo, a lo largo del canto.
    const a0 = horiz ? -w / 2 + r.desde_mm / 1000 : h / 2 - r.desde_mm / 1000;
    const dirA = horiz ? 1 : -1;
    const largo = n * paso;
    const mid = a0 + dirA * (largo - paso) / 2;
    const borde = horiz ? hb : wb;
    const blk = box(horiz ? largo : SAL + 0.004, horiz ? SAL + 0.004 : largo, PROF, verde);
    if (horiz) blk.position.set(mid, sg * (borde + SAL / 2 - 0.002), zc);
    else blk.position.set(sg * (borde + SAL / 2 - 0.002), mid, zc);
    g.add(blk);
    r.bornes.forEach((tid, i) => {
      const a = a0 + dirA * i * paso;
      // Tornillo hacia atrás (se aprieta desde adentro del tablero) y la
      // entrada del cable hacia afuera del canto.
      const sc = cyl(paso * 0.32, 0.0015, tornillo, 12);
      sc.rotation.x = Math.PI / 2;
      const ent = box(horiz ? paso * 0.6 : 0.0006, horiz ? 0.0006 : paso * 0.6, PROF * 0.45, hueco);
      const pe = borde + SAL - 0.0017;
      if (horiz) {
        sc.position.set(a, sg * (borde + SAL / 2 - 0.002), zc - PROF / 2 - 0.0007);
        ent.position.set(a, sg * pe, zc + 0.001);
      } else {
        sc.position.set(sg * (borde + SAL / 2 - 0.002), a, zc - PROF / 2 - 0.0007);
        ent.position.set(sg * pe, a, zc + 0.001);
      }
      g.add(sc, ent);
      if (!tid) return;
      const pos = horiz ? [a, sg * (borde + SAL), zc + 0.001] : [sg * (borde + SAL), a, zc + 0.001];
      const sale = horiz ? [0, sg, 0] : [sg, 0, 0];
      terms[tid] = [...pos, horiz ? sg > 0 : a >= 0, sale];
    });
  }
  return terms;
}
const laundryMaskTex = new Map();
/** Frente genérico (lienzo 1024 × 832, la ventana queda transparente). */
function laundryGenericMask() {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 832;
  const g2 = c.getContext("2d");
  const rr = (x, y, w, h, r) => {
    g2.beginPath();
    g2.roundRect(x, y, w, h, r);
    g2.fill();
  };
  g2.fillStyle = "#7a7d80";
  rr(0, 0, 1024, 832, 40);
  g2.clearRect(263, 140, 498, 307);
  g2.fillStyle = "#5c5f63";
  for (const [x, y] of [[202, 502], [202, 643], [342, 573], [464, 573], [586, 573], [726, 502], [726, 643]]) rr(x, y, 96, 96, 10);
  return new THREE.CanvasTexture(c);
}
function laundryMaskTexture(nombre) {
  const key = String(nombre ?? "");
  if (laundryMaskTex.has(key)) return laundryMaskTex.get(key);
  const tex = laundryGenericMask();
  tex.colorSpace = THREE.SRGBColorSpace;
  laundryMaskTex.set(key, tex);
  const local = key ? window.jwsim?.sceneFrenteLocal?.(key) : null;
  local?.then?.((url) => {
    if (!url) return;
    const img = new Image();
    img.onload = () => {
      tex.image = img;
      tex.needsUpdate = true;
    };
    img.src = url;
  });
  return tex;
}
function laundryFront(d, { firmware = false } = {}) {
  const g = new THREE.Group();
  const { w, h, win } = LAUNDRY;
  // Carcasa detrás de la máscara (gris como la lámina, sin aristas negras).
  const shell = box(w - 0.003, h - 0.003, 0.012, mat(0x6b6b6b, { roughness: 0.6 }));
  shell.position.z = 0.012;
  g.add(shell);
  const mask = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshStandardMaterial({ map: laundryMaskTexture(d.params?.frente), transparent: true, alphaTest: 0.5, roughness: 0.5, metalness: 0 }),
  );
  mask.position.z = 0.0185;
  g.add(mask);
  // Ventana: marco negro del módulo GLCD y su área visible (≈ 72 × 40 mm).
  const frame = box(win.w, win.h, 0.001, mat(0x111316, { roughness: 0.4 }));
  frame.position.set(0, win.y, 0.0178);
  g.add(frame);
  // GLCD 128×64 (ST7920): un texel por píxel, sin suavizado, con los colores
  // del modelo del Sim (sim/models/st7920: encendido 0x10A2 sobre 0x8E62).
  const ON = [16, 20, 16];
  const OFF = [140, 206, 16];
  const glass = box(0.072, 0.04, 0.0004, new THREE.MeshBasicMaterial({ color: new THREE.Color(`rgb(${OFF})`) }));
  glass.position.set(0, win.y, 0.0184);
  g.add(glass);
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 64;
  const g2 = c.getContext("2d", { willReadFrequently: true });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  // Área de puntos: 128 × 64 px a 0,52 mm.
  const lcd = new THREE.Mesh(new THREE.PlaneGeometry(0.0666, 0.0333), new THREE.MeshBasicMaterial({ map: tex }));
  lcd.position.set(0, win.y, 0.0187);
  g.add(lcd);
  // Con firmware (placa externa): la GLCD es la pantalla de la app (lienzo
  // #tft de 320 × 170, la GLCD al doble y centrada: recorte 32 21 256 128).
  const appTft = firmware ? document.getElementById("tft") : null;
  if (appTft) {
    const t = new THREE.CanvasTexture(appTft);
    t.colorSpace = THREE.SRGBColorSpace;
    t.magFilter = THREE.NearestFilter;
    t.minFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    t.repeat.set(256 / 320, 128 / 170);
    t.offset.set(32 / 320, 1 - (21 + 128) / 170);
    lcd.material.map = t;
    const body = box(w - 0.02, h - 0.02, 0.05, mat(0x22262b));
    body.position.z = -0.025;
    g.add(body);
    // El borde visible del vidrio (fuera del área de puntos) es del mismo
    // tono que el fondo de la pantalla, apenas más claro (como la GLCD real).
    const ctx = (() => {
      try {
        return appTft.getContext("2d", { willReadFrequently: true });
      } catch {
        return null;
      }
    })();
    let cuadro = 0;
    const borde = () => {
      const px = ctx?.getImageData(286, 147, 1, 1).data; // esquina inferior derecha de la GLCD
      if (!px || px[3] === 0) return;
      const claro = (v) => Math.round(v + (255 - v) * 0.18);
      glass.material.color.setRGB(claro(px[0]) / 255, claro(px[1]) / 255, claro(px[2]) / 255, THREE.SRGBColorSpace);
    };
    glass.material.color.set(0x2f5fe8);
    borde();
    return {
      group: g,
      update: () => {
        t.needsUpdate = true;
        if (++cuadro % 30 === 0) borde();
      },
      live: true,
    };
  }
  let last = null;
  const paint = (o) => {
    const q = [1, 2, 3, 4].map((k) => !!o?.[`q${k}`]);
    const key = q.join();
    if (key === last) return;
    last = key;
    g2.clearRect(0, 0, 128, 64);
    g2.fillStyle = "#000";
    g2.font = "bold 11px monospace";
    g2.textAlign = "center";
    g2.textBaseline = "top";
    g2.fillText(String(d.params?.frente ?? "Controlador"), 64, 3);
    g2.fillRect(4, 17, 120, 1);
    g2.font = "10px monospace";
    q.forEach((on, k) => {
      const x = 16 + k * 32;
      g2.fillText(`Q${k + 1}`, x, 24);
      g2.strokeStyle = "#000";
      g2.lineWidth = 1;
      g2.strokeRect(x - 5.5, 40.5, 11, 11);
      if (on) g2.fillRect(x - 4, 42, 8, 8);
    });
    // 1 bit por píxel, como la GDRAM: umbral y colores del panel.
    const im = g2.getImageData(0, 0, 128, 64);
    const px = im.data;
    for (let i = 0; i < px.length; i += 4) {
      const [r, gg, bb] = px[i + 3] > 110 ? ON : OFF;
      px[i] = r;
      px[i + 1] = gg;
      px[i + 2] = bb;
      px[i + 3] = 255;
    }
    g2.putImageData(im, 0, 0);
    tex.needsUpdate = true;
  };
  paint(null);
  // Cuerpo detrás de la tapa (la tarjeta), por donde llegan los cables.
  const body = box(w - 0.02, h - 0.02, 0.05, mat(0x22262b));
  body.position.z = -0.025;
  g.add(body);
  return { group: g, update: paint, live: true };
}

/** Gabinete mural de medida comercial (hasta 80 cm de alto) elegido en «Armar el tablero». */
function compactPanel(spec, bench = false, kit = null) {
  const pl = bench || kit ? null : spec?.plant3d?.panel;
  return Array.isArray(pl?.size) && q25(Number(pl.size[1])) <= 0.8;
}
function buildPanel(spec, { bench = false, kit = null } = {}) {
  const COMPACT0 = compactPanel(spec, bench, kit);
  if (COMPACT0) loadLib();
  const g = new THREE.Group();
  const base = (t) => t.split("/").pop();
  const devs = spec.devices ?? [];
  const of = (...types) => devs.filter((d) => types.includes(base(d.type)));
  const devOfType = (id) => devs.find((d) => d.id === id)?.type ?? "";
  const mounted = new Set(devs.filter((d) => d.mount).map((d) => d.mount));
  const lift = devs.some((d) => d.type === "jwsim/lift");
  // Controlador de frente (JWPLC Laundry y componentes «jwplc-laundry…»): va en la tapa.
  // Variante de controlador (parámetro «Controlador» distinto del Basic): va en la tapa.
  const laundryPlc = (d) => base(d.type) === "jwplc-basic" && !!d.params?.frente && d.params.frente !== "JWPLC Basic v2.0";
  const frontCtl = devs.filter((d) => /^jwplc-laundry/.test(base(d.type)) || laundryPlc(d));
  const door = [...frontCtl, ...of("lamp", "pushbutton-lit", "selector-2", "selector-3", "selector-key", "pushbutton-no", "pushbutton-nc", "pushbutton-nono", "pushbutton-nonc", "pushbutton-latch", "emergency-stop", ...(bench || COMPACT0 ? ["buzzer"] : [])).filter((d) => !(lift && callFloor(d) != null))];
  // Banco: los mandos van en filas de hasta 8 al frente del tablero didáctico.
  const benchCols = Math.max(1, Math.min(8, door.length));
  const benchRows = Math.max(1, Math.ceil(door.length / benchCols));
  // Modelos por fila (arriba: entrada y control; abajo: potencia).
  const vfds = [];
  const plcs = [];
  const contactors = [];
  const mods = []; // equipos del riel con indicadores vivos (pantallas, LED)
  // Mandos del riel que se accionan con clic (palancas, teclas): { mesh, id, act }.
  const railHits = [];
  const keysOf = (m, id) => {
    for (const [mesh, act] of m.keys ?? []) railHits.push({ mesh, id, act });
  };
  // Bornes de cada equipo que el cableado usa (para pedirlos a la ficha).
  const tidsOf = (id) => [...new Set((spec.wiring ?? []).flatMap((w) => [w.from, w.to]).filter((e) => typeof e === "string" && e.startsWith(`${id}.`)).map((e) => e.slice(id.length + 1)))];
  const libUsed = []; // piezas de la biblioteca en este tablero: { id, pieza, pendientes }
  // Equipo con ficha en la biblioteca JW Panel (solo en el gabinete mural):
  // modelo, medidas y bornes de la ficha; null si no hay y va el genérico.
  const makeLib = (d) => {
    if (!COMPACT0 || !LIB.ready) return null;
    const t = base(d.type);
    const ficha = piezaPara({ ...d, conTermico: mounted.has(d.id) }, LIB.piezas);
    if (!ficha || t === "timer-cyclic") return null;
    const corte = t === "power-230vac" || t === "breaker" || t === "rcd" || t === "motor-protector";
    const rotulo = t === "breaker" ? `${d.params?.curve ?? "C"}${d.params?.In ?? 6}` : t === "motor-protector" ? (d.params?.ajuste != null ? `${d.params.ajuste} A` : String(d.params?.range ?? "")) : "";
    const m = libModel(d, ficha, tidsOf(d.id), { testigo: t !== "breaker" && t !== "power-230vac", rotulo });
    if (!m) return null;
    libUsed.push({ id: d.id, pieza: ficha.id, pendientes: m.pendientes, nodos: Object.keys(m.nodos) });
    // Contacto auxiliar lateral del guardamotor (13-14, 21-22) si se cablea:
    // la pieza de la biblioteca montada a su lado, como en el tablero real.
    const auxTids = t === "motor-protector" ? tidsOf(d.id).filter((k) => /^(13|14|21|22)$/.test(k)) : [];
    const auxF = auxTids.length ? LIB.piezas.find((f) => f.montaje?.tipo === "lateral" && f.montaje?.anfitrion === ficha.id && f.modelo?.glb) : null;
    const am = auxF ? libModel(d, auxF, auxTids) : null;
    if (am) {
      const aw = am.w;
      const izq = auxF.montaje.lado !== "derecho";
      for (const ch of m.group.children) ch.position.x += izq ? aw / 2 : -aw / 2;
      for (const tm of Object.values(m.terms)) tm[0] += izq ? aw / 2 : -aw / 2;
      am.group.position.x = izq ? -m.w / 2 : m.w / 2;
      m.group.add(am.group);
      for (const [k, tm] of Object.entries(am.terms)) m.terms[k] = [tm[0] + am.group.position.x, ...tm.slice(1)];
      m.w += aw;
      m.aux = auxF.id;
      m.auxMallas = am.meshes ?? [];
      libUsed.push({ id: `${d.id}+aux`, pieza: auxF.id, pendientes: am.pendientes, de: d.id });
    }
    if (corte) {
      // Palanca arriba = cerrado; testigo como la ventanita IEC (rojo = cerrado, verde = abierto).
      let state = null;
      m.update = (o) => {
        const k = o?.on !== false ? "I" : o?.tripped ? "T" : "O";
        if (k === state) return;
        // Chasquido al cerrar o abrir (no al cargar la escena).
        if (state !== null && (k === "I") !== (state === "I")) window.JwsimSound?.click("breaker", k === "I");
        state = k;
        m.maneta(k === "I");
        m.testigo(k === "I" ? 0xd8282d : k === "T" ? 0xf2cf1d : 0x2fae4f);
      };
      m.update({ on: true });
      state = null; // el primer estado de la simulación no suena
      // Pulsadores de la ficha con su propia zona de clic: TEST (diferencial y
      // guardamotor) y marcha/paro del guardamotor de pulsadores (fijan I u O).
      const propias = new Set();
      // Zona de clic invisible, algo más grande que la pieza, para mandos
      // chicos (TEST, perilla): se mueve con el nodo y no se resalta.
      const zona = (n, min = 0.008) => {
        const bb = new THREE.Box3();
        n.traverse((o) => {
          if (!o.isMesh) return;
          o.geometry.computeBoundingBox();
          const mm = new THREE.Matrix4();
          for (let q = o; q && q !== n; q = q.parent) mm.premultiply(q.matrix);
          bb.union(o.geometry.boundingBox.clone().applyMatrix4(mm));
        });
        if (bb.isEmpty()) return null;
        const sz = bb.getSize(new THREE.Vector3()), c = bb.getCenter(new THREE.Vector3());
        const z = new THREE.Mesh(new THREE.BoxGeometry(Math.max(min, sz.x * 1.5), Math.max(min, sz.y * 1.5), sz.z + 0.001), new THREE.MeshBasicMaterial({ visible: false }));
        z.position.copy(c).add(new THREE.Vector3(0, 0, 0.0005));
        z.userData.zonaClic = true;
        n.add(z);
        return z;
      };
      const boton = (nombre, act, valor) => {
        const n = m.nodos[nombre];
        if (!n) return null;
        for (const ms of m.mallasDe(n)) {
          railHits.push({ mesh: ms, id: d.id, act, parte: nombre, ...(valor != null ? { valor } : {}) });
          propias.add(ms);
        }
        const zb = nombre === "boton_test" ? zona(n, 0.007) : null;
        if (zb) railHits.push({ mesh: zb, id: d.id, act, parte: nombre, zona: true });
        const pm = (ficha.partes_moviles ?? []).find((q) => q.nodo === nombre);
        const rec = (Number(pm?.recorrido_mm) || 1.5) / 1000;
        return { n, z0: n.position.z, act, valor, rec };
      };
      // Perilla de ajuste del guardamotor: gira con el ajuste dentro del rango.
      const pa = t === "motor-protector" ? m.nodos.perilla_ajuste : null;
      const pq = pa && (ficha.partes_moviles ?? []).find((q) => q.nodo === "perilla_ajuste");
      let girar = null;
      if (pa && pq) {
        const [lo, hi] = String(d.params?.range ?? "").replace(/,/g, ".").match(/[\d.]+/g)?.map(Number) ?? [];
        const aj = Number(String(d.params?.ajuste ?? "").replace(",", "."));
        const f = lo < hi && Number.isFinite(aj) ? Math.min(1, Math.max(0, (aj - lo) / (hi - lo))) : 0.5;
        // Clic en la perilla: sube el ajuste un paso del rango (al máximo vuelve al mínimo).
        for (const ms of m.mallasDe(pa)) {
          railHits.push({ mesh: ms, id: d.id, act: "ajuste", parte: "perilla_ajuste" });
          propias.add(ms);
        }
        const zp = zona(pa, 0.01);
        if (zp) railHits.push({ mesh: zp, id: d.id, act: "ajuste", parte: "perilla_ajuste", zona: true });
        // Como todo dial: el mínimo a la izquierda y sube en sentido horario
        // visto de frente (el giro positivo en Z es antihorario), sea cual sea
        // el signo con que la ficha nombre sus extremos.
        const ex = [Number(pq.angulos_deg?.minimo ?? -60), Number(pq.angulos_deg?.maximo ?? 60)];
        const a0 = Math.max(...ex), a1 = Math.min(...ex);
        const ejeP = pq.eje === "x" ? "x" : pq.eje === "y" ? "y" : "z";
        girar = (fr) => (pa.rotation[ejeP] = ((a0 + (a1 - a0) * Math.min(1, Math.max(0, fr))) * Math.PI) / 180);
        girar(f);
      }
      // El dial y su rótulo siguen al ajuste de la simulación.
      let ajVisto = null;
      const updAj = m.update;
      m.update = (o) => {
        updAj(o);
        if (o?.ajuste == null || o.ajuste === ajVisto) return;
        ajVisto = o.ajuste;
        girar?.(Number(o.ajusteRel));
        m.rotulo(`${Number(Number(o.ajuste).toFixed(2))} A`);
      };
      const botones = [boton("boton_test", "test"), boton("boton_marcha", t === "motor-protector" ? "knob" : "lever", true), boton("boton_paro", t === "motor-protector" ? "knob" : "lever", false)].filter(Boolean);
      if (botones.length) {
        const upd = m.update;
        let cerrado = null;
        let paroHasta = 0;
        m.update = (o) => {
          upd(o);
          const ahora = performance.now();
          const c = o?.on !== false;
          // Al abrir, el pulsador de paro se ve hundido un instante.
          if (cerrado === true && !c) paroHasta = ahora + 250;
          cerrado = c;
          for (const b of botones) {
            // TEST: hundido mientras se aprieta. Marcha (verde): hundido con
            // el guardamotor cerrado (así muestra su estado). Paro: un instante.
            const on = b.valor == null ? !!window.JwsimScene?.actionState?.(d.id, b.act) : b.valor ? c : ahora < paroHasta;
            b.n.position.z = b.z0 - (on ? b.rec : 0);
          }
        };
      }
      mods.push({ id: d.id, update: m.update, live: m.live });
      // Cuerpo (y el contacto auxiliar montado al costado): todo el equipo.
      const etq = t === "motor-protector" && botones.length ? "guardamotor (clic: marcha/paro)" : undefined;
      for (const part of [...m.parts, ...(m.auxMallas ?? [])]) if (!propias.has(part)) railHits.push({ mesh: part, id: d.id, act: t === "motor-protector" ? "knob" : "lever", ...(etq ? { etq } : {}) });
    } else if (t === "contactor") {
      // Mismo indicador que el contactor genérico: el testigo se enciende al
      // cerrar y la armadura de la ficha (nodo «armadura») se hunde.
      const nada = new THREE.Object3D();
      const arm = m.nodos.armadura ?? null;
      const pm = (ficha.partes_moviles ?? []).find((q) => q.nodo === "armadura");
      const rec = (Number(pm?.recorrido_mm) || 3) / 1000;
      contactors.push({ id: d.id, win: m.luz, sign: { paint() {}, plane: nada }, slider: arm ?? new THREE.Object3D(), z0: arm?.position.z ?? 0, on: null, lib: true, rec, apagado: ficha.testigo_sim?.apagado_hex });
      for (const part of m.parts) railHits.push({ mesh: part, id: d.id, act: "push" });
    } else if (t === "relay") {
      // Relé de interfaz: el testigo se enciende con el relé atraído.
      contactors.push({ id: d.id, win: m.luz, sign: { paint() {}, plane: new THREE.Object3D() }, slider: new THREE.Object3D(), z0: 0, on: null, lib: true, rec: 0 });
    } else if (t === "power-24vdc") {
      m.update = (o) => m.testigo(o?.on === false ? 0x3a4048 : 0x2fd05a, o?.on === false ? 0x000000 : 0x1f8a46);
      m.update({});
      mods.push({ id: d.id, update: m.update, live: m.live });
    }
    return m;
  };
  const make = (d) => {
    const t = base(d.type);
    const lm = makeLib(d);
    if (lm) return lm;
    if (t === "power-3ph" || t === "breaker" || t === "power-230vac" || t === "motor-protector" || t === "rcd") {
      const poles = t === "power-230vac" || t === "rcd" ? 2 : t === "breaker" ? Number(String(d.params?.poles ?? "1").replace(/\D/g, "") || 1) : 3;
      const label = t === "power-3ph" ? "3×380" : t === "power-230vac" ? "230 V" : t === "motor-protector" ? "QM" : t === "rcd" ? `ID ${d.params?.idn ?? 30}mA` : `${d.params?.curve ?? "C"}${d.params?.In ?? 6}`;
      const m = t === "motor-protector" ? dinMotorProtector(label, qmAjuste(d.params)) : dinBreaker(poles, label, { test: t === "rcd" });
      keysOf(m, d.id);
      // La palanca sigue al estado (baja si dispara) y se acciona con clic:
      // red 230 VAC y trifásica (interruptor general), termomagnético y guardamotor.
      mods.push({ id: d.id, update: m.update, live: m.live });
      const act = t === "motor-protector" ? "knob" : "lever";
      for (const part of m.parts ?? m.levers) railHits.push({ mesh: part, id: d.id, act });
      return m;
    }
    if (t === "power-24vdc") {
      const m = dinPsu();
      mods.push({ id: d.id, update: m.update, live: m.live });
      return m;
    }
    if (t === "jwplc-basic") {
      const m = plcBasic();
      plcs.push({ id: d.id, paint: m.screen?.paint, leds: m.leds ?? [], tft: m.tft, tftMesh: m.tftMesh });
      // Botonera de la placa: cada tecla es su señal BTN_* (se mantiene mientras se aprieta).
      for (const k of m.keys ?? []) railHits.push({ mesh: k.mesh, id: k.sig, key: k.sig });
      return m;
    }
    if (t === "vfd-el") {
      const m = vfdModel();
      vfds.push({ id: d.id, paint: m.screen.paint, led: m.led, plane: m.screen.plane });
      keysOf(m, d.id);
      return m;
    }
    if (["ammeter", "voltmeter", "energy-meter", "signal-source", "potentiometer", "usb-rs485"].includes(t)) {
      const m = dinMeter(t);
      mods.push({ id: d.id, update: m.update, live: m.live });
      return m;
    }
    if (t === "feedthrough") {
      const m = COMPACT0 && LIB.ready ? libFeedthrough(d) : null;
      if (m) libUsed.push({ id: d.id, pieza: m.lib, pendientes: m.pendientes });
      return m ?? feedthroughModel(d.params ?? {});
    }
    if (t === "transformer" || t === "igniter") {
      const m = t === "transformer" ? transformerModel(d.params ?? {}) : igniterModel(d.params ?? {});
      mods.push({ id: d.id, update: m.update, live: m.live });
      return m;
    }
    if (t === "overload-relay") {
      const m = dinOverload();
      keysOf(m, d.id);
      return m;
    }
    if (t === "temp-controller" || t === "remote-io" || t === "remote-io-tcp") {
      const m = t === "temp-controller" ? tempCtrlModel() : remoteIoModel(t === "remote-io-tcp");
      mods.push({ id: d.id, update: m.update, live: m.live });
      return m;
    }
    if (t === "contactor") {
      const m = dinContactor(mounted.has(d.id), String(d.params?.coil ?? "24VDC"));
      contactors.push({ id: d.id, ...m.ind });
      keysOf(m, d.id);
      return m;
    }
    if (t === "timer-cyclic") {
      // Con biblioteca: modelo de la ficha si trae las perillas como nodos
      // móviles; si no, el cuerpo del Sim con los bornes de la ficha.
      const ficha = COMPACT0 && LIB.ready ? piezaPara(d, LIB.piezas) : null;
      const ml = ficha ? libTimerCyclic(d, ficha, tidsOf(d.id), d.params ?? {}) : null;
      const m = ml ?? dinTimerCyclic(d.params ?? {});
      if (ficha) {
        if (!ml) m.terms = libTerms(d, ficha, tidsOf(d.id));
        m.lib = ficha.id;
        libUsed.push({ id: d.id, pieza: ficha.id, pendientes: pendientesDe(ficha), ...(ml ? {} : { soloBornes: true }) });
      }
      mods.push({ id: d.id, update: m.update, live: m.live });
      keysOf(m, d.id);
      return m;
    }
    return dinRelay();
  };
  // Gabinete mural de medida comercial: los equipos que en 3D se dibujan más
  // grandes para verlos bien (interruptores, contactores, fuente) van a su
  // medida real (ancho × alto en mm), para que lo que entra en el Sim entre en
  // el gabinete de verdad.
  const REAL = { "power-230vac": () => [0.036, 0.085], breaker: (d) => [0.018 * (parseInt(String(d.params?.poles ?? "1"), 10) || 1), 0.085], rcd: () => [0.036, 0.085], contactor: () => [0.045, 0.075], "power-24vdc": (d) => [d.params?.model === "MDR-20" ? 0.0225 : 0.0525, 0.09],
    // JWPLC Basic: cuerpo de 110 × 111 mm; con las borneras, 116 × 137 mm.
    "jwplc-basic": () => [0.116, 0.137] };
  const realSize = (m, d) => {
    const f = COMPACT0 && REAL[base(d.type)];
    if (!f || !m.w || !m.h || m.lib) return m; // con ficha de la biblioteca ya está a su medida
    const [rw, rh] = f(d);
    const kx = rw / m.w;
    const ky = rh / m.h;
    m.group.scale.set(kx, ky, 1);
    m.w = rw;
    m.h = rh;
    if (m.up) m.up *= ky;
    if (m.down) m.down *= ky;
    if (m.top) m.top = m.top.map((x) => x * kx);
    if (m.bottom) m.bottom = m.bottom.map((x) => x * kx);
    // Bornes propios del modelo (los del JWPLC Basic): a la nueva escala.
    for (const t of Object.values(m.terms ?? {})) {
      t[0] *= kx;
      t[1] *= ky;
    }
    return m;
  };
  const withId = (d) => Object.assign(realSize(make(d), d), { id: d.id });
  // Con un JWPLC Laundry en la tapa, el JWPLC Basic de la escena (sin cables)
  // solo hospeda la simulación: no se dibuja en la placa.
  const wired = (id) => (spec.wiring ?? []).some((w) => String(w.from).split(".")[0] === id || String(w.to).split(".")[0] === id);
  const basics = of("jwplc-basic").filter((d) => !laundryPlc(d) && !(frontCtl.length && !bench && !kit && !wired(d.id)));
  const row1 = [...of("power-230vac", "power-3ph", "rcd", "breaker", "motor-protector"), ...of("power-24vdc", "transformer"), ...of("energy-meter", "ammeter", "voltmeter"), ...basics].map(withId);
  const row2 = [...of("vfd-el"), ...of("temp-controller", "remote-io", "remote-io-tcp", "signal-source", "potentiometer", "usb-rs485"), ...of("contactor"), ...devs.filter((d) => base(d.type) === "overload-relay" && !d.mount), ...of("relay", "relay-4", "timer-relay", "timer-cyclic", "ssr", "level-relay"), ...of("feedthrough"), ...of("igniter")].map(withId);
  // Laboratorio con módulo PLC de mesa (lab-kits.js, PLC_MODULES): el PLC no
  // va en el riel del banco sino en su maletín sobre la mesa; sin módulo (el
  // banco se usa con sus relés) no se dibuja.
  const modModels = [];
  if (kit?.plcModules) {
    const modTypes = new Set(["jwsim/jwplc-basic", ...(kit.module?.devices ?? []).map((d) => d.type)]);
    for (const r of [row1, row2])
      for (let i = r.length - 1; i >= 0; i--) if (modTypes.has(devOfType(r[i].id))) modModels.unshift(...r.splice(i, 1));
  }
  const gap = 0.025;
  const rowW = (r) => r.reduce((a, m) => a + m.w + gap, -gap);
  // Tablero armado a mano (modo Armar › Tablero): medidas propias y el lugar
  // de cada equipo en la placa, en metros desde su esquina inferior izquierda.
  // Laboratorio virtual (lab-kits.js): medidas del tablero, equipos del riel
  // en el orden del módulo (los que no son del módulo, en una fila debajo) y
  // el centro de cada mando; se arma como un banco sobre la mesa.
  const labPL = (() => {
    if (!kit) return null;
    const bw = kit.board.w;
    const layout = {};
    const all = [...row1, ...row2];
    const order = [...kit.board.rail.map((id) => all.find((m) => m.id === id)).filter(Boolean), ...all.filter((m) => !kit.board.rail.includes(m.id))];
    let lx = 0.05;
    let ly = kit.board.railY;
    for (const m of order) {
      if (lx + m.w > bw * 0.62 && lx > 0.05) {
        lx = 0.05;
        ly -= 0.22;
      }
      layout[m.id] = [q25(lx), q25(ly)];
      lx += m.w + 0.03;
    }
    const door = {};
    for (const [id, xy] of Object.entries(kit.controls ?? {})) door[id] = xy;
    return { size: [bw, kit.board.h], layout, door };
  })();
  const PL = labPL ?? (bench ? null : spec.plant3d?.panel ?? null);
  let LAY = PL?.layout && Object.keys(PL.layout).length ? PL.layout : null;
  const SIZE = Array.isArray(PL?.size) ? PL.size : null;
  const DOOR = PL?.door && typeof PL.door === "object" ? PL.door : null;
  const W = SIZE ? Math.max(0.25, Math.min(2.4, q25(Number(SIZE[0]) || 0.8))) : Math.max(0.6, Math.min(1.7, Math.ceil((Math.max(rowW(row1), rowW(row2), bench ? benchCols * 0.175 : 0) + 0.25) / 0.05) * 0.05));
  // Banco sin segunda fila (sin contactores ni relés): un solo riel.
  const oneRail = bench && !row2.length;
  const H = kit ? Math.max(0.4, Math.min(2.2, q25(Number(SIZE[1]) || 1))) : bench ? (oneRail ? 0.6 : 1.05) + benchRows * 0.2 : SIZE ? Math.max(0.3, Math.min(2.2, q25(Number(SIZE[1]) || 1.25))) : 1.25;
  // Gabinete mural (medida comercial de hasta 80 cm de alto): fondo de la
  // medida elegida, canaletas de 40 × 40, equipos a su tamaño real y bornera de
  // salida en el último riel. Va en un poste, a la altura de la vista.
  const COMPACT = !bench && !kit && !!SIZE && H <= 0.8;
  const D = SIZE && Number(SIZE[2]) > 0 ? Math.max(0.12, Math.min(0.6, Number(SIZE[2]))) : 0.325;
  const legH = bench ? 0.8 : COMPACT ? 1.0 : 0.4;
  const y0 = legH;
  const body = mat(0xd5d9de, { roughness: 0.45, metalness: 0.25 });
  if (bench) {
    // Mesa de trabajo: tablero de madera clara, patas y travesaño; el tablero
    // didáctico se apoya atrás, sujeto por dos perfiles de aluminio.
    const TW = W + 0.5;
    const TD = 0.8;
    const tz = -D / 2 + TD / 2 - 0.05;
    const top = box(TW, 0.04, TD, mat(0xc9a77c, { roughness: 0.7 }));
    top.position.set(0, legH - 0.02, tz);
    g.add(top);
    for (const x of [-TW / 2 + 0.05, TW / 2 - 0.05])
      for (const z of [tz - TD / 2 + 0.05, tz + TD / 2 - 0.05]) {
        const leg = box(0.05, legH - 0.04, 0.05, mat(0x5b6470));
        leg.position.set(x, (legH - 0.04) / 2, z);
        g.add(leg);
      }
    const bar = box(TW - 0.1, 0.04, 0.03, mat(0x5b6470));
    bar.position.set(0, 0.18, tz - TD / 2 + 0.05);
    g.add(bar);
    const alu = mat(0xb8c0c8, { metalness: 0.7, roughness: 0.3 });
    for (const x of [-W / 2 - 0.02, W / 2 + 0.02]) {
      const post = box(0.04, H + 0.04, 0.04, alu);
      post.position.set(x, y0 + H / 2, -D / 2 + 0.02);
      g.add(post);
      const foot = box(0.06, 0.02, 0.2, alu);
      foot.position.set(x, y0 + 0.01, -D / 2 + 0.08);
      g.add(foot);
    }
  }
  // Gabinete mural con biblioteca JW Panel: si hay una ficha de esa medida
  // (alto × ancho × fondo), el cuerpo y la puerta son los de su modelo. El
  // origen de la pieza es el centro de la cara de atrás.
  const mmEq = (a, b) => Math.abs(Number(a) - b * 1000) < 0.5;
  const libCab = COMPACT ? libTipo("enclosure", (f) => mmEq(f.medidas_mm?.alto, H) && mmEq(f.medidas_mm?.ancho, W) && mmEq(f.medidas_mm?.fondo, D)) : null;
  const cabSc = libCab ? LIB.escenas.get(libCab.modelo.glb).clone(true) : null;
  let cabDoor = null;
  if (cabSc) {
    cabSc.traverse((o) => {
      if (o.userData?.jwsim?.rol === "puerta") cabDoor = o;
    });
    cabDoor?.removeFromParent();
    cabSc.position.set(0, y0 + H / 2, -D / 2);
    g.add(cabSc);
  }
  // Gabinete con su visera contra la lluvia (va a la intemperie en la azotea).
  for (const [w, h, d, x, y, z] of bench || cabSc ? [] : [
    [W, H, 0.02, 0, y0 + H / 2, -D / 2],
    [0.02, H, D, -W / 2, y0 + H / 2, 0],
    [0.02, H, D, W / 2, y0 + H / 2, 0],
    [W, 0.02, D, 0, y0 + H, 0],
    [W, 0.02, D, 0, y0, 0],
  ]) {
    const b = box(w, h, d, body);
    b.position.set(x, y, z);
    g.add(b);
  }
  const visor = box(W + 0.08, 0.02, D + 0.1, body);
  visor.position.set(0, y0 + H + 0.05, 0.03);
  visor.rotation.x = 0.12;
  if (!bench) g.add(visor);
  if (COMPACT) {
    // Poste con su base: el gabinete mural va atornillado arriba.
    const pm = mat(0x5b6470);
    const post = box(0.06, legH, 0.06, pm);
    post.position.set(0, legH / 2, -D / 2 - 0.03);
    const base = box(0.3, 0.02, 0.3, pm);
    base.position.set(0, 0.01, -D / 2 - 0.03);
    g.add(post, base);
  } else if (!bench)
  for (const x of [-W / 2 + 0.05, W / 2 - 0.05])
    for (const z of [-D / 2 + 0.05, D / 2 - 0.05]) {
      const leg = box(0.04, legH, 0.04, mat(0x5b6470));
      leg.position.set(x, legH / 2, z);
      g.add(leg);
    }
  // Placa de montaje (margen 2,5 cm por lado para encajar exacto en la malla de 2,5 cm).
  const zf = -D / 2 + 0.025;
  const plateM = box(W - 0.05, H - 0.05, 0.008, kit ? mat(kit.board.color ?? 0xc9ced4, { roughness: 0.45, metalness: 0.35 }) : mat(0xe8dcc4, { roughness: 0.8 }));
  plateM.position.set(0, y0 + H / 2, zf - 0.004);
  g.add(plateM);
  // Canaletas ranuradas con tapa (la ranura se pinta como bandas).
  const slots = (() => {
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 32;
    const x = c.getContext("2d");
    x.fillStyle = "#a7adb4";
    x.fillRect(0, 0, 256, 32);
    x.fillStyle = "#6c737b";
    for (let i = 0; i < 256; i += 12) x.fillRect(i, 0, 5, 32);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  const ductRects = [];
  const DS = COMPACT ? 0.04 : 0.06; // canaleta de 40 × 40 o de 60 × 60
  // Gabinete mural con biblioteca JW Panel: riel DIN y canaleta de sus fichas.
  const libRiel = COMPACT ? libTipo("din-rail") : null;
  const libDuct = COMPACT ? libTipo("duct", (f) => Math.abs(Number(f.medidas_mm?.alto) / 1000 - DS) < 1e-4) : null;
  const libFijo = []; // tramos de riel y canaleta de la biblioteca (no se hornean)
  const lineal = (ficha, largo, x, y, vertical = false) => {
    const t = libLineal(ficha, largo);
    if (!t) return false;
    t.position.set(x, y, zf);
    if (vertical) t.rotation.z = Math.PI / 2;
    g.add(t);
    libFijo.push(t);
    return true;
  };
  const duct = (y, w, x = 0) => {
    ductRects.push({ x1: x - w / 2, x2: x + w / 2, y1: y - DS / 2 - 0.002, y2: y + DS / 2 + 0.002 });
    if (lineal(libDuct, w, x, y)) return;
    const d = box(w, DS, DS, new THREE.MeshStandardMaterial({ map: slots, roughness: 0.7 }));
    d.material.map = slots.clone();
    d.material.map.repeat.set(w * 8, 1);
    d.material.map.needsUpdate = true;
    d.position.set(x, y, zf + DS / 2);
    const lid = box(w, DS + 0.004, 0.006, mat(0xb9bfc6));
    lid.position.set(x, y, zf + DS + 0.003);
    g.add(d, lid);
  };
  const yTop = y0 + H - 0.075;
  const yR1 = y0 + H - 0.3;
  const yMid = y0 + H - 0.525;
  const yR2 = y0 + H - 0.75;
  const yLow = bench ? y0 + H - (oneRail ? 0.525 : 0.975) : y0 + 0.25;
  const yTb = y0 + 0.125;
  let yTbDuct = yLow;
  // Canaletas horizontales y una vertical a la izquierda (la que recibe el mazo de la puerta).
  const VDW = COMPACT ? 0.04 : 0.05;
  const hx1 = COMPACT ? -W / 2 + 0.025 + VDW : -W / 2 + 0.075;
  const hx2 = W / 2 - (COMPACT ? 0.025 : 0.05);
  // Gabinete mural sin armado a mano: acomodo automático a medida real. Las
  // filas (protecciones, fuente y PLC; luego contactores y relés) van de
  // arriba abajo, cada una en su riel DIN, pegadas a la canaleta vertical de
  // la izquierda; si una fila no entra a lo ancho sigue en el riel de abajo.
  // Canaleta de 40 × 40 arriba, entre filas y abajo, con el mismo hueco libre
  // a cada lado de cada fila. La bornera de salida (X0) y la barra de tierra
  // van en el último riel si sobra lugar; si no, en un riel propio.
  if (COMPACT && !LAY) {
    const pw = W - 0.05;
    const ph = H - 0.05;
    const xL = VDW + 0.015;
    const xR = pw - 0.01;
    const dg = 0.005; // entre equipos del mismo riel
    const rows = [];
    for (const grp of [row1, row2]) {
      let cur = null;
      for (const m of grp) {
        if (!cur || cur.w + dg + m.w > xR - xL) rows.push((cur = { items: [], w: -dg, h: 0 }));
        cur.items.push(m);
        cur.w += dg + m.w;
        cur.h = Math.max(cur.h, m.h);
      }
    }
    const earth = of("earth-bar");
    const extra = 0.1 + earth.length * 0.115 + 0.015;
    const last = rows.at(-1);
    const strip = last && xR - xL - last.w >= extra ? last : (rows.push({ items: [], w: -dg, h: 0.045 }), rows.at(-1));
    const yHi = ph - 0.01 - DS; // bajo la canaleta de arriba
    const yLo = 0.005 + DS; // sobre la canaleta de abajo
    const n = rows.length;
    const c = Math.max(0.012, (yHi - yLo - rows.reduce((a, r) => a + r.h, 0) - (n - 1) * DS) / (2 * n));
    const lay = {};
    let top = yHi;
    for (const r of rows) {
      const yc = top - c - r.h / 2;
      let x = xL;
      for (const m of r.items) {
        lay[m.id] = [x, yc - m.h / 2];
        x += m.w + dg;
      }
      if (r === strip) {
        lay.X0 = [r.items.length ? x + 0.01 : xL, yc - 0.0225];
        earth.forEach((d, i) => (lay[d.id] = [xR - 0.1 - i * 0.115, yc - 0.0125]));
      }
      top = yc - r.h / 2 - c - DS;
    }
    LAY = lay;
  }
  if (!LAY) for (const y of new Set([yTop, yMid, yLow])) duct(y, hx2 - hx1, (hx1 + hx2) / 2);
  const vdX = COMPACT ? -W / 2 + 0.025 + VDW / 2 : -W / 2 + 0.05;
  // La vertical se ajusta a las canaletas que se ven (en el gabinete mural, de la de arriba a la de abajo).
  const vdBox = { y1: yLow, y2: yTop };
  const addVd = () => {
    if (!kit && lineal(libDuct, vdBox.y2 - vdBox.y1 + DS, vdX, (vdBox.y2 + vdBox.y1) / 2, true)) return;
    const vd = box(VDW, vdBox.y2 - vdBox.y1 + DS, DS, mat(0xa7adb4, { roughness: 0.7 }));
    vd.position.set(vdX, (vdBox.y2 + vdBox.y1) / 2, zf + DS / 2);
    const vdl = box(VDW + 0.004, vdBox.y2 - vdBox.y1 + DS, 0.006, mat(0xb9bfc6));
    vdl.position.set(vdX, (vdBox.y2 + vdBox.y1) / 2, zf + DS + 0.003);
    if (!kit) g.add(vd, vdl);
  };
  // Equipos sobre los rieles; esquina inferior izquierda alineada a la malla de 2,5 cm.
  const PLATE = { left: -W / 2 + 0.025, bottom: y0 + 0.025, w: W - 0.05, h: H - 0.05, z: zf };
  g.userData.plate = PLATE;
  g.userData.lib = LIB.ready && COMPACT0 ? { version: LIB.version, piezas: libUsed, riel: libRiel?.id ?? null, canaleta: libDuct?.id ?? null, gabinete: cabSc ? libCab.id : null } : null;
  const at = new Map();
  const railM = mat(0xb8c0c8, { metalness: 0.7, roughness: 0.3 });
  const railRuns = []; // rieles DIN (para la distribución y la lista de materiales)
  const place = (row, y, upY, downY) => {
    let lx = Math.max(0.05, Math.round((PLATE.w - rowW(row)) / 2 / 0.05) * 0.05);
    for (const m of row) {
      const cx = PLATE.left + lx + m.w / 2;
      const ly = Math.max(0, q25(y - m.h / 2 - PLATE.bottom));
      const cy = PLATE.bottom + ly + m.h / 2;
      m.group.position.set(cx, cy, zf);
      m.group.userData.panelDev = m.id;
      m.group.userData.panelSize = [m.w, m.h];
      g.add(m.group);
      at.set(m.id, { m, cx, y: cy, upY, downY });
      lx += q25(m.w) + gap;
    }
    if (LAY) return; // el riel va por fila de lo armado a mano
    railRuns.push({ x1: hx1, x2: hx2, y });
    const rail = box(hx2 - hx1, 0.035, 0.008, railM);
    rail.position.set((hx1 + hx2) / 2, y, zf + 0.004);
    g.add(rail);
  };
  place(row1, yR1, yTop, yMid);
  if (!oneRail) place(row2, yR2, yMid, yLow);
  // Barra de tierra al pie, a la derecha (la bornera de salida va a la izquierda).
  for (const d of of("earth-bar")) {
    const m = earthBarModel();
    if (COMPACT0) {
      // Barra de tierra de 10 cm en el gabinete mural.
      const k = 0.1 / m.w;
      m.group.scale.x = k;
      m.w = 0.1;
      for (const t of Object.values(m.terms ?? {})) t[0] *= k;
    }
    const lx = Math.max(0.05, q25(PLATE.w - m.w - 0.05));
    const cx = PLATE.left + lx + m.w / 2;
    const ly = Math.max(0, q25(yTb - m.h / 2 - PLATE.bottom));
    const cy = PLATE.bottom + ly + m.h / 2;
    m.group.position.set(cx, cy, zf);
    m.group.userData.panelDev = d.id;
    m.group.userData.panelSize = [m.w, m.h];
    g.add(m.group);
    at.set(d.id, { m, cx, y: cy, upY: yLow, downY: yLow });
  }
  if (LAY) {
    // Cada equipo en su lugar (esquina inferior izquierda, en la placa).
    for (const [id, a] of at) {
      const xy = LAY[id];
      if (!Array.isArray(xy)) continue;
      a.cx = PLATE.left + Number(xy[0]) + a.m.w / 2;
      a.y = PLATE.bottom + Number(xy[1]) + a.m.h / 2;
      a.m.group.position.set(a.cx, a.y, zf);
    }
    // Gabinete mural: si en una fila dos equipos se pisan (p. ej. el guardamotor
    // ahora lleva su contacto auxiliar al lado), se corren a la derecha lo justo,
    // en el mismo orden. El layout guardado no cambia.
    if (COMPACT0) {
      const conLay = [...at.values()].filter((a) => Array.isArray(LAY[[...at].find(([, b]) => b === a)?.[0]])).sort((p, q) => p.cx - p.m.w / 2 - (q.cx - q.m.w / 2));
      const corridos = [];
      for (let i = 0; i < conLay.length; i++) {
        const a = conLay[i];
        for (let j = 0; j < i; j++) {
          const b = conLay[j];
          if (Math.abs(b.y - a.y) >= 0.05) continue;
          const solape = b.cx + b.m.w / 2 + 0.0005 - (a.cx - a.m.w / 2);
          if (solape > 0) {
            a.cx += solape;
            a.m.group.position.x = a.cx;
            corridos.push(a);
          }
        }
      }
      const fuera = corridos.filter((a) => a.cx + a.m.w / 2 > PLATE.left + PLATE.w);
      if (corridos.length) g.userData.corridos = corridos.length;
      if (fuera.length) g.userData.overflow = [...(g.userData.overflow ?? []), `${fuera.length} equipo(s) no entran en su fila: reordene el tablero`];
    }
    // Filas: equipos con el centro a menos de 5 cm; un riel DIN por fila,
    // canaletas arriba, entre filas (si hay lugar) y abajo.
    // Gabinete mural: la bornera de salida puede ir en su propio riel
    // (layout.X0 = esquina inferior izquierda); cuenta como una fila más.
    const X0 = COMPACT && Array.isArray(LAY.X0) ? { cx: PLATE.left + Number(LAY.X0[0]) + 0.05, y: PLATE.bottom + Number(LAY.X0[1]) + 0.0225, m: { w: 0.1, h: 0.045 }, strip: true } : null;
    g.userData.x0 = X0;
    const items = [...at.values(), ...(X0 ? [X0] : [])].sort((p, q) => q.y - p.y);
    const rows = [];
    for (const a of items) {
      const r = rows.find((r) => Math.abs(r.y - a.y) < 0.05);
      if (r) r.items.push(a);
      else rows.push({ y: a.y, items: [a] });
    }
    const top = (a) => a.y + a.m.h / 2;
    const bot = (a) => a.y - a.m.h / 2;
    const ducts = [];
    const plateTop = PLATE.bottom + PLATE.h;
    const hiTop = Math.max(...items.map(top));
    const need = DS + 0.01 - 1e-6; // hueco mínimo para una canaleta
    // En el gabinete mural la canaleta de arriba va pegada al techo de la placa.
    if (plateTop - hiTop >= need) ducts.push(COMPACT ? plateTop - DS / 2 - 0.01 : Math.min(plateTop - DS / 2 - 0.01, hiTop + DS / 2 + 0.02));
    for (let i = 0; i + 1 < rows.length; i++) {
      const lo = Math.min(...rows[i].items.map(bot));
      const hi = Math.max(...rows[i + 1].items.map(top));
      if (lo - hi >= need) ducts.push((lo + hi) / 2);
      else if (COMPACT) g.userData.overflow = [...(g.userData.overflow ?? []), `sin lugar para la canaleta entre ${rows[i].items.map((x) => x.m.id ?? x.id ?? "bornera").filter(Boolean)[0] ?? "una fila"} y la fila de abajo (${Math.round((lo - hi) * 1000)} mm de ${Math.round(DS * 1000 + 10)})`];
    }
    const loBot = Math.min(...items.map(bot));
    // Abajo queda la bornera de salida (hasta yTb + 4 cm): la canaleta de abajo va sobre ella.
    // En el gabinete mural la bornera va en el último riel y la canaleta queda al pie.
    const tbTop = COMPACT ? PLATE.bottom : yTb + 0.04;
    // Si la fila de abajo es solo la bornera de salida, sus cables de campo
    // bajan derecho al prensaestopa: no hace falta canaleta debajo.
    const soloX0Abajo = COMPACT && rows.length > 1 && rows[rows.length - 1].items.every((a) => a.strip);
    if (COMPACT && !soloX0Abajo && loBot - tbTop < need) g.userData.overflow = [...(g.userData.overflow ?? []), `sin lugar para la canaleta de abajo (${Math.round((loBot - tbTop) * 1000)} mm de ${Math.round(DS * 1000 + 10)})`];
    if (loBot - tbTop >= need) ducts.push(COMPACT ? PLATE.bottom + DS / 2 + 0.005 : Math.max(tbTop + 0.035, loBot - 0.05));
    if (COMPACT && ducts.length) {
      vdBox.y1 = Math.min(...ducts);
      vdBox.y2 = Math.max(...ducts);
    }
    // Laboratorio: las canaletas solo bajo el riel (a la derecha van los mandos).
    const dx2 = kit ? Math.min(hx2, Math.max(...items.map((a) => a.cx + a.m.w / 2)) + 0.04) : hx2;
    for (const y of ducts) duct(y, dx2 - hx1, (hx1 + dx2) / 2);
    g.userData.rows = rows;
    g.userData.ductsY = ducts;
    for (const r of rows) {
      if (r.items.every((a) => a.strip)) continue; // su riel lo pone la bornera
      // El riel se corta dentro de la placa (y a la derecha de la canaleta vertical del gabinete mural).
      // Gabinete mural: el riel sobresale 1,5 cm de sus equipos; el de la
      // bornera de salida lo pone ella, a su largo.
      const ri = COMPACT ? r.items.filter((a) => !a.strip) : r.items;
      const ov = COMPACT ? 0.015 : 0.03;
      const x1 = Math.max(Math.min(...ri.map((a) => a.cx - a.m.w / 2)) - ov, COMPACT ? hx1 + 0.003 : PLATE.left + 0.01);
      const x2 = Math.min(Math.max(...ri.map((a) => a.cx + a.m.w / 2)) + ov, PLATE.left + PLATE.w - 0.01);
      railRuns.push({ x1, x2, y: r.y });
      if (lineal(libRiel, x2 - x1, (x1 + x2) / 2, r.y)) continue;
      const rail = box(x2 - x1, 0.035, 0.008, railM);
      rail.position.set((x1 + x2) / 2, r.y, zf + 0.004);
      g.add(rail);
    }
    g.userData.board = { rails: rows.length, ducts: ducts.length };
    // La bornera de salida sube a la canaleta más cercana sobre ella.
    yTbDuct = ducts.filter((y) => y > yTb + 0.05).sort((p, q) => p - q)[0] ?? yLow;
    // Cada borne sale a la canaleta más cercana hacia su lado.
    for (const a of at.values()) {
      const up = ducts.filter((y) => y > a.y).sort((p, q) => p - q)[0];
      const dn = ducts.filter((y) => y < a.y).sort((p, q) => q - p)[0];
      a.upY = up ?? dn ?? a.y + 0.1;
      a.downY = dn ?? up ?? a.y - 0.1;
    }
  }
  // Puerta con bisagras, burlete, manija y bolsillo de planos; mandos en su cara exterior.
  const hinge = new THREE.Group();
  hinge.position.set(-W / 2, y0, D / 2);
  // Banco: no hay puerta; los mandos van al frente del tablero, bajo el riel.
  if (bench) hinge.position.set(-W / 2, y0, kit ? zf + 0.002 : zf + 0.05);
  const leaf = box(W, H, 0.022, body);
  leaf.position.set(W / 2, H / 2, 0);
  // Burlete: un marco negro alrededor de la cara interior (no toda la cara).
  for (const [gw, gh, gx, gy] of [[W - 0.04, 0.016, W / 2, 0.028], [W - 0.04, 0.016, W / 2, H - 0.028], [0.016, H - 0.04, 0.028, H / 2], [0.016, H - 0.04, W - 0.028, H / 2]]) {
    const gs = box(gw, gh, 0.006, PM.black);
    gs.position.set(gx, gy, -0.014);
    if (!bench) hinge.add(gs);
  }
  // Bolsillo de planos con varias hojas, planos doblados y ficha técnica asomando.
  const pocket = box(W * 0.52, 0.2, 0.018, mat(0x9aa1a9));
  pocket.position.set(W / 2, 0.24, -0.02);
  const doc1 = box(W * 0.46, 0.12, 0.005, mat(0xf6f3e8));
  doc1.position.set(W / 2, 0.36, -0.017);
  const doc2 = box(W * 0.38, 0.145, 0.004, mat(0xffffff));
  doc2.position.set(W / 2 - W * 0.03, 0.38, -0.021);
  doc2.rotation.z = 0.025;
  const doc3 = box(W * 0.3, 0.11, 0.004, mat(0x2f8545));
  doc3.position.set(W / 2 + W * 0.07, 0.355, -0.014);
  doc3.rotation.z = -0.03;
  const doc4 = box(W * 0.25, 0.155, 0.004, mat(0xe8eff7));
  doc4.position.set(W / 2 + W * 0.04, 0.39, -0.023);
  doc4.rotation.z = -0.018;
  const folioDocs = [
    { mesh: doc1, y0: 0.36, z0: -0.017, rz0: 0, dy: 0.14, dz: -0.022, rx: -0.18, rz: -0.05 },
    { mesh: doc2, y0: 0.38, z0: -0.021, rz0: 0.025, dy: 0.17, dz: -0.03, rx: -0.12, rz: 0.07 },
    { mesh: doc3, y0: 0.355, z0: -0.014, rz0: -0.03, dy: 0.12, dz: -0.016, rx: -0.22, rz: -0.11 },
    { mesh: doc4, y0: 0.39, z0: -0.023, rz0: -0.018, dy: 0.19, dz: -0.036, rx: -0.08, rz: 0.04 },
  ];
  const docs = doc1;
  const folioMeshes = [pocket, doc1, doc2, doc3, doc4];
  let handle = null;
  if (!bench) {
    if (cabDoor) {
      // Puerta de la ficha: su eje es el de la bisagra y su cara de afuera queda
      // donde la de la puerta genérica (ahí apoyan los mandos).
      const pv = (libCab.partes_moviles ?? []).find((p) => p.rol === "puerta")?.pivote_mm ?? [0, 0, 0];
      const out = (Number(libCab.puerta?.plano_exterior_z_mm) || D * 1000) - pv[2];
      cabDoor.position.set(0, H / 2, 0.011 - out / 1000);
      cabDoor.rotation.set(0, 0, 0);
      hinge.add(cabDoor, ...folioMeshes);
    } else hinge.add(leaf, ...folioMeshes);
    for (const y of [0.15, H - 0.15]) {
      const hg = cyl(0.012, 0.08, PM.screw, 12);
      hg.position.set(0, y, 0);
      hinge.add(hg);
    }
    // Gabinete mural: cerradura chica de cuarto de vuelta en el borde.
    const hh = COMPACT ? 0.06 : 0.14;
    handle = box(COMPACT ? 0.022 : 0.032, hh, COMPACT ? 0.02 : 0.034, PM.black);
    handle.position.set(W - (COMPACT ? 0.025 : 0.06), H / 2, COMPACT ? 0.018 : 0.025);
    const latch = box(0.028, hh * 0.8, 0.022, PM.black);
    latch.position.set(W - (COMPACT ? 0.025 : 0.06), H / 2, -0.02);
    hinge.add(handle, latch);
    handle.userData.doorLatch = latch;
  }
  addVd();
  const lamps = [];
  const doorAt = new Map();
  const doorGroups = [];
  const hits = [...railHits];
  // La puerta se abre o cierra con un clic en su manija (exterior o pestillo
  // interior cuando está abierta), nunca en toda la hoja.
  if (!bench && handle) {
    hits.push({ mesh: handle, id: "Tablero", door: true });
    if (handle.userData.doorLatch) hits.push({ mesh: handle.userData.doorLatch, id: "Tablero", door: true });
  }
  if (!bench) {
    for (const m of folioMeshes) hits.push({ mesh: m, id: "Planos", folio: true });
  }
  const controls = [];
  if (bench && !kit && door.length) {
    const top = yLow - y0 - 0.14 + 0.065;
    const ph = (benchRows - 1) * 0.2 + 0.16;
    const plateM = box(W - 0.06, ph, 0.012, mat(0xdfe3e7, { roughness: 0.5, metalness: 0.15 }));
    plateM.position.set(W / 2, top - ph / 2, 0.005);
    hinge.add(plateM);
  }
  // Pantallas táctiles DWIN: arriba, centradas en la puerta (o en el banco);
  // los mandos bajan una fila. La página la dibuja dwin-screen.mjs.
  const dwins = [];
  const dwinDevs = of("dwin-hmi");
  const DWIN_W = { "4.3": 0.095, 5: 0.108, 7: 0.154, 10.1: 0.222 };
  dwinDevs.forEach((d, i) => {
    const file = String(d.params?.paquete ?? "");
    const px = window.JwDwinScreen?.size(file) ?? { width: 800, height: 480 };
    const sw = DWIN_W[String(d.params?.pulgadas ?? "7")] ?? 0.154;
    const sh = (sw * px.height) / px.width;
    const dxy = DOOR?.[d.id];
    let cx = ((i + 0.5) * W) / dwinDevs.length;
    let cy = bench ? yLow - y0 - 0.14 + sh / 2 + 0.03 : Math.min(H - 0.15 - sh / 2, H * 0.72);
    if (Array.isArray(dxy)) [cx, cy] = [Number(dxy[0]), Number(dxy[1])];
    doorAt.set(d.id, { cx, cy, cz: 0, w: +(sw + 0.024).toFixed(4), h: +(sh + 0.034).toFixed(4) });
    const dg = new THREE.Group();
    dg.position.set(cx, cy, 0);
    if (!bench) {
      dg.userData.doorDev = d.id;
      dg.userData.panelSize = [sw + 0.03, sh + 0.04];
    } else dg.userData.focusId = d.id;
    hinge.add(dg);
    doorGroups.push(dg);
    // Marco negro con el logo abajo, la pantalla al ras y el cuerpo por dentro.
    const bezel = box(sw + 0.024, sh + 0.034, 0.012, PM.black);
    bezel.position.set(0, -0.004, 0.017);
    const c = document.createElement("canvas");
    c.width = px.width;
    c.height = px.height;
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(sw, sh), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
    screen.position.set(0, 0, 0.0235);
    const logo = plate(0.04, 0.008, "DWIN", { bg: "#111317", fg: "#9aa1aa", font: "bold 60px sans-serif" });
    logo.position.set(0, -sh / 2 - 0.011, 0.0232);
    const back = box(sw + 0.01, sh + 0.01, 0.03, mat(0x2a2e34));
    back.position.set(0, 0, -0.03);
    dg.add(bezel, screen, logo, back);
    const tag = plate(0.1, 0.024, d.params?.label ? `${d.id} ${d.params.label}` : d.id, { bg: "#f2f3f4", fg: "#1a1d21", font: "bold 44px sans-serif" });
    tag.position.set(0, -sh / 2 - 0.045, 0.012);
    dg.add(tag);
    hits.push({ mesh: screen, id: d.id, dwin: { file, w: px.width, h: px.height } });
    let last = null;
    dwins.push({
      id: d.id,
      screen,
      update(o) {
        const view = o.encendida && Array.isArray(o.pantalla) ? o.pantalla[0] : "";
        const key = `${view}|${window.JwDwinScreen ? 1 : 0}`;
        if (key === last) return;
        const painted = view ? window.JwDwinScreen?.paintInto(c, file, view) : false;
        if (!painted) {
          const x = c.getContext("2d");
          x.setTransform(1, 0, 0, 1, 0, 0);
          x.fillStyle = "#06080a";
          x.fillRect(0, 0, c.width, c.height);
        }
        // Mientras carga el paquete se reintenta en el siguiente cuadro.
        last = painted || !view ? key : null;
        tex.needsUpdate = true;
      },
    });
  });
  const dwinDrop = dwinDevs.length && !bench ? 0.2 : 0;
  const nFront = bench ? 0 : frontCtl.length;
  door.forEach((d, i0) => {
    const front = i0 < nFront;
    // Con el controlador arriba, los mandos van en filas debajo de él.
    const i = i0 - nFront;
    const nCtl = door.length - nFront;
    const cols = bench ? benchCols : Math.max(1, Math.min(4, nCtl));
    // Puerta: las columnas dejan libre la franja de la manija (a W − 0,06 m).
    const doorW = W - 0.1;
    let cx = bench ? ((i % cols) + 0.5) * (W / cols) : Math.max(0.075, Math.min(W - 0.14, q25(((i % cols) + 0.5) * (doorW / cols))));
    let cy = bench ? yLow - y0 - 0.14 - Math.floor(i / cols) * 0.2 : q25((nFront ? H * 0.72 - LAUNDRY.h / 2 - 0.1 : H * 0.72) - dwinDrop - Math.floor(i / cols) * 0.225);
    if (front) {
      cx = W / 2;
      cy = Math.min(H - LAUNDRY.h / 2 - 0.05, q25(H * 0.72));
    }
    // Puerta armada a mano: centro de cada mando, en metros desde la esquina inferior izquierda de la puerta.
    const dxy = DOOR?.[d.id];
    if (Array.isArray(dxy)) [cx, cy] = [Number(dxy[0]), Number(dxy[1])];
    // Laboratorio: un tercer valor saca el mando hacia adelante (va en una botonera).
    const cz = Array.isArray(dxy) ? Number(dxy[2]) || 0 : 0;
    doorAt.set(d.id, front ? { cx, cy, cz, w: LAUNDRY.w, h: LAUNDRY.h } : { cx, cy, cz });
    // Cada mando es un grupo (se arrastra entero en «Armar el tablero»).
    const dg = new THREE.Group();
    dg.position.set(cx, cy, cz);
    // Laboratorio: un cuarto valor agranda el mando (p. ej. el piloto del banco).
    // Gabinete mural: mandos y pilotos de 22 mm a su medida (marco de ~32 mm).
    const cs = Array.isArray(dxy) && Number(dxy[3]) ? Number(dxy[3]) : COMPACT && !front ? 0.55 : 1;
    if (cs !== 1) dg.scale.setScalar(cs);
    if (COMPACT && !front && cs !== 1) doorAt.get(d.id).s = cs;
    if (!bench) {
      dg.userData.doorDev = d.id;
      dg.userData.panelSize = front ? [LAUNDRY.w, LAUNDRY.h] : [0.075 * cs, 0.075 * cs];
    } else dg.userData.focusId = d.id;
    hinge.add(dg);
    doorGroups.push(dg);
    const t = base(d.type);
    if (front) {
      const m = laundryFront(d, { firmware: laundryPlc(d) });
      dg.add(m.group);
      // Variante con bornes 3D (placa externa): regletas reales en el canto
      // del cuerpo y los cables llegan a cada tornillo.
      const b3 = laundryPlc(d) && !bench ? bornes3dDe(d.params?.frente) : null;
      if (b3) doorAt.get(d.id).terms = laundryBornes(m.group, b3);
      mods.push({ id: d.id, update: m.update, live: m.live });
      return;
    }
    // Gabinete mural con biblioteca JW Panel: bornes de la ficha en todos los
    // mandos que la tengan, y el modelo de la ficha en pilotos y zumbador (el
    // selector conserva su manija del Sim, que gira). El origen de la pieza
    // es el centro del agujero en la cara exterior de la chapa.
    const DOOR_OUT = 0.011;
    const fd = COMPACT0 && LIB.ready && !bench ? piezaPara(d, LIB.piezas) : null;
    // El selector usa el modelo solo si trae la manija como nodo móvil.
    const conManeta = (f) => (f.partes_moviles ?? []).some((q) => q.rol === "maneta");
    const sd = fd && (t === "lamp" || t === "buzzer" || (t.startsWith("selector") && conManeta(fd))) ? LIB.escenas.get(fd.modelo?.glb) : null;
    if (fd) {
      const terms = {};
      for (const [tid, b] of Object.entries(bornesPara(d, fd, tidsOf(d.id)))) terms[tid] = [b.pos[0], b.pos[1], b.pos[2] + DOOR_OUT];
      doorAt.get(d.id).terms = terms;
      libUsed.push({ id: d.id, pieza: fd.id, pendientes: pendientesDe(fd), ...(sd ? {} : { soloBornes: true }) });
    }
    if (sd) {
      const inner = sd.clone(true);
      inner.scale.setScalar(1 / cs);
      inner.position.z = DOOR_OUT / cs;
      dg.add(inner);
      const c = cajaDe(fd);
      dg.userData.panelSize = [c.w, c.h];
      if (t === "lamp") {
        // La lente del modelo se enciende con el color del piloto de la escena.
        const hex = LAMP_HEX[d.params?.color] ?? LAMP_HEX.verde;
        let lens = null;
        inner.traverse((o) => {
          if (!lens && o.isMesh && /^lente/.test(o.material?.name ?? "")) lens = o;
        });
        if (lens) {
          lens.material = lens.material.clone();
          lens.material.vertexColors = false;
          lens.material.color.setHex(dimHex(hex));
          lamps.push({ id: d.id, lens, hex });
        }
      }
      if (t.startsWith("selector")) {
        // La manija (nodo «maneta» de la ficha) gira con la posición del selector.
        let man = null;
        inner.traverse((o) => {
          if (!man && o.userData?.jwsim?.rol === "maneta") man = o;
        });
        if (man) {
          man.traverse((o) => {
            if (o.isMesh) hits.push({ mesh: o, id: d.id });
          });
          const three = t === "selector-3";
          const nm = posNames(three, d.params?.label);
          const marks = three ? [[nm[0], 45], [nm[1], 0], [nm[2], -45]] : [[nm[0], 45], [nm[1], -45]];
          for (const [txt, deg] of marks) {
            const m = plate(0.009, 0.007, txt, { bg: "rgba(0,0,0,0)", fg: "#1a1d21", font: "bold 90px sans-serif", px: 96 });
            m.scale.setScalar(1 / cs);
            m.position.set((-Math.sign(deg) * 0.021) / cs, (deg ? 0.017 : 0.024) / cs, (DOOR_OUT + 0.0005) / cs);
            dg.add(m);
          }
          const ctl = { id: d.id, action: "position", kind: "rot", mesh: man, three };
          controls.push(ctl);
          paintRot(ctl, 0);
        }
      }
      const tag = plate(0.075, 0.02, d.params?.label ? `${d.id} ${d.params.label}` : d.id, { bg: "#f2f3f4", fg: "#1a1d21", font: "bold 44px sans-serif" });
      tag.scale.setScalar(1 / cs);
      tag.position.set(0, -0.034 / cs, 0.012 / cs);
      dg.add(tag);
      return;
    }
    const isPush = t.startsWith("pushbutton");
    if (isPush || t.startsWith("selector")) {
      // Mando de 22 mm: marco cuadrado oscuro y aro claro (así no se confunde con un piloto).
      const frame = box(0.058, 0.058, 0.012, PM.black);
      frame.position.set(0, 0, 0.017);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.0255, 0.0045, 10, 28), mat(0xd9dde2, { metalness: 0.55, roughness: 0.3 }));
      ring.position.set(0, 0, 0.024);
      dg.add(frame, ring);
    } else if (t === "lamp") {
      // Piloto: cuerpo angosto con aro negro y lente en cúpula.
      const ring = cyl(0.026, 0.016, PM.black, 24);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(0, 0, 0.019);
      dg.add(ring);
    } else if (t !== "emergency-stop" && t !== "buzzer") {
      const ring = cyl(0.036, 0.02, mat(0x8b929b, { metalness: 0.6, roughness: 0.3 }), 24);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(0, 0, 0.02);
      dg.add(ring);
    }
    if (t === "lamp" || t === "pushbutton-lit") {
      const hex = LAMP_HEX[d.params?.color] ?? LAMP_HEX.verde;
      const r = t === "lamp" ? 0.02 : 0.021;
      const lens = new THREE.Mesh(new THREE.SphereGeometry(r, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), mat(dimHex(hex), { emissive: 0x000000, transparent: true, opacity: 0.95, roughness: 0.25 }));
      lens.rotation.x = Math.PI / 2;
      lens.position.set(0, 0, t === "lamp" ? 0.027 : 0.026);
      if (t === "pushbutton-lit") lens.scale.set(1, 0.35, 1); // casi plano: es un botón
      dg.add(lens);
      lamps.push({ id: d.id, lens, hex });
      if (t === "pushbutton-lit") {
        hits.push({ mesh: lens, id: d.id });
        controls.push({ id: d.id, action: "press", kind: "push", mesh: lens, z0: 0.026 });
      }
    } else if (t === "emergency-stop") {
      const yb = box(0.09, 0.09, 0.004, mat(0xf2cf1d));
      yb.position.set(0, 0, 0.013);
      const mush = new THREE.Mesh(new THREE.SphereGeometry(0.04, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), PM.red);
      mush.rotation.x = Math.PI / 2;
      mush.position.set(0, 0, 0.035);
      dg.add(yb, mush);
      hits.push({ mesh: mush, id: d.id });
      controls.push({ id: d.id, action: "press", kind: "push", mesh: mush, z0: 0.035 });
    } else if (t === "buzzer") {
      // Zumbador: cuerpo negro con rejilla.
      const bz = cyl(0.03, 0.03, PM.black, 20);
      bz.rotation.x = Math.PI / 2;
      bz.position.set(0, 0, 0.03);
      dg.add(bz);
      for (const r of [0.008, 0.016]) {
        const gr = new THREE.Mesh(new THREE.TorusGeometry(r, 0.0018, 6, 20), PM.grey);
        gr.position.set(0, 0, 0.046);
        dg.add(gr);
      }
    } else if (t.startsWith("selector")) {
      const knob = cyl(0.026, 0.02, PM.black, 20);
      knob.rotation.x = Math.PI / 2;
      knob.position.set(0, 0, 0.034);
      const bar = box(0.012, 0.045, 0.02, PM.black);
      bar.position.set(0, 0, 0.05);
      // Posiciones marcadas alrededor de la manija: I-0-II (3 posiciones) u 0-I.
      const three = t === "selector-3";
      const nm = posNames(three, d.params?.label);
      const marks = three ? [[nm[0], 45], [nm[1], 0], [nm[2], -45]] : [[nm[0], 45], [nm[1], -45]];
      for (const [txt, deg] of marks) {
        const a = THREE.MathUtils.degToRad(deg);
        const m = plate(0.014, 0.011, txt, { bg: "rgba(0,0,0,0)", fg: "#1a1d21", font: "bold 90px sans-serif", px: 96 });
        // Fuera del marco de 58 mm: las laterales a los costados, el 0 arriba.
        m.position.set(-Math.sign(a) * 0.039, deg ? 0.031 : 0.04, 0.025);
        dg.add(m);
      }
      dg.add(knob, bar);
      hits.push({ mesh: knob, id: d.id }, { mesh: bar, id: d.id });
      const ctl = { id: d.id, action: "position", kind: "rot", mesh: bar, three };
      controls.push(ctl);
      paintRot(ctl, 0);
    } else {
      const bc = { verde: 0x2fae4f, rojo: 0xd8282d, amarillo: 0xf2cf1d, azul: 0x2f8be0, blanco: 0xf0f2f4, negro: 0x23272d }[d.params?.color];
      // Botón rasante dentro del aro, con su símbolo IEC: «I» marcha, «O» paro.
      const nc = t === "pushbutton-nc";
      const btn = cyl(0.021, 0.012, bc != null ? mat(bc, { roughness: 0.45 }) : nc ? PM.red : PM.green, 28);
      btn.rotation.x = Math.PI / 2;
      btn.position.set(0, 0, 0.027);
      const glyph = plate(0.026, 0.026, nc ? "O" : "I", { bg: "rgba(0,0,0,0)", fg: "#ffffff", font: "bold 120px sans-serif" });
      glyph.rotation.x = -Math.PI / 2;
      glyph.position.y = 0.0062;
      btn.add(glyph);
      dg.add(btn);
      hits.push({ mesh: btn, id: d.id });
      controls.push({ id: d.id, action: "press", kind: "push", mesh: btn, z0: 0.027, latch: t === "pushbutton-latch" });
    }
    // Por dentro de la puerta: los bloques de contacto del mando, con sus cables.
    const blk = box(0.05, 0.05, 0.04, PM.white);
    blk.position.set(0, 0, -0.035);
    const blkScr = box(0.04, 0.008, 0.004, PM.screw);
    blkScr.position.set(0, 0.02, -0.056);
    dg.add(blk, blkScr);
    if (kit && d.params?.label) {
      // Laboratorio: el id arriba y el rótulo debajo (no se tapan entre vecinos).
      const t1 = plate(0.075, 0.022, d.id, { bg: "#f2f3f4", fg: "#1a1d21", font: "bold 64px sans-serif", px: 192 });
      t1.position.set(0, -0.056, 0.012);
      const t2 = plate(0.075, 0.018, d.params.label, { bg: "#f2f3f4", fg: "#1a1d21", font: "bold 44px sans-serif", px: 192 });
      t2.position.set(0, -0.076, 0.012);
      dg.add(t1, t2);
    } else {
      // Mando a escala (gabinete mural): el rótulo no se achica con él.
      const small = cs !== 1 && COMPACT;
      const tag = plate(small ? 0.075 : 0.1, small ? 0.02 : 0.024, d.params?.label ? `${d.id} ${d.params.label}` : d.id, { bg: "#f2f3f4", fg: "#1a1d21", font: "bold 44px sans-serif" });
      if (small) {
        tag.scale.setScalar(1 / cs);
        tag.position.set(0, -0.034 / cs, 0.012 / cs);
      } else tag.position.set(0, -0.06, 0.012);
      dg.add(tag);
    }
  });
  // Gabinete mural: el porta-planos va en la franja libre más baja de la cara
  // interior, sin pisar los cuerpos de los mandos (medidos de su geometría).
  if (COMPACT && !bench) {
    hinge.updateMatrixWorld(true);
    const inv = hinge.matrixWorld.clone().invert();
    // Solo lo que queda detrás de la hoja (cuerpos y contactos), no los rótulos del frente.
    const boxes = doorGroups
      .map((dg) => {
        const b = new THREE.Box3();
        dg.traverse((o) => {
          if (!o.isMesh) return;
          const mb = new THREE.Box3().setFromObject(o).applyMatrix4(inv);
          if (mb.min.z < -0.012) b.union(mb);
        });
        return { id: dg.userData.doorDev, b };
      })
      .filter((o) => !o.b.isEmpty());
    // Para revisar que, con la puerta cerrada, los mandos no choquen con la placa.
    g.userData.doorBoxes = boxes.map(({ id, b }) => ({ id, x1: b.min.x, x2: b.max.x, y1: b.min.y, y2: b.max.y, depth: -b.min.z }));
    const busy = boxes.map(({ b }) => [b.min.y - 0.012, b.max.y + 0.012]);
    const free = (y1, y2) => y1 >= 0.03 && y2 <= H - 0.03 && busy.every(([b1, b2]) => y2 <= b1 || y1 >= b2);
    const sx = Math.min(1, (W - 0.12) / (W * 0.52));
    let spot = null;
    for (const k of [0.5, 0.42, 0.35, 0.3, 0.25]) {
      for (let yc = 0.03 + 0.1 * k; !spot && yc + 0.2275 * k <= H - 0.03; yc += 0.005) if (free(yc - 0.1 * k, yc + 0.2275 * k)) spot = { yc, k };
      if (spot) break;
    }
    if (spot) {
      const { yc, k } = spot;
      pocket.scale.set(sx, k, 1);
      pocket.position.y = yc;
      for (const d of folioDocs) {
        d.y0 = yc + (d.y0 - 0.24) * k;
        d.dy *= k;
        d.mesh.scale.set(sx, k, 1);
        d.mesh.position.set(W / 2 + (d.mesh.position.x - W / 2) * sx, d.y0, d.mesh.position.z);
      }
    } else g.userData.overflow = [...(g.userData.overflow ?? []), "el porta-planos no tiene una franja libre en la puerta"];
  }
  const brand = COMPACT ? logoPlate(0.12, 0.03) : logoPlate(0.24, 0.06);
  brand.position.set(W / 2, H - (COMPACT ? 0.03 : 0.08), 0.012);
  if (!bench) hinge.add(brand);
  hinge.rotation.y = bench ? 0 : -1.7;
  g.add(hinge);
  // Puerta (para armar a mano los mandos): su grupo y medidas; origen abajo a la izquierda, cara exterior en z = 0,011.
  // Mazo de la puerta (se rehace al abrir o cerrar la puerta).
  const loomsAll = [];
  let reLoom = () => {};
  if (!bench) {
    g.userData.door = {
      hinge, w: W, h: H, z: 0.011,
      OPEN: -1.7,
      /** Ángulo de la puerta (0 cerrada, -1,7 abierta), con el mazo detrás. */
      set(angle) {
        hinge.rotation.y = angle;
        reLoom();
      },
    };
  }
  // Laboratorio: bornes banana (lab-kits.js) en el frente del tablero, con su
  // rótulo; el rótulo de cada grupo va sobre su primera fila.
  const jackAt = new Map();
  const labJacks = [];
  const cords = [];
  // Maletín del módulo PLC (coordenadas del frente del tablero: x desde su
  // borde izquierdo, y desde la mesa, z hacia adelante): cuerpo con la cara
  // de arriba inclinada hacia el alumno, con los bornes; atrás, el PLC parado
  // en su riel. modBox sirve para que los cables banana pasen por encima.
  let modBox = null;
  let modFace = null;
  if (kit?.module) {
    const B = kit.module.box;
    const mg = new THREE.Group();
    mg.position.set(B.x, 0, B.z);
    mg.userData.focusId = modModels[0]?.id ?? "plc";
    const shell = mat(B.color ?? 0x2a2f36, { roughness: 0.55, metalness: 0.2 });
    const prof = new THREE.Shape([new THREE.Vector2(-B.d / 2, 0), new THREE.Vector2(B.d / 2, 0), new THREE.Vector2(B.d / 2, B.hf), new THREE.Vector2(-B.d / 2, B.hb)]);
    const bodyG = new THREE.ExtrudeGeometry(prof, { depth: B.w, bevelEnabled: false });
    bodyG.rotateY(-Math.PI / 2);
    bodyG.translate(B.w / 2, 0, 0);
    mg.add(new THREE.Mesh(bodyG, shell));
    // Cara inclinada: x a lo ancho, y subiendo hacia atrás, z su normal.
    const beta = Math.atan2(B.hb - B.hf, B.d);
    const L = Math.hypot(B.hb - B.hf, B.d);
    const fg = new THREE.Group();
    // La cara va 3 mm por encima del cuerpo: si coinciden, las dos superficies
    // se pelean al girar la vista (parpadea entre blanco y negro, con rayas).
    fg.position.set(-B.w / 2, B.hf + 0.003 * Math.cos(beta), B.d / 2 + 0.003 * Math.sin(beta));
    fg.rotation.x = beta - Math.PI / 2;
    const face = box(B.w - 0.02, L - 0.014, 0.003, mat(0xdfe3e8, { roughness: 0.6 }));
    face.position.set(B.w / 2, L / 2, -0.0015);
    fg.add(face);
    mg.add(fg);
    // Rótulo al frente del maletín.
    const brand = plate(B.w * 0.8, B.hf * 0.62, kit.module.name.toUpperCase(), { bg: "rgba(0,0,0,0)", fg: "#e8ecf0", font: "bold 64px sans-serif", px: 1024 });
    brand.position.set(0, B.hf / 2, B.d / 2 + 0.001);
    mg.add(brand);
    // Atrás: soporte con su riel y el PLC parado encima del cuerpo.
    const pm = modModels[0] ?? null;
    const ph = pm?.h ?? 0.2;
    const standH = B.hb + 0.03 + ph;
    const stand = box(B.w, standH, 0.014, shell);
    stand.position.set(0, standH / 2, -B.d / 2 - 0.007);
    const railS = box(Math.min(B.w - 0.04, (pm?.w ?? 0.28) + 0.06), 0.035, 0.008, mat(0xb8c0c8, { metalness: 0.7, roughness: 0.3 }));
    railS.position.set(0, B.hb + 0.03 + ph / 2, -B.d / 2 + 0.004);
    mg.add(stand, railS);
    if (pm) {
      pm.group.position.set(0, B.hb + 0.03 + ph / 2, -B.d / 2 + 0.008);
      pm.group.userData.panelDev = pm.id;
      pm.group.userData.panelSize = [pm.w, pm.h];
      mg.add(pm.group);
      // Del pie del PLC salen los cables a los bornes, por dentro del maletín.
      const wireK = mat(0x1d2025, { roughness: 0.6 });
      for (let k = 0; k < 6; k++) {
        const x = -pm.w / 2 + 0.03 + k * ((pm.w - 0.06) / 5);
        mg.add(run([[x, B.hb + 0.03, -B.d / 2 + 0.03], [x, B.hb + 0.006, -B.d / 2 + 0.035], [x * 0.9, B.hb - 0.02, -B.d / 2 + 0.05]], 0.0028, wireK));
      }
    }
    // Cable de alimentación del maletín: baja por atrás y va al pie del banco.
    const cordK = mat(0x1d2025, { roughness: 0.6 });
    const bx = B.x - B.w / 2 + 0.04;
    hinge.add(run([[bx, 0.05, B.z - B.d / 2 - 0.015], [bx, 0.006, B.z - B.d / 2 - 0.05], [bx - 0.05, 0.006, 0.06], [bx - 0.06, 0.02, 0.012]], 0.004, cordK));
    hinge.add(mg);
    mg.updateMatrix();
    fg.updateMatrix();
    modFace = { group: fg, toHinge: new THREE.Matrix4().multiplyMatrices(mg.matrix, fg.matrix) };
    modBox = { x1: B.x - B.w / 2, x2: B.x + B.w / 2, z1: B.z - B.d / 2 - 0.02, z2: B.z + B.d / 2, zBack: B.z - B.d / 2, d: B.d, hf: B.hf, hb: B.hb, standH, zs: B.z };
  }
  /** Alto del maletín en (x, z) del frente del tablero (null: no está ahí). */
  const modTop = (x, z) => {
    const M = 0.015;
    const b = modBox;
    if (!b || x < b.x1 - M || x > b.x2 + M || z < b.z1 - M || z > b.z2 + M) return null;
    if (z < b.zBack) return b.standH;
    return b.hf + ((b.hb - b.hf) * Math.min(b.d, Math.max(0, b.zs + b.d / 2 - z))) / b.d;
  };
  if (kit) {
    const holeM = mat(0x0d0f12, { roughness: 0.9 });
    const nutM = mat(0xb8c0c8, { metalness: 0.7, roughness: 0.3 });
    // Bornes de un grupo en su plano (el tablero o la cara del maletín):
    // x, y en el plano (it.x/it.y en el tablero, it.u/it.v en el maletín).
    const addJacks = (grp, parent, toHinge) => {
      const its = grp.items.map((it) => ({ ...it, x: it.x ?? it.u, y: it.y ?? it.v }));
      const first = its[0];
      if (first && grp.title) {
        const tw = Math.max(0.1, grp.title.length * 0.0145);
        const tt = plate(tw, 0.028, grp.title.toUpperCase(), { bg: "rgba(0,0,0,0)", fg: "#1a1d21", font: "bold 44px sans-serif", px: Math.round(tw * 2560) });
        const ys = Math.max(...its.map((it) => it.y));
        tt.position.set(first.x - 0.014 + tw / 2, grp.titleY ?? ys + (its.some((it) => it.dev) ? 0.058 : 0.04), 0.004);
        parent.add(tt);
      }
      // Nombre del equipo sobre sus bornes (SB1 sobre 13 y 14).
      const byDev = new Map();
      for (const it of its) if (it.dev) byDev.set(`${it.dev}@${it.y}`, [...(byDev.get(`${it.dev}@${it.y}`) ?? []), it]);
      for (const [key, dv] of byDev) {
        const xs = dv.map((it) => it.x);
        const w = Math.max(0.05, Math.max(...xs) - Math.min(...xs) + 0.03);
        const dl = plate(w, 0.024, key.split("@")[0], { bg: "rgba(0,0,0,0)", fg: "#1a1d21", font: "bold 84px sans-serif", px: Math.round(w * 5120) });
        dl.position.set((Math.min(...xs) + Math.max(...xs)) / 2, dv[0].y + 0.026, 0.004);
        parent.add(dl);
      }
      for (const it of its) {
        const jg = new THREE.Group();
        jg.position.set(it.x, it.y, 0);
        const hex = window.JwsimLab?.jackHex?.(it.color) ?? 0x23272d;
        const body = cyl(0.0075, 0.012, mat(hex, { roughness: 0.4 }), 18);
        body.rotation.x = Math.PI / 2;
        body.position.z = 0.006;
        const nut = new THREE.Mesh(new THREE.TorusGeometry(0.0085, 0.0015, 6, 18), nutM);
        nut.position.z = 0.001;
        const hole = cyl(0.0024, 0.002, holeM, 12);
        hole.rotation.x = Math.PI / 2;
        hole.position.z = 0.0122;
        // Zona de clic: todo el contorno del borne (invisible; no hace falta
        // acertar al agujero). Corta: larga, mirando en ángulo tapaba al vecino.
        // Las clavijas enchufadas también cuentan como su borne (bananaCord).
        const hit = new THREE.Mesh(new THREE.CylinderGeometry(0.0155, 0.0155, 0.024, 16), JACK_HIT_MAT);
        hit.rotation.x = Math.PI / 2;
        hit.position.z = 0.012;
        const halo = new THREE.Mesh(new THREE.TorusGeometry(0.0118, 0.0024, 8, 32), JACK_HALO.hover);
        halo.position.z = 0.003;
        halo.visible = false;
        halo.renderOrder = 6;
        jg.add(body, nut, hole, hit, halo);
        const tl = plate(0.05, 0.02, it.short ?? it.label, { bg: "rgba(0,0,0,0)", fg: "#1a1d21", font: "bold 64px sans-serif" });
        tl.position.set(0, it.up ? 0.02 : -0.02, 0.003);
        jg.add(tl);
        jg.userData.focusId = it.end.slice(0, it.end.indexOf("."));
        parent.add(jg);
        // Marco del borne en el frente del tablero: punto, normal (hacia
        // donde sale la clavija) y «abajo» en su plano (hacia donde cae el cable).
        const p = new THREE.Vector3(it.x, it.y, 0);
        const n = new THREE.Vector3(0, 0, 1);
        const dn = new THREE.Vector3(0, -1, 0);
        if (toHinge) {
          p.applyMatrix4(toHinge);
          n.transformDirection(toHinge);
          dn.transformDirection(toHinge);
        }
        // Clave del borne: su borne de equipo; el de la fila paralela, «#2».
        const key = window.JwsimLab?.jackKey?.(it) ?? it.end;
        jackAt.set(key, { key, end: it.end, x: p.x, y: p.y, p, n, dn, color: it.color, label: it.label, parent, lx: it.x, ly: it.y });
        labJacks.push({ key, end: it.end, idx: it.idx ?? 1, mesh: body, hit, halo, group: jg, x: it.x, y: it.y, short: it.short ?? "", label: it.label, color: it.color, face: parent !== hinge, edited: !!it.edited });
      }
    };
    for (const grp of kit.jacks ?? []) addJacks(grp, hinge, null);
    if (modFace) for (const grp of kit.module.jacks ?? []) addJacks(grp, modFace.group, modFace.toHinge);
  }
  // Laboratorio: símbolos pintados (palancas y bobinas de los relés) y cajas
  // (la botonera, con sus pulsadores por delante).
  if (kit) {
    const inkM = mat(0x1a1d21, { roughness: 0.8 });
    const seg2 = (a, b) => {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const m = box(0.0028, len, 0.001, inkM);
      m.position.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0.0015);
      m.rotation.z = Math.atan2(b[1] - a[1], b[0] - a[0]) - Math.PI / 2;
      hinge.add(m);
    };
    for (const dc of kit.decals ?? []) {
      if (dc.line) seg2(dc.line[0], dc.line[1]);
      if (dc.rect) {
        const [x, y, w, h] = dc.rect;
        seg2([x - w / 2, y - h / 2], [x + w / 2, y - h / 2]);
        seg2([x - w / 2, y + h / 2], [x + w / 2, y + h / 2]);
        seg2([x - w / 2, y - h / 2], [x - w / 2, y + h / 2]);
        seg2([x + w / 2, y - h / 2], [x + w / 2, y + h / 2]);
      }
    }
    for (const b of kit.boxes ?? []) {
      const shellB = box(b.w, b.h, b.d - 0.004, mat(0x3a3f46, { roughness: 0.6 }));
      shellB.position.set(b.x, b.y, (b.d - 0.004) / 2);
      const lid = box(b.w - 0.008, b.h - 0.008, 0.004, mat(0xe6e8eb, { roughness: 0.5 }));
      lid.position.set(b.x, b.y, b.d - 0.002);
      hinge.add(shellB, lid);
    }
  }
  // Fusibles del banco: portafusible de riel con su tapa (clic: reponer) y una
  // ventana que se pone roja cuando el fusible se funde.
  const fuses = [];
  for (const f of kit?.fuses ?? []) {
    const fg = new THREE.Group();
    fg.position.set(f.x, f.y, 0);
    fg.userData.focusId = f.id;
    const baseF = box(0.036, 0.1, 0.034, mat(0x2b2f35, { roughness: 0.6 }));
    baseF.position.set(0, 0, 0.017);
    const cap = box(0.028, 0.056, 0.012, mat(0x5b6168, { roughness: 0.5 }));
    cap.position.set(0, -0.012, 0.04);
    const win = box(0.016, 0.016, 0.004, new THREE.MeshStandardMaterial({ color: 0x2fae4f, emissive: 0x0f5a24, roughness: 0.3 }));
    win.position.set(0, 0.03, 0.0355);
    const tag = plate(0.05, 0.026, f.label, { bg: "rgba(0,0,0,0)", fg: "#1a1d21", font: "bold 90px sans-serif", px: 256 });
    tag.position.set(0, 0.07, 0.003);
    const sub = plate(0.1, 0.018, f.sub ?? "", { bg: "rgba(0,0,0,0)", fg: "#1a1d21", font: "bold 52px sans-serif", px: 512 });
    sub.position.set(0, -0.066, 0.003);
    fg.add(baseF, cap, win, tag, sub);
    hinge.add(fg);
    hits.push({ mesh: cap, id: f.id });
    hits.push({ mesh: baseF, id: f.id });
    fuses.push({ id: f.id, win, blown: null });
  }
  // Laboratorio electroneumático: bajo cada cilindro su 5/2 biestable con las
  // dos bobinas y las mangueras a las tapas; arriba, la letra del cilindro.
  if (kit?.pneu) {
    const P = kit.pneu;
    const s = P.scale;
    const bodyM = mat(0x3d4652, { roughness: 0.5, metalness: 0.3 });
    const coilM = mat(0x1d2025, { roughness: 0.6 });
    const hoseM = mat(0x2f8be0, { roughness: 0.4 });
    P.cylinders.forEach((_, i) => {
      const cx = P.centers[i];
      const vy = P.valveY;
      const body = box(0.08, 0.026, 0.03, bodyM);
      body.position.set(cx, vy, 0.016);
      const coils = [-1, 1].map((k) => {
        const c = box(0.024, 0.03, 0.032, coilM);
        c.position.set(cx + k * 0.052, vy, 0.017);
        return c;
      });
      hinge.add(body, ...coils);
      // Mangueras a las tapas trasera y delantera del cilindro (por debajo).
      const [lx, ly] = P.coords[i];
      const axisY = P.y + ly * s;
      const capBottom = axisY - (0.075 / 2) * s;
      for (const [k, capX] of [[-1, lx + 0.025], [1, lx + 0.425]]) {
        const px = P.x + capX * s;
        const sx = cx + k * 0.018;
        hinge.add(run([[sx, vy + 0.013, 0.016], [sx, vy + 0.04, 0.02], [px, capBottom - 0.02, 0.03], [px, capBottom, 0.035]], 0.0035, hoseM));
      }
      const letter = plate(0.07, 0.07, P.letters[i], { bg: "rgba(0,0,0,0)", fg: "#1a1d21", font: "bold 180px sans-serif", px: 256 });
      letter.position.set(cx, P.letterY ?? P.y + P.size[1] * s - 0.05, 0.01);
      hinge.add(letter);
    });
  }
  const termPts = new Map();
  wirePanel();
  g.userData.termPts = termPts;
  // Modo Diagnóstico: un punto por borne (se ven con el multímetro abierto),
  // candado y tarjeta en el interruptor general cuando se bloquea la energía.
  // Los puntos no se ven: solo el que está bajo el mouse (guía para apoyar la punta).
  const termMat = new THREE.MeshBasicMaterial({ color: 0x37d67a, transparent: true, opacity: 0, depthTest: false, depthWrite: false });
  const diagTerms = [...termPts].map(([end, t]) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.009, 10, 8), termMat);
    m.position.set(...t.pos);
    m.renderOrder = 5;
    m.visible = false;
    t.parent.add(m);
    return { end, mesh: m };
  });
  const main = row1.find((m) => /^(power-3ph|power-230vac|breaker)$/.test(base(devOfType(m.id)))) ?? row1[0];
  let lock = null;
  if (main) {
    const a = at.get(main.id);
    lock = padlock();
    lock.position.set(a.cx - main.w / 2 + 0.018, a.y - 0.005, zf + 0.1);
    lock.visible = false;
    g.add(lock);
  }
  const folio = bench ? [] : folioMeshes;
  /**
   * Cableado real: cada cable del esquema se tiende de borne a borne. Dentro
   * del tablero sale del borne a la canaleta más cercana (por dentro de las
   * canaletas no se ve); lo que va al campo pasa por una bornera de salida
   * al pie; los mandos de la puerta llegan por un mazo con espiral por la
   * bisagra hasta la canaleta vertical.
   */
  function wirePanel() {
    const API = window.JwsimScene;
    const devOfId = new Map(devs.map((d) => [d.id, d]));
    const split = (end) => [end.slice(0, end.indexOf(".")), end.slice(end.indexOf(".") + 1)];
    const used = new Map(); // borne -> cables que ya llegan (para separarlos)
    const nth = (key) => {
      const n = used.get(key) ?? 0;
      used.set(key, n + 1);
      return n;
    };
    const wireM = new Map();
    const wm = (hex) => {
      if (!wireM.has(hex)) wireM.set(hex, mat(hex, { roughness: 0.5 }));
      return wireM.get(hex);
    };
    // Gabinete mural: trazado de taller (tablero-ruteo.mjs). Cada cable a su
    // diámetro real, sale recto del borne, dobla con radio a la ranura de la
    // canaleta y sigue por la red de canaletas; de ahí salen su largo y el
    // llenado de cada canaleta.
    const EPL = COMPACT;
    // Sección de cada cable y sus avisos (app/lib/cable-seccion.cjs).
    const revision = EPL && window.JwsimCables ? window.JwsimCables.revisar(spec, { rangoBorne: (end) => rangoBorneDe(end, spec) }) : [];
    const rvOf = (w) => revision[(spec.wiring ?? []).indexOf(w)] ?? null;
    const secOf = (w) => rvOf(w)?.seccion ?? (Number(w?.seccion) > 0 ? Number(w.seccion) : 1.5);
    const R = EPL ? diametroCable(1.5) / 2 : 0.0032;
    const zIn = zf + Math.min(0.045, DS * 0.6); // los cables entran a la canaleta por su ranura
    const pasoRanura = libDuct ? (Number(libDuct.medidas_mm?.ranura_ancho) + Number(libDuct.medidas_mm?.diente_ancho)) / 1000 || 0 : 0;
    const tendidos = []; // un tendido por cable: sus dos puntas en la red de canaletas
    // Seguimiento de un cable (como la ruta resaltada de EPLAN): por cada cable
    // del esquema (su índice), los tramos que se dibujan solo para él (salida de
    // cada borne, recorrido por la puerta), su camino por las canaletas y el
    // espiral de la puerta por donde pasa.
    const rastro = new Map();
    let wCur = null;
    const traza = (c, padre) => {
      if (wCur == null) return;
      if (!rastro.has(wCur)) rastro.set(wCur, { tubos: [], ruta: null, mazo: null });
      rastro.get(wCur).tubos.push({ c, padre });
    };
    // Punteras: el color indica la sección (código habitual de taller).
    const PUNTERA = { 0.5: 0xf2f2f2, 0.75: 0x9aa1a9, 1: 0xd8282d, 1.5: 0x23272d, 2.5: 0x2a6fdb, 4: 0x9aa1a9, 6: 0xf2cf1d };
    const stubEpl = (p, hex, sec) => {
      const d = diametroCable(sec);
      const sg = Math.sign(p.toY - p.y) || -1;
      const k = nth(`${p.x.toFixed(4)},${p.y.toFixed(4)},${p.z.toFixed(4)}`);
      // Dos cables en un borne van lado a lado.
      const pos = [p.x + (k ? (k % 2 ? 1 : -1) * Math.ceil(k / 2) * d * 0.55 : 0), p.y, p.z];
      const duc = ductRects.find((r) => p.toY > r.y1 && p.toY < r.y2);
      const xs = duc && pasoRanura ? Math.min(duc.x2 - pasoRanura / 2, Math.max(duc.x1 + pasoRanura / 2, ranura(p.x, duc.x1, pasoRanura))) : p.x;
      // Cada cable de una ranura a su altura (uno sobre otro; llena la ranura y pasa al costado).
      const j = nth(`ranura:${xs.toFixed(4)},${sg},${duc ? duc.y1.toFixed(3) : p.toY.toFixed(3)}`);
      const fin = [xs + Math.floor(j / 6) * d, p.toY, zIn + 0.008 - (j % 6) * d * 1.05];
      const sale = p.sale ?? [0, sg, 0];
      const s = salidaBorne({ pos, sale, fin, llega: [0, sg, 0], recto: Math.max(0.008, d * 2.5), orto: true });
      const c = curvaTaller(s.puntos, Math.max(0.004, d * 2));
      g.add(new THREE.Mesh(tuboTaller(c, d / 2), wm(hex)));
      traza(c, g);
      const n = Math.hypot(...sale) || 1;
      const pun = cyl(d * 0.62, 0.006, wm(PUNTERA[sec] ?? 0x23272d), 8);
      pun.position.set(pos[0] + (sale[0] / n) * 0.003, pos[1] + (sale[1] / n) * 0.003, pos[2] + (sale[2] / n) * 0.003);
      pun.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(sale[0] / n, sale[1] / n, sale[2] / n));
      g.add(pun);
      return { x: xs, y: duc ? (duc.y1 + duc.y2) / 2 : p.toY, extra: s.largo, fin };
    };
    // Bornes donde se apoyan las puntas del multímetro (modo Diagnóstico).
    const mark = (end, parent, x, y, z) => {
      if (!termPts.has(end)) termPts.set(end, { parent, pos: [x, y, z] });
    };
    // Borne de un equipo del riel: punto, y canaleta hacia la que sale.
    const railEnd = (end) => {
      const [id, tid] = split(end);
      const dev = devOfId.get(id);
      let a = at.get(id);
      const guest = !a && dev?.mount ? at.get(dev.mount) : null;
      if (guest) a = guest;
      if (!a) return null;
      const m = a.m;
      if (m.terms?.[tid]) {
        const [lx, ly, lz, up, dir] = m.terms[tid];
        // Con ficha: el cable sale en contra de la dirección de entrada del borne.
        return { x: a.cx + lx, y: a.y + ly, z: zf + lz, toY: up ? a.upY - DS / 2 + 0.008 : a.downY + DS / 2 - 0.008, ...(Array.isArray(dir) ? { sale: dir.map((v) => -v) } : {}) };
      }
      const t = API?.terminalOf?.(end);
      if (!t) return null;
      const x = a.cx - m.w / 2 + t.fx * m.w;
      // Térmico acoplado: sus bornes de entrada van por dentro del contactor.
      if (guest && t.side === "t") return { hidden: true };
      const up = guest ? false : t.side === "t";
      return { x, y: up ? a.y + (m.up ?? m.h / 2) : a.y - (m.down ?? m.h / 2), z: zf + 0.075, toY: up ? a.upY - DS / 2 + 0.008 : a.downY + DS / 2 - 0.008 };
    };
    const stub = (p, hex) => {
      const k = nth(`${p.x.toFixed(3)},${p.y.toFixed(3)}`);
      const x = p.x + k * 0.005;
      if (kit) {
        // Sale del borne hacia la canaleta y entra por su ranura en una curva.
        const sg = Math.sign(p.toY - p.y) || -1;
        const dy = Math.abs(p.toY - p.y);
        const c = new THREE.CatmullRomCurve3([
          new THREE.Vector3(x, p.y, p.z),
          new THREE.Vector3(x, p.y + sg * Math.min(0.012, dy * 0.3), p.z),
          new THREE.Vector3(x, p.y + sg * dy * 0.75, (p.z + zIn) / 2 + 0.004),
          new THREE.Vector3(x, p.toY + sg * 0.012, zIn),
        ]);
        g.add(new THREE.Mesh(new THREE.TubeGeometry(c, 16, R, 6, false), wm(hex)));
        return;
      }
      g.add(run([[x, p.y, p.z], [x, p.y + Math.sign(p.toY - p.y) * 0.012, p.z], [x, p.toY, zIn]], R, wm(hex)));
    };
    // Bornera de salida: una borna por cada borne de campo.
    const tbs = [];
    const tbOf = new Map();
    const tbIdx = (end) => {
      if (!tbOf.has(end)) {
        tbOf.set(end, tbs.length);
        tbs.push({ end, hexes: [] });
      }
      return tbOf.get(end);
    };
    // Mandos de la puerta: el cable sale del bloque de contactos y baja por
    // el borde de la bisagra hasta el mazo.
    let loomY = H * 0.42;
    let doorWires = 0;
    // Mazos de la puerta (gabinete mural): uno de corriente continua (24 VDC,
    // entradas, PT100, RS-485) y otro de alterna (salidas, pilotos,
    // zumbador), separados para no llevar DC junto a AC.
    const nuevoMazo = (dy) => ({ rows: 0, n: 0, boca: 0, dy, canales: new Map(), tronco: { x1: 1, x2: 0, y1: 9, y2: -9, zs: 0 } });
    const doorBundles = { ac: nuevoMazo(-0.0125), dc: nuevoMazo(0.0125) };
    // Plano del primer carril: sobre la cara interior de la puerta, apoyado
    // en bases adhesivas.
    const Z_CARA = -0.012;
    const Z_MAZO = Z_CARA - R - 0.0035;
    // Espiral del mazo (gabinete mural): boca junto a la bisagra, eje y radio.
    // Distancia mínima del mazo al doblez de la puerta (canto, burlete).
    const MARGEN_DOBLEZ = 0.042;
    const BOCA = 0.026;
    const RADIO_ESP = 0.0095;
    const Z_ESP = Z_MAZO - 0.006;
    // Filas de mandos de la puerta (por altura), de arriba abajo.
    let filasCache = null;
    const filasPuerta = () => {
      if (filasCache) return filasCache;
      const filas = [];
      for (const q of doorAt.values()) {
        const hq = q.h ?? 0.05 * (q.s ?? 1);
        const f = filas.find((r) => Math.abs(r.cy - q.cy) < 0.04);
        if (f) {
          f.top = Math.max(f.top, q.cy + hq / 2);
          f.bot = Math.min(f.bot, q.cy - hq / 2);
        } else filas.push({ cy: q.cy, top: q.cy + hq / 2, bot: q.cy - hq / 2 });
      }
      filasCache = filas.sort((a, b) => b.cy - a.cy);
      return filasCache;
    };
    // Gabinete mural: el mazo baja a la bisagra por debajo de la última fila
    // de mandos, así todos los cables bajan por el tronco en el mismo sentido
    // (sin cruces ni nudos al doblar hacia la bisagra).
    // Gabinete mural: el mazo cruza la bisagra a media altura de la puerta
    // (como en los tableros reales: el lazo trabaja menos al abrir), por el
    // hueco entre filas de mandos más cercano al centro.
    if (EPL && !bench && doorAt.size) {
      const f = filasPuerta();
      const huecos = f.slice(1).map((r, i) => (f[i].bot + r.top) / 2);
      const centro = H / 2;
      loomY = huecos.length ? huecos.reduce((a, b) => (Math.abs(b - centro) < Math.abs(a - centro) ? b : a)) : centro;
    }
    const DC_END = /\.(24VDC|M0|M1|I\d+_\d+|PT\d+_\d+|RS485_\w+|\+V\d?|-V\d?)$/;
    const esDC = (w) => {
      const pid = rvOf(w)?.proteccion?.id;
      if (pid && base(devOfId.get(pid)?.type) === "power-24vdc") return true;
      return [w.from, w.to].some((e) => DC_END.test(e) || base(devOfId.get(split(e)[0])?.type) === "power-24vdc");
    };
    // Dónde está el borne de un mando de la puerta y por qué canal sale.
    const geoPuerta = (end) => {
      const [id, tid] = split(end);
      const p = doorAt.get(id);
      const t = API?.terminalOf?.(end);
      // Borne sin posición en el símbolo (p. ej. PT100 de una variante del
      // controlador): repartidos por el canto en el orden de sus bornes, no
      // todos al mismo punto.
      const tids = t ? null : tidsOf(id);
      const fx = t ? t.fx : (Math.max(0, tids.indexOf(tid)) + 0.5) / Math.max(1, tids.length);
      const up = t ? t.side === "t" : true;
      const ks = p.s ?? 1; // mando a escala (gabinete mural)
      const hw = (p.w ?? 0.044 * ks) * (p.w ? 0.8 : 1);
      // Con ficha de la biblioteca (o bornes 3D de la variante del
      // controlador): el borne real, detrás de la puerta.
      const lt = p.terms?.[tid] ?? null;
      const x = lt ? p.cx + lt[0] : p.cx - hw / 2 + fx * hw;
      // Equipo sin ficha con caja (PLC de la puerta): el borne en el canto de
      // la caja, por fuera; si no, el cable salía de adentro y la atravesaba.
      const y = lt ? p.cy + lt[1] : p.cy + (up ? 1 : -1) * (p.h ? (EPL && !bench ? p.h / 2 + 0.002 : p.h / 2 - 0.01) : 0.026 * ks);
      let fi = 0;
      let yCh = 0;
      let arriba = up;
      if (EPL && !bench) {
        const filas = filasPuerta();
        fi = filas.reduce((bi, f, i) => (Math.abs(f.cy - p.cy) < Math.abs(filas[bi].cy - p.cy) ? i : bi), 0);
        const fila = filas[fi];
        arriba = lt ? (typeof lt[3] === "boolean" ? lt[3] : lt[1] >= 0) : up;
        // Regleta lateral (PT100 del controlador): sube al canal de arriba y va
        // con el resto de la continua (24 V, entradas), como en un tablero real.
        if (lt?.[4] && lt[4][0] !== 0) arriba = true;
        yCh = arriba
          ? fi > 0 ? (filas[fi - 1].bot + fila.top) / 2 : fila.top + 0.022
          : fi < filas.length - 1 ? (fila.bot + filas[fi + 1].top) / 2 : fila.bot - 0.022;
        // Lejos del doblez de la puerta (marco y burlete): sobre la lámina plana.
        yCh = Math.max(MARGEN_DOBLEZ, Math.min(H - MARGEN_DOBLEZ, yCh));
      }
      return { id, tid, p, t, up, ks, hw, lt, x, y, fi, arriba, yCh };
    };
    // Gabinete mural: plan de los troncos junto a la bisagra. Cada canal
    // horizontal tiene su franja; los canales más lejos del mazo van más
    // cerca de la bisagra, así el que llega después no cruza a los que ya
    // pasan. Todo cabe entre la bisagra y la primera columna de mandos.
    const d2 = R * 2 * 1.15;
    const plan = { ac: new Map(), dc: new Map() };
    if (EPL && !bench && doorAt.size) {
      for (const w of spec.wiring ?? []) {
        if (!w?.from || !w?.to) continue;
        for (const e of [w.from, w.to]) {
          const id = split(e)[0];
          if (!doorAt.has(id) || at.has(id) || at.has(devOfId.get(id)?.mount)) continue;
          const b = plan[esDC(w) ? "dc" : "ac"];
          const k = Math.round(geoPuerta(e).yCh * 1000);
          b.set(k, (b.get(k) ?? 0) + 1);
        }
      }
      const libre = Math.min(...[...doorAt.values()].map((q) => q.cx - (q.w ?? 0.05 * (q.s ?? 1)) / 2)) - 0.006;
      const X0 = MARGEN_DOBLEZ;
      const GAPB = 0.005;
      const orden = (b) => [...b.keys()].sort((a, c) => Math.abs(c / 1000 - loomY) - Math.abs(a / 1000 - loomY));
      let maxCols = 3;
      const ancho = (mc) => [...plan.ac.values(), ...plan.dc.values()].reduce((s, n) => s + Math.min(mc, n), 0) * d2 + GAPB;
      while (maxCols > 1 && X0 + ancho(maxCols) > libre) maxCols--;
      let x = X0;
      // DC junto a la bisagra (su espiral va arriba), AC por fuera (abajo):
      // así los que bajan a cada espiral no se cruzan en la boca.
      for (const nombre of ["dc", "ac"]) {
        const b = plan[nombre];
        const franjas = new Map();
        let capas = 0;
        for (const k of orden(b)) {
          const cols = Math.min(maxCols, b.get(k));
          franjas.set(k, { x, cols });
          capas = Math.max(capas, Math.ceil(b.get(k) / cols));
          x += cols * d2;
        }
        plan[nombre] = { franjas, capas };
        x += GAPB;
      }
    }
    const doorEnd = (end, hex, dc = false) => {
      const doorBundle = doorBundles[dc ? "dc" : "ac"];
      const { id, p, up, ks, lt, y, fi, arriba, yCh } = geoPuerta(end);
      let { x } = geoPuerta(end);
      const k = EPL && !bench ? doorBundle.n++ : doorWires;
      doorWires++;
      // Cada cable con su propio carril, a más de un diámetro del vecino (si no,
      // los tubos se cruzan y los colores parpadean): en la salida del mando,
      // uno por cable de ese lado; en la bajada por la bisagra, una grilla de
      // 6 columnas por capas.
      const side = `${id}|${up ? "t" : "b"}`;
      const j = nth(`door:${side}`);
      const GAP = 0.0062;
      const y2 = y + (up ? 1 : -1) * (0.006 + j * GAP);
      const xe = 0.026 + (k % 6) * GAP;
      const zb = -0.05 - Math.floor(k / 6) * GAP;
      // Gabinete mural: el cable sale recto hacia atrás del borne, dobla con
      // radio y se suma al mazo de la puerta, peinado en filas de 4 a la
      // altura de la bisagra; el mazo corre hacia la bisagra con precintos.
      if (EPL && !bench) {
        // Como en un tablero real: nada cuelga. El cable sale del borne hacia
        // el canto del mando, se apoya en la cara interior de la puerta y
        // corre por un canal horizontal entre filas de mandos hasta el tronco
        // vertical junto a la bisagra; DC y AC en carriles y troncos aparte.
        const dc = doorBundle === doorBundles.dc;
        const d = d2;
        const hh = p.h ?? 0.05 * ks;
        const kCh = Math.round(yCh * 1000);
        const kc = nth(`canal:${dc ? "dc" : "ac"}:${kCh}`);
        const sgL = dc ? -1 : 1; // AC sobre el centro del canal, DC bajo él
        const yL = yCh + sgL * (0.004 + (kc % 3) * d);
        const zL = Z_MAZO - Math.floor(kc / 3) * d;
        // Tronco: la franja del canal (ver plan); varias columnas y, si no
        // alcanzan, capas hacia adentro.
        const fr = plan[dc ? "dc" : "ac"].franjas?.get(kCh) ?? { x: 0.03, cols: 3 };
        const xv = fr.x + (kc % fr.cols) * d;
        const zT = Z_MAZO - Math.floor(kc / fr.cols) * d;
        // Borne de entrada lateral (regleta enchufable del controlador): el
        // cable sale por el canto; si no, recto hacia atrás del borne.
        const sale = lt?.[4] ?? null;
        const z0 = lt ? (sale ? lt[2] : lt[2] - 0.004) : -0.05;
        const sy = yL > y ? 1 : -1;
        // Canto del mando por donde sale el cable (por detrás de su cuerpo).
        const yE = p.cy + sy * (hh / 2 + 0.003);
        const xs = x;
        // Salida lateral: cada cable en su columna, el del tornillo más cerca
        // del canal por dentro, así los de una regleta no se cruzan.
        if (sale) {
          const cab = new Set(tidsOf(id));
          const mios = Object.entries(p.terms)
            .filter(([t, v]) => cab.has(t) && v[4] && v[4][0] === sale[0] && Math.sign(yCh - (p.cy + v[1])) === sy)
            .sort((u, v) => Math.abs(yCh - p.cy - u[1][1]) - Math.abs(yCh - p.cy - v[1][1]))
            .map(([t]) => t);
          const jl = Math.max(0, mios.indexOf(split(end)[1]));
          x = x + sale[0] * (0.007 + jl * d);
        }
        const s = sale
          ? salidaBorne({ pos: [xs, y, z0], sale, fin: [x, yE, z0], llega: [0, sy, 0], recto: 0.004, orto: true })
          : salidaBorne({ pos: [x, y, z0], sale: [0, 0, -1], fin: [x, yE, z0 - 0.004], llega: [0, sy, 0], recto: 0.005, orto: true });
        const r = 0.01; // radio de cada doblez
        const yLoom = loomY + doorBundle.dy;
        // Lugar del cable dentro del espiral: centro y anillos alrededor.
        const kb = doorBundle.boca++;
        const anillo = kb === 0 ? 0 : kb <= 6 ? 1 : 2;
        const enAnillo = kb === 0 ? 0 : kb <= 6 ? kb - 1 : kb - 7;
        const ra = [0, 2.2 * R, 4.3 * R][anillo];
        const ang = (enAnillo / (anillo === 1 ? 6 : 12)) * Math.PI * 2 + anillo * 0.3;
        const oy = Math.min(ra, RADIO_ESP - R * 1.1) * Math.cos(ang);
        const oz = Math.min(ra, RADIO_ESP - R * 1.1) * Math.sin(ang);
        // Altura final del cable en el tronco: la de su lugar en el espiral
        // (hacia ahí baja o sube, sin pasarse y volver).
        const yB = yLoom + oy;
        const vy = yB > yL ? 1 : -1;
        // El tramo de AC (tronco de afuera) que dobla hacia la bisagra pasa por
        // encima del tronco de DC.
        const zG = !dc ? Math.min(zT, Z_MAZO - (plan.dc.capas ?? 1) * d - d * 0.4) : zT;
        // Como lo tiende un tablerista: baja en diagonal (45°) a la cara de
        // la puerta, recto al canal, quiebre a 90° hacia el tronco y otro
        // hacia el espiral; cada quiebre doblado con radio.
        const zE = Z_ESP + oz;
        const boca = [BOCA - 0.004, yB, zE - 0.004];
        const sE = s.puntos.at(-1);
        const dz = Math.min(Math.abs(zL - sE[2]), Math.abs(yL - sE[1]) * 0.6);
        const pts = [
          ...s.puntos,
          [x, sE[1] + sy * dz, zL],
          [x, yL, zL],
          [xv, yL, zL],
          ...(Math.abs(zT - zL) > 1e-4 && Math.abs(yB - yL) > 0.004 ? [[xv, yL + vy * Math.min(Math.abs(zT - zL), Math.abs(yB - yL) * 0.3), zT]] : []),
          // Baja (o sube) por el tronco hasta la altura de su lugar en el
          // espiral y dobla a 90° hacia la boca. Hacia la boca va siempre en
          // un solo sentido (x y z sin ir y volver): así no hace rulo.
          [xv, yB, zT],
          ...(xv - (BOCA + 0.006) > 0.012 ? [[(xv + BOCA + 0.006) / 2, yB, Math.min(Math.max(zG, Math.min(zT, zE)), Math.max(zT, zE))]] : []),
          // Boca del espiral: todos los cables juntos, dentro de su radio,
          // y siguen por adentro del espiral.
          [BOCA + 0.006, yB, zE],
          boca,
        ];
        const c = curvaTaller(pts, r * 0.7);
        hinge.add(new THREE.Mesh(tuboTaller(c, R * 0.9), wm(hex)));
        traza(c, hinge);
        // Punta en la boca (en la puerta): ahí empalma el hilo del resaltado
        // que sigue por dentro del espiral.
        if (wCur != null && rastro.has(wCur)) rastro.get(wCur).boca = boca;
        // Para los precintos y bases: cada canal y el tronco.
        const ch = doorBundle.canales.get(yCh) ?? { y1: yL, y2: yL, x2: x, zs: zL };
        ch.y1 = Math.min(ch.y1, yL);
        ch.y2 = Math.max(ch.y2, yL);
        ch.x2 = Math.max(ch.x2, x - r);
        ch.zs = Math.min(ch.zs, zL);
        doorBundle.canales.set(yCh, ch);
        const tr = doorBundle.tronco;
        tr.x1 = Math.min(tr.x1, xv);
        tr.x2 = Math.max(tr.x2, xv);
        tr.y1 = Math.min(tr.y1, yL, yLoom);
        tr.y2 = Math.max(tr.y2, yL, yLoom);
        tr.zs = Math.min(tr.zs, zT);
        doorBundle.rows = Math.max(doorBundle.rows, 1);
        mark(end, hinge, xs, y, z0 - 0.004);
        return id;
      }
      // Banco: el cable sube por detrás del mando hasta la canaleta de abajo del riel.
      if (bench) hinge.add(run([[x, y, -0.03], [x, yLow - y0 - 0.03, -0.03]], R * 0.85, wm(hex)));
      else hinge.add(run([[x, y, lt ? lt[2] - 0.004 : -0.05], [x, y2, zb], [xe, y2, zb], [xe, loomY, zb]], R * 0.85, wm(hex)));
      mark(end, hinge, x, y, bench ? -0.012 : lt ? lt[2] - 0.008 : -0.058);
      return id;
    };
    // Gabinete mural: cable entre dos mandos de la misma puerta (salida del
    // controlador a un piloto, puente entre comunes): se queda en la puerta,
    // por los canales y el tronco, sin pasar por el espiral al tablero.
    const doorLocal = (eA, eB, hex, dc, w) => {
      const d = d2;
      const r = 0.01;
      const ga = geoPuerta(eA);
      const gb = geoPuerta(eB);
      const bun = doorBundles[dc ? "dc" : "ac"];
      // Puente entre dos bornes de la misma regleta lateral: por detrás de ella.
      if (ga.id === gb.id && ga.lt?.[4] && gb.lt?.[4] && ga.lt[4].join() === gb.lt[4].join()) {
        const sa = ga.lt[4];
        const pa = [ga.x, ga.y, ga.lt[2]];
        const pb = [gb.x, gb.y, gb.lt[2]];
        const off = (q, k) => [q[0] + sa[0] * k, q[1] + sa[1] * k, q[2] - 0.002];
        const c = new THREE.CatmullRomCurve3([pa, off(pa, 0.004), off(pa, 0.007), off(pb, 0.007), off(pb, 0.004), pb].map((q) => new THREE.Vector3(...q)), false, "centripetal");
        hinge.add(new THREE.Mesh(new THREE.TubeGeometry(c, 48, R * 0.9, 6, false), wm(hex)));
        traza(c, hinge);
        if (EPL) tendidos.push({ w, local: c.getLength() });
        mark(eA, hinge, pa[0], pa[1], pa[2] - 0.004);
        mark(eB, hinge, pb[0], pb[1], pb[2] - 0.004);
        return;
      }
      const lane = (g) => {
        const kCh = Math.round(g.yCh * 1000);
        const kc = nth(`canal:${dc ? "dc" : "ac"}:${kCh}`);
        const fr = plan[dc ? "dc" : "ac"].franjas?.get(kCh) ?? { x: 0.04, cols: 3 };
        return { kCh, yL: g.yCh + (dc ? -1 : 1) * (0.004 + (kc % 3) * d), zL: Z_MAZO - Math.floor(kc / 3) * d, xv: fr.x + (kc % fr.cols) * d, zT: Z_MAZO - Math.floor(kc / fr.cols) * d };
      };
      const sal = (g, yL) => {
        const { p, lt, y, ks } = g;
        let x = g.x;
        const hh = p.h ?? 0.05 * ks;
        const sale = lt?.[4] ?? null;
        const z0 = lt ? (sale ? lt[2] : lt[2] - 0.004) : -0.05;
        const sy = yL > y ? 1 : -1;
        const yE = p.cy + sy * (hh / 2 + 0.003);
        const xs = x;
        if (sale) x += sale[0] * (0.007 + nth(`lat:${g.id}|${sale[0]}|${sy}`) * d);
        const s = sale
          ? salidaBorne({ pos: [xs, y, z0], sale, fin: [x, yE, z0], llega: [0, sy, 0], recto: 0.004, orto: true })
          : salidaBorne({ pos: [x, y, z0], sale: [0, 0, -1], fin: [x, yE, z0 - 0.004], llega: [0, sy, 0], recto: 0.005, orto: true });
        mark(g === ga ? eA : eB, hinge, xs, y, z0 - 0.004);
        return { pts: s.puntos, x, sy, yE, z0 };
      };
      const la = lane(ga);
      const mismo = Math.round(ga.yCh * 1000) === Math.round(gb.yCh * 1000);
      const lb = mismo ? la : lane(gb);
      const A = sal(ga, la.yL);
      const B = sal(gb, lb.yL);
      // Baja en diagonal (45°) a la cara de la puerta y recto hasta el canal.
      const baja = (S, yL, zL) => {
        const e = S.pts.at(-1);
        const dz = Math.min(Math.abs(zL - e[2]), Math.abs(yL - e[1]) * 0.6);
        return [[S.x, e[1] + S.sy * dz, zL], [S.x, yL, zL]];
      };
      let medio;
      if (mismo) {
        medio = [...baja(A, la.yL, la.zL), ...baja(B, la.yL, la.zL).reverse()];
      } else {
        const xv = Math.min(la.xv, lb.xv);
        medio = [
          ...baja(A, la.yL, la.zL),
          [xv, la.yL, la.zT],
          [xv, lb.yL, la.zT],
          ...baja(B, lb.yL, lb.zL).reverse(),
        ];
        const tr = bun.tronco;
        tr.x1 = Math.min(tr.x1, xv);
        tr.x2 = Math.max(tr.x2, xv);
        tr.y1 = Math.min(tr.y1, la.yL, lb.yL);
        tr.y2 = Math.max(tr.y2, la.yL, lb.yL);
        tr.zs = Math.min(tr.zs, la.zT);
      }
      const pts = [...A.pts, ...medio, ...[...B.pts].reverse()];
      const c = curvaTaller(pts, r * 0.7);
      hinge.add(new THREE.Mesh(tuboTaller(c, R * 0.9), wm(hex)));
      traza(c, hinge);
      if (EPL) tendidos.push({ w, local: c.getLength() });
      for (const [g, l, S] of [[ga, la, A], [gb, lb, B]]) {
        const ch = bun.canales.get(g.yCh) ?? { y1: l.yL, y2: l.yL, x2: S.x, zs: l.zL };
        ch.y1 = Math.min(ch.y1, l.yL);
        ch.y2 = Math.max(ch.y2, l.yL);
        ch.x2 = Math.max(ch.x2, S.x - r);
        ch.zs = Math.min(ch.zs, l.zL);
        bun.canales.set(g.yCh, ch);
      }
      bun.rows = Math.max(bun.rows, 1);
      doorWires++;
    };
    // Clavijas ya enchufadas en cada borne banana (la siguiente va encima).
    const stackAt = new Map();
    const plcId = devs.find((d) => d.type === "jwsim/jwplc-basic")?.id ?? "plc";
    const kEnd = (e) => (e.startsWith("plc.") ? `${plcId}${e.slice(3)}` : e);
    const factory = new Set((kit?.wiring ?? []).flatMap((w) => [`${kEnd(w.from)}|${kEnd(w.to)}`, `${kEnd(w.to)}|${kEnd(w.from)}`]));
    // Laboratorio: las puntas del multímetro se apoyan en los bornes banana.
    for (const [, j] of jackAt) mark(j.end, j.parent, j.lx, j.ly, 0.016);
    // Laboratorio: cada borne banana del PLC o de la fuente está cableado de
    // fábrica por detrás; se ve el cable que sale del borne a la canaleta.
    if (kit) {
      for (const [end, j] of jackAt) {
        if (!at.has(split(end)[0])) continue;
        const p = railEnd(end);
        if (p && !p.hidden) stub(p, window.JwsimLab?.jackHex?.(j.color) ?? 0x23272d);
      }
    }
    for (const w of spec.wiring ?? []) {
      if (!w?.from || !w?.to) continue;
      wCur = EPL && !bench ? spec.wiring.indexOf(w) : null;
      const hex = new THREE.Color(API?.wireHex?.(w) ?? "#2a2e35").getHex();
      // Cable banana: de borne a borne, colgando por delante del tablero.
      // Cada punta en su borne (w.lab: en qué fila, la 1 o la paralela).
      const kOf = (e, i) => (i > 1 && jackAt.has(`${e}#${i}`) ? `${e}#${i}` : e);
      const ka0 = kOf(w.from, Number(w.lab?.[0]) || 1);
      const kb0 = kOf(w.to, Number(w.lab?.[1]) || 1);
      const ja = jackAt.get(ka0);
      const jb = jackAt.get(kb0);
      // Cable de fábrica entre dos bornes (el maletín del PLC a la fuente del
      // banco): va por dentro, no es un cable banana.
      if (ja && jb && factory.has(`${w.from}|${w.to}`)) continue;
      if (ja && jb) {
        const ka = stackAt.get(ka0) ?? 0;
        const kb = stackAt.get(kb0) ?? 0;
        stackAt.set(ka0, ka + 1);
        stackAt.set(kb0, kb + 1);
        cords.push(bananaCord(ja, jb, hex, w, ka, kb));
        continue;
      }
      const ends = [w.from, w.to];
      const kind = ends.map((e) => {
        const id = split(e)[0];
        if (at.has(id) || at.has(devOfId.get(id)?.mount)) return "rail";
        if (doorAt.has(id)) return "door";
        return "field";
      });
      if (kind[0] === "field" && kind[1] === "field") continue;
      // Laboratorio: lo que va a un equipo de la placa (bobina, final de carrera)
      // está cableado por dentro del banco (sin bornera de salida a la planta).
      if (kit && kind.includes("field")) continue;
      if (EPL && !bench && kind[0] === "door" && kind[1] === "door") {
        doorLocal(w.from, w.to, hex, esDC(w), w);
        continue;
      }
      const puntas = [null, null];
      ends.forEach((e, i) => {
        if (kind[i] === "rail") {
          const p = railEnd(e);
          if (p && !p.hidden) {
            if (EPL) puntas[i] = stubEpl(p, hex, secOf(w));
            else stub(p, hex);
            mark(e, g, p.x, p.y, p.z + 0.006);
          }
        } else if (kind[i] === "door") {
          doorEnd(e, hex, esDC(w));
          if (wCur != null) {
            if (!rastro.has(wCur)) rastro.set(wCur, { tubos: [], ruta: null, mazo: null });
            rastro.get(wCur).mazo = esDC(w) ? "dc" : "ac";
          }
          // Hasta el mando: por la canaleta vertical al mazo, la bisagra y la puerta.
          const q = doorAt.get(split(e)[0]);
          puntas[i] = { x: vdX, y: y0 + loomY + doorBundles[esDC(w) ? "dc" : "ac"].dy, extra: 0.3 + Math.abs(q.cx) + Math.abs(q.cy - loomY), aprox: true };
        } else {
          const k = tbIdx(e);
          tbs[k].hexes.push(hex);
          puntas[i] = { tb: k };
        }
      });
      if (EPL) tendidos.push({ w, puntas });
    }
    wCur = null;
    g.userData.rastro = { cables: rastro, hinge };
    // Bornera de salida al pie: del lado de adentro sube a la canaleta, del
    // lado del campo baja al prensaestopa.
    // Gabinete mural: bornes de 2,5 mm² reales (6,2 mm) en el último riel, a
    // continuación de sus equipos.
    // Con biblioteca: bornes de paso de su ficha (gris; verde-amarillo para PE).
    const libTb = COMPACT ? libTipo("terminal", (f) => /gris/.test(f.id)) : null;
    const libTbPe = COMPACT ? libTipo("terminal", (f) => /tierra/.test(f.id)) : null;
    const tbTerm = (f) => (f?.bornes ?? []).find((b) => b.pos_mm?.[1] > 0)?.pos_mm ?? null;
    const pitch = libTb ? Number(libTb.medidas_mm.ancho) / 1000 : COMPACT ? 0.0062 : 0.0125;
    let tbX0 = hx1 + 0.02;
    let tbY = yTb;
    const lastRow = COMPACT ? g.userData.rows?.at(-1) : null;
    const x0 = g.userData.x0;
    if (x0) {
      tbX0 = x0.cx - 0.05 + 0.006 + pitch / 2;
      tbY = x0.y;
      const up = g.userData.ductsY?.filter((y) => y > tbY).sort((p, q) => p - q)[0];
      yTbDuct = up ?? tbY + 0.08;
    } else if (lastRow) {
      tbX0 = Math.max(...lastRow.items.map((a) => a.cx + a.m.w / 2)) + 0.012 + pitch / 2;
      tbY = lastRow.y;
      yTbDuct = lastRow.items[0]?.upY ?? yTbDuct;
    }
    if (COMPACT && tbX0 + tbs.length * pitch > hx2) g.userData.overflow = [...(g.userData.overflow ?? []), `bornera de salida (${tbs.length} bornes) no entra en el último riel`];
    g.userData.fieldTerms = tbs.map((tb) => tb.end);
    if (COMPACT && tbs.length) g.userData.stripBox = { x1: tbX0 - pitch / 2, x2: tbX0 + (tbs.length - 0.5) * pitch, y: tbY, h: 0.045 };
    if (EPL) {
      // Largo de cada cable por la red de canaletas y llenado de cada canaleta.
      const mid = (r) => (r.y1 + r.y2) / 2;
      const red = redCanaletas([...ductRects.map((r, i) => ({ id: `H${i + 1}`, x1: r.x1, x2: r.x2, y1: mid(r), y2: mid(r) })), ...(kit ? [] : [{ id: "V1", x1: vdX, x2: vdX, y1: vdBox.y1 - DS / 2, y2: vdBox.y2 + DS / 2 }])]);
      const cables = [];
      for (const { w, puntas, local } of tendidos) {
        const wi = spec.wiring.indexOf(w);
        // Cable que no sale de la puerta: su largo es el de su recorrido
        // (más 5 cm por punta para pelar y acomodar).
        if (local != null) {
          const rv = rvOf(w);
          cables.push({ i: wi, de: w.from, a: w.to, seccion: secOf(w), largo: +(local + 0.1).toFixed(3), canaletas: [], d: diametroCable(secOf(w)), tramos: [], color: API?.wireColorName?.(w) ?? w.color ?? "", puerta: true, ...(Number(w.seccion) > 0 ? {} : { auto: true }), ...(rv?.avisos.length ? { avisos: rv.avisos.map((a) => a.texto) } : {}) });
          continue;
        }
        const pts = puntas.map((q) => (q && q.tb != null ? { x: tbX0 + q.tb * pitch, y: yTbDuct, extra: Math.abs(yTbDuct - DS / 2 - tbY) } : q));
        const sec = secOf(w);
        // Sin lugar conocido para un borne (equipo genérico sin ese borne): queda sin largo.
        const A = pts[0] && pts[1] ? entrada(red, pts[0].x, pts[0].y) : null;
        const B = A ? entrada(red, pts[1].x, pts[1].y) : null;
        const c = camino(red, A, B);
        if (!c) {
          cables.push({ i: wi, de: w.from, a: w.to, seccion: sec, largo: null, canaletas: [], ...(Number(w.seccion) > 0 ? {} : { auto: true }), ...(rvOf(w)?.avisos.length ? { avisos: rvOf(w).avisos.map((a) => a.texto) } : {}) });
          continue;
        }
        const rv = rvOf(w);
        // Camino del cable por dentro de las canaletas, de punta a punta.
        if (!rastro.has(wi)) rastro.set(wi, { tubos: [], ruta: null, mazo: null });
        const zR = zIn - 0.006;
        // Cada punta empalma con el final de la salida del borne (en la ranura),
        // así el resaltado se ve de corrido de borne a borne.
        const cabo = (q) => (q.fin ? [q.fin, [q.fin[0], q.y, zR]] : [[q.x, q.y, zR]]);
        const ruta = [...cabo(pts[0]), ...[[A.x, A.y], ...c.puntos, [B.x, B.y]].map(([x, y]) => [x, y, zR]), ...cabo(pts[1]).reverse()];
        puntas.forEach((q, k) => {
          if (q?.tb != null) (k ? ruta.push.bind(ruta) : ruta.unshift.bind(ruta))([pts[k].x, tbY, zR]);
        });
        rastro.get(wi).ruta = ruta.filter((q, k, a) => !k || Math.hypot(q[0] - a[k - 1][0], q[1] - a[k - 1][1], q[2] - a[k - 1][2]) > 1e-4);
        cables.push({ i: wi, de: w.from, a: w.to, seccion: sec, largo: +(c.largo + A.d + B.d + pts[0].extra + pts[1].extra).toFixed(3), canaletas: c.tramos.map((t) => t.id), d: diametroCable(sec), tramos: c.tramos, color: API?.wireColorName?.(w) ?? w.color ?? "", ...(pts.some((q) => q.aprox) ? { aprox: true } : {}), ...(Number(w.seccion) > 0 ? {} : { auto: true }), ...(rv?.avisos.length ? { avisos: rv.avisos.map((a) => a.texto) } : {}) });
      }
      // Sección útil de la canaleta: la de la ficha o, sin ficha, su interior.
      const util = Number(libDuct?.capacidad?.seccion_util_mm2) > 0 ? Number(libDuct.capacidad.seccion_util_mm2) / 1e6 : (DS - 0.003) * (DS - 0.004);
      const fill = llenado(cables, util);
      g.userData.cableado = {
        cables: cables.map(({ d, tramos, ...c }) => c),
        canaletas: Object.fromEntries(Object.entries(fill).map(([id, f]) => [id, { cables: f.cables, llenado: +f.llenado.toFixed(3) }])),
        total: +cables.reduce((a, c) => a + (c.largo ?? 0), 0).toFixed(2),
        // Llenado que conviene no pasar (ficha de la canaleta; 50 % si no hay).
        llenadoMax: Number(libDuct?.capacidad?.llenado_recomendado) || 0.5,
        canaleta: libDuct?.id ?? null,
      };
    }
    tbs.forEach((tb, i) => {
      const x = tbX0 + i * pitch;
      const pe = /\.(PE|GND|SH|SHIELD)$/.test(tb.end);
      const hex = tb.hexes[0];
      const fb = pe && libTbPe ? libTbPe : libTb;
      const tp = fb ? tbTerm(fb) : null;
      if (fb && tp) {
        const b = LIB.escenas.get(fb.modelo.glb).clone(true);
        b.position.set(x, tbY, zf + libApoyo());
        g.add(b);
        libFijo.push(b);
        const p = { x, y: tbY + tp[1] / 1000, z: zf + libApoyo() + tp[2] / 1000, toY: yTbDuct - DS / 2 + 0.008, sale: [0, 1, 0] };
        mark(tb.end, g, p.x, p.y, p.z + 0.006);
        if (EPL) stubEpl(p, hex, 1.5);
        else g.add(run([[x, p.y, p.z], [x, yTbDuct - DS / 2 + 0.008, zIn]], R, wm(hex)));
        const dBot = g.userData.ductsY?.filter((y) => y < tbY - 0.03).sort((p, q) => p - q)[0];
        if (dBot != null) stubEpl({ x, y: tbY - tp[1] / 1000, z: p.z, toY: dBot + DS / 2 - 0.008, sale: [0, -1, 0] }, hex, 1.5);
        return;
      }
      const b = new THREE.Group();
      passBorne(b, 0, pitch, COMPACT ? 0.045 : 0.07, pe ? 0x3fae49 : 0x9aa3ad, { pe });
      b.scale.z = 1.4; // un poco más profunda que los bornes de 2,5 mm²
      b.position.set(x, tbY, zf);
      g.add(b);
      // La borna de salida lleva el borne del equipo de campo que alimenta.
      mark(tb.end, g, x, tbY + 0.02, zf + 0.064);
      g.add(run([[x, tbY + 0.022, zf + 0.05], [x, yTbDuct - DS / 2 + 0.008, zIn]], R, wm(hex)));
      // Gabinete mural: el cable de campo baja a la canaleta de abajo y sale por ella al prensaestopa.
      const dBot = COMPACT ? g.userData.ductsY?.filter((y) => y < tbY - 0.03).sort((p, q) => p - q)[0] : null;
      g.add(run(dBot != null ? [[x, tbY - 0.022, zf + 0.05], [x, dBot + DS / 2 - 0.008, zIn]] : [[x, tbY - 0.022, zf + 0.05], [x, y0 + 0.012, zf + 0.05]], R * 1.3, wm(hex)));
    });
    const endStop = box(0.006, COMPACT ? (libTb ? Number(libTb.medidas_mm.alto) / 1000 : 0.045) : 0.08, COMPACT ? 0.05 : 0.065, mat(COMPACT ? 0x59606a : 0x2b2f35));
    endStop.position.set(tbX0 - pitch, tbY, zf + (COMPACT ? 0.025 : 0.032));
    const endStop2 = endStop.clone();
    endStop2.position.x = tbX0 + tbs.length * pitch;
    let tr1 = COMPACT ? Math.max(hx1 + 0.003, tbX0 - pitch - 0.02) : tbX0 - pitch / 2 - 0.02;
    const tr2 = COMPACT ? Math.min(PLATE.left + PLATE.w - 0.01, tbX0 + tbs.length * pitch + 0.02) : tbX0 + tbs.length * pitch - pitch / 2 + 0.02;
    // Si la bornera sigue en el riel de sus equipos, su tramo empieza donde termina ese riel.
    const shared = COMPACT ? railRuns.find((r) => Math.abs(r.y - tbY) < 0.005 && r.x1 < tr1 && r.x2 > tr1) : null;
    if (shared) tr1 = shared.x2;
    const tbRail = box(Math.max(0.01, tr2 - tr1), 0.035, 0.008, mat(0xb8c0c8, { metalness: 0.7, roughness: 0.3 }));
    tbRail.position.set((tr1 + tr2) / 2, tbY, zf + 0.004);
    if (COMPACT && tbs.length) railRuns.push({ x1: tr1, x2: tr2, y: tbY, terms: tbs.length });
    if (tbs.length || !bench) g.add(endStop, endStop2);
    if ((tbs.length || !bench) && !lineal(libRiel, Math.max(0.01, tr2 - tr1), (tr1 + tr2) / 2, tbY)) g.add(tbRail);
    // Mazo de la puerta: manguera en espiral desde el borde de la bisagra
    // hasta la canaleta vertical.
    // Precintos cada 7 cm sobre bases adhesivas, en cada canal y en el tronco
    // de cada mazo de la puerta.
    const baseM = mat(0xe9ecef, { roughness: 0.7 });
    for (const doorBundle of Object.values(doorBundles)) {
      if (!EPL || !doorBundle.rows) continue;
      const tie = (px, py, sy, sz, zc, vertical) => {
        const t = new THREE.Mesh(new THREE.TorusGeometry(1, 0.08, 4, 16), PM.black);
        t.rotation.set(vertical ? Math.PI / 2 : 0, vertical ? 0 : Math.PI / 2, 0);
        t.scale.set(vertical ? sy : sz, vertical ? sz : sy, 0.01);
        t.position.set(px, py, zc);
        const b = box(0.014, 0.014, 0.0025, baseM);
        b.position.set(px, py, Z_MAZO + R + 0.0013);
        hinge.add(t, b);
      };
      const tr = doorBundle.tronco;
      for (const [, c] of doorBundle.canales) {
        const yc = (c.y1 + c.y2) / 2;
        const zc = (Z_MAZO + c.zs) / 2;
        for (let x = tr.x2 + 0.04; x < c.x2 - 0.01; x += 0.07) tie(x, yc, (c.y2 - c.y1) / 2 + R + 0.002, (Z_MAZO - c.zs) / 2 + R + 0.002, zc, false);
      }
      // Precinto en la boca del espiral: junta el mazo donde entra.
      tie(BOCA + 0.009, loomY + doorBundle.dy, RADIO_ESP * 0.75, RADIO_ESP * 0.75, Z_ESP, false);
      const xc = (tr.x1 + tr.x2) / 2;
      const zc = (Z_MAZO + tr.zs) / 2;
      for (let y = tr.y1 + 0.03; y < tr.y2 - 0.02; y += 0.07) tie(xc, y, (tr.x2 - tr.x1) / 2 + R + 0.002, (Z_MAZO - tr.zs) / 2 + R + 0.002, zc, true);
    }
    if (doorWires && !bench) {
      // Un espiral por mazo (DC aparte de AC): sale del borde de la puerta,
      // baja en U por la bisagra (sin tirar al abrir) y sube a la canaleta.
      const loomPts = (dy, dz) => {
        hinge.updateMatrix();
        const a = new THREE.Vector3(EPL ? BOCA : 0.012, loomY + dy, EPL ? Z_ESP : Z_MAZO + dz).applyMatrix4(hinge.matrix);
        const a2 = new THREE.Vector3(-0.012, loomY + dy - 0.03, Z_MAZO + dz).applyMatrix4(hinge.matrix);
        // Con la puerta cerrándose, el mazo se recoge hacia adentro.
        const k = Math.max(0, Math.min(1, -hinge.rotation.y / 1.7));
        const comba = 0.03 + 0.05 * k;
        if (!EPL) return [[a.x, a.y, a.z], [a2.x, a2.y, a2.z], [-W / 2 + 0.03 + (1 - k) * 0.03, y0 + loomY + dy - comba, D / 2 - 0.04 - (1 - k) * 0.06 + dz], [-W / 2 + 0.035, y0 + loomY + dy, zf + 0.12], [vdX, y0 + loomY + dy, zf + 0.07]];
        // Gabinete mural: lazo en U horizontal, a la misma altura en la puerta
        // y en la pared lateral (sujeto con un soporte), y de ahí derecho a
        // la canaleta vertical. Los dos mazos uno sobre otro, sin cruzarse.
        const yM = y0 + loomY + dy;
        // Un arco parejo (Bézier con el control en el eje de la bisagra): sale
        // de la puerta, rodea la bisagra y entra a la pared lateral, sin
        // ondas; de ahí derecho a la canaleta vertical.
        const zp = Math.max(zf + 0.09, D / 2 - 0.1);
        // Entra por delante del marco, ya del lado de adentro de la pared, y
        // va derecho a la canaleta vertical, donde se mete.
        const sw = new THREE.Vector3(vdX, yM, zp);
        // Con la puerta abierta el arco pasa por fuera del marco del gabinete
        // (no lo atraviesa); al cerrarla se recoge hacia adentro.
        const ctl = new THREE.Vector3(Math.min(vdX - 0.008, -W / 2 + 0.035), yM - 0.002, D / 2 - 0.004 + 0.03 * k);
        // Sale derecho de la boca, a lo largo de la puerta, antes de doblar.
        const pa = new THREE.Vector3(BOCA - 0.012, loomY + dy, Z_ESP).applyMatrix4(hinge.matrix);
        const arco = [];
        for (let i = 0; i <= 10; i++) {
          const t = i / 10;
          const q = pa.clone().multiplyScalar((1 - t) * (1 - t)).addScaledVector(ctl, 2 * t * (1 - t)).addScaledVector(sw, t * t);
          arco.push([q.x, q.y, q.z]);
        }
        // Del costado, derecho hasta la canaleta vertical y adentro de ella:
        // los cables siguen dentro del espiral hasta la canaleta.
        return [[a.x, a.y, a.z], ...arco, [vdX, yM, zIn + 0.012], [vdX, yM, zIn - 0.004]];
      };
      const spiral = (() => {
        const c = document.createElement("canvas");
        c.width = 64;
        c.height = 16;
        const x = c.getContext("2d");
        x.fillStyle = "#2b2f35";
        x.fillRect(0, 0, 64, 16);
        x.strokeStyle = "#596069";
        x.lineWidth = 3;
        for (let i = -16; i < 80; i += 8) {
          x.beginPath();
          x.moveTo(i, 0);
          x.lineTo(i + 16, 16);
          x.stroke();
        }
        const t = new THREE.CanvasTexture(c);
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.repeat.set(1, 20);
        return t;
      })();
      const spiralM = new THREE.MeshStandardMaterial({ map: spiral, roughness: 0.6 });
      const conMazo = Object.values(doorBundles).filter((b) => b.rows || !EPL);
      const looms = (conMazo.length ? conMazo : [doorBundles.ac]).map((b, i) => {
        const radio = EPL ? RADIO_ESP : 0.011;
        const dz = EPL ? -0.004 : -0.053;
        const curva = () => new THREE.CatmullRomCurve3(loomPts(EPL ? b.dy : 0, dz).map((p) => new THREE.Vector3(...p)), false, EPL ? "centripetal" : "catmullrom", 0.3);
        const m = new THREE.Mesh(new THREE.TubeGeometry(curva(), 48, radio, 8), spiralM);
        g.add(m);
        return { m, curva, radio, i, key: b === doorBundles.dc ? "dc" : "ac" };
      });
      loomsAll.push(...looms.map((l) => l.m));
      // Seguimiento de un cable: el espiral por donde pasa se resalta (y sigue a la puerta).
      g.userData.mazos = Object.fromEntries(looms.map((l) => [l.key, l]));
      reLoom = () => {
        for (const l of looms) {
          l.m.geometry.dispose();
          l.m.geometry = new THREE.TubeGeometry(l.curva(), 48, l.radio, 8);
          if (l.hi) {
            l.hi.geometry.dispose();
            l.hi.geometry = new THREE.TubeGeometry(l.curva(), 48, l.radio * 1.15, 8);
          }
          if (l.hc) {
            l.hc.geometry.dispose();
            l.hc.geometry = l.hilo();
          }
        }
      };
    }
  }
  // Torres de señalización (jwsim/stack-light) sobre el techo del tablero:
  // base negra, rojo arriba, ámbar y verde abajo; tapa con zumbador.
  const towers = of("stack-light");
  towers.forEach((d, i) => {
    const tw = new THREE.Group();
    tw.position.set((i - (towers.length - 1) / 2) * Math.min(0.16, (W - 0.1) / Math.max(1, towers.length)), y0 + H + (bench ? 0.02 : 0.08), bench ? -D / 2 + 0.03 : 0);
    const foot = cyl(0.034, 0.03, PM.black, 24);
    foot.position.y = 0.015;
    const pole = cyl(0.009, 0.08, mat(0x8b929b, { metalness: 0.6, roughness: 0.3 }), 12);
    pole.position.y = 0.07;
    tw.add(foot, pole);
    ["green", "amber", "red"].forEach((key, k) => {
      const hex = LAMP_HEX[{ green: "verde", amber: "amarillo", red: "rojo" }[key]];
      const off = new THREE.Color(hex).multiplyScalar(0.2).getHex(); // apagada: bien oscura para que se note el destello
      const lens = cyl(0.032, 0.065, mat(off, { emissive: 0x000000, transparent: true, opacity: 0.92, roughness: 0.25 }), 24);
      lens.position.y = 0.11 + 0.0325 + k * 0.068;
      const ring = cyl(0.033, 0.004, PM.black, 24);
      ring.position.y = 0.11 + k * 0.068;
      tw.add(lens, ring);
      lamps.push({ id: d.id, key, lens, hex, off });
    });
    const cap = cyl(0.033, 0.035, PM.black, 24);
    cap.position.y = 0.11 + 3 * 0.068 + 0.0175;
    tw.add(cap);
    g.add(tw);
  });
  const glandX = (k, n) => -W / 2 + 0.12 + (k * (W - 0.24)) / Math.max(1, n - 1);
  const live = [...doorGroups, ...folio, lock, ...lamps.map((l) => l.lens), ...hits.map((h) => h.mesh), ...controls.map((c) => c.mesh), ...vfds.flatMap((v) => [v.led, v.plane]), ...contactors.flatMap((k) => [k.win, k.sign.plane, k.slider]), ...plcs.flatMap((p) => [...p.leds.map((l) => l.mesh), p.tftMesh]), ...mods.flatMap((k) => k.live), ...dwins.map((s) => s.screen)];
  // La puerta se hornea aparte (gira entera al abrir y cerrar).
  if (!bench) bakeStatic(hinge, cabDoor ? [cabDoor, ...live] : live);
  bakeStatic(g, [hinge, ...loomsAll, ...libFijo, ...(cabSc ? [cabSc] : []), ...live]);
  if (!bench) {
    g.userData.folioAnim = {
      set(k) {
        for (const d of folioDocs) {
          d.mesh.position.y = d.y0 + d.dy * k;
          d.mesh.position.z = d.z0 + d.dz * k;
          d.mesh.rotation.x = d.rx * k;
          d.mesh.rotation.z = d.rz0 + d.rz * k;
        }
      },
    };
  }
  /**
   * Hasta dónde sobresale del frente lo que hay en (x, y): equipos del riel,
   * canaletas, mandos y la placa de cilindros (coordenadas del frente). Un
   * cable banana que pasa por ahí va por delante (con 1,2 cm de aire).
   */
  function clearOf(x, y) {
    // (se arma la primera vez: lo llama wirePanel, antes de esta línea)
    let obstacles = clearOf.obs;
    if (!obstacles) {
      obstacles = clearOf.obs = [];
      const hx = (px) => px + W / 2;
      const hy = (py) => py - y0;
      for (const a of at.values()) obstacles.push({ x1: hx(a.cx - a.m.w / 2), x2: hx(a.cx + a.m.w / 2), y1: hy(a.y - a.m.h / 2), y2: hy(a.y + a.m.h / 2), z: 0.085 });
      for (const r of ductRects) obstacles.push({ x1: hx(r.x1), x2: hx(r.x2), y1: hy(r.y1), y2: hy(r.y2), z: 0.068 });
      for (const [, c] of doorAt) obstacles.push({ x1: c.cx - (c.w ? c.w / 2 : 0.05), x2: c.cx + (c.w ? c.w / 2 : 0.05), y1: c.cy - (c.h ? c.h / 2 : 0.05), y2: c.cy + (c.h ? c.h / 2 : 0.05), z: 0.075 + (c.cz ?? 0) });
      for (const b of kit?.boxes ?? []) obstacles.push({ x1: b.x - b.w / 2, x2: b.x + b.w / 2, y1: b.y - b.h / 2, y2: b.y + b.h / 2, z: b.d + 0.01 });
      if (kit?.pneu) {
        const P = kit.pneu;
        obstacles.push({ x1: P.x, x2: P.x + P.size[0] * P.scale, y1: P.y, y2: P.y + P.size[1] * P.scale, z: 0.07 });
        for (const cx of P.centers) obstacles.push({ x1: cx - 0.07, x2: cx + 0.07, y1: P.valveY - 0.02, y2: P.valveY + 0.02, z: 0.04 });
      }
    }
    const M = 0.012;
    let z = 0;
    for (const o of obstacles) if (x > o.x1 - M && x < o.x2 + M && y > o.y1 - M && y < o.y2 + M) z = Math.max(z, o.z + M);
    return z;
  }
  /**
   * Cable banana entre dos bornes (coordenadas del frente del tablero). Las
   * clavijas son apilables, como las reales: ka/kb dicen cuántas hay ya en
   * cada borne y esta se enchufa atrás de la última, en el mismo eje.
   */
  function bananaCord(a, b, hex, w, ka = 0, kb = 0) {
    const cg = new THREE.Group();
    const m = mat(hex, { roughness: 0.55 });
    const V3 = THREE.Vector3;
    // Marco de cada borne: punto, normal y «abajo» de su plano (tablero o maletín).
    const fr = (j) => (j.p ? j : { p: new V3(j.x, j.y, 0), n: new V3(0, 0, 1), dn: new V3(0, -1, 0) });
    const A = fr(a);
    const B = fr(b);
    const on = (J, z, down) => J.p.clone().addScaledVector(J.n, z).addScaledVector(J.dn, down);
    const d = A.p.distanceTo(B.p);
    const zf0 = 0.02;
    const STEP = 0.03; // largo de una clavija apilada
    const out = 0.025 + d * 0.04;
    const za = zf0 + ka * STEP;
    const zb = zf0 + kb * STEP;
    // El cable sale de costado de la clavija (atrás queda el enchufe para otra),
    // baja y cuelga en U entre las dos clavijas; lo que llega a la mesa queda
    // apoyado sobre ella, hacia adelante (no la atraviesa), y pasa por encima
    // del maletín del módulo PLC.
    const FLOOR = 0.004; // tablero sobre la mesa: y = 0 es la cara de la mesa
    const pa = on(A, za + 0.03, 0.03);
    const pb = on(B, zb + 0.03, 0.03);
    // Holgura justa: cuelga un poco más cuanto más lejos están los bornes.
    const drop = Math.min(0.03 + d * 0.2, 0.45);
    const mid = [];
    const N = Math.max(16, Math.round(d * 70));
    for (let i = 1; i < N; i++) {
      const u = i / N;
      const bow = 4 * u * (1 - u);
      let y = pa.y + (pb.y - pa.y) * u - drop * bow;
      let z = pa.z + (pb.z - pa.z) * u + out * Math.sin(Math.PI * u);
      if (y < FLOOR) {
        // Sobre la mesa: el sobrante se extiende hacia adelante.
        z += (FLOOR - y) * 0.9;
        y = FLOOR;
      }
      const x = pa.x + (pb.x - pa.x) * u;
      // Por delante de los equipos, canaletas y mandos que haya detrás.
      z = Math.max(z, clearOf(x, y));
      const top = modTop(x, z);
      if (top != null) y = Math.max(y, top + 0.012);
      mid.push(new V3(x, y, z));
    }
    // Se separa del tablero de a poco antes de un equipo y vuelve de a poco
    // (y sube y baja de a poco sobre el maletín).
    const SLOPE = 0.6 * (d / N + 0.002);
    for (let i = 1; i < mid.length; i++) mid[i].z = Math.max(mid[i].z, mid[i - 1].z - SLOPE);
    for (let i = mid.length - 2; i >= 0; i--) mid[i].z = Math.max(mid[i].z, mid[i + 1].z - SLOPE);
    if (modBox) {
      const SY = 1.5 * (d / N + 0.002);
      for (let i = 1; i < mid.length; i++) mid[i].y = Math.max(mid[i].y, mid[i - 1].y - SY);
      for (let i = mid.length - 2; i >= 0; i--) mid[i].y = Math.max(mid[i].y, mid[i + 1].y - SY);
    }
    const pts = [on(A, za + 0.022, 0.007), on(A, za + 0.026, 0.018), pa, ...mid, pb, on(B, zb + 0.026, 0.018), on(B, zb + 0.022, 0.007)];
    const curve = new THREE.CatmullRomCurve3(pts, false, "centripetal");
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, Math.max(64, Math.round(curve.getLength() * 260)), 0.0026, 8, false), m);
    cg.add(tube);
    // Clavijas: punta (o el enchufe de la de abajo), cuerpo del color del cable y,
    // atrás, el enchufe hembra donde se apila la siguiente (en el eje del borne).
    const holeM = mat(0x0d0f12, { roughness: 0.9 });
    const plugs = [];
    const Y = new V3(0, 1, 0);
    for (const [J, z, end] of [[A, za, a.key ?? w.from], [B, zb, b.key ?? w.to]]) {
      const plug = cyl(0.0058, 0.026, m, 14);
      const grip = cyl(0.0068, 0.012, m, 14);
      const back = cyl(0.0024, 0.002, holeM, 10);
      for (const [q, dz] of [[plug, 0.012], [grip, 0.026], [back, 0.0325]]) {
        q.quaternion.setFromUnitVectors(Y, J.n);
        q.position.copy(on(J, z + dz, 0));
      }
      cg.add(plug, grip, back);
      for (const q of [plug, grip, back]) plugs.push({ mesh: q, end });
    }
    hinge.add(cg);
    return { group: cg, meshes: [tube], plugs, from: w.from, to: w.to, mat: m };
  }
  // Distribución para el plano: medidas del gabinete y lugar de cada equipo
  // en la placa y de cada mando en la puerta (m, desde la esquina inferior
  // izquierda, vista de frente), rieles y canaletas.
  const X = (x) => +(x + W / 2).toFixed(4);
  const Yb = (y) => +(y - y0).toFixed(4);
  // ¿Entra? Cada equipo dentro de la placa, sin pisar canaletas ni a otro
  // equipo; cada mando dentro de la puerta y sin tocar al vecino.
  const overflow = [...(g.userData.overflow ?? [])];
  if (!bench && !kit) {
    const E = 0.002;
    const rects = [...at].map(([id, a]) => ({ id, x1: a.cx - a.m.w / 2, x2: a.cx + a.m.w / 2, y1: a.y - a.m.h / 2, y2: a.y + a.m.h / 2 }));
    const hit = (p, q) => p.x1 < q.x2 - E && q.x1 < p.x2 - E && p.y1 < q.y2 - E && q.y1 < p.y2 - E;
    for (const r of rects) {
      if (r.x1 < PLATE.left - E || r.x2 > PLATE.left + PLATE.w + E || r.y1 < PLATE.bottom - E || r.y2 > PLATE.bottom + PLATE.h + E) overflow.push(`${r.id} sale de la placa`);
      if (ductRects.some((d) => hit(r, d)) || (COMPACT && hit(r, { x1: vdX - VDW / 2, x2: vdX + VDW / 2, y1: vdBox.y1 - DS / 2, y2: vdBox.y2 + DS / 2 }))) overflow.push(`${r.id} pisa una canaleta`);
    }
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) if (hit(rects[i], rects[j])) overflow.push(`${rects[i].id} y ${rects[j].id} se pisan`);
    const dr = [...doorAt].map(([id, c]) => ({ id, x1: c.cx - (c.w ?? 0.04) / 2, x2: c.cx + (c.w ?? 0.04) / 2, y1: c.cy - (c.h ?? 0.04) / 2, y2: c.cy + (c.h ?? 0.04) / 2 }));
    for (const r of dr) if (r.x1 < 0.02 || r.x2 > W - 0.02 || r.y1 < 0.02 || r.y2 > H - 0.02) overflow.push(`${r.id} sale de la puerta`);
    for (let i = 0; i < dr.length; i++) for (let j = i + 1; j < dr.length; j++) if (hit(dr[i], dr[j])) overflow.push(`${dr[i].id} y ${dr[j].id} se pisan en la puerta`);
    // Puerta cerrada: fondo de cada mando contra el frente de lo que tiene detrás en la placa.
    for (const db of g.userData.doorBoxes ?? []) {
      const r = { x1: db.x1 - W / 2, x2: db.x2 - W / 2, y1: db.y1 + y0, y2: db.y2 + y0 };
      const back = D / 2 - db.depth; // z del fondo del mando
      for (const [id, a] of at) {
        if (a.strip) continue;
        const pr = { x1: a.cx - a.m.w / 2, x2: a.cx + a.m.w / 2, y1: a.y - a.m.h / 2, y2: a.y + a.m.h / 2 };
        if (hit(r, pr) && back < zf + 0.085 + 0.005) overflow.push(`${db.id} choca con ${id} al cerrar la puerta`);
      }
      if (ductRects.some((d) => hit(r, d)) && back < zf + DS + 0.015) overflow.push(`${db.id} choca con una canaleta al cerrar la puerta`);
    }
  }
  g.userData.layout = {
    W,
    H,
    D,
    duct: DS,
    compact: COMPACT,
    fieldEnds: g.userData.fieldTerms ?? [],
    cableado: g.userData.cableado ?? null,
    overflow,
    plate: [
      ...[...at].map(([id, a]) => ({ id, x: X(a.cx), y: Yb(a.y), w: +a.m.w.toFixed(4), h: +a.m.h.toFixed(4) })),
      // Bornera de salida a campo (gabinete mural): un bloque con sus bornes.
      ...(g.userData.stripBox ? [((b) => ({ id: `X0 (${g.userData.fieldTerms.length})`, x: X((b.x1 + b.x2) / 2), y: Yb(b.y), w: +(b.x2 - b.x1).toFixed(4), h: b.h }))(g.userData.stripBox)] : []),
    ],
    door: [...doorAt].map(([id, c]) => ({ id, x: +c.cx.toFixed(4), y: +c.cy.toFixed(4), w: c.w ?? 0.03, h: c.h ?? 0.03, round: !c.w })),
    rails: railRuns.map((r) => ({ x1: X(r.x1), x2: X(r.x2), y: Yb(r.y) })),
    ducts: [...ductRects.map((r) => ({ x1: X(r.x1), x2: X(r.x2), y1: Yb(r.y1), y2: Yb(r.y2) })), ...(!kit && !bench ? [{ x1: X(vdX - VDW / 2), x2: X(vdX + VDW / 2), y1: Yb(vdBox.y1 - DS / 2), y2: Yb(vdBox.y2 + DS / 2) }] : [])],
  };
  return { group: g, W, D, H, legH, compact: COMPACT, vfds, plcs, contactors, mods, lamps, fuses, hits, controls, glandX, bottom: y0, diagTerms, lock, folio, labJacks, cords, kit, hinge, dwins };
}

// Electrobomba y válvulas de la sala de bombas. Eje de la bomba a lo largo de z
// (motor hacia +z, voluta hacia −z); origen en el centro de la base, sobre la losa.
const PUMP = {
  blue: mat(0x3d6585, { metalness: 0.35, roughness: 0.45 }),
  blueDk: mat(0x2f4f6b, { metalness: 0.35, roughness: 0.5 }),
  iron: mat(0x6f7882, { metalness: 0.5, roughness: 0.45 }),
  steel: mat(0xb8c0c8, { metalness: 0.6, roughness: 0.35 }),
  base: mat(0x3a4048, { metalness: 0.4, roughness: 0.55 }),
  black: mat(0x1d2126, { roughness: 0.5 }),
  guard: mat(0xffb020, { roughness: 0.5, transparent: true, opacity: 0.45 }),
  wheel: mat(0xc0282d, { roughness: 0.45 }),
  brass: mat(0xb08d3a, { metalness: 0.6, roughness: 0.35 }),
};
/** Brida: disco con pernos, perpendicular a y. */
function flange(r, t = 0.018) {
  const g = new THREE.Group();
  g.add(cyl(r, t, PUMP.iron, 24));
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2 + Math.PI / 4;
    const b = cyl(0.008, t + 0.016, PUMP.steel, 8);
    b.position.set(Math.cos(a) * r * 0.78, 0, Math.sin(a) * r * 0.78);
    g.add(b);
  }
  return g;
}
/** Volante de válvula (con rayos), perpendicular a y. */
function handwheel(r) {
  const g = new THREE.Group();
  const rim = new THREE.Mesh(new THREE.TorusGeometry(r, r * 0.12, 8, 24), PUMP.wheel);
  rim.rotation.x = Math.PI / 2;
  g.add(rim);
  for (let k = 0; k < 3; k++) {
    const s = box(r * 2, r * 0.12, r * 0.12, PUMP.wheel);
    s.rotation.y = (k * Math.PI) / 3;
    g.add(s);
  }
  return g;
}
/** Válvula de compuerta bridada en una tubería a lo largo de y; bonete y volante hacia +z. */
function gateValve(r) {
  const g = new THREE.Group();
  const body = cyl(r * 1.25, r * 2.6, PUMP.iron, 20);
  g.add(body);
  for (const y of [-r * 1.4, r * 1.4]) {
    const f = flange(r * 1.7);
    f.position.y = y;
    g.add(f);
  }
  const bonnet = cyl(r * 0.8, r * 2.2, PUMP.iron, 16);
  bonnet.rotation.x = Math.PI / 2;
  bonnet.position.z = r * 1.6;
  const stem = cyl(r * 0.18, r * 1.4, PUMP.brass, 8);
  stem.rotation.x = Math.PI / 2;
  stem.position.z = r * 3.2;
  const hw = handwheel(r * 1.4);
  hw.rotation.x = Math.PI / 2;
  hw.position.z = r * 3.8;
  g.add(bonnet, stem, hw);
  return g;
}
/** Válvula de retención bridada a lo largo de y, con su tapa hacia +z. */
function checkValve(r) {
  const g = new THREE.Group();
  g.add(cyl(r * 1.35, r * 2.8, PUMP.iron, 20));
  for (const y of [-r * 1.5, r * 1.5]) {
    const f = flange(r * 1.7);
    f.position.y = y;
    g.add(f);
  }
  const cover = cyl(r * 0.95, r * 0.5, PUMP.iron, 16);
  cover.rotation.x = Math.PI / 2;
  cover.position.z = r * 1.35;
  const arrow = box(r * 0.25, r * 1.6, 0.004, PUMP.steel);
  arrow.position.set(0, 0, r * 1.36);
  g.add(cover, arrow);
  return g;
}
/** Electrobomba monoblock sobre su bancada: motor con aletas, caja de bornes, ventilador, acople y voluta. */
function electroPump(id, ay) {
  const g = new THREE.Group();
  const bed = box(0.38, 0.06, 0.86, PUMP.base);
  bed.position.set(0, 0.15, 0);
  g.add(bed);
  for (const x of [-0.17, 0.17])
    for (const z of [-0.36, 0.36]) {
      const bolt = cyl(0.012, 0.03, PUMP.steel, 8);
      bolt.position.set(x, 0.19, z);
      g.add(bolt);
    }
  // Motor: carcasa con aletas longitudinales, tapas, patas y ventilador con rejilla.
  const mz = 0.2;
  const R = 0.13;
  const body = cyl(R, 0.32, PUMP.blue, 32);
  body.rotation.x = Math.PI / 2;
  body.position.set(0, ay, mz);
  g.add(body);
  for (let k = 0; k < 18; k++) {
    const a = (k / 18) * Math.PI * 2;
    if (Math.abs(a - Math.PI * 1.5) < 0.5) continue; // libre sobre las patas
    const fin = box(0.008, 0.026, 0.28, PUMP.blue);
    fin.position.set(Math.cos(a) * (R + 0.01), ay + Math.sin(a) * (R + 0.01), mz);
    fin.rotation.z = a - Math.PI / 2;
    g.add(fin);
  }
  for (const z of [mz - 0.17, mz + 0.17]) {
    const bell = cyl(R + 0.012, 0.03, PUMP.blueDk, 32);
    bell.rotation.x = Math.PI / 2;
    bell.position.set(0, ay, z);
    g.add(bell);
  }
  for (const z of [mz - 0.1, mz + 0.1]) {
    const foot = box(0.3, 0.05, 0.06, PUMP.blueDk);
    foot.position.set(0, ay - R - 0.005, z);
    const leg = box(0.12, ay - R - 0.17, 0.06, PUMP.blueDk);
    leg.position.set(0, (ay - R + 0.18) / 2, z);
    g.add(foot, leg);
  }
  const fan = cyl(R + 0.005, 0.11, PUMP.black, 32);
  fan.rotation.x = Math.PI / 2;
  fan.position.set(0, ay, mz + 0.24);
  g.add(fan);
  // Aspas del ventilador detrás de la rejilla: giran con el motor.
  const fanRotor = new THREE.Group();
  const bladeM = mat(0xe8eaed, { roughness: 0.5 });
  for (let k = 0; k < 6; k++) {
    const bl = box(0.026, 0.1, 0.006, bladeM);
    bl.position.y = 0.06;
    const arm = new THREE.Group();
    arm.add(bl);
    arm.rotation.z = (k / 6) * Math.PI * 2;
    fanRotor.add(arm);
  }
  const fanHub = cyl(0.02, 0.012, bladeM, 12);
  fanHub.rotation.x = Math.PI / 2;
  fanRotor.add(fanHub);
  fanRotor.position.set(0, ay, mz + 0.3);
  g.add(fanRotor);
  for (const r of [0.04, 0.075, 0.11]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.004, 6, 28), PUMP.iron);
    ring.position.set(0, ay, mz + 0.31);
    g.add(ring);
  }
  // Caja de bornes con prensaestopa hacia el tablero, y placa de datos al costado.
  const tb = box(0.13, 0.08, 0.13, PUMP.blueDk);
  tb.position.set(0, ay + R + 0.04, mz);
  const lid = box(0.14, 0.012, 0.14, PUMP.blue);
  lid.position.set(0, ay + R + 0.086, mz);
  const gland = cyl(0.018, 0.04, PUMP.black, 12);
  gland.rotation.z = Math.PI / 2;
  gland.position.set(0.085, ay + R + 0.04, mz);
  g.add(tb, lid, gland);
  const np = plate(0.1, 0.05, `${id} 3~ 2,2 kW`, { bg: "#d9dde2", fg: "#1a1d21", font: "bold 38px sans-serif" });
  np.rotation.y = Math.PI / 2;
  np.position.set(R + 0.032, ay + 0.02, mz + 0.02);
  g.add(np);
  // Linterna con el acople a la vista y su guarda; voluta con bocas bridadas.
  const lantern = cyl(0.07, 0.12, PUMP.iron, 20);
  lantern.rotation.x = Math.PI / 2;
  lantern.position.set(0, ay, -0.02);
  const guard = box(0.17, 0.15, 0.1, PUMP.guard);
  guard.position.set(0, ay, -0.02);
  g.add(lantern, guard);
  const volute = cyl(0.17, 0.12, PUMP.iron, 32);
  volute.rotation.x = Math.PI / 2;
  volute.position.set(0, ay + 0.015, -0.16);
  const snail = cyl(0.1, 0.12, PUMP.iron, 20);
  snail.rotation.x = Math.PI / 2;
  snail.position.set(0.08, ay + 0.1, -0.16);
  const pfoot = box(0.2, ay - 0.2, 0.08, PUMP.iron);
  pfoot.position.set(0, (ay + 0.18) / 2 - 0.02, -0.16);
  g.add(volute, snail, pfoot);
  const out = cyl(0.045, 0.08, PUMP.iron, 16);
  out.position.set(0, ay + 0.2, -0.16);
  const outF = flange(0.075);
  outF.position.set(0, ay + 0.24, -0.16);
  const inl = cyl(0.05, 0.08, PUMP.iron, 16);
  inl.rotation.x = Math.PI / 2;
  inl.position.set(0, ay, -0.26);
  const inF = flange(0.08);
  inF.rotation.x = Math.PI / 2;
  inF.position.set(0, ay, -0.3);
  g.add(out, outF, inl, inF);
  return { group: g, fan: fanRotor, gland: [0.105, ay + R + 0.04, mz], dischargeY: ay + 0.25, suctionZ: -0.31 };
}

/** Tanque elevado de la azotea (polietileno, con tapa), para la cisterna del edificio. */
function buildRoofTank() {
  const R = 0.62;
  const H = 1.1;
  const g = new THREE.Group();
  const shell = cyl(R, H, mat(0x2b3a4a, { transparent: true, opacity: 0.35, roughness: 0.3, depthWrite: false }), 40);
  shell.position.y = H / 2 + 0.2;
  const water = cyl(R * 0.96, 1, mat(COL.water, { transparent: true, opacity: 0.85 }), 40);
  water.position.y = 0.2;
  const slab = box(1.6, 0.2, 1.6, mat(0x9aa0a6, { roughness: 0.9 }));
  slab.position.y = 0.1;
  const lid = new THREE.Mesh(new THREE.SphereGeometry(R, 32, 10, 0, Math.PI * 2, 0, Math.PI / 5), mat(0x1f2a36));
  lid.position.y = H + 0.2 - R * Math.cos(Math.PI / 5);
  const cap = cyl(0.16, 0.06, mat(0x1f2a36), 20);
  cap.position.y = H + 0.2 + 0.12;
  for (const y of [0.2 + H * 0.33, 0.2 + H * 0.66]) {
    const band = new THREE.Mesh(new THREE.TorusGeometry(R + 0.005, 0.012, 8, 48), mat(0x1f2a36));
    band.rotation.x = Math.PI / 2;
    band.position.y = y;
    g.add(band);
  }
  g.add(shell, water, slab, lid, cap);
  return { group: g, water, impeller: new THREE.Object3D(), H, R, size: [2 * R, 2 * R] };
}

/**
 * Edificio con la sala de bombas en la azotea (como en los edificios de Lima):
 * tanque elevado, electrobombas con motor sobre su base, colector de succión
 * y de descarga con válvulas, hidroneumático, manómetro y transmisor; el
 * tablero con la puerta abierta y las canalizaciones hasta cada motor; la
 * bajada al edificio con una derivación por piso. La cisterna (p.cisterna) se
 * dibuja aquí; rebuild() la registra como su propio equipo.
 */
function buildBuilding(p, spec = { devices: [] }) {
  const g = new THREE.Group();
  const ids = String(p.bombas ?? "")
    .split(/[\s,;]+/)
    .filter(Boolean);
  const n = Math.max(1, ids.length);
  // Edificio a escala real (pisos de 2,80 m): a la izquierda los departamentos
  // (macizo, con ventanas que se encienden con el consumo) y a la derecha la
  // caja de escalera, hueca y caminable (vista «Caminar»): puerta en la
  // fachada, dos tramos por piso con sus descansos y la caseta en la azotea.
  const floors = 5;
  const FH = 2.8;
  const BH = floors * FH;
  const We = Math.ceil(Math.max(5.6, 3.6 + 0.9 * n) / 0.25) * 0.25; // ancho de azotea múltiplo de 0,25 m
  const DP = 6;
  const CW = 2.75; // caja de escalera múltiplo de 0,25 m
  const cx0 = We + 0.25;
  const W = cx0 + CW;
  const WT = 0.15; // muros de la caja
  const steel = mat(0xb8c0c8, { metalness: 0.6, roughness: 0.35, map: tex("cepillado", 1, 4) });
  const pipeM = mat(0x3d6585, { metalness: 0.3 });
  const conduitM = mat(0x5f6670, { roughness: 0.6 });
  const wallM = mat(0xd9dee4, { roughness: 0.88, map: tex("concreto", 4, 4) });
  const trimM = mat(0xc4cad1, { roughness: 0.85, map: tex("concreto", 6, 1) });
  const bldg = box(cx0, BH, DP, wallM);
  bldg.position.set(cx0 / 2, BH / 2, 0);
  g.add(bldg);
  const winM = mat(0x2a2e33, { emissive: 0x000000 });
  const cols = Math.max(1, Math.floor((cx0 - 0.6) / 1.9));
  const gapW = (cx0 - cols * 1.2) / (cols + 1);
  for (let f = 0; f < floors; f++)
    for (let c = 0; c < cols; c++) {
      const w = box(1.2, 1.3, 0.02, winM);
      w.position.set(gapW + c * (1.2 + gapW) + 0.6, f * FH + 1.5, DP / 2 + 0.01);
      g.add(w);
    }
  for (let f = 1; f < floors; f++) {
    const slabLine = box(cx0 + 0.05, 0.125, DP + 0.05, trimM);
    slabLine.position.set(cx0 / 2, f * FH, 0);
    g.add(slabLine);
  }
  // Caja de escalera: muros (vistos por dentro y por fuera), puerta de calle y caseta.
  const coreM = mat(0xe4e7eb, { roughness: 0.9, side: THREE.DoubleSide, map: tex("concreto", 2, 4) });
  const CH = BH + 2.7; // con la caseta
  const wall = (w, h, d, x, y, z, m = coreM) => {
    const o = box(w, h, d, m);
    o.position.set(x, y, z);
    g.add(o);
    return o;
  };
  const doorX = cx0 + CW / 2; // puerta de calle, al centro de la caja
  const DW = 1.1;
  const DH = 2.2;
  wall(WT, CH, DP, W - WT / 2, CH / 2, 0); // derecha
  wall(CW, CH, WT, cx0 + CW / 2, CH / 2, -DP / 2 + WT / 2); // fondo
  // Fachada de la caja con la puerta abajo.
  const fz = DP / 2 - WT / 2;
  wall(doorX - DW / 2 - cx0, CH, WT, (cx0 + doorX - DW / 2) / 2, CH / 2, fz);
  wall(W - doorX - DW / 2, CH, WT, (W + doorX + DW / 2) / 2, CH / 2, fz);
  wall(DW, CH - DH, WT, doorX, DH + (CH - DH) / 2, fz);
  const frameM = mat(0x3a4048, { metalness: 0.4 });
  wall(DW + 0.12, 0.08, WT + 0.04, doorX, DH + 0.04, fz, frameM);
  const sign = label("Escalera · azotea");
  sign.position.set(doorX, DH + 0.5, DP / 2 + 0.2);
  g.add(sign);
  // Techo de la caseta y su puerta hacia la azotea (muro izquierdo, en el descanso de adelante).
  wall(CW + 0.1, 0.15, DP, cx0 + CW / 2, CH + 0.075, 0, mat(0xc4cad1, { emissive: 0x34373b }));
  const roofDoorZ0 = 1.75;
  const roofDoor = { z0: roofDoorZ0, z1: 2.75, h: BH + 0.04 + 2.1 };
  // Muro izquierdo (lado departamentos): entero hasta la azotea; en la caseta, con el vano de la puerta.
  wall(WT, BH + 0.04, DP, cx0 + WT / 2, (BH + 0.04) / 2, 0);
  const capH = CH - (BH + 0.04);
  const zc = (roofDoor.z0 + roofDoor.z1) / 2;
  wall(WT, capH, roofDoor.z0 + DP / 2, cx0 + WT / 2, BH + 0.04 + capH / 2, (-DP / 2 + roofDoor.z0) / 2);
  wall(WT, capH, DP / 2 - roofDoor.z1, cx0 + WT / 2, BH + 0.04 + capH / 2, (roofDoor.z1 + DP / 2) / 2);
  wall(WT, CH - roofDoor.h, roofDoor.z1 - roofDoor.z0, cx0 + WT / 2, roofDoor.h + (CH - roofDoor.h) / 2, zc);
  const rSign = label("Escalera");
  rSign.position.set(cx0 - 0.1, roofDoor.h + 0.35, zc);
  g.add(rSign);
  // Escalera: por piso, tramo A (mitad izquierda) sube hacia el fondo y tramo
  // B (mitad derecha) vuelve hacia adelante; descansos atrás y adelante.
  const inX0 = cx0 + WT;
  const inX1 = W - WT;
  const midX = (inX0 + inX1) / 2;
  const LZ = 1.4; // los tramos van de z = +LZ a z = −LZ
  const zB = -DP / 2 + WT; // fondo interior
  const zF = DP / 2 - WT; // frente interior
  // Con un poco de luz propia: bajo las losas la luz del cielo no llega y se verían negras.
  const stepM = mat(0xb9bfc6, { roughness: 0.9, emissive: 0x2a2d31 });
  const slabM = mat(0xaab1b9, { roughness: 0.9, emissive: 0x34373b });
  const railM = mat(0x5b6570, { metalness: 0.5 });
  const NS = 8;
  const rise = FH / 2 / NS;
  const tread = (2 * LZ) / NS;
  for (let f = 0; f < floors; f++) {
    const y0 = f * FH;
    // Peldaños en diente de sierra apoyados en la losa inclinada: cada uno baja
    // solo hasta la losa (rise + 8 cm), así bajo el tramo queda la altura libre
    // del piso (antes eran bloques macizos que colgaban 1,4 m bajo el tramo).
    const SH = rise + 0.08;
    for (let k = 0; k < NS; k++) {
      // Tramo A: de adelante (z = +LZ) hacia el fondo.
      const sa = box(midX - 0.05 - inX0, SH, tread, stepM);
      sa.position.set((inX0 + midX - 0.05) / 2, y0 + rise * (k + 1) - SH / 2, LZ - tread * (k + 0.5));
      // Tramo B: del fondo hacia adelante, sobre el descanso de atrás.
      const sb = box(inX1 - midX - 0.05, SH, tread, stepM);
      sb.position.set((midX + 0.05 + inX1) / 2, y0 + FH / 2 + rise * (k + 1) - SH / 2, -LZ + tread * (k + 0.5));
      g.add(sa, sb);
    }
    // Losas inclinadas bajo cada tramo (se ven desde el tramo de abajo).
    for (const [x0, x1, ya, yb] of [[inX0, midX - 0.05, y0, y0 + FH / 2], [midX + 0.05, inX1, y0 + FH / 2, y0 + FH]]) {
      const L = Math.hypot(2 * LZ, FH / 2);
      const sl = box(x1 - x0, 0.12, L, slabM);
      sl.position.set((x0 + x1) / 2, (ya + yb) / 2 - 0.12, 0);
      sl.rotation.x = (x0 === inX0 ? 1 : -1) * Math.atan2(FH / 2, 2 * LZ);
      g.add(sl);
    }
    // Descanso de atrás (medio piso) y de adelante (piso siguiente).
    wall(inX1 - inX0, 0.15, -LZ - zB, (inX0 + inX1) / 2, y0 + FH / 2 - 0.075, (zB - LZ) / 2, slabM);
    wall(inX1 - inX0, 0.15, zF - LZ, (inX0 + inX1) / 2, y0 + FH - 0.075 + (f === floors - 1 ? 0.04 : 0), (zF + LZ) / 2, slabM);
    // Baranda entre los tramos, con sus parantes en los descansos.
    const ang = Math.atan2(FH / 2, 2 * LZ);
    for (const [yc, sg] of [[y0 + FH / 4 + 0.9, 1], [y0 + (3 * FH) / 4 + 0.9, -1]]) {
      const rl = box(0.04, 0.04, Math.hypot(2 * LZ, FH / 2), railM);
      rl.position.set(midX, yc, 0);
      rl.rotation.x = sg * ang;
      g.add(rl);
    }
    const p1 = box(0.06, 1.0, 0.06, railM);
    p1.position.set(midX, y0 + FH / 2 + 0.5, -LZ);
    const p2 = box(0.06, 1.0, 0.06, railM);
    p2.position.set(midX, y0 + FH + 0.5, LZ);
    g.add(p1, p2);
    // Puerta del departamento en cada descanso de adelante (no se entra).
    if (f + 1 < floors) {
      const dd = box(0.04, 2.1, 0.95, mat(0x8a5a35, { roughness: 0.7 }));
      dd.position.set(inX0 + 0.02, (f + 1) * FH + 1.05, (zF + LZ) / 2);
      const num = label(`Piso ${f + 2}`);
      num.position.set(inX0 + 0.1, (f + 1) * FH + 2.4, (zF + LZ) / 2);
      g.add(dd, num);
    }
  }
  // Puerta del departamento del primer piso, junto al ingreso.
  const dd1 = box(0.04, 2.1, 0.95, mat(0x8a5a35, { roughness: 0.7 }));
  dd1.position.set(inX0 + 0.02, 1.05, (zF + LZ) / 2);
  g.add(dd1);
  // Losa de azotea: baldosa de 50 cm (la textura trae 2 × 2 baldosas).
  const roofM = mat(0xa3a9b0, { roughness: 0.95 });
  const roof = box(cx0, 0.04, DP, roofM);
  roofM.map = tex("baldosa", cx0, DP);
  roof.position.set(cx0 / 2, BH + 0.02, 0);
  g.add(roof);
  for (const [w, d, x, z] of [
    [cx0, 0.08, cx0 / 2, DP / 2 - 0.04],
    [cx0, 0.08, cx0 / 2, -DP / 2 + 0.04],
    [0.08, DP, 0.04, 0],
  ]) {
    const par = box(w, 1.0, d, trimM);
    par.position.set(x, BH + 0.5, z);
    g.add(par);
  }
  const top = new THREE.Group();
  top.position.y = BH + 0.04;
  g.add(top);

  // Tanque elevado (cisterna) a la izquierda de la azotea.
  const tankId = String(p.cisterna ?? "").split(".")[0];
  const tankDev = (spec.devices ?? []).find((d) => d.id === tankId && d.type === "jwsim/tank");
  let tank = null;
  let floatRig = null;
  let refill = null;
  let ptRig = null;
  const dyn = []; // piezas que se mueven: no entran al horneado estático
  // Distribución de la azotea: los equipos van atrás (tanque, bombas,
  // colectores e hidroneumático) y adelante queda el pasillo libre que viene
  // de la caseta, con el tablero de frente a él. Ninguna tubería cruza el
  // pasillo a la altura de la cabeza: la descarga sube por el muro de la
  // caseta y pasa sobre la puerta a 2,45 m.
  const tx = 1.05;
  const tz = -1.45;
  if (tankDev) {
    tank = buildRoofTank();
    tank.group.position.set(tx, 0, tz);
    top.add(tank.group);
    // Flotador colgado de su cable dentro del tanque.
    // Interruptor de flotador (pera): el cable baja de la tapa hasta su
    // contrapeso; desde ahí el flotador sigue el agua con su tramo libre y se
    // da vuelta (contacto) al subir. Su altura sale de «Sube en» / «Baja en».
    const fl = (spec.devices ?? []).find((d) => d.type === "jwsim/float-switch" && String(d.params?.source ?? "").startsWith(`${tankId}.`));
    if (fl) {
      const hi = Number(fl.params?.alto ?? 80) / 100;
      const lo = Number(fl.params?.bajo ?? 20) / 100;
      const tie = [tx + 0.3, 0.2 + tank.H * ((hi + lo) / 2), tz + 0.12];
      const cableM = mat(0x23272d);
      top.add(run([[tie[0], tank.H + 0.32, tie[2]], tie], 0.008, cableM));
      const weight = cyl(0.025, 0.06, mat(0x6b737d, { metalness: 0.6 }), 12);
      weight.position.set(...tie);
      const floatB = new THREE.Mesh(new THREE.CapsuleGeometry(0.045, 0.09, 6, 12), mat(0xe7ebef));
      const free = cyl(0.007, 1, cableM, 8);
      const tag = label(fl.id);
      tag.position.set(tie[0] + 0.25, tank.H + 0.55, tie[2]);
      top.add(weight, floatB, free, tag);
      floatB.userData.focusId = fl.id;
      dyn.push(floatB, free);
      const reach = Math.max(0.06, ((hi - lo) / 2) * tank.H + 0.05);
      floatRig = {
        id: fl.id,
        update(level, up) {
          const wy = 0.2 + Math.max(0, Math.min(1, level)) * tank.H;
          const dy = Math.max(-reach, Math.min(reach * 0.9, wy - tie[1]));
          const dx = Math.sqrt(Math.max(0, reach * reach - dy * dy));
          const fp = [tie[0] - dx, tie[1] + dy, tie[2]];
          floatB.position.set(...fp);
          floatB.rotation.z = up ? -1.25 : -0.25;
          aim(free, tie, fp);
        },
      };
      floatRig.update(0.5, false);
    }
  }

  // Electrobombas sobre su base de concreto: motor (con caja de bornes y
  // ventilador), acople a la vista (gira con la velocidad) y voluta.
  const px0 = 2.35;
  const pz = -0.95;
  const zSuc = pz - 0.9; // colector de succión
  const skidW = 0.9 * n + 0.3;
  const skid = box(skidW, 0.12, 1.0, mat(0x9aa0a6, { roughness: 0.9, map: tex("concreto", 2, 1) }));
  skid.position.set(px0 - 0.45 + skidW / 2, 0.06, pz);
  top.add(skid);
  const ay = 0.36; // altura del eje
  const pumps = ids.map((id, i) => {
    const x = px0 + i * 0.9;
    const ep = electroPump(id, ay);
    ep.group.position.set(x, 0, pz);
    top.add(ep.group);
    focusTag(ep.group, id);
    // Acople que gira con la velocidad: eje, cubos y chaveta.
    const rotor = new THREE.Group();
    const shaft = cyl(0.025, 0.12, steel, 12);
    shaft.rotation.x = Math.PI / 2;
    const hubs = [-0.025, 0.025].map((z) => {
      const h = cyl(0.045, 0.035, PUMP.black, 16);
      h.rotation.x = Math.PI / 2;
      h.position.z = z;
      return h;
    });
    const key = box(0.11, 0.018, 0.07, mat(0xffb020));
    rotor.add(shaft, ...hubs, key);
    rotor.position.set(x, ay, pz - 0.02);
    const tag = label(id);
    tag.position.set(x, 0.05, pz + 0.65);
    top.add(rotor, tag);
    // Succión desde el colector con su válvula de compuerta.
    const zs = pz + ep.suctionZ;
    const suc = flowMat(0xb8c0c8, 0x9fd8ff, { metalness: 0.6, roughness: 0.35 });
    const dis = flowMat(0x3d6585, 0x9fd8ff, { metalness: 0.3 });
    top.add(flowRun([[x, ay, zSuc], [x, ay, zs]], 0.04, suc));
    const sv = gateValve(0.04);
    sv.rotation.x = -Math.PI / 2;
    sv.position.set(x, ay, (zs + zSuc) / 2);
    // Descarga vertical: retención y compuerta bridadas.
    const zd = pz - 0.16;
    top.add(flowRun([[x, ep.dischargeY, zd], [x, 1.05, zd]], 0.04, dis));
    const cv = checkValve(0.04);
    cv.position.set(x, 0.6, zd);
    const dv = gateValve(0.04);
    dv.position.set(x, 0.86, zd);
    top.add(sv, cv, dv);
    const gl = ep.gland;
    return { id, rotor, fan: ep.fan, suc, dis, x, grp: ep.group, box: [x + gl[0] + 0.02, gl[1], pz + gl[2]] };
  });
  // Colector de succión desde el pie del tanque, de descarga hasta el hidroneumático y la bajada.
  const xEnd = px0 + (n - 1) * 0.9;
  const sucF = flowMat(0xb8c0c8, 0x9fd8ff, { metalness: 0.6, roughness: 0.35 });
  const disF = flowMat(0x3d6585, 0x9fd8ff, { metalness: 0.3 });
  const bajF = flowMat(0x3d6585, 0x9fd8ff, { metalness: 0.3 });
  top.add(flowRun([[tank ? tx + 0.55 : px0 - 0.4, ay, zSuc], [xEnd + 0.15, ay, zSuc]], 0.05, sucF));
  const hx = xEnd + 0.75;
  const hz = pz - 0.75;
  // Descarga: colector detrás de las bombas, sube por el muro de la caseta,
  // pasa sobre su puerta (2,45 m) y sale por el parapeto a la bajada.
  const downX = cx0 - 0.2;
  const zd0 = pz - 0.16;
  const zUp = roofDoorZ0 - 0.35;
  const yOver = 2.45;
  top.add(flowRun([[px0 - 0.15, 1.05, zd0], [downX, 1.05, zd0], [downX, 1.05, zUp], [downX, yOver, zUp], [downX, yOver, DP / 2 + 0.12], [downX, 1.09, DP / 2 + 0.12]], 0.05, disF));
  // Soportes de la tubería alta (sobre la puerta y en el parapeto).
  for (const z of [zUp + 0.6, DP / 2 - 0.15]) {
    const brk = box(0.2, 0.04, 0.06, steel);
    brk.position.set(downX + 0.08, yOver - 0.07, z);
    top.add(brk);
  }
  const hydro = cyl(0.17, 0.6, mat(0x45709a, { metalness: 0.3, roughness: 0.4 }), 28);
  hydro.position.set(hx, 0.5, hz);
  const hfoot = cyl(0.12, 0.2, mat(0x3a4048), 16);
  hfoot.position.set(hx, 0.1, hz);
  top.add(hfoot);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.17, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), hydro.material);
  dome.position.set(hx, 0.8, hz);
  top.add(hydro, dome, run([[hx, 0.9, hz], [hx, 1.05, hz], [hx, 1.05, pz - 0.16]], 0.03, pipeM));
  const gg = gauge(0.11);
  gg.position.set(hx - 0.25, 1.23, pz - 0.1);
  top.add(gg, run([[hx - 0.25, 1.05, pz - 0.16], [hx - 0.25, 1.12, pz - 0.16]], 0.012, steel));
  // Transmisor de presión en el colector.
  const pt = (spec.devices ?? []).find((d) => d.type === "jwsim/pressure-rs485");
  let ptPos = null;
  if (pt) {
    const tx2 = xEnd + 0.28; // entre la última bomba y el manómetro, a la vista
    const body = cyl(0.035, 0.14, mat(0xb8c0c8, { metalness: 0.6 }), 16);
    body.position.set(tx2, 1.17, pz - 0.16);
    const head = cyl(0.05, 0.06, mat(0x23272d), 16);
    head.position.set(tx2, 1.27, pz - 0.16);
    // Visor con la lectura (Err con el sensor abierto, apagado sin 24 V).
    const lcd = screen(0.1, 0.045, { bg: "#0b1a10", fg: "#5dff8a", font: "bold 60px monospace" });
    lcd.plane.position.set(tx2, 1.27, pz - 0.16 + 0.052);
    lcd.paint("--");
    const tag = label(pt.id);
    tag.position.set(tx2, 1.45, pz - 0.16);
    top.add(body, head, lcd.plane, tag);
    const ptMark = new THREE.Group();
    ptMark.position.set(tx2, 1.22, pz - 0.16);
    ptMark.userData.focusId = pt.id;
    top.add(ptMark);
    focusProxy(ptMark, [0.12, 0.24, 0.12]);
    ptPos = [tx2, 1.27, pz - 0.16];
    ptRig = { id: pt.id, lcd };
    dyn.push(lcd.plane);
  }
  // Bajada por la fachada con una derivación hacia cada piso.
  const front = DP / 2 + 0.12;
  g.add(flowRun([[downX, BH + 1.09, front], [downX, 0.3, front]], 0.05, bajF));
  for (let f = 0; f < floors; f++) g.add(flowRun([[downX, f * FH + 0.55, front], [downX - 0.25, f * FH + 0.55, front], [downX - 0.25, f * FH + 0.55, DP / 2]], 0.025, bajF));

  // Acometida de la red pública hasta el tanque elevado: viene por la vereda,
  // pasa por el medidor y su llave, sube por la fachada y entra por la tapa,
  // donde la válvula de flotador corta al llenarse (RED1.reposicion).
  if (tank) {
    const acoF = flowMat(0x8f9aa6, 0x9fd8ff, { metalness: 0.5, roughness: 0.4 });
    const yG = -(BH + 0.04);
    const xs = -0.12;
    const zs = DP / 2 + 0.7;
    const inX = tx - 0.32;
    const inZ = tz + 0.18;
    const vIn = 1.12; // válvula de flotador, bajo la tapa
    top.add(flowRun([[-2.2, yG + 0.08, zs], [xs, yG + 0.08, zs], [xs, yG + 0.08, DP / 2 - 0.4], [xs, 1.6, DP / 2 - 0.4], [xs, 1.6, inZ], [inX, 1.6, inZ], [inX, vIn, inZ]], 0.03, acoF));
    // Caja del medidor en la vereda (tapa con su visor) y llave de paso.
    const niche = box(0.42, 0.1, 0.3, mat(0x9aa0a6, { roughness: 0.95 }));
    niche.position.set(-1.35, yG + 0.05, zs);
    const lid = box(0.38, 0.015, 0.26, mat(0x3a4048, { metalness: 0.4 }));
    lid.position.set(-1.35, yG + 0.105, zs);
    const meter = cyl(0.05, 0.05, mat(0x1f56c8, { metalness: 0.3 }), 16);
    meter.position.set(-1.35, yG + 0.12, zs);
    const mDial = new THREE.Mesh(new THREE.CircleGeometry(0.04, 20), mat(0xf4f5f6));
    mDial.rotation.x = -Math.PI / 2;
    mDial.position.set(-1.35, yG + 0.146, zs);
    const mNeedle = box(0.004, 0.002, 0.034, mat(0xd8282d));
    mNeedle.position.set(-1.35, yG + 0.149, zs);
    const llave = gateValve(0.03);
    llave.rotation.z = Math.PI / 2;
    llave.position.set(-0.75, yG + 0.08, zs);
    const aTag = label("Acometida");
    aTag.position.set(-1.35, yG + 0.45, zs);
    top.add(niche, lid, meter, mDial, mNeedle, llave, aTag);
    // Válvula de flotador: cuerpo en la boca, brazo y boya que sigue el agua.
    const vBody = box(0.07, 0.06, 0.06, mat(0xc9a227, { metalness: 0.6, roughness: 0.35 }));
    vBody.position.set(inX, vIn, inZ);
    const ARM = 0.36;
    const arm = new THREE.Group();
    arm.position.set(inX, vIn - 0.02, inZ);
    arm.rotation.y = Math.atan2(-(tz - inZ), tx - inX); // hacia el centro del tanque
    const pitch = new THREE.Group();
    const rod = box(ARM, 0.012, 0.012, mat(0xc9a227, { metalness: 0.6 }));
    rod.position.x = ARM / 2;
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.065, 18, 12), mat(0xe9edf1, { roughness: 0.4 }));
    ball.position.x = ARM;
    pitch.add(rod, ball);
    arm.add(pitch);
    top.add(vBody, arm);
    dyn.push(arm, mNeedle);
    refill = {
      flow: acoF,
      update(level, on, dt) {
        const wy = 0.2 + Math.max(0, Math.min(1, level)) * tank.H;
        const dy = Math.max(-ARM * 0.85, Math.min(0.02, wy - (vIn - 0.02)));
        pitch.rotation.z = Math.asin(dy / ARM);
        flow(acoF, on ? 0.45 : 0, dt);
        if (on) mNeedle.rotation.y -= dt * 4;
      },
    };
  }

  // Tablero en la azotea, junto a la salida de la caseta y de frente al
  // pasillo (con 2 m libres delante), con canalizaciones a los motores.
  const panel = buildPanel(spec);
  const cx = Math.max(hx - 0.1, cx0 - 0.55 - panel.W / 2);
  const cz = pz + 1.0;
  panel.group.position.set(cx, 0, cz);
  top.add(panel.group);
  const yc = 0.06; // canalización apoyada en la losa
  const targets = [...pumps.map((pm) => pm.box), ...(ptPos ? [ptPos] : []), ...(tank ? [[tx + 0.25, tank.H + 0.32, tz + 0.1]] : [])];
  targets.forEach((t, k) => {
    const gx = cx + panel.glandX(k, targets.length);
    const gz = cz - panel.D / 2 + 0.08;
    const zl = gz - 0.06 - k * 0.07;
    top.add(run([[gx, panel.bottom, gz], [gx, yc, gz], [gx, yc, zl], [t[0], yc, zl], [t[0], yc, t[2]], [t[0], t[1], t[2]]], 0.022, conduitM));
  });
  const tag = label("Tablero");
  tag.position.set(cx, panel.bottom + panel.H + 0.2, cz);
  top.add(tag);
  const height = BH + 1.6;
  const flows = [sucF, disF, bajF, ...pumps.flatMap((pm) => [pm.suc, pm.dis]), ...(refill ? [refill.flow] : [])];
  g.updateMatrixWorld(true);
  const obstacles = [tank?.group, skid, hydro, hfoot, ...pumps.map((pm) => pm.grp)].filter(Boolean).map((o) => {
    const b = new THREE.Box3().setFromObject(o);
    return [b.min.x, b.max.x, b.min.z, b.max.z];
  });
  // Gabinete del tablero (sin contar la puerta abierta para poder acercarse a los mandos).
  obstacles.push([cx - panel.W / 2, cx + panel.W / 2, cz - panel.D / 2, cz + panel.D / 2]);
  // Tuberías a la altura del cuerpo: colector de descarga y su subida por el muro de la caseta.
  obstacles.push([px0 - 0.2, downX + 0.06, zd0 - 0.06, zd0 + 0.06], [downX - 0.06, cx0, zd0 - 0.06, zUp + 0.06]);
  // Sombras de contacto de los equipos sobre la losa de la azotea.
  for (const o of [panel.group, tank?.group, skid, hydro, ...pumps.map((pm) => pm.grp)].filter(Boolean)) {
    const b = new THREE.Box3().setFromObject(o);
    const sh = softShadow(b.max.x - b.min.x, b.max.z - b.min.z, 0.8);
    sh.position.set((b.min.x + b.max.x) / 2 - top.position.x, 0.006, (b.min.z + b.max.z) / 2 - top.position.z);
    top.add(sh);
  }
  bakeStatic(g, [panel.group, tank?.group, gg, ...dyn, ...pumps.flatMap((pm) => [pm.rotor, pm.fan])], new Set([winM, pipeM, ...flows.map((f) => f.mat)]));
  // Lugares por donde se camina (vista «Caminar», scene3d-caminar.js), en
  // coordenadas del edificio: rectángulos con su altura (fija o en rampa en
  // los tramos de escalera). Fuera de la planta del edificio, el suelo.
  const R = 0.22; // radio del cuerpo
  const RY = BH + 0.04;
  const rects = [{ x0: doorX - DW / 2 + R, x1: doorX + DW / 2 - R, z0: zF - 0.4, z1: DP / 2 + 0.6, y: 0 }];
  for (let f = 0; f <= floors; f++) {
    const y0 = f * FH;
    rects.push({ x0: inX0 + R, x1: inX1 - R, z0: LZ, z1: zF - R, y: f === floors ? RY : y0 });
    if (f === floors) break;
    rects.push({ x0: inX0 + R, x1: midX - 0.05 - R, z0: -LZ, z1: LZ, y: (x, z) => y0 + ((LZ - z) / (2 * LZ)) * (FH / 2) });
    rects.push({ x0: inX0 + R, x1: inX1 - R, z0: zB + R, z1: -LZ, y: y0 + FH / 2 });
    rects.push({ x0: midX + 0.05 + R, x1: inX1 - R, z0: -LZ, z1: LZ, y: (x, z) => y0 + FH / 2 + ((z + LZ) / (2 * LZ)) * (FH / 2) });
  }
  rects.push({ x0: cx0 - 0.6, x1: inX0 + R + 0.05, z0: roofDoor.z0 + R, z1: roofDoor.z1 - R, y: RY });
  rects.push({ x0: 0.08 + R, x1: cx0 - R, z0: -DP / 2 + 0.08 + R, z1: DP / 2 - 0.08 - R, y: RY, roof: true });
  const walk = {
    r: R,
    footprint: [-R, W + R, -DP / 2 - R, DP / 2 + R],
    rects,
    roofY: RY,
    spawn: { x: doorX, z: DP / 2 + 7, yaw: 0 },
    // Equipos de la azotea que no se atraviesan (cajas en planta, en coordenadas del edificio).
    obstacles,
    door: { x: doorX, zIn: zF - 0.5 },
    core: { x0: cx0, zF },
    roofDoor,
    panel: { x: cx, z: cz, d: panel.D },
    // Recorrido de la puerta a la azotea (pruebas): puntos x, z en orden.
    route: [
      [doorX, DP / 2 + 2],
      [doorX, (LZ + zF) / 2],
      ...Array.from({ length: floors }, () => [
        [(inX0 + midX) / 2, LZ - 0.05],
        [(inX0 + midX) / 2, (zB - LZ) / 2],
        [(midX + inX1) / 2, (zB - LZ) / 2],
        [(midX + inX1) / 2, (LZ + zF) / 2],
      ]).flat(),
      [inX0 + 0.3, (roofDoor.z0 + roofDoor.z1) / 2],
      [cx0 - 0.8, (roofDoor.z0 + roofDoor.z1) / 2],
    ],
  };
  return { group: g, pumps, gauge: gg, windows: winM, pipes: pipeM, sucF, disF, bajF, floatRig, refill, ptRig, panel, tank, tankId: tankDev?.id ?? null, height, roofY: BH + 0.04, size: [W, DP], walk };
}

/** Montacargas a escala 1:2: pozo de perfiles, cabina con su carga, losas y puertas de piso, máquina arriba. */
const LIFT_K = 0.5;
/** Leva de la cabina (altura local de su centro y media altura) y columnas de los finales de altura. */
const CAM_Y = 0.55;
const CAM_H = 0.06;
const LIFT_SW = { x: [0.2, 0.4], z: 0.628 };
let MESH_TEX = null;
/** Malla metálica (rejilla de 10 cm) con fondo transparente, para el pozo y las puertas. */
function meshTexture() {
  if (MESH_TEX) return MESH_TEX;
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  g.strokeStyle = "rgba(60,66,74,1)";
  g.lineWidth = 3;
  g.beginPath();
  for (let i = 0; i <= 64; i += 32) {
    g.moveTo(i, 0);
    g.lineTo(i, 64);
    g.moveTo(0, i);
    g.lineTo(64, i);
  }
  g.stroke();
  MESH_TEX = new THREE.CanvasTexture(c);
  MESH_TEX.wrapS = MESH_TEX.wrapT = THREE.RepeatWrapping;
  return MESH_TEX;
}
/** Panel de malla de w × h (m) en el plano YZ (normal en X) o XY (normal en Z). */
function meshPanel(w, h, normalZ = false) {
  const t = meshTexture().clone();
  t.repeat.set(w / 0.2, h / 0.2);
  t.needsUpdate = true;
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshStandardMaterial({ map: t, alphaTest: 0.4, transparent: false, side: THREE.DoubleSide, metalness: 0.5, roughness: 0.5 }),
  );
  if (!normalZ) m.rotation.y = Math.PI / 2;
  return m;
}

/**
 * Montacargas de obra: pozo de estructura metálica con malla y arriostres,
 * rieles guía, cabina con yugo, contrapeso en su propio riel, máquina con
 * tambor arriba y losas de cada piso sobre columnas, con baranda y puerta de
 * piso de malla (se desliza en Z al abrir). Pozo: x 0..1.1, z −0.55..0.55;
 * los pisos van a la derecha (x > 1.2).
 */
function buildLift(p) {
  const g = new THREE.Group();
  const n = Math.max(2, Math.min(6, Math.round(Number(p.pisos ?? 3))));
  const H = Math.max(0.5, Number(p.entrePisos ?? 3)) * LIFT_K;
  const top = (n - 1) * H;
  const tall = top + 1.6;
  const steel = mat(0x4c5561, { metalness: 0.55, roughness: 0.45 });
  const yellow = mat(0xd9a92a, { metalness: 0.2, roughness: 0.55 });
  const concrete = mat(0xa9adb2, { roughness: 0.95, metalness: 0 });
  const beamX = (len, y, z, m = steel) => {
    const b = box(len, 0.05, 0.05, m);
    b.position.set(0.55, y, z);
    return b;
  };
  const beamZ = (len, x, y, m = steel) => {
    const b = box(0.05, 0.05, len, m);
    b.position.set(x, y, 0);
    return b;
  };
  // Foso de concreto bajo el pozo.
  const pit = box(1.4, 0.12, 1.4, concrete);
  pit.position.set(0.55, 0.06, 0);
  g.add(pit);
  // Columnas, anillos en cada piso y a media altura, y malla atrás y a los lados.
  for (const [x, z] of [[0, -0.55], [1.1, -0.55], [0, 0.55], [1.1, 0.55]]) {
    const pst = box(0.08, tall, 0.08, steel);
    pst.position.set(x, tall / 2, z);
    g.add(pst);
  }
  const rings = [];
  for (let i = 0; i < n; i++) rings.push(i * H + 0.02, i * H + H / 2);
  rings.push(tall - 0.05);
  for (const y of rings) {
    if (y > tall) continue;
    g.add(beamX(1.1, y, -0.55), beamX(1.1, y, 0.55), beamZ(1.1, 0, y));
  }
  const back = meshPanel(1.1, tall - 0.1);
  back.position.set(0.0, tall / 2, 0);
  const sideA = meshPanel(1.1, Math.min(2.0, tall - 0.1), true);
  sideA.position.set(0.55, Math.min(2.0, tall - 0.1) / 2 + 0.05, 0.55);
  const sideB = sideA.clone();
  sideB.position.z = -0.55;
  g.add(back, sideA, sideB);
  // Arriostres en X en la cara de atrás, entre anillos de piso.
  for (let i = 0; i < n - 1; i++) {
    const y0 = i * H;
    const y1 = (i + 1) * H;
    const len = Math.hypot(1.1, y1 - y0);
    const ang = Math.atan2(y1 - y0, 1.1);
    for (const sgn of [1, -1]) {
      const d = box(0.03, len, 0.03, steel);
      d.position.set(-0.01, (y0 + y1) / 2, 0);
      d.rotation.x = sgn * (Math.PI / 2 - ang);
      g.add(d);
    }
  }
  // Rieles guía de la cabina (perfil T) a los lados.
  for (const z of [-0.5, 0.5]) {
    const rail = box(0.04, tall - 0.1, 0.02, mat(0x9aa3ad, { metalness: 0.8, roughness: 0.25 }));
    rail.position.set(0.55, (tall - 0.1) / 2 + 0.05, z);
    g.add(rail);
  }
  // Contrapeso detrás del pozo, en su propio riel: baja cuando la cabina sube.
  const cwRail = box(0.03, tall - 0.1, 0.03, steel);
  cwRail.position.set(-0.22, (tall - 0.1) / 2 + 0.05, -0.2);
  const cw = new THREE.Group();
  const cwFrame = box(0.14, 0.7, 0.34, steel);
  cwFrame.position.y = 0.35;
  cw.add(cwFrame);
  for (let i = 0; i < 6; i++) {
    const blk = box(0.12, 0.09, 0.3, mat(0x2b2f35, { metalness: 0.3 }));
    blk.position.y = 0.08 + i * 0.1;
    cw.add(blk);
  }
  cw.position.set(-0.22, 0, 0);
  g.add(cwRail, cw);

  // Máquina: plataforma con baranda, motor, reductor y tambor sobre el pozo.
  const deck = box(1.5, 0.07, 1.4, mat(0x3a4048, { metalness: 0.4 }));
  deck.position.set(0.45, tall, 0);
  g.add(deck);
  for (const z of [-0.68, 0.68]) {
    const rail = box(1.5, 0.03, 0.03, yellow);
    rail.position.set(0.45, tall + 0.55, z);
    g.add(rail);
    for (const x of [-0.28, 0.45, 1.18]) {
      const st = box(0.03, 0.55, 0.03, yellow);
      st.position.set(x, tall + 0.28, z);
      g.add(st);
    }
  }
  const fm = fieldMotor({ id: String(p.motor ?? "M").split(".")[0], type: "jwsim/motor-3ph" });
  const mot = fm.group;
  mot.scale.setScalar(0.75);
  mot.position.set(0.12, tall + 0.03 - 0.06, 0);
  const gearbox = box(0.2, 0.22, 0.24, mat(0x3d6585, { metalness: 0.3 }));
  gearbox.position.set(0.5, tall + 0.15, 0);
  const drum = new THREE.Group();
  const dr = cyl(0.11, 0.3, mat(0x9aa3ad, { metalness: 0.5 }), 20);
  dr.rotation.z = Math.PI / 2;
  const mark = box(0.32, 0.02, 0.03, mat(0xffb020));
  mark.position.y = 0.11;
  drum.add(dr, mark);
  drum.position.set(0.72, tall + 0.14, 0);
  // Polea de desvío hacia el contrapeso.
  const sheave = cyl(0.08, 0.04, mat(0x9aa3ad, { metalness: 0.6 }), 18);
  sheave.rotation.x = Math.PI / 2;
  sheave.position.set(-0.22, tall + 0.12, -0.2);
  g.add(mot, gearbox, drum, sheave);

  // Pisos: losa sobre columnas, borde amarillo junto al pozo, baranda en los
  // otros tres lados y puerta de piso de malla con marco amarillo.
  const doors = [];
  const slabM = mat(0xb4b8bd, { roughness: 0.9, metalness: 0 });
  for (let i = 0; i < n; i++) {
    const y = i * H;
    if (i > 0) {
      const slab = box(1.4, 0.1, 1.4, slabM);
      slab.position.set(1.9, y - 0.05, 0);
      g.add(slab);
    } else {
      const slab = box(1.4, 0.04, 1.4, slabM);
      slab.position.set(1.9, 0.02, 0);
      g.add(slab);
    }
    const edge = box(0.06, 0.02, 1.4, yellow);
    edge.position.set(1.23, y + 0.01, 0);
    g.add(edge);
    if (i > 0) {
      // Baranda: pasamanos, travesaño y rodapié en x = 2.58 y z = ±0.68,
      // sobre parantes apoyados en la losa (a lo más cada 0.7 m).
      const hr = (len, x, z, alongZ) => {
        for (const [hy, th] of [[0.95, 0.035], [0.5, 0.025], [0.06, 0.12]]) {
          const r = alongZ ? box(0.03, th, len, yellow) : box(len, th, 0.03, yellow);
          r.position.set(x, y + hy, z);
          g.add(r);
        }
        const k = Math.max(1, Math.ceil(len / 0.7));
        for (let j = 0; j <= k; j++) {
          const u = -len / 2 + 0.02 + (j * (len - 0.04)) / k;
          const pst = box(0.04, 0.97, 0.04, yellow);
          pst.position.set(alongZ ? x : x + u, y + 0.485, alongZ ? u : z);
          g.add(pst);
        }
      };
      hr(1.4, 2.58, 0, true);
      hr(1.3, 1.95, 0.68, false);
      hr(1.3, 1.95, -0.68, false);
    }
    // Puerta de piso: marco amarillo con malla (0.9 × 0.95).
    const door = new THREE.Group();
    const dm = meshPanel(0.86, 0.92);
    door.add(dm);
    for (const [w, h, yy, zz] of [[0.04, 0.04, 0.47, 0], [0.04, 0.04, -0.47, 0]]) {
      const f = box(w, h, 0.9, yellow);
      f.position.set(0, yy, zz);
      door.add(f);
    }
    for (const zz of [-0.45, 0.45]) {
      const f = box(0.04, 0.98, 0.04, yellow);
      f.position.set(0, 0, zz);
      door.add(f);
    }
    door.position.set(1.18, y + 0.5, 0);
    g.add(door);
    doors.push(door);
    // Marco de la puerta del lado del piso: jambas y dintel (allí van el
    // final de puerta y la botonera de llamada).
    for (const zz of [-0.52, 0.52]) {
      const jb = box(0.04, 1.32, 0.04, yellow);
      jb.position.set(1.25, y + 0.66, zz);
      g.add(jb);
    }
    const lintel = box(0.04, 0.05, 1.08, yellow);
    lintel.position.set(1.25, y + 1.3, 0);
    g.add(lintel);
    const tag = label(i === 0 ? "PB" : `P${i}`);
    tag.position.set(2.4, y + 0.3, 0.6);
    g.add(tag);
  }
  // Columnas que sostienen las losas.
  if (n > 1) {
    for (const [x, z] of [[1.25, -0.66], [2.55, -0.66], [1.25, 0.66], [2.55, 0.66]]) {
      const c = box(0.12, top, 0.12, concrete);
      c.position.set(x, top / 2, z);
      g.add(c);
    }
  }
  // Botonera de llamada en cada piso: caja en la jamba del lado +z de la
  // puerta, a la altura de la mano (1.2 m reales) y girada hacia el frente
  // para verla y pulsarla con clic sin rodear el pozo.
  const station = (i, id) => {
    const st = new THREE.Group();
    const boxB = box(0.05, 0.26, 0.15, mat(0xc9cfd6, { metalness: 0.5, roughness: 0.3 }));
    boxB.position.x = 0.025;
    const btn = cyl(0.04, 0.03, mat(0x2f8be0, { roughness: 0.4 }), 20);
    btn.rotation.z = Math.PI / 2;
    btn.position.x = 0.065;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.047, 0.007, 6, 22), mat(0xb8c0c8, { metalness: 0.7 }));
    ring.rotation.y = Math.PI / 2;
    ring.position.x = 0.052;
    const t = label(id);
    t.position.set(0.06, 0.22, 0);
    st.add(boxB, btn, ring, t);
    st.position.set(1.27, i * H + 0.6, 0.56);
    st.rotation.y = -Math.PI / 5;
    g.add(st);
    return { btn };
  };
  // Cabina: piso de plancha estriada, fondo de acero, lados de malla, techo y
  // yugo con el enganche del cable; la carga adentro.
  const cab = new THREE.Group();
  const floor = box(0.95, 0.06, 0.95, mat(0x6b737d, { metalness: 0.6, roughness: 0.35 }));
  floor.position.y = 0.03;
  const roof = box(0.95, 0.04, 0.95, steel);
  roof.position.y = 1.0;
  const backW = box(0.03, 1.0, 0.95, mat(0xc9cfd6, { metalness: 0.4 }));
  backW.position.set(-0.46, 0.5, 0);
  const side1 = meshPanel(0.95, 0.96, true);
  side1.position.set(0, 0.5, 0.46);
  const side2 = side1.clone();
  side2.position.z = -0.46;
  const yoke = box(0.06, 0.06, 1.0, yellow);
  yoke.position.set(0, 1.12, 0);
  const yokeL = box(0.05, 1.12, 0.05, yellow);
  yokeL.position.set(0, 0.56, 0.49);
  const yokeR = yokeL.clone();
  yokeR.position.z = -0.49;
  const crate = box(0.4, 0.32, 0.4, mat(0xa87a3c));
  crate.position.set(-0.1, 0.22, 0);
  const extra = box(0.5, 0.36, 0.5, mat(0xd8282d));
  extra.position.set(0.05, 0.56, 0.05);
  extra.visible = false;
  // Leva (rampa naranja) en el costado +z de la cabina: al pasar empuja el
  // rodillo de los finales de piso y, si se pasa de largo, los de seguridad.
  const cam = box(0.34, 2 * CAM_H, 0.04, mat(0xff8a00, { roughness: 0.5 }));
  // Cubre en x los rodillos de las dos columnas (x ≈ 0.26 y 0.46 en el pozo).
  cam.position.set(0.36 - 0.55, CAM_Y, 0.505);
  const camArm = box(0.04, 0.04, 0.03, steel);
  camArm.position.set(0.36 - 0.55, CAM_Y, 0.47);
  cab.add(floor, roof, backW, side1, side2, yoke, yokeL, yokeR, crate, extra, cam, camArm);
  cab.position.set(0.55, 0, 0);
  const rope = cyl(0.01, 1, mat(0x23272d), 6);
  rope.position.set(0.55, 0, 0);
  const cwRope = cyl(0.008, 1, mat(0x23272d), 6);
  cwRope.position.set(-0.22, 0, -0.2);
  g.add(cab, rope, cwRope);
  /**
   * Final de carrera del montacargas, montado donde lo acciona su pieza:
   *  - altura (SQ de piso y de seguridad): por fuera del costado +z del pozo,
   *    con la palanca hacia adentro; lo empuja la leva de la cabina. Los de
   *    piso van en la columna A (rodillo a la mitad de la leva cuando la
   *    cabina está en su cota); los de sobrerrecorrido en la B, con el
   *    rodillo justo encima (o debajo) del borde de la leva: solo los toca
   *    si la cabina se pasa.
   *  - puertaN (SP): colgado del dintel de la puerta de ese piso, con el
   *    rodillo sobre el larguero de arriba de la puerta: puerta cerrada =
   *    palanca pisada.
   *  - sobrecarga (BW): sobre el techo de la cabina, junto al enganche del
   *    cable (viaja con la cabina).
   * Devuelve el grupo ya ubicado, o null si la señal no es de este equipo.
   */
  const liftSwitch = (s, key, epK) => {
    const b = rollerSwitch();
    const min = Number(s.params?.min ?? 0);
    const max = Number(s.params?.max ?? min);
    let sc = 1.6;
    let parent = g;
    if (key === "altura") {
      const up = max >= 50;
      const down = min <= -50;
      const col = up || down ? 1 : 0;
      const k = (up ? min : down ? max : (min + max) / 2) * epK;
      // Cuerpo vertical con el frente (y su piloto) hacia +x y la palanca
      // horizontal hacia el pozo; el rodillo queda 0.028 m bajo el origen.
      const y = k + CAM_Y + (up ? CAM_H + 0.03 : down ? -CAM_H - 0.03 : 0) + 0.028;
      const x = LIFT_SW.x[col];
      b.rotation.y = Math.PI / 2;
      b.userData.leverRest = -Math.PI / 2;
      b.userData.lever.rotation.z = -Math.PI / 2;
      b.position.set(x, y, LIFT_SW.z);
      // Ménsula: pletina detrás del cuerpo hasta la columna del pozo (x = 0).
      const bar = box(x + 0.04, 0.03, 0.02, mat(0x5b6470, { metalness: 0.4 }));
      bar.position.set((x + 0.04) / 2 - 0.015, y - 0.15, 0.688);
      const leg = box(0.03, 0.03, 0.11, bar.material);
      leg.position.set(0, y - 0.15, 0.64);
      g.add(bar, leg);
    } else if (/^puerta\d+$/.test(key)) {
      const i = Number(key.slice(6));
      if (i >= n) return null;
      sc = 1.4;
      const y = i * H;
      b.setRotationFromMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, -1, 0), new THREE.Vector3(1, 0, 0)));
      b.position.set(1.127, y + 1.082, -0.36);
      const br = box(0.1, 0.03, 0.05, mat(0x5b6470, { metalness: 0.4 }));
      br.position.set(1.19, y + 1.29, -0.36);
      g.add(br);
    } else if (key === "sobrecarga") {
      sc = 1.2;
      b.position.set(-0.2, 1.02 + 0.152 * sc, 0.25);
      parent = cab;
    } else return null;
    b.scale.setScalar(sc);
    parent.add(b);
    // Rótulo arriba del interruptor, sea cual sea su giro.
    const t = label(s.id);
    t.position.copy(new THREE.Vector3(0, 0.16, 0).applyQuaternion(b.quaternion.clone().invert()).divideScalar(sc));
    b.add(t);
    return b;
  };
  return { group: g, cab, rope, cw, cwRope, drum, doors, extra, tall, station, liftSwitch, n, motorRotor: fm, height: tall + 0.6, size: [2.7, 1.4] };
}

/** Filtro de arena: tanque a presión con su lecho (se oscurece al colmatarse), válvulas y manómetro diferencial. */
function buildFilter() {
  const g = new THREE.Group();
  const shell = cyl(0.42, 1.5, mat(0x3d6585, { metalness: 0.3, roughness: 0.4, transparent: true, opacity: 0.55 }), 32);
  shell.position.set(0.6, 0.95, 0);
  const capT = new THREE.Mesh(new THREE.SphereGeometry(0.42, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2), shell.material);
  capT.position.set(0.6, 1.7, 0);
  const gravel = cyl(0.4, 0.25, mat(0x7f8790), 28);
  gravel.position.set(0.6, 0.33, 0);
  const bedM = mat(0xe2c98f, { roughness: 0.95 });
  const sand = cyl(0.4, 0.5, bedM, 28);
  sand.position.set(0.6, 0.71, 0);
  const anth = cyl(0.4, 0.2, mat(0x2a2e33, { roughness: 0.9 }), 28);
  anth.position.set(0.6, 1.06, 0);
  const waterM = mat(0x9cc3ee, { transparent: true, opacity: 0.45 });
  const water = cyl(0.4, 0.5, waterM, 28);
  water.position.set(0.6, 1.42, 0);
  for (const x of [0.38, 0.82]) {
    const leg = box(0.06, 0.25, 0.06, mat(COL.post));
    leg.position.set(x, 0.12, 0);
    g.add(leg);
  }
  const pipeM = mat(0x3d6585, { metalness: 0.3 });
  const inP = cyl(0.04, 0.6, pipeM, 12);
  inP.rotation.z = Math.PI / 2;
  inP.position.set(0.0, 1.85, 0);
  const outP = cyl(0.04, 0.7, pipeM, 12);
  outP.rotation.z = Math.PI / 2;
  outP.position.set(1.2, 0.3, 0);
  const gg = gauge(0.1);
  gg.position.set(0.6, 1.25, 0.45);
  g.add(shell, capT, gravel, sand, anth, water, inP, outP, gg);
  return { group: g, bedM, waterM, gauge: gg, height: 2.3, size: [1.6, 0.9] };
}

/** Dosificadora de cloro: tanque de hipoclorito con la bomba encima y su LED. */
function buildChlorinator() {
  const g = new THREE.Group();
  const tank = cyl(0.2, 0.55, mat(0xf4f5f6, { roughness: 0.5 }), 24);
  tank.position.set(0.3, 0.28, 0);
  const liquid = cyl(0.18, 0.5, mat(0xe8f27a, { transparent: true, opacity: 0.6 }), 24);
  liquid.position.set(0.3, 0.27, 0);
  const head = box(0.26, 0.16, 0.18, mat(0xd8282d));
  head.position.set(0.3, 0.64, 0);
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.025, 12, 8), mat(COL.off, { emissive: 0x000000 }));
  led.position.set(0.38, 0.66, 0.1);
  g.add(tank, liquid, head, led);
  return { group: g, led, liquid, height: 1.2, size: [0.6, 0.4] };
}

const outOf = (id) => V.snap?.devices.find((d) => d.id === id)?.outputs ?? {};

/**
 * Calidad adaptable: si tras unos segundos la vista no llega a 24 cuadros por
 * segundo (GPU integrada, escritorio remoto, render por software), se quitan
 * los reflejos del entorno, que son lo más caro por píxel. No vuelve atrás
 * hasta reabrir la app.
 */
function checkQuality(now) {
  if (V.lowQuality || V.forceHigh || !V.envMap) return;
  V.qualityFrom ??= now;
  if (now - V.qualityFrom < 3000) return;
  if (V.frames.length >= 24) {
    V.qualityFrom = now; // sigue midiendo: una escena más pesada puede bajar luego
    return;
  }
  V.lowQuality = true;
  V.scene.environment = null;
  if (V.sun) V.sun.castShadow = false;
  const p = V.palette(V.isDark());
  V.scene.children.forEach((o) => {
    if (o.isHemisphereLight) o.intensity = p.hemi * 1.6;
  });
  console.info(`[3D] ${V.frames.length} FPS: calidad reducida (sin reflejos del entorno)`);
}

// ------------------------------------------------------------ puerta del tablero
// Abre o cierra la puerta con un giro suave (bisagra), no de golpe.
V.doorOpen = true;
V.doorAngle = null;
function setDoor(open, immediate = false) {
  V.doorOpen = !!open;
  if (!immediate) return;
  const dr = V.panel?.group?.userData?.door;
  if (!dr?.set) return;
  V.doorRef = dr;
  V.doorAngle = V.doorOpen ? dr.OPEN : 0;
  V.doorAnim = null;
  dr.set(V.doorAngle);
  V.panel?.group?.updateMatrixWorld(true);
}
function doorFrame() {
  const dr = V.panel?.group?.userData?.door;
  if (!dr?.set) return;
  const target = V.doorOpen ? dr.OPEN : 0;
  if (V.doorAngle === null || dr !== V.doorRef) {
    // Tablero nuevo (se rearmó la planta): queda como estaba, sin animar.
    V.doorRef = dr;
    V.doorAngle = target;
    V.doorAnim = null;
    dr.set(target);
    return;
  }
  if (V.doorAngle === target && !V.doorAnim) return;
  // Giro con arranque y llegada suaves, por tiempo (igual con pocos cuadros):
  // ~1 s de abierta a cerrada.
  const now = performance.now();
  if (!V.doorAnim || V.doorAnim.to !== target) {
    const T = 1000 * Math.max(0.25, Math.abs(target - V.doorAngle) / Math.abs(dr.OPEN));
    V.doorAnim = { from: V.doorAngle, to: target, t0: now, T };
  }
  const { from, to, t0, T } = V.doorAnim;
  const u = Math.min(1, (now - t0) / T);
  const k = u * u * (3 - 2 * u);
  V.doorAngle = u >= 1 ? to : from + (to - from) * k;
  if (u >= 1) V.doorAnim = null;
  dr.set(V.doorAngle);
  if (u >= 1) {
    V.panel?.group?.updateMatrixWorld(true);
    const cb = V.afterDoor;
    V.afterDoor = null;
    cb?.();
  }
}

// Hojas del portaplanos: salen y se abanican al abrir los planos, y vuelven al cerrar.
V.folioOpen = false;
V.folioLift = 0;
function folioFrame() {
  const fa = V.panel?.group?.userData?.folioAnim;
  if (!fa) return;
  const target = V.folioOpen ? 1 : 0;
  if (fa !== V.folioAnimRef) {
    V.folioAnimRef = fa;
    V.folioLift = target;
    V.folioAnim = null;
    fa.set(target);
    return;
  }
  if (V.folioLift === target && !V.folioAnim) return;
  const now = performance.now();
  if (!V.folioAnim || V.folioAnim.to !== target) {
    const T = 320 * Math.max(0.25, Math.abs(target - V.folioLift));
    V.folioAnim = { from: V.folioLift, to: target, t0: now, T };
  }
  const { from, to, t0, T } = V.folioAnim;
  const u = Math.min(1, (now - t0) / T);
  const k = 1 - Math.pow(1 - u, 3);
  V.folioLift = u >= 1 ? to : from + (to - from) * k;
  if (u >= 1) V.folioAnim = null;
  fa.set(V.folioLift);
}

/**
 * Aviso de falla en la Planta 3D (cortocircuito, fusible fundido, cruce…):
 * cada falla nueva de la simulación aparece arriba, en rojo, unos segundos.
 */
function faultAlert() {
  // Solo con la simulación en marcha (una vista previa detenida no avisa).
  if (!window.JwsimScene?.running?.()) {
    V.faultSeen = 0;
    return;
  }
  const fs = V.snap?.faults ?? [];
  if (fs.length < (V.faultSeen ?? 0)) V.faultSeen = 0; // simulación nueva o rearme
  if (fs.length === (V.faultSeen ?? 0)) return;
  const fresh = fs.slice(V.faultSeen ?? 0);
  V.faultSeen = fs.length;
  if (!V.faultEl) {
    V.faultEl = document.createElement("div");
    V.faultEl.className = "view3d-fault";
    V.faultEl.setAttribute("role", "alert");
    document.getElementById("view3d")?.append(V.faultEl);
  }
  const f = fresh.find((x) => x.type === "fuse") ?? fresh[0];
  const fix = f.type === "fuse"
    ? "Detenga la simulación, corrija el cableado y vuelva a ejecutar (el fusible se repone con clic en él o con Rearmar)."
    : "Detenga la simulación, corrija el cableado y vuelva a ejecutar (o use Rearmar).";
  // Sin la lista de bornes unidos (queda en el panel de fallas del esquema).
  V.faultEl.textContent = `⚠ ${String(f.message).replace(/\s*\([^()]*\)\s*$/, "")}. ${fix}`.replace(/\.\./g, ".");
  V.faultEl.hidden = false;
  clearTimeout(V.faultT);
  V.faultT = setTimeout(() => V.faultEl && (V.faultEl.hidden = true), 9000);
  window.JwsimSound?.click?.("contactor", false);
}

function frame(now) {
  requestAnimationFrame(frame);
  if (!V.visible) {
    V.qualityFrom = null;
    return;
  }
  doorFrame();
  folioFrame();
  faultAlert();
  V.frames.push(now);
  while (V.frames.length && now - V.frames[0] > 1000) V.frames.shift();
  // Contador de cuadros por segundo: discreto, abajo a la derecha (cada 0,5 s).
  if (now - (V.fpsAt ?? 0) > 500) {
    V.fpsAt = now;
    if (!V.fpsEl) {
      V.fpsEl = document.createElement("div");
      V.fpsEl.className = "view3d-fps";
      V.fpsEl.setAttribute("aria-hidden", "true");
      document.getElementById("view3d")?.append(V.fpsEl);
    }
    V.fpsEl.textContent = `${V.frames.length} FPS`;
  }
  checkQuality(now);
  const running = !!window.JwsimScene?.isRunning?.();
  // Tiempo simulado desde la última instantánea (extrapolación).
  const dt = running ? Math.min(0.2, ((performance.now() - V.snapWall) / 1000) * V.simRate) : 0;
  for (const pf of V.pipeFlows ?? []) flow(pf.fm, Number(outOf(pf.id).caudalEntrada ?? 0) > 0 ? 0.45 : 0, 1 / 60);
  for (const r of V.modelRotors ?? []) r.node.rotation[r.axis] -= valOf(outOf(r.id).speed) * 0.35;
  for (const [id, o] of V.objects) {
    const out = outOf(id);
    const m = o.model;
    if (CONVEYORS.has(o.type)) {
      const v = Number(out.avance ?? 0);
      // Con física, cada caja con su velocidad (puede no ir con la cinta).
      const vs = out.velPiezas;
      m.belt.offset.x = (m.belt.offset.x - (v * (1 / 60)) / 0.2) % 1;
      for (const r of m.rollers) r.rotation.y -= (v / (m.rollerR ?? 0.05)) * (1 / 60);
      const xs = (out.piezas ?? []).map((px, i) => px + Number(vs?.[i] ?? v) * dt);
      while (m.pieces.children.length < xs.length) m.pieces.add(m.makePiece ? m.makePiece() : box(m.len, m.len * 0.8, m.len, mat(COL.piece)));
      while (m.pieces.children.length > xs.length) m.pieces.remove(m.pieces.children.at(-1));
      xs.forEach((px, i) => m.pieces.children[i].position.set(px, m.pieceY ?? 0.74 + (m.len * 0.8) / 2, 0));
      if (m.blade) m.blade.position.y = out.topeArriba ? 0.8 : 0.62;
      if (m.paddle) m.paddle.position.z = out.desviadorAfuera ? m.W / 2 - 0.02 : -m.W / 2 + 0.02;
    } else if (FLOW.has(o.type)) {
      m.update(out, m.pusherId ? outOf(m.pusherId) : null, dt);
    } else if (o.type === "jwsim/tank") {
      const lvl = Math.max(0.001, Math.min(1, Number(out.nivelPct ?? 0) / 100));
      m.water.scale.y = lvl * m.H;
      m.water.position.y = 0.2 + (lvl * m.H) / 2;
      if (m.cone) m.water.scale.x = m.water.scale.z = 0.23 + 0.77 * lvl;
      if (out.bombeando) {
        m.impeller.rotation.x += 0.2;
        if (m.fan) m.fan.rotation.z += 0.2;
      }
      m.water.material.color.setHex(out.rebalse ? COL.warn : COL.water);
    } else if (o.type === "jwsim/door") {
      const pos = Math.max(0, Math.min(1, Number(out.posicionPct ?? 0) / 100));
      m.panel.position.x = m.A / 2 + pos * m.A;
      m.person.visible = !!out.persona;
      m.ray.material.opacity = out.persona ? 0.25 : 0.8;
    } else if (o.type === "jwsim/sand-filter") {
      const c = Math.max(0, Math.min(1, Number(out.colmatacion ?? 0) / 100));
      m.bedM.color.setRGB(0.886 - 0.5 * c, 0.788 - 0.5 * c, 0.561 - 0.4 * c);
      m.waterM.color.setHex(out.lavando ? 0x9a7a4a : 0x9cc3ee);
      needleTo(m.gauge, Number(out.dp ?? 0), 2);
    } else if (o.type === "jwsim/chlorinator") {
      m.led.material.color.setHex(out.dosificando ? COL.on : COL.off);
      m.led.material.emissive.setHex(out.dosificando ? 0x1f8a46 : 0x000000);
      const lv = Math.max(0.02, Number(out.tanque ?? 0) / 100);
      m.liquid.scale.y = lv;
      m.liquid.position.y = 0.02 + (0.5 * lv) / 2;
    } else if (o.type === "jwsim/lift") {
      const y = Number(out.altura ?? 0) * LIFT_K;
      m.cab.position.y = y;
      m.rope.scale.y = Math.max(0.01, m.tall - y - 1.0);
      m.rope.position.y = (m.tall + y + 1.0) / 2;
      // Contrapeso: recorre el pozo en sentido contrario a la cabina.
      if (m.cw) {
        const yc = Math.max(0.12, m.tall - 0.9 - y);
        m.cw.position.y = yc;
        m.cwRope.scale.y = Math.max(0.01, m.tall - yc - 0.7);
        m.cwRope.position.y = (m.tall + yc + 0.7) / 2;
      }
      const sp = valOf(outOf(String(o.motor ?? "")).speed);
      m.drum.rotation.x += sp * 0.3;
      m.motorRotor?.update({ speed: sp });
      for (const c of m.calls ?? []) c.btn.position.x = window.JwsimScene?.actionState?.(c.id, "press") ? 0.052 : 0.065;
      m.doors.forEach((dd, i) => {
        dd.position.z = out[`puerta${i}`] ? 0.8 : 0;
      });
      m.extra.visible = !!out.sobrecarga;
    } else if (o.type === "jwsim/building-water") {
      // Giro a una velocidad que se vea (a 60 Hz real se vería quieto) y
      // bandas de flujo según el caudal de cada tramo.
      const dtf = 1 / 60;
      const qB = Number(out.qBombas ?? 0);
      const nOn = Math.max(1, Number(out.bombas ?? 1));
      for (const pm of m.pumps) {
        const sp = valOf(outOf(pm.id).speed);
        pm.rotor.rotation.z += sp * 0.2;
        if (pm.fan) pm.fan.rotation.z += sp * 0.2;
        const vq = Math.abs(sp) > 0.05 && qB > 0.5 ? 0.2 + 0.5 * Math.min(1, qB / nOn / 150) : 0;
        if (pm.suc) {
          flow(pm.suc, vq, dtf);
          flow(pm.dis, vq, dtf);
        }
      }
      if (m.sucF) {
        const vb = qB > 0.5 ? 0.2 + 0.5 * Math.min(1, qB / 300) : 0;
        flow(m.sucF, vb, dtf);
        flow(m.disF, vb, dtf);
        const qc = Number(out.qConsumo ?? 0);
        flow(m.bajF, qc > 0.5 ? 0.2 + 0.5 * Math.min(1, qc / 200) : 0, dtf);
      }
      if (m.ptRig) {
        const po = outOf(m.ptRig.id);
        m.ptRig.lcd.paint(po.powered === false ? "" : po.sensor === "abierto" ? "Err" : `${Number(po.presion ?? 0).toFixed(2)}`);
      }
      if (m.tankId) {
        const lvl = Number(outOf(m.tankId).nivelPct ?? 0) / 100;
        m.refill?.update(lvl, !!out.reposicion, dtf);
        if (m.floatRig) m.floatRig.update(lvl, !!outOf(m.floatRig.id).up);
      }
      needleTo(m.gauge, Number(out.presion ?? 0), 10);
      const q = Math.min(1, Number(out.qConsumo ?? 0) / 120);
      m.windows.emissive.setRGB(0.55 * q, 0.75 * q, 1.0 * q);
      m.pipes.color.setHex(Number(out.presion ?? 0) > 0.5 ? 0x1f56c8 : 0x9cc3ee);
    } else if (o.type === "jwsim/compressor") {
      needleTo(m.gauge, Number(out.pressure ?? 0), 12);
      if (out.running) m.wheel.rotation.z -= 0.5;
      m.led.material.color.setHex(out.running ? COL.on : COL.off);
      m.led.material.emissive.setHex(out.running ? 0x1f8a46 : 0x000000);
    } else if (o.type === "jwsim/service-unit") {
      needleTo(m.gauge, Number(out.pressure ?? 0), 10);
    } else if (o.type === "jwsim/kuka-kr60") {
      m.update(out, dt, V.snap ? Number(V.snap.t_ms) / 1000 + dt : null, running);
    } else {
      const pos = Math.max(0, Math.min(1, Number(out.position ?? 0)));
      // Vástago desde el interior de la tapa hasta la tuerca de la cabeza.
      const x0 = CYL.front - 0.025;
      const x1 = headX(pos) - 0.025;
      m.rod.scale.y = x1 - x0;
      m.rod.position.set((x0 + x1) / 2, CYL.y, CYL.z);
      m.tip.position.set(x1, CYL.y, CYL.z);
    }
    for (const { id: sid, b } of o.beacons) {
      const so = outOf(sid);
      const on = !!(so.actuated ?? so.detecting);
      lightBeacon(b, on);
      if (b.userData.lever) b.userData.lever.rotation.z = (b.userData.leverRest ?? 0) + (on ? 0.45 : 0);
    }
  }
  for (const f of V.field ?? []) f.m.update(outOf(f.id));
  // Tablero: frecuencia y LED de cada variador, pilotos de la puerta y estado del PLC.
  if (V.panel) {
    for (const v of V.panel.vfds) {
      const o = outOf(v.id);
      const hz = valOf(o.hz);
      v.paint(!o.powered ? "" : typeof o.lcd === "string" ? o.lcd : hz.toFixed(1));
      v.led.material.color.setHex(o.running ? COL.on : COL.off);
      v.led.material.emissive.setHex(o.running ? 0x1f8a46 : 0x000000);
    }
    for (const l of V.panel.lamps) {
      const o = outOf(l.id);
      const lit = !!(l.key ? o[l.key] : o.lit);
      l.lens.material.emissive.setHex(lit ? l.hex : 0x000000);
      l.lens.material.color.setHex(lit ? l.hex : (l.off ?? dimHex(l.hex)));
    }
    for (const k of V.panel.mods ?? []) k.update(outOf(k.id));
    for (const s of V.panel.dwins ?? []) s.update(outOf(s.id));
    for (const f of V.panel.fuses ?? []) {
      const b = !!outOf(f.id).blown;
      if (f.blown === b) continue;
      f.blown = b;
      f.win.material.color.setHex(b ? 0xd8282d : 0x2fae4f);
      f.win.material.emissive.setHex(b ? 0x7a0d10 : 0x0f5a24);
    }
    for (const k of V.panel.contactors ?? []) {
      const on = !!outOf(k.id).closed;
      if (k.on === on) continue;
      k.on = on;
      k.win.material.color.set(on ? 0x2fd05a : (k.apagado ?? 0x5b6168));
      k.win.material.emissive.setHex(on ? 0x1f8a46 : 0x000000);
      k.sign.paint(on ? "I" : "O");
      if (k.lib) {
        k.slider.position.z = k.z0 - (on ? k.rec : 0);
        continue;
      }
      k.slider.position.z = k.z0 - (on ? 0.008 : 0);
      k.slider.position.y = on ? 0.046 : 0.052;
    }
    if (V.panel.lock) V.panel.lock.visible = !!(running && V.snap?.lockedOut);
    for (const c of V.panel.controls ?? []) {
      // Con enclavamiento queda hundido mientras está enclavado.
      const on = !!window.JwsimScene?.actionState?.(c.id, c.action) || (c.latch && !!V.snap?.devices.find((d) => d.id === c.id)?.outputs?.latched);
      if (c.kind === "push") c.mesh.position.z = c.z0 - (on ? 0.007 : 0);
      else paintRot(c, window.JwsimScene?.actionState?.(c.id, c.action));
    }
    for (const pl of V.panel.plcs) {
      pl.paint?.(running ? "RUN" : "STOP");
      const st = V.snap?.devices.find((d) => d.id === pl.id);
      for (const l of pl.leds) {
        const on = l.sig.startsWith("Q") ? !!st?.contacts?.[l.sig] : !!st?.outputs?.[l.sig];
        l.mesh.material.color.setHex(on ? (l.sig.startsWith("Q") ? 0xff9a2e : 0x39e46a) : 0x24272b);
      }
      if (pl.tft && TFT_TEX && running) TFT_TEX.needsUpdate = true;
    }
  }
  orientProbes();
  // Caminando (primera persona) la cámara la mueve el caminante, no la órbita.
  if (!V.walk?.update()) V.controls.update();
  V.renderer.render(V.scene, V.camera);
  // Puntas del multímetro: encima de todo, con su propia profundidad.
  if (V.overlay && V.diagMarks && (V.diagMarks.red.visible || V.diagMarks.black.visible || V.diagMarks.ring.visible)) {
    const auto = V.renderer.autoClear;
    V.renderer.autoClear = false;
    V.renderer.clearDepth();
    V.renderer.render(V.overlay, V.camera);
    V.renderer.autoClear = auto;
  }
}

const LAYOUT_CACHE = { key: "", lay: null };
window.Jwsim3D = {
  /** Vista «Caminar» (primera persona en el edificio del bombeo); ver scene3d-caminar.js. */
  get walk() {
    return V.walk;
  },
  /** Para pruebas: posición de la cámara [x, y, z]. */
  cameraPos() {
    return V.camera ? V.camera.position.toArray() : null;
  },
  /** Para pruebas: coloca la cámara (posición y objetivo en metros). */
  camera(pos, target) {
    if (!V.ready) return;
    V.camera.position.set(...pos);
    V.controls.target.set(...target);
    V.controls.update();
    V.userMoved = true;
  },
  /** Para pruebas: punto de pantalla (px del cliente) de un mando o equipo clicable. */
  screenOf(id) {
    const h = V.hits?.find((q) => q.id === id);
    if (!h) return null;
    const v = new THREE.Vector3();
    h.mesh.getWorldPosition(v);
    v.project(V.camera);
    const r = V.renderer.domElement.getBoundingClientRect();
    return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
  },
  /** Para pruebas: llamadas de dibujo y triángulos del último cuadro. */
  stats: () => ({ calls: V.renderer?.info.render.calls, tris: V.renderer?.info.render.triangles, meshes: (() => { let n = 0; V.root?.traverse((o) => o.isMesh && n++); return n; })() }),
  /** Para pruebas: equipos de campo dibujados en 3D. */
  fieldIds: () => (V.field ?? []).map((f) => f.id),
  /** Para pruebas: rotores de modelos importados, con su motor y su giro acumulado. */
  modelRotors: () =>
    (V.modelRotors ?? []).map((r) => {
      const p = r.node.getWorldPosition(new THREE.Vector3());
      const sc = p.clone().project(V.camera);
      return { id: r.id, rot: r.node.rotation[r.axis], pos: p.toArray(), screenX: sc.x, name: r.name ?? r.node.parent?.name ?? r.node.name };
    }),
  /** Para pruebas: posición del acople de cada electrobomba. */
  pumpsAt() {
    const v = new THREE.Vector3();
    return [...V.objects.values()].flatMap((o) => o.model.pumps ?? []).map((pm) => (pm.rotor.getWorldPosition(v), [v.x, v.y, v.z]));
  },
  /** Para pruebas: posición del tablero en la escena (centro de su base). */
  /** Para pruebas: pasa un punto del tablero (m, sistema del gabinete) al mundo. */
  panelToWorld(x, y, z) {
    const g = V.panel?.group;
    if (!g) return null;
    g.updateMatrixWorld(true);
    return g.localToWorld(new THREE.Vector3(x, y, z)).toArray();
  },
  panelAt() {
    const g = V.panel?.group;
    if (!g) return null;
    const v = new THREE.Vector3();
    g.getWorldPosition(v);
    return [v.x, v.y, v.z, V.panel.W, V.panel.H, V.panel.bottom ?? 0];
  },
  show(visible) {
    if (!visible) openFolio(false);
    if (visible && !V.ready && !V.failed) init();
    if (V.failed) return;
    V.visible = visible;
    if (visible) {
      const spec = window.JwsimScene?.specForView?.() ?? { devices: [] };
      // El tablero muestra todos los equipos eléctricos: cualquier alta o baja rearma la planta.
      // (los bornes movidos con el editor del laboratorio no reencuadran la vista)
      const p3v = spec.plant3d?.lab?.jacks ? { ...spec.plant3d, lab: { ...spec.plant3d.lab, jacks: undefined } } : (spec.plant3d ?? null);
      const lay = JSON.stringify([spec.devices.map((d) => (PLANT.has(d.type) || SENSORS.has(d.type) ? [d.id, d.type, d.x, d.params, d.p3] : [d.id, d.type, d.params?.color, d.params?.label, d.p3])), p3v]);
      // Laboratorio: cada cable banana se ve al tenderlo (rearma el banco).
      // Gabinete mural: cada cable se tiende a su sección (rearma el tablero).
      const mural = compactPanel(spec, false, window.JwsimLab?.kitOf?.(spec) ?? null);
      const sig = `${lay}|${spec.plant3d?.lab ? JSON.stringify([(spec.wiring ?? []).map((w) => [w.from, w.to, w.color, w.lab]), spec.plant3d.lab.jacks ?? null]) : mural ? JSON.stringify((spec.wiring ?? []).map((w) => [w.from, w.to, w.color, w.seccion])) : ""}`;
      if (sig !== V.sig) {
        // Mismo banco o tablero con otro cable: se rearma sin mover la cámara.
        V.keepOnce = (!!spec.plant3d?.lab || mural) && V.lay === lay;
        V.sig = sig;
        V.lay = lay;
        rebuild(spec);
        V.keepOnce = false;
        // El borne o el cable elegidos siguen resaltados en el banco rearmado.
        V.paintLab?.();
      }
      // El cable elegido en el Esquema se sigue al pasar a la Planta 3D.
      const sel = window.JwsimScene?.selection?.();
      const wEsq = sel?.kind === "wire" ? sel.id : null;
      if (wEsq !== V.cableEsq) {
        V.cableEsq = wEsq;
        if (wEsq != null) seguirCable(wEsq);
      }
      window.JwsimComponentTree?.refresh?.();
      resize();
    }
  },
  onSnapshot(snap) {
    const wall = performance.now();
    // Ritmo de la simulación (s simulados por s de pared), medido sobre
    // ventanas de al menos 0,3 s: dos instantáneas casi juntas daban un
    // cociente enorme y la extrapolación (cintas, robot) pegaba saltos.
    if (snap) {
      const w0 = V.rateWin;
      if (!w0 || snap.t_ms < w0.t) V.rateWin = { wall, t: snap.t_ms };
      else if (wall - w0.wall >= 300) {
        const r = (snap.t_ms - w0.t) / (wall - w0.wall);
        V.simRate = 0.6 * V.simRate + 0.4 * Math.max(0, Math.min(100, r));
        V.rateWin = { wall, t: snap.t_ms };
      }
    }
    V.snap = snap;
    V.snapWall = wall;
  },
  // Para las pruebas: cuadros por segundo del último segundo y objetos dibujados.
  fps: () => V.frames.length,
  /** Puerta del tablero: abrir (true) o cerrar (false), con animación (o inmediato si immediate=true); sin argumento, el ángulo actual. */
  door(open, immediate = false) {
    if (open !== undefined) setDoor(!!open, immediate);
    return V.doorAngle;
  },
  /** Para pruebas: true si la vista bajó la calidad por falta de cuadros. */
  lowQuality: () => !!V.lowQuality,
  /** Modo Presentación (giro lento de la cámara, sin rótulos). */
  showcase(on) {
    if (on !== undefined) V.setShowcase?.(!!on);
    return !!V.showcase;
  },
  /** Para pruebas: caja de cada objeto de la planta (para revisar sombras). */
  rootBoxes() {
    const b = new THREE.Box3();
    return V.root.children.filter((o) => !o.userData.isLabel && !o.userData.isShadow).map((o) => {
      b.setFromObject(o, true);
      return { n: o.name || o.userData.arm?.id || o.type, min: b.min.toArray().map((v) => +v.toFixed(2)), max: b.max.toArray().map((v) => +v.toFixed(2)) };
    });
  },
  /** Para pruebas: estado de las sombras del sol. */
  shadowInfo() {
    const c = V.sun?.shadow.camera;
    let cast = 0;
    V.root?.traverse((o) => o.castShadow && cast++);
    return { on: !!V.sun?.castShadow, map: V.renderer.shadowMap.enabled, r: c?.right, far: c?.far, sun: V.sun?.position.toArray().map((v) => +v.toFixed(2)), target: V.sun?.target.position.toArray().map((v) => +v.toFixed(2)), cast };
  },
  /** Para capturas: calidad alta fija (reflejos y sombras), aunque haya pocos FPS. */
  forceHighQuality() {
    V.forceHigh = true;
    V.lowQuality = false;
    V.scene.environment = V.envMap;
    if (V.sun) V.sun.castShadow = true;
    const p = V.palette(V.isDark());
    V.scene.children.forEach((o) => {
      if (o.isHemisphereLight) o.intensity = p.hemi;
    });
  },
  /** Para pruebas: rótulos visibles y su escala en pantalla. */
  labels: () => {
    const out = [];
    V.root?.traverse((o) => o.userData?.isLabel && out.push({ visible: o.visible, h: o.scale.y, att: o.material.sizeAttenuation }));
    return out;
  },
  /** Para pruebas: elemento interactivo actualmente resaltado con borde, o null. */
  highlighted: () => V.hiKey || null,
  objects: () => [...V.objects.entries()].map(([id, o]) => ({ id, type: o.type, beacons: o.beacons.length })),
  /** La escena cambió (esquema, Ctrl+Z, armado): si la vista está abierta, se vuelve a dibujar. */
  onSpec() {
    if (V.visible && V.ready) window.Jwsim3D.show(true);
  },
  /** Para pruebas: modo «Armar» (encender/apagar y su estado). */
  /** La simulación arrancó o se detuvo: el modo «Armar» solo va con ella detenida. */
  onRun() {
    V.armarUi?.syncRun();
    paintDiag();
  },
  /** El multímetro cambió (puntas, pinza, modo) o se abrió/cerró en la planta. */
  onDiag() {
    paintDiag();
  },
  /** Folio de planos sobre la vista 3D (abrir/cerrar; sin argumento, su estado). */
  folio(on) {
    if (on !== undefined) openFolio(!!on);
    return !document.getElementById("view3d-folio")?.hidden;
  },
  /** Para pruebas: bornes del tablero con punto de multímetro, y punto de pantalla de uno. */
  diagTerms: () => (V.panel?.diagTerms ?? []).map((t) => t.end),
  termScreen(end) {
    const t = V.panel?.diagTerms?.find((q) => q.end === end);
    if (!t) return null;
    const v = new THREE.Vector3();
    t.mesh.getWorldPosition(v);
    v.project(V.camera);
    const r = V.renderer.domElement.getBoundingClientRect();
    return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
  },
  /** Para pruebas: punto de pantalla del folio de planos y estado del candado. */
  folioScreen() {
    const m = V.panel?.folio?.[1];
    if (!m) return null;
    const v = new THREE.Vector3();
    m.getWorldPosition(v);
    v.project(V.camera);
    const r = V.renderer.domElement.getBoundingClientRect();
    return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
  },
  lockShown: () => !!V.panel?.lock?.visible,
  /** Para pruebas: si el tablero es un banco de trabajo y qué pilotos están encendidos en 3D. */
  bench: () => !!V.panel?.bench,
  contactorsClosed: () => (V.panel?.contactors ?? []).filter((k) => k.on).map((k) => k.id),
  lampsLit: () => (V.panel?.lamps ?? []).filter((l) => l.lens.material.emissive.getHex() !== 0).map((l) => l.id),
  /** Laboratorio virtual (pruebas): módulo, bornes banana, cables banana y estado del cableado en curso. */
  lab: () => (V.panel?.kit ? { kind: V.panel.kit.kind, jacks: V.panel.labJacks.map((j) => j.key), edit: V.labEdit?.on ? { sel: V.labEdit.sel } : null, cords: V.panel.cords.map((c) => `${c.from} ${c.to}`), from: V.lab?.from ?? null, cord: V.lab?.cord ?? null, hover: V.lab?.hover ?? null } : null),
  /** Punto de pantalla de un borne banana (pruebas). */
  jackScreen(end) {
    const j = V.panel?.labJacks?.find((q) => q.key === end) ?? V.panel?.labJacks?.find((q) => q.end === end);
    if (!j) return null;
    const v = new THREE.Vector3();
    j.mesh.getWorldPosition(v);
    v.project(V.camera);
    const r = V.renderer.domElement.getBoundingClientRect();
    return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
  },
  /** Para pruebas: dónde quedaron las puntas (nombre del borne de cada una). */
  probesAt() {
    const M = V.diagMarks;
    const lit = (V.panel?.diagTerms ?? []).filter((t) => t.mesh.visible && t.mesh.material.opacity > 0).length;
    // Sin cruzarse: el orden en x de los mangos es el mismo que el de las puntas.
    const sx = (o, y) => o.localToWorld(new THREE.Vector3(0, y, 0)).project(V.camera).x;
    const uncrossed = M && M.red.visible && M.black.visible ? Math.sign(sx(M.red, 0) - sx(M.black, 0)) === Math.sign(sx(M.red, 0.3) - sx(M.black, 0.3)) || Math.abs(sx(M.red, 0) - sx(M.black, 0)) < 0.002 : null;
    return M ? { red: M.red.visible, black: M.black.visible, clamp: M.ring.visible, redDown: !!M.red.userData.down, lit, uncrossed } : null;
  },
  armar(on) {
    if (on !== undefined) V.armarUi?.setOn(!!on);
    return V.armarUi ? { ...V.armarUi.state(), ids: [...(V.armIndex?.keys() ?? [])] } : null;
  },
  /** Enfoca y resalta un equipo o pieza en la vista 3D; opcionalmente abre Armar para editarlo. */
  focusComponent(kind, id, { edit = false } = {}) {
    if (!V.ready || !V.controls || !V.camera) return false;
    V.afterDoor = null;
    let obj = (kind === "dev" ? V.modelFocus?.get(id) : null) ?? (!edit && kind === "dev" ? V.objects?.get(id)?.model?.focusObj : null) ?? V.armIndex?.get(`${kind}:${id}`) ?? (kind === "dev" ? V.objects?.get(id)?.model?.group : null);
    let inBoard = false;
    let inDoor = false;
    // Equipos que dibuja otra planta y no tienen grupo propio: los sensores
    // montados en ella (finales de piso, contactos de puerta, celda de
    // carga…), los pulsadores de su botonera y el motor que la mueve.
    if (!obj && kind === "dev") {
      for (const o of V.objects?.values() ?? []) {
        const b = o.beacons?.find((q) => q.id === id)?.b;
        if (b) {
          obj = b;
          break;
        }
      }
    }
    if (!obj && kind === "dev") {
      const call = [...(V.objects?.values() ?? [])].flatMap((o) => o.model?.calls ?? []).find((c) => c.id === id);
      obj = call?.btn?.parent ?? call?.btn ?? null;
    }
    if (!obj && kind === "dev") {
      const host = [...(V.objects?.values() ?? [])].find((o) => o.motor === id && o.model?.group);
      const mr = host?.model.motorRotor;
      if (host) obj = (mr?.isObject3D ? mr : mr?.group?.isObject3D ? mr.group : null) ?? host.model.group;
    }
    if (!obj && kind === "dev") obj = V.field?.find((f) => f.id === id)?.m?.group ?? null;
    // Partes marcadas con focusTag (bombas, transmisor, flotador, empujador…).
    if (!obj && kind === "dev") {
      V.root?.traverse((o) => {
        if (!obj && o.userData?.focusId === id && o.visible !== false) obj = o;
      });
    }
    if (!obj && kind === "dev" && V.panel?.group) {
      V.panel.group.traverse((o) => {
        if (!obj && (o.userData?.panelDev === id || o.userData?.doorDev === id)) {
          obj = o;
          inBoard = true;
          inDoor = !!o.userData?.doorDev;
        }
      });
    }
    const doorOpenNow = V.doorOpen || Math.abs(V.doorAngle ?? 0) > 1e-4;
    if (inBoard && !inDoor && !V.doorOpen) setDoor(true);
    if (edit && !window.JwsimScene?.isRunning?.()) {
      if (inDoor && doorOpenNow) setDoor(false, true);
      if (!V.armarUi?.state()?.on) V.armarUi?.setOn(true);
      if (V.armIndex?.has(`${kind}:${id}`)) {
        V.armarUi?.select({ kind, id });
      } else if (inBoard && V.panel && !V.panel.bench) {
        V.armarUi?.setBoard?.(true, { door: inDoor, sel: id });
      }
    }
    // Acoplado a otro (el térmico bajo su contactor): se enfoca su anfitrión.
    if (!obj && kind === "dev") {
      const host = window.JwsimScene?.specForView?.()?.devices?.find((d) => d.id === id)?.mount;
      if (host && host !== id) return window.Jwsim3D.focusComponent(kind, host, { edit });
    }
    if (!obj) return false;
    const frameObj = () => {
      obj.updateWorldMatrix(true, true);
      V.focusFlash?.(obj);
      if (V.walking) return true;
      const bb = new THREE.Box3().setFromObject(obj);
      if (bb.isEmpty()) return false;
      const c = bb.getCenter(new THREE.Vector3());
      const sz = bb.getSize(new THREE.Vector3());
      const dist = Math.max(1.1, Math.min(8, Math.max(sz.x, sz.y, sz.z) * 2.1 + 0.8));
      if (inBoard) {
        const n = new THREE.Vector3(0, 0, 1).applyQuaternion(V.panel.group.getWorldQuaternion(new THREE.Quaternion()));
        V.camera.position.copy(c).addScaledVector(n, Math.max(1.0, dist * 0.7));
      } else {
        V.camera.position.set(c.x + dist * 0.65, Math.max(0.6, c.y + dist * 0.55), c.z + dist * 0.85);
      }
      V.controls.target.copy(c);
      V.controls.update();
      V.userMoved = true;
      return true;
    };
    if (inDoor && !edit && doorOpenNow) {
      V.clearFocusHi?.();
      const plate = V.panel?.group?.userData?.plate;
      if (!V.walking && plate) {
        V.panel.group.updateMatrixWorld(true);
        const cCab = V.panel.group.localToWorld(new THREE.Vector3(-plate.w * 0.15, plate.bottom + plate.h / 2, plate.z));
        const n = new THREE.Vector3(0, 0, 1).applyQuaternion(V.panel.group.getWorldQuaternion(new THREE.Quaternion()));
        V.camera.position.copy(cCab).addScaledVector(n, Math.max(plate.w, plate.h) * 1.45 + 0.55);
        V.controls.target.copy(cCab);
        V.controls.update();
        V.userMoved = true;
      }
      V.afterDoor = () => {
        if (!V.ready || !V.controls || !V.camera) return;
        frameObj();
      };
      setDoor(false);
      return true;
    }
    return frameObj();
  },
  /** Rango de sección del borne «equipo.borne» según la biblioteca de piezas: [mín, máx] mm² o null. */
  rangoBorne: (end, spec) => rangoBorneDe(end, spec),
  /** Cableado del gabinete mural: largo de cada cable (m) por la red de canaletas y llenado de cada canaleta. */
  cableado: () => V.panel?.group.userData.cableado ?? null,
  /** Seguir un cable (índice en el esquema) en el gabinete mural: resalta su recorrido; null lo suelta. Devuelve si se pudo. */
  seguirCable: (i) => seguirCable(i),
  /** Cable que se sigue (índice) o null. */
  cableSeguido: () => V.cableSel ?? null,
  /** Para pruebas: cable bajo un punto de la pantalla (px de la ventana) o null. */
  cableEn: (x, y) => V.cableAt?.(x, y) ?? null,
  /** Para pruebas: punto del borne `equipo.borne` de un equipo del riel, en metros desde la esquina inferior izquierda de la placa y sobre ella. */
  bornePlaca(end) {
    const g = V.panel?.group;
    const pl = g?.userData.plate;
    const t = g?.userData.termPts?.get(end);
    if (!pl || !t || t.parent !== g) return null;
    return [t.pos[0] - pl.left, t.pos[1] - pl.bottom, t.pos[2] - 0.006 - pl.z];
  },
  /** Para pruebas: qué hay en un punto de la pantalla (px del lienzo): cadena de nombres y userData. */
  queHay(px, py) {
    const r = V.renderer.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((px / r.width) * 2 - 1, -(py / r.height) * 2 + 1), V.camera);
    return ray.intersectObjects(V.scene.children, true).slice(0, 4).map((h) => {
      const cad = [];
      for (let o = h.object; o && cad.length < 10; o = o.parent) cad.push(`${o.name || o.type}${o.userData && Object.keys(o.userData).length ? JSON.stringify(o.userData).slice(0, 80) : ""}`);
      const mt = h.object.material;
      return { d: +h.distance.toFixed(3), mat: mt?.name, color: mt?.color?.getHexString(), side: mt?.side, transp: mt?.transparent, op: mt?.opacity, cw: mt?.colorWrite, vis: h.object.visible, frente: h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld).dot(ray.ray.direction) < 0 : null, cad };
    });
  },
  /** Para pruebas: mando que el clic accionaría en ese punto de la pantalla (o null), y qué lo tapa. */
  mandoEn(px, py) {
    const r = V.renderer.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((px / r.width) * 2 - 1, -(py / r.height) * 2 + 1), V.camera);
    const h = V.pickRay?.(ray);
    const first = ray.intersectObjects(V.hits?.map((x) => x.mesh) ?? [], false)[0];
    const f = first && V.hits.find((x) => x.mesh === first.object);
    return { mando: h ? { id: h.id, act: h.act ?? null, parte: h.parte ?? null } : null, primero: f ? { id: f.id, act: f.act ?? null, parte: f.parte ?? null, d: +first.distance.toFixed(4) } : null, tapa: h ? null : this.queHay(px, py)[0] ?? null };
  },
  /** Para pruebas: centros de pantalla (px del lienzo) de la perilla y TEST de un guardamotor. */
  centrosPartes(id) {
    V.camera.updateMatrixWorld(true);
    const r = V.renderer.domElement.getBoundingClientRect();
    return ["perilla_ajuste", "boton_test"].map((p) => {
      const h = V.hits.find((q) => q.id === id && q.parte === p && !q.zona);
      const v = new THREE.Box3().setFromObject(h.mesh).getCenter(new THREE.Vector3()).project(V.camera);
      return [Math.round(((v.x + 1) / 2) * r.width), Math.round(((1 - v.y) / 2) * r.height)];
    });
  },
  /** Para pruebas: por cada parte clicable de un equipo, si el clic en su centro de pantalla la acciona. */
  partesEn(id) {
    V.camera.updateMatrixWorld(true);
    const r = V.renderer.domElement.getBoundingClientRect();
    const out = [];
    for (const h of V.hits ?? []) {
      if (h.id !== id) continue;
      const v = new THREE.Box3().setFromObject(h.mesh).getCenter(new THREE.Vector3()).project(V.camera);
      if (Math.abs(v.x) > 1 || Math.abs(v.y) > 1 || v.z > 1) { out.push({ parte: h.parte ?? h.act, fuera: true }); continue; }
      const m = this.mandoEn(((v.x + 1) / 2) * r.width, ((1 - v.y) / 2) * r.height);
      out.push({ parte: h.parte ?? h.act, ok: m.mando?.id === id && (m.mando.parte ?? m.mando.act) === (h.parte ?? h.act), da: m.mando ? `${m.mando.id}/${m.mando.parte ?? m.mando.act}` : null, bloq: m.bloq });
    }
    return out;
  },
  /** Para pruebas: centro de un equipo del tablero o de la puerta en coordenadas del mundo (m). */
  puntoDe(id) {
    let q = null;
    V.panel?.group.traverse((o) => {
      if (!q && (o.userData?.panelDev === id || o.userData?.doorDev === id)) q = o;
    });
    if (!q) return null;
    q.updateMatrixWorld(true);
    return q.getWorldPosition(new THREE.Vector3()).toArray().map((v) => +v.toFixed(4));
  },
  /** Para pruebas: lugar de un equipo en la placa del tablero (m, esquina inferior izquierda) y su punto de pantalla. */
  boardDev(id) {
    const P = V.panel;
    const pl = P?.group.userData.plate;
    let q = null;
    P?.group.traverse((o) => {
      if (!q && (o.userData?.panelDev === id || o.userData?.doorDev === id)) q = o;
    });
    if (!q || !pl) return null;
    const [w, h] = q.userData.panelSize;
    if (q.userData.doorDev) {
      const dr = P.group.userData.door;
      dr.hinge.updateMatrixWorld(true);
      const v = dr.hinge.localToWorld(new THREE.Vector3(q.position.x, q.position.y, dr.z)).project(V.camera);
      const r = V.renderer.domElement.getBoundingClientRect();
      return { door: true, x: +q.position.x.toFixed(4), y: +q.position.y.toFixed(4), w, h, screen: [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height] };
    }
    P.group.updateMatrixWorld(true);
    const v = P.group.localToWorld(new THREE.Vector3(q.position.x, q.position.y, pl.z)).project(V.camera);
    const r = V.renderer.domElement.getBoundingClientRect();
    return { x: +(q.position.x - w / 2 - pl.left).toFixed(4), y: +(q.position.y - h / 2 - pl.bottom).toFixed(4), w, h, screen: [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height] };
  },
  /** Para pruebas: punto de pantalla de un punto (x, y) de la placa del tablero. */
  plateScreen(x, y) {
    const P = V.panel;
    const pl = P?.group.userData.plate;
    if (!pl) return null;
    P.group.updateMatrixWorld(true);
    const v = P.group.localToWorld(new THREE.Vector3(pl.left + x, pl.bottom + y, pl.z)).project(V.camera);
    const r = V.renderer.domElement.getBoundingClientRect();
    return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
  },
  /**
   * Distribución del tablero para el plano IEC (medidas, equipos de la placa,
   * mandos de la puerta, rieles y canaletas). Sale del tablero armado en la
   * Planta 3D; si todavía no se abrió, se arma aparte (sin dibujarlo).
   * null en banco de trabajo, laboratorio o máquina externa.
   */
  /** Distribución del tablero que se ve ahora (con lo que no entra). */
  panelLayoutLive: () => (V.panel?.bench || V.panel?.kit ? null : V.panel?.group?.userData?.layout ?? null),
  panelLayout(spec) {
    if (!spec?.devices?.some((d) => d.type === "jwsim/jwplc-basic")) return null;
    if (V.panel?.group?.userData?.layout) return V.panel.bench || V.panel.kit ? null : V.panel.group.userData.layout;
    const key = JSON.stringify({ d: spec.devices.map((d) => [d.id, d.type, d.params]), p: spec.plant3d?.panel ?? null, w: spec.wiring ?? [], lib: LIB.ready });
    if (LAYOUT_CACHE.key !== key) {
      let lay = null;
      try {
        if (!window.JwsimLab?.kitOf?.(spec) && !spec.plant3d?.banco) {
          const p = buildPanel(spec, {});
          lay = p.group.userData.layout ?? null;
          p.group.traverse((o) => o.geometry?.dispose?.());
        }
      } catch {
        lay = null;
      }
      LAYOUT_CACHE.key = key;
      LAYOUT_CACHE.lay = lay;
    }
    return LAYOUT_CACHE.lay;
  },
  /** Para pruebas: rieles y canaletas del tablero armado a mano. */
  boardRails: () => V.panel?.group.userData.board ?? null,
  // Biblioteca JW Panel: si está cargada y qué piezas del tablero salen de ella.
  biblioteca: () => ({ lista: LIB.ready, version: LIB.version, fichas: LIB.piezas.length, tablero: V.panel?.group.userData.lib ?? null }),
  /** Para pruebas: punto de pantalla de un punto (x, y) de la cara exterior de la puerta. */
  doorScreen(x, y) {
    const dr = V.panel?.group.userData.door;
    if (!dr) return null;
    dr.hinge.updateMatrixWorld(true);
    const v = dr.hinge.localToWorld(new THREE.Vector3(x, y, dr.z)).project(V.camera);
    const r = V.renderer.domElement.getBoundingClientRect();
    return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
  },
  /** Para pruebas: equipos montados en la placa del tablero. */
  boardIds() {
    const out = [];
    V.panel?.group.traverse((o) => o.userData?.panelDev && out.push(o.userData.panelDev));
    return out;
  },
  /** Para pruebas: punto de pantalla (px del cliente) de un punto del piso. */
  groundScreen(x, z) {
    const v = new THREE.Vector3(x, 0, z).project(V.camera);
    const r = V.renderer.domElement.getBoundingClientRect();
    return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
  },
  /** Para pruebas: lugar { x, z, r } de un grupo movible («dev:M1», «piece:A1», «panel:panel»). */
  armAt(key) {
    const g = V.armIndex?.get(key);
    if (!g) return null;
    const b = footprint(g);
    return { x: +g.position.x.toFixed(3), z: +g.position.z.toFixed(3), r: Math.round(THREE.MathUtils.radToDeg(g.rotation.y)), fx: +b.min.x.toFixed(3), fz: +b.min.z.toFixed(3) };
  },
  /** Para pruebas: posición en la escena del origen de un equipo de planta. */
  /** Para pruebas: punto de pantalla de un punto local (m) del modelo de un equipo. */
  localScreen(id, p) {
    const g = V.objects.get(id)?.model.group;
    if (!g) return null;
    g.updateMatrixWorld(true);
    const v = g.localToWorld(new THREE.Vector3(...p)).project(V.camera);
    const r = V.renderer.domElement.getBoundingClientRect();
    return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
  },
  /** Para pruebas: medidas del modelo de un equipo (cinta L, tanque H). */
  modelSize(id) {
    const m = V.objects.get(id)?.model;
    return m ? { L: m.L ?? null, H: m.H ?? null, A: m.A ?? null } : null;
  },
  /** Espejo del KUKA real: ejes A1…A6 (°) que manda el robot; null lo apaga. Sin argumento, los últimos. */
  espejo(ejes) {
    if (ejes !== undefined) V.espejo = ejes ? { ejes: [...ejes], t: performance.now() } : null;
    return V.espejo?.ejes ?? null;
  },
  /** Para pruebas: TCP dibujado del robot y el que informa su modelo (x, y, z en mm), en el mundo. */
  robotTcp(id) {
    const m = V.objects.get(id)?.model;
    if (!m?.tcp) return null;
    const o = outOf(id);
    m.update(o, 0);
    m.group.updateMatrixWorld(true);
    const a = new THREE.Vector3();
    m.tcp.getWorldPosition(a);
    const b = m.rf.localToWorld(new THREE.Vector3(Number(o.x) / 1000, Number(o.y) / 1000, Number(o.z) / 1000));
    return { dibujado: a.toArray().map((v) => +v.toFixed(3)), modelo: b.toArray().map((v) => +v.toFixed(3)), dist: +a.distanceTo(b).toFixed(4) };
  },
  /** Para pruebas: TCP del robot tal como se dibuja en este cuadro (sin recalcular). */
  tcpDrawn(id) {
    const m = V.objects.get(id)?.model;
    if (!m?.tcp) return null;
    return m.tcp.getWorldPosition(new THREE.Vector3()).toArray();
  },
  objectAt(id) {
    const g = V.objects.get(id)?.model.group;
    if (!g) return null;
    const v = new THREE.Vector3();
    g.getWorldPosition(v);
    return [v.x, v.y, v.z];
  },
};

document.getElementById("view3d-folio-close")?.addEventListener("click", () => openFolio(false));
