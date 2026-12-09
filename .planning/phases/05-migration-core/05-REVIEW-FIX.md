---
phase: 05-migration-core
fixed_at: 2026-12-08T18:15:00-06:00
review_path: /home/blk/projects/oss/usbee/.planning/phases/05-migration-core/05-REVIEW.md
iteration: 1
findings_in_scope: 8
fixed: 8
skipped: 0
status: all_fixed
---

# Phase 05: Code Review Fix Report

**Fixed at:** 2026-12-08T18:15:00-06:00
**Source review:** /home/blk/projects/oss/usbee/.planning/phases/05-migration-core/05-REVIEW.md
**Iteration:** 1

**Summary:**
- Findings in scope: 8 (CR-01, CR-02, WR-01 to WR-06; scope `critical_warning`)
- Fixed: 8
- Skipped: 0
- Out of scope, left in REVIEW.md: WR-07 and WR-08 (necessity findings, excluded from `critical_warning`), IN-01 to IN-05 (Info)

## Verification

The fixes were edited, committed and tested in the **main checkout** on `master`. No worktree was used, because the orchestrator asked for the main tree. Every per-fix check and the final full suite ran there, so the numbers below can be reproduced from the current tree.

- Full suite: `for t in tests/*.test.js; do gjs -m "$t"; done`. All 12 files exit 0, with 1403 `ok` assertions and 0 failures.
- Each regression test was also run against the unfixed source, by reverting the source file temporarily. CR-01 had 11 failures, CR-02 had 6 and WR-05 had 3. All pass with the fixes.
- Modules that bare gjs cannot load (`notifier.js`, `popover.js`, `label-table.js`, `verdict-text.js`) were syntax-checked with `node --input-type=module --check`. Their wiring is covered by source-level guards in the suites.
- `shexli` was not run locally.

## Fixed Issues

### CR-01: Version-gate failure leaves the proxy without signals or an owner handler, so a daemon upgrade never recovers

**Files modified:** `usbee@bitcreed.us/src/dbus-client.js`, `tests/dbus-client.test.js`
**Commit:** 062d6bf
**Status:** fixed: requires human verification (lifecycle and state logic)
**Applied fix:**
- The proxy callback now connects `notify::g-name-owner` and subscribes both signals before `_applyVersionGate()`.
- `_onVerdictChanged` and `_onDevicesChanged` return early unless `store.daemonRunning`.
- `_onProxyOwnerAcquired` now acts only from `STOPPED`. It reads `Version` from the new unique owner with an async `org.freedesktop.DBus.Properties.Get` (`_readDaemonVersion`) and sends the result through `_applyVersionGate(version)`. Only then does it call the new `_markRunning()`.
- Only one read runs per owner, so a coincident watch-appeared and owner-notify pair produces one gate decision. A reply that arrives after its owner changed is dropped, so a departed instance can't park the store in `OUT_OF_DATE`.
- Test doubles without a connection get the cached property synchronously.
- Five existing tests had proxy doubles with no `Version`. They now carry `'0.13.0'`, because every owner is gated.
- New tests: out-of-date then upgraded (recovers, one ready, one snapshot, live signals), a restart into a too-old daemon (rejected once), and the async read path (goes to the new owner, ignores the stale cached value, drops the reply for a departed owner).

### CR-02: Warning notifications for removed entries are never dismissed

**Files modified:** `usbee@bitcreed.us/src/dbus-client.js`, `usbee@bitcreed.us/src/notifier.js`, `usbee@bitcreed.us/src/notify-policy.js`, `tests/dbus-client.test.js`, `tests/notify-policy.test.js`, `tests/wire-unpack.test.js`
**Commit:** 35d2455
**Status:** fixed: requires human verification (notification lifecycle, Shell-only code)
**Applied fix:**
- Every `removed` `DevicesChanged`, notable or not, now calls `notifier.onEntriesRemoved(ids)`. That method destroys each notification whose subject id was removed.
- For the fault-on-partner-detach case, every applied ListDevices snapshot calls `notifier.onDevicesSnapshot(store.devices)`. It dismisses any notification whose `(id, family)` warning the snapshot no longer carries. The decision is `snapshotKeepsVerdictNotification` in the zero-import `notify-policy.js`, so bare gjs can test it.
- A failed or stale snapshot does not reconcile.
- The `wire-unpack.test.js` notifier double gained `onDevicesSnapshot`.

