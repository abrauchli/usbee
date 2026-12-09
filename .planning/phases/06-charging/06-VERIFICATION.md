---
phase: 06-charging
verified: 2026-12-08T20:00:00Z
status: human_needed
score: 4/4 must-haves verified
covered_files:
  - ".planning/phases/06-charging/06-01-PLAN.md"
  - ".planning/phases/06-charging/06-01-SUMMARY.md"
  - ".planning/phases/06-charging/06-02-PLAN.md"
  - ".planning/phases/06-charging/06-02-SUMMARY.md"
  - "CHANGELOG.md"
  - "po/usbee@bitcreed.us.pot"
  - "tests/charging-policy.test.js"
  - "tests/dbus-client.test.js"
  - "tests/device-readers.test.js"
  - "tests/notify-policy.test.js"
  - "tests/property-policy.test.js"
  - "usbee@bitcreed.us/dbus-iface.xml"
  - "usbee@bitcreed.us/src/charging-policy.js"
  - "usbee@bitcreed.us/src/dbus-client.js"
  - "usbee@bitcreed.us/src/device-store.js"
  - "usbee@bitcreed.us/src/label-table.js"
  - "usbee@bitcreed.us/src/popover.js"
  - "usbee@bitcreed.us/src/property-policy.js"
  - "usbee@bitcreed.us/src/tile-policy.js"
  - "usbee@bitcreed.us/src/tile.js"
  - "usbee@bitcreed.us/src/verdict-text.js"
  - "usbee@bitcreed.us/src/wire-unpack.js"
covered_digest: "v4:sha256:4aac0f16af8c3b3015f1bca1820acec4e2de6d5c715931a75ec35d702f294298"
behavior_unverified: 0
overrides_applied: 0
human_verification:
  - test: "Battery row and tile states on a laptop (CHG-01, CHG-02). After a Shell restart on real hardware with usbeehive 0.13.0 or later, expand a Type-C port. Reach a charge limit or a paused charge."
    expected: "A Battery row such as '80%, not charging (BAT0)'. Threshold, charge type, behavior and AC rows appear only for keys the daemon sends. The capacity is current on every popover open. The tile reads 'Battery / Charge limit reached' or 'Battery / Charging paused', and the port's Charging row reads the same state with its detail sentence."
    why_human: "Needs a Shell restart and a real battery. The St widget tree, the gettext rendering inside gnome-shell and the GetDevice refresh on open cannot load under bare gjs. popover.js, device-store.js, verdict-text.js and tile.js are covered by source guards only."
  - test: "On-battery notification and mute (CHG-03). Run on battery with a charger attached, for example a charger too weak for the load."
    expected: "One notification titled 'USB-C Port N - Charger connected but running on battery'. The tile reads 'On battery / charger connected' with no wattage. Muting it lists the port under 'Charging warnings muted' in the preferences window, and a second occurrence stays silent."
    why_human: "A real MessageTray notification and a live daemon warning. The policy path is unit-tested, but the actual toast and the prefs window need a running Shell."
  - test: "Non-PD port (CHG-05). Attach a non-PD charger or device."
    expected: "The port shows 'Power mode: USB default power' (or 1.5 A / 3.0 A) and no PD contract, contract_trusted or PD revision row, with show-technical-details both off and on. The tile subtitle names the current level, not a wattage."
    why_human: "Needs a real non-PD partner and the rendered popover."
  - test: "Distrusted UCSI port (CHG-04, the Lenovo cases). Use a port whose daemon reading carries contract_trusted false."
    expected: "No PD contract row and no negotiated wattage in the tile. A trusted or unreported port is unchanged."
    why_human: "Needs the real UCSI hardware path. The trust stripping itself is unit-tested."
  - test: "Re-read of Features on popover open (WR-04 fix). Make the first Features read fail (for example restart usbeehived under load), then open the popover."
    expected: "A failed read is logged once in the journal. The next popover open reads Features again, and the Battery row appears in place once it succeeds."
    why_human: "Review fix 06-REVIEW-FIX.md marks this as a new async path not exercised against a real Shell. The dbus-client tests use a proxy double."
