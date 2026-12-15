## What is new in this build

- Message banners now queue. They show one after another, so several milestones
  earned in the same tick are all shown instead of only the last one.
- A banner now takes the tap itself. A tap on the banner no longer reaches the
  fold chevron or `+ Line` underneath it.
- The screen is a freight waybill: the chart on top with its fold in the header,
  printed dockets for every line, one amber action at the bottom above the
  company's paper ticket (cash, net rate, next goal), and three tabs in thumb reach.

## Gameplay and saves

Game balance is unchanged, and existing saves load without a version bump.

## Install

Freight Baron for Android 8.0 (API 26) and newer. Install `freight-baron.apk` on
your phone and allow installing from unknown sources when asked. The app runs
entirely offline and keeps your save on the device.

Every build is signed with the project's own stable key, so a new build installs
over the old one and keeps your save.

The signing key was replaced on 2026-12-09. An app installed from a build before
that date must be uninstalled once (export your save in-game first). Builds from
then on install over each other and keep the save.
