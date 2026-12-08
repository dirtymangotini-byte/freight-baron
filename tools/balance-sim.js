#!/usr/bin/env node
/*
 * Headless balance check: plays Freight Baron with a greedy bot and prints how long
 * each milestone takes. No browser, no dependencies. The sandbox loader lives in
 * tools/headless.js, so this file, the tests and tools/route-choice.js all drive the
 * same simulation and the same bot.
 *
 *   node tools/balance-sim.js                       # two simulated hours
 *   node tools/balance-sim.js --hours=6             # longer run
 *   node tools/balance-sim.js --json                # machine-readable report
 *   node tools/balance-sim.js --dump-routes=f.json  # every route as it opens
 *   node tools/balance-sim.js --legacy-margins      # old 1.5×/3×/4× spending margins
 *   node tools/balance-sim.js --legacy-reserve      # old research reserve on top
 *
 * Tune CONFIG / TIERS / TECHS in assets/data.js and compare the numbers. A milestone
 * that never arrives, or income that stalls for tens of minutes, is a pacing bug.
 */
"use strict";

const fs = require("fs");
const path = require("path");

const { loadGame } = require("./headless.js");

// Minutes at which the report snapshots cash; fixed, so two runs compare.
const CHECKPOINTS = new Set([1, 2, 5, 10, 15, 30, 45, 60, 90, 120, 180, 240, 360]);

// Preflight: data mistakes that would silently hand out a transport for free.
function preflight(Game, data) {
  const errors = [];
  for (let i = 1; i < Game.TIERS.length; i += 1) {
    if (!Game.TECHS.some((tech) => tech.unlock === i)) errors.push(`tier ${i} has no research gate`);
  }
  for (const tech of Game.TECHS) {
    if (tech.unlock !== undefined && !Game.TIERS[tech.unlock]) {
      errors.push(`${tech.id} unlocks missing tier ${tech.unlock}`);
    }
  }
  const ids = new Set();
  for (const city of Game.TOWNS) {
    if (ids.has(city.id)) errors.push(`duplicate city id ${city.id}`);
    ids.add(city.id);
    if (!(city.x >= 0 && city.x <= 1000 && city.y >= 0 && city.y <= 501)) {
      errors.push(`${city.id} projects off the map`);
    }
  }
  const milestoneIds = new Set();
  for (const milestone of data.MILESTONES || []) {
    if (milestoneIds.has(milestone.id)) errors.push(`duplicate milestone id ${milestone.id}`);
    milestoneIds.add(milestone.id);
    if (!(milestone.bonus > 0)) errors.push(`milestone ${milestone.id} pays no bonus`);
    if (typeof milestone.test !== "function") errors.push(`milestone ${milestone.id} has no test`);
  }
  return errors;
}

