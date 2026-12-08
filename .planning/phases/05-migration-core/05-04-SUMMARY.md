---
phase: 05-migration-core
plan: 04
subsystem: link-verdict
tags: [gjs, devices6, verdicts, topology, bare-gjs-tests]

requires:
  - phase: 05-migration-core plan 01
    provides: src/wire-unpack.js verdictOf(device, family), the Devices6 store entry shape
provides:
  - link-verdict.js reading the data_rate, hub_power and data_link verdicts and typed link / topology / typec / identity keys
  - deriveTopologyInfo(device, byId) for the hub-depth and topology.via captions
  - dataLinkForPort(port, byId) for the data_link cable_limit row
  - Devices6-shaped fixtures in tests/link-verdict.test.js (no flat-shape fixture left)
affects: [05-05, 05-06]

actuals:
  tokens: 23900
  tasks: 2
  commits: 2
plan_head_before: 7cc2713fb9b3b1b1de9cd7cd9c5bec8be28431f7
plan_head_after: f41edcbfd125f9aa6fcf6de983e9c069bef8a48a

tech-stack:
  added: []
  patterns:
    - "sectionOf / numberOrNull / stringOrNull: typed reads that keep absent as null, never a 0 / '' default"
    - "Closed Map lookups from verdict code to style-class suffix; a token never becomes part of a class name"
    - "Tree walks over topology.parent_id are bounded (16 steps) and use a visited set"

key-files:
  created: []
  modified:
    - usbee@bitcreed.us/src/link-verdict.js
    - tests/link-verdict.test.js

key-decisions:
  - "deriveTopologyInfo ships only the generic tree-top via caption; on usbeehive 0.13.0 it stays inert on USB entries (inferred, 05-RESEARCH Open Question 1)"
  - "dataLinkForPort's cable_limit is the parity replacement for v2.11.0's Cable data limit row (inferred, 05-RESEARCH Open Question 3)"
  - "deriveCapabilityTile.negotiatedMbps is null when link.speed_mbps is absent; an unknown rate ranks below every known one in the tie-break, and subtitleKind reads 'unlinked'"
  - "An unknown data_rate code with severity warning still sets isWarning: the severity is the daemon's judgment"

patterns-established:
  - "link-verdict.js helpers take the unpacked store entry and no props map"

requirements-completed: [MIG-05, MIG-11]

coverage:
  - id: D1
    description: "The Link block reads the data_rate verdict (code, severity, culprit, limiting_hub_id, companion_missing) and typed link keys. No client-side SuperSpeed or connector inference is left."
    requirement: MIG-05
    verification:
      - kind: unit
        ref: "tests/link-verdict.test.js#deriveLinkInfo — the data_rate verdict, read and not derived"
        status: pass
    human_judgment: false
  - id: D2
    description: "The Hub block reads typed topology.hub_* keys, and overBudget is exactly the hub_power code over_budget"
    requirement: MIG-05
    verification:
      - kind: unit
        ref: "tests/link-verdict.test.js#deriveHubInfo — typed topology.hub_* keys; absent is not zero"
        status: pass
    human_judgment: false
  - id: D3
    description: "Alt-mode facts read typec.billboard_state, billboard_failures and billboard_altmodes without splitting strings"
    requirement: MIG-05
    verification:
      - kind: unit
        ref: "tests/link-verdict.test.js#deriveAltMode — typed billboard facts, with one actionable case"
        status: pass
    human_judgment: false
  - id: D4
    description: "The USB ID row is suppressed only when an ID key is absent or already in the headline; a present 0000 half is shown"
    requirement: MIG-05
    verification:
      - kind: unit
        ref: "tests/link-verdict.test.js#formatUsbId prints the lsusb form, or nothing at all"
        status: pass
    human_judgment: false
  - id: D5
    description: "The tile winner and its color use data_rate codes through closed maps with unchanged class suffixes; stylesheet.css is untouched"
    requirement: MIG-05
    verification:
      - kind: unit
        ref: "tests/link-verdict.test.js#every class the helper returns has a stylesheet rule behind it"
        status: pass
    human_judgment: false
  - id: D6
    description: "deriveTopologyInfo reports the external hub depth and the tree top's via headline with a bounded, cycle-safe walk; dataLinkForPort reaches the data_link verdict through usb_device_id"
    requirement: MIG-05
    verification:
      - kind: unit
        ref: "tests/link-verdict.test.js#deriveTopologyInfo — hub depth and the tree top's via, no id parsing"
        status: pass
      - kind: unit
        ref: "tests/link-verdict.test.js#dataLinkForPort — the data_link verdict of the port's USB entry"
        status: pass
    human_judgment: false
  - id: D7
    description: "Every link-verdict fixture is Devices6-shaped, with unknown-token and missing-key cases"
    requirement: MIG-11
    verification:
      - kind: unit
        ref: "sh -c 'for t in tests/*.test.js; do gjs -m \"$t\" > /dev/null || exit 1; done'"
        status: pass
    human_judgment: false

