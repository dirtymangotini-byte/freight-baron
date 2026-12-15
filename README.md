# Freight Baron 🚚

An idle transport tycoon you can play in the browser. Link real cities, buy vehicles, research
better freight, and let the network keep earning while you are away.

**Play:** https://dirtymangotini-byte.github.io/freight-baron/

**Android:** [download the APK](https://github.com/dirtymangotini-byte/freight-baron/releases/download/android-latest/freight-baron.apk)
— Android 8.0+, runs fully offline, asks for no permissions.

## How it works

- **Cargo follows the chain.** Every city has one industry: farm, ranch, iron mine, coal mine, oil
  well, steel mill, refinery, food plant or factory. A line only hauls what its two ends actually
  trade — grain and livestock to a food plant, iron ore and coal to a steel mill, steel to a
  factory, food, fuel and goods into cities. You open the line; the chain decides the cargo.
- **Ships first, then road, rail, air and the future.** Inland Waterways is the first research, and
  it unlocks the Coastal Freighter: cheaper than a lorry, bigger, and quicker. Ten vehicle classes
  unlock in turn from there, and a refit swaps a line's whole fleet to the best one you own.
- **A line is a loop, and the order matters.** A line holds two to five stops, and every vehicle calls at
each one in order. A stop loads only cargo that a later stop wants, and a load pays for the distance it
really rides, so a short well-ordered loop beats a long one that carries air. On the line card, a survey
prices a new stop before you pay for it, `↑ ↓` move a stop and `✕` drops one.
- **Stations have a rating.** Every call lifts a city's rating and every quiet minute lowers it; three
minutes without a vehicle takes it back down. The rating scales each payment between 74% and 100%, so a
line that calls often earns more per load than one that visits twice an hour. The line card says why a
rating slipped, in plain words.
- **Every city also trades passengers.** Each city makes people at a rate set by its market size,
  and every city takes them, so two towns with nothing industrial in common are still worth
  linking. Freight goes first; passengers fill the vehicle when there is no freight to carry. The
  rival hauliers leave the bus service alone.
- **Served cities grow.** Every delivery — freight or passengers — develops the town that receives
  it: a bigger market means more demand, more passengers and better prices. Growth is permanent, so
  the map remembers which cities you built up long after a flotation.
- **Towns underwrite lines.** Every few minutes a town offers a subsidy on one lane: open it before
  the clock runs out and the town pays a bonus plus 35% on that line for five minutes. The offer is
  drawn in gold on the map, and a fresh one appears if it lapses.
- **Milestones are permanent.** Fourteen first-time goals — first line, ten lines, 500 passengers,
  each research era, a million earned, a full office — each pay a small permanent freight-rate
  bonus. They stack with research and shares and survive going public, so there is always a next
  thing on the board.
- **Income is a timetable, not a rate.** Each vehicle loads at the dock (until full or 20 seconds),
  covers the real great-circle distance at its own speed, and only pays when it arrives. Longer
  hauls pay more per unit and take longer, so a slow lorry on a long run can lose to a fast one. A
  load also keeps less of its price the longer it spends on the road, measured against the slowest
  vehicle in the game, so a faster fleet keeps more of every payment.
- **Demand moves the price.** Every delivery floods that market; the price falls until the surplus
  clears, so spreading cargo across cities beats dumping everything into one.
- **Rivals take the lanes you ignore.** Three hauliers creep onto lanes you do not serve and skim
  a growing share of the takings. Deliveries push them back.
- **Stack vehicles.** There is no vehicle limit per line — add as many as you like. They share the
  producer's output, so past a point extra vehicles just queue at the same dock for less each.
- **Refit as you upgrade.** Research unlocks Road Trains, Freight Trains, Diesel Expresses, Drone
  Swarms, Cargo Planes, Hyperloop Pods, Maglev Freight, Orbital Freighters and Fusion Haulers. A
  refit swaps a line's whole fleet to the best vehicle you own.
- **Research compounds.** Multiplier techs boost every delivery at once, on every line.
- **Vehicles cost a little to run.** From the Road Train up, every vehicle takes a small amount of
  cash every second; the lorry and the Coastal Freighter are free to run, so a new company is never
  charged for what day one can afford. The Ledger shows income, **upkeep** and the **net** after it,
  and away earnings are paid on that net figure.
- **Borrow when you need a push.** The Ledger offers three fixed-size loans — $2,000, $10,000 and
  $50,000. The fee is a share of the loan that grows across its term and then stops, so repaying
  early costs less. Nothing is ever taken by force, and one loan is open at a time.
- **Go public, then hire the office.** Floating the company converts a run's revenue into
  permanent shares (+8% freight rates each) and resets lines, cash and research. Shares pay for
  most of the office — Line Manager, Traffic Manager, Research Director, Route Planner and Network
  Director — and managers keep running the network after the next float. The Dock Dispatcher comes
  first and costs cash instead: $2,500, and it adds one vehicle a minute to your quietest line.
- **Idle.** The simulation runs off real time, so a closed tab still earns — 60% of your income,
  paid for up to 4 hours, with a note on your return saying how long was paid and what it earned.
  A tab or Android app left in the background earns the same way once you come back to it.

Progress saves to `localStorage` every five seconds and whenever the page is hidden. The Ledger's
**Export save** copies one paste-ready line and **Import save** restores it — worth doing before
reinstalling the APK or clearing browser data.

## Where this comes from

The loop is the standard idle one — compounding purchases, multiplier techs, a prestige currency,
idle credit, automation managers and a permanent goal checklist — wrapped around the Transport
Tycoon Deluxe economy:

| Transport Tycoon Deluxe | Freight Baron |
| --- | --- |
| Road, rail, air and futuristic vehicles | the eleven `TIERS`, from lorry and coastal ship to fusion hauler |
| Company loans | three fixed-size loans with a fee that grows across the term |
| Vehicle running costs | a small upkeep per vehicle per second, free on the two cheapest classes |
| Industry chains: farm → food plant → town | the cargo graph: raw materials, mills, factories, markets |
| Town growth and local authority rating | cities whose market grows with every delivery, permanently |
| Passengers and mail | passengers made by every city, and the backhaul when there is no freight |
| Subsidies | timed lane subsidies: a cash bonus plus a 35% rate boost |
| Route orders and waypoints | a line is a loop of two to five ordered stops; a stop loads only what a later stop takes |
| Station ratings | a rating per city that rises with calls, fades in three minutes and scales every payment |
| Vehicle speed setting the price | a load loses part of its value in transit, measured against the slowest vehicle |
| Cargo payment rates by distance and speed | distance-scaled prices, market pressure, longer hauls pay more per unit |
| AI competitors | three rival hauliers skimming lanes you do not serve |
| Breakdowns, reliability and vehicle ageing | **not modelled** — upkeep is a steady cost, and income never goes negative |
| Signals, terrain, tunnels, station building | **not modelled** — distance is great-circle and a line is a loop of up to five stops |

## The map

The twenty-eight stops are real cities at their real coordinates — Rotterdam to Singapore, Chicago
to Sydney, Vancouver to Auckland — drawn on a Mercator world map. On a phone the map labels only
the big hubs and names whichever city you tap in the header; the line picker lists all twenty-eight. Coastlines come from [Natural Earth](https://www.naturalearthdata.com/)
1:110m land (public domain), clipped to 56°S–74°N and baked into `assets/world.js`, so the page
still needs no network access and no map library.

## Running locally

No build step, no dependencies — it is plain HTML, CSS and JavaScript.

```bash
python3 -m http.server 3000
# open http://localhost:3000
```

Or serve the folder with any static server (`npx serve`, `caddy file-server`, nginx, …).

### Balance simulation

`tools/balance-sim.js` plays the game headlessly with a greedy bot and prints pacing milestones,
so a change to `CONFIG`, `TIERS` or `TECHS` can be measured instead of guessed:

```bash
node tools/balance-sim.js            # two simulated hours
node tools/balance-sim.js --hours=6
```

It also fails loudly if a transport has no research gate, a milestone has no test or a city
projects off the map, and it finishes with the milestone board, subsidies won, passengers carried
and the best-developed city.

## Android app

The APK in `android/` is a thin WebView wrapper around this same build. The page is served from the
APK's own assets through `WebViewAssetLoader`, which gives it a normal https origin so
`localStorage` saves behave exactly like they do on the web. It targets Android 8.0 (API 26) and
newer, and declares no permissions at all — the game never goes online.

Every build is signed with the project's own key, and `versionCode` comes from the workflow run
number. That is what lets a new APK install over the old one; an uninstall would take the save with
it. Neither the key file nor its passwords are in the tree: the workflow decodes
`ANDROID_KEYSTORE_BASE64` into `android/keystore/` and passes `ANDROID_KEYSTORE_PASSWORD` and
`ANDROID_KEY_PASSWORD` to Gradle, failing with a named error when one is missing (see
[android/keystore/README.md](android/keystore/README.md) to set them). The key was replaced on
2026-12-09 because the older one's password was lost, so an app installed from a build before that
date needs one uninstall (export the save first); builds since then install over each other.

`.github/workflows/android.yml` runs on every push that touches the game or `android/**`:

1. the signing key is restored from `ANDROID_KEYSTORE_BASE64` into `android/keystore/`
2. `android/sync-web.sh` copies `index.html` and `assets/` into `android/app/src/main/assets/www/`
3. Gradle builds `assembleDebug`
4. the APK is uploaded as an action artifact and attached to the
   [`android-latest` release](https://github.com/dirtymangotini-byte/freight-baron/releases/tag/android-latest),
   whose notes are [android/release-notes.md](android/release-notes.md) with the build number
   above them

`android/release-notes.md` is the only place the release notes are written. Edit it in the same
commit as any change players can see, so the notes on the release never describe an older build.

`gradle assembleDebug` also needs `-PbuildNumber=<n>` when run by hand; without it the build is
`versionCode 1`, which an existing install will refuse.

To build it yourself you need JDK 17, the Android SDK and the signing key at
`android/keystore/freight-baron.p12` (the workflow's restore step only substitutes for a missing
file, so put it there by hand — the secret value decodes to exactly that file), plus the store
password, since `android/app/build.gradle` reads it rather than hard-coding it:

```bash
bash android/sync-web.sh
cd android && FB_KEYSTORE_PASSWORD='<store password>' gradle assembleDebug
# -> app/build/outputs/apk/debug/app-debug.apk
```

`FB_KEY_PASSWORD` is only needed when it differs from the store password; `-PfbKeystorePassword=…`
and `~/.gradle/gradle.properties` work too.

To install on a phone, copy the APK over (or open the release link on the device) and allow
installing from unknown sources when prompted.

## Deploying the web version

The site is fully static. On GitHub: **Settings → Pages → Source: Deploy from a branch → `main` / `/ (root)`**.
Everything needed is committed at the repository root.

## Project layout

```
index.html              the shell: chart, deck, one action, paper waybill, tabs
assets/styles.css       theme and layout (see docs/ui-redesign.md)
assets/format.js        one set of rules for cash, prices, rates and durations
assets/dock.js          which single action the bottom rail offers, as a pure function
assets/data.js          cities, industries, cargo chains, rivals, office, tiers, research, milestones, tuning
assets/world.js         baked Natural Earth coastline for the map
assets/game.js          economy, save/load, prestige
assets/ui.js            renderer: dockets, chart, dock, ledger, dialogs
docs/ui-redesign.md     the design plan the screen is built from
tools/balance-sim.js      headless pacing check, no dependencies
android/                WebView app (Java), built by GitHub Actions
android/keystore/       signing key docs; the key itself comes from a CI secret
.github/workflows/      APK build and release
```

Balance knobs live in `CONFIG` in `assets/data.js`.
