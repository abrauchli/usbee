---
phase: 07-new-entry-kinds
reviewed: 2026-12-09T03:36:42Z
depth: standard
files_reviewed: 22
files_reviewed_list:
  - usbee@bitcreed.us/src/dbus-client.js
  - usbee@bitcreed.us/src/device-icon.js
  - usbee@bitcreed.us/src/device-store.js
  - usbee@bitcreed.us/src/entry-kinds.js
  - usbee@bitcreed.us/src/label-table.js
  - usbee@bitcreed.us/src/link-verdict.js
  - usbee@bitcreed.us/src/notify-policy.js
  - usbee@bitcreed.us/src/popover.js
  - usbee@bitcreed.us/src/property-policy.js
  - usbee@bitcreed.us/src/renumber-coalescer.js
  - usbee@bitcreed.us/src/verdict-text.js
  - usbee@bitcreed.us/stylesheet.css
  - usbee@bitcreed.us/icons/thunderbolt-symbolic.svg
  - tests/entry-kinds.test.js
  - tests/renumber-coalescer.test.js
  - tests/notify-policy.test.js
  - tests/dbus-client.test.js
  - tests/link-verdict.test.js
  - tests/property-policy.test.js
  - tests/device-readers.test.js
  - tests/daemon-status.test.js
  - .github/workflows/ci.yml
findings:
  critical: 2
  warning: 5
  info: 7
  total: 14
  necessity: 2
status: issues_found
---

# Phase 7: Code Review Report

**Reviewed:** 2026-12-09T03:36:42Z
**Depth:** standard
**Files Reviewed:** 22
**Status:** issues_found

## Summary

The review covered the Phase 7 diff (`1682464..HEAD`): the Features gate and row parts in `entry-kinds.js`, the KIND-02 renumber coalescer and how `dbus-client.js` wires it, the network, display and Thunderbolt blocks and grouping in `popover.js`, the new verdict wording, the property tiers and the icon. All 15 suites pass under bare gjs. The gate, the grouping walk (bounded, cycle-safe, a true permutation) and the verdict wording are sound.

The coalescer is the weak point. It does not work for Thunderbolt at all: the identity key requires a string `vendor_id`, but the wire carries `u`. For displays it fails under the event bursts it exists for: a stale-snapshot race sends the `added` toast past the coalescer. The tests hide both problems, one with a wrong-type fixture and one by resolving two D-Bus replies in the same tick. Both were confirmed with a scratch reproduction (see CR-01 and CR-02).

Necessity: `$HOME/.claude/gsd-core/references/necessity-review.md` was read and applied. There are two Info-level necessity findings.

## Narrative Findings (AI reviewer)

## Critical Issues

### CR-01: Thunderbolt renumber coalescing never engages: `identityKey` rejects the wire's numeric `vendor_id`

**File:** `usbee@bitcreed.us/src/notify-policy.js:357-361, 391-393`
**Issue:** `identityPart()` accepts only strings. For `thunderbolt_device` / `thunderbolt_peer` the key's first part is `sections.identity.vendor_id`, and that is a `u` on the wire:
- DBUS-V6-DESIGN-SPEC section 5: `identity.vendor_id | u`.
- usbeehive `src/dbus/v6/identity.rs:54-55`: `put("vendor_id", u32::from(s.vendor_id).into())`, fed from `r.vendor_id` in `src/summary/thunderbolt.rs:44`.

`recursiveUnpack()` turns it into a JS number. So `identityKey()` returns `null` for every real Thunderbolt entry, and `RenumberCoalescer.offer()` toasts at once. A dock re-enumeration therefore still shows an unplug plus a plug, and the verdict mutes never move to the new `tb:` id. This is exactly what KIND-02 / D-15 were meant to stop.

I confirmed it with a scratch gjs script: `identityKey({category:'thunderbolt_device', headline:'TB3 Dock', sections:{identity:{vendor_id:0x8086, product:'Dock Pro'}}})` returns `null`. A `GLib.Variant('u')` unpacks to `typeof 'number'`.