// One full simulated run. Returns the live Game and state plus everything a caller
// needs to compare two runs; never prints, so route-choice.js can run it twice.
function runSim(options = {}) {
  const hours = Number(options.hours) || 2;
  const seconds = Math.round(hours * 3600);
  const stopSearch = !!options.stopSearch;
  // A typo used to give NaN, which makes canSpend() false for the whole run and reports a
  // clean-looking 0-route simulation. Clamp to a share that can actually be spent.
  const rawShare = options.researchShare === undefined ? 0.5 : Number(options.researchShare);
  const researchShare = Number.isFinite(rawShare) ? Math.min(1, Math.max(0, rawShare)) : 0.5;
  const legacyMargins = !!options.legacyMargins;
  const legacyReserve = !!options.legacyReserve;

  const sim = loadGame();
  const Game = sim.Game;
  const state = Game.state;
  const MILESTONES = sim.data.MILESTONES || [];

  const dataErrors = preflight(Game, sim.data);
  const base = {
    ok: false,
    dataErrors,
    hours,
    seconds,
    stopSearch,
    researchShare,
    legacyMargins,
    legacyReserve,
    fleetBudget: state.cash,
    researchBudget: 0,
    Game,
    state,
    milestones: new Map(),
    snapshots: [],
    opened: [],
    openedLog: [],
  };
  if (dataErrors.length) return base;

  const milestones = new Map();
  const snapshots = [];
  const opened = []; // [ [a, b], ... ] — the pair list the JSON report and fixture use
  const openedLog = []; // { tick, routeId, stops, vehicles, via, position, appended }

  function record(label) {
    if (!milestones.has(label)) milestones.set(label, state.playtime);
  }

  function recordOpen(routeId, stops, vehicles, via, position) {
    if (via === "line") opened.push([stops[0], stops[1]]);
    openedLog.push({
      tick: Math.round(state.playtime),
      routeId,
      stops: [...stops],
      vehicles,
      via,
      position: position === undefined ? null : position,
      appended: position === undefined ? true : position === stops.length - 1,
    });
  }

  function recordLine(built, aId, bId) {
    const stops = built.route && built.route.stops ? built.route.stops : [aId, bId];
    recordOpen(built.route.id, stops, built.route.vehicles.length, "line");
    record("first line");
  }

  // Research budget. The old bot bought a vehicle whenever cash passed 3 × its price,
  // which caps the bank at a few vehicle costs — below every tech from Air Cargo on —
  // so it never left Cargo Planes. Instead, half of every dollar earned is banked for
  // research and only the other half may be spent on fleet, so the bank keeps climbing
  // past the tech prices. The starting cash seeds the fleet budget so the first line is
  // still built. A threshold on top of the bank (the old reserve) cannot do this: a
  // reserve that grows with income freezes the fleet, and one that does not is outrun.
  let fleetBudget = state.cash;
  let researchBudget = 0;
  // lifetimeEarned, not totalEarned: prestige resets totalEarned to 0, which would freeze the
  // budget until the new run passed the old high-water mark. Every income path credits both.
  let earnedAtAct = state.lifetimeEarned;

  function collectIncome() {
    const earned = Math.max(0, state.lifetimeEarned - earnedAtAct);
    earnedAtAct = state.lifetimeEarned;
    fleetBudget += earned * (1 - researchShare);
    researchBudget += earned * researchShare;
  }

  // Technology draws on its own share of income, the same way fleet draws on its half, so
  // researchShare is what each side actually gets. The old `1.15 ×` cash margin is kept: it is a
  // pacing rule of its own, and dropping it was measured separately (see the doc) rather than
  // ridden along with the budget. Starting cash seeds fleet only, since no technology is affordable
  // before the first income.
  function canResearch(cost) {
    return cost > 0 ? researchBudget > cost * 1.15 && state.cash > cost * 1.15 : false;
  }

  // The legacy switches reproduce the pre-695e0af bot, which paid for technology out of the same
  // cash as everything else, so they keep that rule rather than the split.
  const splitTech = !(legacyMargins || legacyReserve);

  function canBuyTech(tech) {
    return splitTech ? canResearch(tech.cost) : state.cash > tech.cost * 1.15;
  }

  // Before 695e0af the bot would not spend until cash cleared a multiple of the price: a
  // lane at 1.5×, a vehicle at 3×, a retrofit at 4×. Restoring those on top of the split
  // (rather than instead of it) lets one run tell how much of the network size is the
  // margins and how much the budget. Off by default, so the recorded gate is unchanged.
  const LEGACY_MARGIN = { lane: 1.5, vehicle: 3, retrofit: 4 };

  // The rest of the old policy: before buying anything the bot also kept back the next
  // tech's price (1.15×) once cash passed 40 % of it. That reserve is what staggered the
  // first lanes (lane 2 at 171 s, not 11 s), so it is a separate switch.
  function nextTechReserve() {
    if (!legacyReserve) return 0;
    const next = Game.TECHS.find((tech) => {
      const info = Game.techInfo(tech.id);
      return info.ok && !info.owned && !info.lockedBy;
    });
    if (!next) return 0;
    return state.cash > next.cost * 0.4 ? next.cost * 1.15 : 0;
  }
  let reserve = 0;

  function canSpend(cost, margin = 1) {
    if (!(cost > 0) || fleetBudget < cost) return false;
    if (!legacyMargins && !legacyReserve) return state.cash >= cost;
    return state.cash > cost * margin + reserve;
  }

  function spend(cost) {
    fleetBudget -= cost;
  }

  // Adding a stop is a trial, not a purchase: the bot prices candidates with
  // Game.addStopInfo() and only then mutates, because removeStop refunds nothing.
  // Pricing every city on every route every ten seconds is unbounded, so the search
  // looks at the five best routes, at most every 30 s, for a gain of at least 10 %.
  let lastAddAttempt = -1e9;

  function tryAddStop() {
    if (typeof Game.addStopInfo !== "function" || typeof Game.addStop !== "function") return false;
    if (state.playtime - lastAddAttempt < 30) return false;
    if (!canSpend(20_000)) return false;
    lastAddAttempt = state.playtime;

    const candidates = [...state.routes]
      .sort((a, b) => Game.routeInfo(b).rate - Game.routeInfo(a).rate)
      .slice(0, 5);

    let best = null;
    for (const route of candidates) {
      const base = Game.routeInfo(route);
      if (!base || !route.stops) continue;
      for (const city of Game.TOWNS) {
        if (route.stops.includes(city.id)) continue;
        for (let position = 0; position <= route.stops.length; position += 1) {
          const info = Game.addStopInfo(route.id, city.id, position);
          if (!info || !info.ok) continue;
          const gain = info.projectedRate - base.rate;
          if (gain > base.rate * 0.1 && (!best || gain > best.gain)) {
            best = { route, cityId: city.id, position, gain, fee: info.fee || 0 };
          }
        }
      }
    }

    if (!best) return false;
    if (!canSpend(best.fee, LEGACY_MARGIN.lane)) return false;

    const result = Game.addStop(best.route.id, best.cityId, best.position);
    if (!result || !result.ok) return false;
    spend(best.fee);
    recordOpen(best.route.id, best.route.stops, best.route.vehicles.length, "stop", best.position);
    return true;
  }

  // Greedy bot: research, open every worthwhile lane, then stack vehicles on the best ones.
  function act() {
    collectIncome();
    reserve = nextTechReserve();

    for (const tech of Game.TECHS) {
      const info = Game.techInfo(tech.id);
      if (info.ok && !info.owned && !info.lockedBy && canBuyTech(tech)) {
        Game.buyTech(tech.id);
        if (splitTech) researchBudget -= tech.cost;
        record(`tech: ${tech.name}`);
        break;
      }
    }

    const opening = Game.bestOpening();
    if (opening && opening.info.affordable && canSpend(opening.info.total, LEGACY_MARGIN.lane)) {
      const built = Game.buildRoute(opening.info.a.id, opening.info.b.id);
      if (built.ok) {
        spend(opening.info.total);
        recordLine(built, opening.info.a.id, opening.info.b.id);
      }
    }

    if (stopSearch) tryAddStop();

    const routes = [...state.routes].sort((a, b) => Game.routeInfo(b).rate - Game.routeInfo(a).rate);
    for (const route of routes) {
      const retrofit = Game.retrofitInfo(route.id);
      if (retrofit.needed && retrofit.affordable && canSpend(retrofit.cost, LEGACY_MARGIN.retrofit)) {
        Game.retrofitRoute(route.id);
        spend(retrofit.cost);
        break;
      }
      const buy = Game.buyInfo(route.id);
      if (buy.affordable && canSpend(buy.cost, LEGACY_MARGIN.vehicle)) {
        Game.buyVehicle(route.id);
        spend(buy.cost);
        break;
      }
    }
  }

  function snapshot(minute) {
    const routeInfos = state.routes.map((route) => Game.routeInfo(route));
    const rate = routeInfos.reduce((sum, info) => sum + (info ? info.rate : 0), 0);
    const vehicles = state.routes.reduce((sum, route) => sum + route.vehicles.length, 0);
    snapshots.push({
      minute,
      cash: state.cash,
      rate,
      routes: state.routes.length,
      vehicles,
      tier: Game.TIERS[Game.bestTierIndex()].name,
      techs: Object.keys(state.techs).length,
      earned: state.totalEarned,
    });
  }

  record("start");
  for (let t = 0; t < seconds; t += 1) {
    Game.tick(1);
    if (t % 10 === 0) act();
    if (t % 60 === 0) {
      const minute = Math.round(t / 60);
      if (CHECKPOINTS.has(minute)) snapshot(minute);
      if (state.routes.length === 1) record("first line");
      if (state.cash >= 1000) record("$1,000 cash");
      if (state.cash >= 100000) record("$100,000 cash");
      if (state.totalEarned >= 1000) record("$1,000 earned");
      if (state.totalEarned >= 100000) record("$100,000 earned");
      if (state.totalEarned >= 1000000) record("$1,000,000 earned");
      if (state.routes.length >= 10) record("10 lines");
      if (state.routes.length >= 20) record("20 lines");
      if (state.routes.length >= 40) record("40 lines");
      if (state.stats.subsidies >= 1) record("first subsidy won");
      if (Object.values(state.growth).some((value) => value >= 0.25)) record("a city at +25%");
      for (let i = 1; i < Game.TIERS.length; i += 1) {
        if (Game.tierUnlocked(i)) record(`fleet: ${Game.TIERS[i].name}`);
      }
    }
  }

  return {
    ok: true,
    dataErrors,
    hours,
    seconds,
    stopSearch,
    researchShare,
    legacyMargins,
    legacyReserve,
    fleetBudget,
    researchBudget,
    Game,
    state,
    milestones,
    snapshots,
    opened,
    openedLog,
  };
}

