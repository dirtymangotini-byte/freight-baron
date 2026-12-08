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
  assert.equal(route.stops[0], "rotterdam");
  assert.equal(route.stops[1], "istanbul");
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

test("a loop shares its producer's supply with every vehicle on it", () => {
  const sim = loadGame();
  const route = makeRoute(sim, ["nairobi", "cairo", "rotterdam"]);
  route.vehicles.push({ ...route.vehicles[0] });

  const pick = sim.Game.nextLoad(route, 0);
  const cargo = pick.cargo;
  assert.ok(pick.toIndex > 0, "the first stop loads for somewhere later in the loop");

  // Two vehicles on the loop both wait on nairobi's cargo, so its price is split in two.
  assert.equal(sim.Game.loadersFrom("nairobi", cargo), 2);

  const second = sim.Game.nextLoad(route, 1);
  assert.equal(sim.Game.loadersFrom("cairo", second.cargo), 2, "every stop counts its own loaders");
});

test("a paired lane counts the same loaders as before the loop existed", () => {
  const sim = loadGame();
  const route = makeRoute(sim, ["rotterdam", "chicago"]);
  route.vehicles.push({ ...route.vehicles[0] });

  const pick = sim.Game.nextLoad(route, 0);
  assert.equal(sim.Game.loadersFrom("rotterdam", pick.cargo), 2);
});

test("moveStop reorders the loop and keeps vehicles on their own cities", () => {
  const sim = loadGame();
  const route = makeRoute(sim, ["nairobi", "cairo", "rotterdam"]);
  const vehicle = route.vehicles[0];
  vehicle.stopIndex = 0;
  vehicle.target = 1;

  const result = sim.Game.moveStop(route.id, 0, 2);
  assert.equal(result.ok, true, result.message);
  assert.equal(route.stops.join(">"), "cairo>rotterdam>nairobi");
  assert.equal(route.stops[vehicle.stopIndex], "nairobi", "the vehicle waits where it was");
  assert.equal(route.stops[vehicle.target], "cairo", "and still heads for the city it chose");
  assert.equal(route.stops[0], "cairo");
  assert.equal(route.stops[1], "rotterdam");
});

test("the build modal's stop suggestion names a city the line does not already call at", () => {
  const sim = loadGame();
  const suggestion = sim.Game.stopSuggestion("chicago", "rotterdam");
  assert.ok(suggestion, "a pair with cargo should have a third-stop candidate");
  assert.ok(!["chicago", "rotterdam"].includes(suggestion.city.id));
  assert.ok(suggestion.extra > 0, "a suggestion has to add rate to be offered");
  assert.ok(suggestion.payback > 0);

  const route = makeRoute(sim, ["chicago", "rotterdam"]);
  assert.equal(sim.Game.stopSuggestion("chicago", "chicago"), null, "a city cannot loop on itself");
  assert.ok(sim.Game.routeById(route.id), "pricing a suggestion builds nothing");
});

test("the suggested stop quotes the survey addStopInfo would charge", () => {
  const sim = loadGame();
  const suggestion = sim.Game.stopSuggestion("chicago", "rotterdam");
  assert.ok(suggestion && suggestion.fee > 0, "the modal must name a fee, not hide it");

  const route = makeRoute(sim, ["chicago", "rotterdam"]);
  const info = sim.Game.addStopInfo(route.id, suggestion.city.id, route.stops.length);
  assert.equal(info.ok, true, info.reason);
  assert.equal(info.fee, suggestion.fee, "the number shown is the number charged");

  assert.ok(suggestion.extra > 0);
  assert.ok(Math.abs(suggestion.payback - suggestion.fee / suggestion.extra) < 1e-6);
});

test("every leg in a plan belongs to its own pair of stops", () => {
  const sim = loadGame();
  const stops = ["chicago", "rotterdam", "mumbai", "los-angeles", "seoul"];
  const route = makeRoute(sim, stops);
  const plan = sim.Game.routePlan(route, 0);

  assert.equal(plan.legs.length, stops.length);
  plan.legs.forEach((leg, index) => {
    assert.equal(leg.from, stops[index]);
    assert.equal(leg.to, stops[(index + 1) % stops.length]);
    assert.ok(leg.km > 0);
    assert.ok(Number.isFinite(leg.rate), "a row needs its own rate");
  });
  assert.ok(plan.legs.some((leg) => leg.cargo), "a loop labels the legs it rides");
});

test("moveStop refuses a pair and clamps nonsense positions", () => {
  const sim = loadGame();
  const pair = makeRoute(sim, ["rotterdam", "chicago"]);
  assert.equal(sim.Game.moveStop(pair.id, 0, 1).ok, false);

  const loop = makeRoute(sim, ["nairobi", "cairo", "rotterdam"]);
  const result = sim.Game.moveStop(loop.id, 99, -4);
  assert.equal(result.ok, true, result.message);
  assert.equal(loop.stops.join(">"), "rotterdam>nairobi>cairo");
});
