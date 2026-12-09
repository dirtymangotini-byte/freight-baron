#!/usr/bin/env node
/*
 * Does a stop list change what a greedy bot builds?
 *
 * Runs the same bot twice — once opening paired lanes only, once also allowed to add
 * a stop to an existing route — and prints the two sets of routes side by side, the
 * divergence between them, and the pacing cost of the change. This is the measurement
 * behind Task 1.7's gate; the bot itself lives in tools/balance-sim.js so both modes
 * are the same player.
 *
 *   node tools/route-choice.js
 *   node tools/route-choice.js --hours=2 --json > tests/fixtures/gate-result.json
 *   node tools/route-choice.js --hours=2 --research-share=0.35   # spend the split as a lever
 *   node tools/route-choice.js --hours=2 --legacy-margins       # old 1.5×/3×/4× margins too
 *   node tools/route-choice.js --hours=2 --legacy-margins --legacy-reserve  # the whole old policy
 *
 * Condition (c) is printed as a verdict from the worst clock. `first subsidy won` is left out of
 * that worst clock (see the loop below) but stays in the JSON `clocks.deltas` as a diagnostic.
 *
 * The stop search prices the five busiest routes, at most every 30 s, and only for a
 * projected gain of 10 % or more: pricing every city on every route every ten seconds
 * is unbounded and would dominate the run. It prices with Game.addStopInfo(), so a
 * trial costs nothing, and calls Game.addStop() once on the winner.
 */
"use strict";

const { runSim } = require("./balance-sim.js");

const args = process.argv.slice(2);
const hours = Number((args.find((arg) => arg.startsWith("--hours=")) || "").split("=")[1]) || 2;
const json = args.includes("--json");
const shareArg = args.find((arg) => arg.startsWith("--research-share="));
const researchShare = shareArg ? Number(shareArg.split("=")[1]) : undefined;
if (researchShare !== undefined && !Number.isFinite(researchShare)) {
  console.error(`warning: ${shareArg} is not a number; using the default 0.5 share`);
}
const legacyMargins = args.includes("--legacy-margins");
const legacyReserve = args.includes("--legacy-reserve");

const twoCity = runSim({ hours, stopSearch: false, researchShare, legacyMargins, legacyReserve });
const search = runSim({ hours, stopSearch: true, researchShare, legacyMargins, legacyReserve });

for (const result of [twoCity, search]) {
  if (!result.ok) {
    console.error(`data problems:\n  ${result.dataErrors.join("\n  ")}`);
    process.exit(1);
  }
}

const supported =
  typeof search.Game.addStopInfo === "function" && typeof search.Game.addStop === "function";

// One record per route, in the order routes first appeared, carrying its final stop list.
function summarise(result) {
  const routes = new Map();
  for (const entry of result.openedLog) {
    if (!routes.has(entry.routeId)) {
      routes.set(entry.routeId, { tick: entry.tick, stops: [], vehicles: 0, additions: 0, reordered: false });
    }
    const route = routes.get(entry.routeId);
    route.stops = entry.stops;
    route.vehicles = entry.vehicles;
    if (entry.via === "stop") {
      route.additions += 1;
      if (entry.appended === false) route.reordered = true;
    }
  }
  return [...routes.values()].sort((a, b) => a.tick - b.tick);
}

// Overlap of the two networks, by unordered stop set, so a reorder alone is not a miss.
function jaccard(left, right) {
  const key = (route) => [...route.stops].sort().join("+");
  const a = new Set(left.map(key));
  const b = new Set(right.map(key));
  if (a.size === 0 && b.size === 0) return 1;
  let shared = 0;
  for (const entry of a) if (b.has(entry)) shared += 1;
  return shared / (a.size + b.size - shared);
}

const paired = summarise(twoCity);
const composed = summarise(search);
const first = (routes) => routes.slice(0, 12);

const multiStop = first(composed).filter((route) => route.stops.length >= 3).length;
const reordered = first(composed).filter(
  (route) => route.stops.length >= 3 && route.reordered
).length;
const overlap = jaccard(paired, composed);

// Condition (c) judges build speed, so every clock it judges has to time a build. `first subsidy
// won` does not: it is the first coincidence between a re-rolled offer and a route the bot opens
// anyway, both bots win the same three in six hours, and 92–93 % of offers expire (see the plan's
// Subsidy clock audit). It stays in the JSON as a diagnostic but cannot fail the gate.
const UNJUDGED = new Set(["first subsidy won"]);
const PASS_PCT = 25;