The tests miss it because every Thunderbolt fixture uses a string: `tests/notify-policy.test.js:341` uses `vendor_id: '0x8086'`, and `tests/dbus-client.test.js:938` uses `v('s', '0x8086')`.
**Fix:**
```js
// A part counts as a non-empty trimmed string or a positive integer id.
function identityPart(value) {
    if (Number.isInteger(value) && value > 0)
        return value.toString(16);
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
}
```
Also change the fixtures to the wire type: `vendor_id: 0x8086` in notify-policy.test.js, and `v('u', 0x8086)` in dbus-client.test.js. Keep one test that a string id is still accepted, if the leniency is wanted. Keep the `non-string pnp_id gives null` test for the display branch: `pnp_id` is an `s`. That likely means separate helpers for the display parts and the Thunderbolt parts.

### CR-02: An `added` toast skips the coalescer when its refetch reply is dropped as stale

**File:** `usbee@bitcreed.us/src/dbus-client.js:836-846` (with `:802-812` and `:885`)
**Issue:** `_toastAdded()` awaits `this._pendingSnapshot` as it was when the event arrived. If a newer DevicesChanged generation starts another `_snapshotImmediate()` before that reply lands, the reply is dropped as stale (`seq !== this._snapshotSeq`, returns `undefined`). Its promise still resolves, so `_toastAdded` resumes against a store that does not hold the added root yet. Then:
- `_rootIdentity(rootId)` is `null`, so `RENUMBER_CATEGORIES.has(undefined)` is false.
- `onDeviceChange('added', pairs, null)` fires at once, with no classification.
- The held `removed` toast for the same monitor fires 1.5 s later.

The user gets both toasts, and the mute move never happens. A dock re-enumeration is a burst of drm, tb and usb events across generations, which is exactly when this happens.

`tests/dbus-client.test.js:915-927` ("the batch pairs too") claims this case works, but it only passes because both replies are resolved in the same tick (lines 921-922) before `await flush()`. In gnome-shell each D-Bus reply is a separate main-loop dispatch, and GJS drains promise jobs after each one. I reproduced this in a scratch copy of the suite by adding `await flush()` between the two replies. Output: `RACE toasts after the stale reply alone: ["added"]`, then `FAIL - the batch pairs too`.
**Fix:** wait until the snapshot you awaited is still the newest one:
```js
async _toastAdded(rootId, pairs) {
    const lifecycle = this._lifecycle;
    let pending;
    do {
        pending = this._pendingSnapshot;
        await pending;
        if (this._proxy === null || lifecycle !== this._lifecycle) return;
    } while (pending !== this._pendingSnapshot);
    ...
}
```
Also add `await flush()` between the two `pendingLists.shift()` calls at test lines 921-922, so the test models separate dispatches.

## Warnings

### WR-01: Two identical monitors renumbered together still produce spurious toasts

**File:** `usbee@bitcreed.us/src/renumber-coalescer.js:76-82`
**Issue:** There is one slot per (kind, key). D-16 accepts that two identical monitors share a key. But when a dock with two identical monitors re-enumerates, the coalescer misfires:
1. The second `removed` under the same key flushes the first right away: a "removed" toast.
2. The first `added` pairs with the remaining held `removed`.
3. The second `added` is held and toasts "added" when the hold expires.

So one renumber yields two toasts, and only one monitor's mutes move. Dual identical monitors on a dock is a common desk setup. D-16 accepted ambiguity about which mute moves where, not toasts on a pure renumber.
**Fix:** hold a FIFO per slot (`Map<slot, record[]>`). `offer()` pairs against the oldest opposite record, and each record's timer removes only itself. Two plain unplugs still toast twice, because each expires on its own. Add a coalescer test with removed A, removed B, added C, added D under one key: zero toasts, two moves.

### WR-02: In-place refresh indents rows that are not under their anchor

**File:** `usbee@bitcreed.us/src/popover.js:504-533`
**Issue:** `updateDeviceRowsInPlace` inserts new rows at their index in the new `groupOrder()` order, but it deliberately never re-sorts survivors. `groupOrder()` can lift a whole group above other rows when any member has an issue, so survivor order and `devices` order diverge.

Example: rows `[A(issue), B, Port]`. A Thunderbolt router appears behind Port, carrying a warning verdict. The new order is `[A, Port, TB, B]`. The insert at index 2 gives `[A, B, TB, Port]`, and `applyRowGrouping` then indents TB under B, an unrelated device, above its own port.

