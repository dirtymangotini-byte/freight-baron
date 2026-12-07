"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { loadGame, advance } = require("../tools/headless.js");

test("loads data and game into one context", () => {
  const { Game, data } = loadGame();
  assert.ok(Array.isArray(Game.TOWNS) && Game.TOWNS.length >= 20);
  assert.equal(data.TOWNS.length, Game.TOWNS.length);
  assert.equal(typeof Game.tick, "function");
});

test("a fresh game starts on the configured cash with no lines", () => {
  const { Game, state } = loadGame();
  assert.equal(state.cash, Game.CONFIG.startingCash);
  assert.equal(state.routes.length, 0);
  assert.equal(state.playtime, 0);
  assert.equal(state.stats.routesBuilt, 0);
});

test("tick advances playtime and returns a finite income", () => {
  const { Game, state } = loadGame();
  const earned = Game.tick(1);
  assert.equal(typeof earned, "number");
  assert.ok(Number.isFinite(earned));
  assert.equal(state.playtime, 1);
});

test("advance() ticks in fixed steps and moves the simulated clock", () => {
  const sim = loadGame();
  sim.advance(10, 1);
  assert.equal(sim.state.playtime, 10);
  assert.equal(sim.clock.ms, 10_000);
  assert.equal(sim.sandbox.Date.now(), 10_000);
});

test("the simulated clock can start in the past", () => {
  const sim = loadGame({ now: 5_000 });
  assert.equal(sim.sandbox.Date.now(), 5_000);
});

test("a line pays money once it has run for a while", () => {
  const sim = loadGame();
  const built = sim.Game.buildRoute("rotterdam", "chicago");
  assert.equal(built.ok, true, built.message);
  const before = sim.state.cash;
  const earned = sim.advance(600, 1);
  assert.ok(earned > 0, "ten minutes on a fully-funded line should earn something");
  assert.ok(sim.state.cash > before - 1);
});

test("a save exported through the stubbed storage loads back unchanged", () => {
  const sim = loadGame();
  sim.Game.buildRoute("rotterdam", "chicago");
  sim.advance(120, 1);

  const text = sim.Game.exportSave();
  const other = loadGame();
  const result = other.Game.importSave(text);

  assert.equal(result.ok, true, result.message);
  assert.equal(other.state.routes.length, 1);
  assert.equal(other.state.routes[0].a, sim.state.routes[0].a);
  assert.equal(other.state.routes[0].b, sim.state.routes[0].b);
  assert.equal(other.state.totalEarned, sim.state.totalEarned);
});

test("two identical runs produce identical state", () => {
  const run = () => {
    const sim = loadGame();
    sim.Game.buildRoute("rotterdam", "chicago");
    advance(sim.Game, 600, 1, sim.clock);
    return JSON.stringify(sim.state);
  };
  assert.equal(run(), run());
});