---

# Phase 6: Charging Verification Report

**Phase Goal:** Laptop users get an honest answer to "why is my laptop charging slowly?": battery-aware states replace misleading low-wattage diagnoses, the one actionable case (running on battery with a charger attached) is notified, and untrusted or non-PD power data is never presented as a negotiated contract. This phase also introduces the `Features` read-side gate, first used for `battery`, which Phases 7 and 8 reuse.
**Verified:** 2026-12-08
**Status:** human_needed
**Re-verification:** No, initial verification

All automated evidence supports the goal. Every remaining item needs a Shell restart or real laptop hardware, as the task statement anticipated, so none is marked failed.

## Goal Achievement

### Observable Truths

The four ROADMAP success criteria are the contract. The plan `must_haves` are merged into them.

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | SC1: On a Type-C port where the daemon lists `battery` in `Features`, the port shows a battery row (name, status, capacity, thresholds, behavior, type, AC online). Where `battery` is not listed, no row appears and nothing errors. | VERIFIED | `Features` is declared in `dbus-iface.xml` and in `IFACE_XML` (byte-equality guard in forward-compat passes). It is read through `_readDaemonProperty` on first construction (proxy cache) and on every owner change (after the Version gate) in `dbus-client.js`. `featureSet` normalizes it, `store.setFeatures` holds a copy, and `hasFeature` is the gate. The vanish path clears it. `popover.js` `buildRenderContext` reads `store.hasFeature('battery')` into `ctx.battery`, and `buildBatteryBlock` renders `batteryRowParts(device, ctx.battery)`. My spot check under gjs: the feature flag `false` gives `null`; a BAT0 fixture gives `{name, status not_charging, capacityPct 80, endPct 80, chargeType standard, acOnline true}` with absent keys null (omitted, not 0). Nothing is gated on `Version`. `battery.*` keys are dedicated in `property-policy.js`, so no raw rows leak. |
| 2 | SC2: While the battery is full, at its limit, paused, held by firmware or on hold (the new `charging` codes), the tile and port row read "Charging paused", "Charge limit reached" or the matching state, built from `code` and `facts`, not a low-wattage diagnosis. | VERIFIED | `tile-policy.js` `deriveChargingTier` returns `{tier:'battery', code}` for the six `CALM_BATTERY_CODES` ahead of the power tier. Spot check: a `charge_paused` port with `requested_mw` 7000 and `contract_mw` 140000 gives `tier: battery`, not `power`. `device-store.js` `deriveTileText` maps it to "Battery" over `batteryStateLabel`. `verdict-text.js` `chargingRowText` has cases for all eight codes (`battery_full`, `charge_limit_reached`, `charge_paused`, `firmware_charge_limit`, `charging_on_hold`, `not_charging`, `on_battery_with_charger`, `charger_held_back`), built from facts through `percentFact`, `chargeThresholds` and `token`. Unknown codes fall back to the daemon text, and known codes never show it. The `sink_limit` hedge sentence is removed. Severity stays the daemon's: a warning is caught by Tier 0 first. Review fixes WR-02 (NaN, negative and infinite figures treated as unknown), WR-03 (`unknown` behavior token omitted) and IN-03 (start < end rule) are in the code and tested. |
| 3 | SC3: Running on battery with a charger raises one `on_battery_with_charger` notification through the single verdict path. Muting it for that (`id`, `family`) silences it, and the mute appears in the preferences window. | VERIFIED | `verdictNotificationText` handles `family === 'charging' && KNOWN_CHARGING_CODES.has(code)`, giving "USB-C Port N - Charger connected but running on battery". `isNotifiableVerdict` is code-agnostic (warning severity only), and `notify-policy.test.js` covers the raise, the `updated` info non-event, and `isVerdictMuted` per (`id`, `family`). `prefs.js` already lists charging mutes as "Charging warnings muted". The tile shows "On battery / charger connected" with no wattage. WR-01 fix: the on-battery warning is searched across the whole device list first, so an earlier device's `cable_limit` cannot hide it. Spot check confirms `tier: on_battery`. The actual toast and prefs row in a live Shell are in human verification. |
| 4 | SC4: A port whose `power.contract_trusted` is false shows no negotiated wattage. A port without USB PD shows "USB default power", "1.5 A" or "3.0 A" with no contract, `contract_trusted` or PD-revision row. | VERIFIED | `trustedPower` strips `requested_mw`, `contract_mv` and `requested_ma` only when `contract_trusted === false`. It leaves the input unmodified, and an absent value is unknown. It is applied at both readers, `tile-policy.js` (spot check: distrusted sink gives `watts: null`, `sinkLimited: false`) and the `popover.js` contract row. `nonPdPowerMode` plus the `populateDeviceRowMenu` branch swap the contract row for one "Power mode" row. `buildPropertyLoop` skips `typec.power_op_mode` and `typec.pd_revision` on a non-PD port. `power.contract_trusted` is a dedicated key, so it never renders as a row. `label-table.js` reads "USB default power". The tile shows the level label when the wattage is null. Spot check: `typec_1_5a` with no request gives `nonPdMode: typec_1_5a`, `watts: null`. |
| 5 | Plan truth: `Features` is read once per daemon instance before the first snapshot renders, from the same owner that passed the Version gate, never gated on `Version`, and the read-side gate is reusable (`store.hasFeature`). | VERIFIED | `_markRunning(features)` calls `setFeatures` before `setDaemonRunning(true)` and the first snapshot. The owner path reads Version, then Features, from the same owner with staleness guards and the in-flight marker held until the Features reply (`dbus-client.js` lines 433-461). A transient failure is logged and flagged, and `refreshFeatures` re-reads on popover open (WR-04). `dbus-client.test.js` passes (219 ok) and covers first construction, garbage Features, vanish, the owner path, a failed read and a departed owner. |
| 6 | Plan truth: Opening the popover refreshes battery-carrying Type-C entries with GetDevice, with no timer or polling. The battery section is display-only. | VERIFIED | `tile.js` open handler calls `refreshEntries(batteryPortIds(...))`, which issues async `GetDeviceRemote` per id. There is no timer. `batteryPortIds` is unit-tested, and my spot check returned the expected id. No tier, verdict or notification is derived from `battery.*`, and `charging-policy.js` has zero imports and no `/sys` access. |
| 7 | Plan truth: CHANGELOG `[Unreleased]` and the `.pot` are updated with the exact command. The version is unchanged. | VERIFIED | `CHANGELOG.md` has the `### Added` and `### Changed` bullets under the single `[Unreleased]`. The `.pot` contains `msgid "Charging paused"` and `msgid "USB default power"`, and the header still reads `Project-Id-Version: USBee`. There is no version bump. |

