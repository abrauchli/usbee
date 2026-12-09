---
phase: 06-charging
plan: 02
subsystem: tile, popover, verdict-text
tags: [gjs, charging, battery, ucsi, gettext, tile]

requires:
  - phase: 06-charging
    plan: 01
    provides: zero-import charging-policy.js, battery.charge_behaviour token map, Features gate
provides:
  - "CALM_BATTERY_CODES, KNOWN_CHARGING_CODES, NON_PD_POWER_MODES, nonPdPowerMode, trustedPower in charging-policy.js"
  - "on_battery and battery tile tiers; charging_issue carries code; power tier carries nonPdMode and reads through trustedPower"
  - "popover contract row guarded by trustedPower; Power mode row and pd_revision suppression on non-PD ports"
  - "gettext row and notification text for the eight new charging codes"
  - "CHANGELOG [Unreleased] Phase 6 entries; regenerated .pot"
affects: [phase-07, phase-08, release-3.0.0]

actuals:
  tokens: 20223
  tasks: 3
  commits: 4
plan_head_before: 81b446e912ae55959d76335a9ffedde896578fac
plan_head_after: 03259d2eec29c771ca8b41ec1aa121a36b7041cc

tech-stack:
  added: []
  patterns:
    - "Every reader of requested_mw / contract_mv / requested_ma goes through trustedPower(power)"
    - "Shared code sets live in charging-policy.js; gettext modules import them instead of re-listing codes"
    - "Tile msgids in device-store.js are literal strings identical to the row msgids (no import cycle), merged by xgettext"

key-files:
  created: []
  modified:
    - usbee@bitcreed.us/src/charging-policy.js
    - usbee@bitcreed.us/src/tile-policy.js
    - usbee@bitcreed.us/src/device-store.js
    - usbee@bitcreed.us/src/popover.js
    - usbee@bitcreed.us/src/label-table.js
    - usbee@bitcreed.us/src/property-policy.js
    - usbee@bitcreed.us/src/verdict-text.js
    - tests/charging-policy.test.js
    - tests/device-readers.test.js
    - tests/property-policy.test.js
    - tests/notify-policy.test.js
    - CHANGELOG.md
    - po/usbee@bitcreed.us.pot

key-decisions:
  - "[inferred] Tile wording: on_battery_with_charger reads 'On battery / charger connected' with no wattage; a calm code reads 'Battery' over its state, battery_full as 'Full'"
  - "[inferred] The battery tier picks the lowest-numbered Type-C port carrying a calm code (absent port number last)"
  - "[inferred] A distrusted PD port with no battery code keeps the em-dash wattage in the tile"
  - "[inferred] No explanatory 'contract not reported reliably' row; the contract row is simply absent"
  - "[inferred] charger_held_back is rendered from its spec row (notice, hedged); known but not calm, so it never changes the tile"
  - "[inferred] charging_on_hold names the behavior through label-table.js's battery.charge_behaviour token map"
  - "[inferred] The sink_limit 'Often a battery charge limit.' hedge is dropped"
  - "[inferred] Muting stays per (id, family): muting the on-battery warning also silences the port's other charging warnings; the CHANGELOG says so"

patterns-established:
  - "trustedPower at every reader of the UCSI operating point (tile-policy.js rankPowerPort and Tier 0, popover contract row)"

requirements-completed: [CHG-02, CHG-03, CHG-04, CHG-05]

