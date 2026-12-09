"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { loadGame } = require("../tools/headless.js");
const { makeRoute, saveText } = require("./helpers.js");

/* ------------------------------------------------------------------ loans */

test("a loan adds cash and blocks a second loan", () => {
  const sim = loadGame();
  const before = sim.state.cash;
  const taken = sim.Game.takeLoan("short");
  assert.equal(taken.ok, true, taken.message);
  assert.equal(sim.state.cash, before + 2000);
  assert.equal(sim.state.loan.id, "short");

  const second = sim.Game.takeLoan("medium");
  assert.equal(second.ok, false);
  assert.match(second.message, /Repay the open loan/);
});

test("the fee grows across the term and stops at the full fee", () => {
  const sim = loadGame();
  sim.Game.takeLoan("short"); // 2,000 at 5 % over 600 s
  sim.state.playtime = 300;
  assert.equal(sim.Game.loanInfo().active.owed, 2050, "half the fee at half the term");

  sim.state.playtime = 600;
  assert.equal(sim.Game.loanInfo().active.owed, 2100, "the full fee at the term");

  sim.state.playtime = 100000;
  assert.equal(sim.Game.loanInfo().active.owed, 2100, "the fee does not grow past the term");
});

test("repaying clears the loan and charges the amount owed", () => {
  const sim = loadGame();
  sim.Game.takeLoan("short");
  sim.state.cash = 5000;
  sim.state.playtime = 600;

  const before = sim.state.cash;
  const repaid = sim.Game.repayLoan();
  assert.equal(repaid.ok, true, repaid.message);
  assert.equal(sim.state.cash, before - 2100);
  assert.equal(sim.state.loan, null);
});

test("a repayment the cash cannot cover is refused, not forced", () => {
  const sim = loadGame();
  sim.Game.takeLoan("short");
  sim.state.cash = 10;
  sim.state.playtime = 600;

  const repaid = sim.Game.repayLoan();
  assert.equal(repaid.ok, false);
  assert.equal(sim.state.loan.id, "short");
  assert.equal(sim.state.cash, 10);
});

/* ----------------------------------------------------------------- upkeep */

test("the two cheapest classes cost nothing to run", () => {
  const sim = loadGame();
  assert.equal(sim.Game.TIERS[0].upkeep, 0);
  assert.equal(sim.Game.TIERS[1].upkeep, 0);
  makeRoute(sim, ["rotterdam", "chicago"], 0);
  assert.equal(sim.Game.upkeepPerSecond(), 0);
});

test("a bigger fleet costs cash every second, and cash never goes below zero", () => {
  const sim = loadGame();
  makeRoute(sim, ["rotterdam", "chicago"], 2); // Road Train: 0.03/s
  assert.ok(sim.Game.upkeepPerSecond() > 0);

  sim.state.cash = 0.05;
  sim.advance(60, 1);
  assert.equal(sim.state.cash, 0, "upkeep stops at an empty till");
  assert.ok(sim.Game.netIncomePerSecond() >= 0);
});

test("the net projection is the income minus the upkeep", () => {
  const sim = loadGame();
  makeRoute(sim, ["rotterdam", "chicago"], 2);
  const net = sim.Game.netIncomePerSecond();
  const expected = Math.max(0, sim.Game.incomePerSecond() - sim.Game.upkeepPerSecond());
  assert.ok(Math.abs(net - expected) < 1e-9);
});

test("away time is paid on the net rate, not the gross one", () => {
  const sim = loadGame();
  makeRoute(sim, ["rotterdam", "chicago"], 2);
  const report = sim.Game.creditAway(3600);
  if (!report) return; // nothing projected to earn on this pair
  const expected = sim.Game.netIncomePerSecond() * 3600 * 0.6;
  assert.ok(Math.abs(report.earned - expected) < 1);
});

/* ---------------------------------------------------------- vehicle class */

