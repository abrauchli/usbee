---
phase: 06-charging
fixed_at: 2026-12-08T00:00:00Z
review_path: .planning/phases/06-charging/06-REVIEW.md
iteration: 1
findings_in_scope: 6
fixed: 6
skipped: 0
status: all_fixed
---

# Phase 6: Code Review Fix Report

**Fixed at:** 2026-12-08
**Source review:** .planning/phases/06-charging/06-REVIEW.md
**Iteration:** 1

**Summary:**
- Findings in scope: 6 (WR-01 to WR-04, plus the requested Info items IN-03 and IN-05)
- Fixed: 6
- Skipped: 0
- Out of scope: IN-01 skipped, IN-02 deferred, IN-04 partly covered (see below)

**Where verification ran:** the main checkout at `/home/blk/projects/oss/usbee` on
`master`, edited in place with no worktree, as the orchestrator asked. After
each fix the targeted test ran, and the change was confirmed to make that
test fail without it. At the end the full suite ran
(`for t in tests/*.test.js; do gjs -m "$t" > /dev/null || exit 1; done`): 13
files, exit 0. No msgid changed: a regeneration with the exact CLAUDE.md
`xgettext` command matches the committed template apart from comments and
`POT-Creation-Date`, so `po/usbee@bitcreed.us.pot` was left alone. No CHANGELOG
entry was added, because every fix refines a Phase 6 feature that is still
under `[Unreleased]`.

## Fixed Issues

### WR-01: `on_battery_with_charger` is hidden when another device's charging warning comes first in list order

**Files modified:** `usbee@bitcreed.us/src/tile-policy.js`, `tests/device-readers.test.js`
**Commit:** 9e43a03
**Status:** fixed: requires human verification (it changes the tier order)
**Applied fix:** `deriveChargingTier` now searches the whole list for an
`on_battery_with_charger` charging warning before the generic
first-charging-warning rule. Behavior tests cover `[cable_limit, on_battery]`,
`[device_limit, cable_limit, on_battery]` and `[cable_limit]` alone.

### WR-02: `num()` in tile-policy accepts NaN, Infinity and negative wattages

**Files modified:** `usbee@bitcreed.us/src/tile-policy.js`, `tests/device-readers.test.js`
**Commit:** e2ee4ee
**Applied fix:** `num()` keeps only finite numbers of 0 or more, matching
`numberFact` in verdict-text.js. Behavior tests check that NaN, -1 and Infinity
for `requested_mw` give `watts === null` and keep the non-PD `nonPdMode`. They
also check that a negative request is not `sinkLimited`, that a NaN port sorts
after a known one, and that a charging_issue with invalid figures has null watts.

### WR-03: `charging_on_hold` prints the raw `unknown` token in its detail line

**Files modified:** `usbee@bitcreed.us/src/charging-policy.js`, `usbee@bitcreed.us/src/verdict-text.js`, `tests/charging-policy.test.js`
**Commit:** 2f6a41f
**Applied fix:** `token()` is now exported from the zero-import
charging-policy.js, and `charging_on_hold` reads `charge_behaviour` through it.
The token `unknown`, an empty string or a non-string now leaves the detail
line out. Tests run `token()` directly. A source guard checks that the
`charging_on_hold` case uses it, because verdict-text.js cannot load under
bare gjs.

### WR-04: A failed or timed-out Features read turns off every optional surface for the daemon lifetime, and nothing is logged

**Files modified:** `usbee@bitcreed.us/src/dbus-client.js`, `usbee@bitcreed.us/src/device-store.js`, `usbee@bitcreed.us/src/tile.js`, `tests/dbus-client.test.js`, `tests/charging-policy.test.js`
**Commit:** 2eb7732
**Status:** fixed: requires human verification (it adds a new async path;
the re-read on popover open was not exercised against a real Shell)
**Applied fix:**
- `_readDaemonProperty` now logs every failure except two expected errors:
  `UnknownProperty`, and `NameHasNoOwner`, which means the owner already left
  and its successor reads again. It logs `logError(e, 'USBee: <name> read
  failed')` and passes a second `transient` argument to its callback.
- A transient failure on the owner-acquired Features read sets
  `_featuresRetry`. A vanish clears it.
- The new `DBusClient.refreshFeatures(onApplied)` runs on popover open from
  tile.js. It re-reads Features from the running owner and keeps one read in
  flight at a time. A reply from an owner that has left is dropped. A reply
  that fails transiently again flags the next open.
- A non-empty result goes through the new `DeviceStore.applyFeatures`, which
  emits `changed` so the open popover repaints in place. tile.js then fetches
  the battery ports.

The test double's `call_finish` now also throws a `GLib.Error`, which is not
an `instanceof Error` in gjs. The tests cover:
- a mapped `UNKNOWN_PROPERTY` GLib.Error, and the message form;
- a timeout followed by a single re-read;
- a re-read that fails again;
- a re-read that succeeds and runs the callback;
- a departed owner.

### IN-03: The `charge_paused` detail does not check start < end, unlike the battery block

**Files modified:** `usbee@bitcreed.us/src/charging-policy.js`, `usbee@bitcreed.us/src/verdict-text.js`, `tests/charging-policy.test.js`
**Commit:** b759a67
**Applied fix:** A new zero-import `chargeThresholds(start, end)` holds the
rule: the start must be 1 or more and below the end. `batteryRowParts` and the
`charge_paused` row both use it. When the start is dropped, the row falls back
to "just under its N% limit". Behavior tests cover 75/80, 80/80, 90/80, 0/80,
a missing end, an end of 0 and invalid values. A source guard checks that
`charge_paused` uses the helper.

### IN-05: The `DeviceStore.features` getter is never read, and `setFeatures` keeps the caller's Set by reference

**Files modified:** `usbee@bitcreed.us/src/device-store.js`, `tests/charging-policy.test.js`
**Commit:** e320307
**Applied fix:** The getter had no production reader, so it is removed.
`setFeatures` now stores a copy (`new Set(features)`), and features are read
only through `hasFeature`. Source guards cover both changes.

## Not in scope

### IN-01: Sequential Version and Features reads lengthen the "Daemon not running" window

**Status:** skipped, as instructed. It changes only latency (a `GetAll` or
parallel `Get`s), and WR-04's re-read path builds on the current sequential
reads.

### IN-02: Translator comments never reach the template; the merged msgid "Battery" covers two meanings

**Status:** deferred. CLAUDE.md fixes the exact `xgettext` command and says
not to improvise it, so adding `--add-comments=Translators:` is a decision for
the project owner. The change would go in CLAUDE.md's **Regenerating the
translation template** section and in any CI copy of that command. Splitting
the PDO kind "Battery" into its own msgid (`C_('pdo kind', 'Battery')`) can go
with it.

### IN-04: The tile and notification strings have no behavioral test

**Status:** partly covered. The WR-01 fix adds the two-warning ordering test
the finding asked for. The WR-03 and IN-03 fixes move their decisions into
zero-import helpers that run under test. The rest of the finding is skipped:
moving the token-to-msgid choice of `verdictNotificationText`,
`chargingRowText`, `batteryStateLabel` and `nonPdModeLabel` out of their
modules, or injecting a stub `_` so verdict-text.js loads under bare gjs, is
a refactor and not a small extension of the tests.

---

_Fixed: 2026-12-08_
_Fixer: Claude (gsd-code-fixer)_
_Iteration: 1_
