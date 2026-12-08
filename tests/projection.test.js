"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { loadGame } = require("../tools/headless.js");
const { makeRoute } = require("./helpers.js");

test("a two-stop plan walks both directions", () => {
  const sim = loadGame();
  const route = makeRoute(sim, ["rotterdam", "chicago"]);
  sim.state.stocks.rotterdam.output = 100;

  const plan = sim.Game.routePlan(route, 0);
  assert.ok(plan);
  assert.equal(plan.legs.length, 2);
  assert.ok(plan.cycle > 0);
  assert.ok(plan.rate > 0, "a funded pair should project some income");
});

test("a three-stop plan covers every leg, including the empty ones", () => {
  const sim = loadGame();
  sim.state.stocks.nairobi.output = 100;
  const route = makeRoute(sim, ["nairobi", "cairo", "rotterdam"]);

  const plan = sim.Game.routePlan(route, 0);
  assert.equal(plan.legs.length, 3);

  const walked = plan.legs.reduce((sum, leg) => sum + leg.km, 0);
  assert.ok(Math.abs(walked - sim.Game.loopKm(route)) < 1e-6);
  assert.ok(plan.cycle > 0);
  assert.ok(plan.rate >= 0);
});

test("routeInfo sums one plan per vehicle", () => {
  const sim = loadGame();
  const route = makeRoute(sim, ["rotterdam", "chicago"]);
  sim.state.stocks.rotterdam.output = 100;
  route.vehicles.push({
    tier: 0,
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
  });

  const info = sim.Game.routeInfo(route);
  const single = sim.Game.routePlan(route, 0).rate;
  assert.ok(Math.abs(info.rate - single * 2) < 1e-9);
  assert.equal(info.stops.length, 2);
});

test("incomePerSecond is the sum of the route projections", () => {
  const sim = loadGame();
  sim.Game.buildRoute("rotterdam", "chicago");
  sim.advance(60, 1);

  const summed = sim.state.routes.reduce((total, route) => {
    const info = sim.Game.routeInfo(route);
    return total + (info ? info.rate : 0);
  }, 0);
  assert.ok(Math.abs(sim.Game.incomePerSecond() - summed) < 1e-9);
});

test("the projection follows the station rating", () => {
  const sim = loadGame();
  const route = makeRoute(sim, ["rotterdam", "chicago"]);
  sim.state.stocks.rotterdam.output = 100;

  const neutral = sim.Game.routePlan(route, 0).rate;
  for (let i = 0; i < 6; i += 1) sim.Game.recordCall("chicago", sim.state.playtime);
  const served = sim.Game.routePlan(route, 0).rate;
  assert.ok(served > neutral, "a well-served destination should project more");
});