test("the Coastal Freighter sits below the rail classes and is the cheapest", () => {
  const sim = loadGame();
  const tiers = sim.Game.TIERS;
  assert.equal(tiers[1].id, "coastal");
  assert.ok(tiers[1].cost < tiers[0].cost, "cheaper than a lorry");
  assert.ok(tiers[1].speed > tiers[0].speed, "and quicker, so the ladder still climbs");
  assert.ok(tiers[1].speed < tiers[3].speed, "slower than the rail classes");

  const gate = sim.Game.TECHS.find((tech) => tech.unlock === 1);
  assert.equal(gate.id, "inland-waterways");
  assert.equal(sim.Game.TECHS[0].id, "inland-waterways", "first thing a company can research");
  assert.equal(sim.Game.TECHS[1].unlock, 2, "every later unlock moved up one");
});

test("the Coastal Freighter is locked until its research is bought", () => {
  const sim = loadGame();
  assert.equal(sim.Game.bestTierIndex(), 0);
  sim.state.cash = 10000;
  assert.equal(sim.Game.buyTech("road-haulage").ok, false, "research is in order");

  const bought = sim.Game.buyTech("inland-waterways");
  assert.equal(bought.ok, true, bought.message);
  assert.equal(sim.Game.bestTierIndex(), 1);
  assert.equal(sim.Game.tierUnlocked(1), true);
});

test("a version 6 save keeps the class it was written with", () => {
  const sim = loadGame();
  const imported = sim.Game.importSave(
    saveText({
      version: 6,
      routes: [
        { id: "r1", stops: ["rotterdam", "chicago"], vehicles: [{ tier: 0 }] },
        { id: "r2", stops: ["shanghai", "seoul"], vehicles: [{ tier: 2 }] },
      ],
    })
  );
  assert.equal(imported.ok, true, imported.message);
  assert.equal(sim.state.version, 7);
  assert.equal(sim.state.routes[0].vehicles[0].tier, 0, "the lorry stays where it was");
  assert.equal(sim.state.routes[1].vehicles[0].tier, 3, "an old tier 2 is the Freight Train now");
  assert.equal(sim.Game.TIERS[3].id, "freight-train");
});

/* --------------------------------------------------------- early manager */

test("the Dock Dispatcher is bought with cash, before any float", () => {
  const sim = loadGame();
  const info = sim.Game.officeInfo("dispatcher");
  assert.equal(info.ok, true);
  assert.equal(info.cashCost, 2500);
  assert.equal(info.sharesCost, 0);
  assert.equal(sim.state.shares, 0, "no shares are needed");

  sim.state.cash = 2400;
  assert.equal(sim.Game.buyOffice("dispatcher").ok, false, "not enough cash yet");

  sim.state.cash = 2500;
  const hired = sim.Game.buyOffice("dispatcher");
  assert.equal(hired.ok, true, hired.message);
  assert.equal(sim.state.cash, 0);
  assert.equal(sim.state.office.dispatcher, true);
});

test("the Dock Dispatcher adds one vehicle a minute, and only then", () => {
  const sim = loadGame();
  const route = makeRoute(sim, ["rotterdam", "chicago"], 0);
  sim.state.cash = 100000;
  sim.state.office.dispatcher = true;

  sim.advance(30, 1);
  assert.equal(route.vehicles.length, 1, "nothing happens in the first half minute");

  sim.advance(31, 1);
  assert.equal(route.vehicles.length, 2, "one vehicle after a minute");
});

test("the Dock Dispatcher waits until cash covers three times the price", () => {
  const sim = loadGame();
  const route = makeRoute(sim, ["rotterdam", "chicago"], 0);
  sim.state.cash = 100;
  sim.state.office.dispatcher = true;

  sim.advance(120, 1);
  assert.equal(route.vehicles.length, 1);
});

/* ---------------------------------------------------------------- welcome */

test("the welcome panel is unseen on a new company and stays dismissed", () => {
  const sim = loadGame();
  assert.equal(sim.state.welcomeSeen, false);

  sim.state.cash = 9000;
  sim.Game.buildRoute("rotterdam", "chicago");
  sim.Game.dismissWelcome();
  assert.equal(sim.state.welcomeSeen, true);

  const text = sim.Game.exportSave();
  const other = loadGame();
  assert.equal(other.Game.importSave(text).ok, true);
  assert.equal(other.state.welcomeSeen, true, "a reload keeps the answer");
});
