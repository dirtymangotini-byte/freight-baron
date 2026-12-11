/* Freight Baron — number and time formatting.
   One place for every figure the player reads, so cash, prices and rates all use the
   same rules. Plain browser script: it attaches FB_FORMAT to the global and also
   exports itself for the node tests. */

(function (root) {
  "use strict";

  const UNITS = ["", "K", "M", "B", "T", "Qa", "Qi", "Sx", "Sp", "Oc"];

  // 1234567 -> "1,234,567". Separators are what make a long figure readable at a glance.
  function group(value) {
    const whole = String(Math.abs(Math.trunc(value)));
    let out = "";
    for (let i = 0; i < whole.length; i += 1) {
      const fromEnd = whole.length - i;
      out += whole[i];
      if (fromEnd > 1 && fromEnd % 3 === 1) out += ",";
    }
    return out;
  }

  // Cash and prices: exact with separators up to a million, then abbreviated.
  function money(value) {
    if (!Number.isFinite(value)) return "$∞";
    const sign = value < 0 ? "-" : "";
    const n = Math.abs(value);
    if (n < 1e6) return `${sign}$${group(n)}`;

    let scaled = n;
    let unit = 0;
    while (scaled >= 1000 && unit < UNITS.length - 1) {
      scaled /= 1000;
      unit += 1;
    }
    const digits = scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2;
    return `${sign}$${scaled.toFixed(digits)}${UNITS[unit]}`;
  }

  // Small change, on a unit price: cents matter below ten dollars.
  function price(value) {
    if (!Number.isFinite(value)) return "$∞";
    if (Math.abs(value) >= 1000) return money(value);
    return `$${value.toFixed(Math.abs(value) < 10 ? 2 : 0)}`;
  }

  // A rate, always per second, at the precision the size of the number deserves.
  function perSecond(value) {
    const n = Math.abs(value);
    if (n >= 1000) return `${money(value)}/s`;
    if (n >= 100) return `$${value.toFixed(0)}/s`;
    if (n >= 10) return `$${value.toFixed(1)}/s`;
    return `$${value.toFixed(2)}/s`;
  }

  function formatKm(km) {
    return group(Math.round(km));
  }

  function duration(seconds) {
    const total = Math.max(0, Math.round(seconds));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    if (hours > 0) return `${hours}h ${minutes}m`;
    if (minutes > 0) return `${minutes}m ${total % 60}s`;
    return `${total}s`;
  }

  // How long the next purchase is away, at the income the player is earning.
  function waitWords(need, income) {
    if (!(need > 0)) return "ready now";
    if (!(income > 0)) return "waiting for income";
    return `in about ${duration(need / income)}`;
  }

  root.FB_FORMAT = { UNITS, group, money, price, perSecond, formatKm, duration, waitWords };

  if (typeof module !== "undefined" && module.exports) module.exports = root.FB_FORMAT;
})(typeof globalThis !== "undefined" ? globalThis : this);
