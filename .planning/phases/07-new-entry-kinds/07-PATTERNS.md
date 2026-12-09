# Phase 7: New entry kinds - Pattern Map

**Mapped:** 2026-12-08
**Files analyzed:** 16 (2 new src modules, 10 modified src files, 2 new tests, existing suites extended, stylesheet/pot/CHANGELOG)
**Analogs found:** 16 / 16 (all analogs are in-repo, git-tracked under `usbee@bitcreed.us/src/` and `tests/`)

All paths below are relative to the repo root `/home/blk/projects/oss/usbee`. Source dir = `usbee@bitcreed.us/src/`.

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|---|---|---|---|---|
| `src/entry-kinds.js` (NEW) | pure policy (zero-import) | transform | `src/charging-policy.js` (`batteryRowParts`, `token`) | exact |
| `src/renumber-coalescer.js` (NEW) | pure state machine (zero-import, injected timers) | event-driven | `src/notify-policy.js` (zero-import policy) + timer seam from `src/signal-registry.js` / `src/empty-state.js:169-181` | role-match |
| `src/notify-policy.js` (MOD: `identityKey`, `RENUMBER_HOLD_MS`) | pure policy | transform | itself: `shouldToastDeviceChange` / `deviceChangeSubject` (lines 306-334) | exact |
| `src/verdict-text.js` (MOD: network, display, full data_link, cable_trust, trust state/flags) | gettext text module | transform | itself: `chargingRowText` switch (81-234), `dataLinkRowText` (278-293), `trustFlagText` (302-313), `verdictNotificationText` (324-352) | exact |
| `src/label-table.js` (MOD: labels + token tables) | gettext label/token table | transform | itself: `LABEL_SPECS` battery rows (~95-106), `valueTable()` (161-276), `RATE_KEYS` (147-150) | exact |
| `src/property-policy.js` (MOD: tiers for new keys) | pure policy | transform | itself: `DEDICATED_KEYS` battery block (112-127), `GATED_KEYS` (134-153), `HIDDEN_KEYS` (55-63) | exact |
| `src/link-verdict.js` (MOD: `deriveTopologyInfo`, `dataLinkForPort`, `deriveCapabilityTile`; maybe `anchorOf`) | pure-ish policy | transform | itself: lines 687-794, 624-674 | exact |
| `src/device-icon.js` (MOD: category shortcuts) | utility | transform | itself: `typec_port` shortcut (102-104) + `BUNDLED_ICONS` path (111-112) | exact |
| `src/popover.js` (MOD: grouping in `visibleDevices`, flags in ctx, network/display/TB/data_link/trust blocks) | component (St widgets) | request-response render | itself: `visibleDevices` (150-181), `buildRenderContext` (198-210), `rowFingerprint` (771-789), `buildBatteryBlock` (1074-1143), `buildTopologyCaptions` (1166-1188), `buildPropertyLoop` (1221-1251), `buildTrustRow` (1267-1290), data_link call site (983-989) | exact |
| `src/device-store.js` (MOD: tile input filtered, `hasIssue` network notices) | store | CRUD / event | itself: `hasIssue` (355-357), `hasFeature` (426-428), `applyFeatures` (409-413) | exact |
| `src/dbus-client.js` (MOD: coalescer hook, `_rootIdentity`, `_schedule` seam, clear on vanish) | service (D-Bus client) | event-driven | itself: `_rootInfo` (675-682), `_onDevicesChanged` (706-754), `_toastAdded` (759-764), `_constructProxy` seam (282), `_onVanished` (516) | exact |
| `src/tile.js` / `src/tile-policy.js` (MOD: feed filtered list) | component / policy | transform | `device-store.js deriveTileText` (160) | exact |
| `tests/entry-kinds.test.js` (NEW) | test (bare gjs) | - | `tests/charging-policy.test.js`, harness from `tests/notify-policy.test.js:1-45` | exact |
| `tests/renumber-coalescer.test.js` (NEW) | test (bare gjs, fake clock) | - | `tests/notify-policy.test.js` harness; `tests/dbus-client.test.js` for client seams | role-match |
| existing suites (`link-verdict`, `notify-policy`, `property-policy`, `dbus-client`, `device-readers`) | test | - | themselves | exact |
| `usbee@bitcreed.us/stylesheet.css` (`usbee-device-row-child`), `po/usbee@bitcreed.us.pot`, `CHANGELOG.md` | config/assets | - | existing classes (`usbee-detail-warning`, `usbee-detail-separator`); pot command in CLAUDE.md | exact |

