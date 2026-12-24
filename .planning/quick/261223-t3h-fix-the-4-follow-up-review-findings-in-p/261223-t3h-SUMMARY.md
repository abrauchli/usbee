---
phase: 261223-t3h
plan: 01
quick_id: 261223-t3h
subsystem: dbus-client, empty-state, preferences tests
tags: [dbus, notifications, clipboard, tests]
status: complete
requires: []
provides:
  - "Waiting verdicts that follow a reconnected event"
  - "One new proxy construction for an appearance skipped by a failed one"
  - "A copy button for the release address in the too-new state"
  - "Source-text guards over the late-reply checks in prefs.js"
affects: [notifications, popover, preferences]
tech-stack:
  added: []
  patterns:
    - "Every per-id store takes its moves from idMoves(), now including _waitingVerdicts"
key-files:
  created: []
  modified:
    - usbee@bitcreed.us/src/dbus-client.js
    - usbee@bitcreed.us/src/empty-state.js
    - usbee@bitcreed.us/stylesheet.css
    - tests/dbus-client.test.js
    - tests/service-probe.test.js
    - tests/daemon-status.test.js
    - CHANGELOG.md
    - po/usbee@bitcreed.us.pot
key-decisions:
  - "A waiting verdict is one record whose id can change; its waiter compares the record, not the verdict"
  - "The release address gets a copy button like its sibling states, not a button that opens a browser"
  - "prefs.js stays as it is; its late-reply checks are guarded by source text"
actuals:
  tokens: 8956
  tasks: 3
  commits: 4
plan_head_before: 4396f9f0fa3b441d587dd47ab59b2423bf1502d5
plan_head_after: 4b7616599db17f0cb92bc0e97bdd5e2cac61c15f
completed: 2026-12-23
---

# Quick Task 261223-t3h Plan 01: Follow-up Review Findings Summary

Waiting warnings follow a dock to its new ids, a daemon that restarts during a failed connect is found again, the release address has a copy button, and tests guard the late-reply checks in the preferences.

## Findings

All four still applied and are fixed; none was skipped.

| ID | Fix | Commit |
|----|-----|--------|
| F1 | `_moveWaitingVerdicts()` renames the waiting records with `idMoves()` on a `reconnected` event | e6eef0d |
| F2 | `_appearedAgain` remembers an appearance skipped during a construction; the error branch makes up for it once | 174d107 |
| F4 | 13 checks in `tests/service-probe.test.js` over the daemon row of `prefs.js` | 5cfecb6 |
| F3 | `buildCopyRow()` serves the command rows and the release address, whose button is named "Copy address" | 4b76165 |

## Verification

- F1: 5 checks failed before the fix and pass after it. The cases for `cleared`, `removed` and swapped ids passed before as well, as the plan expected.
- F2: 3 checks failed before the fix and pass after it.
- F3: 5 checks failed before the fix and pass after it.
- F4: the checks pass on the unchanged code. Each of the 6 removals in the plan, made in a temporary copy, fails the suite. So do 9 further ones (single conditions, a commented-out guard, a dropped assignment). Reordering the conditions passes.
- The template equals a fresh run of the AGENTS.md command except for its date. The only msgid change is the added "Copy address".
- Full suite, run once at the end: 19 of 19 suites pass.

## Deviations from Plan

**1. [Commit guard] Work is on a branch, not on `master`**
- **Issue:** the commit guard treats `master` as protected, and the project config does not set `git.allow_default_branch_commits`.
- **Action:** all four commits are on `gsd/quick-261223-t3h`, created from 4396f9f in the main working tree, which still has it checked out. The config was not changed.
- **To land it:** fast-forward `master` to the branch.

Otherwise the plan was executed as written.

## Open

- **Not tried in a live Shell.** `empty-state.js` loads only there, so the copy button is covered by source-text checks, a syntax check and one reading of the diff. The human check from the plan remains: after the next release is installed and the user has logged in again, stop usbeehived, open the popover, expand "Show details" and press the copy button. The checkmark shows for 1.5 seconds and the clipboard holds the `systemctl` command.

## Known Stubs

None.

## Self-Check: PASSED
