/* Freight Baron — static game data. */
(function (global) {
  "use strict";

  /* ------------------------------------------------------------- world map */

  // The map is a Mercator projection cropped to the latitudes the network uses.
  // assets/world.js ships the coastline drawn in exactly this coordinate space.
  const MAP = {
    width: 1000,
    height: 501,
    latTop: 74,
    latBottom: -56,
    lonLeft: -180,
    lonRight: 180,
  };

  const mercator = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  const MERC_TOP = mercator(MAP.latTop);
  const MERC_BOTTOM = mercator(MAP.latBottom);

  function project(lat, lon) {
    return {
      x: ((lon - MAP.lonLeft) / (MAP.lonRight - MAP.lonLeft)) * MAP.width,
      y: ((MERC_TOP - mercator(lat)) / (MERC_TOP - MERC_BOTTOM)) * MAP.height,
    };
  }

  /* -------------------------------------------------------------- cargo */

  // `value` is the base price of one unit at zero distance; distance multiplies it.
  const CARGO = {
    grain: { name: "Grain", icon: "🌾", value: 6, color: "#d8c37e" },
    livestock: { name: "Livestock", icon: "🐄", value: 6.5, color: "#c9a27a" },
    ironOre: { name: "Iron Ore", icon: "⛏️", value: 7, color: "#9aa7b2" },
    coal: { name: "Coal", icon: "🪨", value: 5, color: "#8b95a1" },
    oil: { name: "Crude Oil", icon: "🛢️", value: 6.5, color: "#7d8f6a" },
    steel: { name: "Steel", icon: "🔩", value: 13, color: "#aebcc9" },
    food: { name: "Food", icon: "🥫", value: 11, color: "#e0b062" },
    fuel: { name: "Fuel", icon: "⛽", value: 11, color: "#e08b62" },
    goods: { name: "Goods", icon: "📦", value: 16, color: "#b18be0" },
  };

  // City consumption per unit of market size. These cargos are what towns buy.
  const DEMAND = { goods: 1.5, food: 1.2, fuel: 0.8 };

  // A city hosts at most one industry. `inputs` are consumed per unit produced.
  const INDUSTRIES = {
    farm: { name: "Farm", icon: "🌾", produces: "grain", output: 3.0 },
    ranch: { name: "Ranch", icon: "🐄", produces: "livestock", output: 2.4 },
    ironMine: { name: "Iron Mine", icon: "⛏️", produces: "ironOre", output: 2.4 },
    coalMine: { name: "Coal Mine", icon: "🪨", produces: "coal", output: 2.4 },
    oilWell: { name: "Oil Well", icon: "🛢️", produces: "oil", output: 2.8 },
    steelMill: {
      name: "Steel Mill",
      icon: "🔩",
      produces: "steel",
      output: 2.0,
      inputs: { ironOre: 2, coal: 1 },
    },
    refinery: { name: "Refinery", icon: "⚗️", produces: "fuel", output: 2.2, inputs: { oil: 2 } },
    foodPlant: {
      name: "Food Plant",
      icon: "🥫",
      produces: "food",
      output: 2.4,
      inputs: { grain: 2, livestock: 1 },
    },
    factory: { name: "Factory", icon: "🏗️", produces: "goods", output: 2.4, inputs: { steel: 2 } },
  };

  /* --------------------------------------------------------------- cities */

  // Real cities at their real coordinates. `value` is their market size, and
  // `industry` is the works sited near the city (if any).
  // labelAnchor / labelDx / labelDy nudge crowded labels without moving markers.
  const CITIES = [
    { id: "rotterdam", name: "Rotterdam", lat: 51.92, lon: 4.48, value: 1.5, industry: "foodPlant" },
    { id: "moscow", name: "Moscow", lat: 55.75, lon: 37.62, value: 1.6, industry: "refinery" },
    { id: "new-york", name: "New York", lat: 40.71, lon: -74.01, value: 2.0, industry: null,
      labelAnchor: "start", labelDx: 9 },
    { id: "chicago", name: "Chicago", lat: 41.88, lon: -87.63, value: 1.5, industry: "steelMill",
      labelAnchor: "end", labelDx: -9 },
    { id: "los-angeles", name: "Los Angeles", lat: 34.05, lon: -118.24, value: 1.5, industry: "factory" },
    { id: "sao-paulo", name: "São Paulo", lat: -23.55, lon: -46.63, value: 1.6, industry: "ranch" },
    { id: "santiago", name: "Santiago", lat: -33.45, lon: -70.67, value: 1.2, industry: "ironMine" },
    { id: "lagos", name: "Lagos", lat: 6.52, lon: 3.38, value: 1.3, industry: null },
    { id: "nairobi", name: "Nairobi", lat: -1.29, lon: 36.82, value: 1.1, industry: "farm" },
    { id: "johannesburg", name: "Johannesburg", lat: -26.2, lon: 28.05, value: 1.3, industry: "coalMine" },
    { id: "dubai", name: "Dubai", lat: 25.2, lon: 55.27, value: 1.4, industry: "oilWell" },
    { id: "singapore", name: "Singapore", lat: 1.35, lon: 103.82, value: 1.6, industry: null },
    { id: "shanghai", name: "Shanghai", lat: 31.23, lon: 121.47, value: 1.7, industry: "factory",
      labelAnchor: "end", labelDx: -8 },
    { id: "tokyo", name: "Tokyo", lat: 35.68, lon: 139.69, value: 1.9, industry: null,
      labelAnchor: "start", labelDx: 8 },
    { id: "perth", name: "Perth", lat: -31.95, lon: 115.86, value: 1.1, industry: "coalMine" },
    { id: "sydney", name: "Sydney", lat: -33.87, lon: 151.21, value: 1.6, industry: null },
  ];

  // x/y are map coordinates in the MAP.width × MAP.height viewBox.
  const TOWNS = CITIES.map((city) => ({ ...city, ...project(city.lat, city.lon) }));

  /* ------------------------------------------------------------ vehicles */

  // speed is kilometres per second of real time; capacity is cargo units per run.
  // Each step up carries more and moves faster, and is worth more per dollar than the last.
  const TIERS = [
    { id: "lorry", name: "Lorry", icon: "🚚", cost: 240, speed: 40, capacity: 10, color: "#9db4c8" },
    { id: "road-train", name: "Road Train", icon: "🚛", cost: 600, speed: 55, capacity: 27, color: "#f5a524" },
    { id: "freight-train", name: "Freight Train", icon: "🚂", cost: 1500, speed: 80, capacity: 64, color: "#34d399" },
    { id: "diesel-express", name: "Diesel Express", icon: "🚄", cost: 4000, speed: 150, capacity: 120, color: "#38bdf8" },
    { id: "cargo-plane", name: "Cargo Plane", icon: "✈️", cost: 12000, speed: 320, capacity: 218, color: "#a78bfa" },
    { id: "hyperloop", name: "Hyperloop Pod", icon: "🚡", cost: 36000, speed: 550, capacity: 470, color: "#f472b6" },
    { id: "orbital-freighter", name: "Orbital Freighter", icon: "🛰️", cost: 120000, speed: 900, capacity: 1150, color: "#facc15" },
  ];

  /* -------------------------------------------------------------- research */

  // Technologies must be researched in order. `unlock` is a TIERS index.
  const TECHS = [
    { id: "road-haulage", name: "Road Haulage", icon: "🛣️", cost: 1200, unlock: 1, desc: "Unlocks the Road Train." },
    { id: "rail-freight", name: "Rail Freight", icon: "🛤️", cost: 4000, unlock: 2, desc: "Unlocks the Freight Train." },
    { id: "diesel-power", name: "Diesel Power", icon: "⚙️", cost: 9000, mult: 0.35, desc: "+35% freight rates on every line." },
    { id: "high-speed", name: "High-Speed Freight", icon: "⚡", cost: 20000, unlock: 3, desc: "Unlocks the Diesel Express." },
    { id: "containerisation", name: "Containerisation", icon: "📦", cost: 45000, mult: 0.45, desc: "+45% freight rates on every line." },
    { id: "air-cargo", name: "Air Cargo", icon: "🛫", cost: 90000, unlock: 4, desc: "Unlocks the Cargo Plane." },
    { id: "jit-logistics", name: "Just-in-Time Logistics", icon: "⏱️", cost: 180000, mult: 0.6, desc: "+60% freight rates on every line." },
    { id: "vacuum-transit", name: "Vacuum Transit", icon: "🕳️", cost: 350000, unlock: 5, desc: "Unlocks the Hyperloop Pod." },
    {
      id: "network-automation",
      name: "Network Automation",
      icon: "🤖",
      cost: 700000,
      mult: 0.9,
      slots: 1,
      desc: "+90% freight rates and +1 vehicle slot on every line.",
    },
    { id: "orbital-launch", name: "Orbital Launch", icon: "🚀", cost: 1400000, unlock: 6, desc: "Unlocks the Orbital Freighter." },
  ];

  /* ------------------------------------------------------------- rivals */

  // Rival hauliers fight you for the same cargo flows.
  const RIVALS = [
    { id: "continental", name: "Continental Freight", color: "#f5a524" },
    { id: "bluestar", name: "Blue Star Lines", color: "#58b4ff" },
    { id: "pacific", name: "Pacific Haulage", color: "#f472b6" },
  ];

  /* ------------------------------------------------------------ the office */

  // Automation bought with shares. Shares are permanent, so these survive an IPO.
  const OFFICE = [
    {
      id: "lineManager",
      name: "Line Manager",
      icon: "📋",
      shares: 3,
      desc: "Keeps every line topped up with vehicles whenever cash allows.",
    },
    {
      id: "trafficManager",
      name: "Traffic Manager",
      icon: "🧰",
      shares: 4,
      desc: "Refits old fleets to your newest vehicle as soon as you can afford it.",
    },
    {
      id: "researchDirector",
      name: "Research Director",
      icon: "🔬",
      shares: 5,
      desc: "Researches the next technology automatically once it is affordable.",
    },
    {
      id: "routePlanner",
      name: "Route Planner",
      icon: "🗺️",
      shares: 6,
      desc: "Opens new lines between cities that still have an unserved cargo flow.",
    },
    {
      id: "networkDirector",
      name: "Network Director",
      icon: "📉",
      shares: 8,
      desc: "Closes lines that rivals and saturated demand have made unprofitable.",
    },
  ];

  /* ------------------------------------------------------------ tuning */

  const CONFIG = {
    startingCash: 5000,
    saveKey: "freight-baron-save-v3",
    // Line survey = routeBaseCost * (distance in km / routeCostKm) ^ routeCostExponent
    routeBaseCost: 80,
    routeCostKm: 300,
    routeCostExponent: 1.25,
    // Vehicle slots = 1 + floor(km / slotKm) + technology bonus
    slotKm: 1200,
    maxSlots: 12,
    // Price per unit = cargo value * (1 + km / haulKm)
    haulKm: 3000,
    // Loading, shunting and paperwork at each end of a run.
    handlingSeconds: 2,
    // A vehicle waits at the dock until it is full or this many seconds pass.
    loadWait: 20,
    // ...never longer than this, even for a huge freighter at a trickle of supply.
    loadCeiling: 300,
    // Delivering `demandBuffer` units into one market in quick succession
    // multiplies its price by 1 / (1 + pressure * demandPressure).
    demandBuffer: 240,
    demandPressure: 0.5,
    demandDecaySeconds: 45,
    // Industry buffers. Every industry opens with a little stock on hand so the
    // first lorry out of a new lane has something to carry.
    inputCap: 180,
    outputCap: 240,
    startStock: 120,
    // Every industry runs a small baseline output even without inputs, so a chain
    // that loses its feed never goes completely dead. Full input supply earns the rest.
    baseProduction: 0.3,
    // Rival hauliers creep onto unserved lanes and are pushed back by deliveries.
    rivalGrowth: 0.0001,
    rivalMax: 0.5,
    rivalReliefPerUnit: 0.0015,
    // Vehicle price grows by this factor per vehicle already on the line.
    vehicleCostGrowth: 1.15,
    retrofitFactor: 1.25,
    // Refund when a line is closed.
    scrapFactor: 0.4,
    prestigeShareBonus: 0.08,
    prestigeThreshold: 20000,
    offlineCapSeconds: 4 * 3600,
    offlineEfficiency: 0.6,
    automationInterval: 2,
  };

  global.FB_DATA = {
    MAP,
    project,
    TOWNS,
    CARGO,
    DEMAND,
    INDUSTRIES,
    TIERS,
    TECHS,
    RIVALS,
    OFFICE,
    CONFIG,
  };
})(window);
