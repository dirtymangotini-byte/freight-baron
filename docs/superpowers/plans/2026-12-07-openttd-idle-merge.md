# Freight Baron × OpenTTD — the network core

**Date** 2026-12-07 · **Branch** `freebuff/885d0518475471e6aae931b3` · **Status** ready to execute

## 1. Goal and thesis

Freight Baron already has the OpenTTD *vocabulary* — industries with inputs, town growth, rivals,
subsidies, a world map of 28 real cities — but the loop underneath it is "profit = lines × vehicles".
The player's only real decisions are *which pair* and *how many*.

The change: **income becomes a function of network quality, not line count.** A route becomes an
ordered loop of up to five cities, vehicles call at every stop in order, payment depends on how far
a load actually rode, on how fast, and on how well each station is being served. Opening a third stop
on an existing route then competes with opening a whole new line — which is the decision OpenTTD
players actually make, and the one an idle game can make repeatedly.

Everything below stays idle-safe: cash never goes below zero, nothing is lost by being away, and no
mechanic has a death spiral.

## 2. Scope

| Slice | Content | Ships |
| --- | --- | --- |
| 0 | Measurement rig: headless loader, baseline fixture, route dump, order-searching bot | tooling only, no gameplay change |
| 1 | **Network core**: `route.stops`, per-leg movement, courier loading, payment by ridden distance, station ratings, transit decay, **bot-divergence gate** | the mechanic |
| 2 | **Order UI**: stop rows on the route card, add/remove/reorder a stop, build-modal projection | the mechanic becomes playable |
| 3 | Retune + hint text + automation awareness (only after the gate passes) | polish |
| A | *Deferred*: finance/loans/interest, industry drift/neglect/revival, buyouts, competitor AI | not now |
| B | *Deferred*: splitting `game.js` into `assets/sim/*.js` | not now |

Why the cuts:

- **Ratings and decay before stops would be decoration.** Payment is already made once per arrival
  (`deliver()`, game.js:443) and the price already grows with distance (`pricePerUnit`, game.js:139),
  so income per second already falls with haul length: rate ∝ `(1 + km/3000) / (2·km/speed)`. Decay
  adds a *fourth* penalty to the same axis and, with only two cities, collapses to a per-route
  constant. It only earns its keep when a detour or a badly ordered stop exists.
- **Finance, buyouts and industry drift are the largest code in the old plan and the least of the
  feel.** They are preserved in Appendix A so nothing is lost.
- **The module split buys no player-visible benefit** and forces a balance-parity detour first.
  Criteria for revisiting it are in Appendix B.

## 3. Global constraints (non-negotiable)

1. **No build step.** Static files served as-is from the repo root; GitHub Pages and the Android
   WebView APK load the same tree. No bundler, no `package.json` dependency, no transpile.
2. **No network calls from the game.** The only `fetch` in the project is `sw.js`'s own shell.
3. **Offline-first.** `sw.js` cache version is bumped only when the shipped file set changes; this
   plan adds no shipped files, so it must stay `freight-baron-v3`.
4. **Save compatibility.** Storage key stays `freight-baron-save-v3`. Old saves must load losslessly
   through `sanitize()`; new saves must load in the current build with the new fields defaulted.
5. **Phones.** Every interactive target ≥ 44 px; no new `@media` breakpoints (the seven in
   `styles.css` are fixed); 1280×900 desktop layout must not regress.
6. **No `innerHTML` from saved or remote data.** Saved state is hostile input.
7. **Tests are `node --test` over `vm`** — no dependencies, no install step.

## 4. Review focus

1. Does an old v5 save (2-city routes, no `stops`) still load with the same cash, routes and
   vehicles, and does a new save round-trip?
2. Is every payment computed from *ridden* distance, so a 3-stop route cannot print money by
   splitting a haul into two legs?
3. Does a vehicle visit stops in the stated order, including empty legs, and does it never carry
   cargo that no later stop accepts?
4. Does `incomePerSecond()` — and therefore `creditAway()` — reflect the new per-leg projection
   without double counting dock waits?
5. Did the bot-divergence gate in Task 1.7 actually run, and what did it print?

## 5. Design

### 5.1 A route is an ordered loop

```js
route = {
  id: "r7",
  stops: ["rotterdam", "chicago", "houston"],  // 2..CONFIG.maxStops, closed loop
  openedAt: 1234,
  vehicles: [ { tier, stopIndex, t, cargo, load, hauledKm, moving, wait } ],
}
```

`stopIndex` is the stop the vehicle is *heading to* (or standing at while loading). Direction is no
longer stored; the loop is implicit. A two-stop route is exactly today's route, so the mechanics
below reduce to current behaviour at `stops.length === 2`.

`isLinked(a, b)` becomes: both cities are **adjacent** stops on some route, in either order. That
allows a triangle (A–B, B–C, C–A) while still refusing a duplicate lane.

### 5.2 Courier rule (what a vehicle loads)

At each stop, in order:

1. **Unload first.** If the vehicle carries cargo this stop accepts, deliver all of it and get paid.
2. **Then load.** Consider this city's outgoing cargo — its industry's product, else passengers — and
   keep only cargo that some **later stop in the loop** accepts. Among those, take the one with the
   best `value·(1 + km/haulKm)` where `km` is the distance to the nearest accepting stop.
3. The vehicle **always visits every stop**, even if it is empty on that leg. Empty legs are the
   price of a badly ordered route; that is what makes stop order a decision.

Cargo is therefore never stuck: by construction a later stop accepts it. `tests/routing.test.js`
asserts this invariant on a randomized 500-route fuzz.

### 5.3 Payment

One payment per unload, for the units delivered:

```js
const hauled = vehicle.hauledKm;               // distance ridden since this load began
const sticker = cargo.value * (1 + hauled / CONFIG.haulKm);
const amount = units * sticker
  * stationFactor(destId)      // 0.74 .. 1.00, §5.4
  * paymentDecay(hauled, age)  // 0.35 .. 1.00, §5.5
  * pressureMult(destId, cargo) * demandFactor(destId, cargo)
  * (1 - rivalShare(destId, cargo))
  * globalMultiplier() * routeBoost(route);
```

`hauledKm` accumulates per leg on the vehicle and resets when the load is delivered. At
`stops.length === 2` it equals `routeKm(route)`, so the formula is bit-identical to today for
existing routes — the compatibility test in Task 1.4 pins that.

Splitting a haul across two legs cannot print money: distance is ridden, not awarded per leg, and
the `value` constant is paid once per unit rather than once per leg.

### 5.4 Station rating

Per city, no per-cargo split. Lazily computed — nothing ticks 28 cities every second.

```js
state.stations[cityId] = { last: time, score: number, at: time };

stationRating(cityId, now):
  if no record          -> CONFIG.ratingNeutral            // 0.7075
  score' = score * exp(-(now - at) / ratingMemorySeconds)   // lazy decay
  fresh  = clamp(1 - (now - last) / ratingMemorySeconds, 0, 1)
  freq   = clamp(score' / ratingCallsTarget, 0, 1)
  return 0.35 + 0.65 * (0.55 * fresh + 0.45 * freq)         // 0.35 .. 1.00

on arrival at cityId:
  score = score' + 1; last = now; at = now

stationFactor(id) = 0.6 + 0.4 * stationRating(id, playtime) // 0.74 .. 1.00
```

A never-served station sits at the neutral 0.7075 (0.35 + 0.65·0.55) — deliberately a little
generous, so a new line is not born punished, and one call improves it (fresh = 1, freq = 1/6 →
0.756). Abandon a station and it falls toward 0.35 on its own, with no timer and no CPU cost.

This is service quality only. Market saturation stays in `pressureMult`; competition stays in
`rivalShare`. Three separate numbers, three separate causes, one hint line each.

### 5.5 Transit decay

```js
age    = playtime - vehicle.loadedAt;                  // set at departure, excludes dock wait
window = CONFIG.decayWindowLegs * hauled / TIERS[0].speed;
paymentDecay = clamp(1 - age / window, 0.35, 1);
```

With `decayWindowLegs = 4`: a lorry at reference speed pays ~0.75, a hyperloop (550 km/s) ~0.98, and
every `handlingSeconds` at an intermediate stop costs a little more. The benchmark is the *slowest
vehicle in the game*, so upgrading a fleet compounds with throughput instead of duplicating it.

### 5.6 Constants (all in `assets/data.js` `CONFIG`)

| key | value | why |
| --- | --- | --- |
| `maxStops` | `5` | five 44 px rows fit the card at 360 px without a scroll manager |
| `ratingMemorySeconds` | `180` | a call every 3 min holds a station near neutral |
| `ratingCallsTarget` | `6` | one call / 30 s saturates `freq` |
| `ratingNeutral` | `0.7075` | 0.35 + 0.65·0.55, slightly generous to new stations |
| `decayWindowLegs` | `4` | lorry ≈ 0.75, top tier ≈ 0.98 |
| `decayFloor` | `0.35` | a pathological route still pays a third |
| `networkValueScale` | `1.00` | ships untuned so the gate measures the raw mechanic; tuned only after it passes (Task 1.7) |

## 6. Data model and migration

`freshState()` goes from `version: 5` to `version: 6` and gains:

```js
stations: {},           // cityId -> { last, score, at }
```

Version 7 adds `loan` (`{ id, takenAt }` or null) and `welcomeSeen`, and inserts the Coastal
Freighter at `TIERS` index 1 — so `sanitize` adds one to every stored tier index from 1 up when the
save says version 6 or older. The lorry stays at index 0.

Routes gain `stops`; vehicles gain `stopIndex`, `hauledKm`, `loadedAt`, and lose `dir`.

`route.a` / `route.b` survive Slice 1 as **derived aliases** of `stops[0]` / `stops[1]` (24 read
sites across `game.js` and `ui.js`). Tasks 1.2–1.6 rewrite most of those sites anyway; keeping the
aliases means the balance sim, the automation and the whole of `ui.js` keep running untouched while
the simulation is rebuilt underneath them. Task 2.4 deletes the aliases once nothing reads them.

`sanitize()` migration, in order:

1. `stops`: if `raw.stops` is an array, keep known, de-duplicated ids; else if `raw.a`/`raw.b` are
   known ids, `[raw.a, raw.b]`; else drop the route. Clamp to `maxStops`, floor at 2.
2. `stopIndex`: clamp from `raw.stopIndex` or from `raw.dir` (0 → 0, 1 → 1) or 0.
3. `hauledKm`, `loadedAt`: default `0` / `playtime`.
4. `stations`: accept only known ids with finite numbers; re-clamp `score` to `0..ratingCallsTarget*2`
   and `last`/`at` to `0..playtime`.
5. Every existing guard (tier by id via `savedTierIndex`, office/techs/milestones whitelists,
   `nextRouteId`, `lastSeen`) is untouched.

No storage-key change: `sanitize` is the migration. Test fixture: a hand-written v5 save with three
routes and mixed tiers, committed as `tests/fixtures/save-v5.json`.

