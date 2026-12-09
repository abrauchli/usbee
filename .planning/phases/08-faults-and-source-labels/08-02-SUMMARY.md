---
phase: 08-faults-and-source-labels
plan: 02
subsystem: ui
tags: [gjs, gnome-shell, gettext, popover, source-labels, changelog, pot]

requires:
  - phase: 08-faults-and-source-labels
    plan: 01
    provides: propertyTierFor-driven buildPropertyLoop, kernel.over_current_count row, Phase 8 msgids
provides:
  - SOURCE_TOKENS and sourceTokenOf (zero-import, Features-gated source token validation)
  - sourceCaption(token) lazy gettext caption table
  - ctx.sources render flag, covered by rowFingerprint
  - optional caption slot on buildPropertyRow (.usbee-detail-source)
  - captions on the generic property rows and on the dedicated rows built from labeled keys
  - CHANGELOG [Unreleased] Phase 8 entries and the regenerated .pot
affects: [verify-work for phase 8, the 3.0.0 release]

actuals:
  tokens: 18379
  tasks: 3
  commits: 3
plan_head_before: ec90559380ead6d52cc072b4a183befe8c0e8c97
plan_head_after: 14e1950feb03bbe6befbae94f06d4ee9322cd0f6

tech-stack:
  added: []
  patterns:
    - "Lookup/caption split: validation in zero-import property-policy.js, wording in label-table.js"
    - "Optional trailing caption label on buildPropertyRow; index 1 stays the value"

key-files:
  created: []
  modified:
    - usbee@bitcreed.us/src/property-policy.js
    - usbee@bitcreed.us/src/label-table.js
    - usbee@bitcreed.us/src/popover.js
    - usbee@bitcreed.us/stylesheet.css
    - tests/property-policy.test.js
    - tests/forward-compat.test.js
    - CHANGELOG.md
    - po/usbee@bitcreed.us.pot

key-decisions:
  - "RESEARCH A3 (inferred): 'vendor' in D-07 means cable.vendor, captioned through the generic loop; identity.vendor has no detail row"
  - "D-07 single-source rule (inferred): a dedicated row is captioned only when its value comes from labeled keys alone and they agree; rows whose sentence adds a second figure (Link 'below the X this device needs', an Ethernet verdict clause) get none"
  - "D-07 exclusions in the lookup (inferred): typec., topology., trust. and verdicts. keys never yield a token"
  - "D-08 / RESEARCH A6 (inferred): the caption is a third St.Label after the value with a new .usbee-detail-source class (neither dim class reused because of their width rules)"
  - "The Features flag rides on the render context (ctx.sources), not on kindFlags"

patterns-established:
  - "Only the keys a row actually renders are passed to sourceCaptionFor (battery summary with a capacity, present thresholds and error counters, Live mode only when read)"

requirements-completed: [SRC-01, SRC-02]

coverage:
  - id: D1
    description: "sourceTokenOf returns a known token only with the Features flag exactly true, own properties, agreeing composites and no D-07 section; never throws"
    requirement: SRC-02
    verification:
      - kind: unit
        ref: "tests/property-policy.test.js#sourceTokenOf (SRC-01, SRC-02, D-05, D-07)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Caption table, ctx.sources, fingerprint flag, caption slot and generic-loop wiring"
    requirement: SRC-01
    verification:
      - kind: unit
        ref: "tests/property-policy.test.js#structure: source captions (SRC-01, D-05, D-08)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Dedicated rows captioned from their keys; trust, Thunderbolt, tile, notifier, verdict text and store never caption; Link color guard admits the caption"
    requirement: SRC-01
    verification:
      - kind: unit
        ref: "tests/forward-compat.test.js#popover.js captions the dedicated rows (SRC-01, D-07)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Captions seen on a live Shell: Type-C port with an e-marked cable and PD charger, USB device Link/Capability, monitor, Ethernet adapter; look next to wrapped values"
    requirement: SRC-01
    verification: []
    human_judgment: true
    rationale: "popover.js runs only inside gnome-shell; needs a Shell restart and hardware, and no live checks on the user's Shell were allowed"

duration: 6min
completed: 2026-12-08
status: complete
---

# Phase 8 Plan 02: Source captions and phase close-out Summary

