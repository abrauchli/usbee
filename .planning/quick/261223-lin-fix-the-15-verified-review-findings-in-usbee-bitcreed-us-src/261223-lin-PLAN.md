---
phase: 261223-lin
plan: 01
type: execute
wave: 2
quick_id: 261223-lin
slug: fix-the-15-verified-review-findings-in-usbee-bitcreed-us-src
date: 2026-12-23
status: planned
batch_mode: quick-batch
# By its findings file, 261223-lim edits service-probe.js, device-store.js,
# property-policy.js, stylesheet.css and buildPropertyRow's signature in
# popover.js, deletes usbee@bitcreed.us/README.md and adds
# tests/notifier.test.js, which Task 1 runs. So it lands first.
depends_on: ["261223-lim"]
files_modified:
  - usbee@bitcreed.us/src/device-store.js
  - usbee@bitcreed.us/src/empty-state.js
  - usbee@bitcreed.us/src/link-verdict.js
  - usbee@bitcreed.us/src/notifier.js
  - usbee@bitcreed.us/src/notify-policy.js
  - usbee@bitcreed.us/src/popover.js
  - usbee@bitcreed.us/src/property-policy.js
  - usbee@bitcreed.us/src/service-probe.js
  - usbee@bitcreed.us/src/store-mutations.js
  - usbee@bitcreed.us/src/tile.js
  - usbee@bitcreed.us/stylesheet.css
  - po/usbee@bitcreed.us.pot
  - tests/daemon-status.test.js
  - tests/forward-compat.test.js
  - tests/link-verdict.test.js
  - tests/service-probe.test.js
  - tests/shell-text.test.js
  - tests/verdict-mutes.test.js
autonomous: true
must_haves:
  truths:
    - "The too-new state tells the user to install the latest release from USBee's GitHub page and to log out and back in, and shows <metadata url>/releases/latest as selectable text. It never mentions the Extensions app and offers no shell command. (F1)"
    - "Every daemon state item comes from one private buildStateItem(title, ...children); the exported builders keep their names and their literal strings. (F2)"
    - "A collapsed row with an issue shows a warning icon before the chevron, and its accessible name reads headline, rate and 'has an issue'. A row with neither rate nor issue has no explicit accessible name. Both follow an in-place repaint. (F3)"
    - "Toggling 'Ignore speed mismatch' with Space leaves the keyboard focus on the new switch; any other repaint of an open row that held the focus puts it on the switch if it still exists and had it, else on the row. (F4)"
    - "3250 mA renders '3.25 A', 2250 mA '2.25 A', 1500 mA '1.5 A' and 3000 mA '3 A', in the contract row, the PDO rows and the verdict text. (F5)"
    - "A port that sources power shows a 'Powering' row with the wattage in its expanded panel. (F6)"
    - "Destroying the toggle also destroys its rows section and its menu, so a lock/unlock cycle leaves no popover actor and no sessionMode handler behind. (F7)"
    - "Moving the keyboard focus to a device row or to an ignore switch outside the visible part of the list scrolls it into view; pointer hover does not scroll the list. (F8)"
    - "A second click on Copy keeps its checkmark for the full COPY_FEEDBACK_MS. (F9)"
    - "The reconnected id-move map is built in one exported function, idMoves(previousIds, ids), used by the mutes, the notifications and the store. (F10)"
    - "The culprit sentence and the 'Through:' caption name an entry exactly as its own row does (resolveHeadline). (F11)"
    - "popover.js creates no Gio.Settings; tile.js passes its one instance. (F12)"
    - "Comments name the gresource command that shows the Shell's own JavaScript, and each switch has one write path, the 'toggled' signal. (F13)"
    - "The dead 'USB 2' and 'USB 3' pills and their msgids are gone. (F14)"
    - "Once systemd has reported the unit, probeInstallState() keeps saying INSTALLED after the 30 s cache expires, until systemd denies it or invalidateInstallCache() runs; a denial never overrides a unit file stat() finds after the cache expires. (F15)"
    - "po/usbee@bitcreed.us.pot equals a fresh run of the AGENTS.md command except for POT-Creation-Date, and every tests/*.test.js suite passes."
  artifacts:
    - path: usbee@bitcreed.us/src/notify-policy.js
      provides: "The one id-move rule"
      contains: "export function idMoves(previousIds, ids)"
    - path: usbee@bitcreed.us/src/device-store.js
      provides: "formatAmps with two decimals and the row's accessible name"
      contains: "export function rowAccessibleName("
    - path: usbee@bitcreed.us/src/service-probe.js
      provides: "The remembered positive systemd answer"
      contains: "_systemdSawUnit"
    - path: usbee@bitcreed.us/src/empty-state.js
      provides: "The shared state-item scaffold and the release link"
      contains: "function buildStateItem(title, ...children)"
    - path: usbee@bitcreed.us/src/tile.js
      provides: "Menu teardown, the scroll hook and the shared settings"
      contains: "this._rowsSection.destroy()"
  key_links:
    - from: usbee@bitcreed.us/src/tile.js
      to: usbee@bitcreed.us/src/popover.js
      via: "tile.js puts _usbeeScrollTo on the rows section; buildRenderContext hands it to the row and switch builders, which call it on key-focus-in"
      pattern: "_usbeeScrollTo"
    - from: usbee@bitcreed.us/src/tile.js
      to: usbee@bitcreed.us/src/empty-state.js
      via: "populateTooNewState(section, extension.metadata.url) forwards the project URL to buildDaemonTooNewItem"
      pattern: "metadata\\.url"
    - from: usbee@bitcreed.us/src/store-mutations.js
      to: usbee@bitcreed.us/src/notify-policy.js
      via: "moveIdsIn takes its move map from idMoves()"
      pattern: "idMoves\\("
    - from: usbee@bitcreed.us/src/popover.js
      to: usbee@bitcreed.us/src/device-store.js
      via: "applyRowHeader sets row.accessible_name from rowAccessibleName()"
      pattern: "rowAccessibleName\\("
