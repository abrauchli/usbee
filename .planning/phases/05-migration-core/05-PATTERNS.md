# Phase 5: Migration core - Pattern Map

**Mapped:** 2026-12-08
**Files analyzed:** 22 (4 new, 18 modified)
**Analogs found:** 22 / 22. All analogs are git-tracked files in this repo. Every modified file is also its own analog: keep the existing style and change it in place.

The module-by-module change list is in 05-RESEARCH.md ("Module-by-module map"). This file says which existing code each change should copy from.

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|---|---|---|---|---|
| `usbee@bitcreed.us/src/wire-unpack.js` (NEW) | utility (zero-import) | transform | `src/notify-policy.js`, `src/property-policy.js` (zero-import contract header) | role-match |
| `usbee@bitcreed.us/src/verdict-text.js` (NEW) | utility (gettext-only) | transform | `src/label-table.js` (gettext tables), `src/device-store.js:22-23` (gettext import) | role-match |
| `tests/wire-unpack.test.js` (NEW) | test | transform | `tests/daemon-status.test.js:1-60` (harness) | exact |
| `tests/verdict-mutes.test.js` (NEW) | test | transform | `tests/daemon-status.test.js` harness + `src/notify-policy.js` mute fns | exact |
| `usbee@bitcreed.us/dbus-iface.xml` | config | n/a | itself; spec 9.4 XML verbatim | exact |
| `src/dbus-client.js` | service (D-Bus client) | event-driven | itself, `:225-335`, `:453-541` | exact |
| `src/daemon-status.js` | config constants | n/a | itself `:35`, `:67` | exact |
| `src/device-store.js` | store | event-driven / transform | itself; `setDevices` (`:432`) for new `applyVerdict` | exact |
| `src/device-icon.js` | utility | transform | itself `:58-101` | exact |
| `src/property-policy.js` | utility (zero-import) | transform | itself | exact |
| `src/label-table.js` | utility (gettext) | transform | itself `:37-207` | exact |
| `src/link-verdict.js` | utility (zero-import) | transform | itself; `VERDICT_STYLE_SUFFIXES` `:185` | exact |
| `src/notify-policy.js` | utility (zero-import) | transform | itself `:34-79` (data-rate mute fns) | exact |
| `src/notifier.js` | service (MessageTray) | event-driven | itself `:80-125`, `:395-440` | exact |
| `src/popover.js` | component | request-response (render) | itself `updateDeviceRowsInPlace` `:299`, `populateDeviceRowMenu` `:752` | exact |
| `src/tile.js` | component | event-driven | itself `:105-135` (store `'changed'`) | exact |
| `src/empty-state.js` | component | n/a | comment at `:741` only (Devices5 sweep) | exact |
| `usbee@bitcreed.us/prefs.js` | component (prefs) | CRUD over GSettings | itself `:14-45`, `:72-165` | exact |
| `schemas/org.gnome.shell.extensions.usbee.gschema.xml` | config | n/a | itself `:5-33` | exact |
| `metadata.json` | config | n/a | itself (`description` only) | exact |
| `tests/dbus-client.test.js`, `tests/daemon-status.test.js`, `tests/forward-compat.test.js` | test | n/a | themselves | exact |
| `.github/workflows/ci.yml`, `CHANGELOG.md`, `po/usbee@bitcreed.us.pot` | config/docs | n/a | `ci.yml:63-69`; CLAUDE.md `.pot` command | exact |

## Pattern Assignments

### `src/wire-unpack.js` (NEW, utility, transform)

**Analog:** `src/notify-policy.js:1-9` and `src/property-policy.js:1-11` (header that states the zero-import contract and its reason).

Header to copy:
```javascript
// SPDX-License-Identifier: GPL-3.0-or-later
// src/notify-policy.js
//
// The "does this event deserve a notification, and is it muted" decisions,
// split out of src/notifier.js so they can be unit-tested under bare gjs
// ...
// THIS MODULE MUST HAVE ZERO IMPORTS — same contract as src/daemon-status.js.
```
Body: RESEARCH Pattern 1 (`unpackDict`, `unpackDeviceEntry`, `verdictOf`). The current `unpackDeviceEntry` (`src/device-store.js:37-83`) moves here under the same name, and `device-store.js` imports it. The pure `formatTypedValue` (Pitfall 4) can go here or in `property-policy.js`, as long as it stays zero-import.

JSDoc style (copy from `notify-policy.js:26-33`): `@param {*} raw` with a "Tolerates poisoned entries" note, and absence passes through as `undefined` (never `?? 0`).

---

### `src/verdict-text.js` (NEW, gettext-only, transform)

**Analog imports:** `src/device-store.js:22-23`
```javascript
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
```
Import nothing else from `resource:///`. Move `formatWatts`/`formatVolts`/`formatAmps` out of `device-store.js` into here (or into a gettext-only helper), so this module does not import the store. Strings use `_('…').format(…)`, never templates. Coverage is source-text guards only, the same way `popover.js` is covered (see `tests/daemon-status.test.js` `readSource` and `importSpecifiers`).

