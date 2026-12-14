# Freight Baron — UI rebuild

A full redesign of the screen. Game logic, data and features stay exactly as they are;
the shell, the layout and the way you operate the company are new.

Target: one player, one Android phone, one hand, short sessions. Desktop is a bonus.

---

## 1. The direction: the waybill

Freight is paperwork. A load moves because a waybill is printed with two ports, a
consignment and a rate, and because a stamp says it is cleared. Ports paint codes on
containers (NLRTM, USNYC). Yards print timetables in monospaced columns. Ledgers line
figures up on ruled paper and put the money in a column, not in a bubble.

So the screen is **a bundle of printed dockets under a chart, with the day's waybill
ticket at the bottom**. Every line the player owns is a docket: a number, two port codes,
a rate, a printed column of money. The company's own figures sit on the one piece of paper
on the screen.

This is not a dashboard with a game in it. It is a freight office with a chart on the wall.

### The four principles

1. **A docket, not a card.** Every line is printed: number, port codes, rate, money in a
   column. If a screen cannot be read as freight paperwork, it is not this game's screen.
2. **Figures are printed, never decorated.** Figures use one monospaced face, tabular
   digits, right-aligned. A price is a column position, not a rounded pill. A rate always
   carries its unit (`$12.2/s`).
3. **The thumb owns the bottom rail.** Cash, rate, the goal, the one action and the tabs
   all live in the lower third. The top of the screen shows the world; the bottom does the
   work.
4. **State is a stamp.** `OPEN`, `LOCKED`, `ON ORDER`, `RESEARCHED`. One word, one colour,
   one place. No badges floating in corners, no glow, no gradients.

### What it deliberately is not

No rounded pill buttons, no soft shadow cards, no neon glow, no progress rings, no
gradient "premium" chrome, no emoji as icons where a code reads better.

---

## 2. Colour

Two grounds: the dark terminal, and one sheet of paper. Accent is signal amber — the
colour of a yard lamp and a cleared stamp.

| Name | Hex | Where it is used |
| --- | --- | --- |
| `ink` | `#0B1115` | page ground |
| `ink-raised` | `#121C22` | tab rail, dock rail, chart header |
| `ink-card` | `#16232A` | docket body |
| `ink-sink` | `#080D10` | inset wells (map plate, save box) |
| `rule` | `#263740` | hairlines, docket outline |
| `rule-strong` | `#3A5059` | dotted leaders, dividers, disabled outline |
| `chalk` | `#E9F0F2` | primary text |
| `chalk-dim` | `#A6B6BC` | secondary text (8.2:1 on `ink`) |
| `chalk-faint` | `#82949B` | labels and codes (5.9:1 on `ink`) |
| `paper` | `#EDE6D6` | the waybill ticket (bottom rail only) |
| `paper-ink` | `#17201F` | figures on paper |
| `paper-flex` | `#5E6660` | labels on paper (4.8:1 on `paper`) |
| `signal` | `#E8A33C` | money, the one action |
| `signal-deep` | `#8E5B12` | amber text on paper |
| `cleared` | `#3FBF87` | rate, in service, researched |
| `held` | `#D9614F` | destructive, negative, over-budget |
| `sea-near` | `#122C38` | map sea centre |
| `sea-far` | `#08171E` | map sea edge |

Rules: colour appears only on **money, rates and state**. Everything else is ink and
chalk. The map keeps the vehicle colours it already gets from `TIERS`, because those are
the player's own fleet markings.

---

## 3. Type

Two system faces, no downloads (the app is offline).

- **Text:** `ui-sans-serif, system-ui, "Segoe UI", Roboto, Arial, sans-serif`
- **Figures and codes:** `ui-monospace, "Roboto Mono", "SF Mono", Menlo, Consolas, monospace`

