---
phase: 07-new-entry-kinds
plan: 03
subsystem: ui
tags: [gjs, display, thunderbolt, verdict-text, gettext, icons]

requires:
  - phase: 07-new-entry-kinds
    provides: "07-01: gateEntries/kindFlags, ctx.kinds, buildNetworkBlock, display/link token tables, dedicated tiers and labels for display.* and link.tb_*"
provides:
  - "entry-kinds.js: formatRefresh, displayRowParts, thunderboltRowParts (zero-import, bare-gjs tested)"
  - "verdict-text.js: formatMode and displayVerdictText for fine, below_monitor_maximum, adapter_limit, unknown_mode, with the DisplayPort lane count as detail"
  - "popover.js: buildDisplayBlock (Connector, PnP ID, Top mode, Live mode, Display, Detail) and buildThunderboltBlock (Generation/class row)"
  - "device-icon.js: CATEGORY_ICON step and resolveIcon helper; bundled icons/thunderbolt-symbolic.svg"
  - "link-verdict.js: Thunderbolt entries get no USB ID row and never win the USB capability tile"
affects: [07-04]

actuals:
  tokens: 11700
  tasks: 3
  commits: 6
plan_head_before: 3452b5e60f8960ca0c42597879f72754c7d12e87
plan_head_after: 4c1e935e88adffdd3bfbe600d387091e4156f25a

tech-stack:
  added: []
  patterns:
    - "Row parts per kind in entry-kinds.js, prose in popover.js and verdict-text.js (as networkRowParts)"
    - "Category icon map ahead of the device-class map for kinds without identity.device_class"

key-files:
  created:
    - usbee@bitcreed.us/icons/thunderbolt-symbolic.svg
  modified:
    - usbee@bitcreed.us/src/entry-kinds.js
    - usbee@bitcreed.us/src/verdict-text.js
    - usbee@bitcreed.us/src/popover.js
    - usbee@bitcreed.us/src/device-icon.js
    - usbee@bitcreed.us/src/link-verdict.js
    - tests/entry-kinds.test.js
    - tests/device-readers.test.js
    - tests/link-verdict.test.js

key-decisions:
  - "Mode format '3840x2160 @ 60 Hz' with a plain x; refresh at most two decimals, trailing zeros dropped (59.95, 60, 99.98) (inferred, plan objective)"
  - "Display verdict renders as a neutral 'Display' row plus a 'Detail' row for the DisplayPort lane count; never amber, never moves the issue-first sort (inferred, RESEARCH Open Question 1)"
  - "RESEARCH A1: hand-written readable thunderbolt-symbolic SVG bundled in icons/ and listed in BUNDLED_ICONS, so GNOME 46 needs no theme icon (inferred)"
  - "RESEARCH A3: thunderbolt_device and thunderbolt_peer are never admitted to the 'USB nGbps' tile (inferred)"
  - "Thunderbolt block renders only the generation/class row; Host maximum, route and depth stay in the property loop with the 07-01 labels (inferred)"
  - "'DisplayPort on 1 lane' gets its own singular msgid next to 'DisplayPort on %d lanes' (inferred, grammar)"

patterns-established:
  - "resolveIcon(name): one rule for bundled-vs-theme icons, shared by the category and class lookups"

requirements-completed: [KIND-01, DSP-01, DSP-03, DSP-04, TB-01]