coverage:
  - id: D1
    description: "Calm battery codes give the battery tier ahead of the power tier; warnings and data-rate warnings outrank them; port ordering; on_battery tier with no wattage"
    requirement: CHG-02
    verification:
      - kind: unit
        ref: "tests/device-readers.test.js#a calm battery code gives the battery tier, not a low wattage"
        status: pass
      - kind: unit
        ref: "tests/device-readers.test.js#warnings outrank a calm battery code"
        status: pass
      - kind: unit
        ref: "tests/device-readers.test.js#battery tier port ordering"
        status: pass
      - kind: unit
        ref: "tests/device-readers.test.js#on_battery_with_charger (CHG-03, CHG-04)"
        status: pass
      - kind: unit
        ref: "tests/charging-policy.test.js#CALM_BATTERY_CODES and KNOWN_CHARGING_CODES"
        status: pass
    human_judgment: false
  - id: D2
    description: "Contract trust: distrusted figures stripped at both readers; absent contract_trusted keeps the figures; contract_trusted never a row"
    requirement: CHG-04
    verification:
      - kind: unit
        ref: "tests/charging-policy.test.js#trustedPower"
        status: pass
      - kind: unit
        ref: "tests/device-readers.test.js#contract trust (CHG-04)"
        status: pass
      - kind: unit
        ref: "tests/property-policy.test.js#contract trust and non-PD rows (CHG-04, CHG-05)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Non-PD ports: nonPdMode on the power tier, Power mode row in the popover, power_op_mode and pd_revision skipped in the loop, 'USB default power' wording"
    requirement: CHG-05
    verification:
      - kind: unit
        ref: "tests/charging-policy.test.js#NON_PD_POWER_MODES and nonPdPowerMode"
        status: pass
      - kind: unit
        ref: "tests/device-readers.test.js#non-PD current level (CHG-05)"
        status: pass
      - kind: unit
        ref: "tests/property-policy.test.js#property-policy and label-table stay in step"
        status: pass
    human_judgment: false
  - id: D4
    description: "Gettext text for the eight new charging codes and the on-battery notification on the single verdict path with its (id, family) mute"
    requirement: CHG-03
    verification:
      - kind: unit
        ref: "tests/notify-policy.test.js#verdict-text.js covers every parity code"
        status: pass
      - kind: unit
        ref: "tests/notify-policy.test.js#on_battery_with_charger rides the single verdict path (CHG-03)"
        status: pass
    human_judgment: false
  - id: D5
    description: "Tile, rows and notification render correctly on real laptop hardware after a Shell restart (calm states, a real on-battery notification and its mute in prefs, a non-PD port, a distrusted UCSI port)"
    requirement: CHG-02
    verification: []
    human_judgment: true
    rationale: "device-store.js, popover.js, verdict-text.js and the notifier import gnome-shell resources and cannot run under bare gjs; rendering needs a Shell restart on real hardware, which the executor never does to the user's Shell or usbeehived"

duration: 5min
completed: 2026-12-08
status: complete
---

# Phase 6 Plan 02: Charging codes, contract trust and non-PD power Summary

**The tile now shows calm battery states as "Battery / Charging paused" where it used to show "Charging / up to 7 W". A laptop running on battery with a charger plugged in reads "On battery / charger connected", with no wattage, and raises one notification through the single verdict path. UCSI figures the daemon distrusts never show as a contract. Ports without USB PD show "USB default power", "1.5 A" or "3.0 A" instead of a contract or PD revision row.**

## Performance

- **Duration:** 5 min
- **Started:** 2026-12-08 (plan ledger base 81b446e)
- **Completed:** 2026-12-08
- **Tasks:** 3 of 3
- **Files modified:** 13

## Accomplishments

- `charging-policy.js` (still zero imports) gains `CALM_BATTERY_CODES` (6), `KNOWN_CHARGING_CODES` (13), `NON_PD_POWER_MODES`, `nonPdPowerMode(device)` and `trustedPower(power)`. `trustedPower` strips exactly `requested_mw`, `contract_mv` and `requested_ma` when `contract_trusted === false`, never modifies its input, and returns `{}` for non-objects.
- `tile-policy.js` adds tiers in this order: `on_battery`, then `charging_issue` (now carrying `code`), `slow_link`, `battery` (calm code, lowest port number) and finally `power` (with `nonPdMode`). Every wattage read goes through `trustedPower`. `device-store.js` maps these to "On battery / charger connected", "Battery / <state>", and the non-PD level as the subtitle when no wattage is known.
- `popover.js` builds the contract row from `trustedPower(sections.power)`. On a non-PD port it adds one always-visible "Power mode" row in its place, and the property loop skips `typec.power_op_mode` and `typec.pd_revision`. `power.contract_trusted` is dedicated, so it never shows as a raw row. In label-table.js, `default` now reads "USB default power".
- `verdict-text.js` renders the eight new codes from `code` and `facts`, adds `percentFact` and imports the shared known-code set. It also drops the `sink_limit` hedge. The on-battery case states only the charger's capability and never the requested figure.
- CHANGELOG `[Unreleased]` gains a `### Added` section with two entries and three new `### Changed` entries. The `.pot` was regenerated with the exact CLAUDE.md command, and its header still reads `Project-Id-Version: USBee`.

## Task Commits

1. **Task 1: battery and on-battery tiers, trusted wattage, non-PD level (tracer, TDD)**: `d3d8990` (test, RED), `a0e9a40` (feat, GREEN)
2. **Task 2: popover power rows**: `d3df835` (feat)
3. **Task 3: verdict text, CHANGELOG, .pot**: `03259d2` (feat)

The tracer gate ran in auto mode: Task 1's three verify commands re-ran green before Task 2 started.

## Full-suite run (end of plan)

`sh -c 'for t in tests/*.test.js; do gjs -m "$t" > /dev/null || exit 1; done'` exits 0. Per-file counts, read raw through `rtk bypass`:

| Suite | ok | FAIL | 06-01 baseline |
|-------|----|------|----------------|
| charging-policy | 197 | 0 | 111 |
| daemon-status | 159 | 0 | 159 |
| dbus-client | 208 | 0 | 208 |
| device-readers | 105 | 0 | 57 |
| forward-compat | 217 | 0 | 217 |
| interface-sweep | 48 | 0 | 48 |
| link-verdict | 293 | 0 | 293 |
| notify-policy | 129 | 0 | 109 |
| property-policy | 111 | 0 | 101 |
| service-probe | 88 | 0 | 88 |
| store-mutations | 48 | 0 | 48 |
| verdict-mutes | 63 | 0 | 63 |
| wire-unpack | 46 | 0 | 46 |

Every acceptance grep for all three tasks passes. The gettext modules that bare gjs cannot load (popover, device-store, label-table, verdict-text) also pass a `node --check` syntax check.

## Decisions Made

Inferred decisions from this plan's objective, carried as written (all reversible wording or presentation):
- Tile wording: "On battery / charger connected" for `on_battery_with_charger`, with no wattage. A calm code reads "Battery" over "Charging paused", "Charge limit reached", "Charge limited by firmware", "Charging on hold" or "Not charging". `battery_full` reads "Full", so the tile does not say "Battery / Battery full".
- The battery tier picks the lowest-numbered Type-C port carrying a calm code.
- A distrusted PD port with no battery code keeps the em-dash wattage in the tile.
- No "contract not reported reliably" row is added.
- `charger_held_back` is rendered from its spec row. It is known but not calm, so it never changes the tile.
- `charging_on_hold` names the behavior through the `battery.charge_behaviour` token map.
- The `sink_limit` hedge sentence is dropped.
- Muting stays per (`id`, `family`). The CHANGELOG says so.

Carried from Plan 06-01:
- Empty ports show the battery block too.
- `featureSet` lives in `wire-unpack.js`; Phases 7-8 call `store.hasFeature(name)`.
- On an owner change, Features is read from the same owner after its Version passes.
- The popover-open GetDevice refresh is included.
- `unknown` status, behavior and type, a start threshold of 0, and a start threshold at or above the end threshold are all omitted.

Also decided during execution:
- `nonPdPowerMode` requires a string token, so a non-string `power_op_mode` is null and never matches the set.
- On a non-PD port with no wattage, the unknown-direction power tier ("USB-C") and the source tier ("Powering") also take the current level as their subtitle, as the plan says for all three branches.

## Deviations from Plan

None in scope. Process notes:
- **Protected-branch guard.** As in 06-01, commits land on `master` per the orchestrator's sequential dispatch (`branching_strategy: none`). No config was changed.
- **TDD Task 1** has a RED `test(06-02)` commit and a GREEN `feat(06-02)` commit, which makes 4 commits for 3 tasks.
- **.pot diff scope.** Besides `POT-Creation-Date` and line references, the diff has the msgids that Plans 06-01 (the battery block labels and token maps) and 06-02 added. It also drops "Often a battery charge limit.". Some existing msgids ("USB-C", "charging", "Battery", "USB default", "Limited by the hub %s") moved position because xgettext orders by first occurrence. Their text is unchanged.

## Issues Encountered

None.

## Human UAT (not a plan task)

These need a Shell restart on real hardware running usbeehive 0.13.0 or later. The executor never restarts the user's Shell or usbeehived.
1. **Battery row and tile states (CHG-01, CHG-02):** on a laptop with Type-C ports, expand a port and check the Battery row ("80%, not charging (BAT0)"). Check that its threshold, charge type and AC rows appear only for keys the daemon sends, and that the capacity is current on each open. With a charge limit reached or charging paused, check that the tile reads "Battery / Charge limit reached" or "Battery / Charging paused" and that the port row reads the same state with its detail sentence.
2. **On-battery notification (CHG-03):** run on battery with a charger attached (for example a charger too weak for the load). Check that one notification reads "USB-C Port N — Charger connected but running on battery", that the tile reads "On battery / charger connected", and that muting it lists the port under "Charging warnings muted" in the preferences window.
3. **Non-PD port (CHG-05):** attach a non-PD charger or device. Check that the port shows "Power mode: USB default power" (or 1.5 A / 3.0 A), with no contract, `contract_trusted` or PD revision row.
4. **Distrusted UCSI port (CHG-04, the Lenovo cases):** check that the port shows no PD contract row and the tile shows no negotiated wattage.

## Next Phase Readiness

Phase 6 is complete (2 of 2 plans), ready for verification and then Phase 7. The `.pot` and CHANGELOG are current for the phase. The version is unchanged; the coordinator's 3.0.0 release adds it after Phase 8.

## Self-Check: PASSED

- All 13 modified files exist; this SUMMARY exists.
- All four commits (`d3d8990`, `a0e9a40`, `d3df835`, `03259d2`) are ancestors of HEAD.
- The full suite exits 0, and every task's acceptance greps pass.
