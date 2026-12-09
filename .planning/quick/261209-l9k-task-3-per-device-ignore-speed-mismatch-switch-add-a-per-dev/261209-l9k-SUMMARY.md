---
phase: 261209-l9k
plan: 01
quick_id: 261209-l9k
subsystem: rate-ignores / tile / popover / notifier / prefs
tags: [ui, data_rate, gsettings, popover, notifications]
status: complete
requires: [261209-l9i, 261209-l9j]
provides:
  - "GSettings key data-rate-ignores a(ss) (key, display name)"
  - "src/rate-ignores.js (zero-import): rateIgnoreIdentity, rateIgnoreKey, rateIgnoreKeyHasSerial, rateIgnoreEntries, rateIgnoreKeySet, withRateIgnore, withoutRateIgnore, markDataRateIgnored, isDataRateIgnored, isRateIgnoredVerdict"
  - "rateCaptionStyleClass(link, ignored) and showsRateIgnoreSwitch(device) in src/link-verdict.js"
  - "DeviceStore.setRateIgnores(keys) / rateIgnoreKeys"
  - "Notifier.dismissIgnoredRateNotifications()"
affects: [261209-l9l]
tech-stack:
  added: []
  patterns: ["per-pass marker (dataRateIgnored) on shallow copies, never stored", "coalesced registry-tracked idle for an in-process GSettings write"]
key-files:
  created:
    - usbee@bitcreed.us/src/rate-ignores.js
    - tests/rate-ignores.test.js
  modified:
    - usbee@bitcreed.us/schemas/org.gnome.shell.extensions.usbee.gschema.xml
    - usbee@bitcreed.us/src/tile-policy.js
    - usbee@bitcreed.us/src/link-verdict.js
    - usbee@bitcreed.us/src/device-store.js
    - usbee@bitcreed.us/src/wire-unpack.js
    - usbee@bitcreed.us/src/popover.js
    - usbee@bitcreed.us/src/dbus-client.js
    - usbee@bitcreed.us/src/notifier.js
    - usbee@bitcreed.us/extension.js
    - usbee@bitcreed.us/prefs.js
    - usbee@bitcreed.us/stylesheet.css
    - .github/workflows/ci.yml
    - tests/device-readers.test.js
    - tests/shell-text.test.js
    - tests/link-verdict.test.js
    - tests/wire-unpack.test.js
    - tests/forward-compat.test.js
    - tests/dbus-client.test.js
    - tests/daemon-status.test.js
decisions:
  - "D-01 (inferred): key is lowercase lsusb vvvv:pppp plus :serial when present; usb_device and hub only"
  - "D-02 (inferred): an ignored data_rate counts as nominal everywhere it makes an issue; all its popover color dropped, text kept"
  - "D-03 (inferred): ignore state travels as a per-pass dataRateIgnored marker on shallow copies"
  - "D-04 (inferred): extension.js is the one settings-to-store owner, applying in a coalesced idle"
  - "D-05 (inferred): switch is the last panel item, USBeeSwitchMenuItem, separate subtitle item for serial-less devices"
  - "D-06 (inferred): ignores listed in the existing Notifications prefs group after the mutes"
  - "D-07 (inferred): no data_rate notification for an ignored key; live one dismissed on ignore; no mute migration"
  - "D-08 (inferred): new zero-import module src/rate-ignores.js"
  - "D-09 (inferred): an ignored degraded hub/built-in leaves the list when its filter hides it"
  - "D-10 (inferred): l9j's isIgnored option replaced by a direct isDataRateIgnored check in the predicate"
metrics:
  duration: 12m
  completed: 2026-12-09
actuals:
  tokens: 27000
  tasks: 3
  commits: 3
commits: 3
plan_head_before: 0a2fcbde52f1638e40656dc58958e07e3774c51b
plan_head_after: d1da51222a3c9646752afb4275cfef2ed35fe064
---

# Quick Task 261209-l9k: per-device "Ignore speed mismatch" switch Summary

A device whose link runs below its capability (or degraded) now has an "Ignore speed mismatch on this device" switch at the bottom of its expanded panel. It is backed by the new GSettings key `data-rate-ignores` (`a(ss)`), keyed by USB identity. For an ignored device, the data_rate verdict counts as nominal for the tile (Tier 0 and the l9j hint) and for the popover's issue marking. Its rate captions are uncolored and it raises no data_rate notification. Preferences lists ignored devices under Notifications, and each one can be removed there.

## Commits

| Task | Commit | Message |
|------|--------|---------|
| 1 (tracer) | d674f64 | feat(quick-261209-l9k): add the data-rate ignore list and keep ignored devices out of the tile |
| 2 | 4954402 | feat(quick-261209-l9k): add the per-device ignore switch and leave ignored rates uncolored |
| 3 | d1da512 | feat(quick-261209-l9k): keep ignored devices out of data-rate notifications and list them in preferences |

## Test results (`rtk bypass gjs -m`, every suite exits 0, 0 FAIL lines)

