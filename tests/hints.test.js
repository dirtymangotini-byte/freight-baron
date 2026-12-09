"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { loadGame } = require("../tools/headless.js");
const { makeRoute } = require("./helpers.js");

const find = (hints, needle) => hints.find((hint) => hint.includes(needle));

test("a line with no vehicles says so, and nothing else", () => {
  const sim = loadGame();
  const route = makeRoute(sim, ["rotterdam", "chicago"]);
  route.vehicles.length = 0;

  const hints = sim.Game.routeHints(route);
  assert.equal(hints.length, 1);
  assert.equal(hints[0], "No vehicles on this line yet.");
});

test("a rarely served city explains its own rating", () => {
  const sim = loadGame();
  const route = makeRoute(sim, ["rotterdam", "chicago"]);
  // One call ten minutes ago: the rating has faded, and the one lorry comes round
  // every few minutes.
  sim.state.playtime = 600;
  sim.Game.recordCall("rotterdam", 0);

  const hints = sim.Game.routeHints(route);
  const hint = find(hints, "gets a vehicle every");
  assert.ok(hint, `expected a service hint, got: ${hints.join(" | ")}`);
  assert.match(hint, /^Rotterdam /);
  assert.match(hint, /rating is (falling|low)/);
  assert.match(hint, /min/);
  assert.match(hint, /Add a vehicle/);
});

test("a fast, well-served line is not warned about its rating", () => {
  const sim = loadGame();
  const route = makeRoute(sim, ["rotterdam", "chicago"], 6);
  for (let i = 0; i < 6; i += 1) sim.Game.recordCall("chicago", sim.state.playtime);

  const hints = sim.Game.routeHints(route);
  assert.ok(!hints.some((hint) => hint.includes("rating")), hints.join(" | "));
});

test("a slow tier names the refit that would keep more of the price", () => {
  const sim = loadGame();
  sim.state.techs["road-haulage"] = true; // unlocks the Road Train
  const route = makeRoute(sim, ["rotterdam", "chicago"], 0);

  const hints = sim.Game.routeHints(route);
  const hint = find(hints, "of the price");
  assert.ok(hint, `expected a refit hint, got: ${hints.join(" | ")}`);
  assert.match(hint, /a Lorry keeps \d+% of the price — a Road Train keeps \d+%/);
});

test("no refit hint when the fleet is already the best vehicle owned", () => {
  const sim = loadGame();
  sim.state.techs["road-haulage"] = true;
  const route = makeRoute(sim, ["rotterdam", "chicago"], 1);

  const hints = sim.Game.routeHints(route);
  assert.ok(!hints.some((hint) => hint.includes("of the price")), hints.join(" | "));
});

test("no refit hint before a better vehicle is researched", () => {
  const sim = loadGame();
  const route = makeRoute(sim, ["rotterdam", "chicago"], 0);

  const hints = sim.Game.routeHints(route);
  assert.ok(!hints.some((hint) => hint.includes("of the price")), hints.join(" | "));
});

test("a card never shows more than four hints", () => {
  const sim = loadGame();
  const route = makeRoute(sim, ["rotterdam", "chicago"]);
  sim.state.playtime = 600;
  sim.Game.recordCall("rotterdam", 0);
  sim.state.rivals["chicago|passengers"] = 0.4;

  const hints = sim.Game.routeHints(route);
  assert.ok(hints.length <= 4, hints.join(" | "));
  assert.ok(hints.length > 0);
});