const clockDeltas = {};
let maxAbs = 0;
let worstClock = null;
for (const [id, at] of twoCity.milestones) {
  if (!search.milestones.has(id)) continue;
  const other = search.milestones.get(id);
  const pct = at > 0 ? ((other - at) / at) * 100 : 0;
  clockDeltas[id] = Math.round(pct * 10) / 10;
  if (UNJUDGED.has(id)) continue;
  if (Math.abs(pct) > maxAbs) {
    maxAbs = Math.abs(pct);
    worstClock = id;
  }
}
const worstPct = Math.round(maxAbs * 10) / 10;
const cPass = maxAbs <= PASS_PCT;

// Left unspent when the run ends: near zero means the fleet budget was the binding constraint.
const budget = (result) => Math.round(result.fleetBudget * 100) / 100;

const scale = search.Game.CONFIG.networkValueScale;
const report = {
  hours,
  scale: scale === undefined ? null : scale,
  researchShare: search.researchShare,
  legacyMargins: search.legacyMargins,
  legacyReserve: search.legacyReserve,
  supported,
  modes: {
    twoCity: { opened: paired.length, fleetBudget: budget(twoCity), first12: first(paired) },
    stopSearch: { opened: composed.length, fleetBudget: budget(search), first12: first(composed) },
  },
  divergence: { multiStop, reordered, jaccard: Math.round(overlap * 1000) / 1000 },
  clocks: { maxAbsPct: worstPct, worstClock, unjudged: [...UNJUDGED], deltas: clockDeltas },
  verdict: { a: multiStop >= 3, b: overlap <= 0.8, c: cPass },
};

const clock = (secondsAway) => {
  const total = Math.max(0, Math.round(secondsAway));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m ${String(s).padStart(2, "0")}s`;
};

const line = (route) => `${route.stops.join(" → ")}${route.stops.length > 2 ? " → (loop)" : ""}`;

if (json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(
    `Freight Baron route choice — ${hours} simulated hours, ` +
      `${Math.round((1 - search.researchShare) * 100)} % of income to fleet` +
      `${legacyMargins ? ", legacy 1.5×/3×/4× margins" : ""}` +
      `${legacyReserve ? ", legacy research reserve" : ""}\n`
  );

  for (const [title, routes] of [
    ["two-city bot", paired],
    ["stop-search bot", composed],
  ]) {
    console.log(`${title} · ${routes.length} routes opened`);
    for (const route of first(routes)) {
      console.log(`  ${clock(route.tick).padEnd(8)} ${line(route)}`);
    }
    console.log("");
  }

  console.log("divergence");
  console.log(
    `  stop search        ${supported ? "available" : "unavailable until Tasks 2.2/2.3 add addStopInfo/addStop"}`
  );
  console.log(`  routes with 3+ stops  ${multiStop} of the first 12`);
  console.log(`  reordered orders      ${reordered} of the first 12`);
  console.log(`  Jaccard overlap       ${overlap.toFixed(3)}`);

  console.log("\npacing vs the two-city bot");
  for (const [id, pct] of Object.entries(clockDeltas)) {
    console.log(
      `  ${id.padEnd(28)} ${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%${UNJUDGED.has(id) ? "  (not judged)" : ""}`
    );
  }
  console.log(
    `  ${"worst".padEnd(28)} ±${worstPct.toFixed(1)}%${worstClock ? `  (${worstClock})` : ""}`
  );

  console.log("\ngate");
  console.log(`  a  ${multiStop >= 3 ? "pass" : "FAIL"}  ${multiStop}/12 routes with 3+ stops in a reordered order`);
  console.log(`  b  ${overlap <= 0.8 ? "pass" : "FAIL"}  overlap ${overlap.toFixed(3)} (needs ≤ 0.800)`);
  const unjudged = Object.keys(clockDeltas).filter((id) => UNJUDGED.has(id));
  console.log(
    `  c  ${cPass ? "pass" : "FAIL"}  worst ${worstClock ? `"${worstClock}" ` : ""}` +
      `±${worstPct.toFixed(1)}% (needs ≤ ${PASS_PCT}%` +
      `${unjudged.length ? `; ${unjudged.join(", ")} not judged` : ""})`
  );
  if (!supported) {
    console.log("  both fail for the same reason: stops do not exist yet. Slice 1, then Task 1.7.");
  }
}
