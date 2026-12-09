---
phase: 07-new-entry-kinds
plan: 02
subsystem: notifications
tags: [gjs, dbus, renumber, coalescer, display, thunderbolt, signal-registry]

requires:
  - phase: 05-migration-core
    provides: DevicesChanged event layer, store.moveIds, notifier.onDevicesReconnected, SignalRegistry.addTimeout
provides:
  - "src/renumber-coalescer.js: zero-import RenumberCoalescer (offer/clear) with an injected scheduler"
  - "notify-policy.js: RENUMBER_HOLD_MS (1500), RENUMBER_CATEGORIES, identityKey"
  - "dbus-client.js: _schedule (the one GLib timeout, registry-tracked), _rootIdentity, _coalescer wiring in _onDevicesChanged/_toastAdded/_onVanished"
  - "tests/renumber-coalescer.test.js (bare gjs, CI glob)"
affects: [07-04]

actuals:
  tokens: 11800
  tasks: 2
  commits: 3
plan_head_before: ed1dd109402f3754a7de2b124b619b09f45ad856
plan_head_after: dd314652a6cfb16292bb5c78fd019fb129fb315e

tech-stack:
  added: []
  patterns:
    - "Hold-and-pair state machine in a zero-import module, the clock injected; dbus-client supplies a GLib timeout registered with the SignalRegistry"
    - "A late-bound arrow (schedule: (ms, fn) => this._schedule(ms, fn)) as the timer test seam, like _constructProxy"

key-files:
  created:
    - usbee@bitcreed.us/src/renumber-coalescer.js
    - tests/renumber-coalescer.test.js
  modified:
    - usbee@bitcreed.us/src/notify-policy.js
    - usbee@bitcreed.us/src/dbus-client.js
    - tests/dbus-client.test.js
    - tests/notify-policy.test.js
    - tests/daemon-status.test.js

key-decisions:
  - "Identity key (D-16, ruling 4): display = category + display.pnp_id + headline; thunderbolt_device/peer = category + identity.vendor_id + (identity.product, else headline); two non-empty trimmed parts besides the category or null; NUL-joined; never the id or topology.tb_route (inferred)"
  - "onEntriesRemoved stays immediate on every removed, held or not; open notifications move through onDevicesReconnected (inferred)"
  - "A removed root the pre-refetch store no longer holds yields a null key and an immediate toast (inferred)"
  - "Only notable events with at least one well-formed member are offered, the same condition under which a toast exists (inferred)"
  - "A same-kind re-offer under one key flushes the older held toast first: two unplugs are two toasts (inferred)"
  - "Only the group root is paired; members beyond the root are not moved (RESEARCH A5, accepted)"

patterns-established:
  - "The single GLib timeout of dbus-client.js lives in _schedule; a source guard pins it there with the registry call"

requirements-completed: [KIND-02]

coverage:
  - id: D1
    description: "A notable display/Thunderbolt removed followed within the hold by a same-identity added raises no toast and moves per-id state (store.moveIds, notifier.onDevicesReconnected)"
    requirement: KIND-02
    verification:
      - kind: unit
        ref: "tests/dbus-client.test.js# a renumbered display: no toast, per-id state moves (KIND-02, D-15)"
        status: pass
      - kind: unit
        ref: "tests/dbus-client.test.js# a Thunderbolt dock renumbering pairs on vendor and product (KIND-02)"
        status: pass
    human_judgment: true
    rationale: "A live renumber needs a Thunderbolt dock or a monitor replug on hardware; UAT."
  - id: D2
    description: "The pair is recognized in either order, including added before removed and within one signal batch"
    requirement: KIND-02
    verification:
      - kind: unit
        ref: "tests/dbus-client.test.js# an added that lands before its removed pairs the same way (D-15)"
        status: pass
      - kind: unit
        ref: "tests/renumber-coalescer.test.js# added then removed: the same move direction, removed id first"
        status: pass
    human_judgment: false
  - id: D3
    description: "An unpaired held toast fires unchanged at expiry; a key with fewer than two identity parts toasts at once"
    requirement: KIND-02
    verification:
      - kind: unit
        ref: "tests/dbus-client.test.js# an unpaired display unplug toasts when the hold expires (D-15)"
        status: pass
      - kind: unit
        ref: "tests/notify-policy.test.js# notify-policy — renumber identity key (KIND-02, D-16)"
        status: pass
    human_judgment: false
  - id: D4
    description: "USB device, hub and Type-C port events are never held or paired by usbee"
    requirement: KIND-02
    verification:
      - kind: unit
        ref: "tests/dbus-client.test.js# USB removed and added toast directly, never held (D-17)"
        status: pass
    human_judgment: false
  - id: D5
    description: "A vanish cancels every held toast and timer; the only timeout is registered with the SignalRegistry"
    requirement: KIND-02
    verification:
      - kind: unit
        ref: "tests/dbus-client.test.js# a vanish cancels a held toast; its timer never toasts (D-15)"
        status: pass
      - kind: other
        ref: "tests/dbus-client.test.js# dbus-client.js structure: the old event path is gone"
        status: pass
    human_judgment: false

duration: 6min
completed: 2026-12-09
status: complete
---

# Phase 7 Plan 02: Renumber coalescing for displays and Thunderbolt Summary

**A display or Thunderbolt entry that re-enumerates under a new `drm:` / `tb:` id no longer raises an unplug toast plus a plug toast. usbee holds those toasts for 1500 ms and pairs a removed with an added that carries the same identity key (PnP id and EDID name, or vendor and product). It then drops both toasts and moves mutes and open notifications to the new id. USB pairing stays the daemon's job.**

## Performance

