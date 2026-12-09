# Phase 8: Faults and source labels - Pattern Map

**Mapped:** 2026-12-08
**Files analyzed:** 15 (8 source, 6 tests, 1 generated .pot) + CHANGELOG `[Unreleased]`
**Analogs found:** 15 / 15 (every change extends an in-file precedent)

All paths relative to `/home/blk/projects/oss/usbee/`; extension sources under `usbee@bitcreed.us/`. All are git-tracked.

## File Classification

| Modified File | Role | Data Flow | Closest Analog | Match Quality |
|---|---|---|---|---|
| `src/entry-kinds.js` (FEATURE_NAMES/FAMILY_FLAG + verdictFault) | utility (gate table, zero-import) | transform | same file lines 40-67 (`verdictCableTrust` entries) | exact |
| `src/verdict-text.js` (fault branch, ngettext import) | utility (gettext text) | transform | same file lines 703-710 (`cable_trust`/`epr_contradiction` branch) | exact |
| `prefs.js` `subtitleFor` (+ `fault`) | config UI | request-response | same file lines 90-99 | exact |
| `src/property-policy.js` (over_current tier, `SOURCE_TOKENS`, `sourceTokenOf`) | utility (zero-import policy) | transform | same file lines 233-240 `propertyTier` | exact |
| `src/label-table.js` (label + `sourceCaption`) | utility (lazy gettext table) | transform | same file lines 42 (`LABEL_SPECS`), 199-215 (`valueTable()` lazy Map) | exact |
| `src/popover.js` (caption slot, ctx.sources, fingerprint, loop, dedicated rows, header return) | component (St widgets) | request-response render | same file 2004-2036 `buildPropertyRow`, 1553-1583 `buildPropertyLoop`, 237-246 `buildRenderContext` | exact |
| `src/tile.js` `_setHeader` | component | event-driven | same file 477-486 | exact |
| `stylesheet.css` `.usbee-detail-source` | config (CSS) | — | `.usbee-detail-key` line 116-120, `.usbee-row-rate` 197 | exact |
| `tests/property-policy.test.js` | test | — | same file; unknown-key checks 53-58 | exact |
| `tests/entry-kinds.test.js` | test | — | kindFlags count 151-179; header guards 1030-1046 | exact |
| `tests/dbus-client.test.js` | test | — | lines 1093-1120 "Features gate covers verdict toasts" | exact |
| `tests/forward-compat.test.js` | test (source guards) | — | Link guard ~688; `_setHeader` guard 355-372 | exact |
| `tests/notify-policy.test.js` (optional) | test | — | existing isNotifiableVerdict cases | role-match |
| `po/usbee@bitcreed.us.pot` | generated | — | CLAUDE.md exact xgettext command | n/a |

## Pattern Assignments

### `src/entry-kinds.js` (gate table)
**Analog:** lines 40-67. Append one entry to each map; nothing else changes (`verdictAllowed`, `gateEntries`, `store.verdictAllowed`, `dbus-client._onVerdictChanged` already read them).
```js
const FEATURE_NAMES = new Map([
    ...
    ['verdictDataLink', 'verdict:data_link'],
    ['verdictCableTrust', 'verdict:cable_trust'],
    // + ['verdictFault', 'verdict:fault'],
]);
const FAMILY_FLAG = new Map([
    ['network', 'verdictNetwork'],
    ['display', 'verdictDisplay'],
    ['data_link', 'verdictDataLink'],
    ['cable_trust', 'verdictCableTrust'],
    // + ['fault', 'verdictFault'],
]);
```
Do not touch `countsAsUsbDevice` (242-256); Tier 3 in `device-store.js` stays USB-only.

### `src/verdict-text.js` (fault branch)
**Analog:** lines 703-710; insert the new branch after the `data_rate` branch (712-717), before the generic fallback (719-724). Import at line 33 becomes `import {gettext as _, ngettext} from '...extension.js';`.
```js
if (family === 'cable_trust' && verdict?.code === 'epr_contradiction') {
    // Translators: the finding in a notification title about a cable.
    const finding = _('Cable power claim contradicts itself');
    const title = portNumber !== null
        ? _('USB-C Port %d — %s').format(portNumber, finding)
        : _('%s — %s').format(headline, finding);
    return {title, body: cableTrustVerdictText(verdict) ?? ''};
}
```
Fault copy: finding `_('Over-current fault')`; body `ngettext(...count).format(count)` from `numberFact(factsOf(verdict), 'over_current_count')` when a positive integer, else a gettext sentence (never daemon `summary` for a known code: file rule lines 12-17). Full sketch: RESEARCH Pattern 2. No remedy wording.