Before Phase 7 a misplaced row was only out of sort order. Now the indent claims parentage, so the wrong position is a wrong statement.
**Fix:** after the insert and refresh passes, check that each member row directly follows its group (its root row or a sibling member). If one does not, fall back to `populateDeviceRows()`, or move the member rows next to their root with `section.moveMenuItem(row, rootIndex + k)` and keep the open submenu untouched. At minimum, insert a new member right after its root's current row (`ctx.anchors.get(id)`), not at its index in `devices`.

### WR-03: Notifications bypass the Features gate that D-02 calls the single gate point

**File:** `usbee@bitcreed.us/src/dbus-client.js:817-845`, `usbee@bitcreed.us/src/verdict-text.js:699-706`
**Issue:** `entry-kinds.js:25-28` says every downstream reader is gated through `gateEntries()`. The popover and the tile are. The notifier is not:
- Device-change toasts for `display` / `thunderbolt_*` roots fire whatever `kindFlags()` says.
- The new `cable_trust` `epr_contradiction` notification fires without `verdict:cable_trust`.

This is reachable: after a transient Features failure (the WR-04 retry path, `_featuresRetry`) the set is empty. The popover then hides every monitor and Thunderbolt entry, yet toasts keep naming them, and a cable-trust warning toasts for a row that is not shown.
**Fix:** gate at the notifier entry points with the same flags. In `_onDevicesChanged` / `_toastAdded`, skip the toast when `gateEntries([rootEntry], kindFlags(n => this._store.hasFeature(n)))` drops the root. In `_onVerdictChanged`, skip `onVerdictChanged` for a family in `FAMILY_FLAG` whose flag is off. Export a small `familyAllowed(family, flags)` from `entry-kinds.js` so both sides share one table.

### WR-04: "over 1 lanes": wrong plural in the host-to-host data-link sentence

**File:** `usbee@bitcreed.us/src/verdict-text.js:563-567`
**Issue:** The guard is `lanes > 0`, so a single-lane USB4/Thunderbolt peer link (real when lane bonding is off) renders "Host-to-host link at 20 Gb/s over 1 lanes". The display detail in the same file handles 1 separately (`:439-445`). This sentence does not.
**Fix:**
```js
if (rate !== '' && lanes === 1)
    value = _('Host-to-host link at %s over 1 lane').format(rate);
else if (rate !== '' && Number.isInteger(lanes) && lanes > 1)
    value = _('Host-to-host link at %s over %d lanes').format(rate, lanes);
```
Then regenerate the .pot with the exact invocation from CLAUDE.md.

### WR-05: "N USB devices" header and tile Tier 3 count monitors and Thunderbolt routers

**File:** `usbee@bitcreed.us/src/popover.js:402, 536`; `usbee@bitcreed.us/src/tile.js:478-479`; `usbee@bitcreed.us/src/device-store.js:312-318`
**Issue:** The header count is `devices.length` over the gated list, and the header renders it as `_('%d USB devices')`. Tier 3 counts every non-empty entry as "N devices" under the title "USB". Since Phase 7 the list also holds `display`, `thunderbolt_device` and `thunderbolt_peer` entries. That includes a monitor on the laptop's own HDMI port, which usbeehive publishes as an external connector (`usbeehive src/display.rs:178`) and which has nothing to do with USB. The header therefore claims USB devices that are not USB devices.
**Fix:** count USB-side categories only (`usb_device`, `hub`, plus whatever `typec_port` rule held before) for the "USB devices" number. Alternatively, change the msgid to a neutral "%d devices" and keep the list count. Do the same in `deriveTileText` Tier 3.

## Info

### IN-01: `store.moveIds` in the coalescer's `onMove` is always a no-op

**File:** `usbee@bitcreed.us/src/dbus-client.js:180-183`
**Issue:** A pair completes in two orders, and neither lets the store move:
- Removed first: the move runs from `_toastAdded`, after the refetch, so the store no longer holds `from`. `moveIdsIn` finds no moving entry and returns null (`store-mutations.js:133-134`).
- Added first: the store holds both ids, so `to` is fixed and the move is blocked.

