/* Freight Baron — industries, cargo chains, timed deliveries and saves. */
(function (global) {
  "use strict";

  const { TOWNS, INDUSTRIES, CARGO, DEMAND, TIERS, LEGACY_TIERS, TECHS, RIVALS, OFFICE, MILESTONES, LOANS, CONFIG } =
    global.FB_DATA;
  const EARTH_RADIUS_KM = 6371;

  const TOWN_BY_ID = new Map(TOWNS.map((t) => [t.id, t]));
  const TIER_INDEX = new Map(TIERS.map((t, i) => [t.id, i]));
  const CARGO_IDS = Object.keys(CARGO);

  let state = null;
  let offlineReport = null;
  let arrivals = [];
  let autoClock = 0;
  let plannerClock = 0;
  let dispatcherClock = 0;
  let secondClock = 0;
  let subsidyClock = 0;
  let milestoneUnlocks = [];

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

  // A city that has been served for a while grows: more demand, more passengers.
  // This is the Transport Tycoon town-growth loop, and it survives a flotation.
  function growthOf(cityId) {
    return clamp(state.growth[cityId] || 0, 0, CONFIG.growthMax);
  }

  function marketOf(cityId) {
    const city = TOWN_BY_ID.get(cityId);
    return city ? city.value * (1 + growthOf(cityId)) : 0;
  }

  function cityDemand(cityId, cargoId) {
    if (!TOWN_BY_ID.has(cityId)) return 0;
    return (DEMAND[cargoId] || 0) * marketOf(cityId);
  }

  function passengerRate(cityId) {
    return TOWN_BY_ID.has(cityId) ? CONFIG.passengerRate * marketOf(cityId) : 0;
  }

  function passengerPool(cityId) {
    const entry = state.passengers[cityId];
    return entry && Number.isFinite(entry.pool) ? Math.max(0, entry.pool) : 0;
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
    if (cargoId === "passengers") return passengerPool(cityId);
    const industry = industryOf(cityId);
    if (!industry || industry.produces !== cargoId) return 0;
    const stock = state.stocks[cityId];
    return Math.max(0, (stock && stock.output) || 0);
  }

  // How fast a producer can load one cargo, buffered stock included.
  function supplyRateOf(cityId, cargoId) {
    if (cargoId === "passengers") return passengerRate(cityId);
    const stock = state.stocks[cityId];
    return stock ? Math.max(stock.rate || 0, (stock.output || 0) / 600) : 0;
  }

  function takeCargo(cityId, cargoId, wanted) {
    const units = Math.min(wanted, Math.floor(availableAt(cityId, cargoId)));
    if (units <= 0) return 0;
    if (cargoId === "passengers") {
      const entry = state.passengers[cityId];
      if (entry) entry.pool = Math.max(0, entry.pool - units);
    } else {
      stockFor(cityId).output -= units;
    }
    return units;
  }

  /* ------------------------------------------------------------- pricing */

  function pricePerUnit(cargoId, km) {
    const cargo = CARGO[cargoId];
    if (!cargo) return 0;
    return cargo.value * (1 + km / CONFIG.haulKm);
  }

  // A load pays less the longer it took to reach its stop. The benchmark is the
  // slowest vehicle in the game, so a faster fleet keeps more of the sticker price.
  function paymentDecay(hauledKm, age) {
    const window = (CONFIG.decayWindowLegs * Math.max(1, hauledKm)) / TIERS[0].speed;
    return clamp(1 - Math.max(0, age) / Math.max(1, window), CONFIG.decayFloor, 1);
  }

  // Station ratings: service quality per city, decayed lazily on read. A city that
  // has never seen a vehicle sits at the neutral value, so a new line is not born punished.
  function stationRating(cityId, now) {
    const station = state.stations[cityId];
    if (!station) return CONFIG.ratingNeutral;
    const at = now === undefined ? state.playtime : now;
    const score = (station.score || 0) * Math.exp(-Math.max(0, at - station.at) / CONFIG.ratingMemorySeconds);
    const fresh = clamp(1 - Math.max(0, at - station.last) / CONFIG.ratingMemorySeconds, 0, 1);
    const freq = clamp(score / CONFIG.ratingCallsTarget, 0, 1);
    return CONFIG.ratingFloor + (1 - CONFIG.ratingFloor) * (0.55 * fresh + 0.45 * freq);
  }

  function recordCall(cityId, now) {
    const station = state.stations[cityId];
    if (!station) {
      state.stations[cityId] = { last: now, score: 1, at: now };
      return;
    }
    const decayed = (station.score || 0) * Math.exp(-Math.max(0, now - station.at) / CONFIG.ratingMemorySeconds);
    station.score = decayed + 1;
    station.last = now;
    station.at = now;
  }

  function stationFactor(cityId) {
    return 0.6 + 0.4 * stationRating(cityId, state.playtime);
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
    if (!from || !to || from.id === to.id) return null;

    // Freight first, then people: a city with nothing to sell still fills the
    // vehicle with passengers, so any two cities can be worth linking.
    let cargo = null;
    const industry = industryOf(fromId);
    if (industry && accepts(toId, industry.produces)) cargo = industry.produces;
    if (!cargo && accepts(toId, "passengers")) cargo = "passengers";
    if (!cargo) return null;

    const km = distanceKm(from, to);
    const share = rivalShare(toId, cargo);
    return {
      cargo,
      from: fromId,
      to: toId,
      km,
      price: pricePerUnit(cargo, km),
      steps: 1,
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

  // The first goal on the board not yet earned, for the panel that says what to do next.
  function nextMilestone() {
    for (const milestone of MILESTONES) {
      if (!state.milestones[milestone.id]) return milestone;
    }
    return null;
  }

  function milestoneMultiplier() {
    let bonus = 0;
    for (const milestone of MILESTONES) {
      if (state.milestones[milestone.id]) bonus += milestone.bonus;
    }
    return 1 + bonus;
  }

  function globalMultiplier() {
    return techMultiplier() * prestigeMultiplier() * milestoneMultiplier();
  }

  // A route is a closed loop of stops. `a`/`b` remain aliases of the first two stops
  // for the rest of Slice 1, so the UI and the automation keep working while the
  // simulation moves to stop lists underneath them.
  function stopsOf(route) {
    if (!route) return [];
    return Array.isArray(route.stops) && route.stops.length >= 2 ? route.stops : [];
  }

  function routeKm(route) {
    const stops = stopsOf(route);
    if (stops.length < 2) return 0;
    const a = town(stops[0]);
    const b = town(stops[1]);
    if (!a || !b) return 0;
    return distanceKm(a, b);
  }

  // Leg distances of the loop, cached on the route until the network changes.
  let legCache = new WeakMap();

  function legKm(route, index) {
    const stops = stopsOf(route);
    if (stops.length < 2) return 0;
    let legs = legCache.get(route);
    if (!legs) {
      legs = [];
      for (let i = 0; i < stops.length; i += 1) {
        const from = town(stops[i]);
        const to = town(stops[(i + 1) % stops.length]);
        legs.push(from && to ? distanceKm(from, to) : 0);
      }
      legCache.set(route, legs);
    }
    return legs[index % stops.length] || 0;
  }

  function loopKm(route) {
    const stops = stopsOf(route);
    let total = 0;
    for (let i = 0; i < stops.length; i += 1) total += legKm(route, i);
    return total;
  }

  /* ---------------------------------------------------------- route stats */

  // Vehicles already loading one cargo from a city, across every line it serves.
  // Cached until the network changes, because the UI asks for it every frame.
  let loaderCache = null;
  // Seconds between calls at a city, built from the same walk and cleared with it.
  let paceCache = null;

  function loadersFrom(cityId, cargoId) {
    if (!loaderCache) {
      loaderCache = new Map();
      for (const route of state.routes) {
        const stops = stopsOf(route);
        // Every stop on a loop loads for its own next accepting stop, so a milk run
        // shares its producer's supply just as a paired lane does.
        for (let index = 0; index < stops.length; index += 1) {
          const pick = nextLoad(route, index);
          if (!pick) continue;
          const key = keyOf(stops[index], pick.cargo);
          loaderCache.set(key, (loaderCache.get(key) || 0) + route.vehicles.length);
        }
      }
    }
    return loaderCache.get(keyOf(cityId, cargoId)) || 0;
  }

  function invalidateLoaders() {
    loaderCache = null;
    paceCache = null;
    legCache = new WeakMap();
  }

  // How often the network calls at a city: every line that serves it, by vehicles per cycle.
  // Cached with the loader count, because a card asks for it on every 0.4 s refresh and a
  // per-stop walk of the whole network would be the most expensive thing on the page.
  function stationGap(cityId) {
    if (!paceCache) {
      paceCache = new Map();
      for (const route of state.routes) {
        const count = route.vehicles.length;
        if (!count) continue;
        const info = routeInfo(route);
        if (!info || !(info.cycle > 0)) continue;
        const calls = count / info.cycle;
        for (const id of stopsOf(route)) paceCache.set(id, (paceCache.get(id) || 0) + calls);
      }
    }
    const calls = paceCache.get(cityId) || 0;
    return calls > 0 ? 1 / calls : null;
  }

  // What a city has to sell. Freight first, then people, exactly as a vehicle loads.
  function outgoingCargo(cityId) {
    const industry = industryOf(cityId);
    return industry ? industry.produces : "passengers";
  }

  // Units sitting on a dock right now: the industry's stock, or the queue of people.
  // Zero means a vehicle that calls there has nothing to take and will wait.
  function dockStock(cityId, cargoId) {
    const cargo = cargoId || outgoingCargo(cityId);
    if (!cargo) return 0;
    if (cargo === "passengers") {
      const entry = state.passengers[cityId];
      return Math.max(0, Math.floor(entry ? entry.pool : 0));
    }
    const stock = state.stocks[cityId];
    return stock ? Math.max(0, Math.floor(stock.output)) : 0;
  }

  // "every 45 s", "every 6 min", "every 2.5 h" — a gap a new player can picture.
  function gapWords(seconds) {
    const total = Math.max(1, Math.round(seconds));
    if (total < 90) return `every ${total} s`;
    if (total < 5400) return `every ${Math.round(total / 60)} min`;
    return `every ${(total / 3600).toFixed(1)} h`;
  }

  // How much a lane can actually fill a vehicle with, given what the producer made lately.
  // A producer's supply is shared between every vehicle queueing at its dock.
  function laneEstimate(flow, tierIndex, km, extraVehicles) {
    const tier = TIERS[tierIndex] || TIERS[0];
    const leg = legSeconds(tierIndex, km);
    const supply = supplyRateOf(flow.from, flow.cargo);
    const loaders = loadersFrom(flow.from, flow.cargo) + (extraVehicles || 0);
    const share = supply / Math.max(1, loaders);
    const waitFor =
      share > 0
        ? Math.min(CONFIG.loadCeiling, Math.max(CONFIG.loadWait, tier.capacity / share))
        : CONFIG.loadCeiling;
    const units = Math.min(tier.capacity, share * waitFor);
    const cycle = 2 * leg + waitFor;
    const perUnit =
      flow.price *
      stationFactor(flow.to) *
      paymentDecay(km, leg) *
      pressureMult(flow.to, flow.cargo) *
      demandFactor(flow.to, flow.cargo) *
      (1 - rivalShare(flow.to, flow.cargo)) *
      globalMultiplier() *
      CONFIG.networkValueScale;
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

  // Projection of one vehicle's steady-state earnings on a route. Two stops use the
  // calibrated pair model; three or more walk the loop and charge every leg, including
  // the empty ones, because a badly ordered milk run really does spend time earning nothing.
  function routePlan(route, tierIndex) {
    const stops = stopsOf(route);
    const n = stops.length;
    if (n < 2) return null;
    const tier = TIERS[tierIndex] || TIERS[0];
    const boost = routeBoost(route);
    const legs = [];
    for (let i = 0; i < n; i += 1) {
      legs.push({ from: stops[i], to: stops[(i + 1) % n], km: legKm(route, i), cargo: null });
    }

    if (n === 2) {
      const km = legs[0].km;
      const out = flowBetween(stops[0], stops[1]);
      const back = flowBetween(stops[1], stops[0]);
      const outEst = out ? laneEstimate(out, tierIndex, km) : null;
      const backEst = back ? laneEstimate(back, tierIndex, km) : null;
      if (outEst) legs[0].cargo = out.cargo;
      if (backEst) legs[1].cargo = back.cargo;
      legs[0].rate = outEst ? outEst.rate : 0;
      legs[1].rate = backEst ? backEst.rate : 0;
      return {
        km: 2 * km,
        cycle: 2 * legSeconds(tierIndex, km) + CONFIG.loadWait,
        rate: (outEst ? outEst.rate : 0) + (backEst ? backEst.rate : 0),
        legs,
      };
    }

    let time = 0;
    let revenue = 0;
    let legsDone = 0;
    let guard = 0;
    let index = 0;
    const legValue = new Array(n).fill(0);
    const legTime = new Array(n).fill(0);
    while (legsDone < n && guard < n * 2) {
      guard += 1;
      const pick = nextLoad(route, index);
      if (!pick) {
        const km = legKm(route, index);
        const seconds = legSeconds(tierIndex, km);
        time += seconds;
        legTime[index] += seconds;
        legs.splice(legsDone, 1, { from: stops[index], to: stops[(index + 1) % n], km, cargo: null });
        legsDone += 1;
        index = (index + 1) % n;
        continue;
      }

      const supply = Math.max(supplyRateOf(stops[index], pick.cargo), 0.05);
      const waitFor = Math.min(CONFIG.loadCeiling, Math.max(CONFIG.loadWait, tier.capacity / supply));
      const units = Math.min(tier.capacity, supply * waitFor);
      let hauled = 0;
      let age = 0;
      for (let k = 0; k < pick.steps; k += 1) {
        const legIndex = (index + k) % n;
        const km = legKm(route, legIndex);
        const seconds = legSeconds(tierIndex, km);
        hauled += km;
        age += seconds;
        legTime[legIndex] += seconds;
        legs.splice(legsDone + k, 1, { from: stops[legIndex], to: stops[(legIndex + 1) % n], km, cargo: pick.cargo });
      }
      legsDone += pick.steps;
      time += waitFor + age;
      legTime[index] += waitFor; // the wait belongs to the leg you waited on

      const destId = stops[pick.toIndex];
      const haulRevenue =
        units *
        pricePerUnit(pick.cargo, hauled) *
        stationFactor(destId) *
        paymentDecay(hauled, age) *
        pressureMult(destId, pick.cargo) *
        demandFactor(destId, pick.cargo) *
        (1 - rivalShare(destId, pick.cargo)) *
        globalMultiplier() *
        boost *
        CONFIG.networkValueScale;
      revenue += haulRevenue;
      // Split a haul across the legs it rode by distance, so each row's rate is its own.
      for (let k = 0; k < pick.steps && hauled > 0; k += 1) {
        const legIndex = (index + k) % n;
        legValue[legIndex] += (haulRevenue * legKm(route, legIndex)) / hauled;
      }
      index = pick.toIndex;
    }

    for (let i = 0; i < n; i += 1) {
      legs[i].rate = legTime[i] > 0 ? legValue[i] / legTime[i] : 0;
    }

    return { km: loopKm(route), cycle: time, rate: time > 0 ? revenue / time : 0, legs };
  }

  function routeInfo(route) {
    const stops = stopsOf(route);
    if (stops.length < 2) return null;

    const out = stops.length === 2 ? flowBetween(stops[0], stops[1]) : null;
    const back = stops.length === 2 ? flowBetween(stops[1], stops[0]) : null;

    let rate = 0;
    let nextArrival = null;
    let firstPlan = null;
    for (const vehicle of route.vehicles) {
      const plan = routePlan(route, vehicle.tier);
      if (plan) {
        rate += plan.rate;
        if (!firstPlan) firstPlan = plan;
      }
      if (vehicle.moving) {
        const leg = legSeconds(vehicle.tier, legKm(route, vehicle.stopIndex));
        const remaining = Math.max(0, leg - vehicle.t);
        nextArrival = nextArrival === null ? remaining : Math.min(nextArrival, remaining);
      }
    }
    if (!firstPlan) firstPlan = routePlan(route, route.vehicles.length ? route.vehicles[0].tier : 0);
    return {
      km: routeKm(route),
      stops,
      out,
      back,
      count: route.vehicles.length,
      rate,
      nextArrival,
      cycle: firstPlan ? firstPlan.cycle : 0,
      legs: firstPlan ? firstPlan.legs : [],
    };
  }

  // Plain-language reasons a line is not paying what it used to.
  function routeHints(route) {
    const info = routeInfo(route);
    if (!info) return [];

    const tierIndex = route.vehicles.reduce((best, vehicle) => Math.max(best, vehicle.tier), 0);
    const tierName = TIERS[tierIndex].name;
    const hints = [];

    for (const flow of [info.out, info.back]) {
      if (!flow) continue;
      const est = laneEstimate(flow, tierIndex, info.km);
      const cargo = CARGO[flow.cargo].name.toLowerCase();

      if (est.starved) {
        hints.push(
          `${town(flow.from).name} cannot fill a ${tierName} — ${cargo} supply is ${est.supply.toFixed(
            1
          )}/s across ${est.loaders} vehicle${est.loaders === 1 ? "" : "s"}.`
        );
      }

      const glut = 1 - pressureMult(flow.to, flow.cargo);
      if (glut > 0.12) {
        hints.push(
          `${town(flow.to).name} is glutted — ${cargo} pays ${Math.round(glut * 100)}% less until the surplus clears.`
        );
      }

      if (flow.share > 0.1) {
        hints.push(
          `${flow.rival.name} takes ${Math.round(flow.share * 100)}% of every load into ${town(flow.to).name}.`
        );
      }
    }

    if (!hints.length && info.count === 0) hints.push("No vehicles on this line yet.");

    // Why a rating falls: the stop that waits longest between calls. Only when the rating
    // has already slipped, so a fresh line is not told off before anyone has driven it.
    let thinnest = null;
    for (const cityId of info.stops) {
      const rating = stationRating(cityId, state.playtime);
      if (rating >= 0.7) continue;
      const gap = stationGap(cityId);
      if (gap === null || gap < 90) continue;
      if (!thinnest || gap > thinnest.gap) thinnest = { cityId, gap, rating };
    }
    if (thinnest) {
      // "Falling" only when the rating would be lower a minute from now with no call.
      const falling = stationRating(thinnest.cityId, state.playtime + 60) < thinnest.rating;
      hints.push(
        `${town(thinnest.cityId).name} gets a vehicle ${gapWords(thinnest.gap)} — its rating is ${
          falling ? "falling" : "low"
        }. Add a vehicle to call more often.`
      );
    }

    // Why a refit pays: the shortest leg loses the most of its price to handling and slow
    // hauling, and the best vehicle you have researched keeps more of it.
    const better = bestTierIndex();
    if (info.count > 0 && better > tierIndex) {
      let worst = null;
      for (let i = 0; i < info.stops.length; i += 1) {
        const km = legKm(route, i);
        if (!(km > 0)) continue;
        const keep = paymentDecay(km, legSeconds(tierIndex, km));
        if (!worst || keep < worst.keep) {
          worst = { from: info.stops[i], to: info.stops[(i + 1) % info.stops.length], km, keep };
        }
      }
      if (worst) {
        const betterKeep = paymentDecay(worst.km, legSeconds(better, worst.km));
        if (betterKeep - worst.keep >= 0.05) {
          hints.push(
            `On ${town(worst.from).name} → ${town(worst.to).name} a ${tierName} keeps ${Math.round(
              worst.keep * 100
            )}% of the price — a ${TIERS[better].name} keeps ${Math.round(betterKeep * 100)}%.`
          );
        }
      }
    }

    return hints.slice(0, 4);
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

  /* --------------------------------------------------------- passengers */

  // People queue at every city and their pool refills with the market size.
  function tickPassengers(dt) {
    for (const city of TOWNS) {
      let entry = state.passengers[city.id];
      if (!entry) entry = state.passengers[city.id] = { pool: 0 };
      const cap = CONFIG.passengerBuffer * Math.max(0.6, marketOf(city.id));
      if (entry.pool >= cap) continue;
      entry.pool = Math.min(cap, entry.pool + passengerRate(city.id) * dt);
    }
  }

  // Every delivery develops the town that receives it, so a well-served city
  // becomes a better market: more demand, more passengers, better prices.
  function growCity(cityId, units) {
    const city = TOWN_BY_ID.get(cityId);
    if (!city || !(units > 0)) return;
    const current = growthOf(cityId);
    if (current >= CONFIG.growthMax) return;
    const step = (units * CONFIG.growthPerUnit) / Math.max(0.6, city.value);
    state.growth[cityId] = Math.min(CONFIG.growthMax, current + step);
  }

  /* ---------------------------------------------------------- subsidies */

  // A subsidised lane pays a bonus on top of its takings for a while.
  function routeBoost(route) {
    if (!route || !route.boostUntil) return 1;
    return state.playtime < route.boostUntil ? 1 + CONFIG.subsidyBoost : 1;
  }

  /* --------------------------------------------------------- deliveries */

  function deliver(route, vehicle) {
    if (!vehicle.load || !vehicle.cargo) return null;
    const stops = stopsOf(route);
    if (vehicle.target !== vehicle.stopIndex) return null;
    const destId = stops[vehicle.stopIndex];
    if (!destId) return null;
    const cargoId = vehicle.cargo;
    const units = vehicle.load;

    // A load pays for the distance it actually rode, not just the last leg, and the
    // clock runs from the moment it left the loading dock.
    const hauled = Math.max(0, vehicle.hauledKm || 0);
    const loadedAt = Number.isFinite(vehicle.loadedAt) ? vehicle.loadedAt : state.playtime;
    const age = Math.max(0, state.playtime - loadedAt);
    const price = pricePerUnit(cargoId, hauled);
    const share = rivalShare(destId, cargoId);
    const factor = stationFactor(destId);
    const market =
      factor *
      paymentDecay(hauled, age) *
      pressureMult(destId, cargoId) *
      demandFactor(destId, cargoId) *
      (1 - share) *
      globalMultiplier() *
      CONFIG.networkValueScale *
      routeBoost(route);
    const amount = units * price * market;

    recordCall(destId, state.playtime);
    state.cash += amount;
    state.totalEarned += amount;
    state.lifetimeEarned += amount;
    state.stats.deliveries += 1;
    if (cargoId === "passengers") state.stats.passengerDeliveries += units;
    state.stats.lostToRivals += units * price * market * (share > 0 ? share / (1 - share) : 0);

    const key = keyOf(destId, cargoId);
    state.pressure[key] = (state.pressure[key] || 0) + units / CONFIG.demandBuffer;
    if (state.rivals[key]) {
      state.rivals[key] = Math.max(0, state.rivals[key] - units * CONFIG.rivalReliefPerUnit);
    }
    addInputs(destId, cargoId, units);
    growCity(destId, units);

    const company = stops[(vehicle.stopIndex - 1 + stops.length) % stops.length];
    vehicle.load = 0;
    vehicle.cargo = null;
    vehicle.target = null;
    vehicle.hauledKm = 0;

    return {
      cityId: destId,
      cargo: cargoId,
      units,
      amount,
      hauled,
      age,
      company: town(company) || town(destId),
    };
  }

  // What a vehicle standing at `index` should take: the best-paying cargo this stop
  // makes that a later stop on the loop accepts. Cargo is never loaded for a stop it
  // cannot be sold at, so a load can always be delivered.
  function nextLoad(route, index) {
    const stops = stopsOf(route);
    const n = stops.length;
    if (n < 2) return null;
    const fromId = stops[index];
    const industry = industryOf(fromId);
    const cargos = [];
    if (industry) cargos.push(industry.produces);
    cargos.push("passengers");

    let best = null;
    for (const cargoId of cargos) {
      if (availableAt(fromId, cargoId) <= 0 && supplyRateOf(fromId, cargoId) <= 0) continue;
      for (let step = 1; step < n; step += 1) {
        const toIndex = (index + step) % n;
        if (!accepts(stops[toIndex], cargoId)) continue;
        let km = 0;
        for (let k = 0; k < step; k += 1) km += legKm(route, (index + k) % n);
        const value = CARGO[cargoId].value * (1 + km / CONFIG.haulKm);
        if (!best || value > best.value) best = { cargo: cargoId, toIndex, km, value, steps: step };
        break;
      }
    }
    return best;
  }

  // Fill the vehicle at the dock. Returns true once it is full (or has nothing to take).
  function loadAtStation(route, vehicle) {
    const stops = stopsOf(route);
    const originId = stops[vehicle.stopIndex];
    const capacity = (TIERS[vehicle.tier] || TIERS[0]).capacity;
    // An empty vehicle has not carried anything yet, whatever label is still on it
    // from a stop that had no stock: distance only accrues while a load is aboard.
    if (!vehicle.load) vehicle.hauledKm = 0;
    const pick = nextLoad(route, vehicle.stopIndex);
    if (!pick) {
      vehicle.cargo = null;
      vehicle.target = null;
      vehicle.load = 0;
      return true;
    }
    if (vehicle.cargo !== pick.cargo || vehicle.target !== pick.toIndex) {
      vehicle.cargo = pick.cargo;
      vehicle.target = pick.toIndex;
      vehicle.load = 0;
      vehicle.hauledKm = 0;
    }
    const room = capacity - vehicle.load;
    if (room > 0) vehicle.load += takeCargo(originId, pick.cargo, room);
    return vehicle.load >= capacity;
  }

  /* ------------------------------------------------------------- vehicles */

  function tickVehicles(dt) {
    const fresh = [];
    for (const route of state.routes) {
      const stops = stopsOf(route);
      const n = stops.length;
      if (n < 2) continue;
      for (const vehicle of route.vehicles) {
        let travel = dt;
        if (!vehicle.moving) {
          // A vehicle that ARRIVED with cargo for a stop further round the loop passes
          // through without loading. It is not enough to test `load > 0`: a vehicle
          // part-way through loading at this very stop also has a load.
          const carrying = !!vehicle.passThrough;
          vehicle.passThrough = false;
          if (carrying) {
            vehicle.wait = 0;
          } else {
            const capacity = (TIERS[vehicle.tier] || TIERS[0]).capacity;
            const originId = stops[vehicle.stopIndex];
            const pick = nextLoad(route, vehicle.stopIndex);
            const supply = pick ? Math.max(supplyRateOf(originId, pick.cargo), 0.05) : 0.25;
            // A big vehicle waits longer at the dock so it can leave reasonably full.
            const waitLimit = Math.min(CONFIG.loadCeiling, Math.max(CONFIG.loadWait, capacity / supply));
            const waited = vehicle.wait || 0;
            vehicle.wait = waited + dt;
            const full = loadAtStation(route, vehicle);
            const ready = full || vehicle.wait >= waitLimit;
            if (!ready) continue;
            travel = Math.max(0, dt - Math.max(0, waitLimit - waited));
            vehicle.wait = 0;
            vehicle.loadedAt = state.playtime;
          }
          vehicle.moving = true;
          vehicle.t = 0;
        }

        const km = legKm(route, vehicle.stopIndex);
        if (!(km > 0)) {
          vehicle.moving = false;
          continue;
        }
        const leg = legSeconds(vehicle.tier, km);
        vehicle.t += travel;
        if (vehicle.t < leg) continue;

        // One stop per tick: a long dt costs travel but never skips a dock.
        vehicle.t = 0;
        vehicle.stopIndex = (vehicle.stopIndex + 1) % n;
        vehicle.moving = false;
        vehicle.wait = 0;
        if (vehicle.load > 0 && vehicle.cargo) vehicle.hauledKm = (vehicle.hauledKm || 0) + km;
        const arrival = deliver(route, vehicle);
        if (arrival) fresh.push(arrival);
        vehicle.passThrough = !!(vehicle.cargo && vehicle.load > 0);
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
        // Rivals fight over freight, not the bus service.
        if (cargoId === "passengers") continue;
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
      tier,
      lineCost,
      firstVehicle,
      total,
      leg,
      cycle: outEst || backEst ? (outEst || backEst).cycle : 2 * leg + CONFIG.loadWait,
      affordable: state.cash >= total,
    };
  }

  function newVehicle(tier) {
    return {
      tier,
      stopIndex: 0,
      t: 0,
      cargo: null,
      target: null,
      load: 0,
      hauledKm: 0,
      loadedAt: 0,
      moving: false,
      wait: 0,
      passThrough: false,
    };
  }

  // Price and projection for inserting one city into a route. Pure: no cash moves and
  // the route is untouched, so the bot can price every candidate before choosing.
  function stopPlan(route, stops) {
    const probe = {
      id: route.id,
      stops,
      vehicles: route.vehicles,
      boostUntil: route.boostUntil,
      openedAt: route.openedAt,
    };
    const tiers = route.vehicles.map((vehicle) => vehicle.tier);
    const tierIndex = tiers.length ? Math.max.apply(null, tiers) : bestTierIndex();
    const plan = routePlan(probe, tierIndex);
    return plan ? plan.rate * Math.max(1, route.vehicles.length) : 0;
  }

  // A stop is worth pricing only if something on the line trades with it either way.
  function stopConnects(before, cityId, after) {
    return Boolean(
      flowBetween(before, cityId) ||
        flowBetween(cityId, before) ||
        flowBetween(cityId, after) ||
        flowBetween(after, cityId)
    );
  }

  function addStopInfo(routeId, cityId, position) {
    const route = routeById(routeId);
    if (!route) return { ok: false, reason: "Line not found." };
    const stops = stopsOf(route);
    if (!TOWN_BY_ID.has(cityId)) return { ok: false, reason: "Unknown city." };
    if (stops.includes(cityId)) return { ok: false, reason: "That city is already on this line." };
    if (stops.length >= CONFIG.maxStops) {
      return { ok: false, reason: `A line takes at most ${CONFIG.maxStops} stops.` };
    }

    const pos = clamp(Math.floor(safeNumber(position, stops.length)), 0, stops.length);
    const nextStops = stops.slice();
    nextStops.splice(pos, 0, cityId);

    const before = stops[(pos - 1 + stops.length) % stops.length];
    const after = stops[pos % stops.length];
    if (!stopConnects(before, cityId, after)) {
      return { ok: false, reason: "Nothing on that line would trade with this city." };
    }

    const fee = Math.round((buildCost(before, cityId) + buildCost(cityId, after)) * 0.5);
    return {
      ok: true,
      fee,
      position: pos,
      stops: nextStops,
      currentRate: stopPlan(route, stops),
      projectedRate: stopPlan(route, nextStops),
    };
  }

  // Every vehicle keeps pointing at the same cities after the stop list changes: a load
  // whose destination is gone is dropped rather than delivered at the wrong stop.
  function remapStops(route, nextStops) {
    const oldStops = stopsOf(route);
    for (const vehicle of route.vehicles) {
      const atCity = oldStops[vehicle.stopIndex];
      const targetCity =
        vehicle.target === null || vehicle.target === undefined ? null : oldStops[vehicle.target];

      const atIndex = nextStops.indexOf(atCity);
      vehicle.stopIndex = atIndex >= 0 ? atIndex : Math.min(vehicle.stopIndex, nextStops.length - 1);

      if (targetCity !== null) {
        const targetIndex = nextStops.indexOf(targetCity);
        if (targetIndex < 0 || targetIndex === vehicle.stopIndex) {
          vehicle.target = null;
          vehicle.cargo = null;
          vehicle.load = 0;
          vehicle.hauledKm = 0;
        } else {
          vehicle.target = targetIndex;
        }
      }
    }
    route.stops = nextStops.slice();
  }

  // The best third city for a pair, priced by the same routePlan the card uses.
  function stopSuggestion(fromId, toId) {
    if (!TOWN_BY_ID.has(fromId) || !TOWN_BY_ID.has(toId) || fromId === toId) return null;
    const base = buildInfo(fromId, toId);
    if (!base.ok) return null;

    const tierIndex = base.tier;
    const probe = (stops) => routePlan({ id: "probe", stops, vehicles: [] }, tierIndex);
    const basePlan = probe([fromId, toId]);
    if (!basePlan || !(basePlan.rate > 0)) return null;

    let best = null;
    for (const city of TOWNS) {
      if (city.id === fromId || city.id === toId) continue;
      // Appended at the end of the loop, which is where the card's own Add puts it, and
      // refused when nothing on the line would trade with it, exactly as addStopInfo does.
      if (!stopConnects(toId, city.id, fromId)) continue;

      const plan = probe([fromId, toId, city.id]);
      if (!plan) continue;
      const extra = plan.rate - basePlan.rate;
      if (!(extra > 0)) continue;

      if (!best || extra > best.extra) {
        const fee = Math.round((buildCost(toId, city.id) + buildCost(city.id, fromId)) * 0.5);
        best = { city, extra, fee, payback: fee / extra };
      }
    }
    return best;
  }

  function addStop(routeId, cityId, position) {
    const info = addStopInfo(routeId, cityId, position);
    if (!info.ok) return { ok: false, message: info.reason };
    if (state.cash < info.fee) {
      return { ok: false, message: `Not enough cash for the survey ($${info.fee}).` };
    }

    const route = routeById(routeId);
    remapStops(route, info.stops);
    state.cash -= info.fee;
    invalidateLoaders();
    return {
      ok: true,
      route,
      fee: info.fee,
      message: `${town(cityId).name} added to ${town(route.stops[0]).name} ↔ ${town(route.stops[1]).name}.`,
    };
  }

  function moveStop(routeId, from, to) {
    const route = routeById(routeId);
    if (!route) return { ok: false, message: "Line not found." };
    const stops = stopsOf(route);
    if (stops.length < 3) return { ok: false, message: "A two-stop line has only one order." };

    // A position from the UI can be anything; clamp it into the loop rather than refuse.
    const start = clamp(Math.trunc(Number(from) || 0), 0, stops.length - 1);
    const end = clamp(Math.trunc(Number(to) || 0), 0, stops.length - 1);
    if (start === end) return { ok: true, message: "Nothing to move." };

    const nextStops = stops.slice();
    const moved = nextStops.splice(start, 1)[0];
    nextStops.splice(end, 0, moved);
    remapStops(route, nextStops);
    invalidateLoaders();
    return { ok: true, message: `${town(moved) ? town(moved).name : moved} moved.` };
  }

  function removeStop(routeId, position) {
    const route = routeById(routeId);
    if (!route) return { ok: false, message: "Line not found." };
    const stops = stopsOf(route);
    if (stops.length <= 2) return { ok: false, message: "A line needs at least two stops." };

    const pos = clamp(Math.floor(safeNumber(position, 0)), 0, stops.length - 1);
    const nextStops = stops.slice();
    const removed = nextStops.splice(pos, 1)[0];
    remapStops(route, nextStops);
    invalidateLoaders();
    return { ok: true, removed, message: `${town(removed) ? town(removed).name : removed} removed.` };
  }

  function buildRoute(aId, bId) {
    const info = buildInfo(aId, bId);
    if (!info.ok) return { ok: false, message: info.reason };
    if (!info.affordable) return { ok: false, message: "Not enough cash for that line yet." };

    const vehicle = newVehicle(info.tier);
    const route = {
      id: `r${state.nextRouteId}`,
      stops: [info.a.id, info.b.id],
      openedAt: state.playtime,
      vehicles: [vehicle],
    };
    state.nextRouteId += 1;
    state.cash -= info.total;
    state.routes.push(route);
    state.stats.routesBuilt += 1;
    state.stats.vehicles += 1;
    invalidateLoaders();

    const subsidy = claimSubsidy(route);

    const cargoNames = [info.out, info.back]
      .filter(Boolean)
      .map((flow) => CARGO[flow.cargo].name)
      .join(" and ");
    return {
      ok: true,
      route,
      message: `${info.a.name} ↔ ${info.b.name} opened · hauling ${cargoNames}.${
        subsidy ? ` Subsidy paid ${Math.round(subsidy)}.` : ""
      }`,
    };
  }

  function vehicleCost(route, tierIndex, extra = 0) {
    return Math.round(
      TIERS[tierIndex].cost * Math.pow(CONFIG.vehicleCostGrowth, route.vehicles.length + extra)
    );
  }

  // What one Fill tap buys right now, priced on the real cost curve and capped
  // by both the vehicle limit and the share of cash a single tap may commit.
  function fillInfo(routeId) {
    const route = routeById(routeId);
    if (!route) return { ok: false, count: 0, total: 0 };
    const tier = bestTierIndex();
    const budget = state.cash * CONFIG.fillShare;
    let count = 0;
    let total = 0;
    while (count < CONFIG.fillMax) {
      const cost = vehicleCost(route, tier, count);
      if (total + cost > budget) break;
      total += cost;
      count += 1;
    }
    return { ok: true, tier, count, total };
  }

  function buyInfo(routeId) {
    const route = routeById(routeId);
    if (!route) return { ok: false, reason: "Line not found." };
    const tier = bestTierIndex();
    const cost = vehicleCost(route, tier);
    return { ok: true, tier, cost, affordable: state.cash >= cost, count: route.vehicles.length };
  }

  function buyVehicle(routeId) {
    const info = buyInfo(routeId);
    if (!info.ok) return { ok: false, message: info.reason };
    if (!info.affordable) return { ok: false, message: "Not enough cash for another vehicle." };

    const route = routeById(routeId);
    const vehicle = newVehicle(info.tier);
    route.vehicles.push(vehicle);
    state.cash -= info.cost;
    state.stats.vehicles += 1;
    invalidateLoaders();

    return {
      ok: true,
      message: `${TIERS[info.tier].name} added to ${town(route.stops[0]).name} ↔ ${town(route.stops[1]).name}.`,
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
      message: `${town(route.stops[0]).name} ↔ ${town(route.stops[1]).name} closed · ${info.refund} recovered.`,
    };
  }

  function isLinked(aId, bId) {
    return state.routes.some(
      (route) => {
        const stops = stopsOf(route);
        for (let i = 0; i < stops.length; i += 1) {
          const from = stops[i];
          const to = stops[(i + 1) % stops.length];
          if ((from === aId && to === bId) || (from === bId && to === aId)) return true;
        }
        return false;
      }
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
    const cashCost = item.cash || 0;
    const sharesCost = item.shares || 0;
    return {
      ok: true,
      office: item,
      owned,
      affordable: state.cash >= cashCost && state.shares >= sharesCost,
      shares: state.shares,
      cashCost,
      sharesCost,
      shortCash: Math.max(0, cashCost - state.cash),
      shortShares: Math.max(0, sharesCost - state.shares),
    };
  }

  function buyOffice(id) {
    const info = officeInfo(id);
    if (!info.ok) return { ok: false, message: "Unknown upgrade." };
    if (info.owned) return { ok: false, message: "Already on the payroll." };
    if (!info.affordable) {
      const need = [];
      if (info.shortShares > 0) need.push(`${info.office.shares} shares`);
      if (info.shortCash > 0) need.push(`${dollars(info.shortCash)} more cash`);
      return { ok: false, message: `Needs ${need.join(" and ")}.` };
    }
    state.shares -= info.sharesCost;
    state.cash -= info.cashCost;
    state.office[id] = true;
    return { ok: true, message: `${info.office.name} hired.` };
  }

  function dollars(value) {
    return `$${Math.round(value).toLocaleString("en-US")}`;
  }

  /* --------------------------------------------------------------- loans */

  // One loan at a time. The fee is a share of the principal that grows across the term,
  // so a player who repays early pays less. Nothing is ever taken from cash by force,
  // so a loan can never push a company below zero or into a spiral.
  function loanInfo() {
    const offers = LOANS.map((entry) => ({
      ...entry,
      feeAmount: Math.round(entry.amount * entry.fee),
    }));
    const def = state.loan ? LOANS.find((entry) => entry.id === state.loan.id) : null;
    if (!def) return { active: null, offers, canBorrow: true };
    const progress = clamp((state.playtime - state.loan.takenAt) / def.termSeconds, 0, 1);
    const owed = Math.round(def.amount * (1 + def.fee * progress));
    return {
      active: {
        ...def,
        progress,
        owed,
        feeAmount: Math.round(def.amount * def.fee),
        feeSoFar: owed - def.amount,
        growsPerSecond: (def.amount * def.fee) / def.termSeconds,
      },
      offers,
      canBorrow: false,
    };
  }

  function takeLoan(id) {
    if (state.loan) return { ok: false, message: "Repay the open loan first." };
    const def = LOANS.find((entry) => entry.id === id);
    if (!def) return { ok: false, message: "Unknown loan." };
    state.cash += def.amount;
    state.loan = { id: def.id, takenAt: state.playtime };
    return { ok: true, message: `${def.name} taken — ${dollars(def.amount)} in, fee ${dollars(def.amount * def.fee)}.` };
  }

  function repayLoan() {
    const info = loanInfo();
    if (!info.active) return { ok: false, message: "No loan to repay." };
    if (state.cash < info.active.owed) {
      return { ok: false, message: `Need ${dollars(info.active.owed - state.cash)} more to repay.` };
    }
    state.cash -= info.active.owed;
    state.loan = null;
    return { ok: true, message: `Loan repaid — ${dollars(info.active.owed)}.` };
  }

  // Money the fleet costs per second, and what is left of the projection after it.
  function upkeepPerSecond() {
    let total = 0;
    for (const route of state.routes) {
      for (const vehicle of route.vehicles) {
        const tier = TIERS[vehicle.tier];
        if (tier) total += tier.upkeep || 0;
      }
    }
    return total;
  }

  function netIncomePerSecond() {
    return Math.max(0, incomePerSecond() - upkeepPerSecond());
  }

  /* --------------------------------------------------------- automation */

  // Every pair that would trade, best value first. Used by automation, the
  // subsidy desk and the empty-state hint.
  function openings(limit) {
    const results = [];
    for (let i = 0; i < TOWNS.length; i += 1) {
      for (let j = i + 1; j < TOWNS.length; j += 1) {
        if (isLinked(TOWNS[i].id, TOWNS[j].id)) continue;
        const info = buildInfo(TOWNS[i].id, TOWNS[j].id);
        if (!info.ok || info.projectedRate < 0.4) continue;
        const both = info.out && info.back ? 1.25 : 1;
        results.push({ info, score: (info.projectedRate * both) / Math.max(1, info.total) });
      }
    }
    results.sort((a, b) => b.score - a.score);
    return limit ? results.slice(0, limit) : results;
  }

  function bestOpening() {
    const list = openings(1);
    return list.length ? list[0] : null;
  }

  // The town underwriting a line: pick from the best few so the offer points at
  // somewhere new instead of always the same lane.
  function makeSubsidy() {
    const candidates = openings(8);
    if (!candidates.length) return null;
    const index = hash(`subsidy|${state.stats.subsidies}|${Math.floor(state.playtime / 60)}`) % candidates.length;
    const info = candidates[index].info;
    return {
      from: info.a.id,
      to: info.b.id,
      bonus: Math.round(info.total * CONFIG.subsidyBonusFactor),
      issuedAt: state.playtime,
      expiresAt: state.playtime + CONFIG.subsidyWindow,
    };
  }

  function tickSubsidy(dt) {
    if (state.subsidy && state.playtime >= state.subsidy.expiresAt) {
      state.subsidy = null;
      subsidyClock = 0;
    }
    if (state.subsidy) return;

    subsidyClock += dt;
    const wait = state.stats.subsidies > 0 ? CONFIG.subsidyInterval : CONFIG.subsidyFirstDelay;
    if (subsidyClock < wait) return;
    subsidyClock = 0;
    const offer = makeSubsidy();
    if (offer) state.subsidy = offer;
  }

  // Opening the subsidised line claims the money and the temporary boost.
  function claimSubsidy(route) {
    const offer = state.subsidy;
    if (!offer || !route) return null;
    // A subsidy names a pair; a loop claims it by calling there first.
    const matches =
      (offer.from === route.stops[0] && offer.to === route.stops[1]) ||
      (offer.from === route.stops[1] && offer.to === route.stops[0]);
    if (!matches) return null;

    state.cash += offer.bonus;
    state.totalEarned += offer.bonus;
    state.lifetimeEarned += offer.bonus;
    state.stats.subsidies += 1;
    route.boostUntil = state.playtime + CONFIG.subsidyBoostSeconds;
    state.subsidy = null;
    subsidyClock = 0;
    return offer.bonus;
  }

  function subsidyInfo() {
    const offer = state.subsidy;
    if (!offer) return null;
    const a = town(offer.from);
    const b = town(offer.to);
    if (!a || !b) return null;
    const info = buildInfo(offer.from, offer.to);
    return {
      from: offer.from,
      to: offer.to,
      a,
      b,
      bonus: offer.bonus,
      expiresAt: offer.expiresAt,
      remaining: Math.max(0, offer.expiresAt - state.playtime),
      km: distanceKm(a, b),
      total: info.ok ? info.total : null,
      affordable: info.ok ? info.affordable : false,
      boost: CONFIG.subsidyBoost,
      boostSeconds: CONFIG.subsidyBoostSeconds,
    };
  }

  /* ---------------------------------------------------------- milestones */

  function tickMilestones() {
    for (const milestone of MILESTONES) {
      if (state.milestones[milestone.id]) continue;
      let met = false;
      try {
        met = !!milestone.test(state);
      } catch (error) {
        met = false;
      }
      if (!met) continue;
      state.milestones[milestone.id] = true;
      milestoneUnlocks.push(milestone);
    }
  }

  function consumeMilestones() {
    const list = milestoneUnlocks;
    milestoneUnlocks = [];
    return list;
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
        if (info.ok && state.cash > info.cost * 3) {
          buyVehicle(route.id);
          break;
        }
      }
    }

    // The dock dispatcher is the weak one: one vehicle a minute, only on a line that
    // already runs, and only when the cash covers three times its price.
    if (state.office.dispatcher) {
      dispatcherClock += CONFIG.automationInterval;
      if (dispatcherClock >= 60) {
        dispatcherClock = 0;
        let pick = null;
        for (const route of state.routes) {
          if (!route.vehicles.length) continue;
          const info = buyInfo(route.id);
          if (!info.ok || !info.cost || state.cash <= info.cost * 3) continue;
          if (!pick || route.vehicles.length < pick.count) {
            pick = { id: route.id, count: route.vehicles.length };
          }
        }
        if (pick) buyVehicle(pick.id);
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

    // Running costs come out of cash, never below zero, so the company always has a floor.
    const upkeep = upkeepPerSecond() * dt;
    if (upkeep > 0) state.cash = Math.max(0, state.cash - upkeep);

    for (const city of TOWNS) tickIndustry(city.id, dt);
    tickPassengers(dt);
    tickVehicles(dt);

    secondClock += dt;
    if (secondClock >= 1) {
      const step = Math.min(secondClock, 10);
      secondClock = 0;
      tickRivals(step);
      decayPressure(step);
      tickSubsidy(step);
      tickMilestones();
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
      passengerDeliveries: state.stats.passengerDeliveries,
      subsidies: state.stats.subsidies,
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
    state.passengers = freshPassengers();
    state.subsidy = null;
    state.loan = null;
    state.stats = stats;
    // City growth and milestones are permanent: they are the map's history.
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

  // Tier indices moved when the fleet grew, so older saves are read by vehicle id.
  function savedTierIndex(vehicle, legacy, shift) {
    if (!vehicle) return 0;
    if (typeof vehicle.id === "string" && TIER_INDEX.has(vehicle.id)) {
      return TIER_INDEX.get(vehicle.id);
    }
    if (typeof vehicle.tier !== "number") return 0;
    const index = Math.floor(vehicle.tier);
    if (legacy) {
      const id = LEGACY_TIERS[index];
      return id !== undefined && TIER_INDEX.has(id) ? TIER_INDEX.get(id) : index;
    }
    // The Coastal Freighter was inserted at index 1 in version 7, so every older index
    // from 1 up names the class above it now. The lorry stays at 0.
    return index + (shift || 0);
  }

  function freshPassengers() {
    const pools = {};
    for (const city of TOWNS) pools[city.id] = { pool: CONFIG.passengerStart };
    return pools;
  }

  function freshState() {
    const stocks = {};
    for (const city of TOWNS) {
      if (city.industry) stocks[city.id] = { output: CONFIG.startStock, rate: 0, inputs: {} };
    }
    return {
      version: 7,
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
      passengers: freshPassengers(),
      growth: {},
      stations: {},
      milestones: {},
      subsidy: null,
      loan: null,
      welcomeSeen: false,
      stats: {
        routesBuilt: 0,
        vehicles: 0,
        prestiges: 0,
        deliveries: 0,
        lostToRivals: 0,
        passengerDeliveries: 0,
        subsidies: 0,
      },
      nextRouteId: 1,
      playtime: 0,
      lastSeen: Date.now(),
    };
  }

  function sanitize(raw) {
    const base = freshState();
    if (!raw || typeof raw !== "object") return base;

    const version = safeNumber(raw.version, 0);
    const legacy = version < 4;
    const shift = !legacy && version < 7 ? 1 : 0;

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
      passengers: base.passengers,
      growth: {},
      stations: {},
      milestones: {},
      subsidy: null,
      stats: {
        routesBuilt: Math.floor(safeNumber(raw.stats && raw.stats.routesBuilt, 0)),
        vehicles: Math.floor(safeNumber(raw.stats && raw.stats.vehicles, 0)),
        prestiges: Math.floor(safeNumber(raw.stats && raw.stats.prestiges, 0)),
        deliveries: Math.floor(safeNumber(raw.stats && raw.stats.deliveries, 0)),
        lostToRivals: safeNumber(raw.stats && raw.stats.lostToRivals, 0),
        passengerDeliveries: Math.floor(safeNumber(raw.stats && raw.stats.passengerDeliveries, 0)),
        subsidies: Math.floor(safeNumber(raw.stats && raw.stats.subsidies, 0)),
      },
      nextRouteId: Math.max(1, Math.floor(safeNumber(raw.nextRouteId, 1))),
      playtime: safeNumber(raw.playtime, 0),
      lastSeen: safeNumber(raw.lastSeen, Date.now()),
    };

    for (const tech of TECHS) if (raw.techs && raw.techs[tech.id]) next.techs[tech.id] = true;
    for (const item of OFFICE) if (raw.office && raw.office[item.id]) next.office[item.id] = true;
    for (const milestone of MILESTONES) {
      if (raw.milestones && raw.milestones[milestone.id]) next.milestones[milestone.id] = true;
    }

    if (raw.growth && typeof raw.growth === "object") {
      for (const city of TOWNS) {
        const value = raw.growth[city.id];
        if (typeof value === "number" && value > 0) {
          next.growth[city.id] = clamp(value, 0, CONFIG.growthMax);
        }
      }
    }

    if (raw.stations && typeof raw.stations === "object") {
      for (const city of TOWNS) {
        const stored = raw.stations[city.id];
        if (!stored || typeof stored !== "object") continue;
        next.stations[city.id] = {
          last: clamp(safeNumber(stored.last, 0), 0, next.playtime),
          score: clamp(safeNumber(stored.score, 0), 0, CONFIG.ratingCallsTarget * 4),
          at: clamp(safeNumber(stored.at, 0), 0, next.playtime),
        };
      }
    }

    if (raw.passengers && typeof raw.passengers === "object") {
      for (const city of TOWNS) {
        const stored = raw.passengers[city.id];
        if (!stored) continue;
        const growth = next.growth[city.id] || 0;
        const cap = CONFIG.passengerBuffer * Math.max(0.6, city.value * (1 + growth));
        next.passengers[city.id] = { pool: clamp(safeNumber(stored.pool, 0), 0, cap) };
      }
    }

    if (raw.subsidy && TOWN_BY_ID.has(raw.subsidy.from) && TOWN_BY_ID.has(raw.subsidy.to)) {
      const expiresAt = safeNumber(raw.subsidy.expiresAt, 0);
      if (expiresAt > next.playtime) {
        next.subsidy = {
          from: raw.subsidy.from,
          to: raw.subsidy.to,
          bonus: safeNumber(raw.subsidy.bonus, 0),
          issuedAt: safeNumber(raw.subsidy.issuedAt, 0),
          expiresAt,
        };
      }
    }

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
    const usedIds = new Set();
    if (Array.isArray(raw.routes)) {
      // A route id is written into markup and into CSS selectors, and the counter for
      // new lines must not reuse one a save brought with it. The game only ever issues
      // `r<n>`, and a counter above every imported `r<n>` keeps generated ids unique,
      // so any other shape is replaced rather than trusted.
      const idPattern = /^r(\d{1,6})$/;
      for (const route of raw.routes) {
        const match = route && typeof route.id === "string" ? idPattern.exec(route.id) : null;
        if (match) next.nextRouteId = Math.max(next.nextRouteId, Number(match[1]) + 1);
      }

      for (const route of raw.routes) {
        // v5 and older stored a pair as {a, b}; a stop loop is read from `stops` and
        // falls back to that pair, so an old save loads without a migration step.
        const legacy = route || {};
        const rawStops = Array.isArray(legacy.stops) ? legacy.stops : [legacy.a, legacy.b];
        const stops = [];
        for (const id of rawStops) {
          if (typeof id !== "string" || !TOWN_BY_ID.has(id) || stops.includes(id)) continue;
          stops.push(id);
          if (stops.length >= CONFIG.maxStops) break;
        }
        if (stops.length < 2) continue;
        const key = [...stops].sort().join("|");
        if (seen.has(key)) continue;
        seen.add(key);

        const vehicles = [];
        if (Array.isArray(route.vehicles)) {
          for (const vehicle of route.vehicles) {
            const tier = savedTierIndex(vehicle, legacy, shift);
            if (!(tier >= 0 && tier < TIERS.length)) continue;
            const target =
              Number.isInteger(vehicle.target) && vehicle.target >= 0 && vehicle.target < stops.length
                ? vehicle.target
                : null;
            vehicles.push({
              tier: Math.floor(tier),
              stopIndex: clamp(
                Math.floor(safeNumber(vehicle.stopIndex, vehicle.dir === 1 ? 1 : 0)),
                0,
                stops.length - 1
              ),
              t: safeNumber(vehicle.t, 0),
              cargo: CARGO[vehicle.cargo] ? vehicle.cargo : null,
              target,
              load: safeNumber(vehicle.load, 0),
              hauledKm: safeNumber(vehicle.hauledKm, 0),
              // A save written before this field existed must not be charged for time
              // it never spent travelling, so an unknown departure time means "now".
              loadedAt: safeNumber(vehicle.loadedAt, next.playtime),
              moving: !!vehicle.moving,
              wait: safeNumber(vehicle.wait, 0),
              passThrough: false,
            });
          }
        }
        const id =
          typeof route.id === "string" && idPattern.test(route.id) && !usedIds.has(route.id)
            ? route.id
            : `r${next.nextRouteId++}`;
        usedIds.add(id);
        next.routes.push({
          id,
          stops,
          openedAt: safeNumber(route.openedAt, 0),
          vehicles,
        });
      }
    }

    next.welcomeSeen = !!raw.welcomeSeen;
    const loanId = raw.loan && typeof raw.loan === "object" ? raw.loan.id : null;
    if (typeof loanId === "string" && LOANS.some((entry) => entry.id === loanId)) {
      next.loan = {
        id: loanId,
        takenAt: clamp(safeNumber(raw.loan.takenAt, 0), 0, next.playtime),
      };
    }

    return next;
  }

  // The welcome panel is shown once and the answer is saved, so it never returns.
  function dismissWelcome() {
    state.welcomeSeen = true;
    save();
    return { ok: true };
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

  /* ------------------------------------------------------- save transfer */

  // Saves travel as one paste-ready line: FB1:<base64 of the JSON>.
  function encodeSave(json) {
    const bytes = new TextEncoder().encode(json);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return `FB1:${global.btoa(binary)}`;
  }

  function decodeSave(text) {
    const body = String(text || "").trim().replace(/^FB1:/i, "").replace(/\s+/g, "");
    const binary = global.atob(body);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function exportSave() {
    save();
    return encodeSave(JSON.stringify(state));
  }

  function importSave(text) {
    let raw;
    try {
      raw = JSON.parse(decodeSave(text));
    } catch (error) {
      return { ok: false, message: "That save could not be read — paste the whole FB1: line." };
    }
    if (!raw || typeof raw !== "object" || !Array.isArray(raw.routes)) {
      return { ok: false, message: "That does not look like a Freight Baron save." };
    }

    state = sanitize(raw);
    offlineReport = null;
    arrivals = [];
    milestoneUnlocks = [];
    subsidyClock = 0;
    dispatcherClock = 0;
    invalidateLoaders();
    const ok = save();
    return {
      ok: true,
      message: ok
        ? `Save loaded — ${state.routes.length} line${state.routes.length === 1 ? "" : "s"}, ${state.shares} shares.`
        : "Save loaded, but this browser refused to store it.",
    };
  }

  // Credits a gap away from the page exactly like a closed tab: capped, at efficiency.
  function creditAway(seconds) {
    if (!(seconds > CONFIG.awayThreshold)) return null;
    // Paid on what the fleet keeps after running costs, which is what the player sees.
    const rate = netIncomePerSecond();
    if (!(rate > 0)) return null;

    const capped = Math.min(seconds, CONFIG.offlineCapSeconds);
    const earned = rate * capped * CONFIG.offlineEfficiency;
    state.cash += earned;
    state.totalEarned += earned;
    state.lifetimeEarned += earned;

    offlineReport = { seconds, capped, earned, efficiency: CONFIG.offlineEfficiency };
    return offlineReport;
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
      if (!state.passengers[city.id]) state.passengers[city.id] = { pool: CONFIG.passengerStart };
    }
    state.routes.forEach((route) => {
      route.vehicles.forEach((vehicle) => {
        if (vehicle.stopIndex === undefined) vehicle.stopIndex = 0;
        if (vehicle.target === undefined) vehicle.target = null;
        if (vehicle.hauledKm === undefined) vehicle.hauledKm = 0;
        if (vehicle.loadedAt === undefined) vehicle.loadedAt = 0;
        if (vehicle.t === undefined) vehicle.t = 0;
      });
    });

    const now = Date.now();
    offlineReport = null;
    creditAway(Math.max(0, (now - state.lastSeen) / 1000));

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
    milestoneUnlocks = [];
    subsidyClock = 0;
    dispatcherClock = 0;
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
    MILESTONES,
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
    marketOf,
    growthOf,
    passengerRate,
    passengerPool,
    supplyRateOf,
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
    routeHints,
    routeBoost,
    bestOpening,
    openings,
    subsidyInfo,
    milestoneMultiplier,
    consumeMilestones,
    incomePerSecond,
    globalMultiplier,
    techMultiplier,
    prestigeMultiplier,
    buildCost,
    bestTierIndex,
    tierUnlocked,
    prestigeThresholdNow,
    loanInfo,
    takeLoan,
    repayLoan,
    upkeepPerSecond,
    netIncomePerSecond,
    dismissWelcome,
    buildInfo,
    buildRoute,
    buyInfo,
    fillInfo,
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
    creditAway,
    exportSave,
    importSave,
    consumeOfflineReport,
    consumeArrivals,
    isLinked,
    routeKm,
    stopsOf,
    legKm,
    loopKm,
    nextLoad,
    routePlan,
    paymentDecay,
    stationRating,
    stationFactor,
    recordCall,
    dockStock,
    outgoingCargo,
    nextMilestone,
    addStopInfo,
    stopSuggestion,
    addStop,
    removeStop,
    moveStop,
    loadersFrom,
  };
})(window);
