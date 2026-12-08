---
phase: 05-migration-core
plan: 06
subsystem: ui
tags: [gjs, gnome-shell, popover, quick-settings, devices6, in-place-refresh]

requires:
  - phase: 05-02
    provides: device-store hasIssue and the format helpers; store changes yield new device objects
  - phase: 05-03
    provides: section.key property tiers (shouldRenderProperty, isTechnicalKey) and typed labels (labelForKey, formatValueForKey)
  - phase: 05-04
    provides: link-verdict.js Devices6 helpers (deriveLinkInfo, deriveHubInfo, deriveAltMode, deriveTopologyInfo, dataLinkForPort, usbIdRowText, maxPdoIndex)
  - phase: 05-05
    provides: verdict-text.js (chargingRowText, dataRateCulpritText, dataLinkRowText, trustFlagText)
provides:
  - popover.js rendering every detail-panel row and block from Devices6 sections and verdicts
  - applyRowHeader (collapsed row header, idempotent) and the per-pass render context {showTech, showHubs, byId}
  - token list filters (typec_port/empty, hub) with both issue escape hatches
  - Path captions ("Connected through N hubs", "Through: %s")
  - fingerprinted in-place refresh of changed rows, driven from tile.js on every store 'changed'
  - forward-compat source guards for all of the above
affects: [05-07]

actuals:
  tokens: 19839
  tasks: 3
  commits: 3
plan_head_before: 08eadd23d25a21745945b396fb1e34bd4d9ae641
plan_head_after: 492a5cedb898d5a6ea4964e07981149ea660cdf3

tech-stack:
  added: []
  patterns:
    - "Row fingerprint: JSON of the entry, the two content flags and every cross-entry input a row reads (topology anchor, the port's data_link verdict, the limiting hub's headline); only rows whose fingerprint moved are repainted"
    - "One render context per pass, with byId over the whole store, so a hidden hub still resolves for captions and culprit sentences"

key-files:
  created: []
  modified:
    - usbee@bitcreed.us/src/popover.js
    - usbee@bitcreed.us/src/tile.js
    - tests/forward-compat.test.js

key-decisions:
  - "The hub-depth and topology.via captions ship; the via caption stays inert on USB entries with usbeehive 0.13.0 (inferred, per plan)"
  - "The data_link cable_limit row is the parity replacement for the cable data limit row and stays neutral (inferred, per plan)"
  - "The row fingerprint also covers cross-entry inputs (port data_link verdict, limiting hub headline), not only the plan's {device, showTech, showHubs, topo}; without them an unplug or a hub rename left a stale row"
  - "A PDO prints as a range only when max_voltage_mv is present, and a present maximum equal to the minimum prints flat rather than as 5–5 V"
  - "An alt-mode SVID that is neither DisplayPort nor Thunderbolt labels the row with its bare 4-digit hex; no SVID keeps the 'Alt mode' label"

patterns-established:
  - "applyRowHeader is idempotent: it toggles the issue class and destroys a previous rate caption before inserting the current one"

requirements-completed: [MIG-10, MIG-04, MIG-11]

coverage:
  - id: D1
    description: "Detail panel rows and blocks read Devices6 sections and verdicts through the tested helpers"
    requirement: MIG-10
    verification:
      - kind: unit
        ref: "tests/forward-compat.test.js#popover.js renders the Devices6 verdict and section rows"
        status: pass
      - kind: other
        ref: "scratchpad mocked-St harness over hand-built Devices6 entries (not committed)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Generic property loop iterates flattenSections in two tiers; unknown keys render verbatim under technical details"
    requirement: MIG-04
    verification:
      - kind: unit
        ref: "tests/forward-compat.test.js#popover.js contains the property dump"
        status: pass
    human_judgment: false
  - id: D3
    description: "Hotplug and verdict changes repaint the open popover in place, changed rows only, open panel kept"
    requirement: MIG-11
    verification:
      - kind: unit
        ref: "tests/forward-compat.test.js#store changes repaint the open popover in place"
        status: pass
    human_judgment: false
  - id: D4
    description: "Visual parity with v2.11.0 in the real Shell (pills, PDOs, trust, USB ID, Driver row, hub block, captions, tile color, live hotplug)"
    verification: []
    human_judgment: true
    rationale: "popover.js and tile.js load only inside gnome-shell; the user's Shell must be restarted with usbeehive 0.13.0, which the executor must not do"

duration: 9min
completed: 2026-12-08
status: complete
---

# Phase 05 Plan 06: Popover and tile on Devices6 Summary

**The popover's rows, blocks and filters now read Devices6 sections and verdicts. Two Path captions are new, and an open popover repaints only its changed rows, in place, on every hotplug or verdict change.**

## Performance

- **Duration:** about 9 min
- **Started:** 2026-12-08T23:37:18Z
- **Completed:** 2026-12-08T23:46:09Z
- **Tasks:** 3
- **Files modified:** 3

## Accomplishments

