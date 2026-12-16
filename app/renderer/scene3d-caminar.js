// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Planta 3D: vista «Caminar» (primera persona). Con un edificio de bombeo en
// la planta se entra por la puerta de la caja de escalera, se sube piso por
// piso hasta la caseta y se sale a la azotea, donde están las bombas y el
// tablero. Con el mouse capturado (clic en la vista) se mira alrededor; WASD o
// las flechas caminan, Mayús corre y el clic acciona lo que está en la mira
// (selector, pulsadores, palanca del termomagnético y del guardamotor, teclas
// del variador y del térmico, botonera del JWPLC Basic) igual que en el esquema. Esc suelta el
// mouse; Esc otra vez (o «Salir») vuelve a la vista de siempre.
//
// El edificio declara por dónde se camina (model.walk, en sus coordenadas):
// rectángulos con su altura (fija o en rampa en los tramos), su planta (fuera
// de ella es suelo) y las cajas de los equipos de la azotea, que no se
// atraviesan. Aquí no hay física: en cada paso se busca el piso que queda bajo
// los pies a una altura alcanzable; si no hay, el paso no se da (muro).

import * as THREE from "three";

const EYE = 1.6; // altura de los ojos (m)
const WALK = 1.5; // m/s
const RUN = 3.2;
const FLY_V = 4.5; // m/s ascenso/descenso al volar
const FLY_RUN = 7.5; // m/s desplazamiento horizontal al volar con Mayús
const GRAVITY = 12.0; // m/s² caída al soltar el vuelo
const DIST_MAX = 2.4; // m máximos de alejamiento con la rueda (3 pasos de ~0,8 m)
const STEP_UP = 0.45; // desnivel máximo de un paso a otro
const REACH = 2.6; // distancia para accionar un mando
// Enfocar (Z o botón derecho mantenido): zoom de la vista, como una lupa.
const ZOOM_MIN = 2;
const ZOOM_MAX = 8;
const ZOOM_TAU = 0.12; // s: constante de la transición entre la vista normal y el zoom
const PARTE = { boton_marcha: "pulsador de marcha (I)", boton_paro: "pulsador de paro (O)", boton_test: "TEST", perilla_ajuste: "perilla de ajuste (clic: sube un paso)" };
const ACT = { lever: "palanca", knob: "perilla", push: "empujador manual", r1: "perilla rango T1", t1: "perilla ajuste T1", r2: "perilla rango T2", t2: "perilla ajuste T2", run: "RUN", stop: "STOP", enter: "ENTER", test: "TEST", reset: "RESET" };