**Values that are only claims now carry a dim caption naming their source ("e-marker claim", "charger claim", "negotiated", "measured", "from descriptor", "from database", "from kernel"). The captions come from the daemon's `sources` section, are gated on `Features` listing `sources`, and an unknown token or missing section renders nothing. The CHANGELOG and the `.pot` cover all of Phase 8.**

## Performance

- **Duration:** about 6 min
- **Started:** 2026-12-09T04:31:30Z
- **Completed:** 2026-12-09T04:38:00Z
- **Tasks:** 3
- **Files modified:** 8

## Accomplishments
- SRC-01/SRC-02: `SOURCE_TOKENS` and `sourceTokenOf(sources, keys, enabled)` in the zero-import property-policy.js. A token counts only when the flag is exactly `true`, `sources` is a plain object, the key is an own property and its value is one of the seven tokens. Composite keys must agree. Keys under typec, topology, trust and verdicts never yield a token. It never throws and never logs.
- D-06: `sourceCaption(token)` in label-table.js, a lazy Map of seven gettext captions, each with a Translators comment.
- D-05: `sources: store.hasFeature('sources')` in buildRenderContext; `sources: ctx.sources` in rowFingerprint, so a late Features re-read repaints open rows.
- D-08: `buildPropertyRow(key, value, _category, caption = null)` appends a third label (`.usbee-detail-source`, `.text`, never ellipsized) only for a non-empty caption. The roughly 40 three-argument calls are unchanged.
- Captioned rows: both generic-loop passes (every labeled key, including `kernel.over_current_count`), Link (`link.speed_mbps`, not when the "below the X this device needs" sentence applies), Capability, PD contract, Charger PDOs header, battery summary (only when a capacity shows), charge thresholds, Ethernet (only the plain link text), Errors, PnP ID, Top mode and Live mode (only when read). The Link row's verdict color guard is now `linkCells.length >= 2`.
- Close-out: CHANGELOG `[Unreleased]` entries for the fault notification, the over-current row, the source captions and the header count. The `.pot` was regenerated with the exact CLAUDE.md command.

## Task Commits

1. **Task 1: One caption end to end (token lookup, caption table, Features flag, caption slot, generic loop)** - `5ae89c4` (feat)
2. **Task 2: Captions on the dedicated rows that render labeled keys** - `de3482c` (feat)
3. **Task 3: Phase close-out: CHANGELOG, .pot and the full suite** - `14e1950` (docs)

## Files Created/Modified
- `usbee@bitcreed.us/src/property-policy.js` - SOURCE_TOKENS, NO_CAPTION_SECTIONS, sourceTokenOf; header line
- `usbee@bitcreed.us/src/label-table.js` - sourceCaption lazy table
- `usbee@bitcreed.us/src/popover.js` - imports, ctx.sources, fingerprint flag, sourceCaptionFor, caption slot, captioned rows, buildPdoListBlock(detailBox, device, ctx), Link guard
- `usbee@bitcreed.us/stylesheet.css` - `.usbee-detail-source` after `.usbee-detail-value`, before the verdict rules
- `tests/property-policy.test.js` - sourceTokenOf section, source caption structure section
- `tests/forward-compat.test.js` - Link guard `>= 2`, dedicated-row caption section with the D-07 display-only checks
- `CHANGELOG.md` - Phase 8 `[Unreleased]` bullets
- `po/usbee@bitcreed.us.pot` - regenerated

## Test Results (full suite, read through `rtk bypass`)

All 15 suites exit 0, 0 FAIL lines, **2437 ok** in total (2338 after Plan 08-01):

| Suite | ok |
|-------|----|
| charging-policy | 214 |
| daemon-status | 160 |
| dbus-client | 275 |
| device-readers | 127 |
| entry-kinds | 351 |
| forward-compat | 249 |
| interface-sweep | 52 |
| link-verdict | 313 |
| notify-policy | 166 |
| property-policy | 247 |
| renumber-coalescer | 38 |
| service-probe | 88 |
| store-mutations | 48 |
| verdict-mutes | 63 |
| wire-unpack | 46 |

`node --check` passes for popover.js and label-table.js. `msgfmt --check-format -o /dev/null po/usbee@bitcreed.us.pot` exits 0.

## .pot Diff Summary