---

<objective>
Fix the 15 review findings in `usbee@bitcreed.us/src` (source: `.planning/review-findings/02.md`): 8 Minor, 7 Nit.

Purpose: keyboard and screen-reader users can use the device list, a port's sourced power and the exact PD current are visible, a screen lock no longer leaks the popover, and the "extension too old" state gives advice that works.
Output: corrected modules with tests, updated source guards, a regenerated translation template.
</objective>

<execution_context>
@~/.claude/gsd-core/workflows/execute-plan.md
@~/.claude/gsd-core/templates/summary.md
</execution_context>

<context>
@AGENTS.md
@.planning/STATE.md
@.planning/review-findings/02.md
@usbee@bitcreed.us/src/popover.js
@usbee@bitcreed.us/src/tile.js
@usbee@bitcreed.us/src/empty-state.js
@usbee@bitcreed.us/src/service-probe.js

## Finding coverage

All 15 were checked against af410fe and all still apply. 261223-lim runs first, so re-check each one against the current code and find every spot by symbol or phrase, not by line number. If one no longer applies, skip it and say why in the SUMMARY.

| ID | Finding | Severity | Task |
|----|---------|----------|------|
| F1 | 'Update from the Extensions app' cannot be followed | Minor | 3 |
| F2 | Five empty-state builders repeat one scaffold | Minor | 3 |
| F3 | Collapsed row signals an issue only by an amber edge | Minor | 1 (text), 2 (row) |
| F4 | Repaint drops the keyboard focus | Minor | 2 |
| F5 | 3.25 A rounds to 3.3 A | Minor | 1 |
| F6 | Sourced power is never shown | Minor | 2 |
| F7 | Menu and rows section are never destroyed | Minor | 2 |
| F8 | Focus walks outside the visible list | Minor | 2 |
| F9 | Second Copy click loses its checkmark early | Nit | 3 |
| F10 | Id-move map built twice | Nit | 1 |
| F11 | Hub named differently from its own row | Nit | 1 (topology), 2 (popover) |
| F12 | getSettings() on every repaint | Nit | 2 |
| F13 | 'Shell JavaScript cannot be read here' and the duplicate write path | Nit | 2 |
| F14 | 'USB 2' / 'USB 3' pills can never render | Nit | 2 |
| F15 | The systemd answer expires after 30 s | Nit | 1 |

F1 also names `usbee@bitcreed.us/README.md`. 261223-lim deletes that file; if it is still there, replace its extensions.gnome.org advice with the GitHub release, otherwise there is nothing to do.

## Facts checked in the Shell sources (46.0 and 50.1)

