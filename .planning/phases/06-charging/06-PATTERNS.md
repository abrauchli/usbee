# Phase 6: Charging - Pattern Map

**Mapped:** 2026-12-08
**Files analyzed:** 19 (2 new, 17 modified)
**Analogs found:** 19 / 19

All analog paths below are git-tracked (`git ls-files usbee@bitcreed.us tests`).

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|---|---|---|---|---|
| `usbee@bitcreed.us/src/charging-policy.js` (NEW) | utility (zero-import policy) | transform | `src/tile-policy.js`, `src/wire-unpack.js` | exact |
| `tests/charging-policy.test.js` (NEW) | test (bare gjs) | transform | `tests/device-readers.test.js` | exact |
| `src/wire-unpack.js` (+`featureSet`) | utility (zero-import) | transform | itself (`verdictOf`, `unpackDict`) | exact |
| `src/tile-policy.js` | utility (zero-import policy) | transform | itself | exact |
| `src/dbus-client.js` | service (D-Bus client) | request-response + event-driven | itself (`_readDaemonVersion`, `_markRunning`, `_onVanished`, `_refreshEntry`) | exact |
| `usbee@bitcreed.us/dbus-iface.xml` | config | - | `Version` property element | exact |
| `src/device-store.js` | store + gettext map | event-driven | itself (`deriveTileText` tiers, setters emitting `changed`) | exact |
| `src/verdict-text.js` | utility (gettext vocabulary) | transform | itself (`chargingRowText` cases) | exact |
| `src/popover.js` | component | transform | itself (charging rows 941-958, contract row 976-986, `buildPropertyLoop` 1098-1105) | exact |
| `src/property-policy.js` | config (key tiers) | - | `DEDICATED_KEYS` 70-112 | exact |
| `src/label-table.js` | config (labels / token maps) | - | `LABEL_SPECS` 42-88, `typec.power_op_mode` map 179-185 | exact |
| `src/tile.js` (popover-open refresh hook) | component | event-driven | `tile.js:192-195` popover-open re-render | role-match |
| `tests/device-readers.test.js` | test | - | itself (`port()`, `verdict()` helpers) | exact |
| `tests/wire-unpack.test.js` | test | - | itself | exact |
| `tests/dbus-client.test.js` | test | - | itself (`makeStore` 39-105) | exact |
| `tests/forward-compat.test.js` | test (structural) | - | XML checks 549-584 | exact |
| `tests/property-policy.test.js` | test | - | label-step checks 198-215 | exact |
| `tests/notify-policy.test.js` | test (structural) | - | verdict-text guard 253-275 | exact |
| `tests/verdict-mutes.test.js` | test | - | itself | exact |
| `po/usbee@bitcreed.us.pot`, `CHANGELOG.md` | generated / docs | - | CLAUDE.md xgettext command; `[Unreleased]` | exact |

## Pattern Assignments

### `src/charging-policy.js` (NEW, zero-import policy, transform)

**Analogs:** `src/wire-unpack.js` (header contract, no imports), `src/tile-policy.js` (tokens/numbers only, typed reads).

**Header pattern** (wire-unpack.js lines 1-19, tile-policy.js lines 1-17) - copy the shape and state the zero-import rule plus why:
```js
// SPDX-License-Identifier: GPL-3.0-or-later
// src/wire-unpack.js
// ...
// This module has no imports. recursiveUnpack is a method on the Variant
// instances it receives, so it needs no gi:// module and loads under bare
// gjs, where tests/wire-unpack.test.js drives it with real GLib.Variants.
```
```js
// Why a separate module: device-store.js imports gnome-shell's extension
// resource for gettext, so it cannot load under bare gjs and could only be
// guarded at source level. This module imports nothing ... It returns
// tokens and numbers only; device-store.js deriveTileText maps them to the
// gettext strings and must not re-derive any of them.
```