`onEntriesRemoved` has also already destroyed the removed id's notifications (`dbus-client.js:787-791`). Only the verdict-mute move in `Notifier.onDevicesReconnected` has an effect. The comment "moves per-id state" overstates what happens.
**Fix:** drop the `this._store.moveIds` call and say in the comment that only the mutes move.

### IN-02: A live Ethernet link without a speed shows nothing about its link

**File:** `usbee@bitcreed.us/src/popover.js:1197-1225`
**Issue:** With `carrier: true` and `operstate: 'up'` but no `speed_mbps` (some USB NICs report an unknown speed), `value` stays null and no "Ethernet" row renders. `network.carrier`, `operstate` and `duplex` are in `DEDICATED_KEYS`, so the property loop hides them too. The adapter's known link state is lost.
**Fix:** fall back to `formatValueForKey('network.operstate', 'up')` (or a "Link up" msgid) when the link is up and the speed is unknown.

### IN-03: Unused row-part fields and a Thunderbolt predicate defined four times

**File:** `usbee@bitcreed.us/src/entry-kinds.js:270, 384-385`; `usbee@bitcreed.us/src/link-verdict.js:515-518`; `usbee@bitcreed.us/src/popover.js:1486-1487`
**Issue:** No caller reads `networkRowParts().ifname`, `thunderboltRowParts().hostMaxMbps` or `.xdomain`; those keys render through the property loop. The "is Thunderbolt" test exists as `THUNDERBOLT_CATEGORIES` (entry-kinds), `isThunderbolt` (link-verdict, not exported), an inline check in `popover.js` and a `CATEGORY_ICON` lookup. `lookup(byId, id)` is also duplicated between entry-kinds.js and link-verdict.js.
**Fix:** drop the unused fields, or document them as reserved. Export one `isThunderbolt` from link-verdict.js and reuse it.

### IN-04: The Thunderbolt "Through:" caption is not covered by the row fingerprint

**File:** `usbee@bitcreed.us/src/popover.js:852, 1488-1490`
**Issue:** The fingerprint records the anchor id, not the anchor's headline. If the port's or router's headline changes while the Thunderbolt row is unchanged, the in-place path leaves a stale "Through: …" caption.
**Fix:** fingerprint `anchorHeadline: headlineResolver(ctx)(ctx.anchors.get(device.id))` instead of, or as well as, the id.

### IN-05: Already-defended-elsewhere: `displayRowParts` re-checks `drm`

**File:** `usbee@bitcreed.us/src/entry-kinds.js:335, 344-346`
**Category:** necessity
**Issue:** The only caller is `buildDisplayBlock` (`popover.js:1267`). It always passes an entry from `gatedSnapshot()` (`popover.js:259-261`), which `gateEntries()` already stripped of the `live_*` keys with the same `kinds` object. The "hand-built entry" the comment guards against has no call site. The check is in-process, not at a trust boundary.
**Fix:** keep it as a cheap invariant if wanted, or remove it and say in the doc comment that the input must be gated.

### IN-06: Impossible-state guard: `kindFlags` wraps `hasFeature` in try/catch

**File:** `usbee@bitcreed.us/src/entry-kinds.js:118-124`
**Category:** necessity
**Issue:** Both callers pass `name => store.hasFeature(name)` (`popover.js:260`, `device-store.js:467`). `hasFeature` is `this._features.has(name)` on a Set that `setFeatures` always builds (`device-store.js:398-399, 428-430`), so it cannot throw. Rests on judgment: the function is exported, and a future caller could pass something else.
**Fix:** optional. Drop the try/catch and keep the `typeof hasFeature === 'function'` check.

### IN-07: A bare `'%s %s'` msgid gives translators no context

**File:** `usbee@bitcreed.us/src/popover.js:1203`
**Issue:** `_('%s %s')` (rate plus duplex) has a translator comment, but any other future use of the same bare msgid in the .pot will be merged into this one with conflicting meanings.
**Fix:** use a self-describing msgid, e.g. `_('%s, %s')` with a clear comment, or compose with a dedicated pattern such as `'%s (%s)'`, as the Connector row does.

---

_Reviewed: 2026-12-09T03:36:42Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
