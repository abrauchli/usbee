---
phase: 05-migration-core
plan: 02
subsystem: dbus-events
tags: [gjs, dbus, devices6, tile, notifications]

requires:
  - phase: 05-01
    provides: src/wire-unpack.js (unpackDict, unpackDeviceEntry, verdictOf, hasWarningVerdict), Devices6 IFACE_XML
provides:
  - src/tile-policy.js deriveChargingTier (Tier 0/1 token decisions, bare-gjs)
  - src/store-mutations.js applyVerdictTo / moveIdsIn / replaceDeviceIn (bare-gjs)
  - DeviceStore.applyVerdict / moveIds / replaceDevice (new objects per change)
  - DBusClient VerdictChanged + DevicesChanged event path, generation-gated refetch, GetDevice refresh
  - notifier contract calls onVerdictChanged / onDeviceChange / onDevicesReconnected (implemented by 05-05)
affects: [05-05, 05-06]

actuals:
  tokens: 29100
  tasks: 3
  commits: 3
plan_head_before: 3f396adeb1c0828cf6a854d97b724061b09b2ef0
plan_head_after: b848b5a65ca6653fae1b74d6a295249a7c2ed15c

tech-stack:
  added: []
  patterns:
    - "Token decisions live in zero-gettext modules (tile-policy.js, store-mutations.js) that bare gjs can load; device-store.js only maps tokens to gettext strings"
    - "DBusClient._constructProxy is the single test seam: tests run the real _onAppeared against a proxy double"
    - "_snapshotSeq guards every async reply (ListDevices and GetDevice); a vanish bumps it too"

key-files:
  created:
    - usbee@bitcreed.us/src/tile-policy.js
    - usbee@bitcreed.us/src/store-mutations.js
    - tests/device-readers.test.js
    - tests/store-mutations.test.js
  modified:
    - usbee@bitcreed.us/src/device-store.js
    - usbee@bitcreed.us/src/device-icon.js
    - usbee@bitcreed.us/src/dbus-client.js
    - tests/dbus-client.test.js
    - tests/forward-compat.test.js
    - tests/daemon-status.test.js

key-decisions:
  - "Store list logic split into bare-gjs src/store-mutations.js so applyVerdict/moveIds/replaceDevice are unit-tested for real; DeviceStore delegates (inferred, not in the plan's file list)"
  - "_onVanished bumps _snapshotSeq and a _lifecycle counter: the proxy is reused across restarts (D-07) and never nulled on vanish, so a proxy-null check alone could not drop a late reply or an added toast"
  - "A notable added/removed event with no well-formed member is not toasted (nothing to title it with)"
  - "DBusClient gained a _constructProxy seam so the real _onAppeared runs under bare gjs"

patterns-established:
  - "dbus-client.js may import gi:// plus zero-import modules (daemon-status.js, wire-unpack.js); daemon-status.test.js enforces it"

requirements-completed: [MIG-03, MIG-08, MIG-09, MIG-11]

coverage:
  - id: D1
    description: "Tile tiers read typed power.*, typec.* and the charging / data_rate verdicts; a missing key is null watts (em-dash), never 0 W"
    requirement: MIG-03
    verification:
      - kind: unit
        ref: "tests/device-readers.test.js#charging warning gives charging_issue"
        status: pass
      - kind: unit
        ref: "tests/device-readers.test.js#active typec_port gives power"
        status: pass
      - kind: unit
        ref: "tests/forward-compat.test.js#device-store.js has a Tier-0 issue tier"
        status: pass
    human_judgment: false
  - id: D2
    description: "Icons come from identity.device_class tokens; a typec_port keeps the removable-media icon"
    requirement: MIG-03
    verification:
      - kind: unit
        ref: "tests/device-readers.test.js#iconForDevice"
        status: pass
    human_judgment: false
  - id: D3
    description: "VerdictChanged applies in place and reaches the notifier once with no ListDevices; GetDevice refreshes the entry"
    requirement: MIG-09
    verification:
      - kind: unit
        ref: "tests/dbus-client.test.js#VerdictChanged applies in place and reaches the notifier once"
        status: pass
      - kind: unit
        ref: "tests/dbus-client.test.js#VerdictChanged refreshes the entry through GetDevice"
        status: pass
      - kind: unit
        ref: "tests/store-mutations.test.js#applyVerdictTo — raised and updated replace the family"
        status: pass
    human_judgment: false
  - id: D4
    description: "Refetch only on a newer generation, reset on appearance, cached Generation never read, out-of-order replies dropped"
    requirement: MIG-09
    verification:
      - kind: unit
        ref: "tests/dbus-client.test.js#DevicesChanged refetches only on a newer generation"
        status: pass
      - kind: unit
        ref: "tests/dbus-client.test.js#overlapping snapshots: only the newer reply applies"
        status: pass
    human_judgment: false
  - id: D5
    description: "Notable added/removed reach the notifier once with members; reconnected moves ids; restart replays nothing"
    requirement: MIG-08
    verification:
      - kind: unit
        ref: "tests/dbus-client.test.js#DevicesChanged removed: one toast, root classified before the refetch"
        status: pass
      - kind: unit
        ref: "tests/dbus-client.test.js#DevicesChanged reconnected moves ids, never toasts"
        status: pass
      - kind: unit
        ref: "tests/dbus-client.test.js#a daemon restart replays nothing"
        status: pass
    human_judgment: false

duration: 7min
completed: 2026-12-08
status: complete
---

