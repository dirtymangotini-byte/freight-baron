"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { loadGame, advance } = require("../tools/headless.js");

// A save is FB1:<base64 of the JSON>, so a fixture is built the same way the game encodes it.
function saveText(raw) {
  return `FB1:${Buffer.from(JSON.stringify(raw), "utf8").toString("base64")}`;
}

function makeRoute(sim, stops, tier = 0) {
  const route = {
    id: `r${sim.state.nextRouteId++}`,
    stops: [...stops],
    a: stops[0],
    b: stops[1],
    openedAt: sim.state.playtime,
    vehicles: [
      {
        tier,
        stopIndex: 0,
        t: 0,
        cargo: null,
        target: null,
        load: 0,
        hauledKm: 0,
        loadedAt: 0,
        moving: false,
        wait: 0,
      },
    ],
  };
  sim.state.routes.push(route);
  return route;
}

test("buildRoute writes a two-stop loop and keeps the a/b aliases", () => {
  const sim = loadGame();
  const built = sim.Game.buildRoute("rotterdam", "chicago");
  assert.equal(built.ok, true, built.message);

  const route = sim.state.routes[0];
  assert.equal(route.stops.join(","), "rotterdam,chicago");
  assert.equal(route.a, undefined, "the pair aliases are gone");
  assert.equal(route.b, undefined);
  assert.equal(route.vehicles[0].stopIndex, 0);
  assert.equal(route.vehicles[0].hauledKm, 0);
});

test("a v5 save with {a,b} routes loads as a stop loop", () => {
  const sim = loadGame();
  const result = sim.Game.importSave(
    saveText({
      version: 5,
      cash: 4321,
      nextRouteId: 2,
      routes: [
        {
          id: "r1",
          a: "rotterdam",
          b: "chicago",
          openedAt: 5,
          vehicles: [{ tier: 1, dir: 1, t: 3, cargo: "food", load: 4, moving: true, wait: 0 }],
        },
      ],
    })
  );

  assert.equal(result.ok, true, result.message);
  assert.equal(sim.state.cash, 4321);
  assert.equal(sim.state.version, 6);

  const route = sim.state.routes[0];
  assert.equal(route.stops.join(","), "rotterdam,chicago");
  assert.equal(route.stops[0], "rotterdam");
  assert.equal(route.stops[1], "chicago");

  const vehicle = route.vehicles[0];
  assert.equal(vehicle.stopIndex, 1, "dir 1 means it was heading to the second stop");
  assert.equal(vehicle.target, null);
  assert.equal(vehicle.hauledKm, 0);
  assert.equal(vehicle.load, 4);
  assert.equal(vehicle.cargo, "food");
});

test("sanitize drops unknown stops, duplicates and anything past maxStops", () => {
  const sim = loadGame();
  const imported = sim.Game.importSave(
    saveText({
      version: 6,
      routes: [
        {
          id: "r1",
          stops: ["rotterdam", "rotterdam", "chicago", "nowhere", "moscow", "tokyo", "lagos", "cairo", "dubai", "perth"],
          vehicles: [{ tier: 0 }],
        },
      ],
    })
  );

  assert.equal(imported.ok, true, imported.message);
  const route = sim.state.routes[0];
  assert.equal(route.stops.join(","), "rotterdam,chicago,moscow,tokyo,lagos");
  assert.equal(route.vehicles[0].stopIndex, 0);
  assert.equal(route.stops[0], "rotterdam");
  assert.equal(route.stops[1], "chicago");
});

test("legKm and loopKm measure the closed loop", () => {
  const sim = loadGame();
  const route = makeRoute(sim, ["rotterdam", "chicago", "houston"]);

  const first = sim.Game.legKm(route, 0);
  const expected = sim.Game.distanceKm(sim.Game.town("rotterdam"), sim.Game.town("chicago"));
  assert.ok(Math.abs(first - expected) < 1e-9);

  const loop = sim.Game.loopKm(route);
  const manual =
    sim.Game.legKm(route, 0) + sim.Game.legKm(route, 1) + sim.Game.legKm(route, 2);
  assert.ok(Math.abs(loop - manual) < 1e-9);
  assert.ok(Math.abs(sim.Game.legKm(route, 3) - first) < 1e-9, "legs wrap");
});