coverage:
  - id: D1
    description: "displayRowParts and formatRefresh: connector, type, PnP ID, top and live modes; unknown tokens null, unrecognized verbatim; live values need drm; invalid numbers null"
    requirement: DSP-01
    verification:
      - kind: unit
        ref: "tests/entry-kinds.test.js# entry-kinds — displayRowParts / formatRefresh"
        status: pass
    human_judgment: false
  - id: D2
    description: "Display verdict sentences for fine, below_monitor_maximum, adapter_limit, unknown_mode with 'DisplayPort on N lanes'; unknown codes show the daemon summary"
    requirement: DSP-03
    verification:
      - kind: other
        ref: "tests/entry-kinds.test.js# structure: the display text (DSP-01, DSP-03, DSP-04)"
        status: pass
    human_judgment: true
    rationale: "verdict-text.js loads only inside gnome-shell; CI covers it by source guards. A scratch gjs harness with stubbed gettext confirmed every sentence once, but the rendered rows need a monitor on real hardware (UAT)."
  - id: D3
    description: "Monitor panel: Connector 'DP-1 (DisplayPort)', PnP ID, Top mode, Live mode or neutral status, Display and Detail rows, plain text only"
    requirement: DSP-01
    verification:
      - kind: other
        ref: "tests/entry-kinds.test.js# structure: the display text (DSP-01, DSP-03, DSP-04)"
        status: pass
    human_judgment: true
    rationale: "Row composition lives in popover.js (Shell-only); visual check needs a monitor attached on real hardware or the Plan 07-04 private-bus check."
  - id: D4
    description: "thunderboltRowParts and the 'Thunderbolt: Generation 3, Gen 3 class, 20 Gb/s per lane' row; no 'Generation 0', no marketing names"
    requirement: TB-01
    verification:
      - kind: unit
        ref: "tests/entry-kinds.test.js# entry-kinds — thunderboltRowParts"
        status: pass
      - kind: other
        ref: "tests/entry-kinds.test.js# structure: the Thunderbolt row (TB-01)"
        status: pass
    human_judgment: true
    rationale: "Rendered row needs a Thunderbolt dock on real hardware."
  - id: D5
    description: "Icons: video-display-symbolic for monitors, bundled thunderbolt-symbolic for routers, computer-symbolic for peers"
    requirement: KIND-01
    verification:
      - kind: unit
        ref: "tests/device-readers.test.js# iconForDevice"
        status: pass
    human_judgment: false
  - id: D6
    description: "Thunderbolt entries show no USB ID row and never win the USB capability tile; display headlines stay verbatim"
    requirement: TB-01
    verification:
      - kind: unit
        ref: "tests/link-verdict.test.js# Thunderbolt and display entries borrow no USB wording (Phase 7)"
        status: pass
    human_judgment: false

duration: 6min
completed: 2026-12-09
status: complete
---

# Phase 7 Plan 03: Display and Thunderbolt rows Summary

**Monitors now show their connector ("DP-1 (DisplayPort)"), PnP ID, top mode ("3440x1440 @ 100 Hz") and live mode or a neutral status line, plus a gettext Display sentence such as "The adapter limits this display to 2560x1440 @ 99.98 Hz; the monitor supports 3440x1440 @ 100 Hz" with "DisplayPort on 2 lanes". Thunderbolt routers show "Generation 3, Gen 3 class, 20 Gb/s per lane". All three new kinds get their own icons (a bundled bolt SVG for routers), and Thunderbolt entries no longer get a USB ID row or the "USB nGbps" tile.**

## Performance

- **Duration:** 6 min
- **Started:** 2026-12-09T03:09:19Z
- **Completed:** 2026-12-09T03:15:11Z
- **Tasks:** 3
- **Files modified:** 9 (1 created)

