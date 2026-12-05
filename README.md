# Freight Baron 🚚

An idle transport tycoon you can play in the browser. Link towns, buy vehicles, research better
freight, and let the network keep earning while you are away.

**Play:** https://dirtymangotini-byte.github.io/freight-baron/

## How it works

- **Open lines between towns.** Click a town on the map, then a second town. Longer hauls and
  bigger towns pay more per vehicle. Each new line includes its first vehicle.
- **Fill the slots.** Every line has a fixed number of vehicle slots based on its distance
  (longer lines hold more). Vehicles are bought in the sidebar, cheapest first.
- **Refit as you upgrade.** Research unlocks Road Trains, Freight Trains, Diesel Expresses,
  Cargo Planes, Hyperloop Pods and Orbital Freighters. A refit swaps a line's whole fleet to the
  best vehicle you own.
- **Research compounds.** Multiplier techs boost every route at once; one tech adds a slot to
  every line.
- **Go public.** Earn $500K in a run and float the company: routes, cash and research reset, and
  you keep permanent shares worth +8% income each.
- **Idle.** The simulation runs off real time, so a closed tab still earns — up to 4 hours at 60%
  efficiency, reported on your return.

Progress saves to `localStorage` every five seconds and when the tab closes.

## Running locally

No build step, no dependencies — it is plain HTML, CSS and JavaScript.

```bash
python3 -m http.server 3000
# open http://localhost:3000
```

Or serve the folder with any static server (`npx serve`, `caddy file-server`, nginx, …).

## Deploying

The site is fully static. On GitHub: **Settings → Pages → Source: Deploy from a branch → `main` / `/ (root)`**.
Everything needed is committed at the repository root.

## Project layout

```
index.html          markup, map canvas, panels
assets/styles.css   theme and layout
assets/data.js      towns, vehicle tiers, research tree, tuning constants
assets/game.js      economy, save/load, prestige
assets/ui.js        map rendering, panels, modals, input
```

Balance knobs live in `CONFIG` in `assets/data.js`.