## 7. Slice 0 — measurement rig (no gameplay change)

### Task 0.1 — `tools/headless.js`

Files: `tools/headless.js` (new), `tests/harness.test.js` (new)

1. Write `tests/harness.test.js`:
   - `loadGame()` returns `{ Game, state, data }`
   - `Game.init()` → `state.cash === 5000`, `state.routes.length === 0`
   - `Game.tick(1)` returns a finite number and advances `state.playtime` by 1
2. Run `node --test tests/harness.test.js` → fails, `Cannot find module '../tools/headless.js'`.
3. Write `tools/headless.js`: a `vm` context with the same sandbox `tools/balance-sim.js` already
   builds (store-backed `localStorage`, `btoa`/`atob`, `setTimeout`, `Date`), loading
   `assets/data.js` then `assets/game.js`; export `loadGame()` and `advance(Game, seconds, step)`
   that calls `Game.tick` in 1 s steps and returns income. `assets/world.js` is **not** loaded (it is
   SVG geometry, not simulation) — note that in a comment so nobody wonders.
4. Run → passes. `node -e "require('./tools/headless.js')"` also passes.
5. Commit.

### Task 0.2 — baseline fixture

Files: `tools/balance-sim.js` (edit), `tests/fixtures/balance-baseline.json` (new)

1. Add a `--json` flag to `tools/balance-sim.js` that prints
   `{ hours, ok, milestone: { id: seconds }, cashAt: { seconds: cash }, routes: [[a,b],…] }` instead of
   the table. Keep the human table as the default output. `cashAt` has one key per snapshot the run
   reached — a 2 h run yields 60…5400 s, not 7200 — so compare only keys present in both fixtures.
2. Run `node tools/balance-sim.js --hours=2 --json > tests/fixtures/balance-baseline.json`
   (twice; confirm byte-identical — the sim must be deterministic before it is a gate).
3. Commit the fixture. Every later slice diffs against it.

### Task 0.3 — route dump and an order-searching bot

Files: `tools/route-choice.js` (new), `tools/balance-sim.js` (edit), `tests/fixtures/route-baseline.json` (new)

**Before anything else**, lift the bot out of the CLI: `balance-sim.js` exports
`runSim({ hours, stopSearch })`, keeps its printing behind `require.main === module`, and loads
through `tools/headless.js`. One bot with two entry points — two copies would make the comparison
meaningless. Re-diff the fixture after this and expect it byte-identical.

1. Add `--dump-routes=path` to the sim: write `{ hours, stopSearch, routes: [{ tick, routeId, stops,
   vehicles, via, position, appended }] }` as routes open. Leave the `routes: [[a,b],…]` field of
   `--json` exactly as it is, so the pacing fixture does not churn.
2. New `tools/route-choice.js`: accepts `--hours=` and `--json`, and runs the bot with
   `stopSearch: false` (two cities only) and `stopSearch: true`. The stop search prices every
   candidate third city and every insertion position with `Game.addStopInfo()`, and only then calls
   `Game.addStop()` — never mutate-then-measure, because `removeStop` refunds nothing and trials
   would burn cash. Capability-check both: until Tasks 2.2/2.3 they do not exist, so both modes are
   the same bot and the gate cannot pass yet. Prints:
   - first 12 opened routes for each mode,
   - Jaccard overlap of the two stop-set collections,
   - how many routes chose 3+ stops and how many of those have an order that is **not** the discovery
     order,
   - milestone clock deltas as a percentage.

   `--json` writes `{ scale, modes, divergence: { multiStop, reordered, jaccard }, clocks }` so
   Task 1.7 can save the gate fixture without scraping the table.
3. `tests/fixtures/route-baseline.json` = the `stopSearch: false` dump, committed.
4. Run `node tools/route-choice.js` → today both modes are identical (overlap 1.0, 0 multi-stop
   routes) because `stops` does not exist yet. That is the expected starting number, not a failure.
5. Commit.

> The bot is the only reason the gate in Task 1.7 can mean anything: it must be *able* to express an
> order preference, or "no divergence" would be true by construction.
>
> A 2 h run takes ~40 s and the comparison runs the bot twice, so use `--hours=1` while iterating and
> reserve the full 2 h for the gate itself.

## 8. Slice 1 — network core (stops + ratings + decay)

Every task is test-first, and each task ends with `node --test tests/*.test.js` green and a commit.
(`node --test tests/` does not work: Node tries to load the directory as a module. Pass the glob.)

### Task 1.1 — `stops` enters the model

Files: `assets/game.js`, `tests/routing.test.js` (new), `tests/fixtures/save-v5.json`

1. Tests:
   - `buildRoute("rotterdam","chicago")` → `route.stops` deep-equals `["rotterdam","chicago"]`, and
     the aliases agree: `route.a === stops[0]`, `route.b === stops[1]` (pinned so they cannot drift).
   - a v5 fixture with `{a,b}` routes loads with `stops` populated, cash/routes/vehicles preserved.
   - `sanitize` drops a route with an unknown id, de-duplicates `["a","a"]`, clamps 9 stops to 5.
2. Run → fails.
3. In `game.js`: `buildRoute` writes `stops` and derives `a`/`b` from the first two stops;
   `sanitize` migrates per §6 and re-derives the aliases. Do **not** touch the 24 `route.a` /
   `route.b` read sites yet — the alias keeps `ui.js`, the automation and the sim running while the
   simulation is rebuilt under them. No `ui.js` change at all in this task. Add `stopsOf(route)` and
   `legKm(route, i)` (great-circle between `stops[i]` and `stops[(i+1) % length]`), cached on the
   route in a `Map` invalidated by `invalidateLoaders()`. `isLinked` becomes adjacency.
4. Run → passes. Sim still runs: `node tools/balance-sim.js --hours=1` matches the baseline fixture.
5. Commit.

### Task 1.2 — per-leg movement

Files: `assets/game.js`, `tests/routing.test.js`

1. Tests: a 3-stop route's vehicle advances `stopIndex` 0 → 1 → 2 → 0, spending
   `handlingSeconds + legKm/speed` on each leg; a single `tick(0.1)` never crosses two stops; a
   `tick(10_000)` lands on a valid stop rather than looping forever (the existing `guard < 40`).
2. Run → fails.
3. Rewrite `tickVehicles` around `stopIndex` and `legKm`; keep the `guard` and the `fresh` arrival
   bookkeeping. `deliver` takes the destination stop index.
4. Run → passes; 2-stop pacing unchanged.
5. Commit.

### Task 1.3 — courier loading

Files: `assets/game.js`, `tests/routing.test.js`

1. Tests, on a fabricated 3-stop route (farm at A, food plant at B, city C):
   - the vehicle loads A's grain only if a later stop accepts it, and unloads it at B;
   - an empty leg still advances `stopIndex` and still costs time;
   - fuzz: 500 random loops, assert no vehicle leaves a stop carrying cargo that no later stop accepts,
     and assert `load ≤ capacity`.
2. Run → fails.
3. Implement `nextLoad(route, index)`: outgoing cargo of `stops[index]` filtered by "accepted by some
   later stop", best `value·(1 + km/haulKm)`. `loadAtStation` uses it; set `hauledKm = 0` on a fresh
   load and reset on delivery.
4. Run → passes.
5. Commit.

### Task 1.4 — payment by ridden distance

Files: `assets/game.js`, `tests/payment.test.js` (new)

1. Tests:
   - **compatibility:** a 2-stop route's `deliver()` amount equals the pre-change formula for the same
     load, price and multipliers (hard-coded expected number, ±1e-6).
   - **no leg-splitting exploit:** a load A→B→C pays `value·(1 + (dAB+dBC)/3000)`, strictly less than
     two separate loads would pay.
   - decay bounds: 0.35 ≤ decay ≤ 1; reference-speed lorry ≈ 0.75 on a clean leg.
   - `loadedAt` is set at departure, so a 300 s dock wait does not lower payment.
2. Run → fails.
3. `deliver` uses `vehicle.hauledKm`; add `paymentDecay(hauledKm, age)`.
4. Run → passes.
5. Commit.

### Task 1.5 — station ratings

Files: `assets/game.js`, `tests/rating.test.js` (new)

1. Tests: never-served city is exactly `0.7075`; after one call with `now = last` → 0.756 ± 1e-3;
   after `3 × ratingMemorySeconds` with one call → back near 0.35; `exp` decay is monotone;
   `stationFactor` stays inside `[0.74, 1.0]`; sanitation of a hostile `stations` block
   (`{rotterdam: "x"}`, `{__proto__: {...}}`) cannot throw or pollute.
2. Run → fails.
3. Implement per §5.4; call the arrival hook from `deliver`.
4. Run → passes.
5. Commit.

### Task 1.6 — projections: `routePlan`, `routeInfo`, `incomePerSecond`

Files: `assets/game.js`, `assets/ui.js`, `tests/projection.test.js` (new)

1. Tests:
   - `routePlan(route).rate` for a 2-stop route equals `routeInfo(route).rate` today (±1e-9).
   - a 3-stop plan's projected rate counts every leg, includes empty legs, and is ≤ the sum of its
     pairwise `laneEstimate`s (sharing a fleet can never beat running each pair separately).
   - `incomePerSecond()` equals the sum of `routePlan().rate` across routes.
2. Run → fails.
3. Introduce `routePlan(route)` as the single projection both the card and the bot use; rewrite
   `routeInfo` and `laneEstimate` on top of it; update `incomePerSecond`. `ui.js` keeps calling
   `Game.routeInfo`.
4. Run → passes. `creditAway` now follows automatically — assert a 1 h credit is within 1 % of the
   simulated hour.
5. Commit.

### Task 1.6b — stop mutation API (model only, no UI)

Files: `assets/game.js`, `assets/data.js`, `tests/routing.test.js`

The gate in Task 1.7 needs the bot to be able to add a stop, and the bot lives in
`tools/route-choice.js`, not in the DOM. So the model API ships here, before the UI:

1. Tests first: `addStopInfo(routeId, cityId, position)` is pure — no cash, no mutation — and returns
   `{ ok, fee, projectedRate }`; `addStop` charges the fee from `addStopInfo`, refuses duplicates and
   `> maxStops`; `removeStop` refuses below two stops, refunds nothing, and remaps every vehicle's
   `target` so a load is not delivered at the wrong stop.
