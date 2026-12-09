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
    passengers: { name: "Passengers", icon: "👥", value: 4.6, color: "#8fd3ff" },
  };

  // City consumption per unit of market size. These cargos are what towns buy.
  // Every city both makes and takes passengers, so any two cities can trade.
  const DEMAND = { goods: 1.5, food: 1.2, fuel: 0.8, passengers: 1.0 };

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
    { id: "rotterdam", name: "Rotterdam", lat: 51.92, lon: 4.48, value: 1.5, major: true, industry: "foodPlant" },
    { id: "moscow", name: "Moscow", lat: 55.75, lon: 37.62, value: 1.6, industry: "refinery" },
    { id: "new-york", name: "New York", lat: 40.71, lon: -74.01, value: 2.0, major: true, industry: null,
      labelAnchor: "start", labelDx: 9 },
    { id: "chicago", name: "Chicago", lat: 41.88, lon: -87.63, value: 1.5, industry: "steelMill",
      labelAnchor: "end", labelDx: -9 },
    { id: "los-angeles", name: "Los Angeles", lat: 34.05, lon: -118.24, value: 1.5, major: true, industry: "factory" },
    { id: "sao-paulo", name: "São Paulo", lat: -23.55, lon: -46.63, value: 1.6, major: true, industry: "ranch" },
    { id: "santiago", name: "Santiago", lat: -33.45, lon: -70.67, value: 1.2, industry: "ironMine" },
    { id: "lagos", name: "Lagos", lat: 6.52, lon: 3.38, value: 1.3, major: true, industry: null },
    { id: "nairobi", name: "Nairobi", lat: -1.29, lon: 36.82, value: 1.1, industry: "farm" },
    { id: "johannesburg", name: "Johannesburg", lat: -26.2, lon: 28.05, value: 1.3, industry: "coalMine" },
    { id: "dubai", name: "Dubai", lat: 25.2, lon: 55.27, value: 1.4, major: true, industry: "oilWell" },
    { id: "singapore", name: "Singapore", lat: 1.35, lon: 103.82, value: 1.6, major: true, industry: null,
      labelAnchor: "end", labelDx: -8 },
    { id: "shanghai", name: "Shanghai", lat: 31.23, lon: 121.47, value: 1.7, major: true, industry: "factory",
      labelAnchor: "end", labelDx: -10, labelDy: 6 },
    { id: "tokyo", name: "Tokyo", lat: 35.68, lon: 139.69, value: 1.9, industry: null,
      labelAnchor: "start", labelDx: 8 },
    { id: "perth", name: "Perth", lat: -31.95, lon: 115.86, value: 1.1, industry: "coalMine" },
    { id: "sydney", name: "Sydney", lat: -33.87, lon: 151.21, value: 1.6, major: true, industry: null },
    { id: "istanbul", name: "Istanbul", lat: 41.01, lon: 28.98, value: 1.5, industry: null,
      labelAnchor: "start", labelDx: 10, labelDy: -6 },
    { id: "cairo", name: "Cairo", lat: 30.04, lon: 31.24, value: 1.5, industry: null },
    { id: "mumbai", name: "Mumbai", lat: 19.08, lon: 72.88, value: 1.7, major: true, industry: "factory",
      labelAnchor: "start", labelDx: 12, labelDy: 6 },
    { id: "hong-kong", name: "Hong Kong", lat: 22.32, lon: 114.17, value: 1.8, industry: null },
    { id: "seoul", name: "Seoul", lat: 37.57, lon: 126.98, value: 1.7, industry: "factory",
      labelAnchor: "end", labelDx: -10 },
    { id: "jakarta", name: "Jakarta", lat: -6.21, lon: 106.85, value: 1.5, industry: "farm" },
    { id: "auckland", name: "Auckland", lat: -36.85, lon: 174.76, value: 1.0, industry: null,
      labelAnchor: "end", labelDx: -10, labelDy: 12 },
    { id: "vancouver", name: "Vancouver", lat: 49.28, lon: -123.12, value: 1.2, industry: null },
    { id: "mexico-city", name: "Mexico City", lat: 19.43, lon: -99.13, value: 1.6, industry: null,
      labelDy: 8 },
    { id: "houston", name: "Houston", lat: 29.76, lon: -95.37, value: 1.6, industry: "oilWell",
      labelAnchor: "start", labelDx: 10, labelDy: -4 },
    { id: "lima", name: "Lima", lat: -12.05, lon: -77.04, value: 1.2, industry: "ironMine" },
    { id: "buenos-aires", name: "Buenos Aires", lat: -34.6, lon: -58.38, value: 1.4, industry: "ranch",
      labelAnchor: "start", labelDx: 10 },
  ];

  // x/y are map coordinates in the MAP.width × MAP.height viewBox.
  const TOWNS = CITIES.map((city) => ({ ...city, ...project(city.lat, city.lon) }));

  /* ------------------------------------------------------------ vehicles */

  // speed is kilometres per second of real time; capacity is cargo units per run;
  // upkeep is the cash each vehicle costs per second. The two cheapest classes are
  // free to run, so a new company is never charged for what day one can afford.
  const TIERS = [
    { id: "lorry", name: "Lorry", icon: "🚚", cost: 240, speed: 40, capacity: 10, upkeep: 0, color: "#9db4c8" },
    { id: "coastal", name: "Coastal Freighter", icon: "⛴️", cost: 170, speed: 45, capacity: 16, upkeep: 0, color: "#4fb3d9" },
    { id: "road-train", name: "Road Train", icon: "🚛", cost: 600, speed: 55, capacity: 27, upkeep: 0.03, color: "#f5a524" },
    { id: "freight-train", name: "Freight Train", icon: "🚂", cost: 1500, speed: 80, capacity: 64, upkeep: 0.08, color: "#34d399" },
    { id: "diesel-express", name: "Diesel Express", icon: "🚄", cost: 4000, speed: 150, capacity: 120, upkeep: 0.2, color: "#38bdf8" },
    { id: "drone-swarm", name: "Drone Swarm", icon: "🛸", cost: 8000, speed: 240, capacity: 150, upkeep: 0.3, color: "#22d3ee" },
    { id: "cargo-plane", name: "Cargo Plane", icon: "✈️", cost: 12000, speed: 320, capacity: 218, upkeep: 0.5, color: "#a78bfa" },
    { id: "hyperloop", name: "Hyperloop Pod", icon: "🚡", cost: 36000, speed: 550, capacity: 470, upkeep: 1.2, color: "#f472b6" },
    { id: "maglev", name: "Maglev Freight", icon: "🚝", cost: 80000, speed: 700, capacity: 650, upkeep: 2, color: "#818cf8" },
    { id: "orbital-freighter", name: "Orbital Freighter", icon: "🛰️", cost: 120000, speed: 900, capacity: 1150, upkeep: 3, color: "#facc15" },
    { id: "fusion-hauler", name: "Fusion Hauler", icon: "⚛️", cost: 400000, speed: 1400, capacity: 2200, upkeep: 5, color: "#fb7185" },
  ];

  // Fixed-size loans for the Company panel. The fee grows from zero to `fee` of the
  // principal across `termSeconds`, so repaying early costs less and waiting costs
  // more, but it never grows past that fee.
  const LOANS = [
    { id: "short", name: "Short loan", amount: 2000, fee: 0.05, termSeconds: 600 },
    { id: "medium", name: "Company loan", amount: 10000, fee: 0.08, termSeconds: 900 },
    { id: "large", name: "Expansion loan", amount: 50000, fee: 0.12, termSeconds: 1200 },
  ];

  // Saves written before the fleet grew store tier indices from this older list.
  const LEGACY_TIERS = [
    "lorry",
    "road-train",
    "freight-train",
    "diesel-express",
    "cargo-plane",
    "hyperloop",
    "orbital-freighter",
  ];

  /* -------------------------------------------------------------- research */

  // Technologies must be researched in order. `unlock` is a TIERS index.
  const TECHS = [
    { id: "inland-waterways", name: "Inland Waterways", icon: "⛴️", cost: 600, unlock: 1, desc: "Unlocks the Coastal Freighter." },
    { id: "road-haulage", name: "Road Haulage", icon: "🛣️", cost: 1200, unlock: 2, desc: "Unlocks the Road Train." },
    { id: "rail-freight", name: "Rail Freight", icon: "🛤️", cost: 4000, unlock: 3, desc: "Unlocks the Freight Train." },
    { id: "diesel-power", name: "Diesel Power", icon: "⚙️", cost: 9000, mult: 0.35, desc: "+35% freight rates on every line." },
    { id: "high-speed", name: "High-Speed Freight", icon: "⚡", cost: 20000, unlock: 4, desc: "Unlocks the Diesel Express." },
    { id: "drone-logistics", name: "Drone Logistics", icon: "🛸", cost: 30000, unlock: 5, desc: "Unlocks the Drone Swarm." },
    { id: "containerisation", name: "Containerisation", icon: "📦", cost: 45000, mult: 0.45, desc: "+45% freight rates on every line." },
    { id: "air-cargo", name: "Air Cargo", icon: "🛫", cost: 90000, unlock: 6, desc: "Unlocks the Cargo Plane." },
    { id: "jit-logistics", name: "Just-in-Time Logistics", icon: "⏱️", cost: 180000, mult: 0.6, desc: "+60% freight rates on every line." },
    { id: "vacuum-transit", name: "Vacuum Transit", icon: "🕳️", cost: 350000, unlock: 7, desc: "Unlocks the Hyperloop Pod." },
    { id: "maglev-freight", name: "Maglev Freight", icon: "🚝", cost: 500000, unlock: 8, desc: "Unlocks the Maglev Freight." },
    { id: "network-automation", name: "Network Automation", icon: "🤖", cost: 700000, mult: 0.9, desc: "+90% freight rates on every line." },
    { id: "orbital-launch", name: "Orbital Launch", icon: "🚀", cost: 1400000, unlock: 9, desc: "Unlocks the Orbital Freighter." },
    { id: "fusion-drive", name: "Fusion Drive", icon: "⚛️", cost: 2500000, unlock: 10, desc: "Unlocks the Fusion Hauler." },
  ];

  /* ------------------------------------------------------------- rivals */

  // Rival hauliers fight you for the same cargo flows.
  const RIVALS = [
    { id: "continental", name: "Continental Freight", color: "#f5a524" },
    { id: "bluestar", name: "Blue Star Lines", color: "#58b4ff" },
    { id: "pacific", name: "Pacific Haulage", color: "#f472b6" },
  ];

  /* ------------------------------------------------------------ the office */

  // Automation. The dispatcher is the only one bought with cash, so a company can keep
  // playing itself before it has ever floated; it is the weakest of the five.
  const OFFICE = [
    {
      id: "dispatcher",
      name: "Dock Dispatcher",
      icon: "🛠️",
      cash: 2500,
      shares: 0,
      desc: "Adds one vehicle a minute to the line with the fewest, once cash covers three times its price.",
    },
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

  /* ---------------------------------------------------------- milestones */

  // First-time goals. Each pays a small permanent bonus and survives a
  // flotation, so there is always one more thing on the board to work towards.
  const MILESTONES = [
    { id: "first-haul", name: "First haul", desc: "Open your first line.", bonus: 0.01,
      test: (s) => s.stats.routesBuilt >= 1 },
    { id: "ten-lines", name: "Ten lines", desc: "Run ten lines at once.", bonus: 0.01,
      test: (s) => s.routes.length >= 10 },
    { id: "busy-docks", name: "Busy docks", desc: "Deliver 100 loads.", bonus: 0.01,
      test: (s) => s.stats.deliveries >= 100 },
    { id: "people-mover", name: "People mover", desc: "Carry 500 passengers.", bonus: 0.01,
      test: (s) => s.stats.passengerDeliveries >= 500 },
    { id: "subsidy-taken", name: "Subsidy taken", desc: "Win a town subsidy.", bonus: 0.01,
      test: (s) => s.stats.subsidies >= 1 },
    { id: "rail-age", name: "Rail age", desc: "Research Rail Freight.", bonus: 0.01,
      test: (s) => !!s.techs["rail-freight"] },
    { id: "air-freight", name: "Air freight", desc: "Research Air Cargo.", bonus: 0.01,
      test: (s) => !!s.techs["air-cargo"] },
    { id: "vacuum-transit", name: "Vacuum transit", desc: "Research Vacuum Transit.", bonus: 0.01,
      test: (s) => !!s.techs["vacuum-transit"] },
    { id: "city-builder", name: "City builder", desc: "Grow one city market by 25%.", bonus: 0.01,
      test: (s) => Object.values(s.growth || {}).some((value) => value >= 0.25) },
    { id: "millionaire", name: "Millionaire", desc: "Earn $1,000,000 in total.", bonus: 0.02,
      test: (s) => s.lifetimeEarned >= 1000000 },
    { id: "flagship-fleet", name: "Flagship fleet", desc: "Run a line made only of your best vehicle.",
      bonus: 0.02,
      test: (s) =>
        s.routes.some(
          (route) =>
            route.vehicles.length > 0 &&
            route.vehicles.every((vehicle) => vehicle.tier === TIERS.length - 1)
        ) },
    { id: "full-office", name: "Full office", desc: "Hire every manager.", bonus: 0.02,
      test: (s) => OFFICE.every((item) => s.office[item.id]) },
    { id: "world-network", name: "World network", desc: "Run forty lines at once.", bonus: 0.02,
      test: (s) => s.routes.length >= 40 },
    { id: "public-company", name: "Public company", desc: "Float the company once.", bonus: 0.01,
      test: (s) => s.stats.prestiges >= 1 },
  ];

  /* ------------------------------------------------------------ tuning */

  const CONFIG = {
    startingCash: 5000,
    saveKey: "freight-baron-save-v3",
    // Line survey = routeBaseCost * (distance in km / routeCostKm) ^ routeCostExponent
    routeBaseCost: 80,
    routeCostKm: 300,
    routeCostExponent: 1.25,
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
    // One Fill tap commits at most this share of the bank, and this many vehicles.
    fillShare: 0.25,
    fillMax: 5,
    // Refund when a line is closed.
    scrapFactor: 0.4,
    prestigeShareBonus: 0.08,
    prestigeThreshold: 20000,
    // Any gap longer than this is credited the idle way: capped and at efficiency.
    awayThreshold: 60,
    offlineCapSeconds: 4 * 3600,
    offlineEfficiency: 0.6,
    automationInterval: 2,
    // Every city produces passengers at this rate per point of market size, and
    // holds this many per point before the queue is full.
    passengerRate: 0.3,
    passengerBuffer: 45,
    passengerStart: 20,
    // Delivering cargo develops the receiving city (Transport Tycoon town growth).
    growthMax: 0.6,
    growthPerUnit: 0.0001,
    // Town subsidies: a rotating offer to open a specific line on a deadline.
    subsidyFirstDelay: 90,
    subsidyInterval: 210,
    subsidyWindow: 240,
    subsidyBonusFactor: 1.6,
    subsidyBoost: 0.35,
    subsidyBoostSeconds: 300,
    // Network core: a route is a closed loop of up to this many stops.
    maxStops: 5,
    // Station ratings. A station's rating decays with time since the last call and
    // rises with how many calls it gets inside the memory window. A stop that has
    // never been served sits at the neutral value, so a new line is not born punished.
    ratingMemorySeconds: 180,
    ratingCallsTarget: 6,
    ratingNeutral: 0.7075,
    ratingFloor: 0.35,
    // A load pays less the longer it took to reach its stop, measured against the
    // slowest vehicle in the game so upgrading a fleet compounds with throughput.
    decayWindowLegs: 4,
    decayFloor: 0.35,
    // One knob for pacing: the network multipliers ship at 1 so the bot-divergence
    // gate measures the raw mechanic, then this is tuned against the balance fixture.
    networkValueScale: 1,
  };

  global.FB_DATA = {
    MAP,
    project,
    TOWNS,
    LEGACY_TIERS,
    CARGO,
    DEMAND,
    INDUSTRIES,
    TIERS,
    TECHS,
    RIVALS,
    OFFICE,
    MILESTONES,
    LOANS,
    CONFIG,
  };
})(window);
