---
phase: 08-faults-and-source-labels
plan: 01
subsystem: ui
tags: [gjs, gnome-shell, d-bus, gettext, ngettext, notifications, quick-settings]

requires:
  - phase: 07-new-entry-kinds
    provides: Features gate tables (FEATURE_NAMES / FAMILY_FLAG), verdictAllowed on the notifier path (WR-03), countsAsUsbDevice (WR-05)
provides:
  - verdict:fault gate entry shared by the popover view and the notifier
  - fault/over_current notification title and ngettext count body
  - "Fault warnings muted" label in the preferences mute list
  - propertyTierFor(key, value) and ZERO_IS_TECH_KEYS (value-dependent tier)
  - "Over-current events" detail row for kernel.over_current_count
  - usbOnly header field and ngettext popover header wording (D-09)
affects: [08-02 source captions in buildPropertyLoop, .pot regeneration in 08-02, verify-work]

actuals:
  tokens: 9110
  tasks: 3
  commits: 3
plan_head_before: 58332fc746cbf53dbae4053c9ad07563f67400c4
plan_head_after: 8142078f65f37ad6a16a423c99cd8273bb9993bb

tech-stack:
  added: []
  patterns:
    - "Value-dependent property tier: propertyTierFor(key, value) wraps the key-only propertyTier"
    - "ngettext for new plural strings (verdict-text.js, tile.js)"

key-files:
  created: []
  modified:
    - usbee@bitcreed.us/src/entry-kinds.js
    - usbee@bitcreed.us/src/verdict-text.js
    - usbee@bitcreed.us/prefs.js
    - usbee@bitcreed.us/src/property-policy.js
    - usbee@bitcreed.us/src/label-table.js
    - usbee@bitcreed.us/src/popover.js
    - usbee@bitcreed.us/src/tile.js
    - tests/entry-kinds.test.js
    - tests/dbus-client.test.js
    - tests/property-policy.test.js
    - tests/forward-compat.test.js

key-decisions:
  - "RESEARCH A2 (inferred): the fault family is gated on verdict:fault like the Phase 7 families; usbeehive 0.13.0 lists it, so nothing is silenced today"
  - "RESEARCH A4 (inferred): without a positive integer over_current_count the fault body is a gettext sentence, never the daemon's summary/detail"
  - "RESEARCH A1 (inferred): kernel.over_current_count of 0 is technical tier, non-zero is default tier; the key still renders whenever present"
  - "D-09 wording (inferred): 'N USB devices' when every listed row counts as a USB device, else 'N devices'; an empty list reads '0 USB devices'"

patterns-established:
  - "Per-pair tier in buildPropertyLoop: the filter adds (ctx.showTech || propertyTierFor(key, value) !== 'tech') and both passes split on propertyTierFor"

requirements-completed: [FLT-01, FLT-02]

coverage:
  - id: D1
    description: "An over_current fault reaches the notifier through the single verdict path only when the daemon lists verdict:fault"
    requirement: FLT-01
    verification:
      - kind: unit
        ref: "tests/dbus-client.test.js#an over_current fault takes the single verdict path (FLT-01)"
        status: pass
      - kind: unit
        ref: "tests/entry-kinds.test.js#entryAllowed and verdictAllowed share the gate tables"
        status: pass
    human_judgment: false
  - id: D2
    description: "Fault notification text: 'Port/Device — Over-current fault' title, pluralized count body, no daemon prose; prefs shows 'Fault warnings muted'"
    requirement: FLT-01
    verification:
      - kind: unit
        ref: "tests/entry-kinds.test.js#structure: the fault notification (FLT-01, D-02, D-04)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Over-current fault toast and its mute action on a live Shell"
    requirement: FLT-01
    verification: []
    human_judgment: true
    rationale: "Needs a Shell restart and a real or injected VerdictChanged on the session bus; no live checks on the user's Shell were allowed"
  - id: D4
    description: "kernel.over_current_count renders as 'Over-current events': non-zero in the default panel, zero under technical details, absent key no row"
    requirement: FLT-02
    verification:
      - kind: unit
        ref: "tests/property-policy.test.js#kernel.over_current_count (FLT-02)"
        status: pass
    human_judgment: false
  - id: D5
    description: "The 'Over-current events' row seen in the popover with technical details on and off"
    requirement: FLT-02
    verification: []
    human_judgment: true
    rationale: "popover.js runs only inside gnome-shell; visual check needs a Shell restart"
  - id: D6
    description: "Popover header counts every listed row with ngettext 'USB devices' / 'devices' wording; tile Tier 3 unchanged"
    verification:
      - kind: unit
        ref: "tests/entry-kinds.test.js#structure: the header counts every listed row (WR-05, D-09)"
        status: pass
      - kind: unit
        ref: "tests/forward-compat.test.js#store changes repaint the open popover in place"
        status: pass
    human_judgment: false
  - id: D7
    description: "Header wording with a monitor or Thunderbolt dock listed, on a live Shell"
    verification: []
    human_judgment: true
    rationale: "Needs a Shell restart and real monitor/dock hardware"

