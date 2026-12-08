"use strict";

// Push a route into a live state the way buildRoute would, for tests that need three
// or more stops before the UI can create them.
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
        passThrough: false,
      },
    ],
  };
  sim.state.routes.push(route);
  return route;
}

// A save is FB1:<base64 of the JSON>, so a fixture is built the way the game encodes it.
function saveText(raw) {
  return `FB1:${Buffer.from(JSON.stringify(raw), "utf8").toString("base64")}`;
}

module.exports = { makeRoute, saveText };
