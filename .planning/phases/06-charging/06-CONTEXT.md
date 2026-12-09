# Phase 6: Charging - Context

**Gathered:** 2026-12-08
**Status:** Ready for planning

<domain>
## Phase Boundary

Battery-aware charging on Devices6 (usbeehive 0.13.0+): the `battery` section as a port row (CHG-01), gettext text for the seven new `charging` codes (CHG-02), the `on_battery_with_charger` notification through the single verdict path with per-(`id`, `family`) mute (CHG-03), no negotiated wattage when `power.contract_trusted` is false (CHG-04), and no-PD ports shown as "USB default power" / "1.5 A" / "3.0 A" with no contract, `contract_trusted` or `pd_revision` row (CHG-05). Also introduces the `Features` read-side gate (first use: `battery`), reused by Phases 7 and 8. Out of scope: network, display, Thunderbolt, faults, source labels (Phases 7-8), version bump, tag.

</domain>

<decisions>
## Implementation Decisions

### Spec as source of truth
- Wire contract: `/home/blk/projects/oss/usbeehive/.planning/specs/DBUS-V6-DESIGN-SPEC.md` (section 4.8 charging tokens, 4.17 `power_op_mode`, 4.26-4.28 battery enums, 7.2 charging code table with severity/culprit/facts, `contract_trusted` rows ~1050-1058). Handover rows "Battery-aware charging" and "UCSI trust" in `.planning/MILESTONE-INPUT-usbeehive-0.13-handover.md`. Payloads: `usbeehive/tests/dbus_v6_interface.rs`, `tests/battery_scenarios.rs`, `tests/golden/` (`battery_*`, `lenovo_ucsi_65w_pps_not_charging`, `lenovo_ucsi_5v_default_power_discharging`).
- Locked by Phase 5 and the roadmap: pure GJS, zero `/sys` access, daemon text never shown verbatim where a gettext rendering from `code` + `facts` is possible (daemon `summary`/`detail` only for unknown codes), unknown enum tokens render verbatim, a missing key means "unknown" and never raises.

### Features gate
- The `Features` property (`as`, const per daemon lifetime) is read once per daemon appearance in `dbus-client.js` and exposed as a small helper (e.g. `hasFeature(name)`) usable by Phases 7-8. Optional UI (the battery row) is gated on `battery` in `Features`, never on `Version`. Absent/unreadable `Features` means "no optional surface"; nothing errors.
- Verdict-code rendering is NOT gated on `Features` (a verdict is rendered whenever the daemon sends it, with unknown-code fallback).

