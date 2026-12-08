"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { loadGame } = require("../tools/headless.js");
const { makeRoute } = require("./helpers.js");

test("addStopInfo prices a candidate without spending anything", () => {
  const sim = loadGame();
  sim.Game.buildRoute("rotterdam", "moscow");
  const route = sim.state.routes[0];
  const cash = sim.state.cash;
  const stops = route.stops.join(">");

  const info = sim.Game.addStopInfo(route.id, "istanbul", 1);
  assert.equal(info.ok, true, info.reason);
  assert.ok(info.fee > 0);
  assert.ok(Number.isFinite(info.projectedRate));
  assert.ok(Number.isFinite(info.currentRate));

  assert.equal(sim.state.cash, cash, "pricing must not charge the survey");
  assert.equal(route.stops.join(">"), stops, "pricing must not touch the route");
});

test("addStop charges the fee and inserts the city", () => {
  const sim = loadGame();
  sim.state.cash = 100_000;
  sim.Game.buildRoute("rotterdam", "moscow");
  const route = sim.state.routes[0];

  const info = sim.Game.addStopInfo(route.id, "istanbul", 1);
  const before = sim.state.cash;
  const result = sim.Game.addStop(route.id, "istanbul", 1);

  assert.equal(result.ok, true, result.message);
  assert.equal(route.stops.join(">"), "rotterdam>istanbul>moscow");
  assert.equal(route.a, "rotterdam");
  assert.equal(route.b, "istanbul");
  assert.ok(Math.abs(sim.state.cash - (before - info.fee)) < 1e-9);
});

test("a duplicate stop or a sixth stop is refused", () => {
  const sim = loadGame();
  sim.state.cash = 1_000_000;
  sim.Game.buildRoute("rotterdam", "moscow");
  const route = sim.state.routes[0];

  assert.equal(sim.Game.addStopInfo(route.id, "rotterdam", 1).ok, false);

  for (const [city, position] of [
    ["istanbul", 1],
    ["cairo", 2],
    ["lagos", 3],
  ]) {
    const added = sim.Game.addStop(route.id, city, position);
    assert.equal(added.ok, true, added.message);
  }
  assert.equal(route.stops.length, sim.Game.CONFIG.maxStops);
  assert.equal(sim.Game.addStopInfo(route.id, "dubai", 1).ok, false);
});

test("removing a stop keeps vehicles pointing at the same cities", () => {
  const sim = loadGame();
  const route = makeRoute(sim, ["nairobi", "cairo", "rotterdam"]);
  const vehicle = route.vehicles[0];
  vehicle.stopIndex = 2;
  vehicle.target = 0;

  const result = sim.Game.removeStop(route.id, 1);
  assert.equal(result.ok, true, result.message);
  assert.equal(route.stops.join(">"), "nairobi>rotterdam");
  assert.equal(route.stops[vehicle.stopIndex], "rotterdam");
  assert.equal(route.stops[vehicle.target], "nairobi");
});

test("removing a load's destination drops the load instead of misdelivering it", () => {
  const sim = loadGame();
  const route = makeRoute(sim, ["nairobi", "cairo", "rotterdam"]);
  const vehicle = route.vehicles[0];
  vehicle.cargo = "grain";
  vehicle.load = 40;
  vehicle.hauledKm = 900;
  vehicle.target = 2;

  const result = sim.Game.removeStop(route.id, 2);
  assert.equal(result.ok, true, result.message);
  assert.equal(vehicle.cargo, null);
  assert.equal(vehicle.load, 0);
  assert.equal(vehicle.target, null);
  assert.equal(vehicle.hauledKm, 0);
});

test("a two-stop line cannot lose a stop", () => {
  const sim = loadGame();
  sim.Game.buildRoute("rotterdam", "chicago");
  const route = sim.state.routes[0];
  assert.equal(sim.Game.removeStop(route.id, 0).ok, false);
  assert.equal(route.stops.length, 2);
});