### WR-01: A failed refetch is never retried for the rest of its generation

**Files modified:** `usbee@bitcreed.us/src/dbus-client.js`, `tests/dbus-client.test.js`
**Commit:** b89efd9
**Status:** fixed: requires human verification (state logic)
**Applied fix:**
- `_snapshotImmediate` now resolves `true` when the reply is written, `false` on a non-stale failure, and `undefined` when there is no proxy or the reply is stale.
- `_onDevicesChanged` rolls `_heldGeneration` back to its previous value on `false`, but only while no newer claim has replaced it.
- New test: the generation is rolled back, the next event of the same generation retries, and a failure under a newer claim leaves that newer claim alone.

### WR-02: Every USB device renders "Capability: false" under technical details

**Files modified:** `usbee@bitcreed.us/src/property-policy.js`, `usbee@bitcreed.us/src/popover.js`, `usbee@bitcreed.us/src/label-table.js`, `tests/property-policy.test.js`
**Commit:** 7cc5bfb
**Status:** fixed
**Applied fix:**
- Added `TRUE_ONLY_KEYS` (`link.bos_suppressed`) and `shouldRenderPropertyValue(key, value)` to the zero-import `property-policy.js`.
- `buildPropertyLoop` now filters on it, so the row renders only for `true`.
- Corrected the `label-table.js` comment.
- New tests: a `false` value, a non-boolean value and an absent value render no row, and `true` renders it. A source guard pins the popover filter.

### WR-03: The `companion_missing` sentence gives a remedy, breaking the facts-only rule

**Files modified:** `usbee@bitcreed.us/src/verdict-text.js`, `po/usbee@bitcreed.us.pot`
**Commit:** 8ce78b6
**Status:** fixed
**Applied fix:**
- New msgid: "The SuperSpeed half of the hub above did not connect; only its USB 2 half is linked".
- Regenerated `po/usbee@bitcreed.us.pot` with the exact command in CLAUDE.md. The diff shows only this msgid, `POT-Creation-Date` and line references.

### WR-04: Device-change toasts are not marked transient

**Files modified:** `usbee@bitcreed.us/src/notifier.js`, `tests/notify-policy.test.js`
**Commit:** 8785b3a
**Status:** fixed
**Applied fix:**
- Added `isTransient: true` to the `onDeviceChange` notification.
- A source guard asserts it.

### WR-05: `moveIdsIn` drops chained or swapped id moves

**Files modified:** `usbee@bitcreed.us/src/store-mutations.js`, `tests/store-mutations.test.js`
**Commit:** 5d95d33
**Status:** fixed: requires human verification (algorithm change)
**Applied fix:**
- Moves are collected first, and the first move of an id wins, the same rule `withMovedVerdictMuteIds` uses. They are then settled against the original list.
- Blocked moves are dropped one at a time until none is blocked. A move is blocked when its target is held by an entry that isn't moving, or was claimed by an earlier move. Each dropped entry keeps its id and can block another move.
- This goes beyond the reviewer's sketch, which could land a move onto the id of an entry whose own move was blocked.
- New tests: a chain in both orders, a swap, a three-way rotation, a blocked move that blocks another, two moves onto one id, and a repeated previous id.

### WR-06: CI jobs have no `timeout-minutes` and no `permissions` block

**Files modified:** `.github/workflows/ci.yml`
**Commit:** 2d378bd
**Status:** fixed
**Applied fix:**
- Added a top-level `permissions: contents: read` and `timeout-minutes: 10` on both jobs.
- The YAML was checked with `yaml.safe_load`.

## Notes

- After WR-04 the `.pot` line reference for `_('USBee')` in `notifier.js` is 3 lines off. No string changed, so the template was not regenerated again, as CLAUDE.md asks. The next string change will refresh it.

---

_Fixed: 2026-12-08T18:15:00-06:00_
_Fixer: Claude (gsd-code-fixer)_
_Iteration: 1_