test("a vehicle visits the stops in order and comes back round", () => {
  const sim = loadGame();
  const route = makeRoute(sim, ["rotterdam", "chicago", "houston"]);
  const vehicle = route.vehicles[0];

  const seen = [];
  for (let second = 0; second < 6000; second += 1) {
    sim.Game.tick(1);
    if (seen[seen.length - 1] !== vehicle.stopIndex) seen.push(vehicle.stopIndex);
  }

  assert.ok(seen.length >= 4, `expected several stops, saw ${seen.join(",")}`);
  assert.deepEqual(Array.from(seen.slice(1, 4)), [1, 2, 0]);
});

test("a load is only ever taken for a stop that accepts it", () => {
  const sim = loadGame();
  // Nairobi farms grain; Cairo has no industry and takes no grain; Rotterdam's food
  // plant does, so grain must ride past Cairo and be sold at the far end.
  sim.state.stocks.nairobi.output = 100;
  const route = makeRoute(sim, ["nairobi", "cairo", "rotterdam"]);
  const vehicle = route.vehicles[0];

  sim.Game.tick(1);
  assert.equal(vehicle.cargo, "grain");
  assert.equal(vehicle.target, 2, "grain is loaded for Rotterdam, not for Cairo");

  const arrivals = [];
  for (let second = 0; second < 900; second += 1) {
    sim.Game.tick(1);
    arrivals.push(...sim.Game.consumeArrivals());
  }

  const grain = arrivals.find((arrival) => arrival.cargo === "grain");
  assert.ok(grain, "the grain should have been sold");
  assert.equal(grain.cityId, "rotterdam");
  assert.ok(arrivals.every((arrival) => arrival.cityId !== "cairo" || arrival.cargo !== "grain"));
});

test("a stop with nothing in stock still works round the loop", () => {
  const sim = loadGame();
  for (const city of sim.Game.TOWNS) {
    sim.state.stocks[city.id] = { output: 0, rate: 0, inputs: {} };
    sim.state.passengers[city.id] = { pool: 0 };
  }
  const route = makeRoute(sim, ["rotterdam", "chicago"]);
  const vehicle = route.vehicles[0];

  // A dock with nothing to fill it waits out the ceiling, then leaves anyway; the
  // point is that the loop never stalls, whatever the stock does.
  let changes = 0;
  let last = vehicle.stopIndex;
  for (let second = 0; second < 900; second += 1) {
    sim.Game.tick(1);
    if (vehicle.stopIndex !== last) {
      changes += 1;
      last = vehicle.stopIndex;
    }
  }
  assert.ok(changes >= 1, "the vehicle still works round the loop with nothing to haul");
  assert.ok(vehicle.load >= 0);
});

test("fuzz: no vehicle ever carries cargo no later stop accepts", () => {
  const sim = loadGame();
  const towns = sim.Game.TOWNS.map((city) => city.id);
  const capacity = sim.Game.TIERS[0].capacity;

  for (let i = 0; i < 40; i += 1) {
    const size = 2 + (i % 4);
    const stops = [];
    while (stops.length < size) {
      const id = towns[(i * 7 + stops.length * 11) % towns.length];
      if (!stops.includes(id)) stops.push(id);
    }
    const route = makeRoute(sim, stops);
    const vehicle = route.vehicles[0];

    for (let second = 0; second < 120; second += 1) {
      sim.Game.tick(1);
      if (vehicle.cargo) {
        assert.ok(
          vehicle.target !== null && vehicle.target >= 0 && vehicle.target < route.stops.length,
          `target ${vehicle.target} out of range for ${route.stops.join(">")}`
        );
        assert.ok(
          sim.Game.accepts(route.stops[vehicle.target], vehicle.cargo),
          `${route.stops[vehicle.target]} does not accept ${vehicle.cargo}`
        );
        assert.ok(vehicle.load <= capacity, "a load cannot exceed the tier capacity");
      }
    }
    sim.state.routes.length = 0;
  }
});