## Pattern Assignments

### `src/entry-kinds.js` (NEW, pure policy, transform)

**Analog:** `src/charging-policy.js`

**Header/zero-import rationale** (lines 1-20) — copy the shape: SPDX line, path line, "Why a separate module: popover.js ... import gnome-shell's extension resource for gettext ... This module has zero imports, so tests/... really runs it. It returns tokens and numbers only". Absence-means-unknown paragraph.

**Typed-read helpers** (lines 22-45):
```javascript
function text(value) {
    return typeof value === 'string' && value !== '' ? value : null;
}
export function token(value) {
    const t = text(value);
    return t === 'unknown' ? null : t;
}
```
Reuse `token` by import from `./charging-policy.js` (zero-import module, allowed per RESEARCH Pitfall 8) rather than duplicating; it already implements D-06 ("`unknown` renders as no text, unknown token verbatim").

**Feature-gated parts function** (lines 98-120) — template for `networkRowParts(device, flags)`, `displayRowParts(device, flags)`, `thunderboltRowParts(device, flags)`:
```javascript
export function batteryRowParts(device, batteryFeature) {
    if (batteryFeature !== true) return null;
    if (device === null || typeof device !== 'object') return null;
    if (device.category !== 'typec_port') return null;
    const battery = device.sections?.battery;
    if (battery === null || typeof battery !== 'object' || Array.isArray(battery))
        return null;
    ...
    const parts = { name: text(battery.name), status: token(battery.status), ...,
        acOnline: typeof battery.ac_online === 'boolean' ? battery.ac_online : null };
    return Object.values(parts).every(v => v === null) ? null : parts;
}
```
Rules to carry over: `=== true` flag test, every field null when absent/invalid, `null` when every field null. Numbers: `Number.isInteger` / `Number.isFinite && >= 0` (refresh rates are `d`, may be NaN).

**Flags object** — use RESEARCH Pattern 1 `kindFlags(hasFeature)` (takes a function, so tests pass `n => set.has(n)`); category gate map `CATEGORY_FEATURE` for `display` / `thunderbolt_device` / `thunderbolt_peer`.

**Tree walk for grouping** — copy the bounded walk from `src/link-verdict.js:687-761` (`MAX_TREE_WALK = 16`, visited `Set`, `lookup(byId, id)` tolerant of missing map). Either export `MAX_TREE_WALK`/`lookup` from link-verdict.js or keep the grouping in link-verdict.js; note link-verdict.js must remain loadable under bare gjs (check its imports before importing it from entry-kinds.js).

---

### `src/renumber-coalescer.js` (NEW, zero-import state machine, event-driven)

**Analog:** pure-module conventions from `src/notify-policy.js`; timer contract from `src/signal-registry.js:63-83`.

Timer contract the injected `schedule` must honor (signal-registry.js 63-83):
```javascript
addTimeout(sourceId) {
    if (this._disposed) throw new Error('SignalRegistry.addTimeout after dispose');
    const entry = { dispose: () => GLib.Source.remove(sourceId) };
    this._entries.push(entry);
    return () => { const i = this._entries.indexOf(entry); if (i >= 0) this._entries.splice(i, 1); };
}
```
The returned handle MUST be called when the timer fires naturally (else GLib-CRITICAL on dispose). Coalescer itself takes `{holdMs, schedule(ms, fn) -> cancel, onToast, onMove}` (RESEARCH Pattern 5 skeleton); `clear()` cancels all. No GLib import.

---

### `src/notify-policy.js` (MOD: `identityKey`, `RENUMBER_HOLD_MS = 1500`)

**Analog:** same file, lines 306-334:
```javascript
export function shouldToastDeviceChange(scope, rootInfo) {
    if (scope === 'off') return false;
    if (rootInfo === undefined || rootInfo === null) return true;   // default-allow
    ...
}
export function deviceChangeSubject(members) {
    if (!Array.isArray(members) || members.length === 0) return null;
    ...
}
```
Same JSDoc style (`@param`, `@returns {?...}`, "null when ... no toast"). Body of `identityKey` per RESEARCH "Identity key (D-16)" code example (null = fail toward toast). Keep the file zero-import.

---

### `src/verdict-text.js` (MOD)

**Analog:** same file.

