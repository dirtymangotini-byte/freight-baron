"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

require("../assets/format.js");
const dock = require("../assets/dock.js");

const base = { cash: 5000, lines: 4, best: null, next: null, nextTech: null, prestige: null };

test("a company with no lines is offered the one move that starts it", () => {
  const plan = dock.plan({ ...base, tab: "network", lines: 0 });
  assert.equal(plan.verb, "OPEN YOUR FIRST LINE");
  assert.equal(plan.disabled, false);
  assert.equal(plan.kind, "pick-line");
});

test("an affordable vehicle is the network action, named with its price", () => {
  const plan = dock.plan({ ...base, tab: "network", best: { tierName: "Lorry", cost: 734 } });
  assert.equal(plan.kind, "buy-best");
  assert.equal(plan.verb, "BUY BEST VEHICLE");
  assert.equal(plan.figure, "Lorry · $734");
  assert.equal(plan.disabled, false);
});

test("nothing affordable still names the gap, and cannot be pressed", () => {
  const plan = dock.plan({ ...base, tab: "network", cash: 200, next: { tierName: "Lorry", cost: 734 } });
  assert.equal(plan.kind, "buy-best");
  assert.equal(plan.figure, "NEED $534 MORE");
  assert.equal(plan.disabled, true);
});

test("a fleet with nothing left to buy does not pretend to be an action", () => {
  const plan = dock.plan({ ...base, tab: "network" });
  assert.equal(plan.kind, "none");
  assert.equal(plan.disabled, true);
  assert.equal(plan.verb, "FLEET AT ITS BEST");
});

test("research offers the next item in the queue, and its price", () => {
  const plan = dock.plan({
    ...base,
    tab: "tech",
    nextTech: { name: "Inland Waterways", cost: 600, affordable: true, lockedBy: null },
  });
  assert.equal(plan.kind, "research");
  assert.equal(plan.figure, "Inland Waterways · $600");
  assert.equal(plan.disabled, false);
});

test("research you cannot afford names the shortfall and stays shut", () => {
  const plan = dock.plan({
    ...base,
    tab: "tech",
    cash: 250,
    nextTech: { name: "Inland Waterways", cost: 600, affordable: false, lockedBy: null },
  });
  assert.equal(plan.figure, "NEED $350 MORE");
  assert.equal(plan.disabled, true);
});

test("a locked research is a statement, not a button", () => {
  const plan = dock.plan({
    ...base,
    tab: "tech",
    nextTech: { name: "Road Haulage", cost: 1200, affordable: true, lockedBy: { name: "Inland Waterways" } },
  });
  assert.equal(plan.kind, "none");
  assert.equal(plan.figure, "NEEDS INLAND WATERWAYS");
  assert.equal(plan.disabled, true);
});

test("an empty queue says so instead of offering a dead button", () => {
  const plan = dock.plan({ ...base, tab: "tech" });
  assert.equal(plan.verb, "ALL RESEARCH BOUGHT");
  assert.equal(plan.disabled, true);
});

test("the ledger action is the float, priced against the threshold", () => {
  const ready = dock.plan({
    ...base,
    tab: "stats",
    prestige: { available: true, gained: 12, threshold: 20000, earned: 24000 },
  });
  assert.equal(ready.kind, "prestige");
  assert.equal(ready.figure, "+12 SHARES");
  assert.equal(ready.disabled, false);

  const waiting = dock.plan({
    ...base,
    tab: "stats",
    prestige: { available: false, gained: 0, threshold: 20000, earned: 12000 },
  });
  assert.equal(waiting.figure, "NEED $8,000 MORE");
  assert.equal(waiting.disabled, true);
});

test("an unknown tab falls back to the network action rather than nothing", () => {
  const plan = dock.plan({ ...base, tab: "network", best: { tierName: "Lorry", cost: 240 } });
  assert.equal(plan.kind, "buy-best");
});