| Step | Size | Face | Use |
| --- | --- | --- | --- |
| `fig-hero` | 30px / 1.05 | mono 700 | cash on the ticket |
| `fig` | 22px / 1.1 | mono 700 | docket rate, ledger figure |
| `title` | 17px / 1.2 | text 600 | line names, section heads |
| `body` | 15px / 1.4 | text 400 | names, descriptions |
| `body-sm` | 13px / 1.4 | text 400 | secondary prose |
| `label` | 12px / 1.2 | mono 600, +0.08em, upper | ports, codes, table labels |
| `micro` | 12px / 1.2 | mono 500, +0.04em | hints, captions |

Nothing is smaller than 12px. No text is set in an all-caps sans under 13px except the
12px mono labels, which have the tracking to stay legible.

---

## 4. Space and shape

Spacing steps: **4, 8, 12, 16, 24, 32** (`--s1` … `--s6`). Screen gutter 12, docket padding
12, gap between dockets 12, section gap 24. Tap target 44. Hairline 1px. State rule 3px.

Radius: **2px** on dockets and buttons, **0** on rules and the ticket. Corners are cut,
not rounded: paper, not software. Dividers are dotted, like a tear line.

---

## 5. Phone layout

```
┌────────────────────────────────────────────────┐
│ ⌄  28 PORTS · 4 LINES                [+ LINE]  │ 44  chart header (fold)
├────────────────────────────────────────────────┤
│                                                │
│                the chart                       │ 170 open
│   ┌ TAP A PORT ┐                        [⤢]    │  0 folded
├────────────────────────────────────────────────┤
│ NETWORK · 4 LINES                              │  scroll
│ ┌ LINE 03 ─────────────── NLRTM → USNYC ─ 02:41 │
│ │ Rotterdam ↔ Chicago                 $12.2/s │
│ │ 1,935 KM · 8 VEHICLES · 35 UNITS            │
│ │ · · · · · · · · · · · · · · · · · · · · · ·  │
│ │ 1  ROTTERDAM   Food → Chicago      $26 /u   │
│ │    dock 214 · well served     [↑] [↓] [✕]   │
│ │ 2  CHICAGO     Passengers → …      $7.6 /u  │
│ │    dock empty · steady        [↑] [↓] [✕]   │
│ │ [ ADD LORRY · $734 ] [ FILL ×5 ] [ REFIT ]  │
│ └─────────────────────────────────────────────┘
│                                                │
├────────────────────────────────────────────────┤
│ ▶ BUY BEST VEHICLE            Lorry $734       │ 56  the one action
├────────────────────────────────────────────────┤
│ $184,320                     $25.9/s           │
│ CASH                          NET / S          │ 82  waybill ticket
│ NEXT GOAL ·· RUN 10 LINES ········· +1% RATES  │
├────────────────────────────────────────────────┤
│    NETWORK        R&D        LEDGER            │ 48  bottom nav
└────────────────────────────────────────────────┘
```

- **Chart header** is the fold. One 44px chevron collapses the chart; the header, the
  counts and `+ Line` stay. The chart is the only thing that folds, and it folds by
  design, not by a button bolted on top of it.
- **The bottom rail never scrolls.** Ticket, action and tabs are fixed.
- **The ticket is paper.** One light surface in the whole game; it holds cash, rate and
  the next goal. It is the company's own waybill.
- **Tablet / desktop:** the chart moves to the left column, dockets to the right 420px,
  and the same bottom rail stays. Nothing is designed twice.

### Screens

1. **Network** — line dockets, newest first, then by rate. One dominant action: buy the
   vehicle that pays back fastest. `+ Line` in the chart header opens the line picker.
2. **R&D** — research dockets in queue order with a stamp per state. One dominant action:
   research the next item in the queue.
3. **Ledger** — a ruled ledger of figures, rivals, loans, milestones, city growth, the
   office, the float and the save. One dominant action: go public when the threshold is
   met.

### States