---

### `tests/wire-unpack.test.js` and `tests/verdict-mutes.test.js` (NEW, test)

**Analog:** `tests/daemon-status.test.js:1-60`
```javascript
import System from 'system';
import GLib from 'gi://GLib';
import {...} from '../usbee@bitcreed.us/src/daemon-status.js';

let failures = 0;
function check(name, cond) {
    if (cond) { print(`  ok   - ${name}`); }
    else { failures++; print(`  FAIL - ${name}`); }
}
// ... at end: exit non-zero on failures (System.exit)
```
Header comment: "Runtime — plain GJS, NOT node:test", and "Run from the repo root: gjs -m tests/<file>". Build the wire-unpack fixtures as real `new GLib.Variant('(ssssssa{sv})', …)` values, then `deepUnpack()` them to mimic `makeProxyWrapper`. Add both files to `.github/workflows/ci.yml:63-69`:
```yaml
      - name: Run unit tests
        run: |
          gjs --version
          gjs -m tests/dbus-client.test.js
          ...
```

---

### `src/notify-policy.js` (verdict mutes plus migration)

**Analog:** itself, `:34-79`. Copy the four-function shape for the `a(sss)` triple:
```javascript
export function dataRateMuteEntries(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const entry of raw) {
        if (!Array.isArray(entry)) continue;
        const [id, headline] = entry;
        if (typeof id !== 'string' || id === '') continue;
        out.push([id, typeof headline === 'string' ? headline : '']);
    }
    return out;
}
export function isDataRateMuted(entries, id) { return entries.some(([mutedId]) => mutedId === id); }
export function withDataRateMute(entries, id, headline) {
    if (isDataRateMuted(entries, id)) return entries.slice();
    return [...entries, [id, headline || id]];
}
export function withoutDataRateMute(entries, id) { return entries.filter(([mutedId]) => mutedId !== id); }
```
`verdictMuteEntries` / `isVerdictMuted(entries, id, family)` / `withVerdictMute` / `withoutVerdictMute` follow this shape. They also require a non-empty `family`. `migratedVerdictMutes(portMutes, dataRateRaw, existing)` is pure: it reuses `dataRateMuteEntries` and skips `port-mutes` entries that are not integers (the `parseInt`/`isNaN` guard from `prefs.js`). `shouldToastDeviceChange` (`:104-114`): drop the `connectType` gate and compare `typec_port` / `phone` / `storage`.

---

### `src/notifier.js` (single verdict path)

**Analog:** itself. Mute action write pattern, `:400-412`:
```javascript
const entries = dataRateMuteEntries(
    this._settings.get_value('data-rate-mutes').deep_unpack());
if (!isDataRateMuted(entries, id)) {
    this._settings.set_value('data-rate-mutes',
        new GLib.Variant('a(ss)', withDataRateMute(entries, id, headline)));
}
const n = this._notifications.get(id);
if (n) n.destroy(MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);
```
For `verdict-mutes`, use the `'a(sss)'` variant and the map key `${id}\u0000${family}`. LIVE-read the mutes on every event (comment at `:107`, "never cache"). Actions: copy `_addActions` (`:414-425`), with one mute label plus "Open Preferences". Keep `onDaemonVanished` (`:95-102`), `_ensureSource` and `dispose`. Delete `_suppressUntil`, `SUPPRESSION_WINDOW_US` (`:64`) and `onDaemonAppeared` (`:91`). Run the migration in the constructor, which already receives `settings`.

---

### `src/dbus-client.js` (two subscriptions, generation)

**Analog:** itself, `:243-253`. Subscription and registration:
```javascript
const addedId = this._proxy.connectSignal('DeviceAdded',
    (_proxy, _sender, [id, headline]) => { ... });
this._registry.addProxySignal(this._proxy, addedId);
```
Replace the seven blocks (`:243-327`) with `VerdictChanged` `(_p, _s, [id, family, change, rawVerdict])` and `DevicesChanged` `(_p, _s, [generation, kind, rootId, members, rawDetail])`, each passed through `unpackDict`. Set `this._heldGeneration = 0` right before `_snapshotImmediate()` in both appearance paths: the inline path (`:330-332`) and `_onProxyOwnerAcquired` (`:453-459`). Delete the `onDaemonAppeared()` calls on those lines. Delete `_scheduleRefresh` (`:478-495`) and the `_debounceId`/`_dropDebounce` fields (`:151-154`). The Promise wrapper of the callback-style `*Remote` in `_snapshotImmediate` (`:514-541`) is the template for `GetDeviceRemote`:
```javascript
const [entries] = await new Promise((resolve, reject) => {
    this._proxy.ListDevicesRemote((result, error) => {
        if (error) reject(error); else resolve(result);
    });
});
```
Keep the catch block (`noteSnapshotFailed?.()` + `logError`). Add a request sequence guard for Pitfall 5, and return the promise so the `power` scope can await it (Pitfall 6).

---

