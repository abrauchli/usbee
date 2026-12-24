---
phase: 261223-lio
plan: 01
quick_id: 261223-lio
status: complete
completed: 2026-12-23
subsystem: verdict sentences, translation template
tags: [gjs, gettext, charging, display, network]
provides:
  - "Charging, display and network sentences that state only what the daemon reported"
  - "limitingHubText(facts, headlineOf), the one composer of the limiting-hub sentence"
key-files:
  created: []
  modified:
    - usbee@bitcreed.us/src/verdict-text.js
    - tests/shell-text.test.js
    - tests/entry-kinds.test.js
    - po/usbee@bitcreed.us.pot
decisions:
  - "cable_no_emarker without requested_ma gives the short sentence; contract_ma is never a fallback"
  - "The refresh-shortfall sentence applies to every culprit, adapter included"
actuals:
  tasks: 3
  commits: 3
plan_head_before: 3a8e94be74ee07828a26bf4fac8159169bd933e2
plan_head_after: a42aa376bac751950c12b138a1fd32d5717e314d
---

# Quick task 261223-lio: Fix 8 verified review findings Summary

The charging, display and Ethernet sentences no longer name the wrong current, state a guess as a fact, call a request a draw, or call a larger picture "below" a smaller one.

## Findings

All 8 still applied; none was skipped.

| ID | Result | Commit |
|----|--------|--------|
| F1 | "held to" shows `requested_ma` (3 A), not `contract_ma` (5 A); popover row and notification title | 1cb138b |
| F2 | "No cable e-marker visible", with and without the figure | 1cb138b |
| F3 | "Device requests 45 W of a 100 W contract"; the short variant is a request too | 1cb138b |
| F4 | `fine` reads "Charging at up to 65 W" | 1cb138b |
| F5 | `unknown_mode` with a live mode reads "The monitor's top mode is not known" | 77afe34 |
| F6 | A live picture at least as large as the top mode's gets one neutral sentence, for both below-top codes | 77afe34 |
| F7 | "below the 1 Gb/s the adapter advertises", in every case | 77afe34 |
| F8 | `limitingHubText()` serves the Link and the Ethernet Detail row | 77afe34 |

Template regenerated in a42aa37: six reworded msgids and two new ones. "Running below the top mode the monitor supports" moved, because its branch now comes first. No extra msgids from the sibling item.

## Assertions seen failing before the fix

Task 1 (the row read "Cable has no e-marker; charging held to 5 A"):

- no e-marker names the requested 3 A, not the 5 A of the contract
- no e-marker without a requested current never falls back to the contract
- the notification title carries the same sentence
- sink_limit words the requested power as a request
- sink_limit without the requested power is still a request
- fine gives the contract as an upper bound

Task 2:

- unknown_mode with a live mode blames the top mode
- a larger picture is never "below" the top mode
- adapter_limit by the adapter at a larger picture is neutral too
- adapter_limit by an unknown culprit at a larger picture is neutral too
- the same picture at a lower refresh rate is neutral
- the advertised maximum is what the adapter advertises
- networkLinkRowText calls limitingHubText(facts, headlineOf) (entry-kinds, source guard)
- verdict-text.js has _('Limited by the hub %s') exactly once (entry-kinds, source guard)

The cases for unchanged sentences and for the hub sentence passed before and after.

## Verification

- Targeted suites after each task: exit 0.
- Full run of all 19 `tests/*.test.js` suites: exit 0.
- The template equals a fresh extraction apart from the creation date, and passes `msgfmt --check-format`.
- Not checked live: the popover needs a Shell restart, which this item must not do.

## Deviations from Plan

None in the code. The template was committed after its own checks, while the full test run was still waiting for room; that run then passed on the same tree.

`CHANGELOG.md` has no entry for these sentences: the plan does not list the file. The `[Unreleased]` section becomes the release notes, so one is worth adding before the next release.

## Self-Check: PASSED

The four modified files and the commits 1cb138b, 77afe34 and a42aa37 exist on the branch.
