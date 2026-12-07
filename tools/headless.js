#!/usr/bin/env node
/*
 * Headless Freight Baron: loads the real data and simulation into a vm context with a
 * stubbed localStorage and a controllable clock, so tests and tools can drive the game
 * without a browser. No dependencies, no install step — this is the project's test rig.
 *
 *   const { loadGame, advance } = require("./tools/headless.js");
 *   const sim = loadGame();          // Game.init() already called
 *   sim.Game.buildRoute("rotterdam", "chicago");
 *   sim.advance(600);                // 600 one-second ticks
 *   console.log(sim.state.cash);
 *
 * assets/world.js is deliberately not loaded: it is SVG coastline geometry and the
 * simulation never reads it.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..");
const SIM_FILES = ["assets/data.js", "assets/game.js"];

function makeStore() {
  const map = new Map();
  return {
    map,
    api: {
      getItem: (key) => (map.has(key) ? map.get(key) : null),
      setItem: (key, value) => {
        map.set(key, String(value));
      },
      removeItem: (key) => {
        map.delete(key);
      },
      clear: () => map.clear(),
      key: (index) => [...map.keys()][index] ?? null,
      get length() {
        return map.size;
      },
    },
  };
}

// Date.now() is the game's only clock; pinning it makes a run reproducible and lets a
// test move a save's lastSeen into the past to exercise the away credit.
function makeDate(clock) {
  return class ClockDate extends Date {
    constructor(...args) {
      if (args.length) super(...args);
      else super(clock.ms);
    }

    static now() {
      return clock.ms;
    }
  };
}

function loadGame(options = {}) {
  const store = makeStore();
  const clock = { ms: typeof options.now === "number" ? options.now : 0 };

  const sandbox = {
    console,
    Date: makeDate(clock),
    Math,
    JSON,
    Number,
    Object,
    Array,
    Map,
    Set,
    String,
    Boolean,
    Error,
    TextEncoder,
    TextDecoder,
    btoa: (value) => Buffer.from(value, "binary").toString("base64"),
    atob: (value) => Buffer.from(value, "base64").toString("binary"),
    localStorage: store.api,
    setTimeout,
    clearTimeout,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  for (const file of SIM_FILES) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), sandbox, { filename: file });
  }

  const Game = sandbox.window.Game;
  if (!Game) throw new Error(`headless: ${SIM_FILES.join(" + ")} did not define window.Game`);
  Game.init();

  return {
    Game,
    data: sandbox.window.FB_DATA,
    sandbox,
    clock,
    store,
    get state() {
      return Game.state;
    },
    advance: (seconds, step = 1) => advance(Game, seconds, step, clock),
  };
}

// Tick in fixed steps so two runs of the same length see the same sequence of calls.
function advance(Game, seconds, step = 1, clock) {
  const total = Math.max(0, Number(seconds) || 0);
  const size = step > 0 ? step : 1;
  let earned = 0;
  let done = 0;
  while (done < total) {
    const dt = Math.min(size, total - done);
    earned += Game.tick(dt);
    done += dt;
    if (clock) clock.ms += dt * 1000;
  }
  return earned;
}

module.exports = { ROOT, SIM_FILES, loadGame, advance };
