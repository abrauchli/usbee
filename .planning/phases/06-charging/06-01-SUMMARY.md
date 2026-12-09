---
phase: 06-charging
plan: 01
subsystem: dbus-client, popover
tags: [gjs, dbus, features-gate, battery, gettext]

requires:
  - phase: 05-migration-core
    provides: Devices6 client (owner-scoped Version gate, _refreshEntry, store.replaceDevice in-place repaint)
provides:
  - "Features property declared in dbus-iface.xml and IFACE_XML (byte-equal)"
  - "featureSet() normalizer in wire-unpack.js"
  - "DeviceStore.setFeatures / hasFeature(name): the read-side gate Phases 7-8 reuse"
  - "zero-import src/charging-policy.js with batteryRowParts and batteryPortIds"
  - "popover battery block on Type-C ports, gated on Features"
  - "DBusClient.refreshEntries(ids), called by tile.js on popover open"
affects: [06-02, phase-07, phase-08]

actuals:
  tokens: 15263
  tasks: 3
  commits: 5
plan_head_before: 6275ada09ac16377c905b0a08a8014a8c24b4739
plan_head_after: 76ea35f5bfabc8022962e4bf97e85662c64a2d8a

tech-stack:
  added: []
  patterns:
    - "Optional surfaces are gated on store.hasFeature(name), read once per daemon instance, never on Version"
    - "Owner-change property reads go to the owner that passed the Version gate (_readDaemonProperty), chained after the gate"
    - "Token and number decisions live in a zero-import policy module; gettext modules only map them to strings"

key-files:
  created:
    - usbee@bitcreed.us/src/charging-policy.js
    - tests/charging-policy.test.js
  modified:
    - usbee@bitcreed.us/dbus-iface.xml
    - usbee@bitcreed.us/src/dbus-client.js
    - usbee@bitcreed.us/src/wire-unpack.js
    - usbee@bitcreed.us/src/device-store.js
    - usbee@bitcreed.us/src/property-policy.js
    - usbee@bitcreed.us/src/label-table.js
    - usbee@bitcreed.us/src/popover.js
    - usbee@bitcreed.us/src/tile.js
    - tests/dbus-client.test.js

key-decisions:
  - "[inferred] The battery block shows on every typec_port carrying a battery section while Features lists battery, empty ports included; hide-empty-ports already covers users who want less repetition"
  - "[inferred] featureSet lives in wire-unpack.js (the unpack boundary, bare-gjs testable); Phases 7-8 consume store.hasFeature(name)"
  - "[inferred] On an owner change, Features is read from the same owner that passed the Version gate, chained after it; first construction uses the proxy cache the async constructor just loaded"
  - "[inferred] The popover-open GetDevice refresh is included: one public client method plus one call, bounded by the battery-carrying Type-C entries"
  - "[inferred] Battery status, charge behavior or charge type of 'unknown', and a start threshold of 0 (thinkpad_acpi firmware default), are omitted like absent keys; a start threshold at or above the end threshold is omitted as inconsistent"

patterns-established:
  - "Features gate: store.hasFeature(name) in buildRenderContext as ctx.<feature>, also in rowFingerprint so rows repaint when the gate changes"

requirements-completed: [CHG-01]

coverage:
  - id: D1
    description: "Features read once per daemon instance into store.hasFeature: before the first snapshot on first construction, from the gate-passing owner after an owner change, cleared on vanish, garbage gives an empty set"
    requirement: CHG-01
    verification:
      - kind: unit
        ref: "tests/dbus-client.test.js#Features gate (CHG-01)"
        status: pass
      - kind: unit
        ref: "tests/dbus-client.test.js#featureSet normalizes the Features list"
        status: pass
      - kind: unit
        ref: "tests/forward-compat.test.js#IFACE_XML literal is byte-equal to dbus-iface.xml"
        status: pass
    human_judgment: false
  - id: D2
    description: "Battery block decisions (gate, BAT0 fixture, thresholds, ranges, tokens) and battery.* keys dedicated, never a raw row"
    requirement: CHG-01
    verification:
      - kind: unit
        ref: "tests/charging-policy.test.js#batteryRowParts"
        status: pass
      - kind: unit
        ref: "tests/charging-policy.test.js#the battery keys are dedicated (never a raw row)"
        status: pass
      - kind: unit
        ref: "tests/property-policy.test.js#property-policy and label-table stay in step"
        status: pass
    human_judgment: false
  - id: D3
    description: "Popover-open refresh: one async GetDevice per battery-carrying Type-C entry, nothing when not RUNNING, replies replace the entry"
    requirement: CHG-01
    verification:
      - kind: unit
        ref: "tests/dbus-client.test.js#refreshEntries (CHG-01 freshness)"
        status: pass
      - kind: unit
        ref: "tests/charging-policy.test.js#batteryPortIds: the entries refreshed on popover open"
        status: pass
    human_judgment: false
  - id: D4
    description: "The battery rows render correctly on real laptop hardware after a Shell restart (wording, layout, freshness on open)"
    requirement: CHG-01
    verification: []
    human_judgment: true
    rationale: "popover.js and tile.js import gnome-shell resources and cannot run under bare gjs; the rendered St rows need a Shell restart on a laptop with a battery and Type-C ports, which the executor never does to the user's Shell"

duration: 7min
completed: 2026-12-08
status: complete
---

# Phase 6 Plan 01: Features gate and battery block Summary

