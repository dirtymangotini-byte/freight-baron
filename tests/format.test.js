"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const fmt = require("../assets/format.js");

test("cash under a million is exact, with separators", () => {
  assert.equal(fmt.money(0), "$0");
  assert.equal(fmt.money(184), "$184");
  assert.equal(fmt.money(1234), "$1,234");
  assert.equal(fmt.money(184320.55), "$184,320");
  assert.equal(fmt.money(999999), "$999,999");
});

test("cash past a million is abbreviated, so it still fits a phone", () => {
  assert.equal(fmt.money(1_000_000), "$1.00M");
  assert.equal(fmt.money(2_410_000), "$2.41M");
  assert.equal(fmt.money(1_250_000_000), "$1.25B");
});

test("a debt keeps its sign in front of the dollar", () => {
  assert.equal(fmt.money(-5), "-$5");
  assert.equal(fmt.money(-2500), "-$2,500");
});

test("a rate always says per second, at the precision its size deserves", () => {
  assert.equal(fmt.perSecond(0.5), "$0.50/s");
  assert.equal(fmt.perSecond(12.34), "$12.3/s");
  assert.equal(fmt.perSecond(184), "$184/s");
  assert.equal(fmt.perSecond(1500), "$1,500/s");
  assert.equal(fmt.perSecond(2_000_000), "$2.00M/s");
});

test("a unit price keeps cents only below ten dollars", () => {
  assert.equal(fmt.price(7.5), "$7.50");
  assert.equal(fmt.price(35), "$35");
  assert.equal(fmt.price(1250), "$1,250");
});

test("distance and duration read the same way everywhere", () => {
  assert.equal(fmt.formatKm(6608.4), "6,608");
  assert.equal(fmt.duration(45), "45s");
  assert.equal(fmt.duration(150), "2m 30s");
  assert.equal(fmt.duration(3900), "1h 5m");
});

test("a waiting button says how long the money needs, or why there is none", () => {
  assert.equal(fmt.waitWords(0, 10), "ready now");
  assert.equal(fmt.waitWords(500, 0), "waiting for income");
  assert.equal(fmt.waitWords(500, 100), "in about 5s");
  assert.equal(fmt.waitWords(3600, 1), "in about 1h 0m");
});

test("the formatter is on the global the page reads, not only in the module export", () => {
  assert.equal(typeof globalThis.FB_FORMAT.money, "function");
  assert.equal(globalThis.FB_FORMAT.money(1234), "$1,234");
});
