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
- **Income is a timetable, not a rate.** Each vehicle loads at the dock (until full or 20 seconds),
  covers the real great-circle distance at its own speed, and only pays when it arrives. Longer
  hauls pay more per unit and take longer, so a slow lorry on a long run can lose to a fast one.
- **Demand moves the price.** Every delivery floods that market; the price falls until the surplus
  clears, so spreading cargo across cities beats dumping everything into one.
- **Rivals take the lanes you ignore.** Three hauliers creep onto lanes you do not serve and skim
  a growing share of the takings. Deliveries push them back.
- **Fill the slots.** Every line has vehicle slots based on its distance. Added vehicles share the
  producer's output, so a lane can be overstaffed.
- **Refit as you upgrade.** Research unlocks Road Trains, Freight Trains, Diesel Expresses,
  Cargo Planes, Hyperloop Pods and Orbital Freighters. A refit swaps a line's whole fleet to the
  best vehicle you own.
- **Research compounds.** Multiplier techs boost every delivery at once; one tech adds a slot to
  every line.
- **Go public, then hire the office.** Floating the company converts a run's revenue into
  permanent shares (+8% freight rates each) and resets lines, cash and research. Shares pay for
  the office — Line Manager, Traffic Manager, Research Director, Route Planner and Network
  Director — and managers keep running the network after the next float.
- **Idle.** The simulation runs off real time, so a closed tab still earns — up to 4 hours at 60%
  efficiency, reported on your return.

Progress saves to `localStorage` every five seconds and when the tab closes.

## The map

The sixteen stops are real cities at their real coordinates — Rotterdam to Singapore, Chicago to
Sydney — drawn on a Mercator world map. Coastlines come from [Natural Earth](https://www.naturalearthdata.com/)
1:110m land (public domain), clipped to 56°S–74°N and baked into `assets/world.js`, so the page
still needs no network access and no map library.

## Running locally

No build step, no dependencies — it is plain HTML, CSS and JavaScript.

```bash
python3 -m http.server 3000
# open http://localhost:3000
```

Or serve the folder with any static server (`npx serve`, `caddy file-server`, nginx, …).

## Android app

The APK in `android/` is a thin WebView wrapper around this same build. The page is served from the
APK's own assets through `WebViewAssetLoader`, which gives it a normal https origin so
`localStorage` saves behave exactly like they do on the web. It is debug-signed, targets Android
8.0 (API 26) and newer, and declares no permissions at all — the game never goes online.

`.github/workflows/android.yml` runs on every push that touches the game or `android/**`:

1. `android/sync-web.sh` copies `index.html` and `assets/` into `android/app/src/main/assets/www/`
2. Gradle builds `assembleDebug`
3. the APK is uploaded as an action artifact and attached to the
   [`android-latest` release](https://github.com/dirtymangotini-byte/freight-baron/releases/tag/android-latest)

To build it yourself you need JDK 17 and the Android SDK:

```bash
bash android/sync-web.sh
cd android && gradle assembleDebug    # -> app/build/outputs/apk/debug/app-debug.apk
```

To install on a phone, copy the APK over (or open the release link on the device) and allow
installing from unknown sources when prompted.

## Deploying the web version

The site is fully static. On GitHub: **Settings → Pages → Source: Deploy from a branch → `main` / `/ (root)`**.
Everything needed is committed at the repository root.

## Project layout

```
index.html              markup, map canvas, panels
assets/styles.css       theme and layout
assets/data.js          cities, industries, cargo chains, rivals, office, tiers, research, tuning
assets/world.js         baked Natural Earth coastline for the map
assets/game.js          economy, save/load, prestige
assets/ui.js            map rendering, panels, modals, input
android/                WebView app (Java), built by GitHub Actions
.github/workflows/      APK build and release
```

Balance knobs live in `CONFIG` in `assets/data.js`.
