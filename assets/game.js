/* Freight Baron — game state, economy and save handling. */
(function (global) {
  "use strict";

  const { TOWNS, TOWN_TYPES, TIERS, TECHS, CONFIG } = global.FB_DATA;
  const EARTH_RADIUS_KM = 6371;

  const TOWN_BY_ID = new Map(TOWNS.map((t) => [t.id, t]));
  const TIER_INDEX = new Map(TIERS.map((t, i) => [t.id, i]));

  let state = null;
  let offlineReport = null;

  const clamp = (value, lo, hi) => Math.min(hi, Math.max(lo, value));
  const safeNumber = (value, fallback) =>
    typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;

  /* ------------------------------------------------------------ state */

  function freshState() {
    return {
      version: 1,
      cash: CONFIG.startingCash,
      totalEarned: 0,
      lifetimeEarned: 0,
      shares: 0,
      routes: [],
      techs: {},
      stats: { routesBuilt: 0, vehicles: 0, prestiges: 0 },
      nextRouteId: 1,
      lastSeen: Date.now(),
    };
  }

  function sanitize(raw) {
    const base = freshState();
    if (!raw || typeof raw !== "object") return base;

    const next = {
      ...base,
      cash: safeNumber(raw.cash, base.cash),
      totalEarned: safeNumber(raw.totalEarned, 0),
      lifetimeEarned: safeNumber(raw.lifetimeEarned, 0),
      shares: Math.floor(safeNumber(raw.shares, 0)),
      techs: {},
      routes: [],
      stats: {
        routesBuilt: Math.floor(safeNumber(raw.stats && raw.stats.routesBuilt, 0)),
        vehicles: Math.floor(safeNumber(raw.stats && raw.stats.vehicles, 0)),
        prestiges: Math.floor(safeNumber(raw.stats && raw.stats.prestiges, 0)),
      },
      nextRouteId: Math.max(1, Math.floor(safeNumber(raw.nextRouteId, 1))),
      lastSeen: safeNumber(raw.lastSeen, Date.now()),
    };

    if (raw.techs && typeof raw.techs === "object") {
      for (const tech of TECHS) if (raw.techs[tech.id]) next.techs[tech.id] = true;
    }

    const seen = new Set();
    if (Array.isArray(raw.routes)) {
      for (const route of raw.routes) {
        if (!route || !TOWN_BY_ID.has(route.a) || !TOWN_BY_ID.has(route.b)) continue;
        if (route.a === route.b) continue;
        const key = [route.a, route.b].sort().join("|");
        if (seen.has(key)) continue;
        seen.add(key);

        const vehicles = [];
        if (Array.isArray(route.vehicles)) {
          for (const vehicle of route.vehicles) {
            const tier =
              vehicle && typeof vehicle.tier === "number"
                ? vehicle.tier
                : TIER_INDEX.get(vehicle && vehicle.id) ?? 0;
            if (tier >= 0 && tier < TIERS.length) vehicles.push({ tier: Math.floor(tier) });
          }
        }
        next.routes.push({
          id: typeof route.id === "string" ? route.id : `r${next.nextRouteId++}`,
          a: route.a,
          b: route.b,
          vehicles,
        });
      }
    }

    return next;
  }

  /* --------------------------------------------------------- lookups */

  const town = (id) => TOWN_BY_ID.get(id) || null;

  function routeById(id) {
    return state.routes.find((route) => route.id === id) || null;
  }

  // Great-circle distance between two real cities, in kilometres.
  function distanceKm(a, b) {
    const toRad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * toRad;
    const dLon = (b.lon - a.lon) * toRad;
    const lat1 = a.lat * toRad;
    const lat2 = b.lat * toRad;
    const h =
      Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
    return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  function distanceBonus(km) {
    return 1 + km / CONFIG.distanceBonusKm;
  }

  function isLinked(aId, bId) {
    return state.routes.some(
      (route) => (route.a === aId && route.b === bId) || (route.a === bId && route.b === aId)
    );
  }

  /* -------------------------------------------------------- economics */

  function slotsBonus() {
    let bonus = 0;
    for (const tech of TECHS) if (tech.slots && state.techs[tech.id]) bonus += tech.slots;
    return bonus;
  }

  function routeSlots(route) {
    const a = town(route.a);
    const b = town(route.b);
    if (!a || !b) return 1;
    return clamp(1 + Math.floor(distanceKm(a, b) / CONFIG.slotKm) + slotsBonus(), 1, CONFIG.maxSlots);
  }

  function techMultiplier() {
    let multiplier = 1;
    for (const tech of TECHS) if (tech.mult && state.techs[tech.id]) multiplier += tech.mult;
    return multiplier;
  }

  function prestigeMultiplier() {
    return 1 + CONFIG.prestigeShareBonus * state.shares;
  }

  function globalMultiplier() {
    return techMultiplier() * prestigeMultiplier();
  }

  function tierUnlocked(index) {
    if (index <= 0) return true;
    const gate = TECHS.find((tech) => tech.unlock === index);
    return gate ? !!state.techs[gate.id] : true;
  }

  function bestTierIndex() {
    let best = 0;
    for (let i = 0; i < TIERS.length; i += 1) if (tierUnlocked(i)) best = i;
    return best;
  }

  function vehicleRate(tierIndex, km, townFactor) {
    const tier = TIERS[tierIndex] || TIERS[0];
    return tier.rate * distanceBonus(km) * townFactor * globalMultiplier();
  }

  function routeStats(route) {
    const a = town(route.a);
    const b = town(route.b);
    if (!a || !b) return { km: 0, townFactor: 1, slots: 1, rate: 0, count: 0 };

    const km = distanceKm(a, b);
    const townFactor = (a.value + b.value) / 2;
    let rate = 0;
    for (const vehicle of route.vehicles) rate += vehicleRate(vehicle.tier, km, townFactor);

    return { km, townFactor, slots: routeSlots(route), rate, count: route.vehicles.length };
  }

  function incomePerSecond() {
    let total = 0;
    for (const route of state.routes) total += routeStats(route).rate;
    return total;
  }

  function highestTierOnRoute(route) {
    let best = 0;
    for (const vehicle of route.vehicles) if (vehicle.tier > best) best = vehicle.tier;
    return best;
  }

  /* ----------------------------------------------------------- buying */

  function buildCost(aId, bId) {
    const a = town(aId);
    const b = town(bId);
    if (!a || !b) return Infinity;
    return Math.round(
      CONFIG.routeBaseCost *
        Math.pow(distanceKm(a, b) / CONFIG.routeCostKm, CONFIG.routeCostExponent)
    );
  }

  function buildInfo(aId, bId) {
    const a = town(aId);
    const b = town(bId);
    if (!a || !b || a.id === b.id) return { ok: false, reason: "Pick two different cities." };
    if (isLinked(a.id, b.id)) return { ok: false, reason: "Those cities are already linked." };

    const tier = bestTierIndex();
    const lineCost = buildCost(a.id, b.id);
    const firstVehicle = TIERS[tier].cost;
    const total = lineCost + firstVehicle;

    return {
      ok: true,
      a,
      b,
      km: distanceKm(a, b),
      slots: routeSlots({ a: a.id, b: b.id }),
      tier,
      lineCost,
      firstVehicle,
      total,
      affordable: state.cash >= total,
    };
  }

  function buildRoute(aId, bId) {
    const info = buildInfo(aId, bId);
    if (!info.ok) return { ok: false, message: info.reason };
    if (!info.affordable) return { ok: false, message: "Not enough cash for that line yet." };

    const route = {
      id: `r${state.nextRouteId}`,
      a: info.a.id,
      b: info.b.id,
      vehicles: [{ tier: info.tier }],
    };
    state.nextRouteId += 1;

    state.cash -= info.total;
    state.routes.push(route);
    state.stats.routesBuilt += 1;
    state.stats.vehicles += 1;

    return {
      ok: true,
      route,
      message: `${info.a.name} ↔ ${info.b.name} opened · ${TIERS[info.tier].name} loaded.`,
    };
  }

  function vehicleCost(route, tierIndex) {
    return Math.round(
      TIERS[tierIndex].cost * Math.pow(CONFIG.vehicleCostGrowth, route.vehicles.length)
    );
  }

  function buyInfo(routeId) {
    const route = routeById(routeId);
    if (!route) return { ok: false, reason: "Route not found." };

    const stats = routeStats(route);
    const tier = bestTierIndex();
    const cost = vehicleCost(route, tier);
    const full = stats.count >= stats.slots;

    return {
      ok: true,
      tier,
      cost,
      full,
      affordable: state.cash >= cost,
      slots: stats.slots,
      count: stats.count,
    };
  }

  function buyVehicle(routeId) {
    const info = buyInfo(routeId);
    if (!info.ok) return { ok: false, message: info.reason };
    if (info.full) return { ok: false, message: "That line is at capacity — refit for more throughput." };
    if (!info.affordable) return { ok: false, message: "Not enough cash for another vehicle." };

    const route = routeById(routeId);
    route.vehicles.push({ tier: info.tier });
    state.cash -= info.cost;
    state.stats.vehicles += 1;

    return { ok: true, message: `${TIERS[info.tier].name} added to ${town(route.a).name} ↔ ${town(route.b).name}.` };
  }

  function retrofitInfo(routeId) {
    const route = routeById(routeId);
    if (!route) return { ok: false, reason: "Route not found." };

    const tier = bestTierIndex();
    const stale = route.vehicles.filter((vehicle) => vehicle.tier < tier).length;
    const cost = Math.round(TIERS[tier].cost * route.vehicles.length * CONFIG.retrofitFactor);

    return {
      ok: true,
      tier,
      stale,
      count: route.vehicles.length,
      cost,
      affordable: state.cash >= cost,
      needed: stale > 0,
    };
  }

  function retrofitRoute(routeId) {
    const info = retrofitInfo(routeId);
    if (!info.ok) return { ok: false, message: info.reason };
    if (!info.needed) return { ok: false, message: "Those vehicles are already top of the line." };
    if (!info.affordable) return { ok: false, message: "Not enough cash for that refit." };

    const route = routeById(routeId);
    for (const vehicle of route.vehicles) vehicle.tier = info.tier;
    state.cash -= info.cost;

    return { ok: true, message: `Refitted ${info.count} vehicle${info.count > 1 ? "s" : ""} to ${TIERS[info.tier].name}.` };
  }

  /* ------------------------------------------------------------ techs */

  function techInfo(techId) {
    const index = TECHS.findIndex((tech) => tech.id === techId);
    if (index < 0) return { ok: false };
    const tech = TECHS[index];
    const owned = !!state.techs[tech.id];
    const previous = index > 0 ? TECHS[index - 1] : null;
    const lockedBy = previous && !state.techs[previous.id] ? previous : null;

    return {
      ok: true,
      tech,
      owned,
      lockedBy,
      affordable: state.cash >= tech.cost,
    };
  }

  function buyTech(techId) {
    const info = techInfo(techId);
    if (!info.ok) return { ok: false, message: "Unknown research." };
    if (info.owned) return { ok: false, message: "Already researched." };
    if (info.lockedBy) return { ok: false, message: `Research ${info.lockedBy.name} first.` };
    if (!info.affordable) return { ok: false, message: "Not enough cash for that research." };

    state.techs[techId] = true;
    state.cash -= info.tech.cost;

    return { ok: true, message: `${info.tech.name} researched.` };
  }

  /* --------------------------------------------------------- prestige */

  function prestigePreview() {
    const gained = Math.floor(2 * Math.pow(state.totalEarned / 1e6, 0.55));
    return {
      available: state.totalEarned >= CONFIG.prestigeThreshold,
      threshold: CONFIG.prestigeThreshold,
      progress: clamp(state.totalEarned / CONFIG.prestigeThreshold, 0, 1),
      gained: Math.max(0, gained),
      sharesAfter: state.shares + Math.max(0, gained),
      multNow: prestigeMultiplier(),
      multAfter: 1 + CONFIG.prestigeShareBonus * (state.shares + Math.max(0, gained)),
    };
  }

  function prestige() {
    const preview = prestigePreview();
    if (!preview.available) return { ok: false, message: "Not enough revenue this run to go public." };
    if (preview.gained <= 0) return { ok: false, message: "Not enough revenue this run to go public." };

    const prestiges = state.stats.prestiges + 1;
    const lifetime = state.lifetimeEarned;
    const routesBuilt = state.stats.routesBuilt + 0;
    const vehicles = state.stats.vehicles + 0;

    state.shares = preview.sharesAfter;
    state.cash = CONFIG.startingCash;
    state.totalEarned = 0;
    state.lifetimeEarned = lifetime;
    state.routes = [];
    state.techs = {};
    state.nextRouteId = 1;
    state.stats = { routesBuilt, vehicles, prestiges };
    state.lastSeen = Date.now();

    return {
      ok: true,
      gained: preview.gained,
      shares: state.shares,
      message: `Company floated — ${preview.gained} shares issued.`,
    };
  }

  /* ------------------------------------------------------------- loop */

  function tick(dt) {
    if (!(dt > 0)) return 0;
    const earned = incomePerSecond() * dt;
    if (earned <= 0) return 0;
    state.cash += earned;
    state.totalEarned += earned;
    state.lifetimeEarned += earned;
    return earned;
  }

  /* ------------------------------------------------------------- save */

  function save() {
    state.lastSeen = Date.now();
    try {
      global.localStorage.setItem(CONFIG.saveKey, JSON.stringify(state));
      return true;
    } catch (error) {
      return false;
    }
  }

  function init() {
    let raw = null;
    try {
      raw = global.localStorage.getItem(CONFIG.saveKey);
    } catch (error) {
      raw = null;
    }

    if (raw) {
      try {
        state = sanitize(JSON.parse(raw));
      } catch (error) {
        state = freshState();
      }
    } else {
      state = freshState();
    }

    // Catch-up earnings for time spent away with the tab closed.
    const now = Date.now();
    const away = Math.max(0, (now - state.lastSeen) / 1000);
    const rateNow = incomePerSecond();
    if (away > 60 && rateNow > 0) {
      const capped = Math.min(away, CONFIG.offlineCapSeconds);
      const earned = rateNow * capped * CONFIG.offlineEfficiency;
      state.cash += earned;
      state.totalEarned += earned;
      state.lifetimeEarned += earned;
      offlineReport = { seconds: away, capped, earned, efficiency: CONFIG.offlineEfficiency };
    }

    state.lastSeen = now;
    return state;
  }

  function reset() {
    try {
      global.localStorage.removeItem(CONFIG.saveKey);
    } catch (error) {
      /* ignore */
    }
    state = freshState();
    offlineReport = null;
  }

  function consumeOfflineReport() {
    const report = offlineReport;
    offlineReport = null;
    return report;
  }

  global.Game = {
    CONFIG,
    TOWNS,
    TOWN_TYPES,
    TIERS,
    TECHS,
    get state() {
      return state;
    },
    init,
    tick,
    save,
    reset,
    town,
    routeById,
    distanceKm,
    distanceBonus,
    routeStats,
    routeSlots,
    incomePerSecond,
    highestTierOnRoute,
    bestTierIndex,
    tierUnlocked,
    globalMultiplier,
    techMultiplier,
    prestigeMultiplier,
    buildCost,
    buildInfo,
    buildRoute,
    buyInfo,
    buyVehicle,
    retrofitInfo,
    retrofitRoute,
    techInfo,
    buyTech,
    prestigePreview,
    prestige,
    consumeOfflineReport,
    isLinked,
  };
})(window);
