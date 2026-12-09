# Phase 8: Faults and source labels - Research

**Researched:** 2026-12-08
**Domain:** GNOME Shell extension (GJS, ESM) consuming the usbeehive Devices6 D-Bus payload: one verdict family (`fault`), one kernel key, the `sources` section, and a header-count wording fix
**Confidence:** HIGH (every in-repo claim was read this session; the daemon payload was read from the daemon's own source and tests)

## Summary

This phase adds no new machinery. Each item hooks into a path that already exists. The `fault`/`over_current` warning already reaches a notification today. `verdictAllowed()` gates only the four Phase 7 families. `isNotifiableVerdict()` keys on severity alone. The notifier mutes per (id, family). The title is built in the generic fallback of `verdictNotificationText`, which prints the headline and the daemon's English summary. The fault work is three things: a gettext branch in `verdict-text.js`, a Features gate decision for `verdict:fault`, and a family label in the prefs mute list.

`kernel.over_current_count` currently reads as an unknown key, so it renders as a raw technical-tier row. The test suite uses it as its example of an unknown key, so that test must change. **Main finding:** the daemon publishes the key with value **0** on every USB entry whose hub port has a readable counter. On real hardware that is essentially every USB device: on this host, 43 of 43 hub ports have the file, and all read 0. Taken literally, D-03 ("default-tier row ... only when the key is present") would add "Over-current events: 0" to every USB device's panel. The recommendation below keeps a non-zero count in the default tier and moves a zero count to the technical tier. That still renders whenever the key is present, so FLT-02 holds.

`sources` arrives as a flat `a{sv}` of `"section.key" -> token`. `flattenSections` already leaves it out of the property loop, and the Features gate never touches it. Captions need three pieces. First, a zero-import lookup that returns a known token or null, gated on `store.hasFeature('sources')`. Second, a gettext token-to-caption table in `label-table.js`. Third, an optional caption argument on `buildPropertyRow` that the generic loop and about ten dedicated rows pass. WR-05 was partly fixed in `dcbd899`, which counts USB devices only. D-09 replaces that with "count every row, and say 'devices' instead of 'USB devices' when a non-USB row is listed".

**Primary recommendation:** Use three plans, or two if the planner merges the small ones:
- **(A) Fault:** gate, notification text, prefs label, and the over-current row with its value-dependent tier.
- **(B) Source captions:** the token lookup, the caption table, the `buildPropertyRow` caption slot, and the wiring into the generic loop and the dedicated rows.
- **(C) WR-05 header:** ngettext pairs, the `{count, usbOnly, issues}` return shape, and test guard updates.
- Each plan regenerates the `.pot` with the exact CLAUDE.md command, or the last plan does it once.

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

### Faults
- **D-01:** `fault`/`over_current` (`warning`) needs no new notification machinery. It flows through `notify-policy.js` and `dbus-client.js` exactly like charging/cable_trust/data_rate warnings, keyed on (`id`, `family`) and mutable via `verdict-mutes`. Verify the verdict gate (`verdictAllowed`) admits `fault`/`over_current` and fix it if not. *inferred*
- **D-02:** Add a `fault` + `over_current` branch to `verdictNotificationText` in `verdict-text.js`: gettext title naming the port or device ("... - Over-current fault"), body from the `over_current_count` fact where present (ngettext), else the daemon's advisory text. `reenumerated` (`notice`) stays unhandled: not a warning, no notification (out of scope). *inferred*
- **D-03:** `kernel.over_current_count` renders in the detail panel through the existing label table / property policy as a default-tier row with a label (e.g. "Over-current events"), only when the key is present; absent key means no row. `kernel.reenumeration_count` is not required; leave it technical-tier. *inferred*
- **D-04:** Mute management UI in prefs lists mutes generically by (id, family); confirm a `fault` mute lists and unmutes with a readable family label (add a label if the prefs list maps families by a table).

### Source labels
- **D-05:** Source captions only when `store.hasFeature('sources')` is true AND the device's `sections.sources['section.key']` holds a known token. Unknown token, absent `sources`, a non-string value, or a feature not listed: no caption, no error, no log. *(SRC-02)*
- **D-06:** Token to caption (gettext, short, lowercase-ish, dim style class consistent with existing captions): `emarker_claim` "e-marker claim", `charger_claim` "charger claim", `negotiated` "negotiated", `measured` "measured", `descriptor` "from descriptor", `database` "from database", `kernel` "from kernel". A pure mapping function in an existing or new small module (e.g. `property-policy.js` or `label-table.js`), unit-testable without the Shell. *inferred*
- **D-07:** Where captions go: (a) generic property-loop rows (value gets a caption suffix/sub-label for the labeled key); (b) dedicated rows whose value comes from a labeled key: cable rating rows (`cable.*`), charger/PDO and requested/contract power rows, link speed, battery capacity, vendor. Priority is claim-vs-measurement clarity: cable and charger rows MUST be captioned; the rest captioned where the dedicated row has a single clear labeled key. Do not caption `typec.*`, `topology.*`, `trust.*`, verdicts or any key not in `sources`. The captions are display-only and never change tile text, notification text, or sorting. *inferred*
- **D-08:** Caption presentation: appended in a muted `St.Label` style class (reuse existing dim/caption class) or a second line of the row's detail text, whichever the existing row builders support with least change; no new widget kinds, no private Shell API.

### WR-05 header count
- **D-09:** The popover header counts every row the list shows (`devices.length` after gating). Wording *inferred*: when all rows count as USB devices (`countsAsUsbDevice`) keep the existing text ("1 USB device" / "%d USB devices"); otherwise use the neutral "1 device" / "%d devices". Use `ngettext` with proper plural forms for both pairs. Tile Tier 3 (title "USB", subtitle "N devices") keeps counting USB only, since its title says USB. Update the .pot with the exact CLAUDE.md command and the existing tests asserting the USB-only count.

### Claude's Discretion
Module placement, exact label strings, caption style class, test layout, plan split.

### Deferred Ideas (OUT OF SCOPE)
- `reenumerated` notice notification; `kernel.reenumeration_count` row (not in FLT-01/02)
- Human UAT of Phases 5-8 popover visuals on a live Shell (deferred in STATE.md)
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| FLT-01 | The `fault` family code `over_current` (severity `warning`) raises a notification through the single verdict path, mutable per (`id`, `family`) | Already reaches the notifier (Finding F1). Work: a `verdict-text.js` branch (Pattern 2), the optional `verdict:fault` gate (F2), and a prefs subtitle (F3) |
| FLT-02 | `kernel.over_current_count` renders in the device detail when present | Key shape and value-0 noise (F4). Value-dependent tier recipe (Pattern 3). Test that must change (Pitfall 1) |
| SRC-01 | Where the daemon lists `sources` in `Features`, values carry a small caption from the `sources` section so a claimed rating does not read as a measurement | Wire shape (F5). Row-by-row caption map (F6). Lookup/caption split (Pattern 4). `buildPropertyRow` caption slot (Pattern 5) |
| SRC-02 | Unknown source tokens and absent `sources` render no caption and never raise | `sourceTokenOf` contract and its bare-gjs test cases (Pattern 4, Code Examples) |
| (WR-05) | Popover header counts every row; "devices" vs "USB devices" wording | Current code after `dcbd899` (F7). Return-shape change and guards to update (Pattern 6, Pitfall 5) |
</phase_requirements>

## Project Constraints (from CLAUDE.md)

- Pure GJS, ESM only. No bundled binaries, no minified JS, documented Shell API only, no private `St.*` / `Main.panel._*` internals.
- **All USB knowledge comes from usbeehive over D-Bus.** No `/sys` or udev access in USBee. Heavy logic belongs in the daemon. USBee renders the daemon's facts and tokens.
- Every user-visible string goes through gettext. Use `_('…').format(…)`; template literals are never extracted (xgettext skips them). String concatenation for user-visible text is forbidden.
- GSettings schema `org.gnome.shell.extensions.usbee` (no settings change is needed in this phase).
- `.pot` regeneration must use exactly this command, with `prefs.js` first and no `--package-version`:
  `xgettext --from-code=UTF-8 --package-name=USBee -o po/usbee@bitcreed.us.pot usbee@bitcreed.us/prefs.js usbee@bitcreed.us/src/*.js`
  Never hand-edit the `.pot`. The diff should show only `POT-Creation-Date`, line refs and the msgids you touched.
- No version bump, CHANGELOG release section, tag or push in this phase (CONTEXT; the coordinator does those). Earlier phases did add `## [Unreleased]` bullets, which is not a release section.
- Do not `gnome-extensions install --force` onto a symlinked dev install (it wipes the repo tree).
- Notifications use `MessageTray`, never `Gio.Notification`. No synchronous D-Bus.
- Global user rules: US spelling, conventional commits, path-scoped `git commit -- <paths>` (never `git add -A`), keep branch `master`, and run a targeted test after each task plus the full suite once per plan.
- No verdict wording may give an instruction or remedy (quick task 260910-o99 withdrew the Fix row). The daemon's fault wording is deliberately hedged.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Detect over-current, count since connect, raise `fault` verdict | usbeehive daemon | — | The daemon owns fault tracking (`src/fault.rs`); USBee only renders it |
| Decide a verdict family is allowed (Features gate) | `entry-kinds.js` (zero-import, bare-gjs tested) | `device-store.js` wrapper `verdictAllowed(family, code)` | One gate table shared by the popover and the notifier (WR-03) |
| Notification title/body text | `verdict-text.js` (gettext, Shell-only) | `notifier.js` (MessageTray, mutes) | One gettext vocabulary per verdict |
| Over-current row tier (default vs tech) | `property-policy.js` (zero-import) | `label-table.js` (label), `popover.js` (render) | Tier rules live in the import-free module so CI can test them |
| Source token validation and Features gating | `property-policy.js` (zero-import; new `sourceTokenOf`) | — | Must be testable without the Shell (D-06) |
| Token → caption string | `label-table.js` (gettext, lazy table) | — | Same lazy-gettext pattern as `valueTable()` |
| Caption rendering | `popover.js` `buildPropertyRow` + call sites | `stylesheet.css` new dim class | St widgets live only in popover.js |
| Header wording and count | `tile.js` `_setHeader` | `popover.js` return values, `entry-kinds.js` `countsAsUsbDevice` | Header is tile-owned; the counts come from the render pass |
| Mute list family label | `prefs.js` `subtitleFor` | — | Separate prefs process |

## Findings (verified this session)

### F1. The fault warning already reaches the notifier
- The verdict gate tables. `[VERIFIED: usbee@bitcreed.us/src/entry-kinds.js:40-67]`:
  - `FEATURE_NAMES` = `['network', 'network'], ['verdictNetwork', 'verdict:network'], ['ethtool', 'ethtool'], ['display', 'display'], ['drm', 'drm'], ['verdictDisplay', 'verdict:display'], ['thunderbolt', 'thunderbolt'], ['verdictDataLink', 'verdict:data_link'], ['verdictCableTrust', 'verdict:cable_trust']`
  - `FAMILY_FLAG` = `['network', 'verdictNetwork'], ['display', 'verdictDisplay'], ['data_link', 'verdictDataLink'], ['cable_trust', 'verdictCableTrust']`
  - `fault` is not in `FAMILY_FLAG`, so `keepVerdict` returns true and `verdictAllowed('fault', 'over_current', flags)` admits it today. `[VERIFIED: entry-kinds.js:143-151, 283-285]`
- `isNotifiableVerdict(change, verdict)` is `(change === 'raised' || change === 'updated') && verdict?.severity === 'warning'`. `[VERIFIED: usbee@bitcreed.us/src/notify-policy.js:250-253]`
- `DBusClient._onVerdictChanged` calls `this._store.verdictAllowed?.(family, verdict?.code)`, then `this._notifier?.onVerdictChanged(id, family, change, verdict, context)`. The context is `{headline, portNumber, headlineOf}`. `[VERIFIED: usbee@bitcreed.us/src/dbus-client.js:619-646]`
- `Notifier.onVerdictChanged` uses one notification per `notificationKey(id, family)`. It reads `verdict-mutes` live, calls `verdictNotificationText(family, verdict, context)`, and offers the action `_("Don't notify about this again")`, which mutes `(subject.id, subject.family, subject.headline)`. `[VERIFIED: usbee@bitcreed.us/src/notifier.js:150-205]`
- Today a fault takes the fallback in `verdictNotificationText`: the title is `_('USB-C Port %d')` or the headline, and the body is the daemon's `summary`/`detail` joined by `\n`. `[VERIFIED: usbee@bitcreed.us/src/verdict-text.js:719-724]`
- A `warning` fault also gives the row the amber border and counts as an issue, because `hasIssue(device)` is `hasWarningVerdict(device) || hasLinkIssue(device)`. `[VERIFIED: usbee@bitcreed.us/src/device-store.js:361-363]` No detail-panel row explains that amber yet; see Pattern 3.
- The daemon payload. `[VERIFIED: usbeehive/src/verdict.rs:485-516]` code `"over_current"`, `Severity::Warning`, `Culprit::Unknown`, summary `"The hub port reported an over-current condition during this session"`, fact `("over_current_count", n)` with `n > 0`. The dbus test asserts `code == "over_current"`, `severity == "warning"`, `culprit == "unknown"` and `facts.over_current_count == 2`. `[VERIFIED: usbeehive/tests/dbus_v6_interface.rs:2183-2189]`
- Spec 7.2: `fault` is "raised only: once raised a `fault` verdict stays until the connection ends, and it is never `cleared`". Also "When both apply, `over_current` wins and the transition is an `updated`." `[CITED: usbeehive DBUS-V6-DESIGN-SPEC.md 7.2 lines 1541-1554]` A `reenumerated` notice that is later overtaken by `over_current` therefore arrives as `updated` at `warning`, and `isNotifiableVerdict` accepts it.
- Spec 7.1/8.1: a change in facts alone (count 2 to 5) moves no `since_generation` and fires no `VerdictChanged`. The notification body keeps the count from the time it was raised. `[CITED: DBUS-V6-DESIGN-SPEC.md 7.1 line 1333]`

### F2. `verdict:fault` is in 0.13.0 Features
`[VERIFIED: usbeehive/src/dbus/v6.rs:148-173]` `FEATURES` includes `"verdicts"`, `"sources"`, `"verdict:charging"`, `"verdict:data_rate"`, `"verdict:data_link"`, `"verdict:cable_trust"`, `"verdict:network"`, `"verdict:fault"`, `"verdict:hub_power"`, `"verdict:display"` and `"thunderbolt"`. `"ethtool"` and `"drm"` are added only with their build features.

Gating `fault` on `verdict:fault` matches the Phase 7 pattern and costs nothing against 0.13.0. It also honors the CONTEXT phase boundary ("Gated on `Features` through `store.hasFeature()`"). **Recommend gating:** add `['verdictFault', 'verdict:fault']` to `FEATURE_NAMES` and `['fault', 'verdictFault']` to `FAMILY_FLAG`. The gate then also strips a `fault` verdict from the popover view (amber border) when the feature is absent, which is consistent. See Pitfall 4 for the test that must change.

### F3. The prefs mute list maps families by a switch
`[VERIFIED: usbee@bitcreed.us/prefs.js:90-99]`
```js
const subtitleFor = family => {
    switch (family) {
    case 'charging':
        return _('Charging warnings muted');
    case 'data_rate':
        return _('Data-rate warnings muted');
    default:
        return _('Warnings muted');
    }
};
```
A fault mute already lists, labeled "Warnings muted", and unmutes through `withoutVerdictMute(readMutes(), id, family)`, which is generic. `[VERIFIED: prefs.js:140-143]` D-04 asks for a readable label: add `case 'fault': return _('Fault warnings muted');`. `cable_trust` (`epr_contradiction`) also falls to the default; adding `_('Cable warnings muted')` is optional and outside FLT scope.

### F4. `kernel.over_current_count` is present with value 0 on almost every USB device
- The daemon writes the key only when the fault hint has a count: `if let Some(n) = s.fault.and_then(|f| f.over_current_count) { put(&mut map, "over_current_count", n); }`. `[VERIFIED: usbeehive/src/dbus/v6/kernel.rs:29-47]`
- The hint gives `dev.over_current_count.map(|_| 0)` when the port has a readable counter and nothing has been counted, so the value is **0**. `[VERIFIED: usbeehive/src/fault.rs:571-577]`
- The daemon always enables tracking: `pub fn new(mut manager: DeviceManager) -> Self { manager.enable_fault_tracking(); …`. `[VERIFIED: usbeehive/src/dbus/state.rs:66-68]`
- The dbus test asserts `over_current_count == 0` on `usb:2-1.1` before any fault. `[VERIFIED: usbeehive/tests/dbus_v6_interface.rs:2170]`
- On this host, `ls /sys/bus/usb/devices/*/*-port*/over_current_count | wc -l` gives `43`, and all 43 read `0`. `[VERIFIED: probe this session]` Root-hub ports carry the counter, so every USB device has the key.
- Today it has no tier entry, so `propertyTier` returns `'tech'` (unknown key) and it renders raw under technical details. `[VERIFIED: usbee@bitcreed.us/src/property-policy.js:233-240]`
- Wire type `u` (spec section 5 row: `kernel.over_current_count | u | count, hub port over_current_count since connect`). `[CITED: DBUS-V6-DESIGN-SPEC.md line 1136]` On a Type-C port the key is never set; ports carry only `kernel.reenumeration_count`. `[VERIFIED: kernel.rs:49-57]`

### F5. The real shape of `sources`
- Built as `put(&mut map, key, src.wire_token())` for each labeled key, and absent when no fact is labeled. `[VERIFIED: usbeehive/src/dbus/v6/sources.rs:13-26]` The `a{sv}` keys are full `"section.key"` strings, and each value is an `s` token.
- Tokens. `[VERIFIED: usbeehive/src/sources.rs:64-74]` `"emarker_claim"`, `"charger_claim"`, `"measured"`, `"negotiated"`, `"database"`, `"kernel"`, `"descriptor"`. The enum is `#[non_exhaustive]` (`sources.rs:30`), so new tokens can appear, and SRC-02 requires that they render no caption.
- `LABELED_KEYS`. `[VERIFIED: usbeehive/src/sources.rs:99-153]` `identity.vendor`, `identity.product_db`, `identity.driver`, `link.speed_mbps`, `link.usb_version`, `link.capable_speed_mbps`, `link.capable_gen`, `link.functional_floor_mbps`, `link.capable_rx_lanes`, `link.capable_tx_lanes`, `power.charger_max_mw`, `power.pdos`, `power.requested_mw`, `power.contract_mv`, `power.requested_ma`, `power.contract_mw`, `power.sourcing_mw`, `power.declared_max_ma`, `cable.speed`, `cable.speed_mbps`, `cable.current`, `cable.max_current_ma`, `cable.max_power_mw`, `cable.max_vbus_mv`, `cable.epr_capable`, `cable.plug_type`, `cable.latency_max_ns`, `cable.vendor_id`, `cable.product_id`, `cable.type`, `cable.vendor`, `cable.fingerprint_name`, `cable.emarker_chip_vendor`, `network.speed_mbps`, `network.duplex`, `network.carrier`, `network.rx_errors_count`, `network.tx_errors_count`, `network.adapter_max_mbps`, `kernel.quirks`, `kernel.over_current_count`, `kernel.reenumeration_count`, `battery.capacity_pct`, `battery.charge_end_threshold_pct`, `battery.charge_start_threshold_pct`, `display.pnp_id`, `display.edid_version`, `display.max_width_px`, `display.max_height_px`, `display.max_refresh_hz`, `display.live_width_px`, `display.live_height_px`, `display.live_refresh_hz`.
- A key is in `sources` exactly when its section publishes it. The dbus test checks this both ways over every fixture. `[VERIFIED: usbeehive/tests/dbus_v6_interface.rs:1372-1450]` `sources.cable.max_power_mw == "emarker_claim"` and `sources.power.charger_max_mw == "charger_claim"`. `[VERIFIED: dbus_v6_interface.rs:1459-1468]`
- Real Type-C port example from the golden CLI JSON (same map as Devices6; `sources.rs` header comment). `[VERIFIED: usbeehive/tests/golden/cable_proven_by_contract.json via python dump]`:
  `{"cable.current": "emarker_claim", "cable.epr_capable": "emarker_claim", "cable.latency_max_ns": "emarker_claim", "cable.max_current_ma": "emarker_claim", "cable.max_power_mw": "emarker_claim", "cable.max_vbus_mv": "emarker_claim", "cable.plug_type": "emarker_claim", "cable.product_id": "emarker_claim", "cable.speed": "emarker_claim", "cable.speed_mbps": "emarker_claim", "cable.type": "emarker_claim", "cable.vendor": "database", "cable.vendor_id": "emarker_claim", "power.charger_max_mw": "charger_claim", "power.contract_mv": "negotiated", "power.contract_mw": "negotiated", "power.pdos": "charger_claim", "power.requested_ma": "negotiated", "power.requested_mw": "negotiated"}`
- Real USB device on this host (0.13.0 CLI `--json`, first entry): `{'identity.driver': 'kernel', 'identity.vendor': 'database', 'kernel.quirks': 'kernel', 'link.speed_mbps': 'negotiated', 'link.usb_version': 'descriptor', 'power.declared_max_ma': 'descriptor'}`. `[VERIFIED: probe this session]` The one-shot CLI has fault tracking off, so `kernel.over_current_count` is absent there.
- In USBee: `unpackDict` gives `device.sections.sources` as a plain object of strings. `flattenSections` skips `section === 'verdicts' || section === 'sources'`. `[VERIFIED: usbee@bitcreed.us/src/wire-unpack.js:127-145]` `gateEntries` never touches `sources` (`entry-kinds.js:159-203`).
- `Features` lists `"sources"` (F2). `store.hasFeature(name)` is `this._features.has(name)`. `[VERIFIED: usbee@bitcreed.us/src/device-store.js:432-433]` The battery precedent puts a Features flag on the render context: `battery: store.hasFeature('battery')`. `[VERIFIED: popover.js:237-246]`

### F6. Which rows consume labeled keys (the caption map)
All builder locations are `[VERIFIED: usbee@bitcreed.us/src/popover.js]` with the line numbers given. Tokens are from F5.

| Row (builder) | Renders key(s) | Token(s) in practice | Caption? |
|---|---|---|---|
| Generic loop, default tier (`buildPropertyLoop` 1553-1583) | `cable.speed`, `cable.max_power_mw` | `emarker_claim` | **MUST** (D-07) |
| Generic loop, default tier | `cable.vendor` | `database` | yes |
| Generic loop, default tier | `power.charger_max_mw` (only when `power.pdos` is empty: line 1559) | `charger_claim` | **MUST** |
| Generic loop, default tier | `power.declared_max_ma` | `descriptor` | yes |
| Generic loop, default tier | `link.host_max_mbps`, `link.cable_max_mbps`, `identity.mount`, `topology.usb_device_id`, `typec.dp_lanes` | not labeled | none (no `sources` entry) |
| Generic loop, tech tier | `cable.current`, `cable.type`, `identity.product_db`, `link.capable_gen`, `link.functional_floor_mbps`, `kernel.quirks`, `network.adapter_max_mbps`, `display.edid_version` and the raw unknown `cable.*` keys (`cable.speed_mbps`, `cable.max_current_ma`, `cable.max_vbus_mv`, `cable.epr_capable`, `cable.plug_type`, `cable.latency_max_ns`, `cable.vendor_id`, `cable.product_id`, `cable.fingerprint_name`, `cable.emarker_chip_vendor`) | as F5 | yes, generic: `sourceTokenOf(sources, key)` |
| Generic loop (new) | `kernel.over_current_count` | `kernel` | yes, generic |
| Link row (`buildLinkBlock` 1674-1747, row at 1698) | `link.speed_mbps` | `negotiated` | yes |
| Capability row (1721-1727) | `link.capable_speed_mbps` | `descriptor` | yes |
| PD contract row (1128-1139) | `power.contract_mv` + `power.requested_ma` | `negotiated` | **MUST** (negotiated vs claim is the point) |
| "Power mode" row on a non-PD port (1119-1127) | `typec.power_op_mode` | not labeled | none |
| Charger PDOs header row (`buildPdoListBlock` 1927-1928, value `''`) | `power.pdos` | `charger_claim` | **MUST**: caption on the header row only, not each PDO row |
| Battery summary row (1415-1418) | `battery.capacity_pct` | `measured` | yes; no caption when only the status shows (the key is then absent from `sources`) |
| Charge thresholds row (1434-1438) | `battery.charge_end_threshold_pct` / `_start_` | `kernel` | yes, when the present keys agree |
| Ethernet row (`buildNetworkBlock` 1235-1238) | `network.speed_mbps` (+ `network.duplex`) | `negotiated` | yes on a live link; none on "No link" |
| Errors row (1261-1263) | `network.rx_errors_count` / `tx_errors_count` | `measured` | yes |
| PnP ID / Top mode / Live mode (`buildDisplayBlock` 1306-1319) | `display.pnp_id` / `display.max_*` / `display.live_*` | `descriptor` / `descriptor` / `negotiated` | yes; Live mode only when `liveModeStatus === 'read'` |
| Connector, Thunderbolt, Cable trust, charging/data-link verdict rows, hub rows, Path captions, USB ID, Summary, Subclass, Driver not bound | `display.connector*`, `link.tb_*`, `trust.*`, verdicts, `topology.*`, `identity.vendor_id` | not labeled | **never** (D-07) |
| **"vendor" (D-07)** | `identity.vendor` | `descriptor`/`database`/`kernel` | **No row exists.** `identity.vendor` is in `DEDICATED_KEYS` (`property-policy.js:74`) and appears only inside the collapsed headline fallback (`link-verdict.js:455-470`). Headlines must not change (D-07: display-only, never the title). The only vendor row is `cable.vendor`, covered by the generic loop. Treat "vendor" in D-07 as `cable.vendor` *[inferred]* |

`power.requested_mw`, `power.sourcing_mw` and `power.contract_mw` are labeled but render as no row. They are `DEDICATED_KEYS` and are read only inside verdict text. Nothing to caption.

### F7. The header today (after `dcbd899`)
- `populateDeviceRows` returns `count: devices.filter(countsAsUsbDevice).length, issues: devices.filter(hasIssue).length`. `[VERIFIED: popover.js:402-407]` The empty-list path returns `{count: 0, issues: 0}` (`popover.js:379`). `updateDeviceRowsInPlace` returns the same shape (`popover.js:552-557`), or `null` when it does not own the section.
- `countsAsUsbDevice(entry)` is `isDict(entry) && !NON_USB_CATEGORIES.has(entry.category)`, with `NON_USB_CATEGORIES = new Set(['display', 'thunderbolt_device', 'thunderbolt_peer'])`. `[VERIFIED: entry-kinds.js:242-256]`
- `_setHeader(n, issues)`: `const hdrTitle = n === 1 ? _('1 USB device') : n >= 0 ? _('%d USB devices').format(n) : _('USB devices');` plus the subtitle `_('1 issue')` / `_('%d issues')`. `[VERIFIED: tile.js:477-486]` There are three callers: `this._setHeader(result.count, result.issues)` at tile.js:152 (store changed), the same at tile.js:274 (filter change), and `this._setHeader(n, issues)` at tile.js:461 (rebuild; `n = -1` for every non-list state).
- Tile Tier 3: `const attached = devices.filter(d => d.status !== 'empty' && countsAsUsbDevice(d));`, which stays as it is (D-09). `[VERIFIED: git show dcbd899, device-store.js:313-316]`

## Standard Stack

No new libraries. Everything is GJS plus GObject Introspection and gnome-shell's own modules.

### Core
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| `ngettext` from `resource:///org/gnome/shell/extensions/extension.js` | GNOME 45+ | Plural forms for the header (D-09) and the fault body (D-02) | Exported next to `gettext`: `export const { gettext, ngettext, pgettext, } = Extension.defineTranslationFunctions();` `[VERIFIED: gresource extract of /usr/lib/gnome-shell/libshell-18.so, GNOME Shell 50.1]`. Documented for 45+ as `import {Extension, gettext as _, ngettext, pgettext} from '…/extension.js'` `[CITED: gjs.guide/extensions/development/translations.html]` |
| `St.Label` | GNOME 46+ | The caption widget, a third child of the property row | Already the row's label type; no new widget kind (D-08) |
| `xgettext` (GNU gettext) | 0.23.2 on this host | `.pot` regeneration | Extracts `ngettext(s, p, n)` as `msgid`/`msgid_plural` with **no** extra `--keyword` flag (probe: default keywords produced `msgid "%d event"` / `msgid_plural "%d events"`) `[VERIFIED: probe this session]` |

**Installation:** none.

## Package Legitimacy Audit

Not applicable. This phase installs no external packages (pure GJS; no npm/PyPI/crates dependency). **Packages removed:** none. **Packages flagged:** none.

## Architecture Patterns

### System Architecture Diagram

```
usbeehived (0.13.0)
  │  VerdictChanged(id,'fault','raised'|'updated', {code:'over_current',severity:'warning',facts:{over_current_count:n}})
  │  ListDevices/GetDevice → entry.sections{ kernel:{over_current_count:u}, sources:{'cable.max_power_mw':'emarker_claim',…}, verdicts:[…] }
  │  Features: [... 'sources', 'verdict:fault', ...]
  ▼
dbus-client.js ──unpackDict──► DeviceStore (devices, features)
  │ _onVerdictChanged
  │   └─► store.verdictAllowed(family, code) ──► entry-kinds.verdictAllowed (FAMILY_FLAG: +fault→verdict:fault)
  │         allowed? ──no──► drop (cleared always passes)
  │         yes ▼
  ▼
notifier.onVerdictChanged ── isNotifiableVerdict (warning) ── isVerdictMuted(id,family)
  │                                                            muted? → no toast
  ▼
verdict-text.verdictNotificationText('fault', v, ctx) ──► {title: "<headline> — Over-current fault", body: ngettext(count)}
  ▼
MessageTray.Notification  [action: "Don't notify about this again" → verdict-mutes (id,'fault',headline)]
                                                         ▲
prefs.js mute list ── subtitleFor('fault') → "Fault warnings muted" ── unmute

tile.js (popover open) ─► popover.populateDeviceRows / updateDeviceRowsInPlace
   gatedSnapshot (kindFlags) ─► buildRenderContext {…, sources: store.hasFeature('sources')}
   per row: populateDeviceRowMenu
      dedicated rows ──► sourceCaption(sourceTokenOf(sections.sources, [keys], ctx.sources)) ──► buildPropertyRow(key, value, cat, caption)
      buildPropertyLoop ─ flattenSections (skips sources) ─ propertyTier(key, value)
                          (over_current_count: >0 default, 0 tech) ─► buildPropertyRow(label, value, cat, caption)
   returns {count: devices.length, usbOnly: devices.every(countsAsUsbDevice), issues}
   ▼
tile._setHeader(count, issues, usbOnly) ─► ngettext('%d USB device','%d USB devices') | ngettext('%d device','%d devices')
```

### Recommended Project Structure (files touched)
```
usbee@bitcreed.us/
├── prefs.js                 # subtitleFor: + 'fault'
├── stylesheet.css           # + .usbee-detail-source (dim caption)
└── src/
    ├── entry-kinds.js       # FEATURE_NAMES/FAMILY_FLAG: + verdictFault (recommended)
    ├── property-policy.js   # + kernel.over_current_count tiering, + SOURCE_TOKENS, sourceTokenOf()
    ├── label-table.js       # + label 'kernel.over_current_count', + sourceCaption(token)
    ├── verdict-text.js      # + fault/over_current branch (ngettext)
    ├── popover.js           # caption slot in buildPropertyRow; ctx.sources; fingerprint; loop + dedicated rows; header return shape
    └── tile.js              # _setHeader(n, issues, usbOnly) with ngettext pairs
tests/
├── property-policy.test.js  # sourceTokenOf, over-current tiering; swap the unknown-key example
├── entry-kinds.test.js      # kindFlags count; header return guards
├── notify-policy.test.js    # (optional) fault isNotifiable / mute cases
├── dbus-client.test.js      # fault raises with verdict:fault, not without
└── forward-compat.test.js   # Link guard, _setHeader call guard
po/usbee@bitcreed.us.pot     # regenerated (exact command)
CHANGELOG.md                 # [Unreleased] bullets only
```

### Pattern 1: Gate a verdict family on Features (copy the Phase 7 shape)
**What:** add the family to the two tables. No other code changes, because `verdictAllowed`, `gateEntries`, `store.verdictAllowed` and `dbus-client` already consult them.
```js
// src/entry-kinds.js — source: existing table shape, lines 40-67
const FEATURE_NAMES = new Map([
    // …existing nine…
    ['verdictFault', 'verdict:fault'],
]);
const FAMILY_FLAG = new Map([
    // …existing four…
    ['fault', 'verdictFault'],
]);
```

### Pattern 2: The fault notification branch
**What:** compose title and body from `code` + `facts` under gettext. Reuse the existing `'%s — %s'` and `'USB-C Port %d — %s'` msgids, and do not fall back to daemon prose for a known code (verdict-text.js rule, lines 12-17: "For a code this file knows, the daemon's `summary` and `detail` are never shown").
```js
// src/verdict-text.js — import line becomes:
import {gettext as _, ngettext} from 'resource:///org/gnome/shell/extensions/extension.js';

// inside verdictNotificationText, before the generic fallback:
if (family === 'fault' && verdict?.code === 'over_current') {
    // Translators: the finding in a notification title about a hub port.
    const finding = _('Over-current fault');
    const title = portNumber !== null
        ? _('USB-C Port %d — %s').format(portNumber, finding)
        : _('%s — %s').format(headline, finding);
    const count = numberFact(factsOf(verdict), 'over_current_count');
    const body = count !== null && Number.isInteger(count) && count > 0
        // Translators: %d is how many over-current events the hub port reported.
        ? ngettext('The hub port reported %d over-current event since this device was connected.',
            'The hub port reported %d over-current events since this device was connected.',
            count).format(count)
        : _('The hub port reported an over-current condition.');
    return {title, body};
}
```
Wording mirrors the daemon's hedged text (it names no cause and gives no remedy) `[VERIFIED: usbeehive/src/verdict.rs:482-495]`. The exact strings are the planner's call (Claude's discretion).

### Pattern 3: Value-dependent tier for `kernel.over_current_count`
**What:** non-zero goes to the default tier (glanceable), zero goes to the technical tier (reachable, so "present means a row" still holds), absent gives no row. **Why:** F4. Taken literally, D-03 puts a 0 row on every USB device.

Recommended shape, keeping `property-policy.js` zero-import:
```js
// property-policy.js
// Count keys whose 0 is the normal state on every device: a 0 row belongs
// with the technical details, a non-zero count in the default panel.
export const ZERO_IS_TECH_KEYS = new Set(['kernel.over_current_count']);

// tier for a (key, value) pair; propertyTier(key) unchanged for every other key
export function propertyTierFor(key, value) {
    const tier = propertyTier(key);
    if (tier === 'default' && ZERO_IS_TECH_KEYS.has(key) && value === 0) return 'tech';
    return tier;
}
```
- Add `'kernel.over_current_count'` to `KNOWN_KEYS` in the default-tier block (not `GATED_KEYS`), and add the label `['kernel.over_current_count', () => _('Over-current events')],` to `LABEL_SPECS`, with a translators comment ("counted since the device was connected"). The step test (`property-policy.test.js:192-211`) then passes.
- In `buildPropertyLoop`, decide the tier per pair rather than per key. Keep the existing literal calls that the source guards pin: `shouldRenderPropertyValue(key, value)` and `shouldRenderProperty(key, ctx.showTech)`. They must stay textually present. One way: keep the filter as it is and replace both `isTechnicalKey(key)` uses with `propertyTierFor(key, value) === 'tech'`. Make sure the filter still drops a 0 count when `showTech` is false (a pair-level `shouldRender…` helper, or an extra `&& !(propertyTierFor(key, value) === 'tech' && !ctx.showTech)` clause).
- Amber: a `warning` fault paints the row border amber (F1). For a visible cause, add `usbee-detail-warning` to the key label of the over-current row when `verdictOf(device, 'fault')` has `code === 'over_current'` and `severity === 'warning'`. This follows the panel convention (charging, link degraded, epr and hub over-budget rows all amber their key). *[recommended; not in D-03]*
- Value: the plain number through `formatValueForKey`, which falls to `formatTypedValue`. No unit is needed.

### Pattern 4: Source lookup (zero-import) plus caption (gettext)
**What:** split validation from wording so SRC-02 is unit-tested under bare gjs.
```js
// property-policy.js (zero imports, no strings)
export const SOURCE_TOKENS = new Set(['emarker_claim', 'charger_claim',
    'negotiated', 'measured', 'descriptor', 'database', 'kernel']);

/**
 * The source token shared by the given keys, or null. Only keys present in
 * `sources` count; they must all hold the same known token. Never throws.
 */
export function sourceTokenOf(sources, keys, enabled) {
    if (enabled !== true) return null;
    if (sources === null || typeof sources !== 'object' || Array.isArray(sources)) return null;
    const list = Array.isArray(keys) ? keys : [keys];
    let token = null;
    for (const key of list) {
        if (typeof key !== 'string' || !Object.hasOwn(sources, key)) continue;
        const t = sources[key];
        if (typeof t !== 'string' || !SOURCE_TOKENS.has(t)) return null;
        if (token !== null && t !== token) return null;
        token = t;
    }
    return token;
}

// label-table.js (lazy gettext, like valueTable())
let _sourceTable = null;
export function sourceCaption(token) {
    if (_sourceTable === null) {
        _sourceTable = new Map([
            // Translators: source caption, the cable's e-marker chip claims this rating.
            ['emarker_claim', _('e-marker claim')],
            ['charger_claim', _('charger claim')],
            ['negotiated',    _('negotiated')],
            ['measured',      _('measured')],
            ['descriptor',    _('from descriptor')],
            ['database',      _('from database')],
            ['kernel',        _('from kernel')],
        ]);
    }
    return typeof token === 'string' ? _sourceTable.get(token) ?? null : null;
}
```
Call: `sourceCaption(sourceTokenOf(device.sections?.sources, key, ctx.sources))`. Here `ctx.sources = store.hasFeature('sources')` in `buildRenderContext`, the battery precedent. Do not route it through `kindFlags`; that table is for kinds and verdict families.

### Pattern 5: Caption slot on `buildPropertyRow`
**What:** an optional 4th argument. When the caption is a non-empty string, append a third `St.Label` (`style_class: 'usbee-detail-source'`, `y_align: START`, `x_expand: false`, ellipsize NONE like the key label). Every value stays on `.text`, never markup.
- About 40 existing call sites stay as they are (3 arguments).
- The Link row guard `linkCells.length === 2` (popover.js:1713) would skip the verdict color on a captioned Link row. Change it to `linkCells.length >= 2` and update `tests/forward-compat.test.js:688`. `linkCells[1]` is still the value label, because the caption is appended last.
- The `get_children()[0]` amber accesses (key label) are unaffected.
- CSS: no existing class fits as is. `.usbee-row-rate` has `max-width: 6em` and padding, and `.usbee-detail-key` has `min-width: 7em`. Add:
```css
/* Source caption after a detail value (SRC-01): where the value came from. */
.usbee-detail-source {
    color: rgba(255, 255, 255, 0.55);   /* same dim as .usbee-detail-key / .usbee-row-rate */
    font-size: 0.9em;
}
```

### Pattern 6: Header wording (D-09)
```js
// popover.js — both return sites and the empty path
return {count: devices.length, usbOnly: devices.every(countsAsUsbDevice),
    issues: devices.filter(hasIssue).length};
// empty path: {count: 0, usbOnly: true, issues: 0}

// tile.js
import {gettext as _, ngettext} from 'resource:///org/gnome/shell/extensions/extension.js';
_setHeader(n, issues, usbOnly = true) {
    let hdrTitle;
    if (n < 0)
        hdrTitle = _('USB devices');
    else if (usbOnly)
        hdrTitle = ngettext('%d USB device', '%d USB devices', n).format(n);
    else
        // Translators: the list also shows monitors or Thunderbolt docks.
        hdrTitle = ngettext('%d device', '%d devices', n).format(n);
    …
}
// callers: this._setHeader(result.count, result.issues, result.usbOnly)
```
`_('1 USB device')` disappears as a msgid and the singular becomes `%d USB device`. The `.pot` diff shows that churn, which is expected.

### Anti-Patterns to Avoid
- **Reading the daemon's `summary`/`detail` for `over_current`.** It breaks verdict-text.js's own rule for known codes. Use a gettext fallback sentence instead (this diverges from D-02's "else the daemon's advisory text"; see Open Questions).
- **Captioning via string concatenation** (`value + ' (' + caption + ')'`) or `_('%s %s')`: it fuses untranslatable fragments, and the bare `'%s %s'` msgid collides (07 review IN-07). Use the separate label.
- **Captioning the collapsed row, tile, headline, notification or sort.** D-07 forbids it.
- **Putting the token map in `property-policy.js` with strings, or the validation in `label-table.js`.** The first breaks the zero-import, no-strings contract (`property-policy.js:11-15`). The second makes SRC-02 untestable in CI.
- **Template literals inside `_()`.** xgettext skips them.
- **Gating captions on `Version`.** Gate on `Features` only (phase-wide rule).

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Plural forms | Hand-written singular/plural `_()` pairs for new strings | `ngettext` (verified export) | Proper plural forms per locale; xgettext extracts them natively |
| Fault notification lifecycle (dedupe, mute, dismissal on clear or snapshot) | Any fault-specific notifier code | Existing `Notifier.onVerdictChanged` + `snapshotKeepsVerdictNotification` | Already keyed (id, family); a `fault` that leaves with its entry is dropped by the snapshot check (`notify-policy.js:255-279`, comment names `fault`) |
| Feature gating | `store.hasFeature('verdict:fault')` checks sprinkled in dbus-client/notifier | `FAMILY_FLAG` entry | One table feeds the popover and the notifier (WR-03) |
| Deciding sources | Client-side provenance guesses (for example, "cable keys are claims") | The daemon's `sources` section | CLAUDE.md: knowledge flows from usbeehive. The daemon already distinguishes `cable.type` `emarker_claim` from `kernel`, and distrusted UCSI readings carry no label |
| `.pot` | Hand edits | The exact CLAUDE.md xgettext command | Input order is load-bearing |

## Common Pitfalls

### Pitfall 1: The unknown-key test uses `kernel.over_current_count`
**What goes wrong:** `tests/property-policy.test.js:53-58` asserts `propertyTier('kernel.over_current_count') === 'tech'` and that it is hidden by default. Making the key known fails three checks. `[VERIFIED: property-policy.test.js:53-58]`
**How to avoid:** switch those three checks to a key that is guaranteed unknown (for example `'kernel.future_counter'`). Then add new checks for the over-current tiering: 3 gives default, 0 gives tech, and the key is labeled.

### Pitfall 2: Value-0 noise (F4)
**What goes wrong:** every USB device panel says "Over-current events 0".
**How to avoid:** Pattern 3. **Warning sign:** a fixture with `kernel: {over_current_count: 0}` renders a default-tier row.

### Pitfall 3: The Link-row child-count guard
**What goes wrong:** a third caption child makes `linkCells.length === 2` false, so the at-capability/below/degraded color silently disappears from the Link value.
**How to avoid:** use `>= 2` and update the forward-compat guard string.

### Pitfall 4: `kindFlags` exact-count test
**What goes wrong:** adding `verdictFault` fails `tests/entry-kinds.test.js:156-170` ("the result has exactly the nine flags", the `names` map, and "`${name}` alone turns on `${flag}` and nothing else"). `[VERIFIED: entry-kinds.test.js:151-179]`
**How to avoid:** extend `keys`, the `names` map and `ALL_FEATURES` (check what `flagsFrom(ALL_FEATURES)` uses), and change 9 to 10. Add a dbus-client case modeled on "the Features gate covers verdict toasts" (`dbus-client.test.js:1093-1120`): a fault raises with `verdict:fault` listed and stays silent without it, and `cleared` always passes.

### Pitfall 5: Header guards pin the old return shape
**What goes wrong:** `entry-kinds.test.js:1030-1046` asserts `count:  devices.filter(countsAsUsbDevice).length` and "neither returns the bare list length as the count". `forward-compat.test.js:368` asserts `this._setHeader(result.count, result.issues)` with a closing paren. All three fail by design under D-09. `[VERIFIED: entry-kinds.test.js:1030-1046, forward-compat.test.js:355-372]`
**How to avoid:** rewrite them to assert `count: devices.length`, `usbOnly: devices.every(countsAsUsbDevice)` and the 3-argument `_setHeader` call at both in-place sites. Keep the Tier 3 guard (`device-store.js` unchanged).

### Pitfall 6: The fingerprint misses the sources flag
**What goes wrong:** a late Features re-read (`applyFeatures` emits `changed`) that turns `sources` on leaves open rows uncaptioned, because `rowFingerprint` covers `battery` and `kinds` but not the new flag. `[VERIFIED: popover.js:854-878]`
**How to avoid:** add `sources: ctx.sources` to the fingerprint object. `device` (including `sections.sources`) is already in it.

### Pitfall 7: Composite rows with mixed or missing tokens
**What goes wrong:** a caption claims one source for a row built from two facts with different provenance.
**How to avoid:** `sourceTokenOf(sources, [k1, k2], on)` returns null on disagreement and ignores keys absent from `sources`. Pass only the keys the row actually rendered (for example, Live mode keys only when `liveModeStatus === 'read'`, no Ethernet caption on "No link").

### Pitfall 8: `.pot` input order and the `ngettext` msgid churn
Use the exact command (prefs.js first). Expect a diff with: new msgids (`Over-current fault`, the two fault bodies, `Over-current events`, the seven captions, `Fault warnings muted`), the `%d USB device`/`%d USB devices` plural pair, `%d device`/`%d devices`, the removal of `1 USB device`, and line-ref shifts. Nothing else. Do not add `--package-version`.

### Pitfall 9: Shell-only modules cannot run in CI
`popover.js`, `tile.js`, `verdict-text.js`, `label-table.js`, `notifier.js` and `prefs.js` import Shell resources. Cover them with source-level guards (the existing `between(...)`/`includes` style) and `node --check` for syntax. Put every decision (token validity, gating, tiering) in the zero-import modules. `[VERIFIED: .github/workflows/ci.yml:59-89 comment]`

## Code Examples

### SRC-02 cases for `tests/property-policy.test.js`
```js
const S = {'cable.max_power_mw': 'emarker_claim', 'power.pdos': 'charger_claim',
    'cable.vendor': 'database', 'x.future': 'telepathy', 'x.num': 3};
check('a known token reads back', sourceTokenOf(S, 'cable.max_power_mw', true) === 'emarker_claim');
check('feature off gives null', sourceTokenOf(S, 'cable.max_power_mw', false) === null);
check('an unknown token gives null', sourceTokenOf(S, 'x.future', true) === null);
check('a non-string value gives null', sourceTokenOf(S, 'x.num', true) === null);
check('an absent key gives null', sourceTokenOf(S, 'cable.speed', true) === null);
for (const bad of [undefined, null, 'emarker_claim', 42, ['emarker_claim']])
    check(`a non-dict sources (${String(bad)}) gives null`, sourceTokenOf(bad, 'cable.speed', true) === null);
check('a prototype name is not a key', sourceTokenOf({}, 'toString', true) === null);
check('agreeing composite keys share the token',
    sourceTokenOf({'power.contract_mv': 'negotiated', 'power.requested_ma': 'negotiated'},
        ['power.contract_mv', 'power.requested_ma'], true) === 'negotiated');
check('disagreeing composite keys give null',
    sourceTokenOf({'a.b': 'kernel', 'a.c': 'measured'}, ['a.b', 'a.c'], true) === null);
check('every spec token is known', ['emarker_claim', 'charger_claim', 'negotiated',
    'measured', 'descriptor', 'database', 'kernel'].every(t => SOURCE_TOKENS.has(t)));
```

### Generic-loop caption (inside `buildPropertyLoop`)
```js
const caption = key => sourceCaption(
    sourceTokenOf(device.sections?.sources, key, ctx.sources));
detailBox.add_child(buildPropertyRow(
    labelForKey(key), formatValueForKey(key, value), device.category, caption(key)));
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Singular/plural msgid pairs, "not ngettext (RESEARCH A2)" (popover.js:1471-1472, notifier.js:75) | `ngettext` is verified available | This session | A2 was an *assumption* with that fallback. D-02/D-09's ngettext is safe. Existing pairs need no migration |
| `kernel.over_current_count` as the test suite's "unknown key" example | A known key with a value-dependent tier | Phase 8 | Swap the test example |
| Header counting USB devices only (`dcbd899`) | Count every row, wording follows `usbOnly` | Phase 8 (D-09) | Guards rewritten |

**Deprecated/outdated:** none.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | A zero over-current count belongs in the technical tier rather than the default tier, a refinement of D-03 | Pattern 3 | If the user wants strict D-03, every USB device shows "Over-current events 0". It is a one-set change either way |
| A2 | Gate `fault` on `verdict:fault` (D-01 says only "verify ... admits") | F2 / Pattern 1 | Against a daemon that omitted `verdict:fault`, faults would be silenced. 0.13.0 lists it, so no regression now |
| A3 | "vendor" in D-07 means `cable.vendor`, because `identity.vendor` has no detail row | F6 | If a headline caption was meant, that contradicts D-07's "never change tile/title" rule |
| A4 | The fault body falls back to a gettext sentence, not the daemon's advisory text | Pattern 2 | Diverges from the D-02 wording but follows verdict-text.js's rule. The text differs only when the count fact is missing, which the daemon never sends for `over_current` |
| A5 | Amber key on the over-current row when the warning verdict is present | Pattern 3 | Pure presentation; without it, the amber border has no amber row explaining it |
| A6 | Caption as a trailing third label (right-aligned), not a second line | Pattern 5 | Visual only. Live-Shell UAT is deferred, so the look is unverified |
| A7 | A count that rises after the raise (2 to 5) without a code change does not re-fire `VerdictChanged`, so the notification body keeps the first count | F1 | Cosmetic. Whether the kernel key change triggers a `DevicesChanged` `changed` (refreshing the open panel) was not checked in the daemon's fingerprint code |

## Open Questions (RESOLVED)

1. **A zero count: default or technical tier? (A1)**
   - What we know: the daemon sends 0 on essentially every USB device. FLT-02 says "renders ... when present".
   - What's unclear: whether D-03's "default-tier" was written knowing that.
   - RESOLVED: Pattern 3 (0 goes to tech, above 0 to default). Record it in the plan as an inferred decision.
2. **Gate `fault` on `verdict:fault`? (A2)**
   - RESOLVED: yes (Pattern 1). This matches the Phase 7 families and the phase boundary text.
3. **D-02 fallback text (A4)**
   - RESOLVED: use a gettext sentence; never pass daemon prose for a known code.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| gjs | Running `tests/*.test.js` | ✓ | 1.88.0 | — |
| GNOME Shell (resources for the ngettext check) | Verification only | ✓ | 50.1 | — |
| xgettext | `.pot` regeneration | ✓ | 0.23.2 | — |
| node | `node --check` syntax checks of Shell-only modules | ✓ | v26.13.1 | — |
| usbeehive 0.13.0 binary | Optional manual payload check | ✓ (built at `../usbeehive/target/release/usbeehive`) | 0.13.0 | The running `usbeehived` on this host is **0.12.0** (Devices5 only), so a live end-to-end check of the extension against Devices6 is not possible without starting a 0.13 daemon. Human UAT is deferred anyway |
| shexli | EGO lint | ✗ locally | — | Runs in CI (`ci.yml`) |

**Missing dependencies with no fallback:** none for planning or execution.

## Test Infrastructure (for the planner)

`workflow.nyquist_validation` is `false`, so this is a short note rather than a Validation Architecture section.
- Framework: plain GJS scripts with `check(name, cond)` helpers, exiting non-zero on failure. They are not node:test.
- Targeted: `gjs -m tests/<file>.test.js` from the repo root.
- Full suite (what CI runs): `for t in tests/*.test.js; do gjs -m "$t" || exit 1; done`. Baseline this session: 15 suites, all pass, about 1.5 s total.
- Shell-only modules: add `node --check usbee@bitcreed.us/src/{popover,tile,verdict-text,label-table}.js usbee@bitcreed.us/prefs.js` as a syntax gate.
- Remember `rtk bypass` for any check whose pass/fail depends on grepping raw output.

## Security Domain

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no | — |
| V3 Session Management | no | — |
| V4 Access Control | no | — |
| V5 Input Validation | yes | Daemon data is untrusted bus input: `sourceTokenOf` accepts only own-property string tokens from a fixed set; counts are checked as non-negative integers; every value reaches St through `.text` (never markup) and MessageTray with body markup off |
| V6 Cryptography | no | — |

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Markup injection through a daemon string into a label or notification | Tampering | `.text` only; prefs escapes the mute headline already (`GLib.markup_escape_text`, prefs.js:130-131) |
| Prototype-key lookup in `sources` (`__proto__`, `toString`) | Tampering | `Object.hasOwn` + `typeof === 'string'` + `SOURCE_TOKENS.has` |
| An unbounded or odd count | DoS (cosmetic) | Integer check; render as a number only |

## Sources

### Primary (HIGH confidence)
- usbee sources read this session: `src/entry-kinds.js`, `src/property-policy.js`, `src/label-table.js`, `src/wire-unpack.js`, `src/popover.js` (225-560, 815-2036), `src/tile.js` (130-501), `src/verdict-text.js` (1-90, 660-725), `src/notify-policy.js` (236-279), `src/notifier.js` (60-215), `src/dbus-client.js` (619-646), `src/device-store.js` (120-189, 361-363), `prefs.js` (80-154), `stylesheet.css` (100-219), tests (`property-policy`, `entry-kinds`, `forward-compat`, `notify-policy`, `dbus-client` excerpts), `.github/workflows/ci.yml`, `git show dcbd899`, `07-REVIEW.md`, `07-REVIEW-FIX.md`
- usbeehive: `DBUS-V6-DESIGN-SPEC.md` 2.2, 2.3, 4.21, 4.41-4.47, 5 (rows 1136-1151), 7.1, 7.2; `src/sources.rs`, `src/dbus/v6/sources.rs`, `src/dbus/v6/kernel.rs`, `src/dbus/v6.rs` (FEATURES), `src/dbus/state.rs`, `src/fault.rs`, `src/verdict.rs` (fault producer); `tests/dbus_v6_interface.rs` (sources 1372-1468, fault 2137-2252); `tests/golden/*.json` sources dumps; `CHANGELOG.md` 0.13.0
- GNOME Shell 50.1 `libshell-18.so` gresource `/org/gnome/shell/extensions/extension.js` (ngettext export)

### Secondary (MEDIUM confidence)
- gjs.guide Translations page: the ngettext import for GNOME 45+

## Metadata

**Confidence breakdown:**
- Stack: HIGH. No new dependencies. The ngettext export and xgettext extraction were both probed.
- Architecture: HIGH. Every hook point was read with line numbers.
- Pitfalls: HIGH. Each test guard that breaks was read.
- UX choices (A1, A5, A6): MEDIUM. They are reasoned; live-Shell UAT is deferred.

**Research date:** 2026-12-08
**Valid until:** 2027-01-07 (stable; re-check if usbeehive adds a source token or changes the fault producer)
