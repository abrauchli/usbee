---
phase: 05-migration-core
plan: 01
subsystem: dbus-wire
tags: [gjs, dbus, devices6, glib-variant, ci]

requires:
  - phase: usbeehive 0.13.0 (sibling repo)
    provides: org.usbeehive.Devices6 interface (DBUS-V6-CONSUMER-SPEC.md)
provides:
  - Devices6 dbus-iface.xml and byte-equal IFACE_XML in dbus-client.js
  - src/wire-unpack.js, the single zero-import unpack boundary (unpackDict, unpackDeviceEntry, verdictOf, hasWarningVerdict, flattenSections)
  - version floor 0.13.0 and IFACE_GENERATION 6
  - per-module test suites (link-verdict, property-policy, notify-policy) and a CI glob loop
affects: [05-02, 05-03, 05-04, 05-05, 05-06, 05-07]

actuals:
  tokens: 43900
  tasks: 3
  commits: 3
plan_head_before: 8543d3ae2e5fd9d9b97f042fdb1bf211611d6b4a
plan_head_after: b163422cb211a72d6f5521182ba5fe74e36feafd

tech-stack:
  added: []
  patterns:
    - "One unpack boundary: recursiveUnpack() once per a{sv} value in src/wire-unpack.js; no GLib.Variant past it"
    - "Tests never spell the previous interface name; they compute it from IFACE_GENERATION - 1"
    - "CI runs every tests/*.test.js via a glob; every test file must be CI-safe"

key-files:
  created:
    - usbee@bitcreed.us/src/wire-unpack.js
    - tests/wire-unpack.test.js
    - tests/link-verdict.test.js
    - tests/property-policy.test.js
    - tests/notify-policy.test.js
  modified:
    - usbee@bitcreed.us/dbus-iface.xml
    - usbee@bitcreed.us/src/dbus-client.js
    - usbee@bitcreed.us/src/device-store.js
    - usbee@bitcreed.us/src/daemon-status.js
    - usbee@bitcreed.us/prefs.js
    - tests/daemon-status.test.js
    - tests/dbus-client.test.js
    - tests/forward-compat.test.js
    - .github/workflows/ci.yml

key-decisions:
  - "IFACE_XML literal now omits the DOCTYPE (plan wording); the strip()-based byte-equality check still holds"
  - "Removed the 'DeviceChanged signal in IFACE_XML literal' check in dbus-client.test.js alongside the two DataRate declaration checks: Devices6 declares none of them"
  - "forward-compat keeps section-family headers ('source guards') where the family's first section moved to a unit suite"

patterns-established:
  - "wire-unpack.js: absent key or section stays undefined; never ?? 0 / || 0 / || '' on a wire value"

requirements-completed: [MIG-01, MIG-02, MIG-03, MIG-11]

coverage:
  - id: D1
    description: "A real Devices6 GLib.Variant goes through the real DBusClient snapshot path and unpackDeviceEntry and arrives as plain JS"
    requirement: MIG-03
    verification:
      - kind: unit
        ref: "tests/wire-unpack.test.js#Real Devices6 wire through the real DBusClient into the unpack boundary"
        status: pass
    human_judgment: false
  - id: D2
    description: "Proxy, reference XML and prefs proxy target org.usbeehive.Devices6; IFACE_XML byte-equal to dbus-iface.xml"
    requirement: MIG-01
    verification:
      - kind: unit
        ref: "tests/forward-compat.test.js#dbus-client.js declares the Devices6 interface"
        status: pass
      - kind: unit
        ref: "tests/dbus-client.test.js#Devices6 interface declaration"
        status: pass
    human_judgment: false
  - id: D3
    description: "Gate requires 0.13.0 / generation 6; a 0.12.1 daemon lands in OUT_OF_DATE"
    requirement: MIG-02
    verification:
      - kind: unit
        ref: "tests/dbus-client.test.js#_applyVersionGate"
        status: pass
      - kind: unit
        ref: "tests/daemon-status.test.js#module constants"
        status: pass
    human_judgment: false
  - id: D4
    description: "Tile device count skips status 'empty'; forward-compat split loses no check; CI globs tests/*.test.js"
    requirement: MIG-11
    verification:
      - kind: unit
        ref: "sh -c 'for t in tests/*.test.js; do gjs -m \"$t\" > /dev/null || exit 1; done'"
        status: pass
    human_judgment: false

duration: 6min
completed: 2026-12-08
status: complete
---

# Phase 05 Plan 01: Devices6 wire, unpack boundary and test split Summary

**USBee's proxy now speaks org.usbeehive.Devices6 behind a 0.13.0 / generation-6 gate. Every ListDevices entry goes through a new zero-import `src/wire-unpack.js` and comes out as six core strings plus a plain-JS `sections` object. A test drives a real GLib.Variant through the real DBusClient to prove it.**

## Performance

- **Duration:** about 6 min
- **Tasks:** 3 of 3
- **Files modified:** 14 (5 created, 9 modified)

## Accomplishments