| Suite | Step-0 base ok @0a2fcbd | Final ok | FAIL |
|-------|-------------------------|----------|------|
| charging-policy | 214 | 214 | 0 |
| daemon-status | 160 | 161 | 0 |
| dbus-client | 275 | 279 | 0 |
| device-readers | 127 | 131 | 0 |
| entry-kinds | 349 | 349 | 0 |
| forward-compat | 254 | 289 | 0 |
| interface-sweep | 54 | 56 | 0 |
| link-verdict | 332 | 364 | 0 |
| notify-policy | 166 | 166 | 0 |
| property-policy | 247 | 247 | 0 |
| rate-ignores (new) | n/a | 74 | 0 |
| renumber-coalescer | 38 | 38 | 0 |
| service-probe | 88 | 88 | 0 |
| shell-text | 75 | 94 | 0 |
| store-mutations | 48 | 48 | 0 |
| verdict-mutes | 63 | 63 | 0 |
| wire-unpack | 46 | 53 | 0 |
| **Total** | **2536 (16 suites)** | **2714 (17 suites)** | **0** |

Gates:
- `glib-compile-schemas --strict --dry-run` exits 0.
- `node --check` passes on every edited module.
- The schema key is declared once (1).
- rate-ignores.js has 0 import lines.
- The switch label appears in popover.js once (1).
- notifier.js reads the key live in 2 places.
- extension.js has `changed::data-rate-ignores` 2 times (connect plus comment) and prefs.js 2 times.
- notify-policy.js, verdict-mutes.test.js, tile.js, metadata.json and po/ are untouched.

TDD evidence: each task's new checks were run against the previous sources first and failed. Task 1 failed to load (module absent) and had 3, 6 and 4 FAIL lines in other suites. Task 2 had 1, 1 and 15 FAIL lines plus a missing export. Task 3 had 3 and 11. All of them passed after the change.

## Handoff for 261209-l9l

- **The hint predicate** is `isActionableBelowCapability(device)` in `usbee@bitcreed.us/src/link-verdict.js`, directly after `hasLinkIssue` and `showsRateIgnoreSwitch`. D-10 removed l9j's `{isIgnored}` options parameter from it, from `countActionableBelowCapability(devices)` and from `deriveTileText(devices)`. The ignore is now a direct `if (isDataRateIgnored(device)) return false;` and it is the predicate's last check. Add the `bandwidth_sensitive === false` exclusion just before it. l9j's tests that pinned the `isIgnored` hook were retargeted to the marker: link-verdict.test.js ("The ignore marker" lines in the isActionableBelowCapability block) and shell-text.test.js.
- **The caption-color helper** is `rateCaptionStyleClass(link, ignored)` in `src/link-verdict.js`, right after `verdictStyleClass`. Its contract:
  - it returns `''` when `ignored === true`, otherwise `verdictStyleClass(link?.verdict)`;
  - it is total: a null or undefined link gives `''`;
  - it only selects among verdictStyleClass's literal class names.
  - Both popover caption sites call it as `rateCaptionStyleClass(link, ignored)`: `applyRowHeader` for the collapsed row and `buildLinkBlock` for the Link value. A forward-compat guard requires at least 2 such calls, and two "shared helper" guards pin its use and import.
  - In `applyRowHeader`, the amber fallback (`else if (link.isWarning)` → `usbee-detail-warning`) is wrapped in `if (!ignored) { ... }` with its inner lines unchanged, so the "exclusive" regex still matches.
- **The other ignore checks:**
  - tile Tier 0: `src/tile-policy.js` `deriveChargingTier` (`hasWarning(d, 'data_rate') && !isDataRateIgnored(d)`);
  - `hasLinkIssue`: `src/link-verdict.js`;
  - `hasIssue`: `src/device-store.js`, via `hasWarningVerdict(device, skipFamily)`.
- **The marker** is set only in `DeviceStore.tileText` (`markDataRateIgnored(gateEntries(this._devices, ...), this._rateIgnores)`) and in popover.js `gatedSnapshot` (`markDataRateIgnored(gateEntries(store.devices, kinds), store.rateIgnoreKeys)`).
- **GSettings:** schema `org.gnome.shell.extensions.usbee`, key `data-rate-ignores`, type `a(ss)`, default `[]`. Each pair is `[key, display name]`. The key is `vvvv:pppp:serial`, or `vvvv:pppp` without a serial.
- **New msgids for the .pot regeneration** (l9l owns it):
  - popover.js: `Ignore speed mismatch on this device` and `No serial number, so this applies to every identical device`;
  - prefs.js: `Speed mismatch ignored`, `Speed mismatch ignored on every identical device`, `Stop ignoring this device`, and the reworded empty hint `Mute a warning from its notification, or ignore a speed mismatch in a device's details, to see it here`. The old msgid `Mute a port or device from a notification to see it here` is gone.