Compared as sorted, location-free catalogs (`msgcat --sort-output --no-location`):
- **Added:** `Fault warnings muted`, `Over-current events`, `Over-current fault`, the fault body pair (`The hub port reported %d over-current event…` / `…events…`), `The hub port reported an over-current condition.`, the seven captions (`e-marker claim`, `charger claim`, `negotiated`, `measured`, `from descriptor`, `from database`, `from kernel`), `%d USB device` / `%d USB devices`, `%d device` / `%d devices`.
- **Removed:** `1 USB device`, and the singular `%d USB devices` (it is now the plural of `%d USB device`).
- **Header:** `POT-Creation-Date` changed. xgettext added its standard `Plural-Forms: nplurals=INTEGER; plural=EXPRESSION;` placeholder line, because the template now has ngettext entries. `Project-Id-Version: USBee` is unchanged and has no version number.
- Everything else is line references and the order of entries in the file. `hot-pluggable` moved because the caption table sits ahead of the value table in label-table.js.

## Decisions Made
These are the inferred decisions from the plan objective, applied as written in an unattended run:
- **RESEARCH A3:** "vendor" in D-07 means `cable.vendor`, captioned through the generic loop. `identity.vendor` has no detail row.
- **D-07 single-source rule:** a dedicated row gets a caption only when its value comes from labeled keys alone and all of them carry the same token. The Link row's "below the X this device needs" sentence and an Ethernet row extended by a network verdict get no caption. The `at_capability` "— full capability" suffix adds no figure, so it keeps the caption, as the plan says.
- **D-07 exclusions** live in `sourceTokenOf`. The section check runs before the own-property check, so a D-07 key passed in a composite voids the caption even if it is absent from `sources`.
- **D-08 / A6:** the caption is a trailing third label in a new `.usbee-detail-source` class, dim like `.usbee-detail-key` but without its width rules.
- The Features flag is `ctx.sources`, not part of `kindFlags`.
- The `.pot` and CHANGELOG were updated once here, for both plans.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Correctness] Rows pass only the keys they render**
- **Found during:** Task 2
- **Issue:** The plan gives the battery summary, the thresholds, the Ethernet and the Errors rows fixed key lists. The battery summary could then show "measured" on a status-only value whenever `battery.capacity_pct` is listed in `sources` but failed validation in batteryRowParts. A threshold or error key the row does not show could also void or decide the caption (RESEARCH Pitfall 7: "Pass only the keys the row actually rendered").
- **Fix:** the summary is captioned only when `parts.capacityPct !== null`. The thresholds, Errors and Ethernet (duplex) rows build their key list from the parts they show.
- **Files modified:** usbee@bitcreed.us/src/popover.js
- **Commit:** de3482c

**2. [Process] Commits made on `master`**
- The dispatch prompt said to run sequentially on the main working tree on branch master, with worktree isolation off. The executor's protected-branch assertion flags master; the orchestrator's instruction took precedence, as in Plan 08-01. Nothing was pushed.

**3. [TDD process] Tests and implementation committed together, one commit per task**
- Each task's tests went in with its code, with no separate RED commits. The tracer gate re-ran Task 1's automated checks before Task 2 began, and they passed.

**Total deviations:** 3 (one correctness refinement, two process). **Impact:** the refinement only removes captions that would have been wrong. Nothing was added beyond the plan's scope.

## Issues Encountered
None.

## Phase UAT List (needs a Shell restart or hardware)
- A Type-C port with an e-marked cable and a PD charger: "e-marker claim" on the cable rows, "charger claim" on the Charger PDOs header, and "negotiated" on the PD contract.
- A USB device: "negotiated" on its Link row, still in its verdict color, and "from descriptor" on Capability. No caption on a Link row that reads "below the X this device needs".
- A monitor: captions on PnP ID, Top mode and Live mode, none on Connector. An Ethernet adapter: "negotiated" on a plain Ethernet row, none on "No link" or on a row with a verdict clause, and "measured" on Errors.
- How the caption looks next to a value that wraps to several lines.
- From Plan 08-01: the over-current toast and its mute ("Fault warnings muted" in preferences), the "Over-current events" row with technical details on and off (amber, near the top, and not repeated at the bottom while the fault warning stands; review WR-01), and the header reading "N devices" with a monitor listed.

## Next Phase Readiness
Phase 8 is complete in code, and both plans have SUMMARYs. Next is `/gsd-verify-work` for Phase 8. Its live-Shell UAT items are listed above.

## Self-Check: PASSED