**The daemon's `Features` list now reaches the store as `hasFeature(name)` before the first snapshot. It drives a battery block on Type-C ports: summary, thresholds, behavior, charge type and AC power. A GetDevice refresh on popover open keeps the capacity current without polling.**

## Performance

- **Duration:** 7 min
- **Started:** 2026-12-08 (plan ledger base 6275ada)
- **Completed:** 2026-12-08
- **Tasks:** 3 of 3
- **Files modified:** 11 (2 created, 9 modified)

## Accomplishments

- `Features` (`as`, const) is declared in both XML copies. It is read from the proxy cache on first construction, and after an owner change from the owner that passed the Version gate (`_readDaemonProperty`). It is normalized by `featureSet`, stored before `setDaemonRunning(true)`, and cleared on vanish. The coincident watch-appeared plus owner-notify pair still gives one Version read, one Features read, one snapshot and one `ready`.
- New zero-import `src/charging-policy.js`. `batteryRowParts` makes every presence, type and range decision for the eight `battery.*` keys. `batteryPortIds` picks the entries whose figures go stale.
- The popover's `buildBatteryBlock` renders, for example, "Battery: 80%, not charging (BAT0)", "Charge thresholds: stops at 80%", "Charge type: standard" and "AC power: connected". Every value goes through `buildPropertyRow` (`.text` only), and each row shows only when its part is present. The eight `battery.*` keys are dedicated, so no raw row appears with the feature on or off.
- `DBusClient.refreshEntries(ids)` plus the tile's popover-open call. Replies land through `store.replaceDevice` and repaint in place. No timer.

## Task Commits

1. **Task 1: Features from the daemon to the store (tracer)**: `d0b252d` (feat)
2. **Task 2: Battery block gated on Features**: `e631537` (test, RED), `48c36f0` (feat, GREEN)
3. **Task 3: GetDevice refresh on popover open**: `3764926` (test, RED), `76ea35f` (feat, GREEN)

## Full-suite run (end of plan)

`sh -c 'for t in tests/*.test.js; do gjs -m "$t" > /dev/null || exit 1; done'` exits 0. Per-file counts, read raw through `rtk bypass`:

| Suite | ok | FAIL |
|-------|----|------|
| charging-policy (new) | 111 | 0 |
| daemon-status | 159 | 0 |
| dbus-client | 208 (baseline 176) | 0 |
| device-readers | 57 | 0 |
| forward-compat | 217 | 0 |
| interface-sweep | 48 | 0 |
| link-verdict | 293 | 0 |
| notify-policy | 109 | 0 |
| property-policy | 101 | 0 |
| service-probe | 88 | 0 |
| store-mutations | 48 | 0 |
| verdict-mutes | 63 | 0 |
| wire-unpack | 46 | 0 |

Acceptance greps for all three tasks pass, including the `/sys/` guard (0 files).

## Decisions Made

These are the inferred decisions from the plan objective, carried as written. All are reversible:
- Empty ports show the battery block too (CONTEXT names exactly two conditions; `hide-empty-ports` covers less repetition).
- `featureSet` lives in `wire-unpack.js`; Phases 7-8 call `store.hasFeature(name)`.
- On an owner change, Features is read from the same owner after its Version passes (the CR-01 precedent). First construction uses the freshly loaded proxy cache.
- The popover-open refresh is included (RESEARCH Pitfall 6).
- `unknown` status, behavior and type, a start threshold of 0, and a start threshold at or above the end threshold are all omitted.

Also decided during execution:
- In `_onProxyOwnerAcquired`, the in-flight owner marker is released on every early return of the Version callback (stale owner, store left STOPPED, gate failed), not only on the gate-fail return. A marker left behind for a departed owner was harmless, because unique names are never reused, but the release keeps the field honest.
- A battery section whose every value is invalid still counts for `batteryPortIds`. The section's presence marks a port whose facts can go stale; a later refresh may bring valid values.

## Deviations from Plan

None in scope. Two process notes:
- **Protected-branch guard.** The executor's Step 0 query reports `master` as protected. The orchestrator dispatched this plan sequentially onto the main working tree (`branching_strategy: none`), and Phase 5's sequential plans (05-06, 05-07) committed on `master`, so the task commits follow that precedent. No config was changed.
- **TDD tasks** (2 and 3) each have a RED `test(06-01)` commit and a GREEN `feat(06-01)` commit, per the TDD reference. That makes 5 commits for 3 tasks.

## Issues Encountered

None. `tests/wire-unpack.test.js` has a store double without `setFeatures` (RESEARCH Pitfall 5 names it). Its client path calls only `_snapshotImmediate`, never `_markRunning`, so it needed no change and still passes.

## Human UAT (not a plan task)

- After a Shell restart, on a laptop with a battery and Type-C ports running usbeehive 0.13.0 or later: open the popover and expand a Type-C port. Check that the Battery row reads like "80%, not charging (BAT0)", that the threshold, charge type and AC power rows appear only for keys the daemon sends, and that the capacity is current on each open. The executor never restarts the user's Shell or usbeehived.

## Next Phase Readiness

Ready for 06-02 (charging codes, contract trust, non-PD power rows). It extends `charging-policy.js` and `tests/charging-policy.test.js`, and regenerates the `.pot` once for the phase. This plan deliberately left the `.pot` alone.

## Self-Check: PASSED

- The created files exist: `src/charging-policy.js`, `tests/charging-policy.test.js`, this SUMMARY.
- All five commits (`d0b252d`, `e631537`, `48c36f0`, `3764926`, `76ea35f`) are ancestors of HEAD.
- The full suite exits 0, and every task's acceptance greps pass.
