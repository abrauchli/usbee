---
phase: 05-migration-core
reviewed: 2026-12-09T00:00:06Z
depth: standard
files_reviewed: 21
files_reviewed_list:
  - usbee@bitcreed.us/dbus-iface.xml
  - usbee@bitcreed.us/metadata.json
  - usbee@bitcreed.us/prefs.js
  - usbee@bitcreed.us/schemas/org.gnome.shell.extensions.usbee.gschema.xml
  - usbee@bitcreed.us/src/daemon-status.js
  - usbee@bitcreed.us/src/dbus-client.js
  - usbee@bitcreed.us/src/device-icon.js
  - usbee@bitcreed.us/src/device-store.js
  - usbee@bitcreed.us/src/empty-state.js
  - usbee@bitcreed.us/src/label-table.js
  - usbee@bitcreed.us/src/link-verdict.js
  - usbee@bitcreed.us/src/notifier.js
  - usbee@bitcreed.us/src/notify-policy.js
  - usbee@bitcreed.us/src/popover.js
  - usbee@bitcreed.us/src/property-policy.js
  - usbee@bitcreed.us/src/store-mutations.js
  - usbee@bitcreed.us/src/tile-policy.js
  - usbee@bitcreed.us/src/tile.js
  - usbee@bitcreed.us/src/verdict-text.js
  - usbee@bitcreed.us/src/wire-unpack.js
  - .github/workflows/ci.yml
findings:
  critical: 2
  warning: 8
  info: 5
  total: 15
  necessity: 3
status: issues_found
---

# Phase 05: Code Review Report

**Reviewed:** 2026-12-09T00:00:06Z
**Depth:** standard
**Files Reviewed:** 21
**Status:** issues_found

## Summary

I reviewed the Devices6 migration: the proxy and event layer (`dbus-client.js`), the unpack boundary and the store mutations, the tile, popover and verdict text, the notifier with its mute migration, prefs, the schema and CI. I checked it against `DBUS-V6-CONSUMER-SPEC.md` and the design spec's section 8 signal semantics. I also ran every `tests/*.test.js` under bare gjs, and all of them pass. The tests don't cover either blocker below.

The unpack boundary, the absence-means-unknown discipline and the verdict-to-text layer are mostly sound. The two blockers are lifecycle problems. Both cause incorrect behavior that users will see:

1. **CR-01:** A daemon that fails the version gate leaves the client with no signal subscriptions and no owner-change handler. This phase raises the minimum to 0.13.0, so every user still on usbeehive 0.12 hits this path. After that user upgrades and restarts the daemon, USBee stays stuck on "Daemon not running", or shows a device list that never updates live.
2. **CR-02:** Design 8.1 says a removed entry gets no `cleared` event. The notifier never dismisses a warning notification when its entry is removed, so a "Slow USB link" or fault notification stays up for a device that is gone.

The other findings: one spec deviation that prints a misleading row on every USB device, one remedy sentence that breaks the project's facts-only rule, an id-move edge case, CI hygiene, and some guards that defend against nothing.

## Critical Issues

### CR-01: Version-gate failure leaves the proxy without signals or an owner handler, so a daemon upgrade never recovers

**File:** `usbee@bitcreed.us/src/dbus-client.js:191` (with `:164-172` and `:369-375`)
**Issue:** If `_applyVersionGate()` fails, the proxy callback returns at line 191. That happens before it connects `notify::g-name-owner` (lines 203-206) and before `_subscribeSignals()` (line 208). `this._proxy` is already non-null at that point. Now the user follows the out-of-date instructions (`cargo install … && systemctl --user restart usbeehived`):
- `_onVanished` runs from the bus watch, because the state is OUT_OF_DATE and not STOPPED. The state becomes STOPPED.
- `_onAppeared` runs. Since `this._proxy !== null`, it only calls `_onProxyOwnerAcquired()`, and only if `gNameOwner` has already propagated. The comment at lines 166-170 says it often has not, and that the owner-notify handler is what re-drives the snapshot. That handler was never connected, so the tile stays on "Daemon not running" until the extension is reloaded.
- If the owner had propagated, `_onProxyOwnerAcquired()` marks the store RUNNING and takes one snapshot. But `VerdictChanged` and `DevicesChanged` were never subscribed, so the list never changes again: no hotplug updates, no notifications.
- The gate is never re-applied on this path either, so restarting into another wrong-version daemon is accepted as RUNNING.