2. Implement, then run `node tools/route-choice.js --hours=1` and confirm `supported: true` and that
   the two modes finally diverge (or do not — that is the gate's job to report).
3. Commit.

### Task 1.7 — **the bot-divergence gate**, then retune

Files: `assets/data.js`, `tools/route-choice.js` (edit), `tests/fixtures/gate-result.json` (new)

Measure the mechanic before tuning it. `networkValueScale` must still be `1.00` when the gate runs:
that knob only rescales money, so measuring after a balance pass would let a decorative mechanic hide
behind a tuning change. Two blocks of numbers, in this order, both kept.

1. **Untuned.** With `networkValueScale = 1.00`, run
   `node tools/route-choice.js --json > tests/fixtures/gate-result.json` and keep the `untuned` block:
   conditions (a) and (b), the raw milestone clocks and the 2 h sim's `cashAt`. Income will sit under
   baseline (the first run measured −14.5 % at worst, because the bot upgrades out of slow-tier decay
   quickly); that is the mechanic talking, not a bug.
2. **The gate, on the untuned numbers:**

   | # | Condition | Basis |
   | --- | --- | --- |
   | a | ≥ 3 of the first 12 opened routes have 3+ stops **and** an order that is not the discovery order | a rational player must have a reason to reorder |
   | b | Jaccard overlap with the two-city baseline ≤ 0.80 | the mechanic changes ≥ 20 % of choices |

   If either misses: **stop.** Do not tune, do not build the UI slice. A tuning pass cannot create a
   decision difference, so it must never be allowed to stand in for one — report that the mechanic
   does not pay and the plan stops here.
3. **Tuned.** Only once (a) and (b) pass, set `CONFIG.networkValueScale` — one knob — so the 2 h
   milestone clocks land within ±25 % (condition (c): a better game, not a slower one). (c) is a
   comparison **between the two bots in the same run**, not against a fixture: for every milestone
   both modes reach — `first line`, the `$` cash and earned thresholds, `10 / 20 / 40 lines`,
   `first subsidy won`, `a city at +25%`, each `tech: …` and each `fleet: …` — `route-choice.js`
   computes `(stop-search − two-city) / two-city`, prints the signed delta, and passes (c) when the
   largest absolute delta is ≤ 25 %. A clock only one mode reaches is dropped from (c) entirely, not
   failed; a negative delta means the stop-search bot gets there sooner. `balance-baseline.json`
   plays no part in (c) — it is the old-bot parity reference for `tools/headless.js` — so the
   two-city column is the moving baseline and moves with every bot change.
   (c) is **computed, not eyeballed**: `route-choice.js` takes the worst judged clock and prints
   `c pass` / `c FAIL` beside (a) and (b), and `first subsidy won` is left out of that max. That
   clock times the first coincidence between a re-rolled offer and a route the bot opens anyway
   (92–93 % of offers expire; both bots win the same three in six hours — **Subsidy clock audit**),
   so it cannot decide whether the mechanic slows the game down. It stays in `clocks.deltas` and in
   the pacing table below, marked `not judged`.
   Do not touch `haulKm`, `TIERS` or `TECHS`. Rerun the same command and keep the
   `tuned` block beside the untuned one in `gate-result.json`. If (c) already passes untuned, leave
   the knob at `1` and say so — tuning for its own sake is churn.
4. Paste both blocks into "Gate result" below with the date and the chosen scale, then commit.

> The gate proves the mechanic *can* change a competent player's choices; it cannot prove it is fun.
> That still needs one manual session — noted, not automated.

## 9. Slice 2 — order UI

Only after the gate passes.

### Task 2.1 — stop rows on the route card

**Status:** done. `stopList()` renders a numbered row per stop with the cargo it loads, its
station phrase, and its own projected rate from `routePlan().legs[index].rate`; rows carry
`data-testid="stop-row"` and the arrow becomes `⟳` on a loop. Buttons are 44 px with no new
breakpoint. Not visually checked — no browser in this workspace.

Files: `assets/ui.js`, `assets/styles.css`, `tests/` (none — DOM is manual)

1. `metaMarkup` renders one row per stop: city, the cargo it sends onward, its station factor as a
   plain phrase ("well served" / "neglected"), and the leg's projected `£/s`.
2. Those rows carry `data-testid="stop-row"` so manual checks are quick, and every row's buttons are
   ≥ 44 px (`.row-note` button sizing in `styles.css`, no new breakpoint).
3. Manual: 1280×900, a 5-stop route, no overflow; 360 px, rows wrap without horizontal scroll.

### Task 2.2 — add a stop

**Status:** done, with a plain `<select>` of the cities not already on the line instead of the map
chooser: the chooser is built around picking two cities and would have needed a second mode, which
is more machinery than a 28-city list needs. The fee is charged by `Game.addStop`; the control is
disabled at `CONFIG.maxStops`.

Choosing a city prices it before anything is spent: the card prints the survey and what it adds
(`Survey $2.72K · +$0.13/s · pays back in 5h 55m`, or `-$0.11/s · slower than leaving it out`) from
the same `addStopInfo` call the button charges with, and Add is disabled only when the city is
refused or unaffordable. A losing stop can still be added on purpose — reach is a reason — so the
note warns rather than blocks.

That disabled state used to be written only when the picker changed, so a button that was priced
while cash was short stayed dead after the cash arrived, until you reselected a city. The fee now
rides on the button as `data-fee`, and the card's 0.4 s refresh compares cash against it — no
repricing, no reselect. The note also stopped calling `addStopInfo` a second time to build the same
sentence; the render prices once and both the note and the button read that one answer.

Files: `assets/ui.js`, `assets/game.js`, `tests/routing.test.js`

1. The model API (`addStopInfo` / `addStop` / `removeStop`) already ships in Task 1.6b; this task is
   the picker and the card only. Test the refusal cases again through the UI-facing call, and check
   that a city with no cargo either way still cannot be added.
2. Implement; open the picker from the route card with the same chooser UI the map already uses.
3. Test passes; manual check on desktop and phone.

### Task 2.3 — reorder and remove

**Status:** done. `moveStop(routeId, from, to)` splices and remaps, clamping positions the UI could
never send; `removeStop` still refuses below two stops and refunds nothing. Card buttons are ↑ ↓ ✕,
44 px, `aria-label`led. Two bugs found while wiring it: the leg cursor in `routePlan` advanced inside
the leg loop, which mislabelled which leg carried which cargo, and `moveStop` first used
`safeNumber(to, start)`, which turned a negative position into a no-op instead of clamping it.

Files: `assets/ui.js`, `assets/game.js`, `tests/routing.test.js`

1. Tests: `moveStop(routeId, from, to)` permutes without losing a vehicle's destination city;
   `removeStop` refuses below 2 stops and refunds nothing (removal is free, opening is not).
2. UI: up/down buttons rather than drag — 44 px, keyboard-reachable, no new CSS machinery.
3. Tests pass; manual reorder on a 4-stop route.

### Task 2.4 — build-modal projection

**Status:** done. The picker and the build modal show each leg's own steady rate (`£/s`, from
`perRun / cycle`, with the station phrase beside it) and one suggestion row: the best third city and
what it adds. `Game.stopSuggestion(fromId, toId)` prices every candidate with `routePlan` on a probe
route and returns nothing when no city helps — the first version returned the least-bad candidate,
which the modal then rendered as `+-29%`.

The offer is now honest about what it measures. It names the survey `addStopInfo` will charge, the
one-vehicle `£/s` the extra leg adds, and how long that extra takes to earn the survey back —
Sydney↔Istanbul reads +$0.54/s, $4.55K, paid back in 2h 19m instead of a bare +104 %. The fee is
computed with the same `buildCost` pair and the same append position as `addStopInfo`, and a test
pins the two to the dollar. Candidates the line would not trade with are skipped, as `addStopInfo`
skips them.

**Cost.** Pricing all 26 candidates is 0.2 ms in this workspace and 0.4 ms for a whole picker
change measured in the page, so it is **not memoised** — a cache would cost more in staleness risk
than it saves. If that ever changes, the measurement is the thing to repeat.

**Fresh-eyes pass.** Three things came out rather than in. `flowRow` now carries each leg's rate,
which deleted `legRateRow` and two rows that named the cargo a second time (the modal went from 10
rows to 8). The "does anything trade with this city" test is now one `stopConnects` helper shared by
`addStopInfo` and `stopSuggestion`, which had copied it. And `stopSuggestion` stopped returning
`rate` and `gain`: the rows show `extra`, the fee and the payback, so those two were only keeping a
test alive.

**Aliases deleted.** `route.a` / `route.b` are gone from the model, the save, the map and the cards;
`code_search` now finds them only in the two assertions that check for their absence. The map draws
a loop leg by leg so all five stops appear. `importSave` still reads a v5 save's `a`/`b` fields under
an explicit `legacy` name, which is the whole point of the fallback.

Files: `assets/ui.js`

1. `openBuildModal` and `pickerPreview` show each leg's cargo, station note and `£/s`, and a
   "then add a stop" line naming the best third city with its projected gain. Reuse `routePlan`.
2. No new layout: same `.rows` and `.row` classes.
3. **Delete the aliases.** Every `route.a` / `route.b` read becomes `route.stops[0]` /
   `route.stops[1]` (or `stops[index]`), then `buildRoute` and `sanitize` stop writing `a`/`b`.
   `code_search -F "route.a"` and `-F "route.b"` must return nothing but the fixtures. Update the
   Task 1.1 alias assertion to assert absence, and the `a`/`b` expectations in
   `tests/harness.test.js` (save round-trip), then confirm the 2 h sim still matches the baseline.

## 10. Slice 3 — retune and polish (optional, after play)

**3.1 Status:** done, 2026-12-08. `node tools/balance-sim.js --hours=6` (two-city bot) and
`node tools/route-choice.js --hours=6`; the gate's 6 h numbers are in "Gate result" above.

| at | cash | income | lines | vehicles |
| --- | --- | --- | --- | --- |
| 15 m | $35.7K | $117.71/s | 8 | 9 |
| 1 h | $31.5K | $995.63/s | 74 | 78 |
| 2 h | $32.4K | $1.5K/s | 349 | 407 |
| 3 h | $34.7K | $1.6K/s | 378 | 759 |
| 4 h | $36.9K | $1.8K/s | 378 | 1103 |

- **No runaway.** Income climbs smoothly and never compounds: 15× from 15 min to 1 h, then 1.8× over
the next three hours. After the first hour cash never leaves the $12–37K band.
- **The map runs out before the bot does.** 28 cities hold 378 unordered pairs and the bot has opened
every one by 3 h. From there the only lever is vehicles — 759 → 1103 from 3 h to 4 h, +20 % income
for +45 % vehicles — so late growth is linear in fleet size and each extra vehicle returns less.
- **The cash ceiling is the bot's rule, not the game's.** It buys a vehicle whenever cash passes
`3 × cost` (a Cargo Plane is $12K, so about $36K) and never banks, so it cannot reach Vacuum
Transit's $350K: the fleet is still on Cargo Planes at the end and four transports stayed locked
(`warning: some transports were still locked at the end of the run`, board 10/14). The 6 h numbers
therefore describe a player who never saves for research, not the game's own ceiling.
- Same off-by-one as the 2 h run: `CHECKPOINTS` has no 300-minute entry and the 360-minute one lands
one tick past the loop, so a six-hour run's last table row is 4 h. The run itself is six hours.

