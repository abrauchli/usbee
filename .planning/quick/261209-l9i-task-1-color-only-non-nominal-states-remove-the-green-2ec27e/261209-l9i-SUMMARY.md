---
phase: 261209-l9i
plan: 01
quick_id: 261209-l9i
subsystem: link-verdict / tile / stylesheet
tags: [ui, color, tile, popover]
status: complete
requires: []
provides:
  - "verdictStyleClass('at_capability') === '' (nominal uncolored)"
  - "deriveTileText() returns only {title, subtitle}"
affects: [261209-l9j, 261209-l9k, 261209-l9l]
tech-stack:
  added: []
  patterns: []
key-files:
  created: []
  modified:
    - usbee@bitcreed.us/src/device-store.js
    - usbee@bitcreed.us/src/tile.js
    - usbee@bitcreed.us/src/link-verdict.js
    - usbee@bitcreed.us/src/popover.js
    - usbee@bitcreed.us/stylesheet.css
    - tests/shell-text.test.js
    - tests/forward-compat.test.js
    - tests/link-verdict.test.js
decisions:
  - "D-4 (inferred): the tile coloring mechanism is deleted outright (helpers, Tier 2 class field, the toggle's class strip, tile CSS rules), not left returning ''"
  - "D-5 (inferred): deriveCapabilityTile() no longer returns a verdict field"
  - "D-7 (inferred): verdictStyleClass(code) signature unchanged; l9k/l9l plan their own hook at the two popover call sites"
metrics:
  duration: 3m
  completed: 2026-12-09
actuals:
  tokens: 9700
  tasks: 2
  commits: 2
plan_head_before: 9e975bf
plan_head_after: dc9957480cf13000174305b38aa2088041d54c85
---

# Quick Task 261209-l9i: Color only the non-nominal link states Summary

The tile's second line never carries a verdict color now, and a link at capability renders in the default text color in the popover. Below capability stays orange and degraded stays red, in the popover only.

## Commits

| Task | Commit | Message |
|------|--------|---------|
| 1 (tracer) | 968e076 | fix(quick-261209-l9i): drop the verdict color from the tile subtitle |
| 2 | dc99574 | fix(quick-261209-l9i): leave nominal links uncolored in the popover |

## What changed

- **device-store.js**: Tier 2 of `deriveTileText()` returns `{title, subtitle}`. The tile class helper import is gone.
- **tile.js**: the link-verdict.js import, both class-apply calls and the class-strip method are gone. The toggle gets no USBee style class.
- **link-verdict.js**: `VERDICT_STYLE_SUFFIXES` holds only `below_capability` and `degraded`, still behind the `KNOWN_VERDICTS` gate. The two tile helpers are deleted. `deriveCapabilityTile()` drops its per-entry `verdict` field. `verdictOf` and `KNOWN_VERDICTS` are still used elsewhere in the file.
- **stylesheet.css**: the at-capability rule, the tile comment block and the three tile descendant rules are deleted. The orange and red popover rules are byte-identical and still last. The comment is rewritten.
- **popover.js**: docstring only. Both `verdictStyleClass(` call sites are untouched.
- **Tests**: shell-text gained 8 checks covering `deriveTileText` for at_capability, below_capability and degraded (keys exactly `subtitle,title`). The forward-compat block now guards the new state. The link-verdict sections were replaced per plan.

## TDD evidence

- Task 1: the new shell-text checks failed at 9e975bf (2 FAIL: the class key was present), then passed.
- Task 2: the new link-verdict.test.js failed 13 assertions against the Task 1 sources (run in a scratch export of 968e076), then passed.

## Test results (`rtk bypass gjs -m`, all 16 suites)

| Suite | Base ok @9e975bf | Now ok | FAIL |
|-------|------------------|--------|------|
| link-verdict | 313 | 293 | 0 |
| forward-compat | 255 | 254 | 0 |
| shell-text | 45 | 53 | 0 |
| charging-policy | n/a | 214 | 0 |
| daemon-status | n/a | 160 | 0 |
| dbus-client | n/a | 275 | 0 |
| device-readers | n/a | 127 | 0 |
| entry-kinds | n/a | 349 | 0 |
| interface-sweep | n/a | 54 | 0 |
| notify-policy | n/a | 166 | 0 |
| property-policy | n/a | 247 | 0 |
| renumber-coalescer | n/a | 38 | 0 |
| service-probe | n/a | 88 | 0 |
| store-mutations | n/a | 48 | 0 |
| verdict-mutes | n/a | 63 | 0 |
| wire-unpack | n/a | 46 | 0 |

The gates for Task 1 and Task 2 all read 0: `verdictClass`, `_applyVerdictClass`, `verdictTileStyleClass`, `2ec27e`, `green` (-i), `usbee-tile-`, `quick-toggle-subtitle` and `usbee-link-at-capability`. Both retention gates (the orange and red rules) read 1.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] The stylesheet comment named the wrong test file**
- **Found during:** Task 2
- **Issue:** The "MUST STAY LAST" paragraph said tests/forward-compat.test.js pins the class names and the position. No such check exists there. tests/link-verdict.test.js holds it.
- **Fix:** The comment now names tests/link-verdict.test.js.
- **Files modified:** usbee@bitcreed.us/stylesheet.css
- **Commit:** dc99574

**2. Order within Task 2:** I edited the sources before the tests. The red run was then done against a scratch export of the Task 1 commit, so the red evidence is still real.

## Inferred decisions (flagged for audit)

- **D-4**: The tile coloring mechanism was deleted outright, not stubbed. This is reversible.
- **D-5**: The `verdict` field was dropped from `deriveCapabilityTile()`. Sibling l9j counts below_capability devices across the list and does not need it.
- **D-7**: The `verdictStyleClass(code)` signature was kept as it is for l9k/l9l.

## Outstanding human check (D-8)

At the next login, check:
- the tile subtitle on the accent fill: theme color, for every verdict;
- popover rows: at_capability in the default color, below_capability orange, degraded red.

I did no install and no Shell restart.

## CHANGELOG line for 261209-l9l

```
### Changed
- Only link states that need a look are colored now. A device running at its full capability is shown in the normal text color, and the Quick Settings tile's second line is never colored, since no color reads well on the tile's accent fill. In the popover, a link below the device's capability stays orange and a degraded link stays red.
```

po/ and CHANGELOG.md are untouched (D-6). No msgid was added, removed or reworded.

## Self-Check: PASSED

- All 8 modified files exist in the tree.
- 968e076 and dc99574 are ancestors of HEAD.
- `git status --short` is clean apart from this uncommitted SUMMARY.
