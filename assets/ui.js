/* Freight Baron — rendering, map and interaction. */
(function (global) {
  "use strict";

  const { MAP, project, TOWNS, CARGO, INDUSTRIES, TIERS, TECHS, RIVALS, OFFICE, CONFIG } =
    global.FB_DATA;
  const Game = global.Game;

  const $ = (selector) => document.querySelector(selector);
  const UNITS = ["", "K", "M", "B", "T", "Qa", "Qi", "Sx", "Sp", "Oc"];
  const narrowScreen =
    typeof global.matchMedia === "function"
      ? global.matchMedia("(max-width: 900px)")
      : { matches: false, addEventListener() {}, removeEventListener() {} };

  let selectedTown = null;
  let activeTab = "network";
  let tickedAt = 0;
  let routeRefs = new Map();
  let techRefs = [];
  let arrivalClock = 0;
  let liveClock = 0;
  let rivalClock = 0;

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

  function price(value) {
    if (!Number.isFinite(value)) return "$∞";
    if (value >= 1000) return money(value);
    return `$${value.toFixed(value < 10 ? 2 : 0)}`;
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

  function cargoName(id) {
    return CARGO[id] ? CARGO[id].name : id;
  }

  function cargoIcon(id) {
    return CARGO[id] ? CARGO[id].icon : "📦";
  }

  function cityType(city) {
    if (city.industry) return INDUSTRIES[city.industry];
    return { name: "Market", icon: "🏙️" };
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

  function renderRivals() {
    const layer = $("#map-rivals");
    if (!layer) return;
    const lanes = Game.rivalLanes(10);
    let markup = "";
    for (const lane of lanes) {
      const a = Game.town(lane.from);
      const b = Game.town(lane.to);
      if (!a || !b) continue;
      const { d } = curvePath(a, b);
      const opacity = Math.min(0.6, 0.18 + lane.share);
      markup += `<path class="rival-line" d="${d}" stroke="${lane.rival.color}" opacity="${opacity.toFixed(
        2
      )}"></path>`;
    }
    layer.innerHTML = markup;
  }

  function townMarkup(t) {
    const type = cityType(t);
    const links = townLinks(t.id);
    const selected = selectedTown === t.id;
    const anchor = t.labelAnchor || "middle";
    const dx = t.labelDx || 0;
    const dy = t.labelDy || 0;
    const sub = `${type.name}${links ? ` · ${links} link${links === 1 ? "" : "s"}` : ""}`;
    return `<g class="town${selected ? " is-selected" : ""}${t.industry ? " has-industry" : ""}${
      links ? " has-link" : ""
    }" data-town="${t.id}"
        transform="translate(${t.x.toFixed(1)} ${t.y.toFixed(1)})" tabindex="0" role="button"
        aria-label="${t.name}, ${type.name}, ${links} link${links === 1 ? "" : "s"}">
      <circle class="town-select-ring" r="13"></circle>
      <circle class="town-halo" r="17"></circle>
      <circle class="town-dot" r="6.5"></circle>
      <text class="town-icon" y="-23">${type.icon}</text>
      <text class="town-label" x="${dx}" y="${32 + dy}" text-anchor="${anchor}">${t.name}</text>
      <text class="town-sub" x="${dx}" y="${45 + dy}" text-anchor="${anchor}">${sub}</text>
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
      const tierIndex = route.vehicles.reduce((best, v) => Math.max(best, v.tier), 0);
      const tier = TIERS[tierIndex] || TIERS[0];
      const dur = Math.min(9, Math.max(2.2, length / 150));

      markup += `<path class="route-casing" d="${d}"></path>`;
      markup += `<path class="route-line" d="${d}" stroke="${tier.color}"></path>`;

      const markers = Math.min(3, route.vehicles.length);
      if (markers) {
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

    const verb = narrowScreen.matches ? "Tap" : "Click";
    if (selectedTown) {
      const t = Game.town(selectedTown);
      hint.innerHTML = `<strong>${t.name}</strong> selected — ${verb.toLowerCase()} another city for a line.`;
      hint.classList.add("is-armed");
    } else if (Game.state.routes.length === 0) {
      hint.innerHTML = `${verb} a city, or use + New line.`;
      hint.classList.remove("is-armed");
    } else {
      hint.innerHTML = `${verb} a city to add a link.`;
      hint.classList.remove("is-armed");
    }

    if (chip) {
      const vehicles = Game.state.routes.reduce((sum, route) => sum + route.vehicles.length, 0);
      chip.textContent = `${TOWNS.length} cities · ${Game.state.routes.length} lines · ${vehicles} vehicles`;
    }
  }

  // Fingers are imprecise, so a tap lands on the nearest city within 34px.
  function townAtPoint(event) {
    const svg = $("#map");
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const scale = Math.min(rect.width / MAP.width, rect.height / MAP.height);
    const left = rect.left + (rect.width - MAP.width * scale) / 2;
    const top = rect.top + (rect.height - MAP.height * scale) / 2;
    const x = (event.clientX - left) / scale;
    const y = (event.clientY - top) / scale;
    const reach = (narrowScreen.matches ? 34 : 16) / scale;

    let best = null;
    for (const t of TOWNS) {
      const distance = Math.hypot(t.x - x, t.y - y);
      if (distance > reach) continue;
      if (!best || distance < best.distance) best = { id: t.id, distance };
    }
    return best ? best.id : null;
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

  function flowRow(label, flow, est, arrow) {
    if (!flow) return `<div class="row"><span>${label}</span><strong class="muted">No cargo</strong></div>`;
    const rival = flow.share > 0.05
      ? ` · <span class="rival-tag" style="color:${flow.rival.color}">${flow.rival.name} ${Math.round(
          flow.share * 100
        )}%</span>`
      : "";
    const supply = est.starved
      ? `<em class="row-note">starved — ${est.supply.toFixed(1)}/s</em>`
      : `<em class="row-note">${Math.round(est.units)} units · ${price(est.units ? est.perRun : 0)}/run</em>`;
    return `<div class="row"><span>${label}</span><strong>${cargoIcon(flow.cargo)} ${cargoName(
      flow.cargo
    )} ${arrow} ${Game.town(flow.to).name}${rival}${supply}</strong></div>`;
  }

  function openBuildModal(fromId, toId) {
    const info = Game.buildInfo(fromId, toId);
    if (!info.ok) {
      toast(info.reason, "bad");
      return;
    }

    const tier = TIERS[info.tier];
    const outValue = info.outEst ? info.outEst.perRun : 0;
    const backValue = info.backEst ? info.backEst.perRun : 0;
    const roundTrip = info.cycle;
    const starved = (info.outEst && info.outEst.starved) || (info.backEst && info.backEst.starved);

    openModal({
      kicker: "New freight line",
      title: `${info.a.name} ↔ ${info.b.name}`,
      body: `<div class="rows">
          <div class="row"><span>Distance</span><strong>${formatKm(info.km)} km</strong></div>
          <div class="row"><span>Round trip</span><strong>${duration(roundTrip)}</strong></div>
          ${flowRow("Outbound", info.out, info.outEst, "→")}
          ${flowRow("Return", info.back, info.backEst, "←")}
          <div class="row"><span>Per round trip</span><strong>${money(outValue + backValue)}</strong></div>
          <div class="row"><span>Vehicle slots</span><strong>${info.slots}</strong></div>
          <div class="row"><span>Line survey</span><strong>${money(info.lineCost)}</strong></div>
          <div class="row"><span>First ${tier.name}</span><strong>${money(info.firstVehicle)}</strong></div>
          <div class="row"><span>Total</span><strong>${money(info.total)}</strong></div>
        </div>
        <p class="modal-note">${starved
          ? "One end of this lane has nothing to load yet — the industry there is waiting for its own inputs. Run the earlier link in the chain first."
          : "The chain decides the cargo: producers fill up, factories need inputs, and cities buy goods, food and fuel."}</p>`,
      actions: [
        { label: "Cancel", variant: "ghost" },
        {
          label: info.affordable
            ? `Open line · ${money(info.total)}`
            : `Need ${money(info.total - Game.state.cash)} more`,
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

  /* ------------------------------------------------------- line builder */

  function pickerOptions(selectedId) {
    return TOWNS.map((t) => {
      const type = cityType(t);
      return `<option value="${t.id}"${t.id === selectedId ? " selected" : ""}>${type.icon} ${t.name} — ${type.name}</option>`;
    }).join("");
  }

  function pickerPreview(fromId, toId) {
    const host = $("#picker-preview");
    const modal = $(".modal");
    const open = modal && modal.querySelector(".modal-actions .btn-primary");
    if (!host) return;

    const info = Game.buildInfo(fromId, toId);
    if (!info.ok) {
      host.innerHTML = `<p class="modal-note is-bad">${info.reason}</p>`;
      if (open) {
        open.disabled = true;
        open.textContent = "Nothing to trade";
      }
      return;
    }

    const perRun = (info.outEst ? info.outEst.perRun : 0) + (info.backEst ? info.backEst.perRun : 0);
    host.innerHTML = `<div class="rows">
        <div class="row"><span>Distance</span><strong>${formatKm(info.km)} km</strong></div>
        ${flowRow("Outbound", info.out, info.outEst, "→")}
        ${flowRow("Return", info.back, info.backEst, "←")}
        <div class="row"><span>Per round trip</span><strong>${money(perRun)}</strong></div>
        <div class="row"><span>Total cost</span><strong>${money(info.total)}</strong></div>
      </div>`;

    if (open) {
      open.disabled = !info.affordable;
      open.textContent = info.affordable
        ? `Open line · ${money(info.total)}`
        : `Need ${money(info.total - Game.state.cash)} more`;
    }
  }

  function openRoutePicker() {
    const opening = bestManualOpening();
    const first = opening ? opening.a.id : TOWNS[0].id;
    let second = opening ? opening.b.id : TOWNS[1].id;
    if (second === first) second = TOWNS.find((t) => t.id !== first).id;

    openModal({
      kicker: "New freight line",
      title: "Open a line",
      body: `<div class="picker">
          <label for="picker-from">Loads at</label>
          <select id="picker-from">${pickerOptions(first)}</select>
          <label for="picker-to">Delivers to</label>
          <select id="picker-to">${pickerOptions(second)}</select>
        </div>
        <div id="picker-preview"></div>`,
      actions: [
        { label: "Cancel" },
        {
          label: "Open line",
          variant: "primary",
          onClick: (close) => {
            const from = $("#picker-from").value;
            const to = $("#picker-to").value;
            const result = Game.buildRoute(from, to);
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
      onMount: (backdrop) => {
        const from = backdrop.querySelector("#picker-from");
        const to = backdrop.querySelector("#picker-to");
        const update = () => pickerPreview(from.value, to.value);
        from.addEventListener("change", update);
        to.addEventListener("change", update);
        pickerPreview(from.value, to.value);
      },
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
          <span style="color:var(--muted);font-weight:500">${money(tier.cost)} · ${tier.capacity} units · ${tier.speed} km/s</span>
        </div>
        <div class="route-note">Freight rate multiplier ×${multiplier.toFixed(2)} · research and shares both count.</div>
      </div>`;
  }

  function cargoLine(flow, arrow) {
    if (!flow) return '<div class="cargo-row is-empty"><span>No cargo this way</span></div>';
    const rival = flow.share > 0.05
      ? `<span class="cargo-rival" style="color:${flow.rival.color}">${Math.round(flow.share * 100)}%</span>`
      : "";
    return `<div class="cargo-row">
      <span class="cargo-name">${cargoIcon(flow.cargo)} ${cargoName(flow.cargo)}</span>
      <span class="cargo-dest">${arrow} ${Game.town(flow.to).name}</span>
      <span class="cargo-price">${price(flow.price)}<em>/u</em></span>
      ${rival}
    </div>`;
  }

  function routeCard(route) {
    const info = Game.routeInfo(route);
    if (!info) return "";
    const a = Game.town(route.a);
    const b = Game.town(route.b);
    const buy = Game.buyInfo(route.id);
    const retrofit = Game.retrofitInfo(route.id);
    const close = Game.closeInfo(route.id);
    const tier = TIERS[buy.tier];

    const grouped = new Map();
    for (const vehicle of route.vehicles) {
      grouped.set(vehicle.tier, (grouped.get(vehicle.tier) || 0) + 1);
    }
    let chips = "";
    for (const [tierIndex, count] of grouped) {
      const item = TIERS[tierIndex];
      chips += `<span class="chip" title="${item.name}"><span class="chip-icon">${item.icon}</span>${
        count > 1 ? `×${count}` : ""
      }</span>`;
    }
    for (let i = info.count; i < info.slots; i += 1) {
      chips += '<span class="chip is-empty">slot</span>';
    }

    const buyLabel = buy.full ? "Line at capacity" : `Add ${tier.name} · ${money(buy.cost)}`;
    const retrofitLabel = retrofit.needed ? `Refit ${retrofit.count} · ${money(retrofit.cost)}` : "Refit";
    const next = info.nextArrival === null ? "loading" : duration(info.nextArrival);

    return `<article class="route-card" data-route="${route.id}">
      <header>
        <div class="route-names">
          <span class="route-town">${a.name}</span>
          <span class="route-arrow">↔</span>
          <span class="route-town">${b.name}</span>
        </div>
        <div class="route-rate"><span data-rate>${perSecond(info.rate)}</span></div>
      </header>
      <div class="cargo-list">
        ${cargoLine(info.out, "→")}
        ${cargoLine(info.back, "←")}
      </div>
      <div class="route-meta">
        <span>${formatKm(info.km)} km</span>
        <span class="sep"></span>
        <span>${info.count}/${info.slots} vehicles</span>
        <span class="sep"></span>
        <span>${next === "loading" ? "loading" : `next ${next}`}</span>
      </div>
      <div class="route-vehicles">${chips}</div>
      <div class="route-actions">
        <button class="btn btn-primary btn-small" type="button" data-action="buy" data-route="${route.id}"
          ${buy.full || !buy.affordable ? "disabled" : ""}>${buyLabel}</button>
        <button class="btn btn-small" type="button" data-action="refit" data-route="${route.id}"
          ${!retrofit.needed || !retrofit.affordable ? "disabled" : ""}>${retrofitLabel}</button>
        <button class="btn btn-small btn-danger" type="button" data-action="close" data-route="${route.id}"
          title="Scrap the line for ${money(close.refund)}">✕</button>
      </div>
    </article>`;
  }

  function renderNetwork() {
    const panel = $("#panel-network");
    if (!panel) return;

    const routes = [...Game.state.routes].sort(
      (x, y) => (Game.routeInfo(y) || { rate: 0 }).rate - (Game.routeInfo(x) || { rate: 0 }).rate
    );

    if (!routes.length) {
      const opening = bestManualOpening();
      panel.innerHTML = `<div class="empty-state">
          <strong>Your company owns nothing yet</strong>
          Pick a producer on the map — a farm, mine, well or factory — then the city that wants its cargo.
          ${opening ? `A good start is <b>${opening.a.name} → ${opening.b.name}</b> for about <b>${money(
            opening.info.total
          )}</b>.` : ""}
        </div>${tierBanner()}`;
      routeRefs.clear();
      return;
    }

    panel.innerHTML =
      `<div class="section-label">${routes.length} line${routes.length === 1 ? "" : "s"} · ${perSecond(
        Game.incomePerSecond()
      )} average</div>` +
      routes.map(routeCard).join("") +
      tierBanner();

    routeRefs = new Map();
    for (const card of panel.querySelectorAll(".route-card[data-route]")) {
      const id = card.dataset.route;
      routeRefs.set(id, {
        rate: card.querySelector("[data-rate]"),
        next: card.querySelector(".route-meta"),
        buy: card.querySelector('[data-action="buy"]'),
        refit: card.querySelector('[data-action="refit"]'),
      });
    }
  }

  function bestManualOpening() {
    let best = null;
    for (let i = 0; i < TOWNS.length; i += 1) {
      for (let j = i + 1; j < TOWNS.length; j += 1) {
        if (Game.isLinked(TOWNS[i].id, TOWNS[j].id)) continue;
        const info = Game.buildInfo(TOWNS[i].id, TOWNS[j].id);
        if (!info.ok || !info.out || info.projectedRate < 0.4) continue;
        // A mine or farm needs no inputs, so its lane pays from the first run.
        const producer = Game.industryOf(info.out.from);
        const raw = producer && !producer.inputs ? 1.25 : 1;
        const value = info.projectedRate * (info.back ? 1.2 : 1) * raw;
        if (!best || value > best.value) best = { a: info.a, b: info.b, info, value };
      }
    }
    return best;
  }

  /* --------------------------------------------------------- tech panel */

  function renderTech() {
    const panel = $("#panel-tech");
    if (!panel) return;

    const cards = TECHS.map((tech) => {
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

  function officeCard(item) {
    const info = Game.officeInfo(item.id);
    const label = info.owned
      ? '<span class="tech-owned-tag">On the payroll</span>'
      : `<button class="btn btn-small btn-block ${info.affordable ? "btn-primary" : ""}" type="button"
          data-action="hire" data-office="${item.id}" ${info.affordable ? "" : "disabled"}>Hire · ${item.shares} shares</button>`;
    return `<div class="tech-card${info.owned ? " is-owned" : ""}">
      <div class="tech-icon">${item.icon}</div>
      <div class="tech-body">
        <div class="tech-title">${item.name}</div>
        <div class="tech-desc">${item.desc}</div>
        ${label}
      </div>
    </div>`;
  }

  function rivalSummary() {
    const perCompany = new Map();
    for (const rival of RIVALS) perCompany.set(rival.id, { rival, lanes: 0, share: 0 });
    for (const lane of Game.rivalLanes(999)) {
      const entry = perCompany.get(lane.rival.id);
      entry.lanes += 1;
      entry.share += lane.share;
    }
    return [...perCompany.values()]
      .sort((a, b) => b.share - a.share)
      .map(({ rival, lanes, share }) => {
        const average = lanes ? Math.round((share / lanes) * 100) : 0;
        return `<div class="rival-row">
          <span class="rival-dot" style="background:${rival.color}"></span>
          <span class="rival-name">${rival.name}</span>
          <span class="rival-share">${lanes} lane${lanes === 1 ? "" : "s"} · ${average}% avg</span>
        </div>`;
      })
      .join("");
  }

  function renderStats() {
    const panel = $("#panel-stats");
    if (!panel) return;

    const s = Game.state;
    const vehicles = s.routes.reduce((sum, route) => sum + route.vehicles.length, 0);
    const preview = Game.prestigePreview();
    const shareBonus = Math.round(s.shares * CONFIG.prestigeShareBonus * 100);
    const lost = Game.contestedValue();

    panel.innerHTML = `
      <div class="stat-grid">
        <div class="stat-box"><span class="k">Cash</span><span class="v">${money(s.cash)}</span></div>
        <div class="stat-box"><span class="k">Average</span><span class="v">${perSecond(
          Game.incomePerSecond()
        )}</span></div>
        <div class="stat-box"><span class="k">This run</span><span class="v">${money(s.totalEarned)}</span></div>
        <div class="stat-box"><span class="k">All time</span><span class="v">${money(s.lifetimeEarned)}</span></div>
        <div class="stat-box"><span class="k">Deliveries</span><span class="v">${s.stats.deliveries}</span></div>
        <div class="stat-box"><span class="k">Vehicles</span><span class="v">${vehicles}</span></div>
        <div class="stat-box"><span class="k">Shares</span><span class="v">${s.shares}</span></div>
        <div class="stat-box"><span class="k">Share bonus</span><span class="v">+${shareBonus}%</span></div>
      </div>

      <div class="section-label">Rivals</div>
      <div class="route-card" style="padding:10px 12px">
        ${rivalSummary()}
        <div class="route-note">They creep onto lanes you do not serve. Delivering pushes them back.
        ${lost > 0.5 ? `They are skimming about <b>${perSecond(lost)}</b> from your lanes.` : ""}</div>
      </div>

      <div class="section-label">The office</div>
      ${OFFICE.map(officeCard).join("")}

      <div class="prestige-box">
        <h3>Go public</h3>
        <p>Float the company to convert this run's revenue into shares. Shares are permanent, add
          +8% freight rates each, and pay for the office. Lines, cash and research reset.</p>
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
    if (networkEl) networkEl.textContent = `${s.routes.length} line${s.routes.length === 1 ? "" : "s"}`;
    const sharesEl = $("#stat-shares");
    if (sharesEl) sharesEl.textContent = `${s.shares} · +${Math.round(s.shares * CONFIG.prestigeShareBonus * 100)}%`;

    for (const [id, refs] of routeRefs) {
      const route = Game.routeById(id);
      if (!route) continue;
      const info = Game.routeInfo(route);
      if (!info) continue;
      if (refs.rate) refs.rate.textContent = perSecond(info.rate);
      if (refs.next) {
        refs.next.innerHTML = `<span>${formatKm(info.km)} km</span>
          <span class="sep"></span>
          <span>${info.count}/${info.slots} vehicles</span>
          <span class="sep"></span>
          <span>${info.nextArrival === null ? "loading" : `next ${duration(info.nextArrival)}`}</span>`;
      }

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
    renderRivals();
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

  function confirmClose(routeId) {
    const route = Game.routeById(routeId);
    if (!route) return;
    const info = Game.closeInfo(routeId);
    openModal({
      kicker: "Close line",
      title: `${Game.town(route.a).name} ↔ ${Game.town(route.b).name}`,
      body: `<p>Scrapping this line sells its ${info.count} vehicle${info.count === 1 ? "" : "s"} for
        <strong>${money(info.refund)}</strong>. The cargo it carried stays where it is.</p>`,
      actions: [
        { label: "Keep it" },
        {
          label: `Close · +${money(info.refund)}`,
          variant: "primary",
          onClick: (close) => {
            const result = Game.closeRoute(routeId);
            close();
            if (result.ok) {
              routeRefs.clear();
              renderAll();
              toast(result.message, "good");
            }
          },
        },
      ],
    });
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
          <div class="row"><span>Freight rate multiplier</span><strong>×${preview.multNow.toFixed(
            2
          )} → ×${preview.multAfter.toFixed(2)}</strong></div>
          <div class="row"><span>Resets</span><strong>Lines, cash, research</strong></div>
          <div class="row"><span>Kept</span><strong>Shares, office, all-time revenue</strong></div>
        </div>
        <p class="modal-note">Shares pay for the office, where managers run parts of the network for you.</p>`,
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
              toast(`${result.message} ×${Game.prestigeMultiplier().toFixed(2)} freight rates.`, "good");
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
      body: "<p>All lines, cash, research, shares and hired managers are deleted permanently. There is no undo.</p>",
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
      title: "Your fleet kept running",
      body: `<div class="rows">
          <div class="row"><span>Time away</span><strong>${duration(report.seconds)}</strong></div>
          <div class="row"><span>Credited</span><strong>${duration(report.capped)}</strong></div>
          <div class="row"><span>Efficiency</span><strong>${Math.round(
            (report.capped / Math.max(1, report.seconds)) * 100
          )}%</strong></div>
          <div class="row"><span>Delivered</span><strong>${money(report.earned)}</strong></div>
        </div>
        <p class="modal-note">${
          capped
            ? `Away time is capped at ${duration(CONFIG.offlineCapSeconds)}, so part of this trip is uncredited.`
            : `Away time is capped at ${duration(CONFIG.offlineCapSeconds)}.`
        }</p>`,
      actions: [{ label: "Back to work", variant: "primary" }],
    });
  }

  function flushArrivals() {
    const list = Game.consumeArrivals();
    if (!list.length) return;
    const best = list.reduce((top, item) => (!top || item.amount > top.amount ? item : top), null);
    if (!best) return;
    toast(
      `${cargoIcon(best.cargo)} ${best.units} ${cargoName(best.cargo)} to ${Game.town(best.cityId).name} · +${money(
        best.amount
      )}`,
      "good"
    );
    routeRefs.clear();
    if (activeTab === "network") renderNetwork();
    syncNumbers();
  }

  /* -------------------------------------------------------------- wiring */

  function wire() {
    $("#map").addEventListener("click", (event) => {
      const townNode = event.target.closest(".town");
      const townId = townNode ? townNode.dataset.town : townAtPoint(event);
      if (townId) selectTown(townId);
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
      else if (button.dataset.action === "close") confirmClose(routeId);
    });

    $("#panel-tech").addEventListener("click", (event) => {
      const button = event.target.closest('[data-action="research"]');
      if (!button) return;
      handleResult(Game.buyTech(button.dataset.tech));
    });

    $("#panel-stats").addEventListener("click", (event) => {
      const hire = event.target.closest('[data-action="hire"]');
      if (hire) {
        handleResult(Game.buyOffice(hire.dataset.office));
        renderStats();
        return;
      }
      if (event.target.closest("#ledger-prestige")) confirmPrestige();
    });

    // Guarded so an index.html cached from before the picker existed still boots.
    const newLine = $("#btn-new-line");
    if (newLine) newLine.addEventListener("click", () => openRoutePicker());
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
      arrivalClock += dt;
      if (arrivalClock >= 1.5) {
        arrivalClock = 0;
        flushArrivals();
      }

      // The ledger holds live numbers, so redraw it now and then while it is open.
      liveClock += dt;
      if (activeTab === "stats" && liveClock >= 2) {
        liveClock = 0;
        const panel = $("#panel-stats");
        const scroll = panel ? panel.scrollTop : 0;
        renderStats();
        if (panel) panel.scrollTop = scroll;
        syncNumbers();
      }

      rivalClock += dt;
      if (rivalClock >= 12) {
        rivalClock = 0;
        renderRivals();
      }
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