duration: 9min
completed: 2026-12-08
status: complete
---

# Phase 05 Plan 04: link-verdict reads Devices6 verdicts Summary

**`link-verdict.js` now reads the daemon's `data_rate`, `hub_power` and `data_link` verdicts and the typed `link`, `topology`, `typec` and `identity` keys. Every client-side derivation in consumer spec section 3 is gone. Two new helpers give the popover the external hub depth, the tree top's `topology.via` headline and a port's `data_link` verdict.**

## Performance

- **Duration:** about 9 min
- **Tasks:** 2 of 2
- **Files modified:** 2

## Accomplishments

- `deriveLinkInfo(device)` returns the `<interfaces>` shape from the plan. It takes the code (when known), severity, culprit, `limiting_hub_id` and `companion_missing` from the `data_rate` verdict, and the raw verdict comes back as `dataRate` for 05-05's text module. `isWarning` is set only by severity `warning`. Capability text comes from `formatRate(link.capable_speed_mbps)`.
- Deleted: `propsOf`, `intProp`, `deriveConnectorHint`, `PEER_STATES_KNOWN`, `SUPERSPEED_MBPS` / `HIGHSPEED_MBPS`, the `usb_link_degraded` check, the hub over-budget comparison, and the comma splitting in `deriveAltMode`.
- `deriveHubInfo` reads `topology.hub_*`. `overBudget` is true exactly when the `hub_power` code is `over_budget`, whatever the figures say.
- `formatUsbId` reads `identity`, and only absence means "no ID": a present `0000:0000` now renders.
- `KNOWN_VERDICTS` and `VERDICT_STYLE_SUFFIXES` are keyed by `at_capability` / `below_capability` / `degraded`. The suffixes are unchanged, so `stylesheet.css` and the tile strip list are as they were. Old CamelCase names map to no class.
- `deriveTopologyInfo(device, byId)` and `dataLinkForPort(port, byId)` are new. They parse no ids. The `parent_id` walk stops after 16 steps and uses a visited set (T-05-08).
- The module still loads under bare gjs. Its only import is `./wire-unpack.js`, which imports nothing.

## Task Commits

1. **Task 1: link, hub, alt-mode, headline and built-in helpers read verdicts; section 3 deletions**: `253226f` (feat)
2. **Task 2: USB ID, tile and color classes on tokens; topology and data_link helpers**: `f41edcb` (feat)

## TDD