### `prefs.js` `subtitleFor`
**Analog:** lines 90-99.
```js
switch (family) {
case 'charging':
    return _('Charging warnings muted');
case 'data_rate':
    return _('Data-rate warnings muted');
// + case 'fault': return _('Fault warnings muted');
default:
    return _('Warnings muted');
}
```
Unmute path (`withoutVerdictMute`, lines 140-143) is generic; no change.

### `src/property-policy.js` (zero-import; no strings)
**Analog:** `propertyTier` lines 233-240:
```js
export function propertyTier(key) {
    if (HIDDEN_KEYS.has(key)) return 'hidden';
    if (DEDICATED_KEYS.has(key)) return 'dedicated';
    if (GATED_KEYS.has(key)) return 'tech';
    if (!KNOWN_KEYS.has(key)) return 'tech';
    return 'default';
}
```
Add: `'kernel.over_current_count'` to `KNOWN_KEYS` (default block); `ZERO_IS_TECH_KEYS` + `propertyTierFor(key, value)` wrapping `propertyTier` (0 -> tech); `SOURCE_TOKENS` set + `sourceTokenOf(sources, keys, enabled)` using `Object.hasOwn`, `typeof === 'string'`, known-token check, composite agreement. Copy RESEARCH Pattern 3/4 verbatim. Must keep the module import-free (header lines 11-15).

### `src/label-table.js`
**Analog A, label:** add `['kernel.over_current_count', () => _('Over-current events')],` to `LABEL_SPECS` (line 42), with Translators comment.
**Analog B, lazy table** (lines 199-215):
```js
let _valueTable = null;

function valueTable() {
    if (_valueTable === null) {
        _valueTable = new Map([
            ['topology.connect_type', new Map([
                // Translators: a user-pluggable USB receptacle.
                ['hotplug',   _('hot-pluggable')],
```
New `let _sourceTable = null; export function sourceCaption(token)` same shape, seven D-06 captions, returns `null` for non-string/unknown.

### `src/popover.js`
**Row builder analog** (2004-2036): `buildPropertyRow(key, value, _category)` builds `keyLbl` (`usbee-detail-key`, y_align START, ellipsize NONE) and `valLbl` (`usbee-detail-value`, wrap WORD_CHAR), then `row.add_child(keyLbl); row.add_child(valLbl); return row;`. Add 4th arg `caption`; when a non-empty string, append a third `St.Label({text: caption, x_expand: false, y_align: Clutter.ActorAlign.START, style_class: 'usbee-detail-source'})` last. `.text` only, never markup. ~40 three-arg call sites unchanged.

**Render context analog** (237-246):
```js
return {
    showTech: flags.showTech,
    showHubs: flags.showHubs,
    battery: store.hasFeature('battery'),
    // + sources: store.hasFeature('sources'),
    kinds: snapshot.kinds,
```
Also add `sources: ctx.sources` to `rowFingerprint` (~854-878).

**Property loop** (1553-1583): current loop
```js
for (const [key, value] of pairs) {
    if (isTechnicalKey(key)) continue;
    detailBox.add_child(buildPropertyRow(
        labelForKey(key), formatValueForKey(key, value), device.category));
}
...
const technical = pairs.filter(([key]) => isTechnicalKey(key));
```
Change: replace both `isTechnicalKey(key)` with `propertyTierFor(key, value) === 'tech'`, keep literal `shouldRenderPropertyValue(key, value)` and `shouldRenderProperty(key, ctx.showTech)` (source guards pin them), drop tech-tier 0 count when `!ctx.showTech`, pass `caption(key)` per RESEARCH "Generic-loop caption". Optional amber key on the over-current row when `verdictOf(device, 'fault')` is a warning `over_current` (follow existing `get_children()[0].add_style_class_name('usbee-detail-warning')` convention).

**Dedicated rows to caption** (RESEARCH F6 table): link row 1698, capability 1721-1727, PD contract 1128-1139 (MUST), PDO header 1927-1928 (MUST, header only), battery 1415-1418, thresholds 1434-1438, Ethernet 1235-1238 (live link only), errors 1261-1263, display PnP/Top/Live 1306-1319 (Live only when `liveModeStatus === 'read'`). Never caption typec/topology/trust/verdict rows.

**Link guard** (1712-1714): `linkCells.length === 2` -> `>= 2`; caption is appended last so `linkCells[1]` stays the value.

