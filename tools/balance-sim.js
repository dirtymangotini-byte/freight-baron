#!/usr/bin/env node
/*
 * Headless balance check: plays Freight Baron with a greedy bot and prints how long
 * each milestone takes. No browser, no dependencies.
 *
 *   node tools/balance-sim.js            # two simulated hours
 *   node tools/balance-sim.js --hours=6  # longer run
 *
 * Tune CONFIG / TIERS / TECHS in assets/data.js and compare the numbers. A milestone
 * that never arrives, or income that stalls for tens of minutes, is a pacing bug.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");
const hours = Number((process.argv.find((arg) => arg.startsWith("--hours=")) || "").split("=")[1]) || 2;
const seconds = Math.round(hours * 3600);

const store = new Map();
const sandbox = {
  console,
  Date,
  Math,
  JSON,
  Number,
  Object,
  Array,
  Map,
  Set,
  TextEncoder,
  TextDecoder,
  btoa: (value) => Buffer.from(value, "binary").toString("base64"),
  atob: (value) => Buffer.from(value, "base64").toString("binary"),
  localStorage: {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  },
  setTimeout,
  clearTimeout,
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

for (const file of ["assets/data.js", "assets/game.js"]) {
  vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), sandbox, { filename: file });
}

const Game = sandbox.window.Game;
Game.init();
const state = Game.state;

function clock(secondsAway) {
  const total = Math.max(0, Math.round(secondsAway));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m ${String(s).padStart(2, "0")}s`;
}

// Preflight: data mistakes that would silently hand out a transport for free.
const dataErrors = [];
for (let i = 1; i < Game.TIERS.length; i += 1) {
  if (!Game.TECHS.some((tech) => tech.unlock === i)) dataErrors.push(`tier ${i} has no research gate`);
}
for (const tech of Game.TECHS) {
  if (tech.unlock !== undefined && !Game.TIERS[tech.unlock]) {
    dataErrors.push(`${tech.id} unlocks missing tier ${tech.unlock}`);
  }
}
const ids = new Set();
for (const city of Game.TOWNS) {
  if (ids.has(city.id)) dataErrors.push(`duplicate city id ${city.id}`);
  ids.add(city.id);
  if (!(city.x >= 0 && city.x <= 1000 && city.y >= 0 && city.y <= 501)) {
    dataErrors.push(`${city.id} projects off the map`);
  }
}

const MILESTONES = sandbox.window.FB_DATA.MILESTONES || [];
const milestoneIds = new Set();
for (const milestone of MILESTONES) {
  if (milestoneIds.has(milestone.id)) dataErrors.push(`duplicate milestone id ${milestone.id}`);
  milestoneIds.add(milestone.id);
  if (!(milestone.bonus > 0)) dataErrors.push(`milestone ${milestone.id} pays no bonus`);
  if (typeof milestone.test !== "function") dataErrors.push(`milestone ${milestone.id} has no test`);
}
if (dataErrors.length) {
  console.error(`data problems:\n  ${dataErrors.join("\n  ")}`);
  process.exit(1);
}

const milestones = new Map();
function record(label) {
  if (!milestones.has(label)) milestones.set(label, state.playtime);
}

const snapshots = [];
const checkpoints = new Set([1, 2, 5, 10, 15, 30, 45, 60, 90, 120, 180, 240, 360]);

// Cash the bot keeps back so research still happens instead of being eaten by vehicles.
function researchReserve() {
  const next = Game.TECHS.find((tech) => {
    const info = Game.techInfo(tech.id);
    return info.ok && !info.owned && !info.lockedBy;
  });
  if (!next) return 0;
  return state.cash > next.cost * 0.4 ? next.cost * 1.15 : 0;
}

// Greedy bot: research, open every worthwhile lane, then stack vehicles on the best ones.
function act() {
  const reserve = researchReserve();

  for (const tech of Game.TECHS) {
    const info = Game.techInfo(tech.id);
    if (info.ok && !info.owned && !info.lockedBy && state.cash > tech.cost * 1.15) {
      Game.buyTech(tech.id);
      record(`tech: ${tech.name}`);
      break;
    }
  }

  const opening = Game.bestOpening();
  if (opening && opening.info.affordable && state.cash > opening.info.total * 1.5 + reserve) {
    Game.buildRoute(opening.info.a.id, opening.info.b.id);
    record("first line");
  }

  const routes = [...state.routes].sort(
    (a, b) => Game.routeInfo(b).rate - Game.routeInfo(a).rate
  );
  for (const route of routes) {
    const retrofit = Game.retrofitInfo(route.id);
    if (retrofit.needed && retrofit.affordable && state.cash > retrofit.cost * 4 + reserve) {
      Game.retrofitRoute(route.id);
      break;
    }
    const buy = Game.buyInfo(route.id);
    if (buy.affordable && state.cash > buy.cost * 3 + reserve) {
      Game.buyVehicle(route.id);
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
    if (checkpoints.has(minute)) snapshot(minute);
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

const money = (value) =>
  value >= 1e6 ? `$${(value / 1e6).toFixed(2)}M` : value >= 1e3 ? `$${(value / 1e3).toFixed(1)}K` : `$${Math.round(value)}`;
const rate = (value) =>
  value >= 1000 ? `$${(value / 1000).toFixed(1)}K/s` : `$${value.toFixed(2)}/s`;

console.log(`Freight Baron balance sim — ${hours} simulated hours, ${Game.TOWNS.length} cities\n`);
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
