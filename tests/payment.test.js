"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { loadGame } = require("../tools/headless.js");
const { makeRoute } = require("./helpers.js");

test("decay is 1 at the dock and never below the floor", () => {
  const { Game } = loadGame();
  assert.equal(Game.paymentDecay(1000, 0), 1);
  assert.equal(Game.paymentDecay(1000, 1e9), Game.CONFIG.decayFloor);
});

test("a lorry at reference speed keeps three quarters on a clean leg", () => {
  const { Game } = loadGame();
  const speed = Game.TIERS[0].speed;
  const decay = Game.paymentDecay(1000, 1000 / speed);
  assert.ok(Math.abs(decay - 0.75) < 1e-9, `expected 0.75, got ${decay}`);
});

test("a faster vehicle keeps more of the sticker price", () => {
  const { Game } = loadGame();
  const slow = Game.paymentDecay(2000, 2000 / Game.TIERS[0].speed);
  const fast = Game.paymentDecay(2000, 2000 / Game.TIERS[Game.TIERS.length - 1].speed);
  assert.ok(fast > slow, "upgrading the fleet has to pay for itself");
  assert.ok(fast <= 1 && slow >= Game.CONFIG.decayFloor);
});

test("two legs cannot be split into two flat payments", () => {
  const { Game } = loadGame();
  const one = Game.pricePerUnit("grain", 1000);
  const two = Game.pricePerUnit("grain", 2000);
  assert.ok(two < one + one, "the flat value term is paid once per unit, not once per leg");
});

test("a load pays for every leg it rode", () => {
  const sim = loadGame();
  sim.state.stocks.nairobi.output = 100;
  const route = makeRoute(sim, ["nairobi", "cairo", "rotterdam"]);
  const vehicle = route.vehicles[0];

  sim.Game.tick(1);
  assert.equal(vehicle.cargo, "grain");
  assert.equal(vehicle.target, 2);
  assert.equal(vehicle.moving, true, "the load should be under way");
  assert.ok(Number.isFinite(vehicle.loadedAt), "the clock starts when the load leaves the dock");

  const arrivals = [];
  for (let second = 0; second < 1200; second += 1) {
    sim.Game.tick(1);
    arrivals.push(...sim.Game.consumeArrivals());
  }

  const grain = arrivals.find((arrival) => arrival.cargo === "grain");
  assert.ok(grain, "the grain should have been sold at Rotterdam");
  const legOne = sim.Game.legKm(route, 0);
  const legTwo = sim.Game.legKm(route, 1);
  assert.ok(grain.hauled > legOne * 1.5, `hauled ${grain.hauled} should cover both legs`);
  assert.ok(Math.abs(grain.hauled - (legOne + legTwo)) < 1e-6);
  assert.ok(grain.age >= grain.hauled / sim.Game.TIERS[0].speed - 5);
});

test("a long dock wait is not charged as transit time", () => {
  const sim = loadGame();
  const route = makeRoute(sim, ["rotterdam", "chicago"]);
  const vehicle = route.vehicles[0];

  sim.Game.tick(1);
  assert.equal(vehicle.moving, true);
  const departedAt = vehicle.loadedAt;
  assert.ok(Math.abs(departedAt - sim.state.playtime) <= 1.5);

  const arrivals = [];
  for (let second = 0; second < 1200; second += 1) {
    sim.Game.tick(1);
    arrivals.push(...sim.Game.consumeArrivals());
  }
  const first = arrivals[0];
  assert.ok(first);
  // Age covers the crossing only: no more than the leg plus the loading tick.
  const leg = sim.Game.legKm(route, 0) / sim.Game.TIERS[vehicle.tier].speed;
  assert.ok(first.age <= leg + 3, `age ${first.age} should be near the leg ${leg}`);
});
