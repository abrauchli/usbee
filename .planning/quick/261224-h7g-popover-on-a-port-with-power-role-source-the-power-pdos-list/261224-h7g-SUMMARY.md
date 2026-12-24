---
phase: 261224-h7g
plan: 01
quick_id: 261224-h7g
subsystem: popover
tags: [popover, power, pdo, gettext]
status: complete
requires: ["261224-h7f"]
provides:
  - "pdoListOwner(power): whose capabilities power.pdos lists, 'partner' or 'charger'"
affects: [popover]
tech-stack:
  added: []
  patterns: []
key-files:
  created: []
  modified:
    - usbee@bitcreed.us/src/charging-policy.js
    - usbee@bitcreed.us/src/popover.js
    - tests/charging-policy.test.js
    - tests/forward-compat.test.js
    - CHANGELOG.md
    - po/usbee@bitcreed.us.pot
decisions:
  - "The PDO list is headed \"Partner PDOs\" on role source and \"Charger PDOs\" for every other or absent role"
  - "The partner's list has no source caption, because the daemon labels power.pdos as charger_claim for every role"
requirements-completed: [H7G-01, H7G-02, H7G-03]
plan_head_before: 2230ab1242bfb07def192b89a3a6494e8468174f
plan_head_after: 492fad00c716fe056dce72529c08db2040e7bc39
actuals:
  tokens: 5902
  tasks: 2
  commits: 2
completed: 2026-12-24
---

# Quick Task 261224-h7g Plan 01: Partner PDOs Summary

On a port that powers its partner, the popover heads the PDO list "Partner PDOs" without a caption; before, it read "Charger PDOs" with "charger claim".

## Tasks

| Task | Result | Commit |
|------|--------|--------|
| 1 | `pdoListOwner()` in `charging-policy.js`; heading and caption in `buildPdoListBlock` follow it | f97749e |
| 2 | Changelog entry, regenerated template, full suite | 492fad0 |

## Verification

- The new tests were seen failing first: the missing export in `charging-policy.test.js`, and three source-text guards in `forward-compat.test.js`.
- All 19 suites pass. `node --check` accepts `popover.js`.
- The template equals a fresh run of the AGENTS.md command except for its date. The only msgid change is the added "Partner PDOs".

## Open for the owner

`popover.js` loads only inside the Shell, so the result has not been seen on screen. After the next release is installed and a new login, connect a phone or power bank that this computer powers over USB-C and that advertises PDOs, and expand the port's row:

- The list is headed "Partner PDOs" with no caption.
- With a charger on the port it is headed "Charger PDOs" with "charger claim".

## Deviations from Plan

None - plan executed exactly as written.

## Self-Check: PASSED