**Header return** (379, 402-407, 552-557): `{count: devices.length, usbOnly: devices.every(countsAsUsbDevice), issues: devices.filter(hasIssue).length}`; empty path `{count: 0, usbOnly: true, issues: 0}`.

### `src/tile.js` `_setHeader`
**Analog** (477-486):
```js
_setHeader(n, issues) {
    const hdrTitle = n === 1 ? _('1 USB device')
        : n >= 0 ? _('%d USB devices').format(n) : _('USB devices');
    const hdrSubtitle = issues === 0 ? ''
        : issues === 1 ? _('1 issue') : _('%d issues').format(issues);
    this.menu.setHeader('drive-harddisk-usb-symbolic', hdrTitle, hdrSubtitle);
}
```
New signature `_setHeader(n, issues, usbOnly = true)` with `ngettext` pairs (RESEARCH Pattern 6); import adds `ngettext`. Callers at 152 and 274 pass `result.usbOnly`; 461 (`n = -1` path) unchanged. Leave the issues subtitle pair as-is.

### `stylesheet.css`
**Analog** (116-120):
```css
.usbee-detail-key {
    min-width: 7em;
    color: rgba(255, 255, 255, 0.55);
    font-weight: normal;
}
```
Add `.usbee-detail-source { color: rgba(255, 255, 255, 0.55); font-size: 0.9em; }` with an SRC-01 comment. No min/max-width (unlike key and `.usbee-row-rate`).

### Tests
- `tests/property-policy.test.js`: plain gjs, `check(name, cond)`; swap unknown-key example at 53-58 to `'kernel.future_counter'`; add tier checks (3 default, 0 tech, labeled) and the SRC-02 cases from RESEARCH "Code Examples".
- `tests/entry-kinds.test.js`: 151-179 extend `keys`, `names`, `ALL_FEATURES`, 9 -> 10; rewrite header guards 1030-1046 to `count: devices.length` + `usbOnly: devices.every(countsAsUsbDevice)`.
- `tests/dbus-client.test.js`: copy the block at 1093-1120:
```js
const proxy = makeProxy(':1.3', '0.13.0', {features: ['thunderbolt']});
const {notifier} = await appeared(proxy, {store});
const epr = {family: v('s', 'cable_trust'), code: v('s', 'epr_contradiction'),
    severity: v('s', 'warning')};
proxy._emit('VerdictChanged', ['typec:port0-cable', 'cable_trust', 'raised', epr]);
await flush();
check('... without verdict:cable_trust raises nothing', notifier.verdictCalls.length === 0);
```
with `fault`/`over_current`/`facts.over_current_count`, features `['verdict:fault']` vs none, plus `cleared` always passes.
- `tests/forward-compat.test.js`: Link guard string (~688) to `>= 2`; `_setHeader` guard (355-372) to the 3-argument call; add source guards for `sources: store.hasFeature('sources')`, fingerprint `sources`, verdict-text fault branch, prefs `'fault'` case.

## Shared Patterns

### gettext
**Source:** `src/verdict-text.js:33`, `src/label-table.js:19`. `import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';` add `ngettext` where plurals are new. `_('...').format(...)`, Translators comments above, no template literals, no concatenation, reuse `'%s — %s'` / `'USB-C Port %d — %s'` msgids.

### Zero-import vs Shell-only split
Decisions (gating, tiering, token validity) in `entry-kinds.js` / `property-policy.js` (bare-gjs tested); strings in `label-table.js` / `verdict-text.js`; widgets only in `popover.js`. Shell-only files: `node --check` + source guards.

### Untrusted bus input
`.text` only, `Object.hasOwn`, typeof checks, integer checks; silent null on anything odd (no log, SRC-02).

### .pot
Once per plan (or last plan): `xgettext --from-code=UTF-8 --package-name=USBee -o po/usbee@bitcreed.us.pot usbee@bitcreed.us/prefs.js usbee@bitcreed.us/src/*.js`. Never hand-edit, no `--package-version`.

### Test run
Targeted `gjs -m tests/<file>.test.js`; full `for t in tests/*.test.js; do gjs -m "$t" || exit 1; done`.

## No Analog Found

None. The caption third label is a new child in an existing builder, not a new widget kind.

## Metadata

**Analog search scope:** `usbee@bitcreed.us/src/`, `prefs.js`, `stylesheet.css`, `tests/`
**Files scanned:** 12
**Pattern extraction date:** 2026-12-08