export function setupCaminar({ V, host, canvas }) {
  const st = {
    active: false,
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    pitch: 0,
    dist: 0,
    fly: false,
    vy: 0,
    lastSpace: 0,
    keys: new Set(),
    saved: null,
    last: 0,
    // Enfocar: pedido (tecla o botón), aumento elegido con la rueda y aumento actual (transición).
    zoomKey: false,
    zoomBtn: false,
    zoomAim: 4,
    zoom: 1,
    fov0: 0,
  };
  const zooming = () => st.zoomKey || st.zoomBtn;

  // ---- interfaz: botón, mira y ayuda
  const btn = document.createElement("button");
  btn.id = "view3d-walk";
  btn.type = "button";
  btn.className = "view3d-walk";
  btn.textContent = "Caminar";
  btn.title = "Entrar al edificio y subir por la escalera hasta la azotea (primera persona)";
  btn.hidden = true;
  btn.setAttribute("aria-pressed", "false");
  host.appendChild(btn);
  const hud = document.createElement("div");
  hud.className = "view3d-walk-hud";
  hud.hidden = true;
  hud.innerHTML = `
    <div class="vw-cross" aria-hidden="true"></div>
    <div class="vw-target" id="vw-target" hidden></div>
    <div class="vw-help" id="vw-help">
      <strong>Caminar</strong>
      <span id="vw-lock">Clic en la vista para mirar con el mouse</span>
      <span>W A S D o flechas: caminar · Mayús: correr</span>
      <span>Rueda: alejar cámara / volver a 1.ª persona</span>
      <span>Z o botón derecho (mantener): enfocar · Rueda mientras enfoca: más o menos aumento</span>
      <span>Doble Espacio: flotar y volar (Espacio sube, C/Ctrl baja)</span>
      <span>Clic: accionar lo que está en la mira o cablear (borne → borne)</span>
      <span>Esc: soltar el mouse · Esc otra vez: salir</span>
      <span class="vw-where" id="vw-where"></span>
      <button type="button" id="vw-exit">Salir</button>
    </div>`;
  host.appendChild(hud);
  const $ = (id) => hud.querySelector("#" + id);

  const building = () => {
    for (const o of V.objects?.values?.() ?? []) if (o.type === "jwsim/building-water" && o.model?.walk) return o.model;
    return null;
  };
  const WORLD = new THREE.Group();
  let flatCache = { sig: null, model: null };
  const bodyBox = (root) => {
    const bb = new THREE.Box3();
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      if (o.userData?.isLabel || o.isSprite || !o.isMesh) return;
      let p = o.parent;
      while (p && p !== root) {
        if (p.userData?.isLabel) return;
        p = p.parent;
      }
      bb.expandByObject(o, false);
    });
    return bb;
  };
  const flatModel = () => {
    const hasPlant = (V.objects?.size ?? 0) > 0 || !!V.panel;
    if (!hasPlant) return null;
    if (flatCache.sig === V.sig && flatCache.model) return flatCache.model;
    const obstacles = [];
    const seen = new Set();
    let minX = Infinity, maxX = -Infinity, maxZ = -Infinity;
    const addObs = (g) => {
      if (!g || seen.has(g)) return;
      seen.add(g);
      const bb = bodyBox(g);
      if (bb.isEmpty()) return;
      obstacles.push([bb.min.x, bb.max.x, bb.min.z, bb.max.z]);
      minX = Math.min(minX, bb.min.x);
      maxX = Math.max(maxX, bb.max.x);
      maxZ = Math.max(maxZ, bb.max.z);
    };
    if (V.panel?.group) addObs(V.panel.group);
    for (const o of V.objects?.values?.() ?? []) addObs(o.model?.group);
    for (const f of V.field ?? []) addObs(f.m?.group);
    const cx = Number.isFinite(minX) ? (minX + maxX) / 2 : 1;
    const cz = Number.isFinite(maxZ) ? Math.max(maxZ + 2.8, (V.zFront ?? 0) + 3.2) : 3.5;
    const model = {
      group: WORLD,
      walk: {
        flat: true,
        r: 0.3,
        roofY: 0,
        footprint: [1, -1, 1, -1],
        rects: [],
        obstacles,
        spawn: { x: cx, z: cz, yaw: 0, pitch: -0.08 },
      },
    };
    flatCache = { sig: V.sig, model };
    return model;
  };
  const activeTarget = () => building() || flatModel();

  // ---- dónde se puede pisar
  function groundAt(walk, x, z, y) {
    const [fx0, fx1, fz0, fz1] = walk.footprint;
    let best = null;
    const blocked = (r) => walk.obstacles.some(([a, b, c, d]) => x > a - r && x < b + r && z > c - r && z < d + r);
    const take = (h) => {
      if (Math.abs(h - y) <= STEP_UP && (best === null || Math.abs(h - y) < Math.abs(best - y))) best = h;
    };
    if (!(x > fx0 && x < fx1 && z > fz0 && z < fz1) && Math.abs(x) < 80 && Math.abs(z) < 80) {
      if (!walk.flat || !blocked(walk.r)) take(0);
    }
    for (const r of walk.rects) {
      if (x < r.x0 || x > r.x1 || z < r.z0 || z > r.z1) continue;
      if (r.roof && blocked(walk.r)) continue;
      take(typeof r.y === "function" ? r.y(x, z) : r.y);
    }
    return best;
  }

  /** Piso más alto debajo de (x, z, y) para aterrizar al soltar el vuelo. */
  function floorBelow(walk, x, z, y) {
    const [fx0, fx1, fz0, fz1] = walk.footprint;
    let best = null;
    const take = (h) => {
      if (h <= y + 0.25 && (best === null || h > best)) best = h;
    };
    if (!(x > fx0 && x < fx1 && z > fz0 && z < fz1) && Math.abs(x) < 80 && Math.abs(z) < 80) take(0);
    for (const r of walk.rects) {
      if (x < r.x0 || x > r.x1 || z < r.z0 || z > r.z1) continue;
      take(typeof r.y === "function" ? r.y(x, z) : r.y);
    }
    return best;
  }

  /** Si al caer queda sobre un obstáculo o muro, busca el punto caminable más cercano. */
  function settleWalkable(walk) {
    if (groundAt(walk, st.x, st.z, st.y) !== null) return;
    for (let rad = 0.25; rad <= 3.0; rad += 0.25) {
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        const nx = st.x + Math.cos(a) * rad;
        const nz = st.z + Math.sin(a) * rad;
        const h = groundAt(walk, nx, nz, st.y);
        if (h !== null) {
          st.x = nx;
          st.z = nz;
          st.y = h;
          return;
        }
      }
    }
  }

  function move(walk, dx, dz) {
    for (const [mx, mz] of [[dx, dz], [dx, 0], [0, dz]]) {
      if (!mx && !mz) continue;
      const h = groundAt(walk, st.x + mx, st.z + mz, st.y);
      if (h !== null) {
        st.x += mx;
        st.z += mz;
        st.y = h;
        return true;
      }
    }
    return false;
  }

  function place(model) {
    const g = model.group;
    g.updateMatrixWorld(true);
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(st.pitch, st.yaw, 0, "YXZ"));
    const pos = new THREE.Vector3(st.x, st.y + EYE, st.z);
    if (st.dist > 0) {
      const back = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
      pos.addScaledVector(back, st.dist);
    }
    const worldPos = g.localToWorld(pos);
    if (st.dist > 0) worldPos.y = Math.max(0.25, worldPos.y);
    V.camera.position.copy(worldPos);
    V.camera.quaternion.copy(g.getWorldQuaternion(new THREE.Quaternion()).multiply(q));
  }

  function where(model) {
    if (st.fly) return "Volando · movimiento libre";
    if (st.vy < -0.5) return "Cayendo…";
    const w = model.walk;
    if (w.flat) return "Planta · nivel de piso";
    const roof = w.rects.find((r) => r.roof);
    if (Math.abs(st.y - w.roofY) < 0.3) return st.x < roof.x1 + 0.3 ? "Azotea · sala de bombas" : "Caseta de la escalera";
    const [fx0, fx1, fz0, fz1] = w.footprint;
    if (st.y < 0.3) return st.x > fx0 && st.x < fx1 && st.z > fz0 && st.z < fz1 ? "Ingreso · primer piso" : "Calle, frente al edificio";
    return `Escalera · piso ${Math.min(5, Math.floor((st.y + 0.3) / 2.8) + 1)}`;
  }

  // Caminando, los rótulos respetan los muros (no se ven a través de ellos).
  function labelsDepth(on) {
    V.root?.traverse((o) => {
      if (o.userData?.isLabel && o.material.depthTest !== on) {
        o.material.depthTest = on;
        o.material.needsUpdate = true;
      }
    });
  }

  // ---- entrar y salir
  function start() {
    const model = activeTarget();
    if (!model || st.active) return false;
    st.saved = { pos: V.camera.position.clone(), target: V.controls.target.clone(), quat: V.camera.quaternion.clone(), fov: V.camera.fov };
    st.fov0 = V.camera.fov;
    st.zoom = 1;
    st.zoomKey = st.zoomBtn = false;
    const sp = model.walk.spawn;
    Object.assign(st, {
      active: true,
      x: sp.x,
      y: 0,
      z: sp.z,
      yaw: sp.yaw,
      pitch: sp.pitch ?? 0.12,
      dist: 0,
      fly: false,
      vy: 0,
      lastSpace: 0,
      last: performance.now(),
    });
    if (model.walk.flat) settleWalkable(model.walk);
    st.keys.clear();
    V.walking = true;
    V.controls.enabled = false;
    hud.hidden = false;
    labelsDepth(true);
    btn.classList.add("on");
    btn.setAttribute("aria-pressed", "true");
    btn.blur?.();
    place(model);
    return true;
  }

  function stop() {
    if (!st.active) return;
    st.active = false;
    st.fly = false;
    st.vy = 0;
    st.dist = 0;
    V.walking = false;
    V.setHighlight?.(null);
    if (document.pointerLockElement === canvas) document.exitPointerLock?.();
    hud.hidden = true;
    labelsDepth(false);
    btn.classList.remove("on");
    btn.setAttribute("aria-pressed", "false");
    st.zoomKey = st.zoomBtn = false;
    st.zoom = 1;
    hud.classList.remove("zoom");
    if (st.saved) {
      V.camera.fov = st.saved.fov;
      V.camera.updateProjectionMatrix();
      V.camera.position.copy(st.saved.pos);
      V.camera.quaternion.copy(st.saved.quat);
      V.controls.target.copy(st.saved.target);
    }
    V.controls.enabled = true;
    V.controls.update();
  }

  btn.addEventListener("click", () => (st.active ? stop() : start()));
  $("vw-exit").addEventListener("click", stop);

  // ---- mouse: capturado para mirar; sin captura, arrastrar también mira
  const locked = () => document.pointerLockElement === canvas;
  // Con zoom, el mouse gira menos (mismo movimiento en pantalla).
  const look = (mx, my) => {
    const k = 0.0024 / st.zoom;
    st.yaw -= mx * k;
    st.pitch = Math.max(-1.35, Math.min(1.35, st.pitch - my * k));
  };
  document.addEventListener("pointerlockchange", () => {
    $("vw-lock").textContent = locked() ? "Mouse capturado: mueva para mirar" : "Clic en la vista para mirar con el mouse";
    hud.classList.toggle("locked", locked());
  });
  document.addEventListener("mousemove", (e) => {
    if (st.active && locked()) look(e.movementX, e.movementY);
  });
  let drag = null;
  // Antes que el clic de los mandos (scene3d.js) y que OrbitControls.
  window.addEventListener(
    "pointerdown",
    (e) => {
      if (!st.active || e.__walk || V.folioOpen || e.target !== canvas) return;
      if (e.button === 2) {
        // Botón derecho mantenido: enfocar.
        st.zoomBtn = true;
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      if (!locked()) {
        // Sin captura: un clic sobre un borne banana o un cable cablea (como fuera de Caminar).
        if (e.button === 0 && (V.labJackAt?.(e.clientX, e.clientY) || V.labCordAt?.(e.clientX, e.clientY))) return;
        if (e.button === 0) {
          // Primer clic: captura el mouse (si el sistema lo permite) y, sin captura, arrastra para mirar.
          canvas.requestPointerLock?.()?.catch?.(() => {});
          drag = { x: e.clientX, y: e.clientY };
        }
        e.stopImmediatePropagation();
        return;
      }
      // Con el mouse capturado, el clic acciona lo que está en el centro de la mira.
      e.preventDefault();
      e.stopImmediatePropagation();
      const r = canvas.getBoundingClientRect();
      const ev = new PointerEvent("pointerdown", { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0, buttons: 1, bubbles: true, cancelable: true });
      Object.defineProperty(ev, "__walk", { value: true });
      canvas.dispatchEvent(ev);
    },
    { capture: true },
  );
  window.addEventListener("pointermove", (e) => {
    if (!st.active || !drag || locked()) return;
    look(e.clientX - drag.x, e.clientY - drag.y);
    drag = { x: e.clientX, y: e.clientY };
  });
  window.addEventListener("pointerup", (e) => {
    drag = null;
    if (e.button === 2) st.zoomBtn = false;
  });
  canvas.addEventListener("contextmenu", (e) => st.active && e.preventDefault());
  canvas.addEventListener(
    "wheel",
    (e) => {
      if (!st.active || V.folioOpen) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (zooming()) {
        // Enfocando, la rueda cambia el aumento.
        st.zoomAim = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, st.zoomAim * (e.deltaY < 0 ? 1.25 : 0.8)));
        return;
      }
      const next = Math.max(0, Math.min(DIST_MAX, st.dist + e.deltaY * 0.008));
      st.dist = next < 0.08 ? 0 : next;
    },
    { capture: true, passive: false },
  );

  // ---- teclado
  const typing = (e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName ?? "") || e.target?.isContentEditable;
  window.addEventListener(
    "keydown",
    (e) => {
      if (!st.active || typing(e)) return;
      if (e.key === "Escape") {
        // Con un cable banana en curso, Esc lo suelta (scene3d.js) y no sale de Caminar.
        if (!locked() && !V.lab?.from && !V.lab?.cord) stop();
        return;
      }
      const k = e.code;
      if (k === "KeyZ") {
        st.zoomKey = true;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (k === "Space" && !e.repeat) {
        const now = performance.now();
        if (now - st.lastSpace < 320) {
          st.fly = !st.fly;
          st.vy = 0;
          st.lastSpace = 0;
        } else {
          st.lastSpace = now;
        }
      }
      if (/^(KeyW|KeyA|KeyS|KeyD|KeyC|Space|ControlLeft|ControlRight|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|ShiftLeft|ShiftRight)$/.test(k)) {
        st.keys.add(k);
        e.preventDefault();
        e.stopPropagation();
      }
    },
    { capture: true },
  );
  window.addEventListener(
    "keyup",
    (e) => {
      st.keys.delete(e.code);
      if (e.code === "KeyZ") st.zoomKey = false;
    },
    { capture: true },
  );
  window.addEventListener("blur", () => {
    st.keys.clear();
    st.zoomKey = st.zoomBtn = false;
  });

  // ---- cada cuadro
  const ray = new THREE.Raycaster();
  const center = new THREE.Vector2(0, 0);
  function aimed() {
    if (!V.hits?.length) return null;
    ray.setFromCamera(center, V.camera);
    // Enfocando se alcanza más lejos (se elige lo que se ve de cerca).
    ray.far = REACH * Math.max(1, st.zoom) + st.dist;
    return V.pickRay ? V.pickRay(ray) : (() => {
      const hit = ray.intersectObjects(V.hits.map((h) => h.mesh), false)[0];
      return hit ? V.hits.find((h) => h.mesh === hit.object) : null;
    })();
  }

  function step(model, dt, input) {
    const fwd = (input.has("KeyW") || input.has("ArrowUp") ? 1 : 0) - (input.has("KeyS") || input.has("ArrowDown") ? 1 : 0);
    const side = (input.has("KeyD") ? 1 : 0) - (input.has("KeyA") ? 1 : 0);
    const turn = (input.has("ArrowLeft") ? 1 : 0) - (input.has("ArrowRight") ? 1 : 0);
    st.yaw += turn * 1.8 * dt;
    const fast = input.has("ShiftLeft") || input.has("ShiftRight");
    const n = Math.hypot(fwd, side);
    const s = Math.sin(st.yaw);
    const c = Math.cos(st.yaw);

    if (st.fly) {
      const sp = (fast ? FLY_RUN : FLY_V) * dt;
      if (n > 0) {
        st.x = Math.max(-80, Math.min(80, st.x + ((-s * fwd + c * side) / n) * sp));
        st.z = Math.max(-80, Math.min(80, st.z + ((-c * fwd - s * side) / n) * sp));
      }
      const up = (input.has("Space") ? 1 : 0) - (input.has("KeyC") || input.has("ControlLeft") || input.has("ControlRight") ? 1 : 0);
      if (up) st.y = Math.max(0, Math.min(80, st.y + up * FLY_V * dt));
      return;
    }

    const floorY = floorBelow(model.walk, st.x, st.z, st.y);
    const falling = floorY === null || st.y > floorY + 0.02 || st.vy < -0.01;
    if (falling) {
      if (n > 0) {
        const sp = (fast ? RUN : WALK) * dt;
        st.x = Math.max(-80, Math.min(80, st.x + ((-s * fwd + c * side) / n) * sp));
        st.z = Math.max(-80, Math.min(80, st.z + ((-c * fwd - s * side) / n) * sp));
      }
      const targetY = floorBelow(model.walk, st.x, st.z, st.y) ?? 0;
      st.vy -= GRAVITY * dt;
      st.y += st.vy * dt;
      if (st.y <= targetY) {
        st.y = targetY;
        st.vy = 0;
        settleWalkable(model.walk);
      }
      return;
    }

    if (!fwd && !side) return;
    const sp = (fast ? RUN : WALK) * dt;
    // yaw = 0 mira hacia −z (hacia el edificio desde la calle).
    const dx = ((-s * fwd + c * side) / n) * sp;
    const dz = ((-c * fwd - s * side) / n) * sp;
    // Pasos cortos para no saltar un muro delgado ni un escalón.
    const k = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.08));
    for (let i = 0; i < k; i++) move(model.walk, dx / k, dz / k);
  }

  /** Se llama en cada cuadro desde scene3d.js; devuelve true si la cámara es la de caminar. */
  function update() {
    const bld = building();
    const hasPlant = !!bld || (V.objects?.size ?? 0) > 0 || !!V.panel;
    btn.hidden = !hasPlant;
    btn.title = bld ? "Entrar al edificio y subir por la escalera hasta la azotea (primera persona)" : "Caminar por la planta en primera persona";
    if (!st.active) return false;
    const model = activeTarget();
    if (!model || !V.visible) {
      stop();
      return false;
    }
    V.controls.enabled = false;
    const now = performance.now();
    const dt = Math.min(0.1, (now - st.last) / 1000);
    st.last = now;
    step(model, dt, st.keys);
    place(model);
    // Enfocar: el aumento sigue al pedido con una transición suave.
    const zAim = zooming() ? st.zoomAim : 1;
    st.zoom += (zAim - st.zoom) * (1 - Math.exp(-dt / ZOOM_TAU));
    if (Math.abs(zAim - st.zoom) < 0.002) st.zoom = zAim;
    const fov = (2 * Math.atan(Math.tan((st.fov0 * Math.PI) / 360) / st.zoom) * 180) / Math.PI;
    if (Math.abs(V.camera.fov - fov) > 1e-4) {
      V.camera.fov = fov;
      V.camera.updateProjectionMatrix();
    }
    hud.classList.toggle("zoom", st.zoom > 1.05);
    if ((st.frame = (st.frame ?? 0) + 1) % 30 === 0) labelsDepth(true); // rótulos nuevos tras reconstruir
    const run = !!window.JwsimScene?.running?.();
    const tg = $("vw-target");
    // Laboratorio: borne banana en la mira (se ilumina como con el mouse).
    const r = canvas.getBoundingClientRect();
    const jk = locked() && V.labJackAt ? V.labJackAt(r.left + r.width / 2, r.top + r.height / 2) : null;
    if ((jk?.key ?? null) !== (V.lab?.hover ?? null) && V.lab) {
      V.lab.hover = jk?.key ?? null;
      V.paintLab?.();
    }
    if (jk) {
      V.setHighlight?.(null);
      tg.hidden = false;
      tg.textContent = run
        ? `${jk.label} · detenga la simulación para cablear`
        : V.lab.from
          ? V.lab.from === jk.key
            ? `${jk.label} · clic: soltar`
            : `Clic: cable banana ${V.lab.from.split("#")[0]} → ${jk.end}`
          : `Clic: cable banana desde ${jk.label} (${jk.end})`;
      tg.classList.toggle("warn", run);
      $("vw-where").textContent = where(model);
      return true;
    }
    const cd = locked() && !V.lab?.from && V.labCordAt ? V.labCordAt(r.left + r.width / 2, r.top + r.height / 2) : null;
    const aim = cd ? null : aimed();
    V.setHighlight?.(aim);
    const h = locked() ? aim : null;
    tg.hidden = !h && !cd;
    if (cd) tg.textContent = `Clic: elegir el cable ${cd.from} → ${cd.to} (Supr lo quita)`;
    else if (h?.door) tg.textContent = `Clic: ${V.doorOpen ? "cerrar" : "abrir"} la puerta del tablero`;
    else if (h?.folio) tg.textContent = "Clic: abrir planos del tablero";
    else if (h && !run) tg.textContent = `${h.id}${h.act ? ` · ${h.etq ?? PARTE[h.parte] ?? ACT[h.act] ?? h.act}` : ""} · Inicia la simulación para accionar`;
    else if (h) tg.textContent = `Clic: ${h.id}${h.act ? ` · ${h.etq ?? PARTE[h.parte] ?? ACT[h.act] ?? h.act}` : h.key ? " (botonera)" : ""}`;
    tg.classList.toggle("warn", !!h && !h.door && !h.folio && !run);
    $("vw-where").textContent = where(model);
    return true;
  }

  /** Para pruebas: sigue el recorrido del edificio (de la calle a la azotea) caminando de verdad. */
  function followRoute(maxSeconds = 240) {
    const model = building();
    if (!model) return { ok: false, motivo: "sin edificio" };
    if (!st.active) start();
    const dt = 1 / 30;
    let t = 0;
    const route = model.walk.route;
    let i = 0;
    let stuck = 0;
    // Altura libre sobre la cabeza en cada paso (pruebas: no atravesar la losa de arriba).
    const up = new THREE.Raycaster();
    const meshes = [];
    model.group.traverse((o) => o.isMesh && !o.material?.transparent && meshes.push(o));
    let libre = { h: Infinity };
    let libreEsc = { h: Infinity };
    const medir = () => {
      const g = model.group;
      up.set(g.localToWorld(new THREE.Vector3(st.x, st.y + 0.05, st.z)), new THREE.Vector3(0, 1, 0));
      up.far = 4;
      const h = (up.intersectObjects(meshes, false)[0]?.distance ?? 4) + 0.05;
      const m = { h: +h.toFixed(2), x: +st.x.toFixed(2), y: +st.y.toFixed(2), z: +st.z.toFixed(2) };
      if (h < libre.h) libre = m;
      if (st.y < model.walk.roofY - 0.3 && h < libreEsc.h) libreEsc = m;
    };
    model.group.updateMatrixWorld(true);
    while (i < route.length && t < maxSeconds) {
      const [tx, tz] = route[i];
      const d = Math.hypot(tx - st.x, tz - st.z);
      if (d < 0.12) {
        i++;
        stuck = 0;
        continue;
      }
      st.yaw = Math.atan2(-(tx - st.x), -(tz - st.z));
      const before = [st.x, st.z];
      step(model, dt, new Set(["KeyW"]));
      if (Math.hypot(st.x - before[0], st.z - before[1]) < 1e-4 && ++stuck > 10) return { ok: false, punto: i, x: st.x, y: st.y, z: st.z, t };
      t += dt;
      medir();
    }
    place(model);
    return { ok: i >= route.length, punto: i, x: st.x, y: st.y, z: st.z, t, roofY: model.walk.roofY, donde: where(model), libre, libreEsc };
  }

  return {
    start,
    stop,
    update,
    followRoute,
    get active() {
      return st.active;
    },
    state: () => ({ active: st.active, x: st.x, y: st.y, z: st.z, yaw: st.yaw, pitch: st.pitch, dist: st.dist, fly: st.fly, vy: st.vy, zoom: st.zoom, fov: V.camera.fov }),
    /** Para pruebas: enfocar como con la tecla Z (on/off) y el aumento elegido. */
    enfocar(on, aumento = st.zoomAim) {
      st.zoomKey = !!on;
      st.zoomAim = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Number(aumento) || st.zoomAim));
      return st.zoomAim;
    },
    /** Para pruebas: coloca al caminante (coordenadas del edificio) y su vista. */
    put(x, z, yaw = st.yaw, pitch = st.pitch, y = null) {
      const model = activeTarget();
      if (!model) return null;
      if (!st.active) start();
      Object.assign(st, { x, z, yaw, pitch, fly: false, vy: 0, dist: 0 });
      st.y = y ?? groundAt(model.walk, x, z, model.walk.roofY) ?? groundAt(model.walk, x, z, 0) ?? 0;
      place(model);
      return st.y;
    },
    aimed: () => aimed()?.id ?? null,
    /** Para pruebas: se para a `dist` m delante de un borne banana y lo mira (la mira en el borne). */
    __mirarBorne(key, dist = 0.7) {
      const model = activeTarget();
      const j = V.panel?.labJacks?.find((q) => q.key === key);
      if (!model || !j) return false;
      if (!st.active) start();
      const g = model.group;
      g.updateMatrixWorld(true);
      const w = j.mesh.getWorldPosition(new THREE.Vector3());
      const n = new THREE.Vector3(0, 0, 1).transformDirection(j.mesh.parent.matrixWorld);
      const p = g.worldToLocal(w.clone());
      const back = g.worldToLocal(w.clone().addScaledVector(n, dist));
      Object.assign(st, { x: back.x, z: back.z, fly: true, vy: 0, dist: 0 });
      st.y = Math.max(0, back.y - EYE + 0.15);
      const d = p.sub(new THREE.Vector3(st.x, st.y + EYE, st.z));
      st.yaw = Math.atan2(-d.x, -d.z);
      st.pitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
      place(model);
      V.camera.updateMatrixWorld(true);
      return true;
    },
    /** Para pruebas: un paso de `dt` segundos con esas teclas apretadas. */
    __paso(dt, keys) {
      const model = activeTarget();
      if (model && st.active) {
        step(model, dt, new Set(keys));
        place(model);
      }
    },
    /** Para pruebas: puntos de vista (nombre, x, z, yaw, pitch, y) del recorrido. */
    vistas() {
      const w = building()?.walk;
      if (!w) return [];
      const d = w.door;
      return [
        ["02-ingreso", d.x, d.zIn, 0, 0.05, 0],
        ["03-escalera", w.core.x0 + 0.5, w.core.zF - 0.4, 0.15, 0.35, 2.8],
        ["05-caseta", w.core.x0 + 1.6, (w.roofDoor.z0 + w.roofDoor.z1) / 2, Math.PI / 2, 0, w.roofY],
        ["06-azotea", w.core.x0 - 1.0, 0.9, Math.PI / 2 - 0.35, -0.2, w.roofY],
        ["07-azotea-bombas", w.core.x0 - 2.2, 1.7, 0.25, -0.3, w.roofY],
        ["08-tablero", w.panel.x, w.panel.z + 1.3, 0, -0.15, w.roofY],
      ];
    },
    /** Para pruebas: se para frente a un mando de la azotea y lo pone en la mira. Devuelve lo que queda en la mira. */
    apuntar(id, act) {
      const model = activeTarget();
      const h = V.hits?.find((x) => x.id === id && (!act || x.act === act));
      if (!model || !h) return null;
      if (!st.active) start();
      const g = model.group;
      g.updateMatrixWorld(true);
      const p = g.worldToLocal(h.mesh.getWorldPosition(new THREE.Vector3()));
      // Probar alrededor del mando un lugar pisable a ~1,2 m desde donde se vea.
      for (let k = 0; k < 48; k++) {
        const a = ((k % 16) / 16) * Math.PI * 2;
        const rr = [1.1, 0.8, 1.5][Math.floor(k / 16)];
        const x = p.x + Math.sin(a) * rr;
        const z = p.z + Math.cos(a) * rr;
        const y = groundAt(model.walk, x, z, model.walk.roofY);
        if (y === null) continue;
        Object.assign(st, { x, z, y, fly: false, vy: 0, dist: 0 });
        st.yaw = Math.atan2(-(p.x - x), -(p.z - z));
        st.pitch = Math.atan2(p.y - (y + EYE), Math.hypot(p.x - x, p.z - z));
        place(model);
        V.camera.updateMatrixWorld(true);
        if (aimed()?.id === id && (!act || aimed()?.act === act)) return id;
      }
      return aimed()?.id ?? null;
    },
    /** Para pruebas: el clic con el mouse capturado (acciona lo que está en la mira). */
    clicMira() {
      const r = canvas.getBoundingClientRect();
      const ev = new PointerEvent("pointerdown", { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0, buttons: 1, bubbles: true, cancelable: true });
      Object.defineProperty(ev, "__walk", { value: true });
      canvas.dispatchEvent(ev);
      window.dispatchEvent(new PointerEvent("pointerup", { button: 0, bubbles: true }));
    },
  };
}