**Score:** 4/4 roadmap success criteria verified (7/7 including plan-level truths). 0 present-but-behavior-unverified at the policy level.

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `usbee@bitcreed.us/src/charging-policy.js` | Zero-import battery, trust and non-PD decisions | VERIFIED | 235 lines, no imports. Exports `batteryRowParts`, `batteryPortIds`, `CALM_BATTERY_CODES`, `KNOWN_CHARGING_CODES`, `NON_PD_POWER_MODES`, `nonPdPowerMode`, `trustedPower`, plus `token` and `chargeThresholds` (review fixes). Imported by tile-policy, verdict-text, popover and tile. |
| `tests/charging-policy.test.js` | Unit tests plus structural guards | VERIFIED | 214 ok, 0 FAIL |
| `usbee@bitcreed.us/dbus-iface.xml` and `IFACE_XML` | `Features` property declared | VERIFIED | `<property name="Features" type="as" access="read">` with the `const` annotation is present in both. |
| `src/wire-unpack.js` | `featureSet` | VERIFIED | Exported, used by `dbus-client.js`. |
| `src/device-store.js` | `hasFeature`, `setFeatures`, `applyFeatures`, tile mapping | VERIFIED | `hasFeature` is read by popover and tile. The unused getter was removed (IN-05). `setFeatures` copies the Set. |
| `src/verdict-text.js` | Eight charging codes in gettext | VERIFIED | All eight cases present. It imports the shared `KNOWN_CHARGING_CODES`, and the old module-local set is gone. |
| `CHANGELOG.md` and `po/usbee@bitcreed.us.pot` | Phase 6 entries and regenerated template | VERIFIED | See truth 7. |