duration: 5min
completed: 2026-12-08
status: complete
---

# Phase 8 Plan 01: Over-current fault, count row and header wording Summary

**Over-current faults now raise a gettext/ngettext notification through the existing verdict path, gated on `verdict:fault`. The hub port's over-current count shows as an "Over-current events" row whose tier depends on its value. The popover header counts every listed row, worded "N USB devices" or "N devices".**

## Performance

- **Duration:** about 5 min, measured from when the start time was recorded (after the context files were read)
- **Started:** 2026-12-09T04:26:20Z
- **Completed:** 2026-12-09T04:31:00Z
- **Tasks:** 3
- **Files modified:** 11

## Accomplishments
- FLT-01: `['verdictFault', 'verdict:fault']` / `['fault', 'verdictFault']` in the shared gate tables. The fault branch in `verdictNotificationText` gives the title "USB-C Port N — Over-current fault" or "Device — Over-current fault". The body is "The hub port reported %d over-current event(s) since this device was connected." through ngettext, or a fixed sentence when there is no usable count. dbus-client.js, notifier.js and notify-policy.js are unchanged (D-01).
- D-04: preferences mute list labels a fault mute "Fault warnings muted"; unmute path stays generic.
- FLT-02: `kernel.over_current_count` is a known, labeled key. `propertyTierFor` puts a 0 under technical details and a non-zero count in the default panel. `buildPropertyLoop` now picks the tier per pair, and `isTechnicalKey` is no longer imported by popover.js.
- D-09 / WR-05: both popover return sites give `count: devices.length` and `usbOnly: devices.every(countsAsUsbDevice)`. `_setHeader(n, issues, usbOnly = true)` uses the two ngettext pairs, and the `_('1 USB device')` msgid is gone. Tile Tier 3 in device-store.js is untouched.

## Task Commits

1. **Task 1: An over_current fault end to end (gate, notification text, mute label)** - `c3f97c1` (feat)
2. **Task 2: The over-current count row with a value-dependent tier** - `35e9308` (feat)
3. **Task 3: The popover header counts every listed row (WR-05, D-09)** - `8142078` (feat)

## Files Created/Modified
- `usbee@bitcreed.us/src/entry-kinds.js` - verdict:fault gate entries; kindFlags and gateEntries JSDoc; countsAsUsbDevice comment updated for D-09
- `usbee@bitcreed.us/src/verdict-text.js` - ngettext import; fault/over_current notification branch
- `usbee@bitcreed.us/prefs.js` - `case 'fault'` mute subtitle
- `usbee@bitcreed.us/src/property-policy.js` - KNOWN_KEYS entry, ZERO_IS_TECH_KEYS, propertyTierFor
- `usbee@bitcreed.us/src/label-table.js` - "Over-current events" label
- `usbee@bitcreed.us/src/popover.js` - per-pair tier in buildPropertyLoop; usbOnly header field
- `usbee@bitcreed.us/src/tile.js` - ngettext header, usbOnly passed from all three callers
- `tests/entry-kinds.test.js` - ten flags, fault gate cases, fault notification guards, rewritten header guards
- `tests/dbus-client.test.js` - over_current single-path section
- `tests/property-policy.test.js` - FLT-02 section; unknown-key checks moved to `kernel.future_counter`
- `tests/forward-compat.test.js` - three-argument in-place `_setHeader` guard, counted twice