This phase sends every 0.12.x user through exactly this path (`MIN_USBEEHIVE_VERSION = '0.13.0'`). `tests/dbus-client.test.js` has no case for "out of date, then the daemon is upgraded".
**Fix:** Wire the lifecycle handlers once, whatever the gate decides. Then make the owner-acquired path re-check the version asynchronously before it marks the store running:
```js
this._proxy = proxy;
const ownerId = this._proxy.connect('notify::g-name-owner',
    () => this._onProxyOwnerChanged());
this._registry.addSignal(this._proxy, ownerId);
this._subscribeSignals();          // handlers are inert while not RUNNING
if (!this._applyVersionGate()) return;
...
// _onProxyOwnerAcquired(): if the store is not RUNNING, read Version with an
// async org.freedesktop.DBus.Properties.Get on org.usbeehive.Devices6 (the
// cached property may be stale at notify time), then route through the same
// isVersionAtLeast decision before setDaemonRunning(true) + _snapshotImmediate().
```
Also guard `_onVerdictChanged` and `_onDevicesChanged` with `if (!this._store.daemonRunning) return;`, so a rejected daemon's signals are ignored. Add a regression test: construct with Version `'0.12.1'`, vanish, set Version `'0.13.0'`, appear, then assert that both signals are subscribed and the store is RUNNING.

### CR-02: Warning notifications for removed entries are never dismissed

**File:** `usbee@bitcreed.us/src/dbus-client.js:530-537`, `usbee@bitcreed.us/src/notifier.js:236-259`
**Issue:** Design spec 8.1: "An entry that disappears takes its verdicts with it: its `DevicesChanged` `removed` (or `reconnected`) event is the only signal, and no `cleared` fires for it". It also says `fault` verdicts on a `typec_port` disappear on partner detach without a `cleared`. `_onDevicesChanged` only forwards `removed` to `onDeviceChange` for a toast, and only when `notable` is true. Nothing dismisses the persistent `(id, family)` notifications for the removed members. Unplug a device with a `degraded` data rate, and its "— Slow USB link" notification stays live, with a working mute action, until the daemon vanishes or the Shell restarts. A non-notable removal (a hardwired root, or resume) drops it just the same.
**Fix:** On every `removed` event, notable or not, dismiss the members' notifications before the toast logic runs:
```js
// dbus-client.js, before the `notable` early return
if (kind === 'removed')
    this._notifier?.onEntriesRemoved(pairs.map(([id]) => id));

// notifier.js
onEntriesRemoved(ids) {
    const gone = new Set(ids);
    for (const n of Array.from(this._notifications.values())) {
        const subject = this._subjects.get(n);
        if (subject && gone.has(subject.id))
            n.destroy(MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);
    }
}
```
For the `fault`-on-partner-detach case, also dismiss any notification whose `(id, family)` verdict is no longer in the store after a `setDevices` snapshot.

## Warnings

### WR-01: A failed refetch is never retried for the rest of its generation

**File:** `usbee@bitcreed.us/src/dbus-client.js:525-528`, `:585-598`
**Issue:** `_heldGeneration` is raised before `ListDevices` starts. If that call fails, the catch block keeps the old store and says "let next signal retry". But every other `DevicesChanged` of the same refresh carries the same generation, so `generation > this._heldGeneration` is false and nothing retries. An added device stays missing from the store until some unrelated refresh bumps the generation. `_toastAdded` still toasts after the failed snapshot, with `rootInfo === null`.
**Fix:** Roll the held generation back when the snapshot that claimed it fails:
```js
if (typeof generation === 'number' && generation > this._heldGeneration) {
    const previous = this._heldGeneration;
    this._heldGeneration = generation;
    this._pendingSnapshot = this._snapshotImmediate().then(ok => {
        if (ok === false && this._heldGeneration === generation)
            this._heldGeneration = previous;
    });
}
```
For this to work, `_snapshotImmediate` has to return `false` from its non-stale catch path.

### WR-02: Every USB device renders "Capability: false" under technical details