# Phase 05 Plan 02: Devices6 readers and event layer Summary

**The tile tiers, `hasIssue` and the device icons now read Devices6 typed sections and tokens through a bare-gjs `tile-policy.js`. `DBusClient` listens to `VerdictChanged` and `DevicesChanged` only. It applies verdicts in place, refetches once per newer generation, moves ids on `reconnected` and refreshes entries with `GetDevice`. Notable plug events reach the notifier as one call per event.**

## Performance

- **Duration:** about 7 min
- **Tasks:** 3 of 3
- **Files:** 10 (4 created, 6 modified)

## Accomplishments

- `deriveChargingTier(devices)` returns `charging_issue`, `slow_link`, `power` or null. It covers verdict severities, category/status/role tokens, which power key to read, `sinkLimited`, and ranking (watts descending with null last, then `typec.port_number` with absent last). Every numeric read checks `typeof === 'number'`.
- `deriveTileText` maps those tokens to the existing gettext strings, so there are no new msgids. A null wattage renders as the em-dash through `formatWatts`.
- `hasIssue` is now `hasWarningVerdict(device) || hasLinkIssue(device)`.
- `DEVICE_CLASS_ICON` is re-keyed to the 19 table 4.3 tokens. `iconForDevice` reads `sections.identity.device_class`, and the `typec_port` shortcut is kept.
- `DBusClient` changes:
  - The seven old subscriptions, `kindOf`, the 150 ms debounce and both appearance-hook calls are gone.
  - `_heldGeneration` is reset to 0 on both appearance paths and on vanish.
  - `_snapshotSeq` drops stale ListDevices and GetDevice replies.
  - `_recentHeadlines` is capped at 64.
  - A removed root is read before the refetch, an added root after it. `reconnected` maps `previous_ids` parallel to members.

## Task Commits

1. **Task 1: typed tile tiers, hasIssue and icon tokens** - `44a5f11` (feat)
2. **Task 2: two subscriptions, generation-gated refetch, in-place verdicts** - `f6bd9c5` (feat)
3. **Task 3: notable plug toasts, reconnected moves, GetDevice refresh** - `b848b5a` (feat)

## Test Results

Full suite `for t in tests/*.test.js; do gjs -m "$t"; done`: all 10 suites exit 0, with 978 `ok` assertions and 0 FAIL:

| Suite | ok |
|---|---|
| daemon-status | 158 |
| dbus-client | 141 |
| device-readers (new) | 57 |
| forward-compat | 174 |
| link-verdict | 223 |
| notify-policy | 31 |
| property-policy | 20 |
| service-probe | 88 |
| store-mutations (new) | 40 |
| wire-unpack (unmodified) | 46 |

The one `JS ERROR: USBee: ListDevices failed` line in dbus-client output is expected. It is the logged failure in the "failed ListDevices concludes the wait" case.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Testability] Store list logic in a new bare-gjs module**
- **Found during:** Task 2
- **Issue:** The `applyVerdict` behaviors (in place, new objects, no-ops) could not be unit-tested, because `device-store.js` imports gettext and cannot load under bare gjs.
- **Fix:** Added `src/store-mutations.js` (`applyVerdictTo`, `moveIdsIn`, `replaceDeviceIn`, pure, returning null when nothing changes) and `tests/store-mutations.test.js`. The three `DeviceStore` methods delegate through `_commit`, which emits only for a non-null result. The store tests were written alongside the module rather than strictly first.
- **Commit:** f6bd9c5

**2. [Rule 3 - Blocking] daemon-status.test.js import guard**
- **Found during:** Task 2
- **Issue:** The C4 guard allowed `dbus-client.js` to import only gi:// and `./daemon-status.js`. The plan requires `unpackDict` from `./wire-unpack.js`.
- **Fix:** The allow-list is now gi:// plus the zero-import modules `daemon-status.js` and `wire-unpack.js`, with a new check that `wire-unpack.js` really has no imports. The intent (bare-gjs loadability) is unchanged.
- **Commit:** f6bd9c5

**3. [Rule 1 - Bug] Late replies after a vanish**
- **Found during:** Task 3
- **Issue:** The plan's "bail when `this._proxy` is null" never fires, because `_onVanished` keeps the proxy (D-07). A late ListDevices reply would also repopulate the store that the vanish had just cleared.
- **Fix:** `_onVanished` bumps `_snapshotSeq` and a `_lifecycle` counter. `_toastAdded` checks both the null proxy and the lifecycle.
- **Commit:** f6bd9c5, b848b5a

**4. [Testability] `_constructProxy` seam** (not a rule deviation)
- `_onAppeared` builds the proxy through `_constructProxy(callback)`, so the tests run the real appearance path. The subscriptions moved into `_subscribeSignals()`. The proxy double gained `connect()`.

## Notes

- All commits are on `master`, matching `branching_strategy: none` and the 05-01 precedent.
- `popover.js`, `tile.js`, `notifier.js` and `notify-policy.js` are untouched, as the plan requires. The running extension may misrender until 05-05 and 05-06 land, because the notifier does not have the new methods yet. The calls use `?.` on the notifier object, not on the methods.

## Self-Check: PASSED

- FOUND: usbee@bitcreed.us/src/tile-policy.js, usbee@bitcreed.us/src/store-mutations.js, tests/device-readers.test.js, tests/store-mutations.test.js
- FOUND commits: 44a5f11, f6bd9c5, b848b5a