### Key Link Verification

| From | To | Via | Status | Details |
|------|----|-----|--------|---------|
| dbus-client.js | device-store.js | `_markRunning` calls `setFeatures(featureSet(features))` before `setDaemonRunning(true)` | WIRED | Line 268; the vanish clear is at line 530. |
| dbus-client.js | dbus-iface.xml | `IFACE_XML` byte-equal, both declare Features | WIRED | forward-compat guard passes (217 ok). |
| popover.js | device-store.js | `ctx.battery = store.hasFeature('battery')` | WIRED | Line 207; `rowFingerprint` includes it so rows repaint when it changes. |
| popover.js | charging-policy.js | `buildBatteryBlock` uses `batteryRowParts`; `trustedPower(sections.power)`; `nonPdPowerMode(device)` | WIRED | Lines 29, 902, 904, 1075, 1224. |
| tile.js | dbus-client.js | open handler calls `refreshEntries(batteryPortIds(...))` and `refreshFeatures` | WIRED | Lines 202-208. |
| tile-policy.js | charging-policy.js | `CALM_BATTERY_CODES`, `trustedPower`, `nonPdPowerMode` | WIRED | Import at line 23, used in the tiers. |
| device-store.js | tile-policy.js | `deriveTileText` maps `on_battery`, `battery` and `nonPdMode` | WIRED | Lines 195, 221, 231. |
| verdict-text.js | charging-policy.js | `KNOWN_CHARGING_CODES`, `token`, `chargeThresholds` | WIRED | Import at line 35. |

### Data-Flow Trace (Level 4)

| Artifact | Data variable | Source | Produces real data | Status |
|----------|---------------|--------|--------------------|--------|
| Battery block rows | `device.sections.battery` | The daemon's `ListDevices` and `GetDevice` unpacked by `wire-unpack.js`, refreshed on popover open | Yes | FLOWING |
| Battery gate | `store.hasFeature('battery')` | The daemon's `Features` property read from the owner, not a hardcoded value | Yes | FLOWING |
| Tile tier text | `deriveChargingTier(devices)` | The store's unpacked verdicts and power section | Yes | FLOWING |
| Charging row text | `verdictOf(device, 'charging')` | The daemon verdict `code` and `facts` | Yes | FLOWING |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| Full suite | `for t in tests/*.test.js; do gjs -m "$t" >/dev/null 2>&1 \|\| echo FAIL $t; done` | No FAIL lines, exit 0 (13 files) | PASS |
| Per-file raw counts | `gjs -m tests/<name>.test.js` | charging-policy 214 ok, device-readers 118, property-policy 111, notify-policy 129, dbus-client 219, forward-compat 217; 0 FAIL in each | PASS |
| Calm code does not become a wattage | gjs probe of `deriveChargingTier` | `charge_paused` at 7000 of 140000 mW gives `tier: battery` | PASS |
| On-battery warning gives no wattage | same probe | `tier: on_battery`, no watts | PASS |
| Distrusted power is unknown | same probe | `watts: null`, `sinkLimited: false`; `trustedPower` kept `contract_mw` and dropped the three keys | PASS |
| Non-PD level survives a null wattage | same probe | `nonPdMode: typec_1_5a`, `watts: null` | PASS |
| Battery gate and parts | same probe | Feature `false` gives `null`; BAT0 fixture gives expected parts | PASS |
| No Devices5 survivors | grep over `usbee@bitcreed.us`, `tests`, `prefs.js` | No matches | PASS |