- **Duration:** 6 min
- **Started:** 2026-12-09T03:01:33Z
- **Completed:** 2026-12-09T03:07:07Z
- **Tasks:** 2
- **Files modified:** 7 (2 created)

## Accomplishments
- `notify-policy.js`, which still imports nothing, now holds `RENUMBER_HOLD_MS = 1500`, a frozen `RENUMBER_CATEGORIES` set and `identityKey(entry)`.
- New zero-import `src/renumber-coalescer.js` with `RenumberCoalescer`, which provides `offer(kind, key, {rootId, pairs, info})` and `clear()`. Held events sit in one Map keyed by kind and key, and the scheduler is injected.
- `dbus-client.js`:
  - `_schedule(ms, fn)` is the file's only `GLib.timeout_add`. It is registered through `this._registry.addTimeout`, the callback drops its own registry record before running, and a guard flag prevents a double remove when cancelling.
  - `_rootIdentity` reads the pre-refetch entry for `removed` and the post-refetch entry for `added`.
  - `_onVanished` calls `_coalescer.clear()`.
- Tests: a new fake-clock coalescer suite (32 checks), 28 identity-key checks in notify-policy, and 41 new dbus-client checks covering the tracer path and the edge cases.

## Task Commits

1. **Task 1: Hold, pair and move one renumbered display (tracer)**: `df59b07` (test, RED), `565a653` (feat, GREEN). Tracer gate in auto mode: the verify re-run passed, so Task 2 went ahead.
2. **Task 2: Coalescer, identity-key and dbus-client edge-case tests**: `dd31465` (test)

## Files Created/Modified
- `usbee@bitcreed.us/src/renumber-coalescer.js`: hold-and-pair state machine (new)
- `usbee@bitcreed.us/src/notify-policy.js`: hold constant, categories, `identityKey`
- `usbee@bitcreed.us/src/dbus-client.js`: imports, `_coalescer`, `_schedule`, `_rootIdentity`, offer calls, clear on vanish
- `tests/renumber-coalescer.test.js`: fake-clock unit suite (new)
- `tests/notify-policy.test.js`: identity-key section
- `tests/dbus-client.test.js`: fake scheduler, display fixtures, the timeout guard narrowed to `_schedule`, behavior and edge cases
- `tests/daemon-status.test.js`: import allowlist extended (see Deviations)

## Decisions Made
The plan objective's inferred decisions were applied as written (see `key-decisions`). Additional inferred choices:
- The coalescer offers only when the root's category is in `RENUMBER_CATEGORIES`. Every other root keeps the direct `onDeviceChange` call, so a USB event never even reaches the coalescer (D-17), although a null key would also toast at once.
- `stop()` does not call `_coalescer.clear()`. `disable()` disposes the registry first, which already removes every pending source, and a later `GLib.Source.remove` on those ids would log GLib-CRITICAL. A post-disable `_toastAdded` bails on `_proxy === null`, so no new timeout is scheduled after dispose.
- Identity parts are trimmed before they are compared, so " DEL" and "DEL" pair. A non-string part counts as missing.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] daemon-status import allowlist rejected the new imports**
- **Found during:** Task 1 (GREEN verify, `gjs -m tests/daemon-status.test.js`)
- **Issue:** `tests/daemon-status.test.js` allowlists the modules `dbus-client.js` may import (`./daemon-status.js`, `./wire-unpack.js`). The two new zero-import modules failed the "imports are all gi:// or zero-import modules" check.
- **Fix:** Added `./notify-policy.js` and `./renumber-coalescer.js` to the allowlist. Also added a check that `renumber-coalescer.js` really has no import specifier, mirroring the existing `wire-unpack.js` check. notify-policy's own no-import check already existed.
- **Files modified:** tests/daemon-status.test.js (not in the plan's file list)
- **Commit:** 565a653

**2. [Process] Commits on `master`**
- As in 07-01: the orchestrator's `<sequential_execution>` block pins `master` and `git.branching_strategy` is `none`. Nothing was pushed.

**Total deviations:** 1 auto-fixed blocking issue, 1 process note. **Impact:** none on scope.

## Test Results (full suite, `gjs -m tests/<file>.test.js`, ok counts read through `rtk bypass`)

| Suite | ok | FAIL |
|---|---|---|
| charging-policy | 214 | 0 |
| daemon-status | 160 | 0 |
| dbus-client | 260 | 0 |
| device-readers | 118 | 0 |
| entry-kinds | 100 | 0 |
| forward-compat | 217 | 0 |
| interface-sweep | 52 | 0 |
| link-verdict | 297 | 0 |
| notify-policy | 157 | 0 |
| property-policy | 163 | 0 |
| renumber-coalescer | 32 | 0 |
| service-probe | 88 | 0 |
| store-mutations | 48 | 0 |
| verdict-mutes | 63 | 0 |
| wire-unpack | 46 | 0 |

All 15 suites exit 0 (2015 checks; 1911 before this plan). A mutation check confirmed the vanish test bites: with the `_coalescer.clear()` call removed, two assertions fail. The file was restored with `git checkout --` on that one path.

## Issues Encountered
None.

## User Setup Required
None.

## Notes for UAT / Plan 07-04
- A live renumber needs hardware: a Thunderbolt dock re-enumerating, or a monitor replugged so its `drm:` connector id changes. The private-bus check in 07-04 can only drive synthetic `DevicesChanged` pairs.
- RESEARCH Pitfall 7 is accepted as is. A `VerdictChanged` for the new id can arrive before the mute moves, but at usbeehive 0.13.0 no display or Thunderbolt verdict is a warning, so nothing notifies.

## Next Phase Readiness
07-04 can use `identityKey` and `RENUMBER_HOLD_MS` for its live check and close-out. No gettext strings were added, so this plan needs no `.pot` regeneration.

## Self-Check: PASSED