- **3.1** Re-run the 2 h and 6 h sims; confirm no plateau and no runaway; record numbers.
- **3.1 re-run, research-budget bot** 2026-12-08, `node tools/balance-sim.js --hours=6`:

| at | cash | income | lines | vehicles | fleet |
| --- | --- | --- | --- | --- | --- |
| 15 m | $11.9K | $156.64/s | 11 | 28 | Drone Swarm |
| 1 h | $77.2K | $373.41/s | 12 | 52 | Cargo Plane |
| 2 h | $494.6K | $837.59/s | 29 | 87 | Maglev Freight |
| 3 h | $650.8K | $1.8K/s | 51 | 110 | Orbital Freighter |
| 4 h | $1.20M | $2.0K/s | 69 | 128 | Fusion Hauler |

- Every tier is reached inside six hours: Hyperloop 1 h 19 m, Maglev 1 h 41 m, Orbital 2 h 49 m,
  Fusion 3 h 46 m. The `some transports were still locked` warning is gone and the board ends at
  12/14.
- Deliberately slower than the old bot, and not comparable to it clock for clock: half of income is
  held for research and every new lane carries a vehicle, so the six-hour run opens 87 lanes rather
  than 378, and income is $373/s at 1 h against the old $996/s. The table above describes a bot that
  never saved; this one describes one that does.
- No plateau and no runaway: income climbs ×2.4 from 15 min to 1 h, ×2.2 to 2 h, ×2.2 to 3 h, then
  flattens at $2.0K/s as research finishes and the fleet budget does most of the work.
- `tests/fixtures/balance-baseline.json` and `route-baseline.json` were captured with the old rule.
  They stay as the pre-mechanic parity references; absolute pacing before and after this bot change
  should not be subtracted from one another.
- **3.2 Status:** done, 2026-12-08. `routeHints` gained two plain sentences, under the existing
  supply, glut and rival hints (cap 3 → 4):
  - *service gap* — `Rotterdam gets a vehicle every 6 min — its rating is falling. Add a vehicle to
    call more often.` It names the stop that waits longest and only speaks when the rating is
    already under 0.7 and the gap is 90 s or more; "falling" is printed only when the rating would
    be lower a minute from now with no call, otherwise "low".
  - *refit* — `On Rotterdam → Chicago a Lorry keeps 75% of the price — a Road Train keeps 82%.` It
    fires only when a better vehicle is researched and worth at least 5 pp on the worst leg.
  The planned sentence ("this leg is slow for its distance, so it pays 78 %") is not what the
  mechanic does: `paymentDecay` divides the leg's travel time by `4 × km / slowest`, so the share
  is `1 − speed₀ / (4 × speed)` — a constant per vehicle tier. Every leg of a lorry line prints 75 %,
  and a hint that says the same thing on every card is noise. The number that changes a decision is
  the one a faster vehicle would keep, so that is the sentence that shipped.
  Cost: the visit gap is one `routeInfo` per line per network change, cached in `paceCache` and
  cleared by `invalidateLoaders()` with the loader count, because the card asks on every 0.4 s
  refresh.
- **3.3** Office managers: `routePlanner` may add a stop to an existing route when that beats a new
  line, and `networkDirector` may drop a stop. Only if Slice 1's gate showed real separation.
- **3.4 Status:** done, 2026-12-08. README: two new *How it works* bullets (a line is a loop and
  the order matters; stations have a rating), one sentence on transit decay under "Income is a
  timetable", three new rows in the TTD table (route orders, station ratings, speed setting the
  price), and the *not modelled* row no longer says "lines are point to point".

- **3.5 Loans Status:** done, 2026-12-08. `LOANS` in `assets/data.js` holds three fixed sizes
  ($2,000 / $10,000 / $50,000 at 5 % / 8 % / 12 % over 10 / 15 / 20 min). `loanInfo`, `takeLoan` and
  `repayLoan` keep one loan open at a time; the fee grows from zero to the full amount across the
  term and then stops, and nothing is ever deducted automatically, so a loan cannot push a company
  into a spiral. The Ledger's *Company money* card shows the fee so far, the growth per second and
  a Repay button that is disabled until the cash covers it.
- **3.6 Running costs Status:** done, 2026-12-08. Every `TIERS` entry carries `upkeep` per second:
  lorry and Coastal Freighter 0, Road Train 0.03, Freight Train 0.08, Diesel Express 0.2, Drone
  Swarm 0.3, Cargo Plane 0.5, Hyperloop 1.2, Maglev 2, Orbital 3, Fusion 5. `tick` subtracts
  `upkeepPerSecond() * dt` with a floor of zero; `netIncomePerSecond()` feeds the Ledger's Upkeep and
  Net boxes and `creditAway`. The first hour is not slower: the two classes a new company can buy
  cost nothing to run, and the first charged class is the Road Train.
- **3.7 Coastal Freighter Status:** done, 2026-12-08. A ship class at `TIERS` index 1 (below the
  rail classes): $170, 45 km/s, 16 units, free to run, colour `#4fb3d9`, icon ⛴️. $600 research
  *Inland Waterways* is now the first tech, so every later `unlock` moved up one. Refit, ratings,
  the map colour and the card chip all read `TIERS`, so they follow automatically. Saves move from
  version 6 to 7 and `sanitize` shifts every stored tier from 1 up by one; the lorry stays at 0.
- **3.8 Dock Dispatcher and welcome Status:** done, 2026-12-08. `OFFICE` gained a cash-priced
  manager (the Dock Dispatcher, $2,500, no shares) that adds one vehicle a minute to the line with
  the fewest, once cash covers three times the price — the weakest of the five. `officeInfo` now
  reports `cashCost` and `shortCash`, and the Ledger styles the price either way. The welcome panel
  is a one-time modal on a company with no lines: what the game is, the first move, and the away
  rate. `openModal` gained an `onClose` hook so closing it any way records `welcomeSeen`, which is
  saved and never comes back.

**Player polish, second pass — review 2026-12-08.** Read `assets/game.js`, `assets/ui.js`,
`index.html`, `assets/styles.css` and the README against the two genres. Gaps that were fixed, in
rank order of what they cost a new player:

1. **Cargo waiting was invisible** (first ten minutes, OpenTTD). A station's stock exists in
   `state.stocks` but no screen showed it, so a vehicle sitting at a dock had no visible reason.
   `Game.dockStock(cityId, cargoId)` now feeds the stop row: `Food → Chicago · 128 waiting ·
   $0.58/s · steady`, or `dock empty`.
2. **The away report lied about the pay rate** (first ten minutes, idle). `showOfflineReport`
   printed `Efficiency = capped / seconds`, which reads 100 % for any trip under four hours, while
   `creditAway` pays 60 % of income. The rows are now *Time away · Time paid for · Pay rate (60 % of
   income) · Earned*, and the note says the rate and the cap in one sentence.
3. **The one button went stale and said nothing useful when broke** (first hour, idle). The
   "Best buy" label was built when the panel rendered, so with cash at $5 it still offered a $276
   lorry. It now reads `⚡ Best buy · $271 more in about 50s`, and `syncQuickBar()` rebuilds it at
   the moment the answer changes instead of on every frame — picking the best buy walks every line.
4. **No next goal on the panel the player uses** (first hour, idle). Milestones were only in the
   Ledger. `Game.nextMilestone()` feeds a line under the quick bar: `Next goal · Run ten lines at
   once. +1% rates`, or "Every goal on the board is earned."

**Left for the owner — these need a design or balance decision.**