**Typed-read helper** (tile-policy.js lines 21-24) - reuse for `batteryRowParts`:
```js
function num(value) {
    return typeof value === 'number' ? value : null;
}
```
**Non-object guard** (wire-unpack.js lines 30-33):
```js
const out = {};
if (obj === null || typeof obj !== 'object')
    return out;
```
Exports to define (from RESEARCH Pattern 2): `CALM_BATTERY_CODES`, `KNOWN_CHARGING_CODES` (the 5 existing from verdict-text.js:216-217 + 6 calm + `on_battery_with_charger` + `charger_held_back`), `NON_PD_POWER_MODES`, `isNonPdPowerMode()`, `trustedPower()` (only `contract_trusted === false` strips `requested_mw`/`contract_mv`/`requested_ma`), `batteryRowParts()` (finite 0-100 percents, start 0 dropped, status `unknown` dropped). JSDoc style per wire-unpack.js lines 65-72. Note: tile-policy.js may import it (it already imports wire-unpack.js, line 19), keeping bare-gjs loadability.

---

### `tests/charging-policy.test.js` (NEW, test)

**Analog:** `tests/device-readers.test.js`

**Header + imports** (lines 1-27):
```js
// SPDX-License-Identifier: GPL-3.0-or-later
// tests/device-readers.test.js
// ...
// Runtime — plain GJS, NOT node:test.
//
// Run from the repo root:
//     gjs -m tests/device-readers.test.js
// Exit status is non-zero if any assertion fails.

import System from 'system';
import {deriveChargingTier} from '../usbee@bitcreed.us/src/tile-policy.js';
```
**Harness** (lines 29-47):
```js
let failures = 0;
function check(name, cond) {
    if (cond) { print(`  ok   - ${name}`); }
    else { failures++; print(`  FAIL - ${name}`); }
}
function doesNotThrow(fn) {
    try { fn(); return true; } catch (e) { print(`    threw: ${e}`); return false; }
}
```
**Fixture builders** (lines 49-68) - `dev()`, `port(n, status, power, extraSections)`, `verdict(family, code, severity)`. **Section blocks:** `print('# ...'); { ... check(...) }`. **Footer** (notify-policy.test.js tail):
```js
print('');
if (failures === 0) print('ALL TESTS PASSED');
else print(`${failures} ASSERTION(S) FAILED`);
System.exit(failures === 0 ? 0 : 1);
```
Fixtures to use: RESEARCH "Verified payloads" (`charge_paused` 78/75/80, `charge_limit_reached` 80/80, distrusted UCSI `charger_max_mw 65000`, trusted `requested_mw 27000 contract_mv 9000 requested_ma 3000`). CI glob picks the file up with no workflow edit.

---

### `src/wire-unpack.js` (+ `featureSet`)

**Analog:** `verdictOf` / `hasWarningVerdict` (lines 65-94) - JSDoc + `Array.isArray` guard + type filter:
```js
export function verdictOf(device, family) {
    const verdicts = device?.sections?.verdicts;
    if (!Array.isArray(verdicts))
        return undefined;
    return verdicts.find(v => v !== null && typeof v === 'object'
        && v.family === family);
}
```
Add `featureSet(raw)` returning a `Set` of non-empty strings; non-array -> empty Set. Keep the module import-free.

---

### `src/tile-policy.js` (modify)

**Readers to route through `trustedPower()`:** `rankPowerPort` lines 44-49 and Tier 0 lines 98-103:
```js
const chargingIssue = list.find(d => hasWarning(d, 'charging'));
if (chargingIssue) {
    const power = chargingIssue.sections?.power ?? null;
    const mw = maxPresent(num(power?.requested_mw), num(power?.sourcing_mw));
    return {tier: 'charging_issue', watts: mw === null ? null : mw / 1000};
}
const slow = list.find(d => hasWarning(d, 'data_rate'));
if (slow)
    return {tier: 'slow_link', device: slow};
```
Changes: add `code: verdictOf(chargingIssue,'charging').code` to `charging_issue`; insert new `battery` tier between `slow_link` and the `ports` filter (lines 109-113), selecting the lowest `typec.port_number` via the existing `nullsLast` comparator (lines 36-42); add `powerOpMode: device.sections?.typec?.power_op_mode` in `rankPowerPort` return (lines 62-72). Update the JSDoc tier list (lines 75-94).