### Probe Execution

SKIPPED: no probe scripts are declared by the phase plans.

### Requirements Coverage

Plan frontmatter: 06-01 declares CHG-01, and 06-02 declares CHG-02, CHG-03, CHG-04 and CHG-05. REQUIREMENTS.md maps exactly CHG-01 to CHG-05 to Phase 6, so no orphans and no unclaimed IDs.

| Requirement | Source Plan | Description | Status | Evidence |
|-------------|-------------|-------------|--------|----------|
| CHG-01 | 06-01 | Battery row on a Type-C port when `Features` lists `battery` | SATISFIED (rendering pending human UAT) | Truths 1, 5, 6 |
| CHG-02 | 06-02 | Gettext text for the seven new charging codes; "Charging paused" / "Charge limit reached" instead of a low-wattage diagnosis | SATISFIED (rendering pending human UAT) | Truth 2 |
| CHG-03 | 06-02 | `on_battery_with_charger` notifies through the single verdict path and mutes per (`id`, `family`) | SATISFIED (live toast pending human UAT) | Truth 3 |
| CHG-04 | 06-02 | No negotiated wattage when `contract_trusted` is false | SATISFIED | Truth 4 |
| CHG-05 | 06-02 | Non-PD ports show "USB default power" / "1.5 A" / "3.0 A", with no contract, `contract_trusted` or `pd_revision` row | SATISFIED | Truth 4 |

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|------|------|---------|----------|--------|
| (all phase source files) | - | `TBD`, `FIXME`, `XXX` debt markers | none found | - |
| `po/usbee@bitcreed.us.pot` | - | Translator comments do not reach the template; the merged msgid "Battery" covers the tile title and the PDO kind (06-REVIEW IN-02, deferred) | Info | Translators see no context. English-only v1 is unaffected. Needs a project-owner decision on the `xgettext` command. |
| `verdict-text.js`, `device-store.js` | - | The token-to-msgid choice for the tile and notification strings is covered by source guards only (06-REVIEW IN-04, partly addressed) | Info | The decisions live in zero-import helpers that are unit-tested. The `_()` mapping layer is not behaviorally run. |
| `dbus-client.js` | - | Version and Features reads are sequential (IN-01, skipped by instruction) | Info | Adds one round trip to the "Daemon not running" window. No correctness impact. |

Review findings WR-01 to WR-04, IN-03 and IN-05 are fixed and covered by tests (06-REVIEW-FIX.md; commits 9e43a03 to e320307 are in `git log`). The code matches the report. The fixed WR-04 path is the only part not exercised against a real Shell.

### Prior-phase regression check (Phase 5)

Phase 5's verification (`05-VERIFICATION.md`, status `human_needed`) is unchanged by this phase. The suites that guard its behavior still pass: dbus-client (including the CR-01 owner-gate tests, which were extended for the Features read), forward-compat (the Devices6 and `IFACE_XML` byte-equality guards), notify-policy, property-policy and device-readers. No `Devices5` string appears in the sources, `prefs.js` or the tests. The notification path remains the single verdict path.

### Human Verification Required

See the `human_verification` list in the frontmatter. In short:

1. **Battery row and tile states**, after a Shell restart on a real laptop.
2. **On-battery notification and mute**, with the preferences window entry.
3. **Non-PD port** rendering.
4. **Distrusted UCSI port** rendering.
5. **Features re-read on popover open** after a transient failure (the WR-04 path).

### Gaps Summary

No gaps. All four roadmap success criteria and the plan-level truths are backed by code that exists, is wired and carries real data. The automated checks cover the token and number decisions, which are unit-tested under bare gjs, and the D-Bus read and gate behavior, which is tested against a proxy double. What the tests cannot see is the final rendering inside a live gnome-shell: St widgets, gettext resolution, MessageTray and the preferences window. Those are listed above for the user and are not failures.

---

_Verified: 2026-12-08_
_Verifier: Claude (gsd-verifier)_
