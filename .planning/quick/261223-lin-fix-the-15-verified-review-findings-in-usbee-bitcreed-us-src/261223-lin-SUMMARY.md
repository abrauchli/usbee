---
phase: 261223-lin
plan: 01
quick_id: 261223-lin
status: complete
completed: 2026-12-23
subsystem: popover, tile, empty states, install probe
tags: [gjs, accessibility, keyboard, popover, i18n]
requires: ["261223-lim"]
provides:
  - "idMoves(previousIds, ids) in src/notify-policy.js, the one id-move rule"
  - "rowAccessibleName() and two-decimal formatAmps() in src/device-store.js"
  - "buildStateItem() in src/empty-state.js, the scaffold of the five daemon states"
  - "USBeeToggle.destroy(), which ends the rows section and the menu"
key-files:
  created: []
  modified:
    - usbee@bitcreed.us/src/popover.js
    - usbee@bitcreed.us/src/tile.js
    - usbee@bitcreed.us/src/empty-state.js
    - usbee@bitcreed.us/src/device-store.js
    - usbee@bitcreed.us/src/link-verdict.js
    - usbee@bitcreed.us/src/notify-policy.js
    - usbee@bitcreed.us/src/notifier.js
    - usbee@bitcreed.us/src/store-mutations.js
    - usbee@bitcreed.us/src/service-probe.js
    - usbee@bitcreed.us/src/dbus-client.js
    - usbee@bitcreed.us/src/property-policy.js
    - usbee@bitcreed.us/stylesheet.css
    - po/usbee@bitcreed.us.pot
    - CHANGELOG.md
decisions:
  - "Only a yes from systemd is remembered; a remembered no would hide a unit file the user has just installed"
  - "Notifications take entry names from resolveHeadline too (inferred, beyond the plan)"
actuals:
  tokens: 29600
  tasks: 3
  commits: 5
plan_head_before: a42aa376bac751950c12b138a1fd32d5717e314d
plan_head_after: 37e7e5a29eb0be605521cb769ebb4a226db16fae
---

# Quick task 261223-lin: 15 review findings in src/ Summary

All 15 findings are fixed: the device list works by keyboard and screen reader, sourced power and exact PD currents show, a screen lock no longer leaks the popover, and an outdated USBee points to its GitHub release.

## Commits

| Commit | Content |
|--------|---------|
| 3118229 | Task 1: F5, F10, F11 (topology), F15, F3 (text) |
| d2f5350 | Task 2: F3 (row), F4, F6, F7, F8, F11 (popover), F12, F13, F14 |
| 1d1bcf3 | Task 3: F1, F2, F9, translation template |
| ec8954d | Deviation: entry names in notifications |
| 37e7e5a | Changelog, with the entries 261223-lio lacked |

## Findings

| ID | Result |
|----|--------|
| F1 | Fixed. The too-new state shows `<metadata url>/releases/latest` as selectable text. The packed README it also named was already gone (261223-lim) |
| F2 | Fixed. One `buildStateItem(title, ...children)` |
| F3 | Fixed. Warning icon before the chevron, accessible name from `rowAccessibleName()` |
| F4 | Fixed. A repaint gives the focus to the new switch, else to the row |
| F5 | Fixed. 3250 mA reads 3.25 A |
| F6 | Fixed. "Powering" row |
| F7 | Fixed. `destroy()` ends the rows section, the menu, then the toggle |
| F8 | Fixed. `key-focus-in` scrolls the list unless the item is hovered |
| F9 | Fixed. A second click restarts the feedback timer |
| F10 | Fixed. `idMoves()` |
| F11 | Fixed. `resolveHeadline()` in the topology info, `headlineResolver` and the Thunderbolt root |
| F12 | Fixed. The popover takes tile.js's `Gio.Settings` |
| F13 | Fixed. `toggled` is the only write path; comments name the `gresource` command |
| F14 | Fixed. Dead pills and their msgids removed |
| F15 | Fixed. `_systemdSawUnit` outlives the 30 s cache |

## Deviations from Plan

**1. [Rule 1 - Bug] Notifications named an entry differently from its row**
- **Found during:** Task 2, while following F11 to its other callers
- **Issue:** `DBusClient._headlineOf` returned the raw headline, so a notification title and its "Limited by the hub" sentence had the same mismatch as F11
- **Fix:** it uses `resolveHeadline()` for a stored entry. dbus-client.js now imports link-verdict.js, which imports zero-import modules only; the import guard in tests/daemon-status.test.js covers that
- **Commit:** ec8954d

**2. [Rule 1 - Docs] False comment about `_setOpenedSubMenu` in tile.js**
- It said the Quick Settings menu has no such method. Shell 50's has one, so the comment now speaks of PopupMenuSection only (d2f5350).

**3. Changelog:** entries for these fixes and for 261223-lio, as the launching agent asked.

## Verification

- The behavior cases and the new guards were seen failing first, then passing. `idMoves` and `rowAccessibleName` failed as missing exports, not case by case.
- All 19 suites pass in one run.
- The template equals a fresh xgettext run except for its date. Msgids added: "has an issue" and the release hint. Removed: the Extensions-app hint, "USB 2", "USB 3".
- The Shell 50 source was read for the switch, submenu, menu teardown and scroll behavior. Statements about Shell 46 rest on the plan's facts; its source is not on this machine.

## Not verified: needs a login with the new version

popover.js, tile.js and empty-state.js run only inside the Shell, so only source guards and syntax checks cover them:

- Press Down past the last visible row: the list follows.
- Expand a slow device, move to the ignore switch, press Space: the focus stays on it.
- A flagged collapsed row shows the warning icon, with the chevron at the right edge.
- Lock and unlock once: no USBee errors in the journal.

Possible gap to watch: pressing Right on a collapsed row opens it and focuses the switch at once, while the panel is still growing, so the list may scroll short of the switch in that one case.

## Self-Check: PASSED