- **Task 1 RED:** the new Devices6 sections ran against the old module: 118 ok, 58 FAIL. The failures were the planned assertions: no code read, no typed `link` keys, no culprit and no `companion_missing`. A crash in the old-shape tile section ended the run. Semantic assessment: a valid RED on the target behavior. After GREEN, every Task 1 section passed, and the only failures left were the old-shape ID and tile sections that the plan scheduled for Task 2.
- **Task 2 RED:** the first run was a load failure (the two new exports did not exist), which is not a valid RED. A rerun with temporary empty stubs gave 262 ok and 30 FAIL, all on the planned behavior: the `0000:0000` sentinel, `deriveTopologyInfo` and `dataLinkForPort`. The stubs were removed before implementing. After GREEN, 1 failure was left, a test bug (see Deviations).
- The test runner prints `ok` / `FAIL` lines, not TAP, so `check tdd-red-evidence` cannot parse it. The RED runs above are recorded from the real commands. This follows 05-03.
- A mutation check renamed the `at-capability` suffix, and the stylesheet-rule section went red (7 FAIL). Restored afterwards.

## Test Results

After each task: `gjs -m tests/link-verdict.test.js`. At plan end: `sh -c 'for t in tests/*.test.js; do gjs -m "$t" > /dev/null || exit 1; done'`, which exited 0 with 0 FAIL.

| Suite | ok |
|---|---|
| daemon-status | 158 |
| dbus-client | 141 |
| device-readers | 57 |
| forward-compat | 174 |
| link-verdict | 293 |
| notify-policy | 31 |
| property-policy | 93 |
| service-probe | 88 |
| store-mutations | 40 |
| wire-unpack | 46 |
| **Total** | **1121** |

link-verdict went from 223 checks to 293. The connector-hint section was deleted. The topology and data_link sections are new.

## Decisions Made

- **Inferred:** only the generic tree-top caption ships. On 0.13.0, `via` appears only on `typec_port` and `display` entries, so on USB rows the caption stays inert (Open Question 1).
- **Inferred:** `data_link` `cable_limit` replaces the old "Cable data limit" row (Open Question 3).
- `deriveCapabilityTile` now returns `negotiatedMbps: null` when `link.speed_mbps` is absent, as on the 0.13.0 keyboard and mouse. It no longer defaults to 0. device-store.js reads `negotiatedMbps` only under `subtitleKind === 'linked'`, where it is always a positive number, so no consumer changes.
- `hasLinkIssue` still includes `hub_power` `over_budget`, as the plan's behavior asks. Keeping a `notice` out of the tile's issue tier is device-store.js's job (05-02).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] The self-parent cycle test contradicted the contract**
- **Found during:** Task 2 GREEN
- **Issue:** The fixture put `parent_id` equal to its own id and also gave the entry its own `via`. By the contract, an entry's own `via` wins before any walk, so the assertion expected the wrong value.
- **Fix:** The self-loop moved onto the parent: a child walks up to a parent that names itself, and the result is null. An extra no-throw check covers an entry whose own `parent_id` is itself.
- **Files modified:** tests/link-verdict.test.js
- **Commit:** `f41edcb`

### Sequencing note

The data_rate token re-key of `KNOWN_VERDICTS` and `VERDICT_STYLE_SUFFIXES` landed in Task 1, not Task 2. `deriveLinkInfo` (Task 1) needs the new codes, and the style lookups share the same gate, so splitting them would have let the two drift for one commit. Porting `deriveCapabilityTile` off the deleted `intProp`/`propsOf` also had to land in Task 1 so the module still loaded. Task 2 then covered the sentinel change, the tile tests, and the two new helpers.

### Branch note

Both commits are on `master`. `git.base-branch --is-protected master` returns true, but this was the sequential main-tree dispatch with `branching_strategy: none`, and plans 05-01 to 05-03 committed to master the same way.

## Known Stubs

None.

## Runtime note

`popover.js` still imports `propsOf`, and it calls the helpers with a props map. The running extension can't load the popover module until Plan 05-06 rewrites it. The plan accepts this development state (spec section 10: intermediate states are never released). popover.js was not edited.

## Self-Check: PASSED

- FOUND: usbee@bitcreed.us/src/link-verdict.js
- FOUND: tests/link-verdict.test.js
- FOUND: 253226f
- FOUND: f41edcb