**File:** `usbee@bitcreed.us/src/label-table.js:229-247`, `usbee@bitcreed.us/src/popover.js:1095-1121`, `usbee@bitcreed.us/src/property-policy.js:130`
**Issue:** `link.bos_suppressed` is a GATED key labeled "Capability". Consumer spec section 8 says: "every USB entry carries it, so the row renders only for `true`". The comment at `label-table.js:229-232` makes the same claim. Nothing implements it. `flattenSections` skips only `undefined`, `buildPropertyLoop` filters only `power.charger_max_mw`, and `formatValueForKey(…, false)` falls through to `formatTypedValue`, which returns `'false'`. With "Show technical details" on, every USB row prints "Capability  false". That reads as "this device has no capability", the exact misreading BOS spec 5.2 warns about.
**Fix:** Skip the key in the property loop unless its value is `true`:
```js
const pairs = flattenSections(device.sections).filter(([key, value]) =>
    !(key === 'power.charger_max_mw' && hasPdos)
    && !(key === 'link.bos_suppressed' && value !== true)
    && shouldRenderProperty(key, ctx.showTech));
```
Add a test that a `bos_suppressed: false` entry renders no row.

### WR-03: The `companion_missing` sentence gives a remedy, breaking the facts-only rule

**File:** `usbee@bitcreed.us/src/verdict-text.js:161-162`
**Issue:** `'Only the USB 2 half of the hub above connected; check its cable or host port'` ends in an instruction. The header of `link-verdict.js` (lines 30-36) says "USBee states facts, never remedies", and `popover.js:1254-1256` says "No verdict earns an instruction — not even degraded". Consumer spec section 4 (FIX-11) asks for a "SuperSpeed half did not connect" sentence. The same string also reaches the notification body through `verdictNotificationText`.
**Fix:** State the finding only. For example: `_('The SuperSpeed half of the hub above did not connect; only its USB 2 half is linked')`. Then regenerate the `.pot`.

### WR-04: Device-change toasts are not marked transient

**File:** `usbee@bitcreed.us/src/notifier.js:248-258`
**Issue:** The header and the comment both call these toasts transient ("Deliberately NOT kept in this._notifications — device-change toasts are transient"). But the `MessageTray.Notification` is created without `isTransient: true`. So every notable plug and unplug also piles up in the calendar drawer's notification list, where the user has to clear it by hand. The flaw predates this phase, but the phase rewrote this method.
**Fix:**
```js
const notification = new MessageTray.Notification({
    source, title: deviceChangeTitle(kind === 'added', subject), body: '',
    iconName: ICON_NAME, urgency: MessageTray.Urgency.NORMAL,
    isTransient: true,
});
```

### WR-05: `moveIdsIn` drops chained or swapped id moves

**File:** `usbee@bitcreed.us/src/store-mutations.js:93-111`
**Issue:** The renames run in order, and each one checks `indexOfId(list, to) >= 0` against the partly renamed list. Take a chain `A→B, B→C` in one `reconnected` event. At i=0, `B` still exists, so `A` is skipped. At i=1, `B` becomes `C`. The store ends up holding `A` and `C` instead of `B` and `C`. A swap `A↔B` renames nothing. `Notifier.onDevicesReconnected` (`notifier.js:282-306`) and `withMovedVerdictMuteIds` (`notify-policy.js:172-203`) both explicitly handle chains and swaps, so the three per-id stores disagree until the refetch lands. Meanwhile the open popover destroys and recreates the wrong rows.
**Fix:** Apply the moves in one pass, against the original list:
```js
const moves = new Map();  // from -> to, first wins
for (let i = 0; i < n; i++) { /* collect, as in withMovedVerdictMuteIds */ }
const moving = new Set(moves.keys());
const taken = new Set(devices.filter(d => !moving.has(d?.id)).map(d => d?.id));
let out = null;
devices.forEach((d, i) => {
    const to = moves.get(d?.id);
    if (to === undefined || taken.has(to)) return;
    taken.add(to);
    out ??= devices.slice();
    out[i] = {...d, id: to, sections: {...(d.sections ?? {})}};
});
return out;
```

### WR-06: CI jobs have no `timeout-minutes` and no `permissions` block

**File:** `.github/workflows/ci.yml:10-12`, `:38-40`
**Issue:** Neither `shexli` nor `unit-tests` sets `timeout-minutes`. A hung `gjs -m` (for example a test waiting on a main loop that never quits) burns the 6-hour default. The new glob loop runs every test file in sequence, which makes a single hang more likely. Neither job declares `permissions:` either, so both get the repository's default token scope.
**Fix:**
```yaml
permissions:
  contents: read
jobs:
  shexli:
    runs-on: ubuntu-latest
    timeout-minutes: 10
  unit-tests:
    runs-on: ubuntu-latest
    timeout-minutes: 10
```

### WR-07: Impossible-state guard: `this._store?.` in dbus-client.js