- Imports (lines 33-38): `gettext as _` from extension resource; `token` from charging-policy; `formatRate` from link-verdict; `formatValueForKey` from label-table. New text reuses these.
- Fact helpers (40-62): `factsOf`, `numberFact`, `percentFact`, `daemonText` — use for every network/display/data_link fact.
- Switch-on-code with gettext + shorter-sentence fallback + `default:` daemon summary verbatim (lines 89-231), e.g.:
```javascript
case 'cable_limit': {
    const cableMw = numberFact(facts, 'cable_max_mw');
    value = cableMw !== null
        // Translators: %s is a power, e.g. "60 W".
        ? _('Cable limits charging to %s').format(formatWatts(cableMw / 1000))
        : _('Cable limits charging');
    ...
default:
    value = daemonText(verdict.summary) ?? _('Charging');
    detail = daemonText(verdict.detail);
```
- Hub-culprit headline lookup (lines 251-258) — template for `usb_link_limits` `limiting_hub_id` (D-05):
```javascript
const hubId = daemonText(facts.limiting_hub_id);
const hubName = hubId !== null && typeof headlineOf === 'function'
    ? daemonText(headlineOf(hubId)) : null;
```
- `dataLinkRowText` (278-293): extend the `if (verdict.code !== 'cable_limit') return null;` into a full switch over the nine codes + default (keep `cable_limit` output byte-identical; existing tests depend on it).
- `trustFlagText` (302-313): add the six missing flag codes; add a sibling `trustStateText(state)`.
- `verdictNotificationText` (324-352): add a `cable_trust` / `epr_contradiction` branch before the generic fallback, same `{title, body}` shape as the `data_rate` branch (339-344).
- Rule: every sentence `_('…').format(…)` with a `// Translators:` comment; no template literals.

---

### `src/label-table.js` (MOD)

**Analog:** same file.
- Label entries (`LABEL_SPECS`, battery rows ~95-106): `['battery.ac_online', () => _('AC power')],` with a `// Translators:` comment. `LABELLED_KEYS` must stay in step with `property-policy.js KNOWN_KEYS` (asserted by `tests/property-policy.test.js`).
- Token tables in `valueTable()` (161-276), one block per design-spec table with the table number comment:
```javascript
// Design spec table 4.28.
['battery.charge_type', new Map([
    ['trickle',   _('trickle')],
    ...
])],
```
Add `network.duplex`, `network.operstate`, `display.connector_type`, `display.live_mode_status`, `link.tb_class`, `trust.state`. Leave `unknown` unmapped (callers drop it via `token()`).
- Rate keys (147-150): add `network.speed_mbps`, `network.adapter_max_mbps`, `link.host_max_mbps` to `RATE_KEYS` so `formatValueForKey` renders them via `formatRate`.

---

### `src/property-policy.js` (MOD)

**Analog:** same file, battery precedent in `DEDICATED_KEYS` (112-123) with its comment "rendered only by the popover's battery rows, gated on Features. Without these the keys are unknown, hence technical, and would print raw". Put every `network.*`, `display.*`, `link.tb_generation`, `link.tb_class`, `link.host_max_mbps`, `typec.dp_lanes` rendered by dedicated blocks into `DEDICATED_KEYS`; `topology.tb_route`/`tb_depth` into `GATED_KEYS` (134-153) or dedicated technical rows; `network.ifname` default or gated. Remember `topology.via` is already DEDICATED (110).

---

### `src/link-verdict.js` (MOD)

**Analog:** same file.
- `deriveTopologyInfo` (738-769): first line `let viaId = stringOrNull(topology.via);` must skip `device.category === 'typec_port'` (RESEARCH F2 / Pitfall 2). Keep the walk unchanged; update JSDoc (715-732) which currently claims `via` is upstream on typec_port.
- `dataLinkForPort` (789-794): add fallback to `topology.via` when it names a stored `thunderbolt_*` entry:
```javascript
export function dataLinkForPort(port, byId) {
    const usbId = stringOrNull(sectionOf(port, 'topology')?.usb_device_id);
    if (usbId === null) return undefined;
    return verdictOf(lookup(byId, usbId), 'data_link');
}
```
- `deriveCapabilityTile` (624-645): `.filter(e => Number.isFinite(e.ceiling) && e.ceiling > 0)` admits TB entries (`link.speed_mbps` 40000); add a category filter (Pitfall 3, needs planner sign-off).
- `hasLinkIssue` (592-594) is the precedent for a notice that counts as a row issue (`hub_power over_budget`); a network-notice equivalent would follow it (Open Question 1).

---

### `src/device-icon.js` (MOD)