| State | Word on screen | Look |
| --- | --- | --- |
| can afford | price on an outlined button, full chalk | bright outline, amber figure |
| cannot afford | `NEED $420 MORE` | dim outline, disabled, no amber |
| locked | `LOCKED · NEEDS ROAD HAULAGE` | grey stamp, 55% text |
| in service | `OPEN` | cleared stamp, 3px green left rule |
| idle | `IDLE` | grey stamp |
| researched | `RESEARCHED` | cleared stamp, filled green tick box |
| in progress | `9M 26S` / fee line / float rule | thin filled rule on `rule` |

Every one of these is a word plus an ink. Nothing relies on colour alone.

---

## 6. Motion

Three moves, all cheap:

1. The chart folds: height + opacity, 160ms, `ease-out`. One property, no layout thrash on
   the scroll area because the chart has a fixed height when open.
2. A button that is pressed moves down 1px, 80ms.
3. A toast drops 6px into place and fades out, 160ms.

Nothing animates on a price change. The `prefers-reduced-motion` rule kills all three.

**Where a message goes.** A toast is a full-width banner at the top of the screen, as tall
as the chart header it covers (48 px, 56 px on a phone). It used to float above the bottom
rail, where it hid the last row of the card at the foot of the deck for a few seconds. The
chart is the one band that is never a docket, so a message sits there on every tab, with the
chart folded or open, and no docket row is ever covered. On a wide screen the banner keeps to
the chart column, because the dockets sit beside it there.

Two rules keep the banner honest. Messages **queue** and show one after another, because a
stack of banners pushed the newest down the chart; when several milestones are earned in one
tick, every one of them is read instead of only the last. The banner also **takes the tap**
itself: while it covers the fold chevron and `+ Line`, a tap does nothing rather than press a
control the player cannot see.

---

## 7. Review against the brief — what I changed

I wrote the plan above, then checked it against the brief and against "would this come out
of any game?" These are the changes, and why.

1. **Tabs and the action moved to the bottom.** My first sketch kept the tab strip at the
   top and floated the best-buy button over the list. That is generic mobile furniture, and
   it puts the only action where a thumb cannot reach. The brief asks for one thumb's reach
   and one dominant action, so tabs, action and figures all moved to the bottom rail.
2. **Three readouts in a top header became one paper ticket.** Cash, rate and goal as three
   equal boxes is a metrics strip from any app. They are now one waybill: cash at 30px, the
   rate beside it, the goal as a line of small print with a dotted leader. Same information,
   one object, and it is the company's own paperwork.
3. **Rounded cards with shadows became square dockets.** 14px radius, soft gradients and
   glow is the default of every SaaS dashboard. Dockets are 2px corners, hairlines, a dotted
   tear line and a 3px state rule. If the same screen would suit a weather app, it is wrong.
4. **10px uppercase labels were cut.** The brief sets a 12px floor; my first scale had 9.5
   and 10px micro-labels. Everything under 12px is gone, and the smallest label is 12px mono
   with tracking so it still reads as a code.
5. **Gold left the dockets.** My first pass put a gold "Add lorry" on every line, which is
   four equal-weight buttons in a list — the exact thing the brief forbids. Amber now belongs
   to the bottom-rail action and to money figures. Docket actions are chalk outlines, bright
   when affordable and dim when not.
6. **Paper appears once.** I had planned cream card faces everywhere; that is a light theme
   fighting a dark chart. Paper is now only the ticket, which is also the one place where
   the player's money is printed.
7. **A progress ring was cut.** A ring reads as a mobile app score. Progress (loan term,
   float threshold, city growth) is a 3px printed rule instead.
8. **Animation on numbers was cut.** I had planned a flash on every rate change. With four
   lines and a 100ms tick that is perpetual motion on a phone, and it explains nothing.
   Motion is now the fold, the press and the toast.

---

## 8. What this leaves out

- Diagonal textures, grain overlays: they cost frames and smear on a phone at 360px.
- Long descriptive prose on dockets: the details live in the chart hint, the dialogs and
  the Ledger.
- A settings screen: reset, export and import stay in the Ledger, where the save already
  lives.
