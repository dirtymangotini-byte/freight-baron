"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { loadGame } = require("../tools/headless.js");
const { saveText } = require("./helpers.js");

test("a station that has never been served sits at the neutral rating", () => {
  const { Game } = loadGame();
  assert.equal(Game.stationRating("rotterdam", 0), Game.CONFIG.ratingNeutral);
  assert.equal(Game.stationRating("rotterdam", 10_000), Game.CONFIG.ratingNeutral);
});

test("one call lifts a station above neutral", () => {
  const { Game } = loadGame();
  Game.recordCall("rotterdam", 0);
  const rating = Game.stationRating("rotterdam", 0);
  assert.ok(Math.abs(rating - 0.75625) < 1e-9, `expected 0.75625, got ${rating}`);
  assert.ok(rating > Game.CONFIG.ratingNeutral);
});

test("a station left alone falls back toward the floor", () => {
  const { Game } = loadGame();
  Game.recordCall("rotterdam", 0);
  const memory = Game.CONFIG.ratingMemorySeconds;
  const later = Game.stationRating("rotterdam", memory * 3);
  assert.ok(later < 0.4, `expected a neglected station near the floor, got ${later}`);
  assert.ok(later >= Game.CONFIG.ratingFloor);
});

test("the rating is monotone in freshness and in frequency", () => {
  const { Game } = loadGame();
  Game.recordCall("rotterdam", 0);
  const atZero = Game.stationRating("rotterdam", 0);
  const later = Game.stationRating("rotterdam", 60);
  assert.ok(atZero > later, "freshness should decay");

  const { Game: other } = loadGame();
  other.recordCall("rotterdam", 0);
  const once = other.stationRating("rotterdam", 0);
  other.recordCall("rotterdam", 0);
  const twice = other.stationRating("rotterdam", 0);
  assert.ok(twice > once, "more calls in the window should rate higher");
});

test("the station factor stays inside a sane band", () => {
  const { Game } = loadGame();
  const neutral = Game.stationFactor("rotterdam");
  assert.ok(Math.abs(neutral - 0.883) < 1e-9);

  Game.recordCall("rotterdam", 0);
  const served = Game.stationFactor("rotterdam");
  assert.ok(served > neutral);

  const far = Game.stationRating("rotterdam", 1e6);
  assert.ok(0.6 + 0.4 * far >= 0.74 && 0.6 + 0.4 * far <= 1);
});

test("hostile station data cannot throw or leak into the prototype", () => {
  const sim = loadGame();
  // JSON.parse, not a literal: `__proto__:` in an object literal sets the prototype
  // instead of creating a key, which would test nothing.
  const raw = JSON.parse(
    '{"version":6,"routes":[],"stations":{"rotterdam":"nonsense","moscow":{"last":"x","score":1e12,"at":-5},"__proto__":{"polluted":true}}}'
  );
  const imported = sim.Game.importSave(saveText(raw));
  assert.equal(imported.ok, true, imported.message);
  assert.equal(sim.state.stations.rotterdam, undefined);
  assert.ok(Number.isFinite(sim.Game.stationRating("moscow")));
  assert.equal({}.polluted, undefined);
});