---

### `src/dbus-client.js` (modify)

**IFACE_XML property** (lines 77-79) - copy for `Features` (and byte-equal into `dbus-iface.xml`; update the comment at lines 63-64 that says Features is left out):
```xml
    <property name="Version" type="s" access="read">
      <annotation name="org.freedesktop.DBus.Property.EmitsChangedSignal" value="const"/>
    </property>
```
**Owner read** (lines 425-447) - generalize `_readDaemonVersion(owner, cb)` to `_readDaemonProperty(owner, name, cb)`; the test-double fallback reads the cached property:
```js
_readDaemonVersion(owner, callback) {
    const conn = this._proxy?.get_connection?.();
    if (!conn) {
        callback(this._proxy?.Version);
        return;
    }
    conn.call(
        owner, OBJECT_PATH,
        'org.freedesktop.DBus.Properties', 'Get',
        new GLib.Variant('(ss)', [INTERFACE_NAME, 'Version']),
        new GLib.VariantType('(v)'),
        Gio.DBusCallFlags.NONE, 2000, null,
        (source, res) => {
            let version;
            try {
                [version] = source.call_finish(res).recursiveUnpack();
            } catch (_e) {
                version = undefined;
            }
            callback(version);
        });
}
```
**Owner-acquired staleness guards** (lines 393-408) - repeat for the Features read (`this._proxy?.gNameOwner !== owner` -> drop).
**`_markRunning`** (lines 229-234) - set features before `setDaemonRunning`/`_snapshotImmediate`:
```js
_markRunning() {
    this._store.setDaemonRunning(true);
    this._heldGeneration = 0;
    this._snapshotImmediate();
    this.emit('ready');
}
```
**`_onVanished`** (lines 449-472) - add `this._store.setFeatures(new Set())` next to `setDevices([])`.
**`_refreshEntry(id)`** (lines 527-540) - wrap in public `refreshEntries(ids)` for the popover-open battery refresh (Pitfall 6); keep the `seq !== this._snapshotSeq` guard and NoSuchDevice swallow.

---

### `src/device-store.js` (modify)

**Tile tier mapping** (lines 112-149) - add branches in the same shape; translator comment before each `_()`:
```js
const tier = deriveChargingTier(devices);
if (tier?.tier === 'charging_issue') {
    return tier.watts > 0
        ? {
            title: _('Charging'),
            // Translators: Tile subtitle when a port is charging but
            // something (cable, charger, port) is capping it. %s is a
            // formatted wattage like "30 W".
            subtitle: _('%s — limited').format(formatWatts(tier.watts)),
        }
        : {title: _('USB'), subtitle: _('Charging issue')};
}
```
Add before it: `charging_issue && code === 'on_battery_with_charger'` -> no wattage. Add `battery` tier after `slow_link` with a local switch of literal msgids identical to verdict-text.js row values (xgettext merges). In the `power` sink branch, when `watts === null && isNonPdPowerMode(tier.powerOpMode)` use the op-mode label. Do NOT import verdict-text.js or label-table.js here (cycle: both import `formatWatts` from device-store.js).
**Store setter:** `setFeatures(set)`, `hasFeature(name)`, `get features()` next to `get devices()` (line 276); emit `changed` only on a real change, following the existing setters that end in `this.emit('changed')` (lines 347, 392, 414, 436).

---

### `src/verdict-text.js` (modify)