Read them again with `gresource extract /usr/lib/gnome-shell/libshell-18.so /org/gnome/shell/ui/popupMenu.js` (18 is Shell 50; the number follows the release). Same command for `ui/quickSettings.js` and `misc/animationUtils.js`.

- `PopupSwitchMenuItem.toggle()` emits `toggled` on both: 46 emits it in `toggle()`, 50 through the switch's `notify::state`. One write path is enough. `setToggleState()` emits on 50 and not on 46, so the `syncing` latch in buildOptionsSection stays.
- `PopupSubMenuMenuItem` children are ornament icon, icon, label, an expander `St.Bin` with `x_expand: true`, then `_triangleBin`. The expander already pushes everything after it to the right edge.
- Hovering an item sets `active`, which grabs the key focus. So `key-focus-in` also fires for the pointer; `item.hover` is true in that case.
- `ensureActorVisibleInScrollView(scrollView, actor)` is exported by `resource:///org/gnome/shell/misc/animationUtils.js` on both.
- `QuickSettingsItem` creates its menu but never destroys it, and `QuickSettingsMenu._completeAddItem` puts `item.menu.actor` in a separate overlay.
- `PopupMenuBase.destroy()` closes, removes all items, destroys the actor and disconnects its `Main.sessionMode` handler.

usbeehive publishes `power.sourcing_mw` only while the port sources power, with the source token `negotiated`.

<!-- planner-discipline-allow: _usbeeOnActivate -->
</context>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Values, names, id moves and the install probe (F5, F10, F11, F15, text of F3)</name>
  <files>usbee@bitcreed.us/src/device-store.js, usbee@bitcreed.us/src/link-verdict.js, usbee@bitcreed.us/src/notify-policy.js, usbee@bitcreed.us/src/notifier.js, usbee@bitcreed.us/src/store-mutations.js, usbee@bitcreed.us/src/service-probe.js, tests/shell-text.test.js, tests/link-verdict.test.js, tests/verdict-mutes.test.js, tests/service-probe.test.js</files>
  <read_first>
    - tests/shell-text.test.js (importWithShellStub, the popoverHeaderText block), tests/link-verdict.test.js (the deriveTopologyInfo block), tests/service-probe.test.js (header note on the D-Bus surface)
    - resolveHeadline and deriveTopologyInfo in link-verdict.js; withMovedVerdictMuteIds in notify-policy.js; onDevicesReconnected in notifier.js; moveIdsIn in store-mutations.js
  </read_first>
  <behavior>
    - formatAmps: 3250 gives '3.25 A', 2250 '2.25 A', 1500 '1.5 A', 3000 '3 A', 0 '0 A'; NaN and -1 give the em dash.
    - rowAccessibleName('Disk', '480 Mb/s', true) gives 'Disk, 480 Mb/s, has an issue'; with no issue 'Disk, 480 Mb/s'; with an empty rate and an issue 'Disk, has an issue'; with neither null.
    - deriveTopologyInfo: an anchor with headline 'Genesys Logic, Inc. Hub', identity.vendor 'Genesys Logic, Inc.', product_db 'GL3523 Hub' and no product gives viaHeadline 'Genesys Logic, Inc. GL3523 Hub'. A stored anchor whose headline is not a string gives its id, as its own row does (the existing check expects null; change it). An anchor that is not stored still gives null.
    - idMoves: pairs up both arrays; skips non-strings, empty ids and equal ids; the first move of an id wins; non-arrays give an empty Map.
    - probeInstallState, with no unit file on any search path: after systemd answered yes it is INSTALLED both at once and 31 s later. After a following no it is not INSTALLED. After that no, with a unit file now on a search path and the cache expired, it is INSTALLED again. After a yes and invalidateInstallCache() it is not INSTALLED. "Could not ask" changes nothing.
  </behavior>
  <action>
Write the behavior cases first and see them fail, then fix.

F5, device-store.js formatAmps: print the amps as a Number rounded with toFixed(2), so trailing zeros drop, followed by ' A'. Keep the em-dash guard. Update the JSDoc and say why two decimals: 3.25 A and 2.25 A are standard PD currents. formatVolts and formatWatts stay.

