# Phase 6: Charging - Research

**Researched:** 2026-12-08
**Domain:** GJS GNOME Shell extension consuming usbeehive Devices6 (battery section, `charging` verdict codes, UCSI trust, non-PD ports, `Features` gate)
**Confidence:** HIGH (every wire shape read from the daemon source/tests this session; every usbee code path read this session)

## Summary

Phase 6 is a pure consumer change inside `usbee@bitcreed.us/`. No new dependency, no new runtime. Everything the phase renders already arrives on the wire from usbeehive 0.13.0; today's usbee either ignores it (battery codes fall into the daemon-text fallback, `battery.*` and `power.contract_trusted` land as raw `section.key` rows under "Show technical details") or misreads it (the tile shows "Charging / up to 7 W" for a paused battery, and "Charging / 27 W — limited" for a laptop running on battery).

The work splits cleanly along five surfaces: (1) a `Features` read in `dbus-client.js` (the property is not even declared in `IFACE_XML` yet) stored on `DeviceStore` and passed to the popover render context; (2) gettext text for eight `charging` codes in `verdict-text.js`, plus a code-aware tile tier in `tile-policy.js` / `device-store.js`; (3) a battery row block in `popover.js` fed by new `battery.*` label/value tables; (4) a `contract_trusted` guard applied where the three contract keys are read (tile-policy, popover contract row); (5) a non-PD power-mode row replacing the contract row, with `typec.pd_revision` and the technical `typec.power_op_mode` row suppressed for non-PD ports.

The biggest planning risk is testability: `verdict-text.js`, `device-store.js`, `popover.js` and `label-table.js` import gnome-shell's gettext resource and cannot load under bare-gjs CI. Put every decision (which codes are calm battery states, which ports are non-PD, whether the contract is trusted, which battery parts are present, whether the feature is on) in zero-import modules that CI really runs, and keep the gettext modules as thin string maps guarded structurally.

**Primary recommendation:** Add one zero-import policy module (`src/charging-policy.js`) holding the code sets, `trustedPower()`, `isNonPdPowerMode()` and `batteryRowParts()`; add `featureSet()` to `wire-unpack.js`; make `deriveChargingTier` return the verdict `code` and a new `battery` tier; keep all gettext in `verdict-text.js`, `device-store.js`, `label-table.js` and `popover.js`.

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

#### Spec as source of truth
- Wire contract: `/home/blk/projects/oss/usbeehive/.planning/specs/DBUS-V6-DESIGN-SPEC.md` (section 4.8 charging tokens, 4.17 `power_op_mode`, 4.26-4.28 battery enums, 7.2 charging code table with severity/culprit/facts, `contract_trusted` rows ~1050-1058). Handover rows "Battery-aware charging" and "UCSI trust" in `.planning/MILESTONE-INPUT-usbeehive-0.13-handover.md`. Payloads: `usbeehive/tests/dbus_v6_interface.rs`, `tests/battery_scenarios.rs`, `tests/golden/` (`battery_*`, `lenovo_ucsi_65w_pps_not_charging`, `lenovo_ucsi_5v_default_power_discharging`).
- Locked by Phase 5 and the roadmap: pure GJS, zero `/sys` access, daemon text never shown verbatim where a gettext rendering from `code` + `facts` is possible (daemon `summary`/`detail` only for unknown codes), unknown enum tokens render verbatim, a missing key means "unknown" and never raises.

#### Features gate
- The `Features` property (`as`, const per daemon lifetime) is read once per daemon appearance in `dbus-client.js` and exposed as a small helper (e.g. `hasFeature(name)`) usable by Phases 7-8. Optional UI (the battery row) is gated on `battery` in `Features`, never on `Version`. Absent/unreadable `Features` means "no optional surface"; nothing errors.
- Verdict-code rendering is NOT gated on `Features` (a verdict is rendered whenever the daemon sends it, with unknown-code fallback).

