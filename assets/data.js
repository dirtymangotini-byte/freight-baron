/* Freight Baron — static game data. */
(function (global) {
  "use strict";

  const TOWN_TYPES = {
    port: { label: "Seaport", icon: "⚓" },
    farm: { label: "Farmland", icon: "🌾" },
    mine: { label: "Mining", icon: "⛏️" },
    factory: { label: "Industry", icon: "🏭" },
    city: { label: "City", icon: "🏙️" },
  };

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

  // Real cities at their real coordinates. `value` is the size of their market.
  // labelAnchor / labelDx / labelDy nudge crowded labels without moving markers.
  const CITIES = [
    { id: "rotterdam", name: "Rotterdam", type: "port", lat: 51.92, lon: 4.48, value: 1.5 },
    { id: "moscow", name: "Moscow", type: "city", lat: 55.75, lon: 37.62, value: 1.6 },
    { id: "new-york", name: "New York", type: "city", lat: 40.71, lon: -74.01, value: 2.0,
      labelAnchor: "start", labelDx: 9 },
    { id: "chicago", name: "Chicago", type: "factory", lat: 41.88, lon: -87.63, value: 1.5,
      labelAnchor: "end", labelDx: -9 },
    { id: "los-angeles", name: "Los Angeles", type: "port", lat: 34.05, lon: -118.24, value: 1.5 },
    { id: "sao-paulo", name: "São Paulo", type: "city", lat: -23.55, lon: -46.63, value: 1.6 },
    { id: "santiago", name: "Santiago", type: "mine", lat: -33.45, lon: -70.67, value: 1.2 },
    { id: "lagos", name: "Lagos", type: "port", lat: 6.52, lon: 3.38, value: 1.3 },
    { id: "nairobi", name: "Nairobi", type: "farm", lat: -1.29, lon: 36.82, value: 1.1 },
    { id: "johannesburg", name: "Johannesburg", type: "mine", lat: -26.2, lon: 28.05, value: 1.3 },
    { id: "dubai", name: "Dubai", type: "port", lat: 25.2, lon: 55.27, value: 1.4 },
    { id: "singapore", name: "Singapore", type: "port", lat: 1.35, lon: 103.82, value: 1.6 },
    { id: "shanghai", name: "Shanghai", type: "factory", lat: 31.23, lon: 121.47, value: 1.7,
      labelAnchor: "end", labelDx: -8 },
    { id: "tokyo", name: "Tokyo", type: "city", lat: 35.68, lon: 139.69, value: 1.9,
      labelAnchor: "start", labelDx: 8 },
    { id: "perth", name: "Perth", type: "mine", lat: -31.95, lon: 115.86, value: 1.1 },
    { id: "sydney", name: "Sydney", type: "city", lat: -33.87, lon: 151.21, value: 1.6 },
  ];

  // x/y are map coordinates in the MAP.width × MAP.height viewBox.
  const TOWNS = CITIES.map((city) => ({ ...city, ...project(city.lat, city.lon) }));

  // A vehicle is defined by its per-vehicle base rate at 1 km and town value 1.
  const TIERS = [
    { id: "lorry", name: "Lorry", icon: "🚚", cost: 240, rate: 1.6, color: "#9db4c8" },
    { id: "road-train", name: "Road Train", icon: "🚛", cost: 1200, rate: 7.4, color: "#f5a524" },
    { id: "freight-train", name: "Freight Train", icon: "🚂", cost: 6000, rate: 34, color: "#34d399" },
    { id: "diesel-express", name: "Diesel Express", icon: "🚄", cost: 30000, rate: 156, color: "#38bdf8" },
    { id: "cargo-plane", name: "Cargo Plane", icon: "✈️", cost: 150000, rate: 720, color: "#a78bfa" },
    { id: "hyperloop", name: "Hyperloop Pod", icon: "🚡", cost: 750000, rate: 3300, color: "#f472b6" },
    { id: "orbital-freighter", name: "Orbital Freighter", icon: "🛰️", cost: 3750000, rate: 15200, color: "#facc15" },
  ];

  // Technologies must be researched in order. `unlock` is a TIERS index.
  const TECHS = [
    { id: "road-haulage", name: "Road Haulage", icon: "🛣️", cost: 3500, unlock: 1, desc: "Unlocks the Road Train." },
    { id: "rail-freight", name: "Rail Freight", icon: "🛤️", cost: 16000, unlock: 2, desc: "Unlocks the Freight Train." },
    { id: "diesel-power", name: "Diesel Power", icon: "⚙️", cost: 40000, mult: 0.35, desc: "+35% income on every route." },
    { id: "high-speed", name: "High-Speed Freight", icon: "⚡", cost: 90000, unlock: 3, desc: "Unlocks the Diesel Express." },
    { id: "containerisation", name: "Containerisation", icon: "📦", cost: 280000, mult: 0.45, desc: "+45% income on every route." },
    { id: "air-cargo", name: "Air Cargo", icon: "🛫", cost: 600000, unlock: 4, desc: "Unlocks the Cargo Plane." },
    { id: "jit-logistics", name: "Just-in-Time Logistics", icon: "⏱️", cost: 1800000, mult: 0.6, desc: "+60% income on every route." },
    { id: "vacuum-transit", name: "Vacuum Transit", icon: "🕳️", cost: 4000000, unlock: 5, desc: "Unlocks the Hyperloop Pod." },
    {
      id: "network-automation",
      name: "Network Automation",
      icon: "🤖",
      cost: 12000000,
      mult: 0.9,
      slots: 1,
      desc: "+90% income and +1 vehicle slot on every route.",
    },
    { id: "orbital-launch", name: "Orbital Launch", icon: "🚀", cost: 35000000, unlock: 6, desc: "Unlocks the Orbital Freighter." },
  ];

  const CONFIG = {
    startingCash: 5000,
    saveKey: "freight-baron-save-v2",
    // Line survey = routeBaseCost * (distance in km / routeCostKm) ^ routeCostExponent
    routeBaseCost: 80,
    routeCostKm: 200,
    routeCostExponent: 1.25,
    // Vehicle slots = 1 + floor(km / slotKm) + technology bonus
    slotKm: 1200,
    maxSlots: 12,
    // Distance bonus = 1 + km / distanceBonusKm
    distanceBonusKm: 3000,
    // Each extra vehicle on the same route costs this much more.
    vehicleCostGrowth: 1.15,
    // Fraction of base price charged to refit every vehicle on a route.
    retrofitFactor: 1.25,
    // Income multipliers from one-time research.
    prestigeShareBonus: 0.08,
    prestigeThreshold: 500000,
    offlineCapSeconds: 4 * 3600,
    offlineEfficiency: 0.6,
  };

  global.FB_DATA = { MAP, project, TOWNS, TOWN_TYPES, TIERS, TECHS, CONFIG };
})(window);