### Battery row (CHG-01)
- Shown on `typec_port` entries only when `battery` is in `Features` AND the entry has a `battery` section. One compact row labeled "Battery" whose value composes name, status (gettext of tokens 4.26), capacity percent, with detail lines/extra rows for charge thresholds (start/end, shown only when present), charge behaviour (4.27), charge type (4.28) and AC online. Missing keys are omitted, not shown as zero. Unknown tokens render verbatim.
- The `battery` section is read-only display; the notifier and tile never derive charging verdicts from it (the daemon's `charging` verdict is the source).

### Charging codes (CHG-02)
- Gettext rendering from `code` + `facts` for: `battery_full` ("Battery full"), `charge_limit_reached` ("Charge limit reached", with end threshold when present), `charge_paused` ("Charging paused", hedged detail when no start threshold), `firmware_charge_limit` ("Charge limited by firmware"), `charging_on_hold` ("Charging on hold", behaviour token in detail), `not_charging` ("Not charging", hedged), `on_battery_with_charger` ("Charger connected but running on battery"). Also render `charger_held_back` (notice, hedged hint) since it is in the same code table; unknown future codes keep the daemon-text fallback.
- Severity from the daemon (`info`/`notice`/`warning`), never re-derived. The tile subtitle and issue-first sort follow the verdict severity; battery codes at `info` must not trigger the "charging issue" tier or a low-wattage diagnosis (tile-policy / device-store tier 1 branch must treat these codes as a calm state label, e.g. tile reads "Charging paused" / "Charge limit reached").

### Notification (CHG-03)
- `on_battery_with_charger` (`warning`) flows through the existing single verdict notification path keyed on (`id`, `family`), text from `code` + `facts`; the daemon already holds it 5 s, so no client debounce. Mutable via the existing verdict-mute mechanism; the preferences window already lists verdict mutes and needs only the headline/label to read sensibly for this code.

### UCSI trust and no-PD (CHG-04, CHG-05)
- When `power.contract_trusted` is false (or the power-contract keys are absent), no "negotiated"/contract wattage is shown anywhere (popover rows, tile subtitle, verdict text); `requested_mw`, `contract_mv`, `requested_ma` are treated as unknown. A missing `contract_trusted` is "unknown", not false, and does not by itself hide data the daemon sent.
- Ports whose `typec.power_op_mode` is `default` / `typec_1_5a` / `typec_3_0a` show "USB default power" / "1.5 A" / "3.0 A" instead of a contract; no contract row, no `contract_trusted` row, no PD-revision row. `usb_power_delivery` keeps today's behavior.

### Constraints from CLAUDE.md
- gettext for every string, translator comments; regenerate `po/usbee@bitcreed.us.pot` with the exact CLAUDE.md `xgettext` command; `CHANGELOG.md` `[Unreleased]` entries; no version bump, tag or pack. Never `gnome-extensions install --force`; live checks only on a private `dbus-run-session`, never the user's Shell or usbeehived.

### Decided autonomously (inferred, reversible)
- [Row layout] Q: "One battery row or several?" -> Selected: "One 'Battery' summary row plus rows only for present detail keys" - inferred; wording is reversible.
- [Wording] Q: "Exact strings?" -> Selected: strings above (roadmap SC2 wording for the two named states) - inferred.
- [Tile] Q: "Do battery codes change tile tier?" -> Selected: "Treated as calm status labels, not charging issues" - inferred from SC2.
- [Gate placement] Q: "Where does Features live?" -> Selected: "dbus-client.js reads it; helper consumed by popover" - inferred.
- [UAT] Visual review after Shell restart and real laptop hardware recorded as human UAT.

### Claude's Discretion
Internal naming, module splitting, test organization within the constraints above.

</decisions>

<canonical_refs>
## Canonical References

- `/home/blk/projects/oss/usbeehive/.planning/specs/DBUS-V6-DESIGN-SPEC.md` - sections 4.8, 4.17, 4.26-4.28, 7.2, key table (battery.*, power.contract_trusted), Features (2.3)
- `/home/blk/projects/oss/usbeehive/.planning/specs/DBUS-V6-CONSUMER-SPEC.md` - consumer rules
- `/home/blk/projects/oss/usbeehive/CHANGELOG.md` - 0.13.0
- `/home/blk/projects/oss/usbeehive/tests/dbus_v6_interface.rs`, `tests/battery_scenarios.rs`, `tests/golden/`
- `.planning/MILESTONE-INPUT-usbeehive-0.13-handover.md`, `.planning/ROADMAP.md` (Phase 6), `.planning/REQUIREMENTS.md` (CHG-01..05)
- `.planning/phases/05-migration-core/05-CONTEXT.md`, `05-VERIFICATION.md`

</canonical_refs>

<code_context>
## Existing Code Insights

- `usbee@bitcreed.us/src/verdict-text.js`: `chargingRowText` (switch on code, daemon-text default), notification text builder (~line 232, `KNOWN_CHARGING_CODES`).
- `src/popover.js` (~line 941 charging rows, ~989 power/PDO rows, `case 'battery'` icon at line 53), `src/device-store.js` (subhead tiers), `src/tile-policy.js` (charging_issue tier), `src/notify-policy.js`, `src/notifier.js`, `src/property-policy.js`, `src/label-table.js` (enum token labels), `src/dbus-client.js` (properties incl. Features at ~line 63), `src/wire-unpack.js`.
- Tests under `tests/`; GSD test conventions from Phase 5.

</code_context>

<specifics>
## Specific Ideas

ROADMAP Phase 6 success criteria 1-4 are the acceptance bar.

</specifics>

<deferred>
## Deferred Ideas

Source captions (`sources`) - Phase 8; fault notification - Phase 8; network/display/Thunderbolt - Phase 7.

</deferred>
