/* Freight Baron — rendering, map and interaction. */
(function (global) {
  "use strict";

  const { MAP, project, TOWNS, CARGO, INDUSTRIES, TIERS, TECHS, RIVALS, OFFICE, MILESTONES, CONFIG } =
    global.FB_DATA;
  const Game = global.Game;

  const $ = (selector) => document.querySelector(selector);
  // Every figure on screen comes from one formatter, so cash, prices and rates agree.
  const { money, price, perSecond, formatKm, duration, waitWords } = global.FB_FORMAT;
  const Dock = global.FB_DOCK;

  // Port codes, the way a port paints them on a container. Display only: no save or
  // game data knows about them.
  const PORT_CODES = {
    rotterdam: "NLRTM",
    moscow: "RUMOW",
    "new-york": "USNYC",
    chicago: "USCHI",
    "los-angeles": "USLAX",
    "sao-paulo": "BRSAO",
    santiago: "CLSCL",
    lagos: "NGLOS",
    nairobi: "KENBO",
    johannesburg: "ZAJNB",
    dubai: "AEDXB",
    singapore: "SGSIN",
    shanghai: "CNSHA",
    tokyo: "JPTYO",
    perth: "AUPER",
    sydney: "AUSYD",
    istanbul: "TRIST",
    cairo: "EGCAI",
    mumbai: "INBOM",
    "hong-kong": "HKHKG",
    seoul: "KRSEL",
    jakarta: "IDJKT",
    auckland: "NZAKL",
    vancouver: "CAVAN",
    "mexico-city": "MXMEX",
    houston: "USHOU",
    lima: "PELIM",
    "buenos-aires": "ARBUE",
  };
  const narrowScreen = global.matchMedia
    ? global.matchMedia("(max-width: 900px)")
    : { matches: false };

  let selectedTown = null;
  let activeTab = "network";
  let tickedAt = 0;
  let routeRefs = new Map();
  let techRefs = [];
  // The order the panel is showing. Buying keeps it, so a card never moves
  // under the thumb that just tapped it; opening the tab re-sorts by rate.
  let networkOrder = [];
  let cardClock = 0;
  const visibleRoutes = new Set();
  const observeAll = !("IntersectionObserver" in global);
  let cardObserver = null;
  let arrivalClock = 0;
  let liveClock = 0;
  let rivalClock = 0;
  let subsidySignature = null;
  let arrivalToastAt = 0;
  let nudgeChecked = false;
  let mapView = { x: 0, y: 0, w: MAP.width, h: MAP.height };
  let mapZoom = 1;
  // A long press names a city without selecting it. `peeked` marks the press that
  // is ending as a peek, so the click its release may still fire is not a tap;
  // `peekGuardUntil` bounds that to that one click, because a long press does not
  // always release a click and a guard left standing would eat the next tap.
  let peeked = false;
  let peekGuardUntil = 0;
  const PEEK_CLICK_GRACE = 400;
  // The name read out on a long press fades back to the normal hint after two
  // seconds. The timer is tracked so the next press can cancel it instead of
  // letting it repaint the hint behind the player's back.
  let peekHintTimer = 0;

  /* --------------------------------------------------------- formatting */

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

  function portCode(id) {
    if (PORT_CODES[id]) return PORT_CODES[id];
    const town = Game.town(id);
    return (town ? town.name : id).replace(/[^a-z]/gi, "").slice(0, 4).toUpperCase();
  }

  // LINE 03: the docket number, taken from the route's own id so it never changes.
  function lineNumber(route) {
    const digits = String(route.id).replace(/\D/g, "");
    return digits ? digits.padStart(2, "0") : "01";
  }

  /* -------------------------------------------------------------- toasts */

  // One banner at a time, in the order the messages arrive. A stack of banners would
  // push the newest one down the chart and show the header through the older, fading
  // one, so the rest wait in a queue: two milestones unlocked in one tick both get read.
  const toastQueue = [];
  let toastBusy = false;

  function toast(message, kind) {
    if (!message) return;
    toastQueue.push({ message, kind });
    showNextToast();
  }

  function showNextToast() {
    if (toastBusy) return;
    const host = $("#toasts");
    const next = toastQueue.shift();
    if (!host || !next) return;
    toastBusy = true;

    host.querySelectorAll(".toast").forEach((old) => old.remove());
    const node = document.createElement("div");
    node.className = `toast${next.kind === "bad" ? " is-bad" : next.kind === "good" ? " is-good" : ""}`;
    node.textContent = next.message;
    host.appendChild(node);

    // A message with others behind it holds for less, so a burst still reads quickly.
    const hold = toastQueue.length ? 1400 : 2400;
    setTimeout(() => {
      node.style.transition = "opacity .25s, transform .25s";
      node.style.opacity = "0";
      node.style.transform = "translateY(-6px)";
      setTimeout(() => {
        node.remove();
        toastBusy = false;
        showNextToast();
      }, 260);
    }, hold);
  }

  /* -------------------------------------------------------------- modals */

  // `onClose` runs however the dialog goes away — a button, the backdrop or Escape — so a
  // "do not show this again" answer is recorded no matter how the player leaves it.
  let modalOnClose = null;

  function openModal({ kicker, title, body, actions, onMount, onClose }) {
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
    modalOnClose = onClose || null;
    if (onMount) onMount(backdrop);
    const primary = actionHost.querySelector(".btn-primary") || actionHost.querySelector(".btn");
    if (primary) primary.focus();
    return backdrop;
  }

  function closeModal() {
    const onClose = modalOnClose;
    modalOnClose = null;
    const root = $("#modal-root");
    if (root) root.innerHTML = "";
    if (onClose) onClose();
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
    return Game.state.routes.filter((route) => Game.stopsOf(route).includes(townId)).length;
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

  function renderSubsidy() {
    const layer = $("#map-contract");
    if (!layer) return;
    const sub = Game.subsidyInfo();
    if (!sub) {
      layer.innerHTML = "";
      return;
    }
    const { d } = curvePath(sub.a, sub.b);
    layer.innerHTML = `<path class="subsidy-hit" d="${d}" data-subsidy="${sub.from}|${sub.to}"></path>
      <path class="subsidy-line" d="${d}"></path>
      <circle class="subsidy-ring" cx="${sub.a.x.toFixed(1)}" cy="${sub.a.y.toFixed(1)}" r="15"></circle>
      <circle class="subsidy-ring" cx="${sub.b.x.toFixed(1)}" cy="${sub.b.y.toFixed(1)}" r="15"></circle>`;
  }

  function townMarkup(t) {
    const type = cityType(t);
    const links = townLinks(t.id);
    const selected = selectedTown === t.id;
    const growth = Game.growthOf(t.id);
    // A developed city is drawn a little larger, the way a town spreads in TTD.
    const reach = 1 + growth * 0.45;
    const iconY = (-(23 + growth * 8)).toFixed(1);
    return `<g class="town${selected ? " is-selected" : ""}${growth > 0.02 ? " is-grown" : ""}" data-town="${t.id}"
        transform="translate(${t.x.toFixed(1)} ${t.y.toFixed(1)})" tabindex="0" role="button"
        aria-label="${t.name}, ${type.name}, ${links} link${links === 1 ? "" : "s"}, market +${Math.round(
          growth * 100
        )}%">
      <circle class="town-select-ring" r="13"></circle>
      <circle class="town-halo" r="${(17 * reach).toFixed(1)}"></circle>
      <circle class="town-dot" r="${(6.5 * reach).toFixed(1)}"></circle>
      <text class="town-icon" y="${iconY}">${type.icon}</text>
    </g>`;
  }

  // Names live in their own layer so no marker can paint over a label.
  function townLabelMarkup(t) {
    const type = cityType(t);
    const links = townLinks(t.id);
    const selected = selectedTown === t.id;
    const anchor = t.labelAnchor || "middle";
    const dx = t.labelDx || 0;
    const dy = t.labelDy || 0;
    // Phone markers are drawn bigger, so their names sit further down.
    const gap = narrowScreen.matches ? 42 : 32;
    const sub = `${type.name}${links ? ` · ${links} link${links === 1 ? "" : "s"}` : ""}`;
    return `<g class="town-label-group${selected ? " is-selected" : ""}${t.major ? " is-major" : ""}"
        data-town="${t.id}" transform="translate(${t.x.toFixed(1)} ${t.y.toFixed(1)})">
      <text class="town-label" x="${dx}" y="${gap + dy}" text-anchor="${anchor}">${t.name}</text>
      <text class="town-sub" x="${dx}" y="${gap + 13 + dy}" text-anchor="${anchor}">${sub}</text>
    </g>`;
  }

  // A phone cannot hold every name. Keep the selected city, then the biggest
  // markets, and drop any name that would land on another name or a city
  // marker. A name that would sit on an industry icon wins: the icon steps
  // aside, because the name is the thing you need to read. Whatever is left
  // unlabelled is named in the map hint when you tap it.
  function resolveLabels() {
    const layer = $("#map-labels");
    if (!layer) return;
    const groups = [...layer.querySelectorAll("[data-town]")];
    const icons = [...document.querySelectorAll("#map-towns .town-icon")];
    if (!narrowScreen.matches) {
      for (const group of groups) group.classList.remove("is-collided", "is-above");
      for (const icon of icons) icon.style.display = "";
      return;
    }

    const dots = [...document.querySelectorAll("#map-towns .town[data-town]")].map((group) => ({
      id: group.dataset.town,
      box: group.querySelector(".town-dot").getBoundingClientRect(),
    }));
    const iconBoxes = icons.map((node) => node.getBoundingClientRect());
    const placed = [];
    const hits = (a, b) =>
      a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
    // The painted halo around a name is wider than its layout box.
    const halo = (box) => ({ left: box.left - 2, right: box.right + 2, top: box.top - 2, bottom: box.bottom + 2 });
    const blocked = (box, cityId) => {
      const near = halo(box);
      return (
        dots.some((dot) => dot.id !== cityId && hits(near, dot.box)) ||
        placed.some((other) => hits(near, other))
      );
    };

    const ranked = groups.sort((a, b) => {
      const selectedA = a.dataset.town === selectedTown ? 1 : 0;
      const selectedB = b.dataset.town === selectedTown ? 1 : 0;
      if (selectedA !== selectedB) return selectedB - selectedA;
      return (Game.town(b.dataset.town).value || 0) - (Game.town(a.dataset.town).value || 0);
    });

    for (const group of ranked) {
      group.classList.remove("is-collided", "is-above");
      const text = group.querySelector(".town-label");
      if (!text) continue;
      let box = text.getBoundingClientRect();
      if (!box.width) continue;

      const selected = group.dataset.town === selectedTown;
      // Below the marker first; a crowded continent gets the name above it.
      if (!selected && blocked(box, group.dataset.town)) {
        group.classList.add("is-above");
        box = text.getBoundingClientRect();
        if (blocked(box, group.dataset.town)) {
          group.classList.remove("is-above");
          group.classList.add("is-collided");
          continue;
        }
      }

      placed.push(box);
      iconBoxes.forEach((iconBox, index) => {
        if (hits(halo(box), iconBox)) icons[index].style.display = "none";
      });
    }
  }

  function renderMap() {
    applyMapView();
    const routesLayer = $("#map-routes");
    const townsLayer = $("#map-towns");
    if (!routesLayer || !townsLayer) return;

    let markup = "";
    for (const route of Game.state.routes) {
      const stops = Game.stopsOf(route);
      if (stops.length < 2) continue;
      const tierIndex = route.vehicles.reduce((best, v) => Math.max(best, v.tier), 0);
      const tier = TIERS[tierIndex] || TIERS[0];

      // A loop is drawn leg by leg, so every stop appears and the last leg closes it.
      const legs = stops.length === 2 ? [[0, 1]] : stops.map((_, index) => [index, (index + 1) % stops.length]);
      legs.forEach(([from, to], legIndex) => {
        const a = Game.town(stops[from]);
        const b = Game.town(stops[to]);
        if (!a || !b) return;

        const { d, length } = curvePath(a, b);
        const dur = Math.min(9, Math.max(2.2, length / 150));

        markup += `<path class="route-casing" d="${d}"></path>`;
        markup += `<path class="route-line" d="${d}" stroke="${tier.color}"></path>`;

        const markers = legIndex === 0 ? Math.min(3, route.vehicles.length) : 0;
        if (markers) {
          markup += '<g class="vehicle-dots">';
          for (let i = 0; i < markers; i += 1) {
            const begin = -(dur / markers) * i;
            markup += `<circle r="3.2" fill="${tier.color}" opacity="0.95">
              <animateMotion dur="${dur}s" begin="${begin}s" repeatCount="indefinite" path="${d}"></animateMotion>
            </circle>`;
          }
          markup += "</g>";
        }
      });
    }

    routesLayer.innerHTML = markup;
    townsLayer.innerHTML = TOWNS.map(townMarkup).join("");
    const labelsLayer = $("#map-labels");
    if (labelsLayer) labelsLayer.innerHTML = TOWNS.map(townLabelMarkup).join("");
    resolveLabels();
  }

  // Drops the peek readout and any timer still waiting to restore the hint.
  function clearPeekHint() {
    if (peekHintTimer) global.clearTimeout(peekHintTimer);
    peekHintTimer = 0;
    const hint = $("#map-hint");
    if (hint) hint.classList.remove("is-peek");
  }

  function setHint() {
    const hint = $("#map-hint");
    if (!hint) return;

    const verb = narrowScreen.matches ? "Tap" : "Click";
    if (selectedTown) {
      const t = Game.town(selectedTown);
      hint.innerHTML = narrowScreen.matches
        ? `<strong>${t.name}</strong> → tap another port.`
        : `<strong>${t.name}</strong> selected — click another port for a line.`;
      hint.classList.add("is-armed");
    } else if (Game.state.routes.length === 0) {
      hint.innerHTML = `${verb} a port, or use + Line.`;
      hint.classList.remove("is-armed");
    } else {
      hint.innerHTML = `${verb} a port to start a line.`;
      hint.classList.remove("is-armed");
    }

    paintCounts();
  }

  function mapHit(event) {
    const svg = $("#map");
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const view = mapView;
    const scale = Math.min(rect.width / view.w, rect.height / view.h);
    return {
      x: view.x + (event.clientX - (rect.left + (rect.width - view.w * scale) / 2)) / scale,
      y: view.y + (event.clientY - (rect.top + (rect.height - view.h * scale) / 2)) / scale,
      scale,
    };
  }

  // Zoom changes only the viewBox and this offset: every other bit of map maths
  // still speaks map units, so snap distances stay in screen pixels.
  function applyMapView() {
    const svg = $("#map");
    if (!svg) return;
    const w = MAP.width / mapZoom;
    const h = MAP.height / mapZoom;
    const focus = mapZoom > 1 && selectedTown ? Game.town(selectedTown) : null;
    const cx = focus ? focus.x : MAP.width / 2;
    const cy = focus ? focus.y : MAP.height / 2;
    const x = Math.min(Math.max(cx - w / 2, 0), MAP.width - w);
    const y = Math.min(Math.max(cy - h / 2, 0), MAP.height - h);
    mapView = { x, y, w, h };
    svg.setAttribute("viewBox", `${x.toFixed(1)} ${y.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)}`);
    const button = $("#btn-zoom");
    if (button) {
      const zoomed = mapZoom > 1;
      button.setAttribute("aria-pressed", String(zoomed));
      button.textContent = zoomed ? "−" : "⤢";
      button.title = zoomed ? "Back to the whole map" : "Zoom in on the selected city";
    }
  }

  /* --------------------------------------------------------- map fold */

  // On a phone the world costs the top third of the screen. One tap folds it away so
  // the line list gets that space; the figures and the goal bar above it never move.
  const MAP_FOLD_KEY = "fb.mapFolded";
  let mapFolded = false;

  function storedMapFold() {
    try {
      return global.localStorage.getItem(MAP_FOLD_KEY) === "1";
    } catch (error) {
      return false;
    }
  }

  function setMapFolded(folded, remember) {
    mapFolded = !!folded;
    const chart = $(".chart");
    if (chart) chart.classList.toggle("is-folded", mapFolded);
    const button = $("#btn-chart-fold");
    if (button) {
      button.setAttribute("aria-expanded", String(!mapFolded));
      button.textContent = mapFolded ? "▸" : "▾";
      button.setAttribute("aria-label", mapFolded ? "Show the world chart" : "Hide the world chart");
      button.title = mapFolded ? "Show the chart" : "Hide the chart";
    }
    // Labels are placed from real rectangles, so the map is redrawn when it returns.
    const towns = $("#map-towns");
    if (!mapFolded && towns && towns.childElementCount) renderMap();
    if (remember) {
      try {
        global.localStorage.setItem(MAP_FOLD_KEY, mapFolded ? "1" : "0");
      } catch (error) {
        /* a preference, never load-bearing */
      }
    }
  }

  // Every city within a thumb's reach of the tap, nearest first. Distances are
  // screen pixels — a phone thumb reaches about 32px, a mouse 26px.
  function townsAtPoint(event) {
    const hit = mapHit(event);
    if (!hit) return [];
    const reach = narrowScreen.matches ? 32 : 26;
    const found = [];
    for (const t of TOWNS) {
      const distance = Math.hypot(t.x - hit.x, t.y - hit.y) * hit.scale;
      if (distance <= reach) found.push({ id: t.id, distance });
    }
    return found.sort((a, b) => a.distance - b.distance);
  }

  // Two dots a thumb apart: let the player say which one they meant.
  // Hold a city to read its name and industry without selecting it: exploring
  // the map should not change the panel under your thumb.
  function peekTown(at) {
    const near = townsAtPoint(at);
    if (!near.length || near[0].distance > 32) return false;
    const town = Game.town(near[0].id);
    if (!town) return false;
    const type = cityType(town);
    const links = townLinks(town.id);
    const hint = $("#map-hint");
    clearPeekHint();
    if (hint) {
      hint.classList.add("is-peek");
      hint.innerHTML = `<strong>${town.name}</strong> · ${type.icon} ${type.name} · ${links} link${
        links === 1 ? "" : "s"
      } · market +${Math.round(Game.growthOf(town.id) * 100)}%`;
    }
    peekHintTimer = global.setTimeout(() => {
      clearPeekHint();
      setHint();
    }, 2000);
    return true;
  }

  // A save lives in this browser's storage; say so once, before it costs somebody a run.
  function nudgeSaveBackup() {
    if (nudgeChecked || Game.state.routes.length < 10) return;
    nudgeChecked = true;
    try {
      if (global.localStorage.getItem("fb.backupNudged")) return;
      global.localStorage.setItem("fb.backupNudged", "1");
    } catch (error) {
      return;
    }
    toast("Save lives only on this device · Ledger → Export save keeps a backup");
  }

  function closeChooser() {
    const bar = $("#town-chooser");
    if (!bar) return false;
    bar.remove();
    return true;
  }

  // An inline strip over the map, not a sheet: you still see the dots you are
  // choosing between. One row, scrollable sideways when five cities are in reach.
  function openTownChooser(candidates) {
    closeChooser();
    const host = $(".chart-body");
    if (!host) return;
    const rows = candidates
      .slice(0, 5)
      .map((candidate) => {
        const t = Game.town(candidate.id);
        const type = cityType(t);
        const links = townLinks(t.id);
        return `<button class="btn town-choice" type="button" data-choice="${t.id}">
          <span>${type.icon} ${t.name}</span>
          <em>${type.name} · ${links} link${links === 1 ? "" : "s"}</em>
        </button>`;
      })
      .join("");

    const bar = document.createElement("div");
    bar.id = "town-chooser";
    bar.className = "choice-bar";
    bar.setAttribute("role", "dialog");
    bar.setAttribute("aria-label", "Which city did you mean?");
    bar.innerHTML = `<div class="choice-bar-head">
        <p class="choice-bar-title">Which one did you mean?</p>
        <button class="choice-bar-close" type="button" data-choice-cancel aria-label="Cancel">✕</button>
      </div>
      <div class="choice-list">${rows}</div>`;
    host.appendChild(bar);

    const first = bar.querySelector("[data-choice]");
    if (first) first.focus({ preventScroll: true });
    bar.addEventListener("click", (event) => {
      const choice = event.target.closest("[data-choice]");
      if (choice) {
        closeChooser();
        selectTown(choice.dataset.choice);
        return;
      }
      if (event.target.closest("[data-choice-cancel]")) closeChooser();
    });
  }

  function selectTown(townId) {
    haptic(8);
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

  function flowRow(label, flow, est, arrow, rate) {
    if (!flow) return `<div class="row"><span>${label}</span><strong class="muted">No cargo</strong></div>`;
    const rival = flow.share > 0.05
      ? ` · <span class="rival-tag" style="color:${flow.rival.color}">${flow.rival.name} ${Math.round(
          flow.share * 100
        )}%</span>`
      : "";
    const supply = est.starved
      ? `<em class="row-note">starved — ${est.supply.toFixed(1)}/s</em>`
      : `<em class="row-note">${Math.round(est.units)} units · ${price(est.units ? est.perRun : 0)}/run</em>`;
    const per = rate > 0 ? ` <em class="row-note">· ${perSecond(rate)}</em>` : "";
    return `<div class="row row-stack"><span>${label}</span><strong>${cargoIcon(flow.cargo)} ${cargoName(
      flow.cargo
    )} ${arrow} ${Game.town(flow.to).name}${rival}${supply}${per}</strong></div>`;
  }

  function openBuildModal(fromId, toId) {
    const info = Game.buildInfo(fromId, toId);
    if (!info.ok) {
      toast(info.reason, "bad");
      return;
    }

    const suggestion = Game.stopSuggestion(fromId, toId);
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
          <div class="row row-stack"><span>Markets</span><strong>${info.a.name} +${Math.round(
            Game.growthOf(info.a.id) * 100
          )}% · ${info.b.name} +${Math.round(Game.growthOf(info.b.id) * 100)}%</strong></div>
          <div class="row"><span>Round trip</span><strong>${duration(roundTrip)}</strong></div>
          ${flowRow("Outbound", info.out, info.outEst, "→", roundTrip > 0 ? outValue / roundTrip : 0)}
          ${flowRow("Return", info.back, info.backEst, "←", roundTrip > 0 ? backValue / roundTrip : 0)}
          <div class="row"><span>Per round trip</span><strong>${money(outValue + backValue)}</strong></div>
          ${suggestionRows(suggestion)}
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
            if (result.ok) close();
            handleResult(result);
          },
        },
      ],
    });
  }

  /* ------------------------------------------------------- line builder */

  // Any city can load a line now: freight if it makes something, passengers if not.
  function pickerOptions(selectedId) {
    return TOWNS.map((t) => {
        const type = cityType(t);
        return `<option value="${t.id}"${t.id === selectedId ? " selected" : ""}>${type.icon} ${t.name} — ${type.name}</option>`;
      })
      .join("");
  }

  function pickerPreview(host, open, fromId, toId) {
    const info = Game.buildInfo(fromId, toId);
    if (!info.ok) {
      host.innerHTML = `<p class="modal-note">${info.reason}</p>`;
      open.disabled = true;
      open.textContent = "Nothing to trade";
      return;
    }

    const outValue = info.outEst ? info.outEst.perRun : 0;
    const backValue = info.backEst ? info.backEst.perRun : 0;
    const perRun = outValue + backValue;
    const suggestion = Game.stopSuggestion(fromId, toId);
    host.innerHTML = `<div class="rows">
        <div class="row"><span>Distance</span><strong>${formatKm(info.km)} km</strong></div>
        ${flowRow("Outbound", info.out, info.outEst, "→", info.cycle > 0 ? outValue / info.cycle : 0)}
        ${flowRow("Return", info.back, info.backEst, "←", info.cycle > 0 ? backValue / info.cycle : 0)}
        <div class="row"><span>Per round trip</span><strong>${money(perRun)}</strong></div>
        ${suggestionRows(suggestion)}
        <div class="row"><span>Total cost</span><strong>${money(info.total)}</strong></div>
      </div>`;

    open.disabled = !info.affordable;
    open.textContent = info.affordable
      ? `Open line · ${money(info.total)}`
      : `Need ${money(info.total - Game.state.cash)} more`;
  }

  function openRoutePicker() {
    const opening = bestManualOpening();
    const first = opening ? opening.a.id : TOWNS[0].id;
    const second = opening ? opening.b.id : TOWNS[1].id;

    openModal({
      kicker: "New freight line",
      title: "Open a line",
      body: `<div class="picker">
          <label for="picker-from">Loads at</label>
          <select id="picker-from" aria-label="Loading city">${pickerOptions(first)}</select>
          <label for="picker-to">Delivers to</label>
          <select id="picker-to" aria-label="Destination city">${pickerOptions(second)}</select>
        </div>
        <div id="picker-preview"></div>`,
      actions: [
        { label: "Cancel" },
        {
          label: "Open line",
          variant: "primary",
          onClick: (close) => {
            const result = Game.buildRoute($("#picker-from").value, $("#picker-to").value);
            if (result.ok) close();
            handleResult(result);
          },
        },
      ],
      onMount: (backdrop) => {
        const from = backdrop.querySelector("#picker-from");
        const to = backdrop.querySelector("#picker-to");
        const host = backdrop.querySelector("#picker-preview");
        const open = backdrop.querySelector(".modal-actions .btn-primary");
        const update = () => pickerPreview(host, open, from.value, to.value);
        from.addEventListener("change", update);
        to.addEventListener("change", update);
        update();
      },
    });
  }

  /* ------------------------------------------------------ network panel */

  // The fleet in service, printed as its own docket at the foot of the board.
  function fleetDocket() {
    const tier = TIERS[Game.bestTierIndex()];
    const multiplier = Game.globalMultiplier();
    return `<article class="docket is-quiet">
      <div class="docket-strip">
        <span class="line-no">FLEET</span>
        <span class="line-ports">${tier.capacity} units · ${tier.speed} km/s</span>
        <span class="stamp is-muted">×${multiplier.toFixed(2)}</span>
      </div>
      <div class="docket-main">
        <h3 class="line-name">${tier.icon} ${tier.name}</h3>
        <div class="line-fig">${money(tier.cost)}</div>
      </div>
      <p class="line-specs">Best class you can buy · research and shares raise the rate</p>
    </article>`;
  }

  function cargoLine(flow, arrow) {
    if (!flow) return '<div class="cargo-row is-empty"><span class="cargo-name">No cargo this way</span></div>';
    const rival = flow.share > 0.05
      ? `<span class="cargo-rival" style="color:${flow.rival.color}">${Math.round(flow.share * 100)}%</span>`
      : "";
    return `<div class="cargo-row">
      <span class="cargo-name">${cargoIcon(flow.cargo)} ${cargoName(flow.cargo)}</span>
      <span class="cargo-dest">${arrow} ${Game.town(flow.to).name}</span>
      ${rival}
      <span class="cargo-price">${price(flow.price)}<em>/u</em></span>
    </div>`;
  }

  // What the suggestion actually measures: one more load per cycle for one vehicle, and a
  // survey the extra has to earn back. The row names the survey instead of hiding it.
  function suggestionRows(suggestion) {
    if (!suggestion) return "";
    const payback = suggestion.payback > 86400 ? "over a day" : duration(suggestion.payback);
    return `<div class="row"><span>Then add a stop</span><strong>${suggestion.city.name}</strong></div>
        <div class="row"><span>Extra, one vehicle</span><strong>+${perSecond(suggestion.extra)}</strong></div>
        <div class="row"><span>Survey ${money(suggestion.fee)}</span><strong>paid back in ${payback}</strong></div>`;
  }

  // The label is the plan: Game.fillInfo prices it, fillRoute buys exactly it.
  function fillLabel(fill) {
    return fill.count > 1 ? `Fill ×${fill.count}` : "Fill";
  }

  function mapSummary() {
    const lines = Game.state.routes.length;
    return `${TOWNS.length} ports · ${lines} line${lines === 1 ? "" : "s"}`;
  }

  // Single writer for the counts line in the chart header.
  let summaryText = "";
  function paintCounts() {
    const text = mapSummary();
    if (text === summaryText) return;
    summaryText = text;
    const node = $("#map-stats");
    if (node) node.textContent = text;
    paintGoal();
  }

  // The next permanent bonus sits on the paper ticket under every tab, so a player
  // never has to hunt for what to do next. Only rewritten when the goal changes.
  let goalText = "";
  function paintGoal() {
    const node = $("#goal-text");
    if (!node) return;
    const goal = Game.nextMilestone();
    const text = goal
      ? `${goal.desc} <b>+${Math.round(goal.bonus * 100)}%</b>`
      : `Every bonus earned · <b>+${Math.round((Game.milestoneMultiplier() - 1) * 100)}%</b>`;
    if (text === goalText) return;
    goalText = text;
    node.innerHTML = text;
  }

  function ratingWord(cityId) {
    const rating = Game.stationRating(cityId, Game.state.playtime);
    if (rating >= 0.9) return "well served";
    if (rating >= 0.7) return "steady";
    if (rating >= 0.55) return "thin";
    return "neglected";
  }

  // The stop list is the order. Each row says what that stop loads, where it goes, and
  // how well the place is being served; the buttons edit the loop in place.
  // What Add would charge and gain, written from the Add button's own pricing call.
  function stopAddNote(info) {
    if (!info) return "";
    if (!info.ok) return `<span class="stop-add-bad">${info.reason}</span>`;

    const extra = info.projectedRate - info.currentRate;
    if (extra > 0) {
      const payback = info.fee / extra;
      return `Survey ${money(info.fee)} · +${perSecond(extra)} · pays back in ${
        payback > 86400 ? "over a day" : duration(payback)
      }`;
    }
    if (extra < 0) {
      return `Survey ${money(info.fee)} · -${perSecond(-extra)} · slower than leaving it out`;
    }
    return `Survey ${money(info.fee)} · no change in rate`;
  }

  // The price rides on the button, so growing cash only has to re-check it, not reprice it.
  function setStopFee(button, info) {
    if (!button) return;
    button.dataset.fee = info && info.ok ? info.fee : "";
    syncStopFee(button);
  }

  function syncStopFee(button) {
    if (button) {
      button.disabled = !button.dataset.fee || Game.state.cash < Number(button.dataset.fee);
    }
  }

  function stopList(route, info) {
    const stops = Game.stopsOf(route);
    const rows = stops.map((cityId, index) => {
      const station = Game.town(cityId);
      const pick = Game.nextLoad(route, index);
      const leg = info.legs[index];
      const cargo = pick
        ? `${cargoIcon(pick.cargo)} ${cargoName(pick.cargo)} → ${Game.town(stops[pick.toIndex]).name}`
        : "nothing to load";
      const rating = Game.stationRating(cityId, Game.state.playtime).toFixed(2);
      // What is on the dock right now, so a waiting vehicle has a visible reason.
      const waiting = Game.dockStock(cityId, pick ? pick.cargo : null);
      const dock = waiting > 0 ? `${waiting} waiting` : "dock empty";
      return `<li class="stop" data-testid="stop-row">
        <span class="stop-no">${index + 1}</span>
        <span class="stop-city">${station.name}<span class="stop-code">${portCode(cityId)}</span></span>
        <span class="stop-btns">
          <button class="btn stop-btn" type="button" data-action="stop-up" data-route="${route.id}"
            data-index="${index}" aria-label="Move ${station.name} earlier" ${index === 0 ? "disabled" : ""}>↑</button>
          <button class="btn stop-btn" type="button" data-action="stop-down" data-route="${route.id}"
            data-index="${index}" aria-label="Move ${station.name} later" ${index === stops.length - 1 ? "disabled" : ""}>↓</button>
          <button class="btn btn-kill stop-btn" type="button" data-action="stop-remove" data-route="${route.id}"
            data-index="${index}" aria-label="Remove ${station.name}" ${stops.length <= 2 ? "disabled" : ""}>✕</button>
        </span>
        <span class="stop-detail" title="Station rating ${rating}">${cargo} · ${dock} · ${perSecond(
          leg ? leg.rate : 0
        )}</span>
      </li>`;
    });

    const full = stops.length >= CONFIG.maxStops;
    const nextCity = TOWNS.find((city) => !stops.includes(city.id));
    const price = full || !nextCity ? null : Game.addStopInfo(route.id, nextCity.id, stops.length);
    const options = TOWNS.filter((city) => !stops.includes(city.id))
      .map((city) => `<option value="${city.id}">${city.name}</option>`)
      .join("");

    return `<div class="stops">
      <ol class="stop-list">${rows.join("")}</ol>
      <div class="stop-add">
        <select class="stop-select" aria-label="Add a stop" id="stop-add-${route.id}" data-stop-select="${route.id}" ${full ? "disabled" : ""}>
          ${full ? '<option value="">Five stops is the limit</option>' : options}
        </select>
        <button class="btn" type="button" data-action="stop-add" data-route="${route.id}"
          data-fee="${price ? price.fee : ""}">Add</button>
      </div>
      <p class="stop-note" data-stop-note="${route.id}">${price ? stopAddNote(price) : ""}</p>
    </div>`;
  }

  // The three facts the board needs at a glance, in the same order on every line.
  function specsMarkup(route, info) {
    const units = route.vehicles.reduce((sum, vehicle) => {
      const tier = TIERS[vehicle.tier];
      return sum + (tier ? tier.capacity : 0);
    }, 0);
    const next = info.nextArrival === null ? "loading" : `next ${duration(info.nextArrival)}`;
    return `${formatKm(info.km)} km · ${info.count} vehicle${info.count === 1 ? "" : "s"} · ${units} units · ${next}`;
  }

  function routeCard(route) {
    const info = Game.routeInfo(route);
    if (!info) return "";
    const stops = Game.stopsOf(route);
    const loop = stops.length > 2;
    const a = Game.town(stops[0]);
    const b = Game.town(stops[1]);
    const buy = Game.buyInfo(route.id);
    const fill = Game.fillInfo(route.id);
    const retrofit = Game.retrofitInfo(route.id);
    const close = Game.closeInfo(route.id);
    const tier = TIERS[buy.tier];
    const running = route.vehicles.length > 0;

    const grouped = new Map();
    for (const vehicle of route.vehicles) {
      grouped.set(vehicle.tier, (grouped.get(vehicle.tier) || 0) + 1);
    }
    let chips = "";
    for (const [tierIndex, count] of grouped) {
      const item = TIERS[tierIndex];
      if (!item) continue;
      chips += `<span class="chip" title="${item.name}">${item.icon}${count > 1 ? ` ×${count}` : ""}</span>`;
    }
    const hints = Game.routeHints(route);
    const boostLeft = route.boostUntil ? Math.max(0, route.boostUntil - Game.state.playtime) : 0;
    const retrofitLabel = retrofit.needed ? `Refit ${retrofit.count} · ${money(retrofit.cost)}` : "Refit";

    return `<article class="docket ${running ? "is-cleared" : "is-idle"}" data-route="${route.id}">
      <div class="docket-strip">
        <span class="line-no">Line ${lineNumber(route)}</span>
        <span class="line-ports">${portCode(a.id)}${loop ? ` +${stops.length - 1}` : ` → ${portCode(b.id)}`}</span>
        <span class="stamp ${running ? "is-cleared" : "is-muted"}">${running ? "Running" : "Idle"}</span>
      </div>
      <div class="docket-main">
        <h3 class="line-name">${a.name}<span class="line-sep">${loop ? "⟳" : "↔"}</span>${
      loop ? `${stops.length} ports` : b.name
    }</h3>
        <div class="line-rate"><span data-rate>${perSecond(info.rate)}</span></div>
      </div>
      <p class="line-specs" data-specs>${specsMarkup(route, info)}</p>
      ${chips ? `<div class="fleet-chips">${chips}</div>` : ""}
      ${boostLeft > 0
      ? `<p class="line-boost" data-boost>🏛️ Subsidised · +${Math.round(
          CONFIG.subsidyBoost * 100
        )}% for ${duration(boostLeft)}</p>`
      : ""}
      ${loop ? "" : `<div class="cargo">${cargoLine(info.out, "→")}${cargoLine(info.back, "←")}</div>`}
      ${loop ? stopList(route, info) : ""}
      <div class="line-hints"${hints.length ? "" : " hidden"}>${hints.map((hint) => `<p>${hint}</p>`).join("")}</div>
      <div class="line-actions">
        <button class="btn btn-buy" type="button" data-action="buy" data-route="${route.id}"
          ${!buy.affordable ? "disabled" : ""}><span>Add ${tier.name}</span><span class="btn-fig">${money(
      buy.cost
    )}</span></button>
        <button class="btn" type="button" data-action="fill" data-route="${route.id}"
          ${fill.count === 0 ? "disabled" : ""}>${fillLabel(fill)}</button>
        <button class="btn" type="button" data-action="refit" data-route="${route.id}"
          ${!retrofit.needed || !retrofit.affordable ? "disabled" : ""}>${retrofitLabel}</button>
        <button class="btn btn-kill" type="button" data-action="close" data-route="${route.id}"
          aria-label="Close ${a.name} to ${b.name}"
          title="Scrap the line for ${money(close.refund)}">✕</button>
      </div>
    </article>`;
  }

  function subsidyCard() {
    const sub = Game.subsidyInfo();
    if (!sub) return "";
    const label = sub.affordable
      ? sub.total === null
        ? "Open line"
        : `Open line · ${money(sub.total)}`
      : `Need ${money(Math.max(0, (sub.total || 0) - Game.state.cash))} more`;
    return `<article class="docket is-signal">
      <div class="docket-strip">
        <span class="line-no">Subsidy</span>
        <span class="line-ports">${portCode(sub.a.id)} → ${portCode(sub.b.id)}</span>
        <span class="line-clock" data-subsidy-timer>${duration(sub.remaining)}</span>
      </div>
      <div class="docket-main">
        <h3 class="line-name">${sub.a.name}<span class="line-sep">↔</span>${sub.b.name}</h3>
        <div class="line-fig">${money(sub.bonus)}</div>
      </div>
      <p class="line-specs">+${Math.round(sub.boost * 100)}% on the lane for ${duration(sub.boostSeconds)} · ${
      sub.km ? `${formatKm(sub.km)} km` : ""
    }</p>
      <div class="line-actions">
        <button class="btn" type="button" data-action="subsidy-open">${label}</button>
      </div>
    </article>`;
  }

  function renderNetwork() {
    const panel = $("#panel-network");
    if (!panel) return;

    const routes = orderRoutes([...Game.state.routes]);

    if (!routes.length) {
      // One short line only: the amber rail is the instruction, this says why the board is empty.
      panel.innerHTML = `${subsidyCard()}
        <div class="blank"><p>No lines yet — tap a port.</p></div>
        ${fleetDocket()}`;
      routeRefs.clear();
      networkOrder = [];
      renderDock();
      return;
    }

    // A card can only move while it is off screen: keep the scroll, and only
    // jump to the top when a line was just added (it lands first).
    const scroll = panel.scrollTop;
    const previous = new Set(networkOrder);
    const fresh = routes.some((route) => !previous.has(route.id));
    const note = nextBuyNote();

    panel.innerHTML =
      subsidyCard() +
      `<div class="sec"><h2>Network</h2><span class="rule"></span><span class="sec-note">${
        note || `${routes.length} line${routes.length === 1 ? "" : "s"}`
      }</span></div>` +
      routes.map(routeCard).join("") +
      fleetDocket();

    routeRefs = new Map();
    for (const card of panel.querySelectorAll(".docket[data-route]")) {
      const id = card.dataset.route;
      routeRefs.set(id, {
        rate: card.querySelector("[data-rate]"),
        specs: card.querySelector("[data-specs]"),
        specsHtml: null,
        buy: card.querySelector('[data-action="buy"]'),
        buyFig: card.querySelector('[data-action="buy"] .btn-fig'),
        fill: card.querySelector('[data-action="fill"]'),
        fillLabel: null,
        refit: card.querySelector('[data-action="refit"]'),
        add: card.querySelector('[data-action="stop-add"]'),
        hints: card.querySelector(".line-hints"),
        hintsHtml: null,
        boost: card.querySelector(".line-boost"),
      });
    }
    for (const refs of routeRefs.values()) syncStopFee(refs.add);
    networkOrder = routes.map((route) => route.id);
    watchCards(panel);
    panel.scrollTop = fresh ? 0 : scroll;
    renderDock();
  }

  // Panel order only changes when you open the tab, add a line or close one.
  function orderRoutes(routes) {
    const byRate = (x, y) => (Game.routeInfo(y) || { rate: 0 }).rate - (Game.routeInfo(x) || { rate: 0 }).rate;
    if (!networkOrder.length) return [...routes].sort(byRate);
    const index = new Map(networkOrder.map((id, i) => [id, i]));
    const known = routes.filter((route) => index.has(route.id)).sort((a, b) => index.get(a.id) - index.get(b.id));
    const fresh = routes.filter((route) => !index.has(route.id)).sort(byRate);
    return [...fresh, ...known];
  }

  // The cheapest vehicle on the board, whether or not it is affordable: the number a
  // player waiting for cash needs, and the one "nothing affordable" used to hide.
  function nextBuy() {
    let cheapest = null;
    for (const route of Game.state.routes) {
      const buy = Game.buyInfo(route.id);
      if (!buy.ok || !buy.cost) continue;
      if (!cheapest || buy.cost < cheapest.cost) cheapest = { cost: buy.cost, tier: buy.tier };
    }
    return cheapest;
  }

  // The printed note beside the Network heading: when the next vehicle is affordable.
  function nextBuyNote() {
    if (!Game.state.routes.length) return "";
    if (bestBuyCandidates()) return "Ready to buy";
    const next = nextBuy();
    if (!next) return "";
    const need = Math.max(0, next.cost - Game.state.cash);
    if (need < 1) return `${TIERS[next.tier].name} ready`;
    const wait = Game.netIncomePerSecond();
    return wait > 0 ? `Next ${TIERS[next.tier].name} in ${duration(need / wait)}` : `${money(need)} to go`;
  }

  // The line whose next vehicle buys the most income per dollar.
  function bestBuyCandidates() {
    let best = null;
    for (const route of Game.state.routes) {
      const buy = Game.buyInfo(route.id);
      if (!buy.ok || !buy.affordable || !buy.cost) continue;
      const info = Game.routeInfo(route);
      if (!info) continue;
      const value = info.rate / buy.cost;
      if (!best || value > best.value) best = { routeId: route.id, ...buy, value };
    }
    return best;
  }

  // Only the cards in (or near) the viewport get rewritten while you play.
  function watchCards(panel) {
    if (observeAll) return;
    if (!cardObserver) {
      cardObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            const id = entry.target.dataset.route;
            if (!id) continue;
            if (entry.isIntersecting) visibleRoutes.add(id);
            else visibleRoutes.delete(id);
          }
        },
        { root: panel, rootMargin: "160px 0px" }
      );
    } else {
      cardObserver.disconnect();
    }
    for (const card of panel.querySelectorAll(".docket[data-route]")) cardObserver.observe(card);
  }

  // Called a few times a second, not ten: the panel used to be rewritten whole.
  function syncCards() {
    paintCounts();
    if (activeTab !== "network" || !routeRefs.size) return;

    for (const id of observeAll ? routeRefs.keys() : visibleRoutes) {
      const refs = routeRefs.get(id);
      if (!refs) continue;
      const route = Game.routeById(id);
      if (!route) continue;
      const info = Game.routeInfo(route);
      if (!info) continue;

      const rate = perSecond(info.rate);
      if (refs.rate && refs.rate.textContent !== rate) refs.rate.textContent = rate;

      const specs = specsMarkup(route, info);
      if (refs.specs && refs.specsHtml !== specs) {
        refs.specsHtml = specs;
        refs.specs.textContent = specs;
      }

      const buy = Game.buyInfo(id);
      if (refs.buy) {
        refs.buy.disabled = !buy.affordable;
        const figure = money(buy.cost);
        if (refs.buyFig && refs.buyFig.textContent !== figure) refs.buyFig.textContent = figure;
      }
      const fill = Game.fillInfo(id);
      if (refs.fill) {
        refs.fill.disabled = fill.count === 0;
        const fillText = fillLabel(fill);
        if (refs.fillLabel !== fillText) {
          refs.fillLabel = fillText;
          refs.fill.textContent = fillText;
        }
      }
      const retrofit = Game.retrofitInfo(id);
      if (refs.refit) refs.refit.disabled = !retrofit.needed || !retrofit.affordable;
      syncStopFee(refs.add);

      if (refs.boost && route.boostUntil && route.boostUntil <= Game.state.playtime) {
        refs.boost.remove();
        refs.boost = null;
      }

      if (refs.hints) {
        const html = Game.routeHints(route).map((hint) => `<p>${hint}</p>`).join("");
        if (refs.hintsHtml !== html) {
          refs.hintsHtml = html;
          refs.hints.innerHTML = html;
          refs.hints.hidden = !html;
        }
      }
    }
    renderDock();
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

    const cards = TECHS.map((tech, index) => {
      const info = Game.techInfo(tech.id);
      const locked = !!info.lockedBy;
      const owned = info.owned;

      let action = "";
      let stamp;
      if (owned) {
        stamp = '<span class="stamp is-cleared">Done</span>';
      } else if (locked) {
        stamp = '<span class="stamp is-muted">Locked</span>';
        action = `<div class="line-actions"><button class="btn" type="button" disabled>Needs ${
          info.lockedBy.name
        }</button></div>`;
      } else {
        stamp = info.affordable
          ? '<span class="stamp is-signal">On offer</span>'
          : '<span class="stamp is-muted">Saving</span>';
        action = `<div class="line-actions"><button class="btn btn-buy" type="button"
          data-action="research" data-tech="${tech.id}" ${info.affordable ? "" : "disabled"}
          ><span>Research</span><span class="btn-fig">${money(tech.cost)}</span></button></div>`;
      }

      return `<article class="docket ${owned ? "is-cleared" : locked ? "is-locked" : ""}">
        <div class="docket-strip">
          <span class="line-no">R&amp;D ${String(index + 1).padStart(2, "0")}</span>
          <span class="line-ports">${tech.icon} ${tech.name.toUpperCase()}</span>
          ${stamp}
        </div>
        <div class="docket-main"><h3 class="line-name">${tech.name}</h3></div>
        <p class="line-specs">${tech.desc}</p>
        ${action}
      </article>`;
    }).join("");

    panel.innerHTML =
      `<div class="sec"><h2>Research queue</h2><span class="rule"></span><span class="sec-note">${
        TECHS.length
      } projects</span></div>` +
      cards +
      `<p class="mut">Research is permanent for the run. Going public resets it in exchange for shares.</p>`;

    techRefs = [...panel.querySelectorAll('[data-action="research"]')].map((button) => {
      const info = Game.techInfo(button.dataset.tech);
      return { button, cost: info.tech ? info.tech.cost : Infinity };
    });
    renderDock();
  }

  /* ------------------------------------------------------- ledger panel */

  function officeCard(item) {
    const info = Game.officeInfo(item.id);
    const price = item.cash ? money(item.cash) : `${item.shares} shares`;
    const action = info.owned
      ? ""
      : `<div class="line-actions"><button class="btn" type="button" data-action="hire"
          data-office="${item.id}" ${info.affordable ? "" : "disabled"}
          ><span>Hire</span><span class="btn-fig">${price.toUpperCase()}</span></button></div>`;
    return `<article class="docket ${info.owned ? "is-cleared" : ""}">
      <div class="docket-strip">
        <span class="line-no">${item.icon} Office</span>
        ${info.owned ? '<span class="stamp is-cleared">On payroll</span>' : ""}
      </div>
      <div class="docket-main"><h3 class="line-name">${item.name}</h3></div>
      <p class="line-specs">${item.desc}</p>
      ${action}
    </article>`;
  }

  // Borrowing, in the money panel: fixed sizes, a fee that grows across the term, and a
  // repayment the player chooses. Nothing is charged automatically.
  function loansCard() {
    const info = Game.loanInfo();
    if (info.active) {
      const loan = info.active;
      const short = Math.max(0, loan.owed - Game.state.cash);
      const paid = loan.feeAmount > 0 ? Math.min(100, (loan.feeSoFar / loan.feeAmount) * 100) : 0;
      return `<article class="docket">
        <div class="docket-strip">
          <span class="line-no">Loan</span>
          <span class="line-ports">${loan.name}</span>
          <span class="stamp is-signal">Open</span>
        </div>
        <div class="lrow"><span class="lkey">Owed</span><span class="leader"></span><span class="lval is-held">${money(
          loan.owed
        )}</span></div>
        <div class="lrow"><span class="lkey">Fee so far</span><span class="leader"></span><span class="lval">${price(
          loan.feeSoFar
        )} / ${money(loan.feeAmount)}</span></div>
        <div class="float-rule"><i style="width:${paid.toFixed(0)}%"></i></div>
        <p class="line-specs">The fee grows ${price(loan.growsPerSecond)} a second for ${Math.round(
          loan.termSeconds / 60
        )} min, then stops. Repaying early costs less.</p>
        <div class="line-actions"><button class="btn" type="button" data-action="repay-loan" ${
          short > 0 ? "disabled" : ""
        }>${short > 0 ? `Repay · ${money(short)} short` : `Repay ${money(loan.owed)}`}</button></div>
      </article>`;
    }
    return `<article class="docket">
      <div class="docket-strip"><span class="line-no">Loans</span><span class="line-ports">One at a time</span></div>
      <div class="offer-stack">${info.offers
        .map(
          (offer) => `<button class="btn btn-offer" type="button" data-action="take-loan"
            data-loan="${offer.id}">
            <span class="offer-name">${offer.name}</span>
            <span class="offer-fig">${money(offer.amount)}</span>
            <span class="offer-note">Fee ${money(offer.feeAmount)} · ${Math.round(
              offer.termSeconds / 60
            )} min to full fee</span>
          </button>`
        )
        .join("")}</div>
      <p class="line-specs">Borrow cash now and repay it here. The fee grows across the term, so early repayment costs less.</p>
    </article>`;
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
        return `<div class="lrow"><span class="lkey"><span class="rival-dot" style="background:${
          rival.color
        }"></span>${rival.name}</span><span class="leader"></span><span class="lval">${lanes} lane${
          lanes === 1 ? "" : "s"
        } · ${average}%</span></div>`;
      })
      .join("");
  }

  function milestoneGrid() {
    const s = Game.state;
    const earned = MILESTONES.filter((m) => s.milestones[m.id]).length;
    const bonus = Math.round((Game.milestoneMultiplier() - 1) * 100);
    const badges = MILESTONES.map((m) => {
      const owned = !!s.milestones[m.id];
      return `<div class="stamp-card${owned ? " is-earned" : ""}">
        <span class="stamp-box" aria-hidden="true"></span>
        <span class="stamp-name">${m.name}</span>
        <span class="stamp-bonus">+${Math.round(m.bonus * 100)}%</span>
        <span class="stamp-desc">${m.desc}</span>
      </div>`;
    }).join("");
    return `<div class="stamp-grid">${badges}</div>
      <p class="mut">${earned} of ${MILESTONES.length} earned · +${bonus}% permanent freight rates on
      top of research and shares. Milestones survive going public.</p>`;
  }

  function developmentCard() {
    const rows = TOWNS.map((t) => ({ t, growth: Game.growthOf(t.id) }))
      .filter((entry) => entry.growth > 0.005)
      .sort((x, y) => y.growth - x.growth)
      .slice(0, 6);
    if (!rows.length) {
      return `<article class="docket">
        <p class="line-specs">No city has grown yet. Deliveries — freight or passengers — develop the
        town that receives them: a bigger market, more demand, more passengers. Growth is permanent.</p>
      </article>`;
    }
    return `<article class="docket">
      ${rows
        .map(
          ({ t, growth }) => `<div class="grow-row">
            <span class="grow-name">${t.name}</span>
            <span class="grow-bar"><i style="width:${Math.round(
              (growth / CONFIG.growthMax) * 100
            )}%"></i></span>
            <span class="grow-val">+${Math.round(growth * 100)}%</span>
          </div>`
        )
        .join("")}
      <p class="line-specs">Market size by port, grown by deliveries and kept through a flotation.</p>
    </article>`;
  }

  function renderStats() {
    const panel = $("#panel-stats");
    if (!panel) return;

    const s = Game.state;
    const vehicles = s.routes.reduce((sum, route) => sum + route.vehicles.length, 0);
    const preview = Game.prestigePreview();
    const shareBonus = Math.round(s.shares * CONFIG.prestigeShareBonus * 100);
    const lost = Game.contestedValue();

    const upkeep = Game.upkeepPerSecond();
    const paid = preview.threshold > 0 ? Math.min(100, (s.totalEarned / preview.threshold) * 100) : 0;

    panel.innerHTML = `
      <div class="sec"><h2>Ledger</h2><span class="rule"></span><span class="sec-note">${
        s.routes.length
      } lines · ${vehicles} vehicles</span></div>
      <div class="ledger">
        ${lrow("Cash", money(s.cash), "is-signal")}
        ${lrow("Income", perSecond(Game.incomePerSecond()), "is-cleared")}
        ${lrow("Upkeep", `${upkeep > 0 ? "−" : ""}${perSecond(upkeep)}`, upkeep > 0 ? "is-held" : "")}
        ${lrow("Net", perSecond(Game.netIncomePerSecond()), "is-cleared")}
        ${lrow("This run", money(s.totalEarned))}
        ${lrow("All time", money(s.lifetimeEarned))}
        ${lrow("Deliveries", String(s.stats.deliveries))}
        ${lrow("Shares", `${s.shares} · +${shareBonus}%`)}
      </div>

      <div class="sec"><h2>Rivals</h2><span class="rule"></span></div>
      <div class="ledger">${rivalSummary()}</div>
      <p class="mut">They creep onto lanes you do not serve. Delivering pushes them back.${
        lost > 0.5 ? ` They skim about <b>${perSecond(lost)}</b> from your lanes.` : ""
      }</p>

      <div class="sec"><h2>Company money</h2><span class="rule"></span></div>
      ${loansCard()}

      <div class="sec"><h2>Milestones</h2><span class="rule"></span></div>
      ${milestoneGrid()}

      <div class="sec"><h2>City development</h2><span class="rule"></span></div>
      ${developmentCard()}

      <div class="sec"><h2>The office</h2><span class="rule"></span></div>
      ${OFFICE.map(officeCard).join("")}

      <div class="sec"><h2>Float</h2><span class="rule"></span><span class="sec-note">${
        preview.available ? "ready" : `${Math.round(paid)}%`
      }</span></div>
      <article class="docket${preview.available ? " is-signal" : ""}">
        <div class="docket-strip">
          <span class="line-no">Float</span>
          <span class="line-ports">${money(s.totalEarned)} of ${money(preview.threshold)}</span>
          ${preview.available ? '<span class="stamp is-signal">Ready</span>' : ""}
        </div>
        <div class="float-rule"><i style="width:${paid.toFixed(0)}%"></i></div>
        <div class="lrow"><span class="lkey">Shares on offer</span><span class="leader"></span><span class="lval">+${
          preview.gained
        }</span></div>
        <div class="lrow"><span class="lkey">Rate multiplier</span><span class="leader"></span><span class="lval">×${preview.multNow.toFixed(
          2
        )} → ×${preview.multAfter.toFixed(2)}</span></div>
        <p class="line-specs">Shares are permanent at +8% freight rates each and pay for the office.
        Lines, cash and research reset.</p>
        <div class="line-actions"><button class="btn btn-buy" type="button" data-action="prestige" ${
          preview.available ? "" : "disabled"
        }>${preview.available ? `Go public · +${preview.gained} shares` : `Needs ${money(preview.threshold - s.totalEarned)} more`}</button></div>
      </article>

      <div class="sec"><h2>Save data</h2><span class="rule"></span></div>
      <article class="docket">
        <div class="docket-strip"><span class="line-no">Save</span><span class="line-ports">On this device</span></div>
        <div class="line-actions">
          <button class="btn" type="button" data-action="export-save">Export</button>
          <button class="btn" type="button" data-action="import-save">Import</button>
        </div>
        <p class="line-specs">Export copies one paste-ready line. Keep it safe before you reinstall the app.</p>
        <div class="line-actions">
          <button class="btn btn-danger btn-block" type="button" data-action="erase-save">Erase this save</button>
        </div>
      </article>

      <p class="mut">Lines opened ${s.stats.routesBuilt} · vehicles bought ${s.stats.vehicles} ·
        IPOs ${s.stats.prestiges} · subsidies ${s.stats.subsidies}.</p>`;
  }

  // One printed ledger row: key, dotted leader, figure. Every figure is mono, so the
  // right edge makes differences visible down the column.
  function lrow(key, value, tone) {
    return `<div class="lrow"><span class="lkey">${key}</span><span class="leader"></span><span class="lval ${
      tone || ""
    }">${value}</span></div>`;
  }

  /* ------------------------------------------------------------ numbers */

  function syncNumbers() {
    const s = Game.state;
    // What the till actually gains: the fleet's rate after running costs.
    const income = Game.netIncomePerSecond();

    // The paper ticket under every tab: cash, the rate it makes, nothing else.
    const cash = $("#stat-cash");
    if (cash) cash.textContent = money(s.cash);
    const incomeEl = $("#stat-income");
    if (incomeEl) incomeEl.textContent = perSecond(income);
    const ticket = $(".ticket");
    if (ticket) ticket.classList.toggle("is-held", income < 0);

    for (const { button, cost } of techRefs) {
      if (!button.isConnected) continue;
      button.disabled = s.cash < cost;
      button.classList.toggle("btn-buy", s.cash >= cost);
    }
  }

  /* ---------------------------------------------------------------- dock */

  // The first research a player can still buy, in queue order.
  function nextResearch() {
    for (const tech of TECHS) {
      const info = Game.techInfo(tech.id);
      if (info.owned || info.lockedBy) continue;
      return { id: tech.id, cost: tech.cost, name: tech.name, affordable: !!info.affordable };
    }
    return null;
  }

  function dockInput() {
    const best = bestBuyCandidates();
    const next = best ? null : nextBuy();
    const research = activeTab === "tech" ? nextResearch() : null;
    return {
      tab: activeTab,
      cash: Game.state.cash,
      lines: Game.state.routes.length,
      best: best ? { tierName: TIERS[best.tier].name, cost: best.cost } : null,
      next: next ? { tierName: TIERS[next.tier].name, cost: next.cost } : null,
      nextTech: research,
      prestige: activeTab === "stats" ? { ...Game.prestigePreview(), earned: Game.state.totalEarned } : null,
    };
  }

  // The one action that rules the screen. Its text is planned by a pure module, so the
  // order of the page can be tested without a browser.
  let dockSignature = "";
  function renderDock() {
    const button = $("#dock-action");
    if (!button) return;
    const plan = Dock.plan(dockInput());
    button.dataset.kind = plan.kind;
    button.disabled = plan.disabled;
    const signature = `${plan.kind}|${plan.verb}|${plan.figure}|${plan.disabled}`;
    if (signature === dockSignature) return;
    dockSignature = signature;
    button.innerHTML = `<span class="dock-verb">${plan.verb}</span><span class="dock-fig">${plan.figure}</span>`;
  }

  function pressDock() {
    const button = $("#dock-action");
    const kind = button ? button.dataset.kind : "none";
    if (kind === "pick-line") openRoutePicker();
    else if (kind === "buy-best") buyBestLine();
    else if (kind === "research") {
      const next = nextResearch();
      if (next) handleResult(Game.buyTech(next.id));
    } else if (kind === "prestige") confirmPrestige();
  }

  /* --------------------------------------------------------------- tabs */

  function setTab(tab) {
    activeTab = tab;
    for (const button of document.querySelectorAll(".tab")) {
      const active = button.dataset.tab === tab;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", String(active));
    }
    // Opening the tab is the moment the list is allowed to re-sort.
    if (tab === "network") networkOrder = [];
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
    renderDock();
  }

  function renderAll() {
    renderWorld();
    renderRivals();
    renderSubsidy();
    renderMap();
    setHint();
    renderActivePanel();
  }

  /* ------------------------------------------------------------ actions */

  function handleResult(result, light) {
    if (!result) return;
    toast(result.message, result.ok ? "good" : "bad");
    if (!result.ok) return;
    haptic(10);
    // A purchase cannot change the map, so it only refreshes the panel — which
    // keeps its order and scroll instead of rebuilding the whole page.
    if (light) {
      if (activeTab === "network") renderNetwork();
      syncNumbers();
      syncCards();
      renderDock();
      return;
    }
    routeRefs.clear();
    renderAll();
  }

  function haptic(ms) {
    try {
      if (narrowScreen.matches && global.navigator.vibrate) global.navigator.vibrate(ms || 8);
    } catch (error) {
      /* a nicety, never load-bearing */
    }
  }

  // Buy exactly the number the label promised, priced by the same function.
  function fillRoute(routeId) {
    const plan = Game.fillInfo(routeId);
    let bought = 0;
    while (bought < plan.count) {
      const result = Game.buyVehicle(routeId);
      if (!result || !result.ok) break;
      bought += 1;
    }
    const route = Game.routeById(routeId);
    if (!bought) {
      toast("Not enough cash for another vehicle here.", "bad");
      return;
    }
    haptic(12);
    toast(
      `${bought} vehicle${bought === 1 ? "" : "s"} added · ${Game.town(route.stops[0]).name} ↔ ${
        Game.town(route.stops[1]).name
      }`,
      "good"
    );
    if (activeTab === "network") renderNetwork();
    syncNumbers();
    syncCards();
  }

  function buyBestLine() {
    const best = bestBuyCandidates();
    if (!best) {
      const next = nextBuy();
      if (!next) {
        toast(
          Game.state.routes.length
            ? "Every line is at the best class. Research unlocks the next one."
            : "Open a line first — then there is something to buy.",
          "bad"
        );
        return;
      }
      const need = Math.max(0, next.cost - Game.state.cash);
      const rate = Game.netIncomePerSecond();
      toast(
        `${money(need)} more for a ${TIERS[next.tier].name} — ${
          rate > 0 ? duration(need / rate) : "no income yet"
        }.`,
        "bad"
      );
      return;
    }
    handleResult(Game.buyVehicle(best.routeId), "light");
    const card = document.querySelector(`#panel-network .docket[data-route="${best.routeId}"]`);
    if (card && card.scrollIntoView) card.scrollIntoView({ block: "center" });
  }

  function confirmClose(routeId) {
    const route = Game.routeById(routeId);
    if (!route) return;
    const info = Game.closeInfo(routeId);
    openModal({
      kicker: "Close line",
      title: `${Game.town(route.stops[0]).name} ↔ ${Game.town(route.stops[1]).name}`,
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

  // Resolves true only once the browser has actually accepted the copy: the
  // clipboard promise rejects when the write is blocked, so it must be awaited.
  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (error) {
      /* fall through to the selection copy */
    }
    try {
      const field = $("#save-code");
      if (!field) return false;
      field.focus();
      field.select();
      field.setSelectionRange(0, field.value.length);
      return document.execCommand("copy");
    } catch (error) {
      return false;
    }
  }

  function showExportSave() {
    const code = Game.exportSave();
    openModal({
      kicker: "Save data",
      title: "Export save",
      body: `<p class="modal-note">Copy this line and keep it somewhere safe. Paste it into Import save to restore your company.</p>
        <textarea class="save-code" id="save-code" rows="5" readonly>${code}</textarea>`,
      actions: [
        { label: "Close" },
        {
          label: "Copy",
          variant: "primary",
          onClick: async (close) => {
            if (await copyText(code)) {
              toast("Save copied.", "good");
              close();
            } else {
              toast("Select the text and copy it.", "bad");
            }
          },
        },
      ],
    });
  }

  function showImportSave() {
    openModal({
      kicker: "Save data",
      title: "Import save",
      body: `<p class="modal-note">Paste an exported FB1: line. This replaces the save on this device.</p>
        <textarea class="save-code" id="import-code" rows="5" placeholder="FB1:..."></textarea>`,
      actions: [
        { label: "Cancel" },
        {
          label: "Load save",
          variant: "primary",
          onClick: (close) => {
            const field = $("#import-code");
            const result = Game.importSave(field ? field.value : "");
            if (!result.ok) {
              toast(result.message, "bad");
              return;
            }
            selectedTown = null;
            renderAll();
            close();
            toast(result.message, "good");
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
          <div class="row"><span>Time paid for</span><strong>${duration(report.capped)}</strong></div>
          <div class="row"><span>Pay rate</span><strong>${Math.round(
            report.efficiency * 100
          )}% of income</strong></div>
          <div class="row"><span>Earned</span><strong>${money(report.earned)}</strong></div>
        </div>
        <p class="modal-note">${
          capped
            ? `Away time is paid at ${Math.round(
                report.efficiency * 100
              )}% of income, up to ${duration(CONFIG.offlineCapSeconds)}. This trip went past the cap, so the rest is not paid.`
            : `Away time is paid at ${Math.round(
                report.efficiency * 100
              )}% of income, up to ${duration(CONFIG.offlineCapSeconds)}.`
        }</p>`,
      actions: [{ label: "Back to work", variant: "primary" }],
    });
  }

  // The first thing a new company sees: what the game is, the one move to make, and what
  // happens while away. It is marked seen however the dialog is closed, and never returns.
  function showWelcome() {
    const s = Game.state;
    if (s.welcomeSeen || s.routes.length > 0) return;
    openModal({
      kicker: "Welcome",
      title: "Move freight. Grow the company.",
      body: `<p>You run a freight company on a world map. Every city makes one thing and wants
        others: a farm sends food, a mine sends ore, a factory sends goods. A line carries whatever
        its two ends trade.</p>
        <p><b>First move:</b> pick a city with a farm, mine or factory, then a city that wants its
        cargo — or press <b>+ New line</b> and choose two.</p>
        <p>Close the tab and the fleet keeps earning: 60% of income, for up to 4 hours.</p>`,
      actions: [{ label: "Start hauling", variant: "primary" }],
      onClose: () => Game.dismissWelcome(),
    });
  }

  function flushArrivals() {
    const list = Game.consumeArrivals();
    if (!list.length) return;
    const best = list.reduce((top, item) => (!top || item.amount > top.amount ? item : top), null);
    if (!best) return;
    // A busy network delivers several times a second. On a phone that toast
    // would sit over the panel for good, so it is rationed there.
    const now = Date.now();
    if (!narrowScreen.matches || now - arrivalToastAt > 6000) {
      arrivalToastAt = now;
      toast(
        `${cargoIcon(best.cargo)} ${best.units} ${cargoName(best.cargo)} to ${Game.town(best.cityId).name} · +${money(
          best.amount
        )}`,
        "good"
      );
    }
    // Deliveries no longer rebuild the panel: syncCards() refreshes the cards
    // in view, so a tap that is about to land is never yanked away.
    syncNumbers();
  }

  /* -------------------------------------------------------------- wiring */

  function wire() {
    $("#map").addEventListener("click", (event) => {
      // The click a long press releases belongs to that peek, not to a selection.
      // The guard is short and single-use, so a press that released no click still
      // leaves the next deliberate tap working.
      if (peekGuardUntil) {
        const fromPeek = Date.now() <= peekGuardUntil;
        peekGuardUntil = 0;
        if (fromPeek) return;
      }
      if (closeChooser()) return;
      // The subsidy offer is a line on the map: clicking it opens the same dialog.
      const offer = event.target.closest("[data-subsidy]");
      if (offer) {
        const [from, to] = offer.dataset.subsidy.split("|");
        openBuildModal(from, to);
        return;
      }

      // A tap on a dot is deliberate; then a tapped name; then the nearest city —
      // except on a phone, where a thumb spans several dots: if more than one is
      // in reach, ask which one was meant.
      const near = townsAtPoint(event);
      const label = event.target.closest(".town-label-group");
      const nearest = near[0];
      if (nearest && nearest.distance <= 4) selectTown(nearest.id);
      else if (label) selectTown(label.dataset.town);
      // 22px is half a fingertip: only ask when a second dot is that close.
      else if (nearest && narrowScreen.matches && near[1] && near[1].distance <= 22)
        openTownChooser(near);
      else if (nearest) selectTown(nearest.id);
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

    // Choosing a city shows its survey and gain before the button can charge for it.
    $("#panel-network").addEventListener("change", (event) => {
      const select = event.target.closest("[data-stop-select]");
      if (!select) return;
      const route = Game.routeById(select.dataset.stopSelect);
      if (!route) return;

      const info = Game.addStopInfo(route.id, select.value, Game.stopsOf(route).length);
      const note = document.querySelector(`[data-stop-note="${route.id}"]`);
      if (note) note.innerHTML = stopAddNote(info);
      setStopFee(document.querySelector(`[data-action="stop-add"][data-route="${route.id}"]`), info);
    });

    $("#panel-network").addEventListener("click", (event) => {
      const button = event.target.closest("[data-action]");
      if (!button) return;
      const routeId = button.dataset.route;
      if (button.dataset.action === "subsidy-open") {
        const sub = Game.subsidyInfo();
        if (sub) openBuildModal(sub.from, sub.to);
        return;
      }
      if (button.dataset.action === "buy") handleResult(Game.buyVehicle(routeId), "light");
      else if (button.dataset.action === "fill") fillRoute(routeId);
      else if (button.dataset.action === "refit") handleResult(Game.retrofitRoute(routeId), "light");
      else if (button.dataset.action === "close") confirmClose(routeId);
      else if (button.dataset.action === "stop-up" || button.dataset.action === "stop-down") {
        const index = Number(button.dataset.index);
        const to = button.dataset.action === "stop-up" ? index - 1 : index + 1;
        handleResult(Game.moveStop(routeId, index, to), "light");
        renderNetwork();
        syncNumbers();
      } else if (button.dataset.action === "stop-remove") {
        handleResult(Game.removeStop(routeId, Number(button.dataset.index)), "light");
        renderNetwork();
        syncNumbers();
      } else if (button.dataset.action === "stop-add") {
        const select = document.querySelector(`[data-stop-select="${routeId}"]`);
        const route = Game.routeById(routeId);
        if (select && select.value && route) {
          handleResult(Game.addStop(routeId, select.value, Game.stopsOf(route).length), "light");
          renderNetwork();
          syncNumbers();
        }
      }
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
      if (event.target.closest('[data-action="export-save"]')) {
        showExportSave();
        return;
      }
      if (event.target.closest('[data-action="import-save"]')) {
        showImportSave();
        return;
      }
      if (event.target.closest('[data-action="prestige"]')) {
        confirmPrestige();
        return;
      }
      if (event.target.closest('[data-action="erase-save"]')) {
        confirmReset();
        return;
      }

      const loanButton = event.target.closest('[data-action="take-loan"]');
      if (loanButton) {
        handleResult(Game.takeLoan(loanButton.dataset.loan));
        if (activeTab === "stats") renderStats();
        return;
      }
      if (event.target.closest('[data-action="repay-loan"]')) {
        handleResult(Game.repayLoan());
        if (activeTab === "stats") renderStats();
      }
    });

    const zoomButton = $("#btn-zoom");
    if (zoomButton) {
      zoomButton.addEventListener("click", () => {
        mapZoom = mapZoom > 1 ? 1 : 2;
        renderMap();
        setHint();
        haptic(8);
      });
    }

    // Hold a dot to read who it is without selecting it.
    const mapEl = $("#map");
    let peekTimer = 0;
    let peekStart = null;
    const stopPeek = () => {
      if (peekTimer) clearTimeout(peekTimer);
      peekTimer = 0;
      peekStart = null;
    };
    mapEl.addEventListener("pointerdown", (event) => {
      if (event.button) return;
      stopPeek();
      clearPeekHint();
      peeked = false;
      peekGuardUntil = 0;
      const at = { clientX: event.clientX, clientY: event.clientY };
      peekStart = { x: event.clientX, y: event.clientY };
      peekTimer = global.setTimeout(() => {
        peekTimer = 0;
        if (peekTown(at)) {
          peeked = true;
          haptic(6);
        }
      }, 450);
    });
    mapEl.addEventListener("pointermove", (event) => {
      if (!peekTimer || !peekStart) return;
      if (Math.hypot(event.clientX - peekStart.x, event.clientY - peekStart.y) > 8) stopPeek();
    });
    // A peek press ends: arm the guard for the click this release might fire, and
    // let it lapse on its own so the next tap is never swallowed.
    const endPeek = () => {
      if (peeked) {
        peeked = false;
        peekGuardUntil = Date.now() + PEEK_CLICK_GRACE;
      }
      stopPeek();
    };
    mapEl.addEventListener("pointerup", endPeek);
    mapEl.addEventListener("pointercancel", endPeek);

    // The fold control lives in the chart header, so it is always where the chart is.
    const fold = $("#btn-chart-fold");
    if (fold) {
      fold.addEventListener("click", () => {
        setMapFolded(!mapFolded, true);
        haptic(8);
      });
    }

    const newLine = $("#btn-new-line");
    if (newLine) newLine.addEventListener("click", () => openRoutePicker());

    const dock = $("#dock-action");
    if (dock) dock.addEventListener("click", pressDock);

    for (const tab of document.querySelectorAll(".tab")) {
      tab.addEventListener("click", () => setTab(tab.dataset.tab));
    }

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        if (closeChooser()) return;
        if ($("#modal-root").children.length) closeModal();
        else if (selectedTown) {
          selectedTown = null;
          renderMap();
          setHint();
        }
      }
    });

    // While hidden the loop stops advancing tickedAt, so the whole gap is credited on return.
    // Label placement depends on the rendered map, so rebuild it when the
    // window changes shape (rotation, split-screen, desktop resize).
    let resizeTimer = 0;
    global.addEventListener("resize", () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        renderMap();
        setHint();
      }, 150);
    });

    global.addEventListener("beforeunload", () => {
      if (!document.hidden) Game.save();
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) Game.save();
    });
  }

  function start() {
    Game.init();
    wire();
    setMapFolded(storedMapFold(), false);
    setTab("network");
    renderAll();

    if ("serviceWorker" in global.navigator) {
      const local = global.location.hostname === "localhost" || global.location.hostname === "127.0.0.1";
      if (global.location.protocol === "https:" || local) {
        global.navigator.serviceWorker.register("./sw.js").catch(() => {});
      }
    }

    const report = Game.consumeOfflineReport();
    showWelcome();
    showOfflineReport(report);

    tickedAt = Date.now();
    setInterval(() => {
      const now = Date.now();
      if (document.hidden) return;
      const dt = (now - tickedAt) / 1000;
      tickedAt = now;

      // A long gap — a backgrounded tab, a paused WebView — earns like a closed one.
      if (dt > CONFIG.awayThreshold) {
        const report = Game.creditAway(dt);
        if (report) {
          renderAll();
          showOfflineReport(report);
        }
        tickedAt = Date.now();
        return;
      }

      Game.tick(dt);
      syncNumbers();
      cardClock += dt;
      if (cardClock >= 0.4) {
        cardClock = 0;
        syncCards();
      }
      arrivalClock += dt;
      if (arrivalClock >= 1.5) {
        arrivalClock = 0;
        flushArrivals();
        nudgeSaveBackup();
        const unlocked = Game.consumeMilestones();
        if (unlocked.length) {
          for (const milestone of unlocked) {
            toast(`🏅 ${milestone.name} · +${Math.round(milestone.bonus * 100)}% freight rates`, "good");
          }
          if (activeTab === "stats") renderStats();
        }
      }

      // A new or expired subsidy changes the map and the network panel.
      const offer = Game.subsidyInfo();
      const signature = offer ? `${offer.from}|${offer.to}|${offer.expiresAt}` : "none";
      if (signature !== subsidySignature) {
        const announce = subsidySignature !== null;
        subsidySignature = signature;
        renderSubsidy();
        if (activeTab === "network") renderNetwork();
        if (offer && announce) {
          toast(`🏛️ Subsidy: ${offer.a.name} ↔ ${offer.b.name} · ${money(offer.bonus)}`, "good");
        }
      } else if (offer) {
        const timer = document.querySelector("#panel-network [data-subsidy-timer]");
        if (timer) timer.textContent = duration(offer.remaining);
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

    setInterval(() => {
      if (!document.hidden) Game.save();
    }, 5000);
    Game.save();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})(window);