- `dbus-iface.xml` is consumer spec 9.4 copied character for character. `IFACE_XML` is the same text without the DOCTYPE. `INTERFACE_NAME` is `org.usbeehive.Devices6`.
- `src/wire-unpack.js` has no imports and exports `unpackDict`, `unpackDeviceEntry`, `verdictOf`, `hasWarningVerdict` and `flattenSections`. `device-store.js` imports `unpackDeviceEntry` from it, and its local copy is gone.
- Tier 3 of the tile counts devices whose `status !== 'empty'`, so an empty Type-C port is no longer counted.
- `MIN_USBEEHIVE_VERSION = '0.13.0'` and `IFACE_GENERATION = 6`. `prefs.js` reads `Version` from the Devices6 element.
- `forward-compat.test.js` was split by module. The link-verdict, property-policy and notify-policy unit sections now live in their own suites. CI runs every `tests/*.test.js` through one loop.

## Task Commits

1. **Task 1: End-to-end Devices6 snapshot (tracer)**: `0f7fe21` (feat)
2. **Task 2: Version floor 0.13.0 / generation 6, prefs proxy, test realignment**: `70f6e11` (feat)
3. **Task 3: Split forward-compat by module, CI glob**: `b163422` (test)

The tracer gate ran in auto mode: `<verify>` was re-run end to end and passed before expansion.

## Test Results

The forward-compat split loses no checks:
- **N_before** (forward-compat after Task 2, before the split): 446 ok.
- **After the split**: forward-compat 172 + link-verdict 223 + property-policy 20 + notify-policy 31 = **446 ok**.
- A line-multiset comparison of the old section bodies against the four new files found 0 missing lines.

Full suite at plan end (`for t in tests/*.test.js`): exit 0, 0 FAIL.

| Suite | ok |
|---|---|
| daemon-status | 157 |
| dbus-client | 82 |
| forward-compat | 172 |
| link-verdict | 223 |
| notify-policy | 31 |
| property-policy | 20 |
| service-probe | 88 |
| wire-unpack | 46 |
| **Total** | **819** |

The baseline was daemon-status 155, dbus-client 74, forward-compat 444 and service-probe 88. The new checks are the 0.12.x gate cases, the Devices6 declaration checks and the wire-unpack suite.

## Files Created/Modified

- `usbee@bitcreed.us/src/wire-unpack.js`: the single Devices6 unpack boundary.
- `usbee@bitcreed.us/dbus-iface.xml` and `src/dbus-client.js`: the Devices6 declaration. Comments that named the previous generation were reworded.
- `usbee@bitcreed.us/src/device-store.js`: imports the boundary. Tier 3 reads the status token, and the header was rewritten for Devices6.
- `usbee@bitcreed.us/src/daemon-status.js`: new floor and generation, with the rationale and the MIG-02 note on `UPDATE_CMD`.
- `usbee@bitcreed.us/prefs.js`: the Devices6 interface element.
- `tests/wire-unpack.test.js`: new suite covering the real wire, unit cases and structural guards.
- `tests/link-verdict.test.js`, `tests/property-policy.test.js`, `tests/notify-policy.test.js`: sections moved verbatim out of forward-compat.
- `tests/forward-compat.test.js`: source guards only. It imports only daemon-status.js.
- `tests/daemon-status.test.js`, `tests/dbus-client.test.js`: realigned to 0.13.0 and Devices6.
- `.github/workflows/ci.yml`: a glob loop, with a comment listing the CI-safe modules.

## Decisions Made

- The `IFACE_XML` literal now leaves out the DOCTYPE, as the plan worded it. The previous literal included it. Either form passes the `strip()` comparison.
- The link-verdict suite imports exactly the symbols it calls, so `propsOf` is no longer imported anywhere in tests. It was unused in the old forward-compat too.
- Where a remaining forward-compat section lost its family header because the family's first section moved, a header with a "source guards" suffix was added back. This affects three sections: the built-in filter, the USB ID row and the verdict colour classes.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Removed one more stale declaration check in dbus-client.test.js**
- **Found during:** Task 2
- **Issue:** The plan listed only the two DataRate "is declared in IFACE_XML" checks for deletion. The check "dbus-client.js DeviceChanged signal in IFACE_XML literal" also went red, because Devices6 does not declare DeviceChanged.
- **Fix:** Deleted that declaration check. The DeviceChanged subscription checks stay until Plan 05-02 removes the subscription.
- **Files modified:** tests/dbus-client.test.js
- **Commit:** 70f6e11

**Total deviations:** 1 auto-fixed (Rule 3). There was no scope creep.

## Issues Encountered

None.

## Intermediate State (by design)

As the plan's objective describes, these readers still expect the old entry shape. They do not throw, but they render little:
- `device-store.js` Tiers 0-2 and `hasIssue`
- `link-verdict.js`
- `popover.js`
- `notifier.js`

The seven old `connectSignal` blocks in `dbus-client.js` are inert. Plans 05-02 to 05-06 replace all of these.

Seven comments outside this plan's files still name the previous interface generation: device-icon.js, empty-state.js, popover.js, label-table.js and link-verdict.js. Later plans of this phase own those files.

## User Setup Required

None.

## Next Phase Readiness

Wave 2 (05-02 to 05-05) can start. Each of those plans owns a distinct test file, and CI picks up new test files with no edit to ci.yml.

## Self-Check: PASSED

- Files exist: src/wire-unpack.js, tests/wire-unpack.test.js, tests/link-verdict.test.js, tests/property-policy.test.js, tests/notify-policy.test.js.
- Commits 0f7fe21, 70f6e11 and b163422 are ancestors of HEAD.