## Test Results (full suite, read through `rtk bypass`)

All 15 suites exit 0, 0 FAIL lines, **2338 ok** in total:

| Suite | ok |
|-------|----|
| charging-policy | 214 |
| daemon-status | 160 |
| dbus-client | 275 |
| device-readers | 127 |
| entry-kinds | 351 |
| forward-compat | 218 |
| interface-sweep | 52 |
| link-verdict | 313 |
| notify-policy | 166 |
| property-policy | 179 |
| renumber-coalescer | 38 |
| service-probe | 88 |
| store-mutations | 48 |
| verdict-mutes | 63 |
| wire-unpack | 46 |

`node --check` passes for verdict-text.js, prefs.js, popover.js, label-table.js and tile.js.

RED evidence for Task 1: with entry-kinds.js reverted to HEAD, the new tests failed. That was 21 FAIL lines in entry-kinds.test.js (the fault guards also failed, since verdict-text.js was already edited) and "an over_current fault without verdict:fault raises nothing" in dbus-client.test.js.

## Decisions Made
Inferred decisions from the plan objective, applied as written (unattended run):
- **RESEARCH A2:** `fault` is gated on `verdict:fault`. The gate also removes a fault verdict, and so the amber border, from the popover when the feature is absent.
- **RESEARCH A4:** without a positive integer count, the body is `_('The hub port reported an over-current condition.')`, not the daemon's advisory text. This departs from D-02's wording and follows verdict-text.js's rule for known codes.
- **RESEARCH A1:** a zero count is technical tier and a non-zero count is default tier.
- **D-09 wording:** "N USB devices" when every listed row counts as a USB device, else "N devices". An empty list still reads "0 USB devices".
- `reenumerated` stays unhandled and `kernel.reenumeration_count` stays technical tier (deferred).

## Deviations from Plan

**1. [Process] Commits made on `master`**
- The dispatch prompt said to run sequentially on the main working tree, on branch master, with worktree isolation off. The executor's protected-branch assertion flags master. The orchestrator's instruction and the project's history (all Phase 7 and 8 commits are on master) took precedence. Nothing was pushed.

**2. [Doc] The countsAsUsbDevice JSDoc in entry-kinds.js was updated in Task 3**
- The comment said the function drove the popover header count. It now says it drives the tile count and the header's "USB devices" wording. Comment only, no code change.

**3. [TDD process] Tests and implementation were committed together, one commit per task, with no separate RED commits**
- Each task's tests went in with its code. RED was checked by hand for Task 1, as described above.

**Total deviations:** 3 (process and documentation only). **Impact:** none on behavior or scope.

## Issues Encountered
None.

## UAT Items (need a Shell restart or hardware)
- An over-current fault toast on a live Shell: the title wording, the pluralized body, and "Don't notify about this again" muting it. The mute should then appear in preferences as "Fault warnings muted" and unmute from there.
- The "Over-current events" row: a non-zero count shows in the default panel; a zero count shows only with "Show technical details" on.
- The popover header with a monitor or Thunderbolt dock listed reads "N devices"; with only USB devices it reads "N USB devices". The tile subtitle still counts USB devices only.

## Next Phase Readiness
- Plan 08-02 adds source captions to the same `buildPropertyLoop` and regenerates the `.pot` and CHANGELOG once for the phase. New msgids from this plan: `Over-current fault`, the two fault body forms plus the fallback sentence, `Over-current events`, `Fault warnings muted`, `%d USB device`/`%d USB devices`, `%d device`/`%d devices`. `1 USB device` is removed.

## Self-Check: PASSED
