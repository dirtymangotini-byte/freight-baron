/* Freight Baron — industries, cargo chains, timed deliveries and saves. */
(function (global) {
  "use strict";

  const { TOWNS, INDUSTRIES, CARGO, DEMAND, TIERS, TECHS, RIVALS, OFFICE, CONFIG } = global.FB_DATA;
  const EARTH_RADIUS_KM = 6371;

  const TOWN_BY_ID = new Map(TOWNS.map((t) => [t.id, t]));
  const TIER_INDEX = new Map(TIERS.map((t, i) => [t.id, i]));
  const CARGO_IDS = Object.keys(CARGO);

  let state = null;
  let offlineReport = null;
  let arrivals = [];
  let autoClock = 0;
  let plannerClock = 0;
  let secondClock = 0;

  const clamp = (value, lo, hi) => Math.min(hi, Math.max(lo, value));
  const safeNumber = (value, fallback) =>
    typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;
  const keyOf = (cityId, cargoId) => `${cityId}|${cargoId}`;

  /* --------------------------------------------------------------- hashing */

  function hash(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i += 1) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }

  /* ------------------------------------------------------------ geography */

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

  function legSeconds(tierIndex, km) {
    const tier = TIERS[tierIndex] || TIERS[0];
    return CONFIG.handlingSeconds + km / tier.speed;
  }

  /* ------------------------------------------------------- supply chain */

  const town = (id) => TOWN_BY_ID.get(id) || null;

  function industryOf(cityId) {
    const city = TOWN_BY_ID.get(cityId);
    return city && city.industry ? INDUSTRIES[city.industry] : null;
  }

  function cityDemand(cityId, cargoId) {
    const city = TOWN_BY_ID.get(cityId);
    if (!city) return 0;
    return (DEMAND[cargoId] || 0) * city.value;
  }

  // A city accepts cargos its industry processes, plus what its people buy.
  function accepts(cityId, cargoId) {
    const industry = industryOf(cityId);
    if (industry && industry.inputs && industry.inputs[cargoId]) return true;
    return cityDemand(cityId, cargoId) > 0;
  }

  function stockFor(cityId) {
    let stock = state.stocks[cityId];
    if (!stock) {
      stock = state.stocks[cityId] = { output: 0, inputs: {} };
    }
    if (!stock.inputs) stock.inputs = {};
    return stock;
  }

  function availableAt(cityId, cargoId) {
    const industry = industryOf(cityId);
    if (!industry || industry.produces !== cargoId) return 0;
    const stock = state.stocks[cityId];
    return Math.max(0, (stock && stock.output) || 0);
  }

  function takeCargo(cityId, cargoId, wanted) {
    const units = Math.min(wanted, Math.floor(availableAt(cityId, cargoId)));
    if (units > 0) stockFor(cityId).output -= units;
    return Math.max(0, units);
  }

  /* ------------------------------------------------------------- pricing */

  function pricePerUnit(cargoId, km) {
    const cargo = CARGO[cargoId];
    if (!cargo) return 0;
    return cargo.value * (1 + km / CONFIG.haulKm);
  }

  // A market that has been flooded pays less until the surplus clears.
  function pressureMult(cityId, cargoId) {
    const pressure = state.pressure[keyOf(cityId, cargoId)] || 0;
    return Math.max(0.35, 1 / (1 + pressure * CONFIG.demandPressure));
  }

  function rivalShare(cityId, cargoId) {
    return clamp(state.rivals[keyOf(cityId, cargoId)] || 0, 0, CONFIG.rivalMax);
  }

  // Bigger, hungrier markets pay a premium for the cargo they want most.
  function demandFactor(cityId, cargoId) {
    return 0.75 + 0.25 * cityDemand(cityId, cargoId);
  }

  function rivalTarget(cityId, cargoId) {
    return 0.14 + (hash(cityId + "|" + cargoId) % 41) / 100;
  }

  function rivalCompany(cityId, cargoId) {
    return RIVALS[hash(cargoId + "|" + cityId) % RIVALS.length];
  }

  // The best cargo a city can send to another: what it makes that the other wants.
  function flowBetween(fromId, toId) {
    const from = TOWN_BY_ID.get(fromId);
    const to = TOWN_BY_ID.get(toId);
    if (!from || !to) return null;
    const industry = industryOf(fromId);
    if (!industry) return null;
    const cargo = industry.produces;
    if (!accepts(toId, cargo)) return null;

    const km = distanceKm(from, to);
    const share = rivalShare(toId, cargo);
    return {
      cargo,
      from: fromId,
      to: toId,
      km,
      price: pricePerUnit(cargo, km),
      share,
      rival: share > 0.05 ? rivalCompany(toId, cargo) : null,
      demand: cityDemand(toId, cargo),
    };
  }

  /* --------------------------------------------------------- multipliers */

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

  function slotsBonus() {
    let bonus = 0;
    for (const tech of TECHS) if (tech.slots && state.techs[tech.id]) bonus += tech.slots;
    return bonus;
  }

  function routeSlots(route, km) {
    const distance = km === undefined ? routeKm(route) : km;
    return clamp(1 + Math.floor(distance / CONFIG.slotKm) + slotsBonus(), 1, CONFIG.maxSlots);
  }

  function routeKm(route) {
    const a = town(route.a);
    const b = town(route.b);
    if (!a || !b) return 0;
    return distanceKm(a, b);
  }

  /* ---------------------------------------------------------- route stats */

  // Vehicles already loading from a producer city, across every line it serves.
  // Cached until the network changes, because the UI asks for it every frame.
  let loaderCache = null;

  function loadersFrom(cityId) {
    if (!loaderCache) {
      loaderCache = new Map();
      for (const route of state.routes) {
        const pairs = [[route.a, route.b], [route.b, route.a]];
        for (const [from, to] of pairs) {
          if (!flowBetween(from, to)) continue;
          loaderCache.set(from, (loaderCache.get(from) || 0) + route.vehicles.length);
        }
      }
    }
    return loaderCache.get(cityId) || 0;
  }

  function invalidateLoaders() {
    loaderCache = null;
  }

  // How much a lane can actually fill a vehicle with, given what the producer made lately.
  // A producer's supply is shared between every vehicle queueing at its dock.
  function laneEstimate(flow, tierIndex, km, extraVehicles) {
    const tier = TIERS[tierIndex] || TIERS[0];
    const leg = legSeconds(tierIndex, km);
    const stock = state.stocks[flow.from];
    const supply = stock ? Math.max(stock.rate || 0, (stock.output || 0) / 600) : 0;
    const loaders = loadersFrom(flow.from) + (extraVehicles || 0);
    const share = supply / Math.max(1, loaders);
    const waitFor =
      share > 0
        ? Math.min(CONFIG.loadCeiling, Math.max(CONFIG.loadWait, tier.capacity / share))
        : CONFIG.loadCeiling;
    const units = Math.min(tier.capacity, share * waitFor);
    const cycle = 2 * leg + waitFor;
    const perUnit =
      flow.price *
      pressureMult(flow.to, flow.cargo) *
      demandFactor(flow.to, flow.cargo) *
      (1 - rivalShare(flow.to, flow.cargo)) *
      globalMultiplier();
    return {
      units,
      leg,
      cycle,
      supply,
      loaders,
      share,
      waitFor,
      perUnit,
      perRun: units * perUnit,
      rate: (units * perUnit) / cycle,
      starved: units < tier.capacity * 0.5,
    };
  }

  function routeInfo(route) {
    const a = town(route.a);
    const b = town(route.b);
    if (!a || !b) return null;

    const km = distanceKm(a, b);
    const out = flowBetween(route.a, route.b);
    const back = flowBetween(route.b, route.a);
    const slots = routeSlots(route, km);

    let rate = 0;
    let nextArrival = null;
    for (const vehicle of route.vehicles) {
      const leg = legSeconds(vehicle.tier, km);
      if (out) rate += laneEstimate(out, vehicle.tier, km).rate;
      if (back) rate += laneEstimate(back, vehicle.tier, km).rate;
      if (vehicle.moving) {
        const remaining = Math.max(0, leg - vehicle.t);
        nextArrival = nextArrival === null ? remaining : Math.min(nextArrival, remaining);
      }
    }

    const tier = route.vehicles.length ? route.vehicles[0].tier : 0;
    return {
      km,
      out,
      back,
      slots,
      count: route.vehicles.length,
      rate,
      nextArrival,
      cycle: 2 * legSeconds(tier, km) + CONFIG.loadWait,
    };
  }

  function incomePerSecond() {
    let total = 0;
    for (const route of state.routes) {
      const info = routeInfo(route);
      if (info) total += info.rate;
    }
    return total;
  }

  /* ------------------------------------------------------------- stock tick */

  function tickIndustry(cityId, dt) {
    const industry = industryOf(cityId);
    if (!industry) return;
    const stock = stockFor(cityId);
    const room = CONFIG.outputCap - stock.output;
    if (room <= 0) {
      stock.rate = 0;
      return;
    }

    const base = Math.min(industry.output * CONFIG.baseProduction, room / dt);
    let rate = base;

    if (industry.inputs) {
      let bonus = industry.output - industry.output * CONFIG.baseProduction;
      for (const [cargoId, need] of Object.entries(industry.inputs)) {
        const held = stock.inputs[cargoId] || 0;
        bonus = Math.min(bonus, held / (need * dt));
      }
      bonus = Math.min(bonus, (room - base * dt) / dt);
      if (bonus > 0) {
        for (const [cargoId, need] of Object.entries(industry.inputs)) {
          stock.inputs[cargoId] = Math.max(0, (stock.inputs[cargoId] || 0) - bonus * need * dt);
        }
        rate += bonus;
      }
    }

    stock.output += rate * dt;
    const alpha = Math.min(1, dt / 8);
    stock.rate = (stock.rate || 0) + (rate - (stock.rate || 0)) * alpha;
  }

  function addInputs(cityId, cargoId, units) {
    const industry = industryOf(cityId);
    if (!industry || !industry.inputs || !industry.inputs[cargoId]) return;
    const stock = stockFor(cityId);
    stock.inputs[cargoId] = Math.min(CONFIG.inputCap, (stock.inputs[cargoId] || 0) + units);
  }

  /* --------------------------------------------------------- deliveries */

  function deliver(route, vehicle, km) {
    if (!vehicle.load || !vehicle.cargo) return null;
    const destId = vehicle.dir === 0 ? route.b : route.a;
    const cargoId = vehicle.cargo;
    const units = vehicle.load;

    const price = pricePerUnit(cargoId, km);
    const share = rivalShare(destId, cargoId);
    const market =
      pressureMult(destId, cargoId) * demandFactor(destId, cargoId) * (1 - share) * globalMultiplier();
    const amount = units * price * market;

    state.cash += amount;
    state.totalEarned += amount;
    state.lifetimeEarned += amount;
    state.stats.deliveries += 1;
    state.stats.lostToRivals += units * price * market * (share > 0 ? share / (1 - share) : 0);

    const key = keyOf(destId, cargoId);
    state.pressure[key] = (state.pressure[key] || 0) + units / CONFIG.demandBuffer;
    if (state.rivals[key]) {
      state.rivals[key] = Math.max(0, state.rivals[key] - units * CONFIG.rivalReliefPerUnit);
    }
    addInputs(destId, cargoId, units);

    return {
      cityId: destId,
      cargo: cargoId,
      units,
      amount,
      company: town(route.a).id === destId ? town(route.b) : town(route.a),
    };
  }

  // Fill the vehicle at the dock. Returns true once it is full.
  function loadAtStation(route, vehicle) {
    const originId = vehicle.dir === 0 ? route.a : route.b;
    const flow = flowBetween(originId, vehicle.dir === 0 ? route.b : route.a);
    const capacity = (TIERS[vehicle.tier] || TIERS[0]).capacity;
    if (!flow) {
      vehicle.cargo = null;
      vehicle.load = 0;
      return true;
    }
    if (vehicle.cargo !== flow.cargo) {
      vehicle.cargo = flow.cargo;
      vehicle.load = 0;
    }
    const room = capacity - vehicle.load;
    if (room > 0) vehicle.load += takeCargo(originId, flow.cargo, room);
    return vehicle.load >= capacity;
  }

  /* ------------------------------------------------------------- vehicles */

  function tickVehicles(dt) {
    const fresh = [];
    for (const route of state.routes) {
      const km = routeKm(route);
      if (!km) continue;
      for (const vehicle of route.vehicles) {
        let travel = dt;
        if (!vehicle.moving) {
          const capacity = (TIERS[vehicle.tier] || TIERS[0]).capacity;
          const originId = vehicle.dir === 0 ? route.a : route.b;
          const stock = state.stocks[originId];
          const supply = stock ? Math.max(stock.rate || 0, 0.25) : 0.25;
          // A big vehicle waits longer at the dock so it can leave reasonably full.
          const waitLimit = Math.min(CONFIG.loadCeiling, Math.max(CONFIG.loadWait, capacity / supply));
          const waited = vehicle.wait || 0;
          vehicle.wait = waited + dt;
          const full = loadAtStation(route, vehicle);
          const ready = full || vehicle.wait >= waitLimit;
          if (!ready) continue;
          vehicle.moving = true;
          vehicle.t = 0;
          vehicle.wait = 0;
          travel = Math.max(0, dt - Math.max(0, waitLimit - waited));
        }

        const leg = legSeconds(vehicle.tier, km);
        vehicle.t += travel;
        let guard = 0;
        while (vehicle.t >= leg && guard < 40) {
          vehicle.t -= leg;
          guard += 1;
          const arrival = deliver(route, vehicle, km);
          if (arrival) fresh.push(arrival);
          vehicle.dir = vehicle.dir === 0 ? 1 : 0;
          vehicle.moving = false;
          vehicle.wait = 0;
          vehicle.load = 0;
          vehicle.cargo = null;
        }
      }
    }
    if (fresh.length) {
      arrivals = arrivals.concat(fresh).slice(-30);
    }
  }

  /* -------------------------------------------------------------- rivals */

  function tickRivals(dt) {
    for (const city of TOWNS) {
      for (const cargoId of CARGO_IDS) {
        if (!accepts(city.id, cargoId)) continue;
        const key = keyOf(city.id, cargoId);
        const target = rivalTarget(city.id, cargoId);
        const current = state.rivals[key] || 0;
        if (current < target) {
          state.rivals[key] = Math.min(target, current + CONFIG.rivalGrowth * dt);
        }
      }
    }
  }

  function decayPressure(dt) {
    const factor = Math.exp(-dt / CONFIG.demandDecaySeconds);
    for (const key of Object.keys(state.pressure)) {
      const next = state.pressure[key] * factor;
      if (next < 0.002) delete state.pressure[key];
      else state.pressure[key] = next;
    }
  }

  /* ---------------------------------------------------------- line buying */

  function buildCost(aId, bId) {
    const a = town(aId);
    const b = town(bId);
    if (!a || !b) return Infinity;
    return Math.round(
      CONFIG.routeBaseCost *
        Math.pow(distanceKm(a, b) / CONFIG.routeCostKm, CONFIG.routeCostExponent)
    );
  }

  function bestTierIndex() {
    let best = 0;
    for (let i = 0; i < TIERS.length; i += 1) {
      if (i === 0) continue;
      const gate = TECHS.find((tech) => tech.unlock === i);
      if (!gate || state.techs[gate.id]) best = i;
    }
    return best;
  }

  function tierUnlocked(index) {
    if (index <= 0) return true;
    const gate = TECHS.find((tech) => tech.unlock === index);
    return gate ? !!state.techs[gate.id] : true;
  }

  function buildInfo(aId, bId) {
    const a = town(aId);
    const b = town(bId);
    if (!a || !b || a.id === b.id) return { ok: false, reason: "Pick two different cities." };
    if (isLinked(a.id, b.id)) return { ok: false, reason: "Those cities are already linked." };

    const out = flowBetween(a.id, b.id);
    const back = flowBetween(b.id, a.id);
    if (!out && !back) {
      return {
        ok: false,
        reason: `${a.name} and ${b.name} have nothing to trade — no cargo chain connects them.`,
      };
    }

    const km = distanceKm(a, b);
    const tier = bestTierIndex();
    const lineCost = buildCost(a.id, b.id);
    const firstVehicle = TIERS[tier].cost;
    const total = lineCost + firstVehicle;
    const leg = legSeconds(tier, km);
    const outEst = out ? laneEstimate(out, tier, km, 1) : null;
    const backEst = back ? laneEstimate(back, tier, km, 1) : null;

    return {
      ok: true,
      a,
      b,
      km,
      out,
      back,
      outEst,
      backEst,
      projectedRate: (outEst ? outEst.rate : 0) + (backEst ? backEst.rate : 0),
      slots: routeSlots({ a: a.id, b: b.id }, km),
      tier,
      lineCost,
      firstVehicle,
      total,
      leg,
      cycle: outEst || backEst ? (outEst || backEst).cycle : 2 * leg + CONFIG.loadWait,
      affordable: state.cash >= total,
    };
  }

  function buildRoute(aId, bId) {
    const info = buildInfo(aId, bId);
    if (!info.ok) return { ok: false, message: info.reason };
    if (!info.affordable) return { ok: false, message: "Not enough cash for that line yet." };

    const vehicle = { tier: info.tier, dir: 0, t: 0, cargo: null, load: 0, moving: false, wait: 0 };
    const route = {
      id: `r${state.nextRouteId}`,
      a: info.a.id,
      b: info.b.id,
      openedAt: state.playtime,
      vehicles: [vehicle],
    };
    state.nextRouteId += 1;
    state.cash -= info.total;
    state.routes.push(route);
    state.stats.routesBuilt += 1;
    state.stats.vehicles += 1;
    invalidateLoaders();

    const cargoNames = [info.out, info.back]
      .filter(Boolean)
      .map((flow) => CARGO[flow.cargo].name)
      .join(" and ");
    return {
      ok: true,
      route,
      message: `${info.a.name} ↔ ${info.b.name} opened · hauling ${cargoNames}.`,
    };
  }

  function vehicleCost(route, tierIndex) {
    return Math.round(
      TIERS[tierIndex].cost * Math.pow(CONFIG.vehicleCostGrowth, route.vehicles.length)
    );
  }

  function buyInfo(routeId) {
    const route = routeById(routeId);
    if (!route) return { ok: false, reason: "Line not found." };
    const stats = routeInfo(route);
    const tier = bestTierIndex();
    const cost = vehicleCost(route, tier);
    return {
      ok: true,
      tier,
      cost,
      full: stats.count >= stats.slots,
      affordable: state.cash >= cost,
      slots: stats.slots,
      count: stats.count,
    };
  }

  function buyVehicle(routeId) {
    const info = buyInfo(routeId);
    if (!info.ok) return { ok: false, message: info.reason };
    if (info.full) return { ok: false, message: "That line is at capacity — open a new one." };
    if (!info.affordable) return { ok: false, message: "Not enough cash for another vehicle." };

    const route = routeById(routeId);
    const vehicle = { tier: info.tier, dir: 0, t: 0, cargo: null, load: 0, moving: false, wait: 0 };
    route.vehicles.push(vehicle);
    state.cash -= info.cost;
    state.stats.vehicles += 1;
    invalidateLoaders();

    return {
      ok: true,
      message: `${TIERS[info.tier].name} added to ${town(route.a).name} ↔ ${town(route.b).name}.`,
    };
  }

  function retrofitInfo(routeId) {
    const route = routeById(routeId);
    if (!route) return { ok: false, reason: "Line not found." };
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
    for (const vehicle of route.vehicles) {
      vehicle.tier = info.tier;
      const leg = legSeconds(info.tier, routeKm(route));
      if (vehicle.t > leg) vehicle.t = leg - 0.5;
    }
    state.cash -= info.cost;
    return { ok: true, message: `Refitted ${info.count} vehicle${info.count > 1 ? "s" : ""} to ${TIERS[info.tier].name}.` };
  }

  function closeInfo(routeId) {
    const route = routeById(routeId);
    if (!route) return { ok: false, reason: "Line not found." };
    let refund = 0;
    for (const vehicle of route.vehicles) refund += TIERS[vehicle.tier].cost;
    refund = Math.round(refund * CONFIG.scrapFactor);
    return { ok: true, refund, count: route.vehicles.length };
  }

  function closeRoute(routeId) {
    const route = routeById(routeId);
    if (!route) return { ok: false, message: "Line not found." };
    const info = closeInfo(routeId);
    state.routes = state.routes.filter((item) => item.id !== routeId);
    state.cash += info.refund;
    invalidateLoaders();
    return {
      ok: true,
      message: `${town(route.a).name} ↔ ${town(route.b).name} closed · ${info.refund} recovered.`,
    };
  }

  function isLinked(aId, bId) {
    return state.routes.some(
      (route) => (route.a === aId && route.b === bId) || (route.a === bId && route.b === aId)
    );
  }

  function routeById(id) {
    return state.routes.find((route) => route.id === id) || null;
  }

  /* --------------------------------------------------------------- techs */

  function techInfo(techId) {
    const index = TECHS.findIndex((tech) => tech.id === techId);
    if (index < 0) return { ok: false };
    const tech = TECHS[index];
    const owned = !!state.techs[tech.id];
    const previous = index > 0 ? TECHS[index - 1] : null;
    const lockedBy = previous && !state.techs[previous.id] ? previous : null;
    return { ok: true, tech, owned, lockedBy, affordable: state.cash >= tech.cost };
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

  /* --------------------------------------------------------------- office */

  function officeInfo(id) {
    const item = OFFICE.find((entry) => entry.id === id);
    if (!item) return { ok: false };
    const owned = !!state.office[id];
    return { ok: true, office: item, owned, affordable: state.shares >= item.shares, shares: state.shares };
  }

  function buyOffice(id) {
    const info = officeInfo(id);
    if (!info.ok) return { ok: false, message: "Unknown upgrade." };
    if (info.owned) return { ok: false, message: "Already on the payroll." };
    if (!info.affordable) {
      return { ok: false, message: `Needs ${info.office.shares} shares — go public to issue more.` };
    }
    state.shares -= info.office.shares;
    state.office[id] = true;
    return { ok: true, message: `${info.office.name} hired.` };
  }

  /* --------------------------------------------------------- automation */

  function bestOpening() {
    let best = null;
    for (let i = 0; i < TOWNS.length; i += 1) {
      for (let j = i + 1; j < TOWNS.length; j += 1) {
        if (isLinked(TOWNS[i].id, TOWNS[j].id)) continue;
        const info = buildInfo(TOWNS[i].id, TOWNS[j].id);
        if (!info.ok || info.projectedRate < 0.4) continue;
        const both = info.out && info.back ? 1.25 : 1;
        const score = (info.projectedRate * both) / Math.max(1, info.total);
        if (!best || score > best.score) best = { info, score };
      }
    }
    return best;
  }

  function runAutomation() {
    if (state.office.researchDirector) {
      for (const tech of TECHS) {
        const info = techInfo(tech.id);
        if (info.ok && !info.owned && !info.lockedBy && state.cash > tech.cost * 2) {
          buyTech(tech.id);
          break;
        }
      }
    }

    if (state.office.trafficManager) {
      for (const route of state.routes) {
        const info = retrofitInfo(route.id);
        if (info.ok && info.needed && state.cash > info.cost * 3) {
          retrofitRoute(route.id);
          break;
        }
      }
    }

    if (state.office.lineManager) {
      for (const route of state.routes) {
        const info = buyInfo(route.id);
        if (info.ok && !info.full && state.cash > info.cost * 3) {
          buyVehicle(route.id);
          break;
        }
      }
    }

    plannerClock += CONFIG.automationInterval;
    if (state.office.routePlanner && plannerClock >= 18) {
      plannerClock = 0;
      const pick = bestOpening();
      if (pick && pick.info.affordable && state.cash > pick.info.total * 1.2) {
        buildRoute(pick.info.a.id, pick.info.b.id);
      }
    }

    if (state.office.networkDirector && state.routes.length > 1) {
      const rated = state.routes
        .map((route) => ({ route, info: routeInfo(route) }))
        .filter((entry) => entry.info);
      const best = Math.max(...rated.map((entry) => entry.info.rate), 0);
      for (const entry of rated) {
        const age = state.playtime - (entry.route.openedAt || 0);
        if (best > 0 && entry.info.rate < best * 0.3 && age > 90) {
          closeRoute(entry.route.id);
          break;
        }
      }
    }
  }

  /* ----------------------------------------------------------- loop */

  function tick(dt) {
    if (!(dt > 0)) return 0;
    const before = state.lifetimeEarned;

    for (const city of TOWNS) tickIndustry(city.id, dt);
    tickVehicles(dt);

    secondClock += dt;
    if (secondClock >= 1) {
      const step = Math.min(secondClock, 10);
      secondClock = 0;
      tickRivals(step);
      decayPressure(step);
    }

    autoClock += dt;
    if (autoClock >= CONFIG.automationInterval) {
      autoClock = 0;
      runAutomation();
    }

    state.playtime += dt;
    return state.lifetimeEarned - before;
  }

  /* ----------------------------------------------------------- prestige */

  // Every float makes the next one a taller order.
  function prestigeThresholdNow() {
    return Math.round(CONFIG.prestigeThreshold * Math.pow(1.7, state.stats.prestiges));
  }

  function prestigePreview() {
    const threshold = prestigeThresholdNow();
    const gained = Math.floor(4 * Math.sqrt(state.totalEarned / threshold));
    return {
      available: state.totalEarned >= threshold,
      threshold,
      progress: clamp(state.totalEarned / threshold, 0, 1),
      gained: Math.max(0, gained),
      sharesAfter: state.shares + Math.max(0, gained),
      multNow: prestigeMultiplier(),
      multAfter: 1 + CONFIG.prestigeShareBonus * (state.shares + Math.max(0, gained)),
    };
  }

  function prestige() {
    const preview = prestigePreview();
    if (!preview.available || preview.gained <= 0) {
      return { ok: false, message: "Not enough revenue this run to go public." };
    }

    const lifetime = state.lifetimeEarned;
    const stats = {
      routesBuilt: state.stats.routesBuilt,
      vehicles: state.stats.vehicles,
      prestiges: state.stats.prestiges + 1,
      deliveries: state.stats.deliveries,
      lostToRivals: state.stats.lostToRivals,
    };

    state.shares = preview.sharesAfter;
    state.cash = CONFIG.startingCash;
    state.totalEarned = 0;
    state.lifetimeEarned = lifetime;
    state.routes = [];
    state.techs = {};
    state.stocks = {};
    state.pressure = {};
    state.rivals = {};
    state.stats = stats;
    state.nextRouteId = 1;
    state.playtime = 0;
    state.lastSeen = Date.now();
    invalidateLoaders();

    return {
      ok: true,
      gained: preview.gained,
      shares: state.shares,
      message: `Company floated — ${preview.gained} shares issued.`,
    };
  }

  /* ------------------------------------------------------- rival display */

  function rivalLanes(limit) {
    const lanes = [];
    for (const city of TOWNS) {
      for (const cargoId of CARGO_IDS) {
        const share = state.rivals[keyOf(city.id, cargoId)] || 0;
        if (share < 0.05) continue;
        const producer = TOWNS.find((item) => {
          const industry = industryOf(item.id);
          return industry && industry.produces === cargoId;
        });
        if (!producer || producer.id === city.id) continue;
        lanes.push({
          from: producer.id,
          to: city.id,
          cargo: cargoId,
          share,
          rival: rivalCompany(city.id, cargoId),
          km: distanceKm(producer, city),
        });
      }
    }
    lanes.sort((a, b) => b.share - a.share);
    return lanes.slice(0, limit || 12);
  }

  function contestedValue() {
    let lost = 0;
    for (const route of state.routes) {
      const info = routeInfo(route);
      if (!info) continue;
      for (const [flow, dir] of [[info.out, 0], [info.back, 1]]) {
        if (!flow) continue;
        lost += info.rate * 0.5 * flow.share;
      }
    }
    return lost;
  }

  /* ------------------------------------------------------------- saving */

  function freshState() {
    const stocks = {};
    for (const city of TOWNS) {
      if (city.industry) stocks[city.id] = { output: CONFIG.startStock, rate: 0, inputs: {} };
    }
    return {
      version: 3,
      cash: CONFIG.startingCash,
      totalEarned: 0,
      lifetimeEarned: 0,
      shares: 0,
      routes: [],
      techs: {},
      office: {},
      stocks,
      pressure: {},
      rivals: {},
      stats: { routesBuilt: 0, vehicles: 0, prestiges: 0, deliveries: 0, lostToRivals: 0 },
      nextRouteId: 1,
      playtime: 0,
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
      office: {},
      stocks: base.stocks,
      pressure: {},
      rivals: {},
      stats: {
        routesBuilt: Math.floor(safeNumber(raw.stats && raw.stats.routesBuilt, 0)),
        vehicles: Math.floor(safeNumber(raw.stats && raw.stats.vehicles, 0)),
        prestiges: Math.floor(safeNumber(raw.stats && raw.stats.prestiges, 0)),
        deliveries: Math.floor(safeNumber(raw.stats && raw.stats.deliveries, 0)),
        lostToRivals: safeNumber(raw.stats && raw.stats.lostToRivals, 0),
      },
      nextRouteId: Math.max(1, Math.floor(safeNumber(raw.nextRouteId, 1))),
      playtime: safeNumber(raw.playtime, 0),
      lastSeen: safeNumber(raw.lastSeen, Date.now()),
    };

    for (const tech of TECHS) if (raw.techs && raw.techs[tech.id]) next.techs[tech.id] = true;
    for (const item of OFFICE) if (raw.office && raw.office[item.id]) next.office[item.id] = true;

    if (raw.stocks && typeof raw.stocks === "object") {
      for (const city of TOWNS) {
        const stored = raw.stocks[city.id];
        if (!city.industry || !stored) continue;
        const stock = {
          output: clamp(safeNumber(stored.output, 0), 0, CONFIG.outputCap),
          rate: clamp(safeNumber(stored.rate, 0), 0, 400),
          inputs: {},
        };
        if (stored.inputs && typeof stored.inputs === "object") {
          for (const cargoId of CARGO_IDS) {
            if (stored.inputs[cargoId]) {
              stock.inputs[cargoId] = clamp(safeNumber(stored.inputs[cargoId], 0), 0, CONFIG.inputCap);
            }
          }
        }
        next.stocks[city.id] = stock;
      }
    }

    if (raw.pressure && typeof raw.pressure === "object") {
      for (const [key, value] of Object.entries(raw.pressure)) {
        if (typeof value === "number" && value > 0) next.pressure[key] = Math.min(value, 50);
      }
    }

    if (raw.rivals && typeof raw.rivals === "object") {
      for (const [key, value] of Object.entries(raw.rivals)) {
        if (typeof value === "number" && value > 0) {
          next.rivals[key] = clamp(value, 0, CONFIG.rivalMax);
        }
      }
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
            if (!(tier >= 0 && tier < TIERS.length)) continue;
            vehicles.push({
              tier: Math.floor(tier),
              dir: vehicle.dir === 1 ? 1 : 0,
              t: safeNumber(vehicle.t, 0),
              cargo: CARGO[vehicle.cargo] ? vehicle.cargo : null,
              load: safeNumber(vehicle.load, 0),
              moving: !!vehicle.moving,
              wait: safeNumber(vehicle.wait, 0),
            });
          }
        }
        next.routes.push({
          id: typeof route.id === "string" ? route.id : `r${next.nextRouteId++}`,
          a: route.a,
          b: route.b,
          openedAt: safeNumber(route.openedAt, 0),
          vehicles,
        });
      }
    }

    return next;
  }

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

    for (const city of TOWNS) {
      const stock = state.stocks[city.id];
      if (stock && !stock.inputs) stock.inputs = {};
    }
    state.routes.forEach((route) => {
      route.vehicles.forEach((vehicle) => {
        if (vehicle.dir === undefined) vehicle.dir = 0;
        if (vehicle.t === undefined) vehicle.t = 0;
      });
    });

    const now = Date.now();
    const away = Math.max(0, (now - state.lastSeen) / 1000);
    const rate = incomePerSecond();
    if (away > 60 && rate > 0) {
      const capped = Math.min(away, CONFIG.offlineCapSeconds);
      const earned = rate * capped * CONFIG.offlineEfficiency;
      state.cash += earned;
      state.totalEarned += earned;
      state.lifetimeEarned += earned;
      offlineReport = { seconds: away, capped, earned, efficiency: CONFIG.offlineEfficiency };
    }

    state.lastSeen = now;
    invalidateLoaders();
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
    arrivals = [];
    invalidateLoaders();
  }

  function consumeOfflineReport() {
    const report = offlineReport;
    offlineReport = null;
    return report;
  }

  function consumeArrivals() {
    const list = arrivals;
    arrivals = [];
    return list;
  }

  global.Game = {
    CONFIG,
    TOWNS,
    TIERS,
    TECHS,
    CARGO,
    INDUSTRIES,
    RIVALS,
    OFFICE,
    get state() {
      return state;
    },
    init,
    tick,
    save,
    reset,
    town,
    industryOf,
    cityDemand,
    demandFactor,
    accepts,
    routeById,
    distanceKm,
    legSeconds,
    pricePerUnit,
    pressureMult,
    rivalShare,
    rivalCompany,
    rivalLanes,
    contestedValue,
    flowBetween,
    routeInfo,
    incomePerSecond,
    globalMultiplier,
    techMultiplier,
    prestigeMultiplier,
    buildCost,
    bestTierIndex,
    tierUnlocked,
    prestigeThresholdNow,
    buildInfo,
    buildRoute,
    buyInfo,
    buyVehicle,
    retrofitInfo,
    retrofitRoute,
    closeInfo,
    closeRoute,
    techInfo,
    buyTech,
    officeInfo,
    buyOffice,
    prestigePreview,
    prestige,
    consumeOfflineReport,
    consumeArrivals,
    isLinked,
    routeKm,
  };
})(window);
