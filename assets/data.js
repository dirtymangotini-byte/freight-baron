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

  // x/y are map coordinates in a 1000x640 viewBox.
  const TOWNS = [
    { id: "port-haven", name: "Port Haven", type: "port", x: 152, y: 438, value: 1.5 },
    { id: "millbrook", name: "Millbrook", type: "farm", x: 258, y: 322, value: 1.0 },
    { id: "ironvale", name: "Ironvale", type: "mine", x: 212, y: 190, value: 1.2 },
    { id: "kingsford", name: "Kingsford", type: "city", x: 392, y: 424, value: 1.6 },
    { id: "cinder-flats", name: "Cinder Flats", type: "mine", x: 356, y: 158, value: 1.0 },
    { id: "rivermouth", name: "Rivermouth", type: "port", x: 528, y: 496, value: 1.4 },
    { id: "oakstead", name: "Oakstead", type: "farm", x: 512, y: 250, value: 1.1 },
    { id: "anvil-hill", name: "Anvil Hill", type: "factory", x: 640, y: 348, value: 1.5 },
    { id: "northgate", name: "Northgate", type: "city", x: 694, y: 172, value: 1.5 },
    { id: "silica-sands", name: "Silica Sands", type: "mine", x: 772, y: 452, value: 0.9 },
    { id: "grand-central", name: "Grand Central", type: "city", x: 856, y: 306, value: 2.0 },
    { id: "frostpeak", name: "Frostpeak", type: "mine", x: 852, y: 132, value: 1.0 },
    { id: "sunhaven", name: "Sunhaven", type: "port", x: 676, y: 528, value: 1.3 },
    { id: "lakemoor", name: "Lakemoor", type: "farm", x: 428, y: 534, value: 1.0 },
  ];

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
    saveKey: "freight-baron-save-v1",
    // Route cost = baseCost * km ^ exponent
    routeBaseCost: 80,
    routeCostExponent: 1.25,
    // Slots per route = 1 + floor(km / slotKm) + technology bonus
    slotKm: 6,
    maxSlots: 12,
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

  global.FB_DATA = { TOWNS, TOWN_TYPES, TIERS, TECHS, CONFIG };
})(window);