## Accomplishments
- New in `entry-kinds.js`: `formatRefresh`, `displayRowParts` (the live values need `drm`, a second line of defense behind the gate) and `thunderboltRowParts` (only positive generations, so "Generation 0" can't render).
- New in `verdict-text.js`: `formatMode` and `displayVerdictText`. They build sentences from facts for the four display codes, and any other code falls back to the daemon summary in plain text (DSP-04). It still has no Set and no gi import.
- `popover.js`: `buildDisplayBlock` and `buildThunderboltBlock`, called in order after `buildNetworkBlock`. Every row goes through `buildPropertyRow` as `.text`. Nothing is amber and no markup is used.
- `device-icon.js`: a `CATEGORY_ICON` step (2b) and a shared `resolveIcon` helper. The bolt ships as `icons/thunderbolt-symbolic.svg`, a readable 16x16 `ColorScheme-Text` path.
- `link-verdict.js`: `isThunderbolt` guards `usbIdRowText` and `deriveCapabilityTile`.

## Task Commits

1. **Task 1: A monitor end to end (tracer):** `022139b` (test), `3161e47` (feat). Tracer gate in auto mode: the verify re-run passed, so the remaining tasks went ahead.
2. **Task 2: Thunderbolt generation and class row:** `0c800e0` (test), `a921bf3` (feat)
3. **Task 3: Icons and no USB wording on Thunderbolt entries:** `a3cf82d` (test), `4c1e935` (feat)

## Files Created/Modified
- `usbee@bitcreed.us/src/entry-kinds.js`: display and Thunderbolt row parts, `formatRefresh`
- `usbee@bitcreed.us/src/verdict-text.js`: `formatMode`, `displayVerdictText`
- `usbee@bitcreed.us/src/popover.js`: display and Thunderbolt blocks
- `usbee@bitcreed.us/src/device-icon.js`: category icons, bundled bolt
- `usbee@bitcreed.us/icons/thunderbolt-symbolic.svg`: new bundled symbolic icon
- `usbee@bitcreed.us/src/link-verdict.js`: Thunderbolt exclusions
- `tests/entry-kinds.test.js`, `tests/device-readers.test.js`, `tests/link-verdict.test.js`: new cases and source guards

## Decisions Made
The inferred decisions in the plan objective were applied as written (see `key-decisions`). Additional inferred choices:
- A lane count of 1 reads "DisplayPort on 1 lane", using its own msgid. Lane counts above 1 use the planned `_('DisplayPort on %d lanes')`. A non-integer lane fact shows no Detail row.
- `displayVerdictText` returns `{value: null}` for an unknown code without a summary. The popover then shows no Display row rather than an empty one.
- When the connector type is unknown, the Connector row shows the connector name alone, and vice versa.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Singular lane count**
- **Found during:** Task 1
- **Issue:** `_('DisplayPort on %d lanes')` would have read "DisplayPort on 1 lanes" for a single-lane link.
- **Fix:** Added a singular msgid for 1. The planned msgid is kept for 2 and 4.
- **Files modified:** usbee@bitcreed.us/src/verdict-text.js
- **Committed in:** 3161e47

**2. [Process] Commits on `master`**
- `git.base-branch --is-protected master` reports true, but the orchestrator's `<sequential_execution>` block pins `master` and `branching_strategy` is `none`. Nothing was pushed.

**Total deviations:** 1 auto-fixed bug and 1 process note. **Impact:** no scope change.

## Test Results (full suite, `gjs -m tests/<file>.test.js`, ok counts read through `rtk bypass`)

| Suite | ok | FAIL |
|---|---|---|
| charging-policy | 214 | 0 |
| daemon-status | 160 | 0 |
| dbus-client | 260 | 0 |
| device-readers | 127 | 0 |
| entry-kinds | 198 | 0 |
| forward-compat | 217 | 0 |
| interface-sweep | 52 | 0 |
| link-verdict | 305 | 0 |
| notify-policy | 157 | 0 |
| property-policy | 163 | 0 |
| renumber-coalescer | 32 | 0 |
| service-probe | 88 | 0 |
| store-mutations | 48 | 0 |
| verdict-mutes | 63 | 0 |
| wire-unpack | 46 | 0 |

All 15 suites exit 0 (2130 checks). The plan's loop `sh -c 'for t in tests/*.test.js; do gjs -m "$t" > /dev/null || exit 1; done'` exits 0. The edited gettext modules (`popover.js`, `verdict-text.js`) pass `node --check`. I also ran `displayVerdictText` and `formatMode` once in a scratch gjs harness with gettext stubbed out, and every code produced the expected sentence. shexli is not installed locally and was not run; CI runs it.

## Issues Encountered
None.

## User Setup Required
None. The `.pot` regeneration and the CHANGELOG are left to Plan 07-04, as the plan says. The new SVG adds one entry to the packed zip (`--extra-source=icons` already covers it).

## UAT Note
Seeing these rows needs real hardware: a monitor (for Connector, Top/Live mode and the Display sentence) and a Thunderbolt dock (for the Generation/class row, Host maximum, route and depth, and the bolt icon). Plan 07-04's private-bus check can exercise them with fixtures.

## Next Phase Readiness
Plan 07-04 can group Thunderbolt entries and check trust on top of `thunderboltRowParts`. It can also regenerate the `.pot` for the new msgids: Top mode, Live mode, PnP ID, Display, the mode formats, the four display sentences, both lane strings, and the Generation strings.

## Self-Check: PASSED