#### Battery row (CHG-01)
- Shown on `typec_port` entries only when `battery` is in `Features` AND the entry has a `battery` section. One compact row labeled "Battery" whose value composes name, status (gettext of tokens 4.26), capacity percent, with detail lines/extra rows for charge thresholds (start/end, shown only when present), charge behaviour (4.27), charge type (4.28) and AC online. Missing keys are omitted, not shown as zero. Unknown tokens render verbatim.
- The `battery` section is read-only display; the notifier and tile never derive charging verdicts from it (the daemon's `charging` verdict is the source).

#### Charging codes (CHG-02)
- Gettext rendering from `code` + `facts` for: `battery_full` ("Battery full"), `charge_limit_reached` ("Charge limit reached", with end threshold when present), `charge_paused` ("Charging paused", hedged detail when no start threshold), `firmware_charge_limit` ("Charge limited by firmware"), `charging_on_hold` ("Charging on hold", behaviour token in detail), `not_charging` ("Not charging", hedged), `on_battery_with_charger` ("Charger connected but running on battery"). Also render `charger_held_back` (notice, hedged hint) since it is in the same code table; unknown future codes keep the daemon-text fallback.
- Severity from the daemon (`info`/`notice`/`warning`), never re-derived. The tile subtitle and issue-first sort follow the verdict severity; battery codes at `info` must not trigger the "charging issue" tier or a low-wattage diagnosis (tile-policy / device-store tier 1 branch must treat these codes as a calm state label, e.g. tile reads "Charging paused" / "Charge limit reached").

#### Notification (CHG-03)
- `on_battery_with_charger` (`warning`) flows through the existing single verdict notification path keyed on (`id`, `family`), text from `code` + `facts`; the daemon already holds it 5 s, so no client debounce. Mutable via the existing verdict-mute mechanism; the preferences window already lists verdict mutes and needs only the headline/label to read sensibly for this code.

#### UCSI trust and no-PD (CHG-04, CHG-05)
- When `power.contract_trusted` is false (or the power-contract keys are absent), no "negotiated"/contract wattage is shown anywhere (popover rows, tile subtitle, verdict text); `requested_mw`, `contract_mv`, `requested_ma` are treated as unknown. A missing `contract_trusted` is "unknown", not false, and does not by itself hide data the daemon sent.
- Ports whose `typec.power_op_mode` is `default` / `typec_1_5a` / `typec_3_0a` show "USB default power" / "1.5 A" / "3.0 A" instead of a contract; no contract row, no `contract_trusted` row, no PD-revision row. `usb_power_delivery` keeps today's behavior.

#### Constraints from CLAUDE.md
- gettext for every string, translator comments; regenerate `po/usbee@bitcreed.us.pot` with the exact CLAUDE.md `xgettext` command; `CHANGELOG.md` `[Unreleased]` entries; no version bump, tag or pack. Never `gnome-extensions install --force`; live checks only on a private `dbus-run-session`, never the user's Shell or usbeehived.

#### Decided autonomously (inferred, reversible)
- [Row layout] Q: "One battery row or several?" -> Selected: "One 'Battery' summary row plus rows only for present detail keys" - inferred; wording is reversible.
- [Wording] Q: "Exact strings?" -> Selected: strings above (roadmap SC2 wording for the two named states) - inferred.
- [Tile] Q: "Do battery codes change tile tier?" -> Selected: "Treated as calm status labels, not charging issues" - inferred from SC2.
- [Gate placement] Q: "Where does Features live?" -> Selected: "dbus-client.js reads it; helper consumed by popover" - inferred.
- [UAT] Visual review after Shell restart and real laptop hardware recorded as human UAT.

### Claude's Discretion
Internal naming, module splitting, test organization within the constraints above.

### Deferred Ideas (OUT OF SCOPE)
Source captions (`sources`) - Phase 8; fault notification - Phase 8; network/display/Thunderbolt - Phase 7.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| CHG-01 | The `battery` section renders as a battery row on a Type-C port when the daemon lists `battery` in `Features` | Features is not declared in `IFACE_XML` today (Pattern 1); `battery.*` keys are unknown to `property-policy.js` and leak as raw tech rows (Pitfall 3); battery payload shape and token tables below; capacity staleness (Pitfall 6) |
| CHG-02 | The seven new `charging` codes get gettext text from `code` + `facts`; tile and row read "Charging paused" / "Charge limit reached" instead of a low-wattage diagnosis | Facts per code read from `usbeehive/src/verdict.rs:598-666`; tile currently shows "up to 7 W" for `charge_paused` (Pitfall 1); new `battery` tile tier (Pattern 3) |
| CHG-03 | `on_battery_with_charger` (warning) notifies through the single verdict path, mutable per (`id`, `family`) | Notifier path is already code-agnostic; only `KNOWN_CHARGING_CODES` and the title/body need the code (Pattern 4); tile `charging_issue` reads "27 W — limited" for this code today (Pitfall 2); prefs needs no code |
| CHG-04 | When `power.contract_trusted` is false, no negotiated wattage is shown | Only two readers of the three keys exist (`tile-policy.js`, `popover.js` contract row); daemon already omits the keys and the facts; add a `trustedPower()` guard (Pattern 5) |
| CHG-05 | Non-PD ports show "USB default power" / "1.5 A" / "3.0 A" and no contract, `contract_trusted` or `pd_revision` row | `typec.power_op_mode` is a tech-only row with msgid "USB default"; daemon omits `pd_revision` only when the partner also shows no PD evidence, so the client must suppress it (Pitfall 4, Pattern 6) |
</phase_requirements>

## Project Constraints (from CLAUDE.md)

- Pure GJS, ESM only, GNOME 46+; no binaries, no minified JS, documented Shell API only (no `Main.panel._*`, no private `St.*`).
- All USB knowledge via usbeehive D-Bus; zero `/sys` or udev access in USBee. Heavy logic belongs in usbeehive.
- Every user-visible string through gettext `_()`, as `_('…').format(…)`; never a template literal inside `_(` (xgettext skips it); translator comments on strings with placeholders.
- Never use synchronous D-Bus calls on the Shell main loop; drive UI from signals, no sub-second polling.
- Daemon strings are untrusted plain text: St `.text` only, never markup; prefs escapes with `GLib.markup_escape_text`.
- GSettings schema `org.gnome.shell.extensions.usbee` only.
- Regenerate `po/usbee@bitcreed.us.pot` with exactly:
  `xgettext --from-code=UTF-8 --package-name=USBee -o po/usbee@bitcreed.us.pot usbee@bitcreed.us/prefs.js usbee@bitcreed.us/src/*.js` (prefs.js first, no `--package-version`; do not hand-edit).
- `IFACE_XML` literal in `src/dbus-client.js` must stay byte-equal to `usbee@bitcreed.us/dbus-iface.xml` less the doctype (CI-enforced).
- No version bump, tag, pack or `gnome-extensions install --force` in this phase (the `--force` install deletes a symlinked dev checkout). Live checks only on a private `dbus-run-session`.
- CHANGELOG `[Unreleased]` entries; conventional commits; path-scoped `git commit -- <paths>`; branch is `master`.
- US spelling in prose ("behavior"), though the wire key stays `charge_behaviour`.
- Every `tests/*.test.js` must be bare-gjs CI-safe: import only `gi://` and the zero-import `src/` modules.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Battery state, charging verdicts, UCSI trust, PD revision omission | usbeehive daemon | — | Locked: all USB/battery knowledge is the daemon's; usbee never derives a verdict from `battery.*` |
| `Features` read and normalization | `dbus-client.js` (D-Bus client) | `wire-unpack.js` (zero-import normalizer), `DeviceStore` (holder) | Read once per daemon instance next to the `Version` gate; store is what the popover already reads |
| Calm-state vs issue classification of `charging` codes, contract trust, non-PD detection | zero-import policy module (`charging-policy.js`) | `tile-policy.js` | Must be unit-testable under bare gjs; token decisions only, no strings |
| Tile title/subtitle text | `device-store.js` `deriveTileText` | — | Existing pure gettext mapping over `tile-policy` tokens |
| Verdict text (row + notification) | `verdict-text.js` | `notifier.js` (consumer) | Locked single vocabulary for verdict prose |
| Battery row, non-PD row, contract row suppression | `popover.js` | `label-table.js` (labels, token values), `property-policy.js` (tiers) | Existing dedicated-block + generic-loop split |
| Mute storage and prefs listing | `notify-policy.js`, `prefs.js` | — | Unchanged; family-keyed already |

## Standard Stack

No new libraries. The phase uses what ships with GNOME Shell 46+ and what the project already uses.

### Core
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| GJS | 1.80+ target; 1.88.0 on this machine [VERIFIED: `gjs --version`] | Runtime | Only language inside gnome-shell |
| `Gio.DBusProxy.makeProxyWrapper` | GLib 2.80+ | Declares the `Features` property getter once it is in `IFACE_XML` | Existing client pattern; getter returns `null` when the property is not cached, else `deepUnpack()` [VERIFIED: libgjs gresource `/org/gnome/gjs/modules/core/overrides/Gio.js:156-159`, quoted below] |
| `String.prototype.format` | gjs | `%d%%` percent strings | `'%d%% charged, %s'.format(80, 'BAT0')` printed `80% charged, BAT0` [VERIFIED: probe this session] |

GJS proxy getter, verbatim:
```js
function _propertyGetter(name) {
    let value = this.get_cached_property(name);
    return value ? value.deepUnpack() : null;
}
```

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Declaring `Features` in `IFACE_XML` | Raw `Properties.Get` only | Declaration is cheap and matches spec section 11; consumer spec 9.4 explicitly allows "a client may declare a member when it gains a call site" |
| Storing features on `DeviceStore` | Passing the client into the popover | Popover only receives the store; adding the client widens coupling |
| `GetDevice` on popover open for battery ports | Accept stale capacity | Stale capacity is a wrong number on screen (Pitfall 6) |

**Installation:** none.

## Package Legitimacy Audit

No external packages are installed by this phase (pure GJS over GObject Introspection; no npm, PyPI or crates step).

**Packages removed due to [SLOP] verdict:** none
**Packages flagged as suspicious [SUS]:** none

## Wire Payloads (exact shapes)

All shapes below are from usbeehive 0.13.0 source and tests read this session.

### `Features` (property `as`, const)
Live value from the local 0.13.0 build on a private `dbus-run-session` (a desktop with no battery and no Type-C ports) [VERIFIED: gdbus Properties.Get output this session]:
```
['identity', 'link', 'topology', 'power', 'typec', 'cable', 'trust', 'network', 'kernel', 'battery', 'display', 'verdicts', 'sources', 'ethtool', 'verdict:charging', 'verdict:data_rate', 'verdict:data_link', 'verdict:cable_trust', 'verdict:network', 'verdict:fault', 'verdict:hub_power', 'verdict:display', 'thunderbolt', 'drm', 'usb_ids']
```
`battery` is listed even on a host with no battery: it is a static build list (`usbeehive::dbus::v6::FEATURES`, `tests/dbus_v6_interface.rs:1335-1370`). So the gate is necessarily "Features has `battery` AND the entry has a `battery` section", exactly as CONTEXT locks.

Interface XML element to copy unchanged (spec section 11) [VERIFIED: DBUS-V6-DESIGN-SPEC.md:1888-1890]:
```xml
    <property name="Features" type="as" access="read">
      <annotation name="org.freedesktop.DBus.Property.EmitsChangedSignal" value="const"/>
    </property>
```

### `battery` section (`a{sv}`, on every `typec_port` while a system battery exists, including empty ports)
Key table rows [VERIFIED: DBUS-V6-DESIGN-SPEC.md:1108-1115]: `battery.name` `s`; `battery.status` `s` (4.26); `battery.capacity_pct` `u`; `battery.charge_end_threshold_pct` `u`; `battery.charge_start_threshold_pct` `u` ("0 is thinkpad_acpi's firmware default"); `battery.charge_behaviour` `s` (4.27); `battery.charge_type` `s` (4.28); `battery.ac_online` `b`.

Concrete payload [VERIFIED: usbeehive tests/battery_scenarios.rs:1824-1836]:
```
name "BAT0", status "not_charging", capacity_pct 80, charge_end_threshold_pct 80,
charge_type "standard", ac_online true; charge_behaviour absent; charge_start_threshold_pct absent
```
With a start threshold: `charge_start_threshold_pct 75` [VERIFIED: battery_scenarios.rs:1838-1846].
The empty-port carrier: `write_port0` is "An empty Type-C `port0`, the summary that carries `battery`" [VERIFIED: battery_scenarios.rs:18-19].

Token tables [VERIFIED: DBUS-V6-DESIGN-SPEC.md:698-738]:
- 4.26 `battery.status`: `charging`, `discharging`, `not_charging`, `full`, `unknown`
- 4.27 `battery.charge_behaviour`: `auto`, `inhibit_charge`, `inhibit_charge_awake`, `force_discharge`, `unknown`
- 4.28 `battery.charge_type`: `trickle`, `fast`, `standard`, `adaptive`, `custom`, `long_life`, `bypass`, `unknown` (kernel `N/A` omits the key)

### `charging` verdict codes
Severity, culprit, facts [VERIFIED: DBUS-V6-DESIGN-SPEC.md:1442-1449; facts emitted per code VERIFIED: usbeehive src/verdict.rs:586-594 and 644-665; severities VERIFIED: src/verdict.rs:386-403]:

| Code | Severity | Culprit | Facts actually emitted |
|------|----------|---------|------------------------|
| `battery_full` | `info` | `battery` | `battery_status`, `capacity_pct` |
| `charge_limit_reached` | `info` | `battery` | `capacity_pct`, `charge_end_threshold_pct` |
| `charge_paused` | `info` | `battery` | `capacity_pct`, `charge_start_threshold_pct` (only a usable one: >0 and < end), `charge_end_threshold_pct` |
| `firmware_charge_limit` | `info` | `battery` | `charge_type`, `capacity_pct` |
| `charging_on_hold` | `notice` | `battery` | `charge_behaviour` |
| `not_charging` | `info` | `battery` | `battery_status`, `capacity_pct` |
| `on_battery_with_charger` | `warning` | `unknown` | `battery_status`, `charger_max_mw`, `requested_mw` (requested only when the UCSI reading is trusted) |
| `charger_held_back` | `notice` | `cable` | `charger_max_mw`, `charger_rated_mw`, `partner_vendor_id`, `partner_product_id` |

`charger_held_back` is in the spec table but **not produced** by 0.13.0: `Bottleneck` has no such variant and the CHG-05 rule slot is "Reserved, no code" [VERIFIED: usbeehive src/diagnostic.rs:139-151; src/verdict.rs:368-384]. Render it anyway (CONTEXT), but no fixture from the daemon exists; test it from the spec row.

Verified payloads to use as usbee test fixtures:
- `charge_limit_reached`: severity `info`, culprit `battery`, facts `capacity_pct 80`, `charge_end_threshold_pct 80` [VERIFIED: battery_scenarios.rs:2069-2075]
- `charge_paused`: severity `info`, culprit `battery`, facts `capacity_pct 78`, `charge_start_threshold_pct 75`, `charge_end_threshold_pct 80` [VERIFIED: battery_scenarios.rs:2097-2104]
- `on_battery_with_charger` on a distrusted UCSI port: `charger_max_mw 65000`, no `requested_mw`, no `requested_ma`; on a trusted one `requested_mw 27000` [VERIFIED: battery_scenarios.rs:1310-1327]

The daemon's own English (advisory, not shown for known codes) for reference [VERIFIED: usbeehive src/diagnostic.rs:278-419]: "Charger connected but running on battery" / "The battery is discharging{ at N%} while the charger offers NW"; "Battery full" / "…the charger keeps it topped up"; "Charge limit reached" / "The battery is at N% with a charge limit of M%; charging pauses at the limit"; "Charging paused" / "…charging resumes below S% and stops at E%" or hedged "…just under its E% limit; charging usually resumes a few points lower"; "Likely a battery-saver limit set by firmware"; "Charging on hold" / "The battery charge behavior is set to …"; "Not charging" / "…no charge limit or hold setting explains it; usually firmware or thermal policy".

Precedence: one `charging` verdict per port; a cable warning wins, then `on_battery_with_charger`, then the battery codes, which replace `device_limit`/`sink_limit`/`fine` [VERIFIED: DBUS-V6-DESIGN-SPEC.md:1451-1455; src/diagnostic.rs:145-151]. Battery codes speak only for a sinking port [CITED: usbeehive CHANGELOG 0.13.0].

### UCSI trust (`power.contract_trusted`)
[VERIFIED: DBUS-V6-DESIGN-SPEC.md:1050, 1056-1058; battery_scenarios.rs:1862-1977]
- Distrusted: `contract_trusted false`; `requested_mw`, `contract_mv`, `requested_ma` absent; `charger_max_mw 65000` and `pdos` present.
- No UCSI supply: `contract_trusted` absent.
- Non-PD port: none of `requested_mw`, `contract_mv`, `requested_ma`, `contract_trusted`, `contract_mw`; `typec.power_op_mode "default"`; no `typec.pd_revision`.
- Trusted: `contract_trusted true`, `requested_mw 27000`, `contract_mv 9000`, `requested_ma 3000`.
- On a distrusted port no PDO is active and `contract_mw` is 0, so absent on Devices6: golden `lenovo_ucsi_65w_pps_not_charging.json` has `contractMW = 0` and every `sourceCapabilities[i].active = False` [VERIFIED: golden JSON this session].
- Port `status` stays `charging` on these ports (golden JSON `status = Charging` for both Lenovo cases and `on_battery_with_charger`) [VERIFIED].

### Non-PD ports (`typec.power_op_mode`)
Tokens [VERIFIED: DBUS-V6-DESIGN-SPEC.md:533-543]: `default`, `typec_1_5a`, `typec_3_0a`, `usb_power_delivery`, `unknown`.
`typec.pd_revision` absent when "Attribute empty, or no USB PD in use (`power_op_mode` `default`, `typec_1_5a` or `typec_3_0a` **and** the partner shows no Discover Identity or PD node)" [VERIFIED: DBUS-V6-DESIGN-SPEC.md:1074]. So a non-PD port whose partner did show PD evidence can still carry `pd_revision`; the client must suppress it (Pitfall 4).

## Current Code Paths That Change

All read this session.

| File | Lines | Today | Phase 6 change |
|------|-------|-------|----------------|
| `src/dbus-client.js` | 65-95 (`IFACE_XML`), 58-64 (comment "DeviceCount, SchemaVersion, Generation and Features are left out … USBee does not read them") | No `Features` declaration | Declare `Features` (byte-equal in `dbus-iface.xml`), update the comment |
| `src/dbus-client.js` | 229-234 `_markRunning()` | `setDaemonRunning(true)`, snapshot, `ready` | Set store features first (cached `this._proxy.Features` on first construction) |
| `src/dbus-client.js` | 393-447 `_onProxyOwnerAcquired` / `_readDaemonVersion(owner, cb)` | Reads `Version` from the new owner with async `Properties.Get` (CR-01) | Read `Features` from the same owner the same way (generalize to `_readDaemonProperty(owner, name, cb)`) |
| `src/dbus-client.js` | 449-472 `_onVanished()` | Clears devices | Also clear features |
| `src/dbus-client.js` | 527-540 `_refreshEntry(id)` | GetDevice on verdict change | Reuse for "refresh battery ports on popover open" (Pitfall 6) |
| `src/wire-unpack.js` | (new export) | — | `featureSet(raw)` → `Set<string>` (drop non-strings) |
| `src/device-store.js` | 254-465 `DeviceStore` | No features | `features` getter, `setFeatures(set)`, `hasFeature(name)` |
| `src/device-store.js` | 112-149 `deriveTileText` tiers 0/1 | `charging_issue` → "Charging / %s — limited" or "USB / Charging issue"; `power` sink → "Charging / up to %s" or wattage | Code-aware `charging_issue`; new `battery` tier; non-PD subtitle |
| `src/tile-policy.js` | 44-73 `rankPowerPort`, 95-126 `deriveChargingTier` | Reads `requested_mw`/`sourcing_mw`/`contract_mw` raw; `charging_issue` has no code | Return `code`; `battery` tier; read through `trustedPower()`; return `powerOpMode` |
| `src/verdict-text.js` | 71-135 `chargingRowText` | Five codes; default = daemon text | Eight more codes; drop sink_limit "Often a battery charge limit." (Pitfall 7) |
| `src/verdict-text.js` | 216-217 `KNOWN_CHARGING_CODES`, 228-241 | Five codes | Derive from the policy module so it cannot drift from the switch |
| `src/popover.js` | 941-958 charging rows | Key "Charging issue"/"Charging" by severity | Unchanged shape; new codes flow through |
| `src/popover.js` | 976-986 PD contract row | Shown when `contract_mv` and `requested_ma` are numbers | Read through `trustedPower()`; replaced by the non-PD row for non-PD ports |
| `src/popover.js` | 1098-1105 `buildPropertyLoop` filter | Skips `power.charger_max_mw` beside PDOs | Also skip `typec.power_op_mode` and `typec.pd_revision` on non-PD ports |
| `src/popover.js` | 193-200 `buildRenderContext`, 761-777 `rowFingerprint` | `{showTech, showHubs, byId}` | Add `battery: store.hasFeature('battery')`; include it in the fingerprint |
| `src/popover.js` | (new) `buildBatteryBlock` | — | Battery summary row + detail rows |
| `src/property-policy.js` | 70-112 `DEDICATED_KEYS`, 118-137 `GATED_KEYS` | `battery.*`, `power.contract_trusted` unknown → tech tier | Add the eight `battery.*` keys and `power.contract_trusted` to `DEDICATED_KEYS` |
| `src/label-table.js` | 42-88 `LABEL_SPECS`, 179-185 `typec.power_op_mode` map | `['default', _('USB default')]` | `default` → `_('USB default power')`; battery labels and three token maps |
| `src/notify-policy.js`, `src/notifier.js`, `prefs.js` | — | Family-keyed, code-agnostic | No code change (prefs subtitle "Charging warnings muted" already fits) |

Not a battery icon: `popover.js:49-60` `pdoKindSuffix` has `case 'battery':`, which is the PDO kind token `battery` (spec 4.6, "Battery supply"), unrelated to the battery section. CONTEXT's "`case 'battery'` icon at line 53" is a misread; leave it alone.

## Architecture Patterns

### System Architecture Diagram

```
usbeehived (Devices6, session bus)
   │  Features (const as)        ListDevices / GetDevice          VerdictChanged
   ▼                              ▼                                ▼
dbus-client.js ──featureSet()──► DeviceStore.features      store.applyVerdict ──► notifier.onVerdictChanged
   │ (_markRunning / owner-     DeviceStore.devices ◄──── replaceDevice (GetDevice)        │
   │  acquired Properties.Get)        │                                                    ▼
   │                                  │                                isNotifiableVerdict (warning only)
   │                                  │                                isVerdictMuted(id, family)?
   │                                  │                                verdictNotificationText(code, facts)
   │                                  ▼
   │                   ┌──────── tile-policy.deriveChargingTier ────────┐
   │                   │ charging warning? → charging_issue{code,watts} │
   │                   │ data_rate warning? → slow_link                 │
   │                   │ calm battery code on a port? → battery{code}   │
   │                   │ charging/sourcing port → power{watts via       │
   │                   │   trustedPower(), powerOpMode}                 │
   │                   └───────────────► device-store.deriveTileText (gettext) ──► tile title/subtitle
   │
   └── popover open ──► (GetDevice for typec ports with a battery section) ──► in-place repaint
                         buildRenderContext{battery: hasFeature('battery')}
                         populateDeviceRowMenu:
                           charging rows ← chargingRowText(verdict)
                           battery block  ← batteryRowParts(section) when ctx.battery
                           non-PD row  OR  PD contract row ← trustedPower(power)
                           property loop (skips dedicated battery.*, contract_trusted;
                                          skips power_op_mode / pd_revision on non-PD)
```

### Recommended module layout
```
usbee@bitcreed.us/src/
├── charging-policy.js   # NEW, zero imports: code sets, trustedPower, isNonPdPowerMode, batteryRowParts
├── wire-unpack.js       # + featureSet()
├── tile-policy.js       # imports charging-policy.js (still bare-gjs loadable)
├── dbus-client.js       # Features read; may import wire-unpack.js (already does)
├── device-store.js      # features holder + tile strings
├── verdict-text.js      # gettext for the codes; imports charging-policy.js for KNOWN codes
├── label-table.js       # battery labels and token tables
├── property-policy.js   # tier sets
└── popover.js           # battery block, non-PD row
tests/
└── charging-policy.test.js   # NEW (CI glob picks it up with no workflow edit)
```

### Pattern 1: Features read and gate
**What:** Declare the property, read it once per daemon instance, hold it on the store, gate optional UI on it.
**When:** Before `_snapshotImmediate()` in `_markRunning()`, so the first snapshot renders with the gate already set.
```js
// wire-unpack.js (zero imports)
export function featureSet(raw) {
    const out = new Set();
    if (!Array.isArray(raw)) return out;
    for (const name of raw) {
        if (typeof name === 'string' && name !== '') out.add(name);
    }
    return out;
}

// dbus-client.js, first construction (cached property; the getter returns
// null when not cached, VERIFIED above)
_markRunning(features = this._proxy?.Features) {
    this._store.setFeatures(featureSet(features));
    this._store.setDaemonRunning(true);
    ...
}
// owner-acquired path: read Features from the same `owner` with the same
// async Properties.Get used for Version, then call _markRunning(features).
// _onVanished: this._store.setFeatures(new Set()).
```
`setFeatures` on the store should not emit `changed` on its own (the following `setDaemonRunning`/`setDevices` emit), or emit only on a real change. Update both test store doubles (`tests/dbus-client.test.js:39-105` `makeStore`, and the one in `tests/wire-unpack.test.js`) to gain `setFeatures`, or the real client throws on them.

### Pattern 2: Zero-import charging policy
**What:** Every token decision in a module CI really runs.
```js
// charging-policy.js — THIS MODULE MUST HAVE ZERO IMPORTS
export const CALM_BATTERY_CODES = new Set(['battery_full', 'charge_limit_reached',
    'charge_paused', 'firmware_charge_limit', 'charging_on_hold', 'not_charging']);
export const KNOWN_CHARGING_CODES = new Set(['cable_limit', 'cable_no_emarker',
    'device_limit', 'sink_limit', 'fine', ...CALM_BATTERY_CODES,
    'on_battery_with_charger', 'charger_held_back']);
export const NON_PD_POWER_MODES = new Set(['default', 'typec_1_5a', 'typec_3_0a']);

export function isNonPdPowerMode(token) { return NON_PD_POWER_MODES.has(token); }

// CHG-04: the three operating-point keys are unknown when the daemon says it
// distrusts them. An absent contract_trusted is unknown, not false: keep
// whatever the daemon sent (CONTEXT).
export function trustedPower(power) {
    if (power === null || typeof power !== 'object') return {};
    if (power.contract_trusted !== false) return power;
    const {requested_mw: _a, contract_mv: _b, requested_ma: _c, ...rest} = power;
    return rest;
}
```
`batteryRowParts(section)` returns typed parts only when present and well-typed (string name, string status, finite 0-100 capacity, numeric thresholds, string tokens, boolean `ac_online`), so popover.js only maps them to gettext. Treat a start threshold of `0` as "no start threshold" (spec 1112: 0 is the firmware default) and a `status` of `unknown` as absent in the summary (spec: "an `unknown` status is never a fault"); any other unrecognized token renders verbatim.

### Pattern 3: Code-aware tile tiers
**What:** `deriveChargingTier` decides tokens; `deriveTileText` maps strings.
- `charging_issue`: return `{tier, code, watts}`; `watts` from `trustedPower(power)`.
  - `on_battery_with_charger` → no wattage at all. Recommended text: title `_('On battery')`, subtitle `_('charger connected')` [ASSUMED wording; UI-SPEC may refine].
  - Any other warning code (cable_limit, cable_no_emarker, future codes) → today's text.
- New `battery` tier, after `slow_link` and before `power`: the first `typec_port` (by `typec.port_number`, absent last) whose `charging` verdict code is in `CALM_BATTERY_CODES` → `{tier: 'battery', code, device}`. Recommended text: title `_('Battery')`, subtitle the state label (`Charge limit reached`, `Charging paused`, `Full`/`Battery full`, `Charge limited by firmware`, `Charging on hold`, `Not charging`) [ASSUMED title; subtitle wording locked by SC2 for the two named states].
- `power` tier: read through `trustedPower()`; add `powerOpMode: device.sections?.typec?.power_op_mode`. When `watts === null` and `isNonPdPowerMode(powerOpMode)`, the subtitle is the op-mode label (`USB default power` / `1.5 A` / `3.0 A`) instead of the em-dash.

Warning-first order is unchanged: a battery `info`/`notice` code can never outrank a charging or data-rate warning. Keep the tile strings as literal msgids in `device-store.js` identical to the row strings; xgettext merges identical msgids. Do not import `verdict-text.js` or `label-table.js` into `device-store.js`: both import `device-store.js` (`formatWatts`), which would create an import cycle.

### Pattern 4: Notification for `on_battery_with_charger`
The notifier path is already right: `isNotifiableVerdict` = `(change === 'raised' || change === 'updated') && verdict?.severity === 'warning'` [VERIFIED: notify-policy.js:250-253]; mutes are `(id, family)` [VERIFIED: notify-policy.js:88-91]. A later `updated` to a non-warning code (the battery starts charging) dismisses the live notification through the existing downgrade branch. Only `verdict-text.js` changes: the new code must be in the known set, so its title reads `USB-C Port %d — Charger connected but running on battery` and its body is the gettext detail from `capacity_pct` / `charger_max_mw`, not the daemon's English. Prefs needs nothing: `subtitleFor('charging')` returns `_('Charging warnings muted')` [VERIFIED: prefs.js:90-99] and the stored headline is the port headline.

### Pattern 5: Contract trust at every reader
Exactly two readers of the three keys exist [VERIFIED: grep of src this session]: `tile-policy.js:47-49,101` and the popover contract row `popover.js:977-984`. Route both through `trustedPower()`. Verdict facts need no guard: the daemon already omits `requested_mw`/`requested_ma` from facts when it distrusts the reading (`src/verdict.rs:542-558` filters on `ucsi_contract_trust(s) == Some(true)`). `power.contract_mw`, `power.requested_*` and `power.contract_mv` are already `DEDICATED` and never render as bare rows.

### Pattern 6: Non-PD power row
For a `typec_port` whose `typec.power_op_mode` is non-PD: render one default-tier row where the PD contract row goes, label `labelForKey('typec.power_op_mode')` ("Power mode"), value `formatValueForKey('typec.power_op_mode', token)`; skip the PD contract row, and skip `typec.power_op_mode` and `typec.pd_revision` in the generic loop (same filter shape as the existing `power.charger_max_mw && hasPdos` skip). Change the `default` value msgid to `_('USB default power')`; `typec_1_5a` and `typec_3_0a` already read `1.5 A` / `3.0 A` [VERIFIED: label-table.js:180-185]. For `usb_power_delivery`, `unknown`, an unrecognized token or an absent key, behavior is unchanged (tech-tier "Power mode" row).

### Battery block (CHG-01) recommended layout
After the charging rows, only when `ctx.battery && device.category === 'typec_port'` and the section is an object:
- Summary row, label `_('Battery')`: value composed from present parts, e.g. `80%, not charging (BAT0)`; variants for missing capacity / status / name chosen by presence (one `_()` per variant with a translator comment; never concatenation of translated fragments into prose).
- Detail rows only for present keys: charge thresholds (`75–80%` when both and start > 0; `stops at 80%` when only end), charge behavior (token map), charge type (token map), AC power (`connected` / `not connected`).
- Put the battery labels in `LABEL_SPECS` keyed by `battery.*` (allowed: dedicated keys are in `KNOWN_KEYS`, so they are not "stray") and the three token maps in `valueTable()` so `formatValueForKey` renders them and unknown tokens fall through verbatim [VERIFIED behavior: label-table.js:264-293].

### Anti-Patterns to Avoid
- **Gating verdict rendering on `Features`:** locked against; a verdict renders whenever sent.
- **Gating the battery row on `Version` or `SchemaVersion`:** locked against.
- **Deriving any charging state from `battery.*`:** the daemon's verdict is the source.
- **Rendering `battery.name` or any daemon string through markup:** `.text` only.
- **Re-listing codes in two places** (`KNOWN_CHARGING_CODES` beside the switch): one set in the policy module, imported by `verdict-text.js`.
- **Treating absent `contract_trusted` as false:** locked as unknown.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Fresh battery facts | A client poll timer | `_refreshEntry(id)` (GetDevice) on popover open for typec ports with a battery section | Spec 8.1: "a client that wants current facts calls `GetDevice`"; CLAUDE.md bans short polling |
| Reading `Features` from a new daemon owner | Trusting the proxy cache | Same async `Properties.Get` as `_readDaemonVersion` | CR-01 precedent: decisions never rest on a cache that may predate the owner change |
| Battery charging inference | Client-side threshold math | Daemon `charging` verdict | Locked; usbeehive owns the rules (hold band, D-19, two-battery aggregation) |
| Token-to-label | Ad-hoc `switch` in popover | `valueTable()` in `label-table.js` | Unknown tokens fall through verbatim already |
| Debouncing `on_battery_with_charger` | Client timer | Nothing | Daemon holds it 5 s (`src/dbus/state.rs:41`) |

## Common Pitfalls

### Pitfall 1: Calm battery states still show a low wattage
**What goes wrong:** `charge_paused` arrives with `requested_mw 7000` and `contract_mw 140000`; today's tile reads "Charging / up to 7 W" (golden `battery_charge_paused.json`: `powerInMW = 7000`, `contractMW = 140000`, `status = Charging`). `battery_full` on the same rig shows "Charging / 140 W".
**Why:** `deriveChargingTier` ranks by wattage only; the verdict code is never consulted below Tier 0.
**How to avoid:** the `battery` tier ahead of `power` (Pattern 3).
**Warning signs:** a device-readers test with a `charge_paused` port expecting `tier === 'power'`.

### Pitfall 2: `on_battery_with_charger` reads "Charging 27 W — limited"
**What goes wrong:** the warning lands in `charging_issue`, whose text is built for cable caps; on a trusted UCSI port `requested_mw 27000` is present, so the tile says the laptop is charging at 27 W while it is discharging.
**How to avoid:** return `code` from `charging_issue` and give this code its own no-wattage text.

### Pitfall 3: `battery.*` and `power.contract_trusted` leak as raw rows
**What goes wrong:** unknown keys are `tech` tier [VERIFIED: property-policy.js:174-181 `if (!KNOWN_KEYS.has(key)) return 'tech';`], so with "Show technical details" on today's build already prints `battery.status: not_charging` and `power.contract_trusted: false`. With the new battery block, they would double-render.
**How to avoid:** add all eight `battery.*` keys and `power.contract_trusted` to `DEDICATED_KEYS`. This also guarantees "no `contract_trusted` row" for CHG-05 regardless of what the daemon sends.

### Pitfall 4: `pd_revision` on a non-PD port
**What goes wrong:** the daemon drops `typec.pd_revision` only when the port is non-PD **and** the partner shows no PD evidence (spec 1074), so CHG-05's "no PD-revision row" is not guaranteed by the wire.
**How to avoid:** suppress `typec.pd_revision` client-side whenever `isNonPdPowerMode(power_op_mode)`.

### Pitfall 5: Features declared but the double stores break
**What goes wrong:** `dbus-client.js` gains `this._store.setFeatures(...)`; the hand-written store doubles in `tests/dbus-client.test.js` and `tests/wire-unpack.test.js` lack it and every client test throws.
**How to avoid:** extend the doubles in the same task; add assertions that features are set before the first `setDevices` and cleared on vanish.

### Pitfall 6: Stale capacity on screen
**What goes wrong:** "A capacity tick or a charge-power reading alone fires nothing" [CITED: usbeehive CHANGELOG 0.13.0], and `VerdictChanged` fires only on a code or severity change, not on facts [VERIFIED: DBUS-V6-DESIGN-SPEC.md:1597-1600]. Popover open only re-renders the store (`tile.js:192-195`). The battery row's `80%` and the verdict detail's capacity can be hours old.
**How to avoid:** on popover open, call a new public `DBusClient.refreshEntries(ids)` (wrapping `_refreshEntry`) for `typec_port` entries carrying a `battery` section; the existing in-place repaint (`tile.js:136ff`) applies the replies. Async, no polling.

### Pitfall 7: Stale "Often a battery charge limit." hedge
**What goes wrong:** `sink_limit` detail says `_('Often a battery charge limit.')` [VERIFIED: verdict-text.js:115]. usbeehive 0.13.0 dropped that hedge because the battery codes now explain a small draw [CITED: usbeehive CHANGELOG 0.13.0, "drop the 'often a battery charge limit or thermal policy' hedge"]. Keeping it contradicts CHG-02 when the battery is not the reason.
**How to avoid:** remove the hedge (leave no detail, or a neutral one); the msgid then disappears from the .pot.

### Pitfall 8: Family-level mute scope
**What goes wrong:** muting `on_battery_with_charger` on `typec:port1` also mutes `cable_limit`/`cable_no_emarker` warnings on that port, and a v2.11 port mute migrated to `(typec:portN, charging)` silences the new notification.
**Why:** the locked key is `(id, family)`, not code.
**How to avoid:** nothing to change; record it in CHANGELOG wording ("charging warnings for that port") so users are not surprised.

### Pitfall 9: Untestable logic in gettext modules
**What goes wrong:** `verdict-text.js`, `device-store.js`, `label-table.js`, `popover.js` import `resource:///org/gnome/shell/extensions/extension.js` and cannot load under bare gjs; CI covers them only with source greps (e.g. `tests/notify-policy.test.js:261-266` checks `case '<code>':` exists).
**How to avoid:** Pattern 2; extend the structural guard's code list with the eight new codes, and assert `verdict-text.js` imports the known-code set from the policy module.

### Pitfall 10: Empty-port battery noise
**What goes wrong:** the `battery` section rides on every `typec_port`, including empty ones, so every port row (two to four on a laptop) shows the same battery row.
**How to avoid:** see Open Question 1; strict SC1 reading shows it on every port.

### Pitfall 11: `%` in gettext strings
Use `%d%%` inside `_('…').format()`; verified to print a literal `%` under gjs. A bare `%` followed by a letter would be parsed as a format spec.

## Code Examples

### Verdict text for the new codes (verdict-text.js shape)
```js
// Source: pattern from existing verdict-text.js:71-135; facts per usbeehive src/verdict.rs:644-665
case 'charge_limit_reached': {
    const end = numberFact(facts, 'charge_end_threshold_pct');
    const cap = numberFact(facts, 'capacity_pct');
    value = end !== null
        // Translators: %d is a battery charge limit in percent, e.g. "Charge limit reached (80%)".
        ? _('Charge limit reached (%d%%)').format(end)
        : _('Charge limit reached');
    detail = cap !== null
        // Translators: %d is the battery charge in percent.
        ? _('The battery is at %d%%; charging pauses at the limit.').format(cap)
        : null;
    break;
}
case 'on_battery_with_charger': {
    value = _('Charger connected but running on battery');
    detail = chargerSentence(facts);                  // "The charger can supply 65 W." or null
    break;
}
```
Note `on_battery_with_charger` facts are `battery_status`, `charger_max_mw`, `requested_mw` only (no `capacity_pct`) [VERIFIED: src/verdict.rs:591-594, 663]. Do not render `requested_mw` as "drawing N W": it is a request, never a measurement (CHG-04 wording rule).

### Tile mapping (device-store.js shape)
```js
// Source: existing device-store.js:112-149 shape
if (tier?.tier === 'charging_issue' && tier.code === 'on_battery_with_charger')
    // Translators: tile title/subtitle when a charger is plugged in but the laptop runs on battery.
    return {title: _('On battery'), subtitle: _('charger connected')};
if (tier?.tier === 'battery')
    return {title: _('Battery'), subtitle: batteryStateLabel(tier.code)};  // local switch of literal msgids
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Battery limits inferred from `sink_limit` + "often a battery charge limit" hedge | Explicit battery codes on the port's `charging` verdict | usbeehive 0.13.0 | usbee drops the hedge and renders the codes |
| UCSI operating point always published | `power.contract_trusted`; distrusted figures omitted | usbeehive 0.13.0 (F1) | usbee must not present a contract on distrusted ports |
| `pd_revision` on every port | Omitted for non-PD ports without PD evidence | usbeehive 0.13.0 | Client-side suppression still needed for the edge case |
| Gate on `Version` | Gate optional surfaces on `Features` | v3.0 milestone decision | First built here, reused by Phases 7-8 |

## Tests To Extend

| Test file | Today | Add |
|-----------|-------|-----|
| `tests/charging-policy.test.js` (new) | — | `trustedPower` (false strips three keys; true and absent keep them; non-object → `{}`), `isNonPdPowerMode` for every 4.17 token plus `unknown`/garbage, `CALM_BATTERY_CODES` membership (not `on_battery_with_charger`, not `charger_held_back`), `batteryRowParts` (missing keys omitted, start 0 dropped, `unknown` status dropped, bad types ignored, never throws) |
| `tests/device-readers.test.js` | `deriveChargingTier` tiers (lines 72-203) | `charging_issue` carries `code`; `on_battery_with_charger` with `requested_mw` present; `battery` tier for each calm code with `requested_mw 7000`/`contract_mw 140000` (Pitfall 1); warning beats battery; `charging_on_hold` (notice) is battery tier not issue; distrusted port gives `watts === null`; `powerOpMode` returned |
| `tests/wire-unpack.test.js` | unpack boundary | `featureSet` (non-array → empty, drops non-strings and `''`); a real `GLib.Variant('as', …)` through `recursiveUnpack` |
| `tests/dbus-client.test.js` | proxy doubles with `Version` (lines 150-195), CR-01 owner-read test (line 1036) | `Features` on the double → store features set before first snapshot; null `Features` → empty set; owner-acquired path reads `Features` from the new owner; vanish clears; `refreshEntries` issues GetDevice per id |
| `tests/forward-compat.test.js` | XML declaration checks (549-559) and byte-equality (581-584) | both sides declare `<property name="Features" type="as" access="read">` |
| `tests/property-policy.test.js` | tier and label-step checks (198-209) | every `battery.*` key and `power.contract_trusted` is `dedicated`; `typec.power_op_mode` value map has `'default'` → contains "USB default power" (source check) |
| `tests/notify-policy.test.js` | `verdict-text.js` code guard (261-266) | the eight new codes; `verdict-text.js` imports the known-code set from `charging-policy.js`; "Often a battery charge limit" gone |
| `tests/verdict-mutes.test.js` | mute helpers | `(typec:port1, charging)` mute covers an `on_battery_with_charger` verdict (structural; behavior already generic) |

Commands: one file `gjs -m tests/<file>.test.js`; full suite `for t in tests/*.test.js; do gjs -m "$t" || exit 1; done` (from repo root; mirrors CI).

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | Tile text "On battery / charger connected" for `on_battery_with_charger` | Pattern 3 | Wording only; UI-SPEC can change it |
| A2 | Tile title "Battery" for the calm battery tier | Pattern 3 | Wording only |
| A3 | Battery tier selects the first calm-coded `typec_port` by port number | Pattern 3 | With two charger ports carrying different calm codes the tile picks the lower port; low impact |
| A4 | GDBusProxy reloads cached properties on owner change; usbee reads from the owner anyway, so correctness does not depend on it | Pattern 1 | None if the owner read is implemented |
| A5 | A `status` of `unknown` and a start threshold of 0 are omitted from the battery row | Pattern 2 | Cosmetic |

## Open Questions

1. **Battery row on empty ports**
   - What we know: the section rides on every `typec_port`, empty ones included; SC1 says "the port shows a battery row".
   - What's unclear: whether repeating the system battery on every port row (including empty ones) is wanted.
   - Recommendation: follow SC1 literally (every port carrying the section); let UI-SPEC decide whether to limit it to non-empty ports. `hide-empty-ports` already hides empty rows for users who enable it.
2. **Tile wattage on a distrusted PD port with no battery code**
   - What we know: `requested_mw` is absent, so the `power` tier gives `watts === null` and the subtitle is the em-dash.
   - What's unclear: whether "Charging / —" is acceptable, or "up to %s" from `charger_max_mw` (the CLI prints "Charging in: up to 65W [charger claim]").
   - Recommendation: keep the em-dash in this phase (honest "unknown", existing convention); a charger-claim caption is Phase 8 (source labels).
3. **`power.contract_trusted false` explanatory row**
   - What we know: no contract row renders when the keys are absent.
   - Recommendation: optional neutral row "PD contract: not reported reliably" on PD ports with `contract_trusted === false`, no wattage. Low cost; planner's call.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| gjs | All unit tests | ✓ | 1.88.0 | — |
| xgettext / msgfmt | .pot regeneration | ✓ | 0.23.2 | — |
| gnome-extensions | (not used: no pack/install this phase) | ✓ | 50.1 | — |
| GNOME Shell | Human UAT only | ✓ | 50.1 | — |
| dbus-run-session, gdbus, busctl | Private-bus wire checks | ✓ | dbus 1.16.2 / GLib 2.88 / systemd 259 | — |
| usbeehived 0.13.0 | Private-bus `Features`/introspection check | ✓ (local build `../usbeehive/target/release/usbeehived` 0.13.0) | 0.13.0 | — |
| usbeehived on PATH | — | 0.12.0 (user's install; do not touch) | 0.12.0 | Use the local target build |
| Battery / Type-C hardware | Live battery payloads | ✗ on this machine (private daemon listed no `typec:` entries) | — | Fixtures from `battery_scenarios.rs`; the daemon has no `--sysfs-root` replay (only the CLI does); real-hardware check on the laptop `yogi` is human UAT |

**Missing dependencies with no fallback:** none blocking.
**Missing dependencies with fallback:** battery hardware → test fixtures + human UAT.

## Security Domain

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no | — |
| V3 Session Management | no | — |
| V4 Access Control | no | session bus, per-user |
| V5 Input Validation | yes | type checks at the unpack boundary (`typeof` / `Number.isFinite`), `featureSet` normalization, `verdictMuteEntries` for GSettings |
| V6 Cryptography | no | — |

### Known Threat Patterns

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| `battery.name`, verdict `summary`/`detail` interpreted as markup | Tampering | St `.text` only (popover invariant); prefs `GLib.markup_escape_text` (unchanged) |
| Malformed `Features` (non-array, non-strings, huge list) | Denial of service | `featureSet` drops non-strings; a `Set` lookup; optional size cap like `RECENT_HEADLINES_MAX` |
| Out-of-range numbers (`capacity_pct` 250, negative thresholds) | Tampering | `batteryRowParts` accepts only finite 0-100 percentages; otherwise omit |
| Poisoned `verdict-mutes` | Tampering | Existing `verdictMuteEntries` normalization (T-05-10) |

## Sources

### Primary (HIGH confidence)
- `/home/blk/projects/oss/usbeehive/.planning/specs/DBUS-V6-DESIGN-SPEC.md` sections 2.1-2.3, 3, 4.8, 4.17, 4.26-4.28, 5 (rows 1050-1074, 1108-1115), 7.1-7.2, 8.1, 11
- `/home/blk/projects/oss/usbeehive/src/diagnostic.rs:120-419`, `src/verdict.rs:361-421, 531-666`
- `/home/blk/projects/oss/usbeehive/tests/battery_scenarios.rs:1785-2177`, `tests/dbus_v6_interface.rs:805-894, 1333-1370`
- `/home/blk/projects/oss/usbeehive/tests/golden/` (`lenovo_ucsi_*`, `battery_*`, `on_battery_with_charger`)
- usbee sources read in full or in the cited ranges: `verdict-text.js`, `tile-policy.js`, `device-store.js`, `property-policy.js`, `label-table.js`, `wire-unpack.js`, `notify-policy.js`, `dbus-client.js:1-559`, `popover.js` (cited ranges), `prefs.js:86-155`, `tile.js:110-225`
- Live: private-bus `Features` from usbeehived 0.13.0; libgjs `Gio.js` override; gjs `format` probe

### Secondary (MEDIUM confidence)
- `/home/blk/projects/oss/usbeehive/CHANGELOG.md` 0.13.0; `.planning/MILESTONE-INPUT-usbeehive-0.13-handover.md`; consumer spec 9.4

## Metadata

**Confidence breakdown:**
- Wire shapes: HIGH (daemon source, tests and a live read)
- Code paths to change: HIGH (every reader located by grep and read)
- Tile/row wording: MEDIUM (SC2 pins two strings; the rest inferred, marked [ASSUMED])
- Pitfalls: HIGH (each reproduced from fixtures or source)

**Research date:** 2026-12-08
**Valid until:** 2027-01-07 (stable: usbeehive 0.13.0 is released; re-check if a 0.13.x adds `charger_held_back` production or new codes)