**File:** `usbee@bitcreed.us/src/dbus-client.js:410`, `:428`, `:477`
**Category:** necessity
**Issue:** `_headlineOf`, `_onVerdictChanged` and `_rootInfo` read `this._store?.devices?.find(...)`. But `_store` cannot be null at these sites. `_onVerdictChanged` dereferences `this._store.applyVerdict(...)` without a guard on the line before (427). The same class calls `this._store.setDaemonRunning`, `.setDevices` and `.daemonState` unguarded at lines 210, 273, 370, 387 and 583. And the constructor's only caller (`extension.js`) always passes a `DeviceStore`. The optional chaining defends against nothing, and it suggests the store is optional, which the rest of the class contradicts.
**Fix:** Use `this._store.devices.find(...)`. If a test double needs it, give the double a `devices` array instead.

### WR-08: Already-defended check: `_rememberHeadlines` re-validates filtered input

**File:** `usbee@bitcreed.us/src/dbus-client.js:550-560`
**Category:** necessity
**Issue:** `_rememberHeadlines` checks `Array.isArray(members)`, `Array.isArray(member)` and both element types. Its only call site (line 511) passes `pairs`, which lines 509-510 have just filtered with exactly those predicates. That makes the method's guards a duplicate of the filter one line above.
**Fix:** Reduce the method to the insertion and the cap loop. Or move the filter into it and pass `list`, but keep only one of the two.

## Info

### IN-01: `_toastAdded` can classify the root from a store that has not been refreshed

**File:** `usbee@bitcreed.us/src/dbus-client.js:542-547`
**Issue:** The method awaits `this._pendingSnapshot`. If a newer `_snapshotImmediate` superseded that snapshot (a later generation arrived before the reply), the awaited promise resolves through the stale-seq early return without writing the store. `_rootInfo(rootId)` then returns null, and the `power` scope default-allows the toast for a device that may not be power-relevant.
**Fix:** Await the newest pending snapshot in a loop until `this._pendingSnapshot` stops changing, or have `_snapshotImmediate` resolve to whether it wrote the store.

### IN-02: `_refreshEntry` logs errors from a daemon that has already left

**File:** `usbee@bitcreed.us/src/dbus-client.js:455-463`
**Issue:** The `seq !== this._snapshotSeq` staleness check runs only on success. A GetDevice that fails after a vanish (`NameHasNoOwner`, `Disconnected`) still reaches `logError`. The NoSuchDevice test is also a substring match on the message, not `Gio.DBusError.get_remote_error(error)`.
**Fix:** Run the seq check first in the callback. Then match with `Gio.DBusError.get_remote_error(error) === 'org.usbeehive.Error.NoSuchDevice'`.

### IN-03: Phantom requirement: `Refresh` is declared with no call site

**File:** `usbee@bitcreed.us/src/dbus-client.js:51-54`, `:74-76`
**Category:** necessity
**Issue:** `Refresh` stays in `IFACE_XML` and `dbus-iface.xml` "against the planned manual re-snapshot call site". No module calls `RefreshRemote` (consumer spec section 1, confirmed by grep). The comment that removed `SnapshotJson` says USBee dropped declarations with no call site. This one stays only because of a plan the repository does not show. That is a judgment call, so this is Info.
**Fix:** Drop the declaration until a call site lands, or name the roadmap item that will add one.

### IN-04: `dataLinkRowText` uses `?? 0` on wire facts

**File:** `usbee@bitcreed.us/src/verdict-text.js:182-183`
**Issue:** `formatRate(numberFact(facts, 'cable_max_mbps') ?? 0)` turns an absent fact into 0. The module header and consumer spec section 5 call that pattern a bug. It only works because `formatRate(0)` happens to return `''`.
**Fix:** `const cableMbps = numberFact(facts, 'cable_max_mbps'); const cable = cableMbps === null ? '' : formatRate(cableMbps);`. Do the same for `active`.

### IN-05: The PDO key column prints "undefined" when the daemon omits `index`

**File:** `usbee@bitcreed.us/src/popover.js:1477-1479`
**Issue:** `${pdo.index}` is interpolated without a check. If an element of `power.pdos` has no `index`, the key reads "undefined" (or "◀ undefined"). That breaks the absence-means-unknown rule this file applies everywhere else, including to the other PDO fields, which go through the em-dash formatters.
**Fix:** `const indexText = Number.isInteger(pdo.index) ? String(pdo.index) : _('—');`

---

_Reviewed: 2026-12-09T00:00:06Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