**Case pattern** (lines 80-88, numberFact + presence-chosen variant + translator comment):
```js
case 'cable_limit': {
    const cableMw = numberFact(facts, 'cable_max_mw');
    value = cableMw !== null
        // Translators: %s is a power, e.g. "60 W".
        ? _('Cable limits charging to %s').format(formatWatts(cableMw / 1000))
        : _('Cable limits charging');
    detail = chargerSentence(facts);
    break;
}
```
Helpers to reuse: `factsOf` (37-40), `numberFact` (43-47), `daemonText` (50-52), `chargerSentence` (56-61; use for `on_battery_with_charger`). Percent: `_('… %d%%').format(n)`. Remove `detail = _('Often a battery charge limit.');` (line 115, Pitfall 7). Replace local `KNOWN_CHARGING_CODES` (lines 216-217) with `import {KNOWN_CHARGING_CODES} from './charging-policy.js';` - the notification branch (lines 232-241) then covers the new codes unchanged. Unknown-code `default:` (126-131) stays.

---

### `src/popover.js` (modify)

**Render context** (lines 193-200) - add `battery: store.hasFeature('battery')`:
```js
function buildRenderContext(store, flags) {
    ...
    return {showTech: flags.showTech, showHubs: flags.showHubs, byId};
}
```
**Fingerprint** (lines 761-777) - add `battery: ctx.battery` beside `showTech`.
**Row-add pattern** (charging rows 941-958) - model for the new `buildBatteryBlock(detailBox, device, ctx)` placed right after them:
```js
const charging = chargingRowText(verdictOf(device, 'charging'));
if (charging !== null) {
    const chargingRow = buildPropertyRow(
        charging.key, charging.value, device.category);
    if (charging.isWarning)
        chargingRow.get_children()[0].add_style_class_name('usbee-detail-warning');
    detailBox.add_child(chargingRow);
    ...
}
```
**Contract row** (lines 976-986) - read `power` via `trustedPower(device.sections?.power)`; when `isNonPdPowerMode(typec.power_op_mode)` emit instead `buildPropertyRow(labelForKey('typec.power_op_mode'), formatValueForKey('typec.power_op_mode', token), device.category)`:
```js
if (typeof power.contract_mv === 'number'
    && typeof power.requested_ma === 'number') {
    detailBox.add_child(buildPropertyRow(
        labelForKey('power.contract_mv'),
        // Translators: a USB PD contract, voltage then current, e.g.
        // "20 V @ 3 A".
        _('%s @ %s').format(formatVolts(power.contract_mv),
            formatAmps(power.requested_ma)),
        device.category));
}
```
**Loop filter** (lines 1098-1105) - extend the existing skip clause:
```js
const pairs = flattenSections(device.sections).filter(([key, value]) =>
    !(key === 'power.charger_max_mw' && hasPdos)
    && shouldRenderPropertyValue(key, value)
    && shouldRenderProperty(key, ctx.showTech));
```
add `&& !(nonPd && (key === 'typec.power_op_mode' || key === 'typec.pd_revision'))`. Leave `pdoKindSuffix` `case 'battery':` (lines 49-60) alone - it is the PDO kind token.

---

### `src/property-policy.js` (modify)

**Analog:** `DEDICATED_KEYS` (lines 70-112) - append a commented group:
```js
    // Captions under the device row (Plan 05-06).
    'topology.via',
    'topology.hub_depth_external',
]);
```
Add the eight `battery.*` keys and `power.contract_trusted` under e.g. `// Battery block and UCSI trust (Phase 6).`

### `src/label-table.js` (modify)

**Labels** (`LABEL_SPECS`, lines 42-60) - keep the exact `['key', () => _('…')]` shape (a test regex parses it, comment at lines 40-41):
```js
    ['typec.power_op_mode',      () => _('Power mode')],
```
**Token maps** (lines 179-185) - change `default` msgid, add `battery.status` / `battery.charge_behaviour` / `battery.charge_type` maps in the same shape with `// Design spec table 4.2x.` comments:
```js
['typec.power_op_mode', new Map([
    ['default',            _('USB default')],   // -> _('USB default power')
    ['typec_1_5a',         _('1.5 A')],
    ['typec_3_0a',         _('3.0 A')],
    ['usb_power_delivery', _('USB Power Delivery')],
])],
```
`formatValueForKey` (lines 264-293) already falls through to the raw token for unknown values (`tokens?.get(value) ?? value`).