**Analog:** lines 97-118:
```javascript
if (device.icon && SYMBOLIC_ICON_RE.test(device.icon)) return device.icon;
// 2. Type-C port shortcut — a port entry carries no device class.
if (device.category === 'typec_port') return 'drive-removable-media-symbolic';
...
if (_iconsPath && BUNDLED_ICONS.has(fromClass))
    return Gio.icon_new_for_string(`${_iconsPath}/${fromClass}.svg`);
```
Add `display` / `thunderbolt_device` / `thunderbolt_peer` shortcuts beside step 2 and update the resolution-chain JSDoc. A bundled SVG (if `thunderbolt-symbolic` is unsafe on GNOME 46) goes in `usbee@bitcreed.us/icons/` next to `network-proxy-symbolic.svg`, `usb-symbolic.svg`, and into `BUNDLED_ICONS`.

---

### `src/popover.js` (MOD)

**Analog:** same file.
- `visibleDevices` (150-181): filters as independent predicates, then `[...devices].sort((a, b) => Number(hasIssue(b)) - Number(hasIssue(a)))`. Add the feature drop as one more filter, and replace the final sort with group-order (groups sorted by any-member issue, members after root). Both `populateDeviceRows` (286) and `updateDeviceRowsInPlace` (368) consume this list.
- `buildRenderContext` (198-210): add `kinds: kindFlags(n => store.hasFeature(n))` beside `battery: store.hasFeature('battery')`; update the JSDoc `@returns`.
- `rowFingerprint` (771-789): add `kinds`, anchor id and depth, and the generalized dataLink lookup next to `battery: ctx.battery` ("The Features gate: a row repaints when it changes").
- Block builder template: `buildBatteryBlock` (1074-1143) — `const parts = xxxRowParts(device, ctx.flag); if (parts === null) return;` then one `buildPropertyRow(labelForKey(key) | _('Label'), value, device.category)` per non-null part, prose via `_('%s, %s').format(...)` with Translators comments. Use it for `buildNetworkBlock`, `buildDisplayBlock`, `buildThunderboltBlock`.
- Call site to place new blocks and generalize data_link (983-994):
```javascript
buildBatteryBlock(detailBox, device, ctx);
if (device.category === 'typec_port') {
    const dataLink = dataLinkRowText(dataLinkForPort(device, ctx.byId));
    if (dataLink !== null)
        detailBox.add_child(buildPropertyRow(dataLink.key, dataLink.value, device.category));
}
buildTrustRow(detailBox, device);
```
- Amber pattern (965-966): `row.get_children()[0].add_style_class_name('usbee-detail-warning');` only for daemon severity `warning`.
- `buildTopologyCaptions` (1166-1188): keep "Through: %s" for members; port must not say "Through:" (fixed upstream in `deriveTopologyInfo`); optional distinct caption for the downstream TB router.
- `buildPropertyLoop` (1221-1251): add a filter clause skipping `network.*` / `display.*` when the feature flag is off, same style as the `nonPdMode` clause (1228-1229).
- `buildTrustRow` (1267-1290) + `TRUST_FLAG_ORDER` (44): rework around `trust.state` with all flags; keep the existing amber rule (`state === 'warned'` or a warning flag) and `_(', ')` separator. D-13: close gaps only, keep the function name/call site.
- Child-row style: add class `usbee-device-row-child` in `buildDeviceRow` (736) / `applyRowHeader` (803, idempotent toggle like the issue class), CSS in `usbee@bitcreed.us/stylesheet.css` (padding only, no color).

---

### `src/device-store.js` (MOD)

**Analog:** `hasIssue` (355-357) `return hasWarningVerdict(device) || hasLinkIssue(device);` and `hasFeature` (426-428) whose JSDoc already names Phase 7 surfaces. Tile input: `deriveTileText(devices)` (160) receives the unfiltered list today; feed it the feature-filtered list (via an `entry-kinds.js` filter) from where `tile.js` calls it.

---

### `src/dbus-client.js` (MOD)

