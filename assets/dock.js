/* Freight Baron — the one action at the bottom of the screen.

   The screen has one dominant action, and which action it is depends only on the tab
   and on plain numbers. Keeping that choice here (and not in the renderer) means the
   hierarchy can be tested without a browser. */

(function (root) {
  "use strict";

  const { money } = root.FB_FORMAT;

  const NEEDS_LINE = { kind: "none", verb: "NO LINES YET", figure: "PICK TWO PORTS", disabled: true };

  function network(input) {
    if (!input.lines) {
      return { kind: "pick-line", verb: "OPEN YOUR FIRST LINE", figure: "PICK TWO PORTS", disabled: false };
    }
    if (input.best) {
      return {
        kind: "buy-best",
        verb: "BUY BEST VEHICLE",
        figure: `${input.best.tierName} · ${money(input.best.cost)}`,
        disabled: false,
      };
    }
    if (input.next) {
      const need = Math.max(0, input.next.cost - input.cash);
      return { kind: "buy-best", verb: "BUY BEST VEHICLE", figure: `NEED ${money(need)} MORE`, disabled: true };
    }
    return { kind: "none", verb: "FLEET AT ITS BEST", figure: "OPEN A LINE INSTEAD", disabled: true };
  }

  function tech(input) {
    const next = input.nextTech;
    if (!next) {
      return { kind: "none", verb: "ALL RESEARCH BOUGHT", figure: "QUEUE EMPTY", disabled: true };
    }
    if (next.lockedBy) {
      return {
        kind: "none",
        verb: "RESEARCH LOCKED",
        figure: `NEEDS ${String(next.lockedBy.name).toUpperCase()}`,
        disabled: true,
      };
    }
    if (next.affordable) {
      return {
        kind: "research",
        verb: "RESEARCH NEXT",
        figure: `${next.name} · ${money(next.cost)}`,
        disabled: false,
      };
    }
    return {
      kind: "research",
      verb: "RESEARCH NEXT",
      figure: `NEED ${money(Math.max(0, next.cost - input.cash))} MORE`,
      disabled: true,
    };
  }

  function ledger(input) {
    const float = input.prestige;
    if (!float) return NEEDS_LINE;
    if (float.available) {
      const shares = float.gained === 1 ? "SHARE" : "SHARES";
      return { kind: "prestige", verb: "GO PUBLIC", figure: `+${float.gained} ${shares}`, disabled: false };
    }
    return {
      kind: "prestige",
      verb: "GO PUBLIC",
      figure: `NEED ${money(Math.max(0, float.threshold - float.earned))} MORE`,
      disabled: true,
    };
  }

  // `input`: { tab, cash, lines, best, next, nextTech, prestige }
  // `best`  : { tierName, cost } when a vehicle is affordable now
  // `next`  : { tierName, cost } the cheapest vehicle, affordable or not
  // `nextTech`: { name, cost, affordable, lockedBy } the first research in queue
  // `prestige`: { available, gained, threshold, earned }
  function plan(input) {
    const state = input || {};
    if (state.tab === "tech") return tech(state);
    if (state.tab === "stats") return ledger(state);
    return network(state);
  }

  root.FB_DOCK = { plan };

  if (typeof module !== "undefined" && module.exports) module.exports = root.FB_DOCK;
})(typeof globalThis !== "undefined" ? globalThis : this);