// One key per snapshot the run reached: a 2 h run yields 60…5400.
function report(result) {
  const cashAt = {};
  for (const snap of result.snapshots) {
    cashAt[String(snap.minute * 60)] = Math.round(snap.cash * 100) / 100;
  }
  return {
    hours: result.hours,
    researchShare: result.researchShare,
    legacyMargins: result.legacyMargins,
    legacyReserve: result.legacyReserve,
    fleetBudget: Math.round(result.fleetBudget * 100) / 100,
    researchBudget: Math.round(result.researchBudget * 100) / 100,
    ok: result.ok && Number.isFinite(result.state.cash) && Number.isFinite(result.state.lifetimeEarned),
    milestone: Object.fromEntries(result.milestones),
    cashAt,
    routes: result.opened,
  };
}

function printHuman(result) {
  const { Game, state, hours, milestones, snapshots } = result;
  const MILESTONES = result.Game.MILESTONES;

  const clock = (secondsAway) => {
    const total = Math.max(0, Math.round(secondsAway));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    return h ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m ${String(s).padStart(2, "0")}s`;
  };
  const money = (value) =>
    value >= 1e6 ? `$${(value / 1e6).toFixed(2)}M` : value >= 1e3 ? `$${(value / 1e3).toFixed(1)}K` : `$${Math.round(value)}`;
  const rate = (value) =>
    value >= 1000 ? `$${(value / 1000).toFixed(1)}K/s` : `$${value.toFixed(2)}/s`;

  console.log(
    `Freight Baron balance sim — ${hours} simulated hours, ${Game.TOWNS.length} cities, ` +
      `${Math.round((1 - result.researchShare) * 100)} % of income to fleet` +
      `${result.legacyMargins || result.legacyReserve ? ", legacy cash-for-tech" : ""}` +
      `${result.legacyMargins ? ", legacy 1.5×/3×/4× margins" : ""}` +
      `${result.legacyReserve ? ", legacy research reserve" : ""}\n`
  );
  console.log("time      cash        income       lines  vehicles  fleet");
  for (const snap of snapshots) {
    console.log(
      `${clock(snap.minute * 60).padEnd(9)} ${money(snap.cash).padEnd(11)} ${rate(snap.rate).padEnd(12)} ` +
        `${String(snap.routes).padEnd(6)} ${String(snap.vehicles).padEnd(9)} ${snap.tier}`
    );
  }

  console.log("\nmilestones");
  for (const [label, at] of milestones) console.log(`  ${clock(at).padEnd(10)} ${label}`);

  const earned = Object.keys(state.milestones).length;
  const grown = Object.entries(state.growth).sort((a, b) => b[1] - a[1])[0];
  console.log("\nboard");
  console.log(
    `  milestones  ${earned}/${MILESTONES.length} · +${Math.round(
      (Game.milestoneMultiplier() - 1) * 100
    )}% freight rates`
  );
  console.log(`  subsidies   ${state.stats.subsidies} won${state.subsidy ? " · one on offer" : ""}`);
  console.log(`  passengers  ${Math.round(state.stats.passengerDeliveries)} carried`);
  console.log(`  best city   ${grown ? `${grown[0]} +${Math.round(grown[1] * 100)}%` : "none grown"}`);

  if (Game.TIERS.some((_, i) => i > 0 && !milestones.has(`fleet: ${Game.TIERS[i].name}`))) {
    console.log("\n  warning: some transports were still locked at the end of the run");
  }
  if (state.routes.length === 0) console.log("\n  warning: the bot never opened a line");
  if (!Number.isFinite(state.cash) || !Number.isFinite(state.lifetimeEarned)) {
    console.log("\n  error: state went non-finite");
    process.exitCode = 1;
  }
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const hours = Number((args.find((arg) => arg.startsWith("--hours=")) || "").split("=")[1]) || 2;
  const json = args.includes("--json");
  const dumpArg = args.find((arg) => arg.startsWith("--dump-routes="));
  const shareArg = args.find((arg) => arg.startsWith("--research-share="));
  const shareValue = shareArg ? Number(shareArg.split("=")[1]) : undefined;
  if (shareValue !== undefined && !Number.isFinite(shareValue)) {
    console.error(`warning: ${shareArg} is not a number; using the default 0.5 share`);
  }
  const legacyMargins = args.includes("--legacy-margins");
  const legacyReserve = args.includes("--legacy-reserve");

  const result = runSim({ hours, researchShare: shareValue, legacyMargins, legacyReserve });
  if (!result.ok) {
    console.error(`data problems:\n  ${result.dataErrors.join("\n  ")}`);
    process.exit(1);
  }

  if (dumpArg) {
    const target = path.resolve(dumpArg.slice("--dump-routes=".length));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(
      target,
      `${JSON.stringify({ hours, stopSearch: result.stopSearch, routes: result.openedLog }, null, 2)}\n`
    );
  }

  if (json) console.log(JSON.stringify(report(result), null, 2));
  else printHuman(result);
}

module.exports = { CHECKPOINTS, runSim, report, printHuman, preflight };
