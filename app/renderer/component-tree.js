// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Árbol comprimible de componentes (Esquema eléctrico y Planta 3D): lista
// equipos y piezas 3D por categoría con opciones para bloquear o editar.
(() => {
  const PIECE_NAMES = {
    wall: "Muro",
    floor: "Piso / losa",
    curb: "Sardinel",
    rail: "Baranda",
    table: "Mesa",
    rack: "Estante",
    cabinet: "Gabinete",
    sign: "Letrero",
    pipe: "Tubería",
  };
  const S = {
    query: "",
    collapsed: new Set(),
  };

  const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const activeTab = () => document.body.dataset.tab || "program";

  function buildGroups(spec, Sc) {
    const devices = spec?.devices ?? [];
    const pieces = spec?.plant3d?.pieces ?? [];
    const devIds = new Set(devices.map((d) => d.id));
    const childrenOf = new Map();
    const roots = [];

    for (const d of devices) {
      const parentId =
        d.mount && devIds.has(d.mount)
          ? d.mount
          : d.type === "jwsim/sensor-cylinder" && d.params?.cylinder && devIds.has(d.params.cylinder)
            ? d.params.cylinder
            : null;
      if (parentId) {
        if (!childrenOf.has(parentId)) childrenOf.set(parentId, []);
        childrenOf.get(parentId).push(d);
      } else {
        roots.push(d);
      }
    }

    const q = S.query.trim().toLowerCase();
    const matchText = (id, name, cat) =>
      !q || id.toLowerCase().includes(q) || name.toLowerCase().includes(q) || cat.toLowerCase().includes(q);

    const byCat = new Map();
    for (const d of roots) {
      const info = Sc.deviceInfo?.(d.type) ?? { name: d.type.split("/")[1] ?? d.type, category: "Otros" };
      const cat = info.category || "Otros";
      const label = d.params?.label ? `${info.name} · ${d.params.label}` : info.name;
      const kids = (childrenOf.get(d.id) ?? []).map((k) => {
        const kInfo = Sc.deviceInfo?.(k.type) ?? { name: k.type.split("/")[1] ?? k.type, category: cat };
        return { kind: "device", type: k.type, id: k.id, name: kInfo.name, locked: !!k.locked, isChild: true };
      });
      const matchedKids = q ? kids.filter((k) => matchText(k.id, k.name, cat)) : kids;
      const selfOk = matchText(d.id, label, cat);
      if (!selfOk && !matchedKids.length) continue;
      if (!byCat.has(cat)) byCat.set(cat, []);
      byCat.get(cat).push({ kind: "device", type: d.type, id: d.id, name: label, locked: !!d.locked, isChild: false });
      for (const k of selfOk ? kids : matchedKids) byCat.get(cat).push(k);
    }

    const groups = [...byCat.entries()].map(([title, items]) => ({ key: `cat:${title}`, title, items }));
    if (pieces.length) {
      const pItems = pieces
        .map((p) => ({ kind: "piece", type: p.kind, id: p.id, name: PIECE_NAMES[p.kind] ?? p.kind, locked: !!p.locked, isChild: false }))
        .filter((p) => matchText(p.id, p.name, "Piezas 3D"));
      if (pItems.length) groups.push({ key: "cat:Piezas 3D", title: "Piezas 3D", items: pItems });
    }
    return { groups, total: devices.length + pieces.length };
  }

  function currentSelection(mode) {
    if (mode === "plant") {
      const sel = window.Jwsim3D?.armar?.()?.sel;
      if (!sel) return null;
      return { kind: sel.kind === "piece" ? "piece" : "device", id: sel.id };
    }
    const sel = window.JwsimScene?.selection?.();
    if (sel?.kind === "device") return { kind: "device", id: sel.id };
    return null;
  }

  function renderPane(host, mode) {
    if (!host || host.hidden) return;
    const Sc = window.JwsimScene;
    if (!Sc?.specForView) return;
    const spec = Sc.specForView();
    const { groups, total } = buildGroups(spec, Sc);
    const sel = currentSelection(mode);
    const running = !!Sc.isRunning?.();
    const allCollapsed = groups.length > 0 && groups.every((g) => S.collapsed.has(g.key));

    if (!host.querySelector(".ctree")) {
      host.innerHTML =
        `<div class="ctree">` +
        `<div class="ctree-head"><span>Componentes</span><span class="ctree-head-actions"><span class="ctree-count"></span><button type="button" class="icon-sm" data-act="toggle-all" title="Expandir o contraer todo"></button></span></div>` +
        `<div class="ctree-filter"><input type="search" placeholder="Buscar componente…" aria-label="Buscar componente" spellcheck="false"/></div>` +
        `<div class="ctree-body"></div>` +
        `</div>`;
      const input = host.querySelector(".ctree-filter input");
      input.addEventListener("input", () => {
        S.query = input.value;
        refresh();
      });
      host.addEventListener("toggle", (e) => {
        const det = e.target;
        if (!det.classList?.contains("ctree-group")) return;
        if (det.open) S.collapsed.delete(det.dataset.key);
        else S.collapsed.add(det.dataset.key);
        const btnAll = host.querySelector('[data-act="toggle-all"]');
        if (btnAll) {
          const anyClosed = [...host.querySelectorAll(".ctree-group")].every((d) => !d.open);
          btnAll.textContent = anyClosed ? "▸" : "▾";
        }
      }, true);
      host.addEventListener("click", (e) => {
        const allBtn = e.target.closest('[data-act="toggle-all"]');
        if (allBtn) {
          const keys = [...host.querySelectorAll(".ctree-group")].map((d) => d.dataset.key);
          const everyClosed = keys.length > 0 && keys.every((k) => S.collapsed.has(k));
          if (everyClosed) keys.forEach((k) => S.collapsed.delete(k));
          else keys.forEach((k) => S.collapsed.add(k));
          refresh();
          return;
        }
        const row = e.target.closest(".ctree-item");
        if (!row) return;
        const kind = row.dataset.kind;
        const id = row.dataset.id;
        const actBtn = e.target.closest("[data-act]");
        if (actBtn?.dataset.act === "lock") {
          const cur = actBtn.classList.contains("on");
          Sc.setLocked?.(kind, id, !cur);
          refresh();
          return;
        }
        const edit = actBtn?.dataset.act === "edit";
        if (mode === "plant") {
          window.Jwsim3D?.focusComponent?.(kind === "piece" ? "piece" : "dev", id, { edit });
          refresh();
          return;
        }
        Sc.selectAndFocus?.(id, { edit });
        refresh();
      });
    }

    const input = host.querySelector(".ctree-filter input");
    if (input && input.value !== S.query) input.value = S.query;
    host.querySelector(".ctree-count").textContent = String(total);
    const btnAll = host.querySelector('[data-act="toggle-all"]');
    if (btnAll) {
      btnAll.textContent = allCollapsed ? "▸" : "▾";
      btnAll.title = allCollapsed ? "Expandir todas las categorías" : "Contraer todas las categorías";
    }

    const body = host.querySelector(".ctree-body");
    if (!groups.length) {
      body.innerHTML = `<div class="ctree-empty">Sin componentes que coincidan.</div>`;
      return;
    }
    const icons = window.JwsimComponentIcons;
    let html = "";
    for (const g of groups) {
      const open = !S.collapsed.has(g.key) || !!S.query.trim();
      const dot = icons?.catColor?.(g.title) ?? "#94a3b8";
      html += `<details class="ctree-group" data-key="${esc(g.key)}"${open ? " open" : ""}>`;
      html += `<summary><i class="ctree-dot" style="background:${dot}"></i><span>${esc(g.title)}</span><em>${g.items.length}</em></summary><div class="ctree-list">`;
      for (const it of g.items) {
        const isSel = sel && sel.kind === it.kind && sel.id === it.id;
        const lockTitle = running ? "Detenga la simulación para bloquear o desbloquear" : it.locked ? "Desbloquear edición" : "Bloquear edición y movimiento";
        const editTitle = mode === "plant" ? (running ? "Enfocar y resaltar en la planta 3D" : "Editar posición en Armar") : "Editar propiedades en el esquema";
        const ico = icons?.svg?.(it.type) ?? "";
        html +=
          `<div class="ctree-item${it.isChild ? " is-child" : ""}${isSel ? " selected" : ""}${it.locked ? " locked" : ""}" data-kind="${esc(it.kind)}" data-id="${esc(it.id)}">` +
          `<button type="button" class="ctree-pick" title="${esc(it.id)} · ${esc(it.name)}">` +
          `${ico}` +
          `<span class="ctree-id">${esc(it.id)}</span>` +
          `<span class="ctree-name">${esc(it.name)}</span>` +
          `</button>` +
          `<span class="ctree-acts">` +
          `<button type="button" class="ctree-btn${it.locked ? " on" : ""}" data-act="lock" aria-pressed="${it.locked}" title="${lockTitle}" ${running ? "disabled" : ""}>${it.locked ? "🔒" : "🔓"}</button>` +
          `<button type="button" class="ctree-btn" data-act="edit" title="${editTitle}">✎</button>` +
          `</span></div>`;
      }
      html += `</div></details>`;
    }
    body.innerHTML = html;
  }

  function refresh() {
    const tab = activeTab();
    if (tab === "schematic") renderPane(document.getElementById("scene-tree-pane"), "schematic");
    else if (tab === "plant") renderPane(document.getElementById("plant-tree-pane"), "plant");
  }

  new MutationObserver(refresh).observe(document.body, { attributes: true, attributeFilter: ["data-tab"] });
  window.JwsimComponentTree = { refresh };
})();