**Analog:** same file.
- `_rootInfo` (675-682) — template for `_rootIdentity(rootId)`:
```javascript
_rootInfo(rootId) {
    const dev = this._store?.devices?.find(d => d.id === rootId);
    if (!dev) return null;
    return { category: dev.category, deviceClass: dev.sections?.identity?.device_class ?? null };
}
```
- Hook points in `_onDevicesChanged` (706-754): compute removed key next to `const removedRoot = kind === 'removed' && notable ? this._rootInfo(rootId) : null;` (716); replace the direct calls at 750-753 with `coalescer.offer(...)` for `display`/`thunderbolt_*` roots only:
```javascript
if (!notable || pairs.length === 0) return;
if (kind === 'removed')
    this._notifier?.onDeviceChange('removed', pairs, removedRoot);
else if (kind === 'added')
    this._toastAdded(rootId, pairs).catch(e => logError(e, 'USBee: added toast failed'));
```
- Move path to reuse on a match (726-733): `this._store.moveIds(previousIds, ids); this._notifier?.onDevicesReconnected(previousIds, ids);`.
- `_toastAdded` (759-764): added key computed after `await this._pendingSnapshot` with the lifecycle guard `if (this._proxy === null || lifecycle !== this._lifecycle) return;`.
- Timer seam: method `_schedule(ms, fn)` per RESEARCH "Coalescer timer wiring" (GLib.timeout_add + `this._registry.addTimeout(id)` handle called on fire, `GLib.Source.remove(id)` + handle on cancel); overridable in tests like `_constructProxy` (282). Call `coalescer.clear()` in `_onVanished` (516).

---

### `tests/entry-kinds.test.js`, `tests/renumber-coalescer.test.js` (NEW)

**Analog:** `tests/notify-policy.test.js` lines 1-45:
```javascript
// Runtime — plain GJS, NOT node:test ...
// Run from the repo root:
//     gjs -m tests/notify-policy.test.js
import System from 'system';
import GLib from 'gi://GLib';
import { ... } from '../usbee@bitcreed.us/src/notify-policy.js';
let failures = 0;
function check(name, cond) {
    if (cond) print(`  ok   - ${name}`);
    else { failures++; print(`  FAIL - ${name}`); }
}
function readSource(relPath) { ... GLib.file_get_contents ... }   // for source guards on gettext modules
print('# section name');
{ ... check('...', cond); }
// end: if (failures > 0) System.exit(1);
```
Fixtures: RESEARCH "Daemon-real payload fixtures" (nic, hdmi, peer) and Pattern 2 (port/dock/ssd/screen). Coalescer test: fake `schedule` that records callbacks and a manual `fire()`. Gettext modules (`verdict-text.js`, `label-table.js`, `popover.js`) are covered by source guards via `readSource` (string presence of each new code / msgid), as `tests/notify-policy.test.js` does for verdict-text. CI runs `gjs -m` over every `tests/*.test.js` (`.github/workflows/ci.yml`), so new files are picked up automatically.

## Shared Patterns

### Feature gating
**Source:** `src/popover.js:207` (`battery: store.hasFeature('battery')`), `src/charging-policy.js:99` (`if (batteryFeature !== true) return null;`), `src/device-store.js:426`.
**Apply to:** entry-kinds.js, popover.js ctx/fingerprint/property loop, tile input. Never gate on Version.

### Absent = unknown, unknown token verbatim
**Source:** `charging-policy.js token()` (37-40); `label-table.js formatValueForKey` (`tokens?.get(value) ?? value`, 320-322); `verdict-text.js numberFact` (47-51).
**Apply to:** all parts functions, label tables, verdict text.

### gettext discipline
**Source:** `verdict-text.js` header rules (9-23). `_('…').format(…)` + `// Translators:`; pure modules import nothing; regenerate pot with the exact CLAUDE.md command (`prefs.js` first, no `--package-version`).

### Untrusted daemon text
**Source:** `verdict-text.js:21-23` / popover header: St `.text` and MessageTray plain only. Applies to display headlines (EDID names) and TB device names.

### Bounded tree walk
**Source:** `link-verdict.js:687-761` (`MAX_TREE_WALK`, visited Set, `lookup`). Apply to TB chain walk and reverse port lookup in grouping.

### Timer lifecycle
**Source:** `signal-registry.js:63-83`, `empty-state.js:169-181`. Apply to the coalescer hold timer.

## No Analog Found

| File | Role | Data Flow | Reason |
|---|---|---|---|
| (grouping logic inside `entry-kinds.js`) | policy | transform | No list grouping exists yet; only the walk and the stable sort exist. Use RESEARCH Pattern 2 rules + `link-verdict.js` walk. |
| (coalescer hold/match algorithm) | state machine | event-driven | No held/paired event logic exists; use RESEARCH Pattern 5. |

## Metadata

**Analog search scope:** `usbee@bitcreed.us/src/*.js`, `tests/*.test.js`, `usbee@bitcreed.us/icons/`
**Files scanned:** 14 source files read in targeted ranges; all git-tracked
**Pattern extraction date:** 2026-12-08
