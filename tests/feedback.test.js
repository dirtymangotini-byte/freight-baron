"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { loadGame } = require("../tools/headless.js");

test("a dock shows the stock waiting for the cargo the city sends", () => {
  const sim = loadGame();
  const cargo = sim.Game.outgoingCargo("rotterdam");
  assert.ok(cargo && cargo !== "passengers");

  sim.state.stocks.rotterdam.output = 37.9;
  assert.equal(sim.Game.dockStock("rotterdam"), 37);
  assert.equal(sim.Game.dockStock("rotterdam", cargo), 37);
});

test("a passenger stop shows the queue of people", () => {
  const sim = loadGame();
  const market = sim.Game.TOWNS.find((town) => !town.industry);
  assert.ok(market, "the map needs at least one city with no industry");

  sim.state.passengers[market.id] = { pool: 12.7 };
  assert.equal(sim.Game.outgoingCargo(market.id), "passengers");
  assert.equal(sim.Game.dockStock(market.id), 12);
});

test("an empty or unknown dock reads zero", () => {
  const sim = loadGame();
  sim.state.stocks.rotterdam.output = 0;
  assert.equal(sim.Game.dockStock("rotterdam"), 0);
  assert.equal(sim.Game.dockStock("nowhere"), 0);
});

test("the next goal is the first milestone not yet earned", () => {
  const sim = loadGame();
  assert.equal(sim.Game.nextMilestone().id, "first-haul");

  sim.state.milestones["first-haul"] = true;
  assert.equal(sim.Game.nextMilestone().id, "ten-lines");
});

test("no goal is named once every milestone is earned", () => {
  const sim = loadGame();
  for (const milestone of sim.Game.MILESTONES) sim.state.milestones[milestone.id] = true;
  assert.equal(sim.Game.nextMilestone(), null);
});