### `src/device-store.js`, `src/tile.js`, `src/popover.js`

- `applyVerdict(id, family, change, verdict)`: copy the `setDevices` (`:432`) mutate-then-`emit('changed')` flow. Produce a new device object (identity change drives the popover row refresh). Silent no-op for unknown ids.
- `tile.js:111-132`: store `'changed'` handler. Add, next to the existing narrow `_rebuildPopover` branch, `if (this.menu.isOpen && RUNNING && !awaitingFirstSnapshot) updateDeviceRowsInPlace(...)` + `_setHeader`. Keep the D-11 comment's intent (never a blanket rebuild).
- `popover.js`: extend `updateDeviceRowsInPlace` (`:299`), which today repopulates only on the `show-technical-details` change (`:385-392`), so it also refreshes rows whose device object changed. Reuse `populateDeviceRowMenu` (`:752`) and the title/icon/class setup from `buildDeviceRow` (`:661`). Device strings go to `.text` only.

---

### `src/link-verdict.js`, `src/property-policy.js`, `src/label-table.js`, `src/device-icon.js`

These are in-place token swaps. Keep the closed-lookup discipline from `link-verdict.js:185-189`:
```javascript
const VERDICT_STYLE_SUFFIXES = new Map([
    ['AtCapability', 'at-capability'], ['BelowCapability', 'below-capability'], ['Degraded', 'degraded'],
]);
```
Swap the keys to `at_capability` / `below_capability` / `degraded`. Leave the suffixes, so `stylesheet.css` does not change. Rekey `property-policy.js` sets (`:47`, `:61`, `:90`, `:123`) to `section.key`, keeping the zero-import header. Deletions are listed in RESEARCH (`propsOf` `:81`, `intProp` `:286`, `deriveConnectorHint` `:419`, `PEER_STATES_KNOWN` `:64`, speed constants `:72-73`).

---

### `prefs.js` (Devices6 proxy, verdict-mute list)

**Analog:** itself. Import allowlist comment and import (`:16-25`). Add `./src/notify-policy.js` to both the comment and the import, and to the allowlist at `tests/daemon-status.test.js:603`. Change the interface name at `:36-40` to `org.usbeehive.Devices6`.

Row pattern to keep (`:96-124`): `GLib.markup_escape_text(String(headline || id).slice(0, 64), -1)` title, a trash `Gtk.Button` with `['flat', 'destructive-action']`, and a write-back via `settings.set_value(key, new GLib.Variant(type, kept))`. Collapse the two loops into one over `verdictMuteEntries(settings.get_value('verdict-mutes').deep_unpack())`. Subtitle per family goes through gettext. Run `migratedVerdictMutes` first, guarded by `verdict-mutes-migrated`. Replace the two `changed::` connects (`:156-158`) with `changed::verdict-mutes`, and keep the `close-request` disconnect.

---

### `schemas/…gschema.xml`

**Analog:** `data-rate-mutes` key at `:18-33`. Copy the `<key name type><default>[]</default><summary><description>` shape for `verdict-mutes` `a(sss)` and `verdict-mutes-migrated` `b` (default `false`). Prefix the old keys' descriptions with a "Deprecated: superseded by verdict-mutes; kept for rollback and the one-time migration" line. Never delete the old keys. Validate with `glib-compile-schemas --strict --dry-run usbee@bitcreed.us/schemas`.

## Shared Patterns

### Zero-import policy modules
**Source:** `src/notify-policy.js:9`, `src/property-policy.js:8-11`
**Apply to:** `wire-unpack.js`, `notify-policy.js`, `property-policy.js`, `link-verdict.js`. All new decision logic goes here so bare-gjs tests can run it.

### Signal registration
**Source:** `src/dbus-client.js:243-253`. Every `connectSignal` id goes through `this._registry.addProxySignal`, and every GObject connect through `registry.addSignal` (`tile.js:134`).

### Defensive GSettings reads
**Source:** `notify-policy.js:34-45`, `prefs.js:85-90`. Normalize poisoned lists. Never throw in the notifier or the prefs window.

### gettext and markup
`_('…').format(…)` everywhere. `.text` in the Shell. `GLib.markup_escape_text` plus a 64-character clamp in prefs.

### Source-text structural guards
**Source:** `tests/daemon-status.test.js` (`readSource`, `importSpecifiers`). Use these for modules that import `resource:///` (`verdict-text.js`, `notifier.js`, `popover.js`, `prefs.js`), including the repo-wide `Devices5` absence check.

## No Analog Found

None. Two pieces of logic have no existing pattern to copy and should be built from RESEARCH:
- Generation-gated refetch and the reconnected id move (RESEARCH Pattern 2, Pitfalls 5-7).
- Mute migration algorithm (consumer spec 9.2).

## Metadata

**Analog search scope:** `usbee@bitcreed.us/src/`, `prefs.js`, `schemas/`, `tests/`, `.github/workflows/ci.yml`
**Files scanned:** 20
**Pattern extraction date:** 2026-12-08