- **Suggested CHANGELOG line:**

  ```
  ### Added
  - A device running below its capability now has an "Ignore speed mismatch on this device" switch in its details. An ignored device no longer turns the tile into "Slow USB link" or counts toward "slower than it can go", no longer gets an issue border or a colored rate in the popover, and raises no data-rate notification. Ignored devices are listed under Notifications in Preferences, where they can be removed. A device without a serial number is ignored together with every identical device.
  ```

## Decisions (all inferred, flagged for audit)

- **D-01:** the key is formatUsbId's lowercase `vvvv:pppp`, plus `:serial` when there is one.
  - The serial is trimmed. A blank, non-string or over-255-character serial counts as absent.
  - Only `usb_device` and `hub` entries get a key.
  - A test pins that the key starts with `formatUsbId`'s output.
- **D-02:** an ignored data_rate verdict is nominal everywhere it would make something an issue: Tier 0, the hint, the border, the sort, the header count and the visibility escape hatches. All its popover color is dropped. The text stays. Other verdict families are untouched.
- **D-03:** the ignore state travels as a per-pass `dataRateIgnored: true` marker on shallow copies, read through `isDataRateIgnored`. `DeviceStore._devices` stays wire-pure, and a test pins this.
- **D-04:** extension.js seeds the store at enable and re-applies the key on `changed::data-rate-ignores` in a coalesced `GLib.idle_add` that is registered with the SignalRegistry and unregistered in its own callback. `setRateIgnores` emits only on a real change.
- **D-05:** the switch is the last panel item and is a `USBeeSwitchMenuItem`, with two idempotent write entry points. It attaches no settings listener. A device without a serial gets a separate non-reactive caption item.
- **D-06:** ignores are listed after the verdict mutes in the "Notifications" group. The empty row appears only when both lists are empty.
- **D-07:** there is no data_rate notification for an ignored key, read live. `dismissIgnoredRateNotifications()` runs after each apply. Un-ignoring re-raises nothing.
- **D-08:** this is a new zero-import module rather than an addition to notify-policy.js.
- **D-09:** see below.
- **D-10:** the l9j `isIgnored` callback was replaced by a direct marker check, so no dead default is left (details above).

## D-09 consequence (accepted)

With "Show USB hubs" off, a hub that was listed only because of a degraded data_rate (the issue escape hatch) leaves the list once it is ignored, because it is no longer an issue. The same happens to built-in devices with "Hide built-in devices" on. The way to undo it is in Preferences → Notifications.

## Follow-up (not done, deliberately)

Existing `verdict-mutes` entries are still keyed by topological entry id and were not migrated to identity keys. A later task could offer that migration.

## Deviations from Plan

1. **[Rule 3 - Blocking] tests/daemon-status.test.js was edited.** It is not in `files_modified`. Two import allowlists in it, one for the dbus-client.js C4 imports and one for the prefs.js C5 src imports, would have failed once those files imported the zero-import `rate-ignores.js`. I added the module to both lists and added a "rate-ignores.js imports nothing" check. Commit d1da512.
2. **[D-10 choice] l9j's tests were retargeted.** Because the `{isIgnored}` option was removed, l9j's 11 hook checks in link-verdict.test.js and 2 in shell-text.test.js became marker checks. The link-verdict ok count dropped to 329 after Task 1 and rose to 364 after Task 2.
3. **Small comment-only edits outside the listed lines:** the header import notes in link-verdict.js, tile-policy.js and dbus-client.js, and in link-verdict.test.js and device-readers.test.js, now name rate-ignores.js.
4. **Commit trailer:** the commits carry `Co-Authored-By: Claude Opus 5.5`, which is the model that actually ran this. The orchestrator's prompt asked for "Sonnet 5.5"; I followed the session's attribution instruction instead.
5. **Commit ledger:** none was written to the git dir. The base 0a2fcbd is recorded above, and `commits: 3` was measured with `git rev-list --count 0a2fcbd..HEAD`.
6. **The preferences window was not opened.** The plan allows a mid-session `gnome-extensions prefs` check, but it puts a window on the user's live desktop, so I skipped it.

## Pending human UAT (needs a Shell restart / re-login)

No pack, no install and no Shell restart were done.
1. A below_capability or degraded device shows the switch at the bottom of its expanded panel. Clicking it keeps Quick Settings open and the panel expanded, and the rate caption loses its color.
2. A device without a serial shows the caption under the switch.
3. A degraded device's "Slow USB link" tile clears when the device is ignored and comes back when it is un-ignored.
4. The ignored device appears in Preferences under Notifications. Its trash button restores the warning state live.
5. With "Show USB hubs" off, an ignored degraded hub leaves the list (D-09).
6. The switch label fits, or ellipsizes acceptably, at the default menu width.

## Self-Check: PASSED

- src/rate-ignores.js and tests/rate-ignores.test.js exist.
- d674f64, 4954402 and d1da512 are ancestors of HEAD.
- `git status --short` was clean before this SUMMARY was written. The SUMMARY itself is uncommitted, as instructed.