### `src/tile.js` (modify, small)

Popover-open hook at `tile.js:192-195` re-renders the store; add a call to `client.refreshEntries(ids)` for `typec_port` entries with a `battery` section. In-place repaint path `tile.js:136ff` applies replies.

---

## Test file patterns

| Test | Copy from | What to add |
|---|---|---|
| `tests/device-readers.test.js` | lines 72-80 (`port(...,{verdicts:[verdict('charging','cable_limit','warning')]})`, `check('tier is charging_issue', t?.tier === 'charging_issue')`) | `code` on charging_issue; calm codes -> `battery` tier with `requested_mw 7000 contract_mw 140000`; warning beats battery; distrusted -> `watts === null`; `powerOpMode` |
| `tests/dbus-client.test.js` | `makeStore()` lines 61-105 (records `this.calls.push([...])`) | add `features: new Set()`, `setFeatures(s){ this.features = s; this.calls.push(['setFeatures', [...s]]); }`, `hasFeature`; assert ordering setFeatures before first `setDevices`; vanish clears; owner path reads `Features` (CR-01 test ~line 1036 as model); `refreshEntries` |
| `tests/wire-unpack.test.js` | its store double near line 96 (`setDevices(raw)`) + existing Variant cases | `setFeatures` on the double; `featureSet` cases incl. `GLib.Variant('as', …)` |
| `tests/forward-compat.test.js` | lines 549-559 loop over `[['IFACE_XML', src], ['dbus-iface.xml', xml]]` | `check(\`${name} declares the Features property\`, text.includes('<property name="Features" type="as" access="read">'))`; byte-equality (581-584) unchanged |
| `tests/property-policy.test.js` | lines 198-215 (`propertyTier`, LABELLED_KEYS stray check) | each `battery.*` + `power.contract_trusted` is `'dedicated'`; source check for `'USB default power'` |
| `tests/notify-policy.test.js` | lines 253-275 code loop `src.includes(\`case '${code}':\`)` | append 8 new codes; assert `from './charging-policy.js'`; assert `'Often a battery charge limit'` absent. NOTE: line 270-272 import guard (`device-store.js` + `link-verdict.js`, no `gi://`) must be widened to allow `./charging-policy.js` |
| `tests/verdict-mutes.test.js` | existing mute-helper cases | `(typec:port1, charging)` mute covers `on_battery_with_charger` |

## Shared Patterns

### Zero-import policy + gettext-map split
**Source:** `src/tile-policy.js` lines 8-13; `src/verdict-text.js` lines 27-29. **Apply to:** charging-policy.js, tile-policy.js, wire-unpack.js (decisions) vs device-store.js, verdict-text.js, label-table.js, popover.js (strings only, structural guards).

### Absence = unknown
**Source:** wire-unpack.js lines 12-15, tile-policy.js lines 15-17, verdict-text.js lines 16-18 (missing fact selects the shorter sentence). **Apply to:** battery row, `trustedPower` (absent `contract_trusted` keeps data), tile wattage (null -> em-dash).

### gettext rules
`_('…').format(…)` only, never template literals inside `_(` (guarded by notify-policy.test.js `!/_\(\s*`[^`]*\w/`); `// Translators:` comment on placeholder strings; `%d%%` for percent; daemon text via St `.text` only. Regenerate pot with the exact CLAUDE.md command (prefs.js first, no `--package-version`).

### Test runtime
Plain gjs, `check()` / `failures` / `System.exit`; only `gi://` and zero-import `src/` modules imported; full suite `for t in tests/*.test.js; do gjs -m "$t" || exit 1; done`.

## No Analog Found

None. `charging-policy.js` is new but its pattern exists exactly in `tile-policy.js` / `wire-unpack.js`.

## Metadata

**Analog search scope:** `usbee@bitcreed.us/src/`, `usbee@bitcreed.us/dbus-iface.xml`, `tests/`
**Files scanned:** 14
**Pattern extraction date:** 2026-12-08