- **Loans and running costs** (OpenTTD's company money). Recommendation: keep them out. The plan's
  Appendix A already treats upkeep as punishment for an idle audience, and no run has hit a dead
  end yet; a loan is the fix if one ever does.
- **Ships, and a second transport class below rail.** Recommendation: skip. The ten tiers already
  read as road → rail → air → future, and adding a class changes `TIERS` and every pacing row.
- **Automation before the first float.** Managers cost shares, so the first hour has none.
  Recommendation: keep — it is the reward for the first IPO — but if play says the first hour is
  too manual, a cheap first manager is a balance change, not a UI one.
- **A first-run explanation of the map.** Recommendation: none yet; the empty state names a start
  and the hints explain a running line. If play says the opening screen is unclear, a one-time
  welcome panel is the next UI step, and it needs copy from the owner.

## Appendix A — deferred features (kept for reference)

Not in this plan. Revisit only if Slice 1+2 show the network is fun and the game still feels thin
*after* several hours of play.

| Feature | Sketch | Pinned constants from the earlier draft |
| --- | --- | --- |
| Finance | loan up to `0.4 × companyValue`, interest `1.5 %/min`, repaid from cash, floor at 0 | — |
| Upkeep | per-vehicle running cost per tier | `round(cost × 0.0009)` per second |
| Living industries | output drifts ±10 % toward `[0.6, 1.4]` of base every 5 min; neglected > 20 min decays; revival costs `output × 2000` | `industryDriftSeconds 300`, `industryNeglectSeconds 1200` |
| Buyouts / share combat | rival acquires 2 shares or cash `250000 × 1.8^bought`, each bought rival `+4 %` global | — |

Why deferred: each is a *second* economy layered on a loop that has not yet been changed at all. Cash
already has a sink (lines, vehicles, tech, office) and the idle audience reads upkeep as punishment.

## Appendix B — deferred refactor: `assets/sim/*.js`

`game.js` is 1588 lines and `ui.js` 1891; a four-way split was in the earlier draft. Deferred because
it changes no behaviour, forces a parity pass before any gameplay work, and would put a `sw.js` shell
change (and cache bump) in the middle of a mechanics change.

Revisit when any one of these is true: a single file passes 2 500 lines; a second person works on the
simulation; profiling shows the section is a hotspot. When it happens, split along the seams that
already exist (`routing` / `stations` / `payment`), keep the IIFE-over-`state` shape, and verify with
`tools/headless.js` + the balance fixture — which this plan builds anyway.

## Gate result

**Task 1.7, untuned** — 2026-12-07, `networkValueScale = 1`,
`node tools/route-choice.js --hours=2 --json`.

Every "milestones within ±25 %" row below is that same-run comparison of the stop-search bot against
the two-city bot, per the definition in Task 1.7 step 3 — never a comparison with
`balance-baseline.json`. The value quoted is the worst **judged** clock; `first subsidy won` is
left out of that max (see the computed-verdict block below the subsidy audit).

| Condition | Result | Value |
| --- | --- | --- |
| a — ≥3 of the first 12 use 3+ stops in a reordered order | **pass, tight** | 3 with 3+ stops, 3 reordered |
| b — Jaccard ≤ 0.80 | **pass, tight** | 0.789 |
| c — milestones within ±25 % | **pass, unneeded** | worst −11.6 % |

The first run, before the loop-aware loader count, measured 4 / 4 / 0.731 / −14.5 %. Counting every
stop's loaders made loops slightly less attractive to the bot — a loop now splits its producer's
supply across more vehicles, which raises waits — so both (a) and (b) moved to the edge of the gate.
No tuning was applied; this is the number the play session has to justify.

- Opened: **348** routes two-city vs **261** stop-search.
- The loops are five stops long and genuinely reordered: `chicago → rotterdam → mumbai →
  los-angeles → seoul` against `mumbai → los-angeles → shanghai → chicago → rotterdam`.
- Worst pacing: `$100,000 cash` −14.5 %, `tech: Just-in-Time Logistics` −13.6 %; `40 lines` +6.4 %.
  The predicted 25–35 % hit did not appear because the bot upgrades out of lorry-speed decay quickly.
- **No tuning was applied.** `networkValueScale` is still `1` and the tuned block is empty; (c) already
  passes untuned, so the knob may turn out to be unnecessary.
- Cost bound: the bot prices the five busiest routes, every 30 s, for a ≥10 % gain. Unbounded pricing
  was correct but dominated the run (a 2 h gate is ~96 s with the bound in place).

**Slice 3.1, 6 h** — 2026-12-08, `networkValueScale = 1`,
`node tools/route-choice.js --hours=6 --json` (12 min) and `node tools/balance-sim.js --hours=6`.

| Condition | At 6 h | Value |
| --- | --- | --- |
| a — ≥3 of the first 12 use 3+ stops in a reordered order | **pass** | 3 with 3+ stops, 3 reordered |
| b — Jaccard ≤ 0.80 | **fails, and cannot not fail** | 0.987 |
| c — milestones within ±25 % | **pass** | worst −11.6 % (`$100,000 cash`), `tech: Just-in-Time Logistics` −11.0 % |

- (b) at six hours is a saturated measurement, not a regression. 28 cities hold 378 unordered pairs,
  and both bots have opened all of them by then — 378 for the two-city bot, 380 for the stop-search
  bot (the two extra are lines it closed and reopened). Two complete networks cannot overlap by less
  than about 1, so the only thing left for the metric to see is the three five-stop loops, which is
  exactly `1 − 3/378`. (b) was defined at 2 h, where the budget is still scarce and it reads 0.789;
  that is the horizon where the number means anything.
- (a) is unchanged at six hours: the same three loops, `chicago → rotterdam → mumbai → los-angeles →
  seoul` among them, and they are the only routes the two bots disagree about.
- Pacing is unchanged too: every milestone is within ±11.6 % of the two-city bot, and the worst case
  is the same one as at 2 h.
- **No tuning pass was run, because nothing needs tuning.** (c) already passes untuned at both
  horizons, which the plan says to treat as the answer rather than an invitation. `networkValueScale`
  multiplies every projected rate, every haul payment and every loader value by the same constant
  (`assets/game.js`, the three `CONFIG.networkValueScale` terms), so it cannot make a five-stop loop
  out-earn a pair — it moves money in time and nothing else. Turning it would buy no decision
  difference, and since (b) passes at 2 h by 0.011, it could only cost some. **Scale stays `1`.**

**Tuned trial, 2 h at 1.15** — 2026-12-08, `networkValueScale = 1.15`, reverted after the run.
Both blocks came from one detached run on one revision, untuned first, so the only difference is
the knob. The 2 h command is the gate's: `node tools/route-choice.js --hours=2 --json`.

| Condition | Untuned (1.00) | Trial (1.15) |
| --- | --- | --- |
| a — 3+ stops in a reordered order | 3 / 3 | 7 / 7 |
| b — Jaccard ≤ 0.80 | 0.789 | 0.379 |
| c — milestones within ±25 % | worst −11.6 % | **worst +67.7 %** (`$100,000 cash`) |

- (c) fails by a wide margin, so the trial loses on the condition the tuning was supposed to
  improve: the stop-search bot reaches `$100,000 cash` 67.7 % *later* than the two-city bot at
  1.15, against 11.6 % earlier at 1.00. `tech: Just-in-Time Logistics` +15.1 %, `40 lines` −19.4 %,
  `tech: Vacuum Transit` +13.3 %.
- The better-looking (a) and (b) are not a clean signal. At 1.15 the two-city bot opens 119 routes
  by 2 h instead of 348 (the stop-search bot 272 instead of 281), so the two networks being
  compared have different budgets, not the same player with a different rule. A 15 % revenue
  multiplier against unchanged vehicle and survey prices flips the bot's absolute rule — buy a
  vehicle whenever cash passes `3 × cost` — from "open more lanes" to "fleet up".
- The untuned block reproduced exactly (348 vs 281 routes, 3 / 3, 0.789, worst −11.6 %), so the
  recorded 2026-12-07 numbers still describe `HEAD`.
- **Rejected: `networkValueScale` stays `1`.** The only edit was the one-line knob, reverted, so
  no code changed; the result is written down so nobody repeats the run.

**Research-budget bot, 2 h and 6 h** — 2026-12-08. The gate did not change; the bot did.

`tools/balance-sim.js` used to buy a vehicle whenever cash passed `3 ×` its price. That rule caps the
bank at a few vehicle costs — far below Air Cargo's $90K — so the bot could never save for research:
the six-hour run stopped on Cargo Planes with four transports locked. It now splits income instead:
`researchShare = 0.5`, so half of every dollar earned is banked and the next technology is bought the
moment cash passes its price, while the other half is a fleet budget that pays for lanes, vehicles,
retrofits and stop surveys. A reserve on top of the bank could not do this job: one that grows with
income freezes the fleet, and one that does not is outrun by the same `3 ×` rule.

| Condition | 2 h | 6 h | 6 h re-run (`783abc4`) |
| --- | --- | --- | --- |
| a — 3+ stops in a reordered order | **pass** 3 / 3 | **pass** 3 / 3 | **pass** 3 / 3 — unchanged |
| b — Jaccard ≤ 0.80 | **pass** 0.373 | **pass** 0.492 | **pass** 0.492 — unchanged |
| c — milestones within ±25 % | **pass** −18.9 % (`20 lines`) | **pass** −22.1 % (`fleet: Fusion Hauler`) | **pass** −22.1 % (`fleet: Fusion Hauler`) — unchanged |
| routes opened, two-city / stop-search | 29 / 41 | 87 / 104 | 87 / 104 — unchanged |

- (a) is the same three five-stop loops at both horizons. (b) is no longer saturated at six hours:
  the budgeted bot opens tens of routes rather than all 378, so the two networks are still scarce and
  0.492 means what it says. (How much of that shrink is the split and how much the spending margins
  and research reserve the same commit also removed is measured in **Margin attribution** below:
  at `0.5` the margins recover 10 of the 319 routes, so the split is most of it — the earlier
  "mostly the margins" reading came from comparing share `0` against the old bot and is corrected
  there.)
- (c) stays inside the gate at both horizons. The 6 h worst case is the newest transport
  (`fleet: Fusion Hauler`, −22.1 %); every milestone from `tech: Just-in-Time Logistics` to
  `tech: Network Automation` is within 16 %.
- **The 6 h gate was re-run on the current bot and nothing moved.** `node tools/route-choice.js
  --hours=6 --json` (12 min) on `783abc4`, the revision after review findings 3–5, reproduces every
  summary number in the 6 h column: 87 / 104 routes, 3 / 3, 0.492, −22.1 % (`fleet: Fusion Hauler`),
  and the same three five-stop loops (`los-angeles → shanghai → chicago → dubai → mumbai`,
  `shanghai → chicago → perth → johannesburg → los-angeles`,
  `shanghai → chicago → sao-paulo → sydney → los-angeles`). That is the expected result — an
  un-prestiged run credits `totalEarned` and `lifetimeEarned` identically, and the share clamp only
  touches a bad argument — but it is measured, not assumed, and it means findings 3–5 left the 6 h
  gate where it was as well as the 2 h one.
- **These rows describe the bot before finding 2.** The symmetric-budget block immediately below is
  `HEAD` and does not reproduce (c) at 6 h.
- **The 6 h margin is thin and worth watching.** −22.1 % is 2.9 pp inside ±25 %, and the next four
  clocks are `tech: Fusion Drive` −22.0 %, `40 lines` −21.7 %, `tech: Orbital Launch` −20.9 % and
  `fleet: Orbital Freighter` −20.7 %: the late game sits in a band just under the limit, so any
  change that costs the stop-search bot 3 pp at the end turns (c) red even though (a) and (b) pass.
  Neither bot exhausted its fleet budget (82,136 two-city, 122,441 stop-search unspent at 6 h), so
  the 6 h network is not limited by the split.
- This is a re-measurement, not a new gate: the mechanic and `networkValueScale = 1` are unchanged,
  and the Task 1.7 decision stands — now measured with a bot that reaches the late game instead of
  one that cannot.

**Symmetric research budget (review finding 2), 2 h and 6 h** — 2026-12-08, `783abc4` plus the change.
Reverted the same day: the 6 h (c) failure was one clock, and **Subsidy clock audit** below shows that
clock is not a pacing measure. The numbers stay as the measurement. Technology must now be paid out of
a `researchBudget` fed by `researchShare` of income, mirroring
`fleetBudget`; both budgets still pay from `state.cash`, and the old `1.15 ×` cash margin on research
is kept (dropping it is variant A below). One detached gate per horizon.

| Condition | 2 h before → after | 6 h before → after |
| --- | --- | --- |
| a — 3+ stops in a reordered order | 3 / 3 → 3 / 3 | 3 / 3 → 3 / 3 |
| b — Jaccard ≤ 0.80 | 0.373 → 0.362 | 0.492 → 0.530 |
| c — milestones within ±25 % | −18.9 % → −17.6 % (`20 lines`) | −22.1 % → **fails +141.9 %** (`first subsidy won`) |
| routes opened, two-city / stop-search | 29 / 41 → 35 / 44 | 87 / 104 → 95 / 107 |

- **Something moved at both horizons.** (a) is unchanged and (b) drifts up, but (c) improves at 2 h and
  **fails at 6 h on a single clock**: `first subsidy won` +141.9 %, i.e. the stop-search bot's first
  subsidy lands 2.42× later. Every other 6 h clock is inside 17.6 % (`20 lines` −17.6, `40 lines`
  −16.3, `fleet: Fusion Hauler` −15.4). Before the change that clock read 0.0 % — both bots won at the
  same second — so this is the change, not run-to-run noise: the sim is deterministic (no
  `Math.random` in `assets/game.js`, and the pre-commit bot still reproduces 348 / 281 exactly).
  Whether this clock measures what (c) is for is the separate question the audit below answers.
- **A budget-only change can do one thing: postpone a technology.** The cash margin is unchanged, so
  the budget is an extra condition and can never bring a purchase forward. It postpones them early,
  because `researchBudget` starts at 0 while cash starts at `startingCash`: `Road Haulage` 1 s → 81 s,
  then every tech 40–150 s later through 2 h (`Rail Freight` 121 → 201 s, `Air Cargo` 2011 → 2151 s).
  The cash technology no longer takes is spent on lanes instead — 35 two-city routes against 29, and
  `20 lines` 5401 s → 4441 s. By 6 h both bots are 8 lanes ahead, which is where the subsidy clock's
  difference comes from; **Subsidy clock audit** shows why that difference is not a pacing cost.
- **Neither budget is exhausted, so the split is not what limits them.** Unspent at 2 h: fleet 44,613 /
  research 636,362; at 6 h: fleet 193,634 / research 9,489,314 (two-city). Research piles up because
  technology is cash-limited, not budget-limited; the budget's only live effect is the early delay.
- **This change was on `HEAD` with the 6 h gate red on (c), and it has been reverted.** The 6 h (c)
  result was the decision instrument; **Subsidy clock audit** below shows the failing clock does not
  measure pacing, so `tools/balance-sim.js` and `tools/route-choice.js` are back at `783abc4` and the
  recorded gates describe that bot again. No tuning was applied. If the clock had held up, the
  alternative was to keep the symmetric budgets and re-open the 6 h (c) decision with it explained.
- **Variant A, rejected.** Dropping the shared `1.15 ×` cash margin at the same time (the "the split
  replaces it" reading, which was never part of finding 2) is worse at both horizons — 2 h: 29 / 40
  routes, (a) **2 / 2**, 0.327, −14.8 %; 6 h: 81 / 97, (a) **2 / 2**, 0.534, −26.1 % (`40 lines`). It
  fails (a) at both horizons and (c) at 6 h, so the margin stays.

**Subsidy clock audit, 6 h** — 2026-12-08, on `d220cd8` (`networkValueScale = 1`), one detached
instrumented run per mode: `Game.tick` wrapped so every offer, expiry and claim is timestamped. The
question is whether `first subsidy won` (+141.9 %) belongs in (c), the ±25 % pacing band.

| | two-city | stop-search |
| --- | --- | --- |
| offers received / expired unclaimed | 53 / 49 (92 %) | 58 / 54 (93 %) |
| subsidies won over 6 h | 3 | 3 |
| first win | 4,392 s `rotterdam → jakarta` | 10,702 s `new-york → sydney` |
| `first subsidy won` clock | 4,441 s | 10,741 s (**+141.9 %**) |
| offers that came and went before it | 13 | 32 |
| routes opened by 6 h | 95 | 107 |

- **The two bots were offered the same lines to begin with.** Their first eight offers are identical to
  the minute (`rotterdam → istanbul` at 90 s and 419 s, `mumbai → hong-kong` at 748 s, …), because
  `makeSubsidy()` draws from each bot's own best eight openings and the networks agree until they
  diverge. Both bots let the first thirteen offers expire. The stop-search bot then missed
  `rotterdam → jakarta`, which is the one the two-city bot happened to open 25 s into its window, and
  its first claim only came 6,310 s later.
- **Neither bot looks for subsidies.** There is no subsidy-seeking branch in `act()`; a win is the
  first coincidence between a re-rolled pair and a line the bot opens anyway inside the 240 s window.
  That is why nine in ten offers expire in both runs: the clock is not measuring an attempt.
- **It times one geometric wait, not a decision.** A first win is the first success of a Bernoulli
  sequence whose per-offer probability is roughly 1/14 against 1/33, so a 2.4× ratio in the two
  timestamps needs no change in how long anything takes — and both bots do win the same three
  subsidies over the run, the last of them 1,890 s apart (and won first by the stop-search bot,
  14,522 s against 16,412 s).
- **Its sign contradicts the change.** The bot that opens more routes and reaches `20 lines` and
  `40 lines` earlier is the one whose first subsidy lands later, so the clock cannot be read as build
  speed. Early tech is 40–150 s later under the symmetric budget, and that is already what every
  other 6 h clock shows, between −17.6 % and 0.0 %.
- **It is not stable under one policy.** The same clock reads: absent at 2 h (`gate-I`: the
  stop-search bot wins none, so `route-choice.js` drops the pair and (c) never sees it), 0.0 % at 6 h
  on `783abc4`, +141.9 % at 6 h on `d220cd8`, 0.0 % at 6 h for variant A. A ±25 % band around three
  events in six hours flips on one 210 s re-roll.
- **Its absolute value moves too, and (c) cannot see that.** `tests/fixtures/balance-baseline.json`
  has `first subsidy won` at 421 s; today's unmodified bot wins its first at 4,441 s, 10.5× later,
  and no gate flagged it, because (c) compares the two modes with each other within one run and
  never with the fixture.
- **Verdict: not a fair part of (c), so finding 2 is reverted.** The subsidy clock stays in the JSON
  as a diagnostic — `subsidies` won is the robust half of it — but the chosen bot is `783abc4`'s,
  whose 6 h gate is the recorded 87 / 104 · 3 / 3 · 0.492 · −22.1 %.

**Condition (c) is a computed verdict, 2 h and 6 h** — 2026-12-08, `networkValueScale = 1`.
`tools/route-choice.js` now prints `c pass` / `c FAIL` from the worst **judged** clock, so the
condition is read off the tool instead of out of a table, and `first subsidy won` no longer enters
that max (the audit above is why). The clock is unchanged in `clocks.deltas`, appears in the pacing
table marked `(not judged)`, and never decides the gate. The JSON gained `clocks.worstClock`,
`clocks.unjudged` and `verdict: { a, b, c }`; nothing else about the report changed.

| | 2 h | 6 h |
| --- | --- | --- |
| routes opened, two-city / stop-search | 29 / 41 | 87 / 104 |
| a — 3+ stops in a reordered order | pass 3 / 3 | pass 3 / 3 |
| b — Jaccard ≤ 0.80 | pass 0.373 | pass 0.492 |
| c — worst judged clock within ±25 % | **pass** ±18.9 % (`20 lines`) | **pass** ±22.1 % (`fleet: Fusion Hauler`) |
| `first subsidy won` | +0.0 % — not judged | +0.0 % — not judged |
| wall time, one two-mode run | 31 s | 3 m 05 s |

- **Nothing else moved.** Both horizons reproduce the recorded gate to the digit: 29 / 41 · 3 / 3 ·
  0.373 · −18.9 % at 2 h and 87 / 104 · 3 / 3 · 0.492 · −22.1 % at 6 h, with the same three five-stop
  loops. The change is in how (c) is reported, not in what the bot does, so that is the expected
  result — measured, not assumed.
- **The exclusion changed no number this time.** On the current bot the subsidy clock reads +0.0 % at
  both horizons (both modes reach their first win at the same second), so the max is the same with
  or without it. The exclusion is still the right rule: on `d220cd8` the same clock read +141.9 % and
  would have failed the 6 h gate on its own.
- **The verdict is not a formality at 6 h.** The worst judged clock is `fleet: Fusion Hauler`
  −22.1 %, with `tech: Fusion Drive` −22.0 %, `40 lines` −21.7 %, `tech: Orbital Launch` −20.9 % and
  `fleet: Orbital Freighter` −20.7 % behind it, so the late game sits 2.9 pp inside the limit. A
  change that costs the stop-search bot 3 pp at the end turns `c` red while (a) and (b) still pass.
- **The gate is cheaper to run than recorded.** A 6 h two-mode run takes 3 m 05 s here, against the
  12 min the earlier blocks quote. The two figures come from different bots — the 12 min run opened
  all 378 lanes, this one 87 / 104 — so the gap is not the reporting change and is not attributed
  here. Either way, both horizons now fit in one sitting.

**Split sensitivity, 2 h** — 2026-12-08, `networkValueScale = 1`, one detached command per share:
`node tools/route-choice.js --hours=2 --json --research-share=0.35` (and `0.65`). The gate command
now takes `--research-share=` so the split can be turned without editing the file.

| Condition | `0.35` | `0.50` (recorded above) | `0.65` |
| --- | --- | --- | --- |
| a — 3+ stops in a reordered order | **fails** 0 / 0 | pass 3 / 3 | pass 5 / 5 |
| b — Jaccard ≤ 0.80 | pass 0.594 | pass 0.373 | pass 0.111 |
| c — milestones within ±25 % | pass −4.3 % (`tech: Maglev Freight`) | pass −18.9 % (`20 lines`) | pass by 0.005 pp: −24.995 % (`10 lines`) |
| routes opened, two-city / stop-search | 52 / 58 | 29 / 41 | 13 / 27 |

- **The split is load-bearing, and 0.50 is the only share of the three that passes all three
  conditions with room.** (a) and (b) improve monotonically as the research share rises and (c)
  degrades monotonically; 0.50 sits at the interior point where all three hold.
- At `0.35` the stop-search bot never adds a stop: `--dump-routes` shows **0** `via: "stop"` entries
  in 2 h and no route longer than two stops, so (a) does not merely miss the first 12 — nothing is
  composed. With 65 % of income the bot can always afford another paired lane, and `bestOpening()`
  runs before `tryAddStop()` in every `act()`, so the budget goes to new lanes (58 against 41) and
  the loop never wins. The gate's (a) is therefore a statement about how cash-constrained the bot
  is, not only about stop lists: divergence appears when a lane is no longer the better buy.
- At `0.65` (a) and (b) look excellent and (c) passes by **0.005 pp** — `10 lines` −24.995 %,
  `tech: Maglev Freight` −24.469 %, `fleet: Maglev Freight` −24.268 %. That is a coin-flip, and the
  two-city baseline it is measured against has collapsed to **13** routes, so (b)'s 0.111 compares
  two different budgets in exactly the way the 1.15 trial did. Not a better setting; a smaller one.
- Nothing was retuned: `researchShare` stays `0.5`. The three runs are the evidence that the
  recorded 2 h gate is a property of the split as well as of the stop list, since the same bot with
  the same game data fails (a) at 0.35 and (c) at the boundary at 0.65.

**Margin attribution, 2 h** — 2026-12-08. `695e0af` made two spending changes, not one: it replaced
the old `1.5×` lane / `3×` vehicle / `4×` retrofit margins with `canSpend()`, and it replaced the old
research reserve (the next tech's price `× 1.15` held back once cash passed 40 % of it) with the
income split. Both are now switches — `--legacy-margins` and `--legacy-reserve`, off by default —
and each of the four cells below is one detached `node tools/route-choice.js --hours=2 --json` run.
With both on at `--research-share=0` the bot reproduces the pre-commit run exactly: **348 / 281**
routes, (a) 3 / 3, (b) 0.789, (c) −11.6 %. That is the check that the flags restore the old policy
and not an approximation of it.

| Spending policy | share `0` | share `0.5` (the shipped setting) |
| --- | --- | --- |
| margins + reserve (pre-`695e0af`) | 348 / 281 · (a) 3/3 · (b) 0.789 · (c) −11.6 % | 51 / 52 · (a) 3/3 · (b) 0.384 · (c) +2.4 % |
| margins only | 253 / 270 · (a) 0/0 · (b) 0.858 · (c) +34.2 % | 39 / 52 · (a) 4/4 · (b) 0.358 · (c) −15.4 % |
| neither (recorded bot) | 53 / 53 | 29 / 41 · (a) 3/3 · (b) 0.373 · (c) −18.9 % |

- **At `0.5` — the setting that ships — the margins are almost irrelevant: 29 → 39 routes.** Cash
  thresholds stop binding once the split is on, because the fleet budget (half of income) is what
  limits spending, and cash is free to pile up for technology. The margins recover 10 of the 319
  routes the old bot lost. The whole old policy at `0.5` gives **51** routes, so margins + reserve
  together are worth 22.
- **With the split off, the two changes trade places.** Margins alone take 53 → 253 (+200), and the
  reserve takes 253 → 348 (+95). The reserve is not a rounding error: it blocks vehicle purchases
  early (`cash > 3 × price + reserve`), so the bot banks instead of stacking vehicles, and the banked
  cash goes into cheap lanes. The first visible symptom is lane 2 at 171 s under the old policy
  against 11 s with the margins alone, and `10 lines` at 18 m against 3 m.
- **So the fall from 348 to 29 is not the margins.** 348 → 253 is the reserve, 253 → 39 is the split
  (at the margins' strongest), and the margins are the 10 routes between 29 and 39. Read as one
  chain: reserve −95, split −214, margins −10, with 319 = 95 + 214 + 10. The order is a convention —
  the terms interact — but every cell is measured, and the split is the term that does not move.
- **The recorded gate is not an artefact of dropping the margins.** Restoring them at `0.5` passes
  all three conditions and improves (c) from −18.9 % to −15.4 %; restoring the whole old policy
  passes with pacing almost untouched (3 / 3, 0.384, **+2.4 %** worst, `tech: Network Automation`).
  (b) barely moves — 0.373 recorded, 0.358 with margins, 0.384 with the whole old policy — so the
  divergence is not bought by the margins either way.

**Fresh-eyes review of the research-budget commit** — 2026-12-08, reading `695e0af` and probing it
with `researchShare = 0`. Finding 1 was re-measured the same day and corrected; the rest stand.

1. **The commit changes the spending policy, not only the research budget.** `5a3db2b` bought a
   lane only when `cash > total × 1.5`, a retrofit at `× 4` and a vehicle at `× 3`; `695e0af`
   replaced all three margins with `canSpend(cost)`, i.e. `cash ≥ cost`. That is what pins cash near
   zero (2 h at `researchShare = 0`: `$50`–`$2.2K` at every checkpoint) and leaves lanes unaffordable.
   Measured: at `--research-share=0` — no research spending at all — the bot opens **53** routes
   against the old bot's **348**, which is what this finding first reported as "mostly the margins".
   **Corrected 2026-12-08 (`Margin attribution` above): that comparison missed two things.** The 348
   also depends on the research reserve the same commit removed (253 with margins alone, 348 with
   both), and at `0.5` the margins are worth only 29 → 39 routes, because the split — not cash — is
   the binding constraint. The margins are a real behaviour change and worth a switch, but they are
   the smallest term in the 348 → 29 fall; the split is the largest.
2. **The split is one-sided, so the fleet's real share is ≤ `1 − researchShare`.** Only fleet
   purchases debit `fleetBudget`; technology is bought from raw `state.cash` with no budget of its
   own. `canSpend()` also needs `cash ≥ cost`, so budget credits the bot cannot cash in accumulate
   (`fleetBudget = cash + tech spend` once nothing is held back, which is why the constraint is
   vacuous at `0`). The header's "50 % of income to fleet" is an upper bound, and how far below it
   the bot lands depends on when techs fall due. A tech budget (`researchShare` of income, same
   shape) would make the two sides symmetric and the share mean what it says.
3. **Latent prestige bug.** `earnedAtAct` tracks `state.totalEarned`, which `prestige()` resets to
   `0`, so `Math.max(0, …)` stops collecting income until the new run passes the old high-water
   mark — the fleet budget would freeze after a prestige. `state.lifetimeEarned` is prestige-proof
   and identical otherwise. No effect on any recorded run: the bot never prestiges.
   **Fixed 2026-12-08:** the bot reads `state.lifetimeEarned` (every income path credits both, so the
   2 h gate is unchanged).
4. **Silent `NaN`.** `--research-share=abc` gives `NaN`, so `canSpend()` is false forever and the run
   reports a clean 0-route simulation. Clamp or reject the value (0…1).
   **Fixed 2026-12-08:** `runSim` clamps the share to 0…1 (`--research-share=2` → `1`,
   `=-3` → `0`), a non-numeric value warns on stderr and falls back to `0.5`, and the report prints
   the share it actually used.
5. **Auditability.** The JSON carries `researchShare` but not the budget left unspent, so a report
   cannot show whether the budget or cash was binding. One extra field (`fleetBudget`) in `report()`
   would make runs 1 and 2 checkable from the artefact instead of by re-reading the code.
   **Fixed 2026-12-08:** `report()` carries `fleetBudget` (rounded like `cashAt`), and both gate modes
   carry it per mode, since the two bots spend different budgets.
   **Applied, then reverted, 2026-12-08:** technology drew on a `researchBudget` fed by `researchShare`,
   mirroring the fleet side, with the `1.15 ×` cash margin kept. Measured in **Symmetric research
   budget**: 2 h stayed green (3 / 3, 0.362, −17.6 %), 6 h failed (c) at +141.9 % on `first subsidy
   won`. **Subsidy clock audit** shows that clock times a lottery draw rather than a decision, so the
   revert stands and finding 2 is closed as rejected — not because the split is wrong in principle,
   but because the only evidence against it was noise.

The review itself changed no behaviour. Findings 3–5 were applied on 2026-12-08 (see the
**Fixed** notes); finding 2 (a symmetric tech budget) was tried and reverted the same day, so no bot
behaviour from the review remains; finding 1 was corrected by measurement in **Margin attribution**.

## Verification log

- **Loans, upkeep, the Coastal Freighter, the Dock Dispatcher and the welcome panel** 2026-12-08 —
  all four owner items built. Save version 6 → 7 with a tier shift for older saves. 73 tests pass
  (15 new in `tests/content.test.js`). Browser checks: welcome panel read and dismissed at
  1280×900 and 360 px; the Coastal Freighter becomes `bestTierIndex` after Inland Waterways,
  draws in `#4fb3d9` on the map and shows the ⛴️ chip on the card; the Ledger shows
  `UPKEEP −$0.03/s`, `NET $3.97/s` and the three loans; borrowing the $2,000 loan moved cash
  +$2,000, the card read `Fee so far $6.00 of $100`, and repaying took $2,007 back and cleared it.
  No horizontal overflow at either width. No gate, bot, `route-choice.js`, `balance-sim.js` or
  recorded gate number touched.

- **Player polish, second pass** 2026-12-08 — review of the whole game against OpenTTD and idle
  fundamentals, then four clarity fixes: dock stock on every stop row, an away report that says
  "60 % of income" instead of a 100 % "efficiency", a quick bar that follows cash
  (`$271 more in about 50s`) and a next-goal line from `Game.nextMilestone()`. 58 tests pass
  (5 new in `tests/feedback.test.js`). Checked in the browser at 1280×900 and 360 px: no horizontal
  overflow, the goal line fits the card (327 of 331 px at 360), buttons stay 44 px, the stop row
  reads `Goods → Seoul · 240 waiting · $2.59/s · steady`, and the away modal shows `Pay rate 60 %
  of income`. Loans, ships, early automation and a welcome screen are written up as owner
  decisions. No gate, bot, sim or balance number touched.

- **Slice 3.2 and 3.4, player hints and README** 2026-12-08 — `routeHints` explains a falling
  rating in words a new player can act on (`Rotterdam gets a vehicle every 6 min — its rating is
  falling. Add a vehicle to call more often.`) and names the refit that would keep more of a load's
  price (`On Rotterdam → Chicago a Lorry keeps 75% of the price — a Road Train keeps 82%.`). Both
  are gated, capped and cached; see 3.2 above for the thresholds. The planned "this leg is slow for
  its distance" number is tier-only and identical on every leg, so the shipped sentence compares
  tiers instead. 53 tests pass (7 new in `tests/hints.test.js`). README gained the loop, rating and
  decay paragraphs plus three TTD rows. No gameplay, knob, bot or sim number changed.

- **(c) is computed, 2 h and 6 h re-run** 2026-12-08 — `tools/route-choice.js` now takes the worst
  clock and prints `c pass` / `c FAIL` beside (a) and (b), with `first subsidy won` excluded from
  that max (it keeps its entry in `clocks.deltas` and prints `(not judged)`); the JSON gained
  `clocks.worstClock`, `clocks.unjudged` and `verdict: { a, b, c }`. Both gates re-run on the
  unchanged bot: 2 h — 29 / 41 routes, 3 / 3, 0.373, `c pass` ±18.9 % (`20 lines`), 31 s; 6 h —
  87 / 104, 3 / 3, 0.492, `c pass` ±22.1 % (`fleet: Fusion Hauler`), 3 m 05 s. The excluded clock
  read +0.0 % at both horizons, so it changed no number here; it is excluded because on `d220cd8`
  the same clock read +141.9 %. No gameplay, bot or knob changed; 46 tests pass.

- **(c) wording corrected** 2026-12-08 — Task 1.7 step 3 said (c) held the clocks "within ±25 % of
  `balance-baseline.json`", which the gate does not do: `route-choice.js` compares the stop-search
  bot with the two-city bot of the same run, per clock, as `(stop-search − two-city) / two-city`,
  and the fixture is never read. The step now names that comparison, the milestone set, the sign
  convention, and the drop rule for a clock only one mode reaches; a note under **Gate result**
  says the rows below use it, and the subsidy-audit bullet that called the fixture "the reference
  (c) names" now says (c) cannot see absolute movement at all. Documentation only.

- **Subsidy clock audit and the finding-2 revert** 2026-12-08 — verdict that `first subsidy won` is not a
  fair part of (c) (see **Subsidy clock audit**): on `d220cd8` at 6 h the two bots win the same three
  subsidies (first at 4,392 s and 10,702 s) while 92–93 % of offers expire, they were offered identical
  lines until their networks diverged, and the bot that builds faster is the one that wins later. The
  clock also reads absent / 0.0 % / +141.9 % / 0.0 % across four runs of two policies. `tools/balance-sim.js`
  and `tools/route-choice.js` are therefore back at `783abc4` (`git diff 783abc4 -- tools/` is empty) and
  `researchBudget` leaves the reports with the bot. 2 h gate re-run: 29 / 41 routes, (a) 3 / 3,
  (b) 0.373, (c) −18.9 % (`20 lines`) — the recorded numbers; 6 h is the 87 / 104 · 3 / 3 · 0.492 ·
  −22.1 % already recorded on `783abc4` in **6 h gate re-run**, so it was not run again. 46 tests pass.
- **Symmetric research budget, 2 h and 6 h** 2026-12-08 — `tools/balance-sim.js` gives research its own
  `researchBudget` out of `researchShare`, reports it beside `fleetBudget`, and keeps the `1.15 ×` cash
  margin; the legacy switches still buy technology from cash so their 348 / 281 reproduction holds
  (re-checked). 2 h: 35 / 44 routes, (a) 3 / 3, (b) 0.362, (c) −17.6 %. 6 h: 95 / 107 routes,
  (a) 3 / 3, (b) 0.530, (c) **fails +141.9 %** (`first subsidy won`; every other clock within 17.6 %).
  Variant A (margin dropped too) rejected: 2 h 29 / 40 with (a) 2 / 2; 6 h 81 / 97 with (a) 2 / 2 and
  (c) −26.1 %. No tuning. 46 tests pass.
- **6 h gate re-run** 2026-12-08 — `node tools/route-choice.js --hours=6 --json` (12 min) on
  `783abc4`: 87 / 104 routes, (a) 3 / 3, (b) 0.492, (c) −22.1 % (`fleet: Fusion Hauler`). Identical to
  the recorded 6 h gate and to its three loop stop lists; no condition, clock or route count moved.
  46 tests pass. The 6 h margin is 2.9 pp inside the limit with the next four clocks at −22.0 % to
  −20.7 %, so the late game has little headroom.
- **Review findings 3–5, 2 h** 2026-12-08 — income is read from `state.lifetimeEarned` (prestige-proof;
  every income path credits it alongside `totalEarned`), `researchShare` is clamped to 0…1 with a
  stderr warning and a `0.5` fallback for a non-numeric argument, and `fleetBudget` is in `report()`
  and in both gate modes. The 2 h gate is **unchanged**: 29 / 41 routes, (a) 3 / 3, (b) 0.373,
  (c) −18.9 % (`20 lines`), and its JSON is identical to the pre-change run apart from the added
  field. Clamp probe: `abc` → `0.5` with a warning, `2` → `1`, `-3` → `0`, `0.35` → `0.35`.
  46 tests pass.
- **Margin and reserve attribution, 2 h** 2026-12-08 — `tools/balance-sim.js` gained
  `--legacy-margins` (1.5× lane / 3× vehicle / 4× retrofit / 1.5× stop, all off by default) and
  `--legacy-reserve`, both passed through `tools/route-choice.js` and reported in the JSON. The
  default gate is unchanged: 29 / 41, 3 / 3, 0.373, −18.9 %. With both switches at share `0` the run
  reproduces the pre-commit gate exactly (348 / 281, 3 / 3, 0.789, −11.6 %), which validates the
  switches. At `0.5`: margins 39 / 52 (4 / 4, 0.358, −15.4 %), margins + reserve 51 / 52 (3 / 3,
  0.384, +2.4 %). No tuning; `researchShare` and `networkValueScale` stay `0.5` and `1`. 46 tests
  pass.
- **Split sensitivity and review, 2 h** 2026-12-08 — `tools/route-choice.js` gained
  `--research-share=` (passed to both modes, printed in the header). 0.35: (a) 0/0, 0.594, −4.3 %,
  52 / 58 routes, 0 stop additions in the dump. 0.50: 3 / 3, 0.373, −18.9 %, 29 / 41. 0.65: 5 / 5,
  0.111, −24.995 %, 13 / 27. `--research-share=0` opened 53 routes against the old bot's 348, which
  this entry read as "mostly the spending margins, not the split"; **corrected 2026-12-08** — see
  `Margin attribution`, where the reserve accounts for most of that gap and the split, not the
  margins, is the largest term at `0.5`. 46 tests pass.
- **Research-budget bot, 2 h and 6 h** 2026-12-08 — `tools/balance-sim.js` now splits income
  (`researchShare = 0.5`) instead of reserving a threshold, because a threshold could not reach a
  tech priced above a few vehicles. 46 tests pass. 2 h gate: 3 / 3, 0.373, worst −18.9 %; 6 h gate:
  3 / 3, 0.492, worst −22.1 %; 6 h sim: Fusion Drive 3 h 45 m and Fusion Hauler 3 h 46 m, board
  12/14, no locked-transport warning, 87 two-city lanes, income $2.0K/s at 4 h. The baseline
  fixtures predate the bot change and were not regenerated.
- **Tuned trial, 2 h** 2026-12-08 — one detached run, untuned then `networkValueScale = 1.15`,
  same revision, knob reverted to `1` afterwards; 46 tests pass and `git diff` is empty. Untuned
  reproduced 348 vs 281 routes, 3 / 3, 0.789, worst −11.6 %. At 1.15: 7 / 7 and 0.379, but the
  worst clock is +67.7 % at `$100,000 cash` (`tech: Just-in-Time Logistics` +15.1 %, `40 lines`
  −19.4 %, `tech: Vacuum Transit` +13.3 %), and the two-city bot's own network shrank 348 → 119
  routes, so the divergence is measured across two different budgets. Fail on (c); knob stays `1`.
- **Slice 2, Add-stop re-enable** 2026-12-08 — 46 tests pass. Playwright at 1280×900 against a
  Shanghai ↔ Seoul line: with cash at `$1` the Add button is disabled and the note reads
  `Survey $5.44K · -$3.39/s · slower than leaving it out`; setting cash to `$5M` and waiting one
  0.4 s refresh re-enables it with no reselect, and its `data-fee` (5438) matches what
  `Game.addStopInfo` charges for the same city.
- **Slice 3.1, 6 h** 2026-12-08 — `networkValueScale` stays at `1`; see the 6 h block above for the
  gate numbers and the section above for the pacing table. The browser was not driven for the loop
  cards this time; only the Add-stop control was, on a two-stop line.

- **Task 0.1** 2026-12-07 — `node --test tests/harness.test.js`: 8 pass, 0 fail. Covers a fresh start
  on `startingCash`, a finite income from `tick`, fixed-step `advance()` with the sandbox clock
  following it, a 600 s run that actually earns, an export → import round-trip through the stubbed
  storage, and two identical 600 s runs producing identical state.
- **Task 0.2** 2026-12-07 — `node tools/balance-sim.js --hours=2 --json` run twice, `diff -q`
  byte-identical (18 852 bytes). Fixture: 27 milestones, 378 routes opened, `cashAt` 60 → 1 214.91,
  600 → 7 848.95, 1 800 → 11 323.44, 3 600 → 25 287.82. Captured before any Slice 1 change, so it is
  the parity reference for Tasks 1.1–1.6.
- **Task 0.2 note** — a 2 h run's last snapshot is 90 min, so there is no 7 200 key; the sim stops
  before minute 120. Compare only the keys a run actually reached.
- **Tasks 1.1–1.3** 2026-12-07 — `tests/routing.test.js` (8 tests) and `tests/harness.test.js`
  (8 tests): 16 pass, 0 fail. `node tools/balance-sim.js --hours=2 --json` is still **byte-identical**
  to `balance-baseline.json`, and a 1 h dump matches `HEAD`'s 113 route choices in the same order.
  Two parity bugs were found and fixed this way, both invisible at one stop: a vehicle that left a
  dock empty kept its cargo label and inherited distance it never carried, and a partly-loaded
  vehicle looked like it was passing through, so it left the dock early. `passThrough` is now set at
  arrival, and distance only accrues while a load is aboard.
- **Tasks 1.4–1.6b** 2026-12-07 — 39 tests pass. Decay: a lorry at reference speed keeps 0.75, the
  floor is 0.35, and dock waits are excluded because age starts at departure. Ratings: an unserved
  station sits at 0.7075, one call lifts it to 0.75625, the rating is monotone in freshness and in
  frequency, and hostile save data is contained. Projections: `routePlan` walks every leg of a loop,
  `incomePerSecond` equals the sum of plans, and a served destination projects more. Stop API:
  `addStopInfo` is pure, `addStop` charges once, `removeStop` remaps vehicle targets and drops a load
  whose destination is gone. Two bugs found: a departure at playtime 0 was treated as an unknown
  time and handed the decay floor, and a test's `__proto__` literal set a prototype instead of a key.
- **Add-stop preview and fresh eyes** 2026-12-07 — the card prices the selected city with
  `addStopInfo` and shows survey, gain and payback before the button charges; a browser pass caught
  `$-0.11/s` (double negative, now `-$0.11/s`) and the change handler pricing twice. 46 tests pass;
  modal rows 10 → 8, no document or note overflow at 360 px.
- **Suggestion fee and cost** 2026-12-07 — the third-stop row quotes the survey and its payback
  instead of a percentage, and the fee is asserted equal to `addStopInfo`'s for the same city and
  position. Timing: `stopSuggestion` 0.2 ms, a full picker change 0.4 ms (page, 360 px viewport).
  No cache added; the number is in the plan so the next person can re-measure rather than assume.
- **Task 2.4** 2026-12-07 — 45 tests pass. Browser check on a five-stop Chicago→Rotterdam→Mumbai→
  Los Angeles→Seoul loop: rows fitted at 1280×900 and 360 px with no document, card or row overflow,
  every control 44 px. Two defects found and fixed by looking: rows ellipsized their cargo line to
  `Steel → Mum…` at both widths (now they wrap, and the rating moved into the same line so the name
  column has room), and a loop card still printed `No cargo this way` twice from the pair-only lane
  list (now the stop rows are the cargo list for a loop, and the header reads `⟳ 5 stops`).
- **Slice 2, Tasks 2.1–2.3** 2026-12-07 — 44 tests pass. `loadersFrom` now counts loaders stop by
  stop, so a loop splits its producer's supply the way a paired lane does; the 2 h gate moved from
  0.731 to 0.789 overlap and still passes. `routePlan` gained a per-leg `rate` (a haul's revenue split
  across the legs it rode by distance, with the wait charged to the leg waited on) and a leg cursor
  bug was fixed: the cursor advanced inside the leg loop, so ridden legs were labelled out of step.
  `moveStop` added. UI: numbered stop rows with cargo, station phrase and rate; ↑ ↓ ✕ at 44 px; a
  `<select>` plus Add for a new stop. Not visually checked — this workspace has no browser.
- **Task 1.6b** added to the plan: the stop API belongs in the model slice, not the UI slice. The
  gate cannot run until the bot can add a stop, so leaving the API in Task 2.2 made the gate depend
  on the work it is supposed to gate.
- **Task 0.3** 2026-12-07 — `balance-sim.js` now loads through `tools/headless.js`, and the 2 h
  fixture stayed byte-identical after that refactor (`diff -q` clean), so the shared loader changed
  no numbers. `--dump-routes` wrote `tests/fixtures/route-baseline.json`: 378 routes, first
  `shanghai → seoul` at 1 s, last `santiago → buenos-aires` at 6 521 s. `tools/route-choice.js` at
  2 h: both modes 378 routes, Jaccard 1.000, 0 multi-stop, worst clock delta ±0.0 % — the expected
  starting number, with `supported: false` because `addStopInfo`/`addStop` arrive in Tasks 2.2/2.3.
  `--json` at 1 h is deterministic across runs and reports `{ scale: null, supported: false,
  divergence }`.