- `populateDeviceRowMenu` renders these rows in the planned order: pill strip, Summary, Path captions, USB ID, Link block (with the culprit sentence), charging rows, the Type-C data-limit row, the trust row, PD contract, PDOs, Hub block, alt mode, Driver, Subclass, then the generic loop. Each row reads its data through the wave-2 helpers. The previous interface's props map and string flags are gone.
- `visibleDevices` compares `typec_port` / `empty` and `hub`. A hub with a data_rate warning or an over_budget notice stays visible when hubs are hidden.
- `updateDeviceRowsInPlace` refreshes a surviving row only when its fingerprint changed. It rewrites the header with `applyRowHeader` and refills the submenu, so an open panel stays open. `tile.js` calls it on store 'changed' when the menu is open, RUNNING and not loading, and updates the header with the result.

## Task Commits

1. **Task 1: Detail panel on Devices6** - `e84d66d` (feat)
2. **Task 2: Token filters, hub-depth and via captions** - `04bc793` (feat)
3. **Task 3: In-place repaint and tile refresh** - `492a5ce` (feat)

## Files Created/Modified

- `usbee@bitcreed.us/src/popover.js` - Devices6 rendering, render context, `applyRowHeader`, captions, fingerprinted refresh
- `usbee@bitcreed.us/src/tile.js` - open-popover in-place repaint on store 'changed'
- `tests/forward-compat.test.js` - rewritten popover guards, plus new sections for Devices6 rows, captions and the repaint path

## Test Results

The full suites (`for t in tests/*.test.js; do gjs -m "$t"; done`) all pass, 1293 assertions in total:
daemon-status 159, dbus-client 141, device-readers 57, forward-compat 217, link-verdict 293, notify-policy 96, property-policy 93, service-probe 88, store-mutations 40, verdict-mutes 63, wire-unpack 46.

I also wrote a throwaway smoke harness in the session scratchpad (not committed). It loads `popover.js` under bare gjs with mocked St, Clutter, PopupMenu and gettext, and covers 48 checks:
- it renders hand-built Devices6 entries (hub, NIC behind a hidden hub, charging Type-C port with PDOs, trust flags, a via anchor and an attached entry, a display, an empty port);
- it runs the technical-details toggle, a verdict change, a hotplug, a show-hubs toggle, a hub rename and the ownership gate;
- it checks every St.Label `.text` gets a string.

All checks passed after the fix below.

## Decisions Made

See `key-decisions` in the frontmatter. The two plan-inferred decisions (the via caption ships, the data_link row is neutral) were implemented as written.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Row fingerprint missed inputs that come from other entries**
- **Found during:** Task 3, in the smoke harness
- **Issue:** The planned fingerprint `{device, showTech, showHubs, topo}` does not change when the entry attached to a Type-C port is unplugged, though the port row shows that entry's `data_link` verdict. It also does not change when the limiting hub is renamed, though the culprit sentence shows that hub's name. Either way the open row kept stale text.
- **Fix:** The fingerprint now also includes `dataLinkForPort(device, ctx.byId)` for port entries and the limiting hub's headline. A forward-compat guard checks both.
- **Files modified:** `usbee@bitcreed.us/src/popover.js`, `tests/forward-compat.test.js`
- **Committed in:** `492a5ce`

**2. [Rule 1 - Bug] PDO range edge**
- **Found during:** Task 1
- **Issue:** The rule "range when kind is pps or max_voltage_mv is present" prints "5–—" for a PPS entry with no maximum, and "5–5 V" when the maximum equals the minimum.
- **Fix:** A range now needs a present maximum, plus either kind `pps` or a maximum that differs from the minimum.
- **Committed in:** `e84d66d`

**Total deviations:** 2 auto-fixed (both Rule 1)
**Impact on plan:** Both are correctness fixes inside the planned files. No scope change.

## Issues Encountered

None.

## Known Stubs

None.

## Deferred / Handoffs

- New msgids: "Battery", "Variable", "%s @ %s", "Path", "Connected through 1 hub", "Connected through %d hubs", "Through: %s". The removed connector-hint sentence is gone. `po/usbee@bitcreed.us.pot` belongs to plan 05-07, so I did not regenerate it here. 05-07 must regenerate it with the exact command in CLAUDE.md.
- `topology.usb_device_id` renders its raw id in the default tier (a Plan 05-03 tier choice). This is cosmetic and I left it as it is.

## Human UAT (Shell-restart review, not run by the executor)

After the user restarts the Shell with usbeehive 0.13.0 running:
1. Compare the popover with v2.11.0 in these areas: transport pills, the PDO list (active marker and ceiling marker), the trust row, the USB ID row, "Driver: not bound" only on USB devices and hubs, and the hub Ports / Bus power rows.
2. With hubs hidden, a device behind an external hub shows "Path: Connected through N hubs". When the culprit is a hub, the Link block names the hidden hub.
3. With the popover open and one device expanded, plug and unplug a device. The row appears or disappears, the expanded panel stays open, and the header count updates.
4. The tile subtitle color matches the fastest device's data_rate verdict.

## Self-Check: PASSED

- FOUND: usbee@bitcreed.us/src/popover.js, usbee@bitcreed.us/src/tile.js, tests/forward-compat.test.js
- FOUND commits: e84d66d, 04bc793, 492a5ce
