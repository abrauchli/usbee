---
phase: 261224-h7f
plan: 01
quick_id: 261224-h7f
subsystem: tile
tags: [tile, power, gettext]
status: complete
requires: []
provides:
  - "The source subtitle without a wattage: \"a device\""
affects: [tile]
tech-stack:
  added: []
  patterns: []
key-files:
  created: []
  modified:
    - usbee@bitcreed.us/src/device-store.js
    - usbee@bitcreed.us/src/tile-policy.js
    - tests/shell-text.test.js
    - CHANGELOG.md
    - po/usbee@bitcreed.us.pot
decisions:
  - "A sourcing port without a usable wattage or a non-PD power mode reads \"Powering / a device\""
plan_head_before: 8e44863d6b83f3fc89e3907cf2fffaeb49ddf2de
plan_head_after: 2230ab1242bfb07def192b89a3a6494e8468174f
actuals:
  tokens: 2924
  tasks: 1
  commits: 1
completed: 2026-12-24
---

# Quick Task 261224-h7f Plan 01: Powering Without a Wattage Summary

The tile reads "Powering / a device" when usbeehive reports no wattage for a port that powers its partner; before, the subtitle was an em-dash.

## Task

| Task | Result | Commit |
|------|--------|--------|
| 1 | New source subtitle, two corrected comments, runtime tests, changelog entry, regenerated template | 2230ab1 |

## Verification

- Before the fix, exactly the two cases marked in the plan failed (USB PD and no power mode, both without a wattage). The other cases passed.
- After it, all 19 `tests/*.test.js` suites pass.
- The template equals a fresh `xgettext` run except for `POT-Creation-Date`. Its diff holds only the date, line references and the msgid "a device".
- Not checked live: the tile needs a Shell restart, which this item must not do.

## Deviations from Plan

None - plan executed exactly as written.

## Self-Check: PASSED

The five modified files are in commit 2230ab1, which is on master.
