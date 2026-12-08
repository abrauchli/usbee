---
phase: 05-migration-core
plan: 03
subsystem: property-rendering
tags: [gjs, devices6, property-policy, label-table, gettext]
status: complete

requires:
  - phase: 05-01
    provides: tests/property-policy.test.js split out of forward-compat, Devices6 wire boundary
provides:
  - src/property-policy.js tier sets (HIDDEN/DEDICATED/GATED/KNOWN_KEYS) keyed by Devices6 section.key
  - src/property-policy.js formatTypedValue(value, unit, separator), bare-gjs, string for every type
  - src/label-table.js labelForKey / formatValueForKey over section.key and typed values
affects: [05-06, 05-07]

actuals:
  tokens: 11964
  tasks: 2
  commits: 2
plan_head_before: 5b02707d8fd8b1e75faff39672daa3dc3b5fee90
plan_head_after: b6a70ea987f28aba55b88be1b3a6194405e2c51a

tech-stack:
  added: []
  patterns:
    - "Type dispatch for display values lives in the import-free property-policy.js (formatTypedValue) so bare gjs tests it; label-table.js only adds gettext labels, token tables and unit formatters"
    - "label-table.js wiring is asserted structurally on its source, since its gettext import keeps it out of bare gjs"

key-files:
  created: []
  modified:
    - usbee@bitcreed.us/src/property-policy.js
    - usbee@bitcreed.us/src/label-table.js
    - tests/property-policy.test.js

key-decisions:
  - "topology.parent_id and topology.hub_depth_raw are HIDDEN (planner choice, kept): an entry id and the raw depth mean nothing to a user"
  - "formatTypedValue appends a unit only to finite numbers (and BigInts); NaN renders as 'NaN' without a unit, strings never get a unit"
  - "Arrays of primitives join with the separator; any array holding an object, and any object, renders as JSON through a cycle- and BigInt-tolerant stringify that never throws"
  - "Brand and spec token labels (USB 3.2 Gen 1, Gen 2x1, 1.5 A) go through gettext with a Translators note saying they normally stay as they are, per the CLAUDE.md every-string-through-gettext rule"
  - "typec.orientation 'reverse' renders as 'reversed' (inferred wording); the plan named the tokens but not their labels"

requirements-completed: [MIG-04, MIG-11]

duration: 6min
completed: 2026-12-08
---

# Phase 05 Plan 03: section.key property tiers and typed labels Summary

The popover's property policy and label table now speak Devices6 `section.key` strings with typed values. A new import-free `formatTypedValue` turns any section value into a string, so no number, boolean, array or dict can reach `St.Label.text`. Unknown keys still land in the technical tier, with the raw key as label and the value verbatim.

## What was built

- **property-policy.js**: the four tier sets were re-keyed per consumer spec section 8.
  - HIDDEN has 7 keys.
  - DEDICATED has 30, including the former positional fields (identity.*, typec.port_number, link.speed_mbps, link.usb_version, power.*, power.pdos), the composite PD contract keys, trust.state and the Plan 05-06 captions.
  - GATED has 18 and the default tier 7.
  - Keys the spec drops appear in no set.
  - `formatTypedValue(value, unit = null, separator = ', ')` was added. The module still has zero imports.
- **label-table.js**:
  - `LABEL_SPECS` is re-keyed to section.key and keeps every v2.11.0 msgid. The cable e-marker and data-limit labels and their flag prose were deleted.
  - Token tables cover topology.connect_type, power.source, typec.billboard_state/_failures, typec.data_role, typec.power_op_mode, typec.orientation, cable.type, cable.current, cable.speed and link.capable_gen, using design spec tables 4.9-4.22.
  - Milliwatt keys go through `formatWatts(mw / 1000)` and Mbit/s keys through `formatRate`. A zero rate falls through to the generic path. power.declared_max_ma gets an 'mA' suffix.
  - Everything else goes through `formatTypedValue`. List items are joined with a gettext `', '` separator.
- **tests/property-policy.test.js** covers:
  - the tier examples, and that all 50 old spec-table keys now read as unknown (except power.source and kernel.quirks, whose key strings are unchanged in Devices6);
  - every value type in formatTypedValue, including BigInt and cyclic objects;
  - the label/tier step-lock, plus structural checks of label-table.js: the formatTypedValue import, the formatWatts( and formatRate( calls, the not_used and unsuccessful tokens, and that the old tokens and dropped labels are gone.

## Tasks

| Task | Name | Commit | Files |
|------|------|--------|-------|
| 1 | Tier sets keyed by section.key, plus bare-gjs formatTypedValue | 5d412a6 | property-policy.js, tests/property-policy.test.js |
| 2 | Label table keyed by section.key, token tables, typed formatValueForKey | b6a70ea | label-table.js, tests/property-policy.test.js |

TDD: Task 1's tests were written first and failed (RED, missing `formatTypedValue` export), then passed after the rewrite. As the plan expected, the step-lock section stayed red until Task 2.

## Verification

- Targeted: `gjs -m tests/property-policy.test.js` passes 93 checks, 0 failures.
- Full suite at plan end (`for t in tests/*.test.js; do gjs -m "$t"; done`): every file exits 0.
  - daemon-status 158, dbus-client 141, device-readers 57, forward-compat 174, link-verdict 223, notify-policy 31, property-policy 93, service-probe 88, store-mutations 40, wire-unpack 46.
  - Total: 1051 ok, 0 FAIL.
- Scratch smoke test outside the repo: label-table.js was loaded under bare gjs with gettext and formatWatts stubbed. Every key and value pair returned a string, for example:
  - `not_used` gives "not in use";
  - billboard failures with an unknown token give "no USB PD, not enough battery power, weird";
  - 65000 mW gives "65 W" and a 480 Mb/s floor "480 Mb/s";
  - a zero floor gives "0", and an unknown dict gives its JSON.
- Every acceptance grep in both tasks matches its EXPECT value. `grep -c Devices5` over the three files is 0.

## Deviations from Plan

None in scope. Two small calls the plan left open are recorded under key-decisions: the units-on-numbers-only rule and the 'reversed' wording. In a comment, I first quoted the label pair shape literally, and the step-lock regex matched it as a stray key. I reworded the comment before committing.

## Known Stubs

None. The generic property loop that consumes these modules is Plan 05-06's work. Until it lands, popover.js still calls `formatValueForKey` and `shouldRenderProperty` with the old flat keys from its current loop, which is expected mid-phase. The `.pot` regeneration for the new and removed msgids belongs to Plan 05-07.

## Threat Flags

None. T-05-07 is mitigated as planned: every typed value becomes a string, unknown keys fall to the tech tier, and this is tested under bare gjs.

## Self-Check: PASSED

- FOUND: usbee@bitcreed.us/src/property-policy.js, usbee@bitcreed.us/src/label-table.js, tests/property-policy.test.js
- FOUND: 5d412a6, b6a70ea (ancestors of HEAD)