F3 text, device-store.js: add and export rowAccessibleName(headline, rateText, issue) beside popoverHeaderText. It joins the non-empty parts with ', ' and returns null when there is neither a rate nor an issue. The issue part is the new msgid 'has an issue', with a Translators comment that a screen reader speaks it after the device name and link speed.

F11, link-verdict.js deriveTopologyInfo: viaHeadline becomes resolveHeadline(anchor) for a stored anchor and null otherwise. Update its JSDoc: it is the title the anchor's own row carries.

F10, notify-policy.js: move the map-building loop of withMovedVerdictMuteIds into an exported idMoves(previousIds, ids) that returns the Map, and call it there, in Notifier.onDevicesReconnected and in store-mutations.js moveIdsIn (keep moveIdsIn's own guard for a non-array devices list; its old-to-new conflict handling stays). notify-policy.js must keep zero imports. Update the header of store-mutations.js, which says it imports only wire-unpack.js, and the moveIdsIn comment about the rule being the same in three places.

F15, service-probe.js: add a module variable _systemdSawUnit, false at start. Pull the D-Bus call and its error handling out of refreshInstallStateAsync into a private function that reports true, false or null (could not ask), and make it the default of a second parameter, for tests only, like the `call` parameter of startDaemonUnit. A true or false answer sets _systemdSawUnit; null leaves it alone and settles with probeInstallState() as today. probeInstallState passes `_systemdSawUnit || unitFileExists()` to classifyInstall. invalidateInstallCache clears the variable. Comment why only a yes is remembered: a remembered no would hide a unit the user has just installed. Keep the import contract and the onSettled(state) contract that prefs.js uses. If 261223-lim restructured this function, fit the change into its shape.

The service-probe test must not depend on whether usbeehive is installed on the machine: take all entries out of the exported UNIT_SEARCH_PATHS array for the block and put them back after it, use any existing file such as the test's own path as "a unit file", and replace GLib.get_monotonic_time with a controllable clock for the block, then restore it. This technique was tried under gjs and works. Correct the test file's header note, which says refreshInstallStateAsync is not exercised.
  </action>
  <verify>
    <automated>gjs -m tests/shell-text.test.js && gjs -m tests/link-verdict.test.js && gjs -m tests/verdict-mutes.test.js && gjs -m tests/store-mutations.test.js && gjs -m tests/notify-policy.test.js && gjs -m tests/service-probe.test.js && gjs -m tests/daemon-status.test.js && for t in tests/notifier.test.js; do test ! -f "$t" || gjs -m "$t" || exit 1; done</automated>
    <automated>grep -c 'idMoves(' usbee@bitcreed.us/src/notifier.js # [HEAD=0 EXPECT>=1 @af410fe]</automated>
    <automated>grep -c 'idMoves(' usbee@bitcreed.us/src/store-mutations.js # [HEAD=0 EXPECT>=1 @af410fe]</automated>
  </verify>
  <done>Every behavior case passes and was seen failing first; the id-move guards exist in one place; notify-policy.js still imports nothing and service-probe.js only gi:// modules.</done>
</task>

<task type="auto">
  <name>Task 2: The device list: focus, issue mark, sourced power, teardown and dead code (F3, F4, F6, F7, F8, F11, F12, F13, F14)</name>
  <files>usbee@bitcreed.us/src/popover.js, usbee@bitcreed.us/src/tile.js, usbee@bitcreed.us/src/property-policy.js, usbee@bitcreed.us/stylesheet.css, tests/forward-compat.test.js</files>
  <read_first>
    - popover.js: buildRenderContext, headlineResolver, populateDeviceRows, updateDeviceRowsInPlace, USBeeSwitchMenuItem, buildOptionsSection, buildDeviceRow, applyRowHeader, populateDeviceRowMenu, buildRateIgnoreSwitch, buildTopologyCaptions, buildTransportPillStrip
    - tile.js: the constructor and _rebuildPopover
    - tests/forward-compat.test.js: the guards on these functions (between() slices them)
    - The Shell sources through the gresource command in the context above
  </read_first>
  <action>
F12. populateDeviceRows and updateDeviceRowsInPlace take `settings` as their third parameter instead of the extension and no longer create one; pass it through every internal delegation (the in-place function calls populateDeviceRows three times). Update the JSDoc. In tile.js create this._settings, with its comment, before the store 'changed' handler is connected and pass it from all three call sites. extension.js keeps its own instance.

F8. In tile.js import ensureActorVisibleInScrollView from the Shell's misc/animationUtils.js and, once this._rowsScroll exists, set this._rowsSection._usbeeScrollTo to a function that calls it with the scroll view and the given item, next to _usbeeForgetSubMenu. Hand it to the builders through buildRenderContext as ctx.scrollTo (both callers have the section). Add one small helper in popover.js that connects an item's 'key-focus-in' and calls scrollTo unless item.hover is true, with a comment: hovering also moves the key focus, and scrolling then would fight the wheel. Take scrollTo out of ctx before the closure so the row does not keep an old snapshot alive. Call the helper in buildDeviceRow for the row and in buildRateIgnoreSwitch for the switch; both render paths build through these, so inserted rows get it too. Do not add scrollTo to the row fingerprint. Correct the tile.js comment that says rows take no focus.

F7. Give USBeeToggle a destroy() that calls this._rowsSection.destroy(), this.menu.destroy(), then super.destroy(), in this order. Comment why: the Shell keeps the menu actor in its own overlay, and the rows section hangs off the scroll view, so neither goes with the toggle. extension.js already disposes the registry first and calls item.destroy(); it needs no change.

F4. At the start of populateDeviceRowMenu, before the submenu is emptied, read global.stage.get_key_focus() and note whether row.menu.actor contains it (guard null) and whether it is the row's ignore switch. buildRateIgnoreSwitch records its item as row._usbeeIgnoreSwitch; reset that to null right after emptying the submenu. At the end, if the submenu held the focus, call grab_key_focus() on the new switch when the old one had it and a new one exists, else on the row. Do nothing when the focus was elsewhere.

F3. In applyRowHeader, add an St.Icon 'dialog-warning-symbolic' with the Shell's 'popup-menu-icon' class on rows with an issue, removed and rebuilt on each call like the rate label, and set row.accessible_name from Task 1's rowAccessibleName with the row's title, the rate text and the issue flag, before the early return for rows without a rate. Order: icon, rate, chevron, so the rates stay aligned. Give the icon no color rule: it inherits the row's text color, which is readable on both themes. Insert both through one helper that places an actor before _triangleBin, or appends it when there is none. The expander bin already right-aligns them, so drop the x_expand juggling with its _usbeeRateExpanded flag: its undo branch makes the chevron's bin expand, which moves the chevron. Correct the comment that lists the item's children.
In stylesheet.css correct the comment that says every row states the condition in words: a collapsed row shows the warning icon and names the issue to screen readers, and the expanded panel says it in words. Also correct the comment above .usbee-row-warning, which names a struct that no longer exists. The link-verdict rules must stay last. If 261223-lim's light or dark sheet repeats either claim, correct it there too.

F6. In populateDeviceRowMenu, directly before the power-mode and contract rows, add a row labeled with the existing 'Powering' msgid and formatWatts(sourcing_mw / 1000), read from the trustedPower result already in that function, when the value is a number above 0. Caption it with sourceCaptionFor(device, ctx, ['power.sourcing_mw']) like the contract row. Correct the comment that says the contract row is that variable's only reader. In property-policy.js correct the comment above DEDICATED_KEYS: the Powering row shows sourcing_mw; requested_mw, contract_mw and role are read by the tile only (tile-policy.js; grep to confirm), and the contract row states the contract as volts and amps.

F11. headlineResolver returns resolveHeadline(entry) for a stored entry and null otherwise; buildTopologyCaptions uses the same for the Thunderbolt root.

F13. Drop the second write path: USBeeSwitchMenuItem.activate only toggles, and _usbeeOnActivate goes from it, buildOptionsSection and buildRateIgnoreSwitch; the 'toggled' handler is the only writer. In buildOptionsSection keep the syncing latch; the "already at this value" check existed only for the double write, so drop it. In buildRateIgnoreSwitch keep the check against the stored list. Rewrite every comment that says the Shell's JavaScript is absent, unreadable or unverifiable here (search popover.js, tile.js and tests/forward-compat.test.js for 'this machine', 'on neither' and 'rather than verified'): state what the source does on 46 and 50. Put the gresource command in the USBeeSwitchMenuItem comment, the forget-shim comment in tile.js and the forward-compat comment; elsewhere just state the fact. Keep the reason the override does not chain up: that would close Quick Settings.

F14. In buildTransportPillStrip remove usb2, usb3, speed and hasSpeed with their two pushes, and shorten the comment to the pills that exist: USB 4, DisplayPort, Thunderbolt, from Type-C port entries, which carry no link speed.

tests/forward-compat.test.js: remove the two assertions that require _usbeeOnActivate (keep the one that the ignore switch connects 'toggled'). Add guards on function slices, not on the whole file: the toggle's destroy() destroys the rows section, then the menu, then calls super; tile.js sets _usbeeScrollTo through ensureActorVisibleInScrollView; the row and the switch builder both call the focus helper, and the helper checks hover; populateDeviceRowMenu reads the key focus before it empties the submenu and grabs it after buildRateIgnoreSwitch; applyRowHeader uses 'dialog-warning-symbolic' and rowAccessibleName; populateDeviceRowMenu has the 'Powering' row above 0 only; headlineResolver uses resolveHeadline. Run the suite once before editing popover.js and tile.js to see the new guards fail.
  </action>
  <verify>
    <automated>gjs -m tests/forward-compat.test.js && gjs -m tests/link-verdict.test.js && gjs -m tests/property-policy.test.js && gjs -m tests/entry-kinds.test.js && gjs -m tests/service-probe.test.js && gjs -m tests/daemon-status.test.js && for f in popover tile property-policy; do node --input-type=module --check < "usbee@bitcreed.us/src/$f.js" || exit 1; done</automated>
    <automated>test "$(grep -c '_usbeeOnActivate' usbee@bitcreed.us/src/popover.js)" -eq 0 # [HEAD=5 EXPECT==0 @af410fe]</automated>
    <automated>test "$(grep -c 'extension.getSettings()' usbee@bitcreed.us/src/popover.js)" -eq 0 # [HEAD=2 EXPECT==0 @af410fe]</automated>
    <automated>grep -c 'gresource extract' usbee@bitcreed.us/src/popover.js # [HEAD=0 EXPECT>=1 @af410fe]</automated>
  </verify>
  <done>The new guards pass and were seen failing first. popover.js has no leftover reference to the old `extension` parameter or the removed pill variables: these files run only inside the Shell, so read the diff once for undefined names, because no suite would catch one.</done>
</task>

<task type="auto">
  <name>Task 3: Empty states, translation template and the full suite (F1, F2, F9)</name>
  <files>usbee@bitcreed.us/src/empty-state.js, usbee@bitcreed.us/src/popover.js, usbee@bitcreed.us/src/tile.js, po/usbee@bitcreed.us.pot, tests/daemon-status.test.js</files>
  <read_first>
    - tests/daemon-status.test.js: functionBody(), the TOO_NEW block, the count of buildCommandRow( uses and the "Show details" block
    - AGENTS.md: the section on regenerating the translation template
  </read_first>
  <action>
F2. Add a private buildStateItem(title, ...children) to empty-state.js, with its own JSDoc (the tests slice functions at JSDoc blocks), placed above the exported builders. It makes the non-reactive PopupMenuItem with 'usbee-empty-state', hides the label, builds the vertical body box, adds the title label and then the children, and returns the item. Call it from buildEmptyStateItem, buildServiceNotSetUpItem, buildDaemonNotInstalledItem, buildDaemonOutOfDateItem and buildDaemonTooNewItem. Their names and literal strings stay inside them. Keep `vertical: true` with a short note that `orientation` needs GNOME 48 and the minimum is 46. buildEmptyStateDetailsItem is a different widget and stays. Fix comments that say buildEmptyStateItem builds the non-reactive item.

F1. buildDaemonTooNewItem takes the project URL and shows two labels: the hint 'Install the latest release from USBee’s GitHub page, then log out and back in:' (one msgid) and the text of <project url>/releases/latest. Make that second label selectable and reactive and let it wrap with WORD_CHAR, as the command text in buildCommandRow does, so the user can select and copy it. populateTooNewState(section, projectUrl) in popover.js forwards the URL and tile.js passes this._extension.metadata.url. Do not use the command row: this state has none by test. Correct the file header entry for this builder and its JSDoc. Neither may name the Extensions app or extensions.gnome.org as the way to update.

F9. In buildCommandRow's clicked handler remove every id in `pending` with GLib.Source.remove and clear the set before arming the new timer. The destroy handler stays.

tests/daemon-status.test.js: change the TOO_NEW routing guard to the new tile.js call; add checks that the builder's body has '/releases/latest', that empty-state.js no longer says 'Extensions app', that all five builders call buildStateItem( and that the file constructs the title-less PopupMenuItem once. The guard for five buildCommandRow( occurrences must still hold, so do not write that call form in a comment.

Last, regenerate the .pot with the exact command in AGENTS.md. Compared with the template before this item, the msgid changes must be: added 'has an issue' and the new hint; removed the Extensions-app hint, 'USB 2' and 'USB 3'. Everything else is the date and line references. Never edit the template by hand.

Then run every suite once. Do not pack or install the extension, do not restart the Shell, and do not push.
  </action>
  <verify>
    <automated>node --input-type=module --check < usbee@bitcreed.us/src/empty-state.js && heavy sh -c 'for t in tests/*.test.js; do echo "== $t"; gjs -m "$t" || exit 1; done'</automated>
    <automated>grep -c "new PopupMenu.PopupMenuItem(''" usbee@bitcreed.us/src/empty-state.js # [HEAD=5 EXPECT==1 @af410fe]</automated>
    <automated>grep -c 'msgid "has an issue"' po/usbee@bitcreed.us.pot # [HEAD=0 EXPECT==1 @af410fe]</automated>
    <automated>msgfmt --check-format -o /dev/null po/usbee@bitcreed.us.pot && t=$(mktemp) && xgettext --from-code=UTF-8 --package-name=USBee -o "$t" usbee@bitcreed.us/prefs.js usbee@bitcreed.us/src/*.js && diff -I '^"POT-Creation-Date' "$t" po/usbee@bitcreed.us.pot</automated>
    <human-check>After the next release is installed and the user has logged in again: open the popover, press Down past the last visible row (the list follows); expand a slow device, move to the ignore switch and press Space (the focus stays on it); a flagged collapsed row shows the warning icon and the chevron sits at the right edge; lock and unlock once and check the journal for USBee errors.</human-check>
  </verify>
  <done>Every tests/*.test.js suite passes, the .pot matches a fresh run except for its date, and the SUMMARY lists all 15 findings as fixed or skipped with a reason.</done>
</task>

</tasks>

<threat_model>
## Trust Boundaries

| Boundary | Description |
|----------|-------------|
| session bus to the popover | device names and figures come from whichever process owns the usbeehive bus name |
| extension to the Shell process | every actor and handler lives in gnome-shell and can outlive a disable() |

## STRIDE Threat Register

| Threat ID | Category | Component | Severity | Disposition | Mitigation Plan |
|-----------|----------|-----------|----------|-------------|-----------------|
| T-261223-lin-01 | Tampering | device names in the accessible name, the culprit and the Through captions | low | mitigate | They reach the UI only as `.text` or `accessible_name`, never through a markup API; malformed numbers keep the em-dash guard of formatAmps and formatWatts |
| T-261223-lin-02 | Denial of service | focus restore, scroll hook and toggle teardown run on the Shell's main loop | medium | mitigate | Null-guard the key focus; connect key-focus-in on the item itself so it dies with it; the registry disconnects every menu handler before the menu is destroyed; order fixed by a source guard |
| T-261223-lin-03 | Spoofing | the release URL in the too-new state | low | mitigate | Built only from the extension's own metadata url, never from bus data; shown as text, not launched |
| T-261223-lin-SC | Tampering | package installs | low | accept | This item installs nothing and adds no dependency |
</threat_model>

<verification>
- Each task's own suites after that task; the full suite once, at the end of Task 3.
- popover.js, tile.js and empty-state.js run only inside the Shell. Suites cover them with source guards and `node --check` covers syntax; the human check in Task 3 covers the behavior after the next login.
</verification>

<success_criteria>
- All 15 findings are fixed at their cause, or skipped with a reason in the SUMMARY.
- All suites pass; the behavior cases of Task 1 and the new guards of Task 2 were seen failing first.
- No CLAUDE.md is created, no local path is committed, nothing is pushed or installed.
</success_criteria>

<output>
Create `.planning/quick/261223-lin-fix-the-15-verified-review-findings-in-usbee-bitcreed-us-src/261223-lin-SUMMARY.md` when done
</output>
