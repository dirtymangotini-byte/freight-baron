/* Freight Baron — rendering, map and interaction. */
(function (global) {
  "use strict";

  const { MAP, project, TOWNS, TOWN_TYPES, TIERS, TECHS, CONFIG } = global.FB_DATA;
  const Game = global.Game;

  const $ = (selector) => document.querySelector(selector);
  const UNITS = ["", "K", "M", "B", "T", "Qa", "Qi", "Sx", "Sp", "Oc"];

  let selectedTown = null;
  let activeTab = "network";
  let tickedAt = 0;
  let routeRefs = new Map();
  let techRefs = [];

  /* --------------------------------------------------------- formatting */

  function money(value) {
    if (!Number.isFinite(value)) return "$∞";
    const negative = value < 0;
    let n = Math.abs(value);
    const sign = negative ? "-" : "";

    if (n < 1000) return `${sign}$${Math.floor(n)}`;

    let unit = 0;
    while (n >= 1000 && unit < UNITS.length - 1) {
      n /= 1000;
      unit += 1;
    }
    const digits = n >= 100 ? 0 : n >= 10 ? 1 : 2;
    return `${sign}$${n.toFixed(digits)}${UNITS[unit]}`;
  }

  function perSecond(value) {
    if (value >= 1000) return `${money(value)}/s`;
    if (value >= 100) return `$${value.toFixed(0)}/s`;
    if (value >= 10) return `$${value.toFixed(1)}/s`;
    return `$${value.toFixed(2)}/s`;
  }

  function formatKm(km) {
    return Math.round(km).toLocaleString("en-US");
  }

  function duration(seconds) {
    const total = Math.max(0, Math.round(seconds));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    if (hours > 0) return `${hours}h ${minutes}m`;
    if (minutes > 0) return `${minutes}m ${total % 60}s`;
    return `${total}s`;
  }

  /* -------------------------------------------------------------- toasts */

  function toast(message, kind) {
    const host = $("#toasts");
    if (!host) return;
    const node = document.createElement("div");
    node.className = `toast${kind === "bad" ? " is-bad" : kind === "good" ? " is-good" : ""}`;
    node.textContent = message;
    host.appendChild(node);
    setTimeout(() => {
      node.style.transition = "opacity .25s, transform .25s";
      node.style.opacity = "0";
      node.style.transform = "translateY(6px)";
      setTimeout(() => node.remove(), 260);
    }, 2400);
  }

  /* -------------------------------------------------------------- modals */

  function openModal({ kicker, title, body, actions, onMount }) {
    closeModal();
    const root = $("#modal-root");
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";
    backdrop.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true" aria-label="${title}">
        ${kicker ? `<p class="modal-kicker">${kicker}</p>` : ""}
        <h2>${title}</h2>
        <div class="modal-body">${body}</div>
        <div class="modal-actions"></div>
      </div>`;

    const actionHost = backdrop.querySelector(".modal-actions");
    for (const action of actions) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `btn ${action.variant === "primary" ? "btn-primary" : "btn-ghost"}`;
      button.textContent = action.label;
      button.addEventListener("click", () => {
        if (action.onClick) action.onClick(closeModal);
        else closeModal();
      });
      actionHost.appendChild(button);
    }

    backdrop.addEventListener("mousedown", (event) => {
      if (event.target === backdrop) closeModal();
    });

    root.appendChild(backdrop);
    if (onMount) onMount(backdrop);
    const primary = actionHost.querySelector(".btn-primary") || actionHost.querySelector(".btn");
    if (primary) primary.focus();
    return backdrop;
  }

  function closeModal() {
    const root = $("#modal-root");
    if (root) root.innerHTML = "";
  }

  /* ----------------------------------------------------------------- map */

  function hashFlip(seed) {
    let hash = 7;
    for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) % 9973;
    return hash % 2 === 0;
  }

  function curvePath(a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy) || 1;
    const bulge = Math.min(74, Math.max(16, length * 0.13)) * (hashFlip(a.id + "|" + b.id) ? 1 : -1);
    const cx = (a.x + b.x) / 2 - (dy / length) * bulge;
    const cy = (a.y + b.y) / 2 + (dx / length) * bulge;
    return { d: `M ${a.x} ${a.y} Q ${cx} ${cy} ${b.x} ${b.y}`, length };
  }

  function townLinks(townId) {
    return Game.state.routes.filter((route) => route.a === townId || route.b === townId).length;
  }

  function renderWorld() {
    const land = $("#map-land");
    if (land && global.FB_WORLD) land.innerHTML = `<path d="${global.FB_WORLD.path}"></path>`;

    const grid = $("#map-grid");
    if (!grid || grid.childElementCount) return;
    let markup = "";
    for (let lon = -150; lon <= 150; lon += 30) {
      const x = project(0, lon).x.toFixed(1);
      markup += `<line x1="${x}" y1="0" x2="${x}" y2="${MAP.height}"></line>`;
    }
    for (let lat = -30; lat <= 60; lat += 30) {
      const y = project(lat, 0).y.toFixed(1);
      markup += `<line x1="0" y1="${y}" x2="${MAP.width}" y2="${y}"></line>`;
    }
    grid.innerHTML = markup;
  }

  function townMarkup(t) {
    const type = TOWN_TYPES[t.type];
    const links = townLinks(t.id);
    const selected = selectedTown === t.id;
    const anchor = t.labelAnchor || "middle";
    const dx = t.labelDx || 0;
    const dy = t.labelDy || 0;
    return `<g class="town${selected ? " is-selected" : ""}" data-town="${t.id}"
        transform="translate(${t.x.toFixed(1)} ${t.y.toFixed(1)})" tabindex="0" role="button"
        aria-label="${t.name}, ${type.label}, ${links} link${links === 1 ? "" : "s"}">
      <circle class="town-select-ring" r="13"></circle>
      <circle class="town-halo" r="17"></circle>
      <circle class="town-dot" r="6.5"></circle>
      <text class="town-icon" y="-23">${type.icon}</text>
      <text class="town-label" x="${dx}" y="${32 + dy}" text-anchor="${anchor}">${t.name}</text>
      <text class="town-sub" x="${dx}" y="${45 + dy}" text-anchor="${anchor}">${type.label}${
        links ? ` · ${links} link${links === 1 ? "" : "s"}` : ""
      }</text>
    </g>`;
  }

  function renderMap() {
    const routesLayer = $("#map-routes");
    const townsLayer = $("#map-towns");
    if (!routesLayer || !townsLayer) return;

    let markup = "";
    for (const route of Game.state.routes) {
      const a = Game.town(route.a);
      const b = Game.town(route.b);
      if (!a || !b) continue;

      const { d, length } = curvePath(a, b);
      const tier = TIERS[Game.highestTierOnRoute(route)] || TIERS[0];
      const dur = Math.min(9, Math.max(2.2, length / 150));

      markup += `<path class="route-casing" d="${d}"></path>`;
      markup += `<path class="route-line" d="${d}" stroke="${tier.color}"></path>`;

      if (route.vehicles.length) {
        const markers = Math.min(3, route.vehicles.length);
        markup += '<g class="route-vehicles">';
        for (let i = 0; i < markers; i += 1) {
          const begin = -(dur / markers) * i;
          markup += `<circle r="3.2" fill="${tier.color}" opacity="0.95">
            <animateMotion dur="${dur}s" begin="${begin}s" repeatCount="indefinite" path="${d}"></animateMotion>
          </circle>`;
        }
        markup += "</g>";
      }
    }

    routesLayer.innerHTML = markup;
    townsLayer.innerHTML = TOWNS.map(townMarkup).join("");
  }

  function setHint() {
    const hint = $("#map-hint");
    const chip = $("#map-chip");
    if (!hint) return;

    if (selectedTown) {
      const t = Game.town(selectedTown);
      hint.innerHTML = `<strong>${t.name}</strong> selected — click another city to open a line.`;
      hint.classList.add("is-armed");
    } else if (Game.state.routes.length === 0) {
      hint.innerHTML = "Click a city to start a route.";
      hint.classList.remove("is-armed");
    } else {
      hint.innerHTML = "Click a city to add another link.";
      hint.classList.remove("is-armed");
    }

    if (chip) {
      const vehicles = Game.state.routes.reduce((sum, route) => sum + route.vehicles.length, 0);
      chip.textContent = `${TOWNS.length} cities · ${Game.state.routes.length} links · ${vehicles} vehicles`;
    }
  }

  function selectTown(townId) {
    if (selectedTown === townId) {
      selectedTown = null;
      renderMap();
      setHint();
      return;
    }

    if (!selectedTown) {
      selectedTown = townId;
      renderMap();
      setHint();
      return;
    }

    const from = selectedTown;
    selectedTown = null;
    renderMap();
    setHint();
    openBuildModal(from, townId);
  }

  /* ------------------------------------------------------- build dialog */

  function openBuildModal(fromId, toId) {
    const info = Game.buildInfo(fromId, toId);
    if (!info.ok) {
      toast(info.reason, "bad");
      return;
    }

    const tier = TIERS[info.tier];
    openModal({
      kicker: "New freight line",
      title: `${info.a.name} ↔ ${info.b.name}`,
      body: `<div class="rows">
          <div class="row"><span>Distance</span><strong>${formatKm(info.km)} km</strong></div>
          <div class="row"><span>Distance bonus</span><strong>×${Game.distanceBonus(info.km).toFixed(1)}</strong></div>
          <div class="row"><span>Market value</span><strong>×${((info.a.value + info.b.value) / 2).toFixed(2)}</strong></div>
          <div class="row"><span>Vehicle slots</span><strong>${info.slots}</strong></div>
          <div class="row"><span>Line survey</span><strong>${money(info.lineCost)}</strong></div>
          <div class="row"><span>First ${tier.name}</span><strong>${money(info.firstVehicle)}</strong></div>
          <div class="row"><span>Total</span><strong>${money(info.total)}</strong></div>
        </div>`,
      actions: [
        { label: "Cancel" },
        {
          label: info.affordable ? `Open line · ${money(info.total)}` : `Need ${money(info.total - Game.state.cash)} more`,
          variant: "primary",
          onClick: (close) => {
            const result = Game.buildRoute(fromId, toId);
            if (!result.ok) {
              toast(result.message, "bad");
              return;
            }
            close();
            routeRefs.clear();
            renderAll();
            toast(result.message, "good");
          },
        },
      ],
    });
  }

  /* ------------------------------------------------------ network panel */

  function tierBanner() {
    const tier = TIERS[Game.bestTierIndex()];
    const multiplier = Game.globalMultiplier();
    return `<div class="section-label">Fleet</div>
      <div class="route-card" style="padding:10px 12px">
        <div class="route-names" style="font-size:12.5px">
          <span class="chip"><span class="chip-icon">${tier.icon}</span>${tier.name}</span>
          <span class="route-arrow">·</span>
          <span style="color:var(--muted);font-weight:500">${money(tier.cost)} per unit</span>
        </div>
        <div class="route-note">Global multiplier ×${multiplier.toFixed(2)} · research and shares both count.</div>
      </div>`;
  }

  function routeCard(route) {
    const stats = Game.routeStats(route);
    const a = Game.town(route.a);
    const b = Game.town(route.b);
    const buy = Game.buyInfo(route.id);
    const retrofit = Game.retrofitInfo(route.id);
    const tier = TIERS[buy.tier];

    const grouped = new Map();
    for (const vehicle of route.vehicles) {
      grouped.set(vehicle.tier, (grouped.get(vehicle.tier) || 0) + 1);
    }
    let chips = "";
    for (const [tierIndex, count] of grouped) {
      const info = TIERS[tierIndex];
      chips += `<span class="chip" title="${info.name}"><span class="chip-icon">${info.icon}</span>${
        count > 1 ? `×${count}` : ""
      }</span>`;
    }
    for (let i = stats.count; i < stats.slots; i += 1) {
      chips += '<span class="chip is-empty">slot</span>';
    }

    const buyLabel = buy.full
      ? "Line at capacity"
      : `Add ${tier.name} · ${money(buy.cost)}`;
    const retrofitLabel = retrofit.needed ? `Refit ${retrofit.count} · ${money(retrofit.cost)}` : "Refit";

    return `<article class="route-card" data-route="${route.id}">
      <header>
        <div class="route-names">
          <span class="route-town">${a.name}</span>
          <span class="route-arrow">↔</span>
          <span class="route-town">${b.name}</span>
        </div>
        <div class="route-rate"><span data-rate>${money(stats.rate)}</span><span>/s</span></div>
      </header>
      <div class="route-meta">
        <span>${formatKm(stats.km)} km</span>
        <span class="sep"></span>
        <span>${stats.count}/${stats.slots} vehicles</span>
        <span class="sep"></span>
        <span>×${Game.distanceBonus(stats.km).toFixed(1)} distance</span>
      </div>
      <div class="route-vehicles">${chips}</div>
      <div class="route-actions">
        <button class="btn btn-primary btn-small" type="button" data-action="buy" data-route="${route.id}"
          ${buy.full || !buy.affordable ? "disabled" : ""}>${buyLabel}</button>
        <button class="btn btn-small" type="button" data-action="refit" data-route="${route.id}"
          ${!retrofit.needed || !retrofit.affordable ? "disabled" : ""}>${retrofitLabel}</button>
      </div>
    </article>`;
  }

  function renderNetwork() {
    const panel = $("#panel-network");
    if (!panel) return;

    const routes = [...Game.state.routes].sort((x, y) => Game.routeStats(y).rate - Game.routeStats(x).rate);

    if (!routes.length) {
      const cheapest = cheapestOpening();
      panel.innerHTML = `<div class="empty-state">
          <strong>Your company owns nothing yet</strong>
          Pick a city on the map, then a second city, to open your first freight line.
          ${cheapest ? `The cheapest start is about <b>${money(cheapest.cost)}</b>.` : ""}
        </div>${tierBanner()}`;
      routeRefs.clear();
      return;
    }

    panel.innerHTML =
      `<div class="section-label">${routes.length} link${routes.length === 1 ? "" : "s"} · ${perSecond(
        Game.incomePerSecond()
      )} total</div>` +
      routes.map(routeCard).join("") +
      tierBanner();

    routeRefs = new Map();
    for (const card of panel.querySelectorAll(".route-card[data-route]")) {
      const id = card.dataset.route;
      routeRefs.set(id, {
        rate: card.querySelector("[data-rate]"),
        buy: card.querySelector('[data-action="buy"]'),
        refit: card.querySelector('[data-action="refit"]'),
      });
    }
  }

  function cheapestOpening() {
    let best = null;
    for (let i = 0; i < TOWNS.length; i += 1) {
      for (let j = i + 1; j < TOWNS.length; j += 1) {
        if (Game.isLinked(TOWNS[i].id, TOWNS[j].id)) continue;
        const info = Game.buildInfo(TOWNS[i].id, TOWNS[j].id);
        if (info.ok && (!best || info.total < best.cost)) best = { cost: info.total, km: info.km };
      }
    }
    return best;
  }

  /* --------------------------------------------------------- tech panel */

  function renderTech() {
    const panel = $("#panel-tech");
    if (!panel) return;

    const cards = TECHS.map((tech, index) => {
      const info = Game.techInfo(tech.id);
      const locked = !!info.lockedBy;
      const owned = info.owned;

      let button;
      if (owned) {
        button = '<span class="tech-owned-tag">Researched</span>';
      } else if (locked) {
        button = `<button class="btn btn-small btn-block" type="button" disabled>Locked · needs ${info.lockedBy.name}</button>`;
      } else {
        button = `<button class="btn btn-small btn-block ${
          info.affordable ? "btn-primary" : ""
        }" type="button" data-action="research" data-tech="${tech.id}" ${
          info.affordable ? "" : "disabled"
        }>Research · ${money(tech.cost)}</button>`;
      }

      return `<div class="tech-card${owned ? " is-owned" : locked ? " is-locked" : ""}">
        <div class="tech-icon">${tech.icon}</div>
        <div class="tech-body">
          <div class="tech-title">${tech.name}${owned ? '<span class="tech-owned-tag">✓</span>' : ""}</div>
          <div class="tech-desc">${tech.desc}</div>
          ${button}
        </div>
      </div>`;
    }).join("");

    panel.innerHTML =
      `<div class="section-label">Research queue</div>` +
      cards +
      `<p class="route-note">Research is permanent for the run. Going public resets it in exchange for shares.</p>`;

    techRefs = [...panel.querySelectorAll('[data-action="research"]')].map((button) => {
      const info = Game.techInfo(button.dataset.tech);
      return { button, cost: info.tech ? info.tech.cost : Infinity };
    });
  }

  /* ------------------------------------------------------- ledger panel */

  function renderStats() {
    const panel = $("#panel-stats");
    if (!panel) return;

    const s = Game.state;
    const vehicles = s.routes.reduce((sum, route) => sum + route.vehicles.length, 0);
    const preview = Game.prestigePreview();
    const shareBonus = Math.round(s.shares * CONFIG.prestigeShareBonus * 100);

    panel.innerHTML = `
      <div class="stat-grid">
        <div class="stat-box"><span class="k">Cash</span><span class="v">${money(s.cash)}</span></div>
        <div class="stat-box"><span class="k">Income</span><span class="v">${perSecond(
          Game.incomePerSecond()
        )}</span></div>
        <div class="stat-box"><span class="k">This run</span><span class="v">${money(s.totalEarned)}</span></div>
        <div class="stat-box"><span class="k">All time</span><span class="v">${money(s.lifetimeEarned)}</span></div>
        <div class="stat-box"><span class="k">Links</span><span class="v">${s.routes.length}</span></div>
        <div class="stat-box"><span class="k">Vehicles</span><span class="v">${vehicles}</span></div>
        <div class="stat-box"><span class="k">Shares</span><span class="v">${s.shares}</span></div>
        <div class="stat-box"><span class="k">Share bonus</span><span class="v">+${shareBonus}%</span></div>
      </div>

      <div class="prestige-box">
        <h3>Go public</h3>
        <p>Float the company to convert this run's revenue into shares. Shares are permanent and add
          +8% income each. Routes, cash and research reset.</p>
        <div class="rows" style="font-size:12px;display:flex;flex-direction:column;gap:6px;margin-bottom:10px">
          <div class="row" style="display:flex;justify-content:space-between">
            <span>Revenue this run</span><strong>${money(s.totalEarned)} / ${money(preview.threshold)}</strong>
          </div>
          <div class="row" style="display:flex;justify-content:space-between">
            <span>Shares on offer</span><strong>${preview.gained}</strong>
          </div>
          <div class="row" style="display:flex;justify-content:space-between">
            <span>Multiplier</span><strong>×${preview.multNow.toFixed(2)} → ×${preview.multAfter.toFixed(2)}</strong>
          </div>
        </div>
        <button class="btn btn-block ${preview.available ? "btn-primary" : ""}" type="button" id="ledger-prestige"
          ${preview.available ? "" : "disabled"}>${
            preview.available ? `Go public · +${preview.gained} shares` : `Needs ${money(preview.threshold - s.totalEarned)} more`
          }</button>
      </div>

      <div class="section-label">Company</div>
      <div class="route-card" style="font-size:12px;color:var(--muted)">
        Lines opened: ${s.stats.routesBuilt} · Vehicles bought: ${s.stats.vehicles} · IPOs: ${s.stats.prestiges}
      </div>`;
  }

  /* ------------------------------------------------------------ numbers */

  function syncNumbers() {
    const s = Game.state;
    const income = Game.incomePerSecond();

    const cash = $("#stat-cash");
    if (cash) cash.textContent = money(s.cash);
    const incomeEl = $("#stat-income");
    if (incomeEl) incomeEl.textContent = perSecond(income);
    const networkEl = $("#stat-network");
    if (networkEl) networkEl.textContent = `${s.routes.length} route${s.routes.length === 1 ? "" : "s"}`;
    const sharesEl = $("#stat-shares");
    if (sharesEl) sharesEl.textContent = `${s.shares} · +${Math.round(s.shares * CONFIG.prestigeShareBonus * 100)}%`;

    for (const [id, refs] of routeRefs) {
      const route = Game.routeById(id);
      if (!route) continue;
      if (refs.rate) refs.rate.textContent = money(Game.routeStats(route).rate);

      const buy = Game.buyInfo(id);
      if (refs.buy) refs.buy.disabled = buy.full || !buy.affordable;
      const retrofit = Game.retrofitInfo(id);
      if (refs.refit) refs.refit.disabled = !retrofit.needed || !retrofit.affordable;
    }

    for (const { button, cost } of techRefs) {
      if (!button.isConnected) continue;
      button.disabled = s.cash < cost;
      button.classList.toggle("btn-primary", s.cash >= cost);
    }
  }

  /* --------------------------------------------------------------- tabs */

  function setTab(tab) {
    activeTab = tab;
    for (const button of document.querySelectorAll(".tab")) {
      const active = button.dataset.tab === tab;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", String(active));
    }
    const panels = { network: "#panel-network", tech: "#panel-tech", stats: "#panel-stats" };
    for (const [key, selector] of Object.entries(panels)) {
      const panel = $(selector);
      if (panel) panel.classList.toggle("hidden", key !== tab);
    }
    renderActivePanel();
  }

  function renderActivePanel() {
    if (activeTab === "network") renderNetwork();
    else if (activeTab === "tech") renderTech();
    else renderStats();
    syncNumbers();
  }

  function renderAll() {
    renderWorld();
    renderMap();
    setHint();
    if (activeTab === "network") renderNetwork();
    else if (activeTab === "tech") renderTech();
    else renderStats();
    syncNumbers();
  }

  /* ------------------------------------------------------------ actions */

  function handleResult(result) {
    if (!result) return;
    toast(result.message, result.ok ? "good" : "bad");
    if (result.ok) {
      routeRefs.clear();
      renderAll();
    }
  }

  function confirmPrestige() {
    const preview = Game.prestigePreview();
    if (!preview.available) {
      toast(`Earn ${money(preview.threshold)} this run before going public.`, "bad");
      return;
    }

    openModal({
      kicker: "Initial public offering",
      title: "Float the company?",
      body: `<div class="rows">
          <div class="row"><span>Shares issued</span><strong>+${preview.gained}</strong></div>
          <div class="row"><span>Total shares</span><strong>${preview.sharesAfter}</strong></div>
          <div class="row"><span>Income multiplier</span><strong>×${preview.multNow.toFixed(
            2
          )} → ×${preview.multAfter.toFixed(2)}</strong></div>
          <div class="row"><span>Resets</span><strong>Routes, cash, research</strong></div>
        </div>
        <p style="margin-top:10px;color:var(--muted);font-size:12px">Shares and all-time earnings are kept.</p>`,
      actions: [
        { label: "Not yet" },
        {
          label: "Go public",
          variant: "primary",
          onClick: (close) => {
            const result = Game.prestige();
            close();
            selectedTown = null;
            routeRefs.clear();
            if (result.ok) {
              Game.save();
              setTab("network");
              renderAll();
              toast(`${result.message} ×${Game.prestigeMultiplier().toFixed(2)} income.`, "good");
            } else {
              toast(result.message, "bad");
            }
          },
        },
      ],
    });
  }

  function confirmReset() {
    openModal({
      kicker: "Danger zone",
      title: "Erase this save?",
      body: "<p>All routes, cash, research and shares are deleted permanently. There is no undo.</p>",
      actions: [
        { label: "Keep playing" },
        {
          label: "Erase everything",
          variant: "primary",
          onClick: (close) => {
            Game.reset();
            close();
            selectedTown = null;
            routeRefs.clear();
            setTab("network");
            renderAll();
            toast("Fresh ledger started.", "good");
          },
        },
      ],
    });
  }

  function showOfflineReport(report) {
    if (!report || report.earned < 1) return;
    const capped = report.seconds > report.capped + 1;
    openModal({
      kicker: "While you were away",
      title: "Your network kept hauling",
      body: `<div class="rows">
          <div class="row"><span>Time away</span><strong>${duration(report.seconds)}</strong></div>
          <div class="row"><span>Credited</span><strong>${duration(report.capped)}</strong></div>
          <div class="row"><span>Efficiency</span><strong>${Math.round(report.capped / Math.max(1, report.seconds) * 100)}%</strong></div>
          <div class="row"><span>Earned</span><strong>${money(report.earned)}</strong></div>
        </div>
        <p style="margin-top:10px;color:var(--muted);font-size:12px">${
          capped
            ? `Away time is capped at ${duration(CONFIG.offlineCapSeconds)}, so part of this trip is uncredited.`
            : `Away time is capped at ${duration(CONFIG.offlineCapSeconds)}.`
        }</p>`,
      actions: [{ label: "Back to work", variant: "primary" }],
    });
  }

  /* -------------------------------------------------------------- wiring */

  function wire() {
    $("#map").addEventListener("click", (event) => {
      const townNode = event.target.closest(".town");
      if (townNode) selectTown(townNode.dataset.town);
      else if (selectedTown) {
        selectedTown = null;
        renderMap();
        setHint();
      }
    });

    $("#map").addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      const townNode = event.target.closest(".town");
      if (!townNode) return;
      event.preventDefault();
      selectTown(townNode.dataset.town);
    });

    $("#panel-network").addEventListener("click", (event) => {
      const button = event.target.closest("[data-action]");
      if (!button) return;
      const routeId = button.dataset.route;
      if (button.dataset.action === "buy") handleResult(Game.buyVehicle(routeId));
      else if (button.dataset.action === "refit") handleResult(Game.retrofitRoute(routeId));
    });

    $("#panel-tech").addEventListener("click", (event) => {
      const button = event.target.closest('[data-action="research"]');
      if (!button) return;
      handleResult(Game.buyTech(button.dataset.tech));
    });

    $("#panel-stats").addEventListener("click", (event) => {
      if (event.target.closest("#ledger-prestige")) confirmPrestige();
    });

    $("#btn-prestige").addEventListener("click", confirmPrestige);
    $("#btn-reset").addEventListener("click", confirmReset);

    for (const tab of document.querySelectorAll(".tab")) {
      tab.addEventListener("click", () => setTab(tab.dataset.tab));
    }

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        if ($("#modal-root").children.length) closeModal();
        else if (selectedTown) {
          selectedTown = null;
          renderMap();
          setHint();
        }
      }
    });

    global.addEventListener("beforeunload", () => Game.save());
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) Game.save();
      else tickedAt = Date.now();
    });
  }

  function start() {
    Game.init();
    wire();
    setTab("network");
    renderAll();

    const report = Game.consumeOfflineReport();
    showOfflineReport(report);

    tickedAt = Date.now();
    setInterval(() => {
      const now = Date.now();
      const dt = Math.min((now - tickedAt) / 1000, 120);
      tickedAt = now;
      Game.tick(dt);
      syncNumbers();
    }, 100);

    setInterval(() => Game.save(), 5000);
    Game.save();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})(window);
