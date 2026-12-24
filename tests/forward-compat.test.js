// SPDX-License-Identifier: GPL-3.0-or-later
// tests/forward-compat.test.js
//
// WIRE-04 regression suite: everything usbeehive may add, remove or rename
// on the wire must land somewhere safe. This file holds the source-level
// structural guards over the files bare gjs cannot load (popover.js, tile.js,
// prefs.js, stylesheet.css) and over the wiring between modules.
// notifier.js, device-store.js and verdict-text.js load through
// tests/shell-stub.js: see tests/notifier.test.js and tests/shell-text.test.js.
// Precedent: tests/daemon-status.test.js.
//
// The real unit tests of the zero-import policy modules moved out in Plan
// 05-01, one suite per module:
//   tests/link-verdict.test.js     — src/link-verdict.js
//   tests/property-policy.test.js  — src/property-policy.js
//   tests/notify-policy.test.js    — src/notify-policy.js
// This file imports only daemon-status.js, so an export deleted from one of
// those modules cannot break its module link step: the guards here only
// search source text for their names.
//
// Runtime — plain GJS, NOT node:test. An earlier revision of this file
// used `import {test} from 'node:test'`, which this gjs build rejects with
// "Unsupported URI scheme for importing: node" — it had not executed a
// single assertion in CI or locally.
//
// Run from the repo root:
//     gjs -m tests/forward-compat.test.js
// Exit status is non-zero if any assertion fails.

import System from 'system';
import GLib from 'gi://GLib';

import {
    DaemonState, IFACE_GENERATION, isAwaitingFirstSnapshot, showsOptionsSubmenu,
} from '../usbee@bitcreed.us/src/daemon-status.js';

let failures = 0;
function check(name, cond) {
    if (cond) {
        print(`  ok   - ${name}`);
    } else {
        failures++;
        print(`  FAIL - ${name}`);
    }
}

function readSource(relPath) {
    const [ok, raw] = GLib.file_get_contents(
        GLib.build_filenamev([GLib.get_current_dir(), relPath]));
    return ok ? new TextDecoder().decode(raw) : '';
}

// The text from the first `startMarker` up to the next `endMarker` after it.
// Returns '' when either marker is missing, so a renamed symbol makes the
// positive checks built on the slice fail instead of throwing.
function between(src, startMarker, endMarker) {
    const start = src.indexOf(startMarker);
    if (start < 0) return '';
    const end = src.indexOf(endMarker, start + startMarker.length);
    if (end < 0) return '';
    return src.slice(start, end);
}

// --- Built-in device filter (quick task 260915-i4w), source guards -------

print('# popover.js composes the built-in filter with the existing ones');
{
    const src = readSource('usbee@bitcreed.us/src/popover.js');
    check('popover.js reads hide-builtin-devices',
        src.includes("get_boolean('hide-builtin-devices')"));
    check('popover.js delegates the test to link-verdict.js',
        src.includes('isBuiltInDevice(d)'));
    // The escape hatch that keeps the header's issue count honest — the same
    // one the hub filter carries (260905-b0s).
    check('a built-in device with an issue is still shown',
        src.includes('!isBuiltInDevice(d) || hasIssue(d)'));
    // Plan 05-06 — the filters compare Devices6 tokens.
    check('hide-empty-ports drops typec_port entries whose status is empty',
        src.includes("d.category === 'typec_port' && d.status === 'empty'"));
    check('hidden hubs keep the issue escape hatch, on the hub token',
        src.includes("d.category !== 'hub' || hasIssue(d)"));
    check('no filter compares a previous-interface category token',
        !/d\.category [!=]== '(TypeCPort|Hub)'/.test(src)
        && !/d\.status [!=]== 'Empty'/.test(src));
    check('popover.js distinguishes filtered-empty from bus-empty',
        src.includes("_('All devices hidden by the current filters')"));
    check('popover.js keeps the bus-empty string for a genuinely empty bus',
        src.includes("_('No USB devices attached')"));

    // Quick task 260915-ung — the loading row is a THIRD thing, distinct from
    // both empty-list strings above. Matched on the export statement rather
    // than the bare literal so a mention in a comment cannot satisfy it.
    check('popover.js exports populateLoadingState',
        src.includes('export function populateLoadingState(section)'));
    check('the loading row is distinct from both empty-list strings',
        src.includes("_('Loading…')")
        && src.includes("_('No USB devices attached')")
        && src.includes("_('All devices hidden by the current filters')"));
    // Quick task 260915-unh routed every teardown in this file through the
    // clearSection() chokepoint, so the accepted first statement is either
    // form. The Pitfall-C intent is unchanged and still pinned: emptying the
    // section is the FIRST thing the function does.
    check('populateLoadingState clears the section first (Pitfall C)',
        /export function populateLoadingState\(section\) \{\s*(\/\/[^\n]*\n\s*)*(clearSection\(section\)|section\.removeAll\(\));/.test(src));
    check('the loading row is non-interactive',
        /populateLoadingState[\s\S]*?reactive: false, can_focus: false/.test(src));
}

print('# popover.js renders the hub-depth and via captions');
{
    const src = readSource('usbee@bitcreed.us/src/popover.js');
    const captions = between(src, 'function buildTopologyCaptions(', '\n}\n');
    check('popover.js defines the caption builder', captions !== '');
    check('the captions come from deriveTopologyInfo',
        captions.includes('deriveTopologyInfo(device, ctx.byId)'));
    check('the hub-depth caption is gated on hidden hubs',
        captions.includes('!ctx.showHubs'));
    check('the hub-depth caption never falls back to the raw depth',
        !captions.includes('hub_depth_raw'));
    const literals = [...src.matchAll(/_\('((?:[^'\\]|\\.)*)'\)/g)]
        .map(m => m[1]);
    for (const msgid of ['Connected through 1 hub',
        'Connected through %d hubs', 'Through: %s'])
        check(`popover.js carries the msgid "${msgid}"`, literals.includes(msgid));
    // The captions render right under the Summary row.
    const summaryAt = src.indexOf("_('Summary')");
    const captionAt = src.indexOf('buildTopologyCaptions(detailBox, device, ctx)');
    const usbIdAt = src.indexOf("_('USB ID')");
    check('the captions sit between the Summary and the USB ID rows',
        summaryAt > 0 && captionAt > summaryAt && usbIdAt > captionAt);
}

print('# the popover Options section is wired in both directions');
{
    const src = readSource('usbee@bitcreed.us/src/popover.js');
    check('popover.js exports buildOptionsSection',
        src.includes('export function buildOptionsSection'));
    // Quick task 260915-unh: the rows are now a USBee subclass whose
    // activate() override keeps the popover open on a pointer click. The
    // stock widget is still the BASE — the Shell's own switch behaviour and
    // a11y role are inherited, not reimplemented — so both halves are pinned.
    check('the Options rows keep the stock switch widget as their base',
        src.includes('extends PopupMenu.PopupSwitchMenuItem'));
    check('the Options rows are the non-dismissing USBee subclass',
        src.includes('new USBeeSwitchMenuItem('));
    check('row -> settings direction writes the key',
        src.includes('settings.set_boolean(key, state)'));
    check('settings -> row direction moves the switch',
        src.includes('row.setToggleState(value)'));
    // The latch that keeps the two bound surfaces from writing to each other
    // in a loop if setToggleState() ever starts emitting 'toggled'.
    check('the two-way binding cannot storm between the surfaces',
        src.includes('let syncing = false')
        && src.includes('if (syncing) return;'));
    check('every Options handler is tracked for disable()',
        src.includes('registry.addSignal(row, toggledId)')
        && src.includes('registry.addSignal(settings, changedId)'));

    // Every key the Options section offers must be a real schema key. A typo
    // is silent until runtime, where GSettings aborts the process on get/set
    // of an unknown key — inside gnome-shell that is the whole session.
    const schema = readSource(
        'usbee@bitcreed.us/schemas/org.gnome.shell.extensions.usbee.gschema.xml');
    for (const key of ['hide-empty-ports', 'hide-builtin-devices',
        'show-hubs', 'show-technical-details']) {
        check(`the Options section offers ${key}`, src.includes(`'${key}'`));
        check(`${key} is declared in the schema`,
            schema.includes(`<key name="${key}" type="b">`));
    }

    const tile = readSource('usbee@bitcreed.us/src/tile.js');
    check('tile.js mounts the Options section',
        tile.includes('buildOptionsSection('));
    // Quick task 260915-unh replaced the one-line rebuild with an in-place
    // update, so a filter change no longer collapses the list. The repaint
    // itself is still pinned — via the call that performs it and the header
    // it has to keep in step.
    check('tile.js repaints the list when a filter changes',
        tile.includes('updateDeviceRowsInPlace('));
    check('tile.js keeps the header in step with the rows now visible',
        tile.includes('this._setHeader('));
}

print('# the Options submenu follows the daemon (261207-f8x)');
{
    // The decision table, against the real predicate (D-1).
    check('RUNNING shows Options',
        showsOptionsSubmenu(DaemonState.RUNNING) === true);
    check('STOPPED hides Options (not installed, unit missing, stopped)',
        showsOptionsSubmenu(DaemonState.STOPPED) === false);
    check('OUT_OF_DATE hides Options',
        showsOptionsSubmenu(DaemonState.OUT_OF_DATE) === false);
    check('TOO_NEW hides Options',
        showsOptionsSubmenu(DaemonState.TOO_NEW) === false);
    for (const bogus of [undefined, null, '', 'starting']) {
        check(`an unknown state (${JSON.stringify(bogus)}) hides Options`,
            showsOptionsSubmenu(bogus) === false);
    }
    // A future fifth state stays hidden unless someone opts it in here.
    const shown = Object.values(DaemonState).filter(s => showsOptionsSubmenu(s));
    check('exactly one DaemonState value shows Options',
        shown.length === 1 && shown[0] === DaemonState.RUNNING);
    // D-2 — the daemon has appeared before its first snapshot lands.
    check('Options is shown during the Loading… window',
        isAwaitingFirstSnapshot(DaemonState.RUNNING, false) === true
        && showsOptionsSubmenu(DaemonState.RUNNING) === true);

    const tile = readSource('usbee@bitcreed.us/src/tile.js');
    // (a)
    check('tile.js imports showsOptionsSubmenu from ./daemon-status.js',
        /import\s*\{[^}]*showsOptionsSubmenu[^}]*\}\s*from\s*'\.\/daemon-status\.js'/s
            .test(tile));
    // (b)
    const sync = between(tile, '_syncOptionsVisibility() {', '\n    }\n');
    check('tile.js defines _syncOptionsVisibility()', sync !== '');
    check('the sync asks the shared predicate about the store state',
        sync.includes('showsOptionsSubmenu(this._store.daemonState)'));
    check('the sync returns early when nothing changed',
        sync.includes('.visible === show'));
    check('the sync assigns the visibility',
        sync.includes('.visible = show'));
    // (c) — collapse before hide (D-3).
    const closeAt = sync.indexOf('.menu.close(false)');
    const assignAt = sync.indexOf('.visible = show');
    check('an expanded Options is collapsed before it is hidden',
        closeAt >= 0 && assignAt >= 0 && closeAt < assignAt);
    // (d) — the Preferences row keeps its own lock-screen gating.
    check('the sync never touches the Preferences row',
        sync !== '' && !sync.includes('_prefs'));
    // (e) — the live path.
    check('the store changed handler syncs Options',
        between(tile, "store.connect('changed'", 'registry.addSignal(store, changedId)')
            .includes('this._syncOptionsVisibility()'));
    // (f) — the initial sync right after mounting.
    check('Options is synced once right after it is mounted',
        between(tile, 'this.menu.addMenuItem(this._optionsItem);', 'const buildPrefsRow')
            .includes('this._syncOptionsVisibility();'));
    // (g) — built once, only ever shown or hidden (T-f8x-02).
    check('Options is built exactly once',
        tile.split('buildOptionsSection(this._settings, registry)').length - 1 === 1);
    // (h)
    check('Preferences… is still built unconditionally',
        tile.split('buildPrefsRow();').length - 1 >= 2);
}

print('# the daemon leaving repaints an open popover safely (261207-f8x)');
{
    const tile = readSource('usbee@bitcreed.us/src/tile.js');
    const popover = readSource('usbee@bitcreed.us/src/popover.js');

    // (a) — D-4: an open popover drops to the empty state with Options.
    const lost = between(tile, "dbusClient.connect('lost'",
        'registry.addSignal(dbusClient, lostId)');
    check('tile.js repaints an open popover on lost',
        lost !== '' && lost.includes('this.menu.isOpen')
        && lost.includes('this._rebuildPopover()'));
    // (b)
    check('the lost handler is tracked for disable()',
        tile.includes('registry.addSignal(dbusClient, lostId)'));

    // (c) — T-f8x-01: every populate path detaches and forgets first.
    const clear = between(popover, 'function clearSection(section) {', '\n}\n');
    const removeAt = clear.indexOf('section.removeAll()');
    const detachAt = clear.indexOf('detachAccordionHandler(item)');
    const forgetAt = clear.indexOf('_usbeeForgetSubMenu?.(item.menu)');
    check('clearSection detaches every accordion handler before removeAll',
        clear !== '' && detachAt >= 0 && removeAt >= 0 && detachAt < removeAt);
    check('clearSection forgets every shim submenu before removeAll',
        clear !== '' && forgetAt >= 0 && removeAt >= 0 && forgetAt < removeAt);
    // (d) — the loop moved rather than being duplicated.
    const head = between(popover, 'export function populateDeviceRows(',
        'clearSection(section)');
    check('populateDeviceRows no longer carries its own cleanup loop',
        head !== '' && !head.includes('section._getMenuItems()'));
}

print('# a settings toggle keeps the popover open and the list expanded (260915-unh)');
{
    // Why the syncing latch is guarded: setToggleState() emits 'toggled' on
    // Shell 50 (through the switch's notify::state) and does not on 46.
    // toggle() emits it on both, so 'toggled' is the one write path. To read
    // the Shell's own source:
    //   gresource extract /usr/lib/gnome-shell/libshell-18.so \
    //     /org/gnome/shell/ui/popupMenu.js
    // (18 is Shell 50; the number follows the release.)
    //
    // Positive `includes` assertions ONLY in this block. A negative grep
    // asserting the absence of a chained-activation call or of the old
    // rebuild line would be invalidated by the very doc comments that keep
    // these decisions from being forgotten — the failure mode quick task
    // 260910-p91 hit and solved by inspecting extracted literals.
    const src = readSource('usbee@bitcreed.us/src/popover.js');
    const tile = readSource('usbee@bitcreed.us/src/tile.js');

    // Cause 1 — the switch toggles without dismissing the popover.
    check('the switch subclass overrides activation',
        src.includes('activate(_event)'));
    check('the override toggles the switch itself',
        src.includes('this.toggle();'));

    // Cause 2 — the list is updated in place rather than torn down.
    check('popover.js exports the in-place update',
        src.includes('export function updateDeviceRowsInPlace'));
    check('popover.js can refill one row submenu on its own',
        src.includes('function populateDeviceRowMenu'));
    check('rows are keyed on the daemon own device identity',
        src.includes('_usbeeDeviceId') && src.includes('device.id'));
    check('the section keeps a live row inventory',
        src.includes('section._usbeeRows'));
    check('the accordion handler iterates the live inventory',
        src.includes('for (const other of (section._usbeeRows || []))'));
    // WR-02: survivors keep their order, so a new row goes where
    // groupInsertIndex puts it (after its root's group), not blindly at its
    // index in the sorted list.
    check('a newly visible row is inserted where groupInsertIndex puts it',
        src.includes('const at = groupInsertIndex(') && src.includes('addMenuItem(row, at)')
        && !src.includes('addMenuItem(row, index)'));

    // D-7 — the section contents are proved live before any mutation.
    check('the in-place path proves ownership before mutating',
        src.includes('_usbeeOwnedItems'));
    check('every teardown routes through the one chokepoint',
        src.includes('clearSection(section)'));

    // T-unh-02 / D-9 — a removed row cannot leave a dangling reference.
    check('a removed row is closed before it is destroyed',
        src.includes('row.menu.close(false)'));
    check('popover.js forgets the shim-owned submenu field',
        src.includes('_usbeeForgetSubMenu'));
    check('tile.js installs the companion forget shim',
        tile.includes('_usbeeForgetSubMenu'));

    // D-6 — a filter toggle cannot disturb 260915-ung's loading row.
    check('a filter toggle returns during the awaiting-snapshot window',
        tile.includes('awaitingFirstSnapshot === true'));
    check('tile.js still routes every other daemon state through the rebuild',
        tile.includes('DaemonState.RUNNING'));

    // The filter composition survived the extraction into visibleDevices()
    // character for character.
    check('the built-in filter keeps its issue escape hatch verbatim',
        src.includes('!isBuiltInDevice(d) || hasIssue(d)'));
}

print('# store changes repaint the open popover in place');
{
    const tile = readSource('usbee@bitcreed.us/src/tile.js');
    const src = readSource('usbee@bitcreed.us/src/popover.js');

    // tile.js — the store 'changed' handler (ROADMAP success criterion 5).
    const changed = between(tile, "store.connect('changed'",
        'registry.addSignal(store, changedId)');
    check('tile.js has a store changed handler', changed !== '');
    check('the changed handler repaints in place',
        changed.includes('updateDeviceRowsInPlace('));
    check('the in-place repaint is gated on an open menu',
        changed.includes('this.menu.isOpen'));
    check('the in-place repaint is gated on RUNNING',
        changed.includes('DaemonState.RUNNING'));
    check('the in-place repaint stays out of the loading window',
        changed.includes('awaitingFirstSnapshot !== true')
        && changed.includes('!this._renderedLoading'));
    check('the changed handler keeps the header in step',
        changed.includes('this._setHeader(result.count, result.issues, result.usbOnly)'));
    check('both in-place header calls pass usbOnly (D-09)',
        tile.split('this._setHeader(result.count, result.issues, result.usbOnly)').length - 1
            === 2);
    check('the loading-to-loaded rebuild is kept',
        changed.includes('this._rebuildPopover()'));
    check('tile.js calls the in-place update from two places',
        tile.split('updateDeviceRowsInPlace(').length - 1 >= 2);

    // popover.js — surviving rows are refreshed by fingerprint, in place.
    const update = between(src, 'export function updateDeviceRowsInPlace(',
        '\n}\n');
    check('popover.js defines the in-place update', update !== '');
    check('surviving rows compare a fingerprint',
        update.includes('row._usbeeFingerprint'));
    check('a changed surviving row gets its header rewritten',
        update.includes('applyRowHeader(row, device)'));
    check('a changed surviving row gets its submenu refilled',
        update.includes('populateDeviceRowMenu(row, device, ctx)'));
    check('the show-technical-details-only branch is gone',
        !src.includes('_usbeeShowTech'));
    check('buildDeviceRow records the fingerprint',
        between(src, 'function buildDeviceRow(', '\n}\n')
            .includes('row._usbeeFingerprint = rowFingerprint(device, ctx)'));
    // A row also renders from OTHER entries; the fingerprint must cover
    // them or a hotplug elsewhere leaves a stale row (the port's data-link
    // verdict lives on the attached entry; the culprit names a hub).
    const fp = between(src, 'function rowFingerprint(', '\n}\n');
    check('the fingerprint covers the cross-entry inputs',
        fp.includes('deriveTopologyInfo(device, ctx.byId)')
        && fp.includes('dataLinkForPort(device, ctx.byId)')
        && fp.includes('limitingHubId'));
    // D-7 — the ownership gate still runs before _usbeeRows is read.
    const gateAt = update.indexOf('_usbeeOwnedItems');
    const rowsAt = update.indexOf('section._usbeeRows');
    check('the ownership gate is checked before _usbeeRows is read',
        gateAt >= 0 && rowsAt >= 0 && gateAt < rowsAt);
}

// --- Focus, issue mark, sourced power and teardown (quick task 261223-lin) --

print('# the toggle takes its menus with it');
{
    const tile = readSource('usbee@bitcreed.us/src/tile.js');
    const destroy = between(tile, '\n    destroy() {', '\n    }\n');
    const at = ['this._rowsSection.destroy()', 'this.menu.destroy()', 'super.destroy()']
        .map(call => destroy.indexOf(call));
    check('destroy() ends the rows section, then the menu, then the toggle',
        at[0] >= 0 && at[0] < at[1] && at[1] < at[2]);
}

print('# the list follows the keyboard focus');
{
    const src = readSource('usbee@bitcreed.us/src/popover.js');
    const tile = readSource('usbee@bitcreed.us/src/tile.js');
    check('tile.js hands the rows section a scroll function',
        /_rowsSection\._usbeeScrollTo =[^;]*ensureActorVisibleInScrollView\(\s*this\._rowsScroll,/
            .test(tile));
    check('the render context carries it',
        (src.match(/section\._usbeeScrollTo/g) || []).length >= 2);
    check('a device row scrolls into view on focus',
        between(src, 'function buildDeviceRow(', '\n}\n').includes('scrollToOnKeyFocus(row, ctx)'));
    check('so does the ignore switch',
        between(src, 'function buildRateIgnoreSwitch(', '\n}\n')
            .includes('scrollToOnKeyFocus(item, ctx)'));
    const helper = between(src, 'function scrollToOnKeyFocus(', '\n}\n');
    check('a hovered item does not scroll the list',
        helper.includes("connect('key-focus-in'") && helper.includes('!item.hover'));
    check('the scroll function is no part of the row fingerprint',
        !between(src, 'function rowFingerprint(', '\n}\n').includes('scrollTo'));
}

print('# a repaint keeps the keyboard focus');
{
    const src = readSource('usbee@bitcreed.us/src/popover.js');
    const menu = between(src, 'function populateDeviceRowMenu(', '\n}\n');
    const readAt = menu.indexOf('global.stage.get_key_focus()');
    const emptyAt = menu.indexOf('row.menu.removeAll()');
    const switchAt = menu.indexOf('buildRateIgnoreSwitch(row, device, ctx)');
    const grabAt = menu.indexOf('.grab_key_focus()');
    check('the focus is read before the submenu is emptied',
        readAt >= 0 && readAt < emptyAt);
    check('and given back once the new switch exists',
        switchAt >= 0 && switchAt < grabAt);
}

print('# a collapsed row shows and names its issue');
{
    const src = readSource('usbee@bitcreed.us/src/popover.js');
    const header = between(src, 'function applyRowHeader(', '\n}\n');
    check('a flagged row carries the warning icon',
        header.includes("'dialog-warning-symbolic'"));
    const nameAt = header.indexOf('row.accessible_name = rowAccessibleName(');
    const returnAt = header.indexOf('return;');
    check('the accessible name is set also on a row without a rate',
        nameAt >= 0 && nameAt < returnAt);
}

print('# the panel shows sourced power, and names entries as their rows do');
{
    const src = readSource('usbee@bitcreed.us/src/popover.js');
    const menu = between(src, 'function populateDeviceRowMenu(', '\n}\n');
    const powering = between(menu, "typeof power.sourcing_mw === 'number'", '\n    }\n');
    check('a "Powering" row shows for a figure above 0 only',
        powering.includes('power.sourcing_mw > 0') && powering.includes("_('Powering')")
        && powering.includes("['power.sourcing_mw']"));
    check('headlineResolver names an entry through resolveHeadline',
        between(src, 'function headlineResolver(', '\n}\n').includes('resolveHeadline('));
}

print('# prefs.js carries the built-in filter too');
{
    const src = readSource('usbee@bitcreed.us/prefs.js');
    check('prefs.js binds hide-builtin-devices',
        src.includes("settings.bind('hide-builtin-devices'"));

    // Two wordings of one setting read as two settings.
    const popover = readSource('usbee@bitcreed.us/src/popover.js');
    for (const label of ['Hide empty USB-C ports', 'Hide built-in devices',
        'Show USB hubs', 'Show technical details']) {
        check(`prefs.js and popover.js both say '${label}'`,
            src.includes(`_('${label}')`) && popover.includes(`_('${label}')`));
    }
}

// --- USB ID row + PDO ceiling marker (quick task 260915-ikd), source guards

print('# popover.js renders the USB ID row above the link block');
{
    const src = readSource('usbee@bitcreed.us/src/popover.js');
    check('popover.js renders a USB ID row', src.includes("_('USB ID')"));
    check('popover.js delegates every suppression rule to link-verdict.js',
        src.includes('usbIdRowText(device)'));
    check('popover.js imports both new helpers',
        src.includes('maxPdoIndex') && src.includes('usbIdRowText'));
    // D-2 ordering — what it is → its exact ID → how it is connected. Assert
    // the ORDER, not merely the presence, or a later refactor can bury
    // identity below the link verdict without failing anything here.
    const idAt = src.indexOf("_('USB ID')");
    const linkAt = src.indexOf('buildLinkBlock(detailBox');
    check('the USB ID row is built before the link block',
        idAt > 0 && linkAt > 0 && idAt < linkAt);
    // T-01-02 holds by construction: buildPropertyRow assigns .text, so
    // reusing it is what keeps a markup API out of this path.
    check('the USB ID row reuses buildPropertyRow',
        /buildPropertyRow\(\s*\n?\s*_\('USB ID'\)/.test(src));
}

print('# popover.js marks the ceiling PDO without disturbing the active one');
{
    const src = readSource('usbee@bitcreed.us/src/popover.js');
    check('popover.js delegates the ceiling to link-verdict.js',
        src.includes('maxPdoIndex(pdos)'));
    check('the PDO list is read from power.pdos',
        src.includes('device.sections?.power?.pdos'));
    check('the active PDO is the daemon active flag, tested === true',
        src.includes('pdo.active === true'));
    // D-12 — a format string, never concatenation, so a translator can move
    // the marker relative to the index.
    check('the marker is composed with a format string, not concatenated',
        src.includes("_('%s (max)').format(keyText)"));
    check('popover.js tags the ceiling row for the stylesheet',
        src.includes("pdoRow.add_style_class_name('usbee-pdo-max')"));
    check('the active marker is left exactly as it was',
        src.includes("`${_('◀')} ${pdo.index}`")
        && src.includes("pdoRow.add_style_class_name('usbee-pdo-active')"));
    // A null ceiling must never match a PDO whose index is absent.
    check('no marker is rendered when there is no unambiguous ceiling',
        src.includes('maxIdx !== null && pdo.index === maxIdx'));
    const literals = [...src.matchAll(/_\('((?:[^'\\]|\\.)*)'\)/g)]
        .map(m => m[1]);
    check('both new strings are translatable',
        literals.includes('USB ID') && literals.includes('%s (max)'));
    // The two standing wording guards further down this file reject a
    // careless rewording; neither new string may drift into tripping them.
    check('neither new string tells the user to go get hardware',
        !['USB ID', '%s (max)'].some(s => /\buse a\b/i.test(s)));
}

print('# the stylesheet bolds the ceiling VALUE, not its key');
{
    const css = readSource('usbee@bitcreed.us/stylesheet.css');
    check('stylesheet.css is readable', css.length > 0);
    check('the ceiling marker bolds the value column',
        css.includes('.usbee-pdo-max .usbee-detail-value'));
    // D-11 orthogonality: bolding the key for max as well would erase the
    // active row's belt-and-braces signal, so the columns stay separate.
    check('the ceiling marker leaves the key column to the active marker',
        !css.includes('.usbee-pdo-max .usbee-detail-key'));
    check('the active PDO rule survives',
        css.includes('.usbee-pdo-active .usbee-detail-key'));
}

// --- The tile subtitle carries no verdict color (quick task 261209-l9i) ---

print('# device-store.js returns no verdict class with the tile text');
{
    const src = readSource('usbee@bitcreed.us/src/device-store.js');
    check('device-store.js source is readable', src.length > 0);
    check('no tile text carries a class field', !/verdictClass\s*:/.test(src));
    check('device-store.js imports no tile class helper',
        !/import\s*\{[^}]*verdictTileStyleClass[^}]*\}\s*from/s.test(src));
    check('device-store.js names no tile class', !src.includes('usbee-tile-'));
    for (const hex of ['#2ec27e', '#e5a50a', '#e01b24']) {
        check(`device-store.js hardcodes no ${hex}`, !src.includes(hex));
    }
}

print('# tile.js puts no verdict class on its own toggle');
{
    const src = readSource('usbee@bitcreed.us/src/tile.js');
    check('tile.js source is readable', src.length > 0);
    check('the toggle gets no USBee style class added',
        !src.includes('this.add_style_class_name('));
    check('the toggle gets no style class removed',
        !src.includes('this.remove_style_class_name('));
    check('tile.js reads no class field off the tile text',
        !/\.verdictClass\b/.test(src));
    check('tile.js imports no tile class helper',
        !/import\s*\{[^}]*verdictTileStyleClass/s.test(src));
    check('the subtitle binding survives',
        src.includes('this.subtitle = txt.subtitle;'));
    // AGENTS.md forbids private Shell internals.
    check('tile.js indexes into no Shell-owned child list for a label',
        !src.includes('get_children()'));
    check('tile.js reaches into no Main.panel private member',
        !/Main\.panel\._/.test(src));
}

// --- Structural guards over the Shell-only modules --------------------------

print('# dbus-client.js declares the Devices6 interface');
{
    const src = readSource('usbee@bitcreed.us/src/dbus-client.js');
    const xml = readSource('usbee@bitcreed.us/dbus-iface.xml');
    const current = `org.usbeehive.Devices${IFACE_GENERATION}`;
    const previous = `org.usbeehive.Devices${IFACE_GENERATION - 1}`;
    check('dbus-client.js source is readable', src.length > 0);
    check(`INTERFACE_NAME is ${current}`,
        src.includes(`INTERFACE_NAME = '${current}'`));
    for (const [name, text] of [['IFACE_XML', src], ['dbus-iface.xml', xml]]) {
        check(`${name} declares VerdictChanged`,
            text.includes('<signal name="VerdictChanged">'));
        check(`${name} declares DevicesChanged`,
            text.includes('<signal name="DevicesChanged">'));
        check(`${name} declares GetDevice`, text.includes('<method name="GetDevice">'));
        check(`${name} declares the Version property`,
            text.includes('<property name="Version" type="s" access="read">'));
        check(`${name} does not name the previous interface generation`,
            !text.includes(previous));
    }

    // Quick task 260915-ib9 — SnapshotJson had no call site in USBee and no
    // feature behind it, so the client-side declaration went. The daemon
    // still exports it; this asserts only that USBee stopped declaring it.
    // Both sides must drop it together, or the byte-equality check below
    // fails — which is exactly the guard that makes this safe.
    check('IFACE_XML no longer declares SnapshotJson',
        !src.includes('<method name="SnapshotJson">'));
    check('dbus-iface.xml no longer declares SnapshotJson',
        !xml.includes('<method name="SnapshotJson">'));
    check('no SnapshotJson call site survives in dbus-client.js',
        !/SnapshotJson\w*\s*\(/.test(src));
    // The two methods that ARE declared against a planned call site stay —
    // this removal must not be read as licence to strip them as well.
    check('Refresh is still declared', src.includes('<method name="Refresh">'));
    // Diagnose went with the previous interface generation (consumer spec
    // section 2 item 1).
    check('Diagnose is not declared', !src.includes('<method name="Diagnose">'));

    // Byte-equality invariant between the literal and the on-disk XML,
    // less the doctype (Plan 04-02 Task 13).
    const literal = src.split('const IFACE_XML = `')[1]?.split('`;')[0] ?? '';
    const strip = s => s.replace(/<!DOCTYPE[\s\S]*?>\s*/, '').trim();
    check('IFACE_XML literal is byte-equal to dbus-iface.xml',
        strip(literal) === strip(xml));
}

print('# popover.js contains the property dump');
{
    const src = readSource('usbee@bitcreed.us/src/popover.js');
    check('popover.js source is readable', src.length > 0);
    check('popover.js routes the property loop through property-policy.js',
        src.includes('shouldRenderProperty(key, ctx.showTech)'));
    // Plan 05-06 — the loop iterates the flattened Devices6 sections; the
    // verdicts and sources sections are left out by flattenSections itself.
    check('the property loop iterates the flattened sections',
        src.includes('flattenSections(device.sections)')
        && /import\s*\{[^}]*flattenSections[^}]*\}\s*from\s*'\.\/wire-unpack\.js'/s
            .test(src));
    check('the charger maximum is skipped only beside a non-empty PDO list',
        src.includes("key === 'power.charger_max_mw' && hasPdos"));
    // The previous interface's props-map helper and the connector-hint prose
    // helper are gone. Built from two pieces so this file holds neither name.
    const propsHelper = 'props' + 'Of';
    const hintHelper = 'connectorHint' + 'Text';
    check('popover.js no longer calls the props-map helper',
        !src.includes(propsHelper));
    check('popover.js no longer defines the connector-hint text helper',
        !src.includes(`function ${hintHelper}`));
    check('popover.js no longer keeps its own GATED_KEYS set',
        !src.includes('const GATED_KEYS'));
    check('popover.js no longer keeps its own HANDLED_BY_DEDICATED_UI set',
        !src.includes('const HANDLED_BY_DEDICATED_UI'));
    check('popover.js renders a Link row', src.includes("_('Link')"));
    check('popover.js never derives its own capable-vs-negotiated warning',
        !/capable\w*\s*>\s*(negotiated|link_speed)/i.test(src));
    // Quick task 260910-n10 — the run-on Link row is split in two, and the
    // half that promised a remedy is gone for good. USBee cannot see WHERE a
    // device's capability is lost (the live case is a USB-2.0-only hub inside
    // a monitor), so the Capability row states the rating and stops.
    check('popover.js renders a separate Capability row',
        src.includes("_('Capability')") && src.includes('link.showCapability'));
    check('popover.js no longer promises a faster port',
        !src.includes('could run at') && !/on a faster port/.test(src));
    // Quick task 260910-o99 — the Fix row went the same way. Degraded says
    // the link fell below what the device needs; it says nothing about
    // WHERE, and the live case is a USB-2.0-only hub inside a monitor, so
    // "move it" is the wrong instruction. Guard the row, not just the
    // sentence, or the next rewording sneaks a remedy back in.
    check('popover.js renders no Fix row', !src.includes("_('Fix')"));
    check('popover.js no longer tells the user to change ports or cables',
        !/USB 3 port/.test(src) && !/Move it to/.test(src));
    // Quick task 260910-p91 — the alt-mode `no_usb_pd` row was the last
    // remedy-shaped string. Unlike the two above, its cause IS named by the
    // daemon, so the row survives; only the mood changed. Guard the
    // TRANSLATED LITERALS, not the file text: both the docstring and the
    // Translators comment quote the withdrawn imperative on purpose, and a
    // plain substring test would fail on the very comments that keep the
    // decision from being forgotten.
    {
        const literals = [...src.matchAll(/_\('((?:[^'\\]|\\.)*)'\)/g)]
            .map(m => m[1]);
        check('popover.js has translatable strings to inspect',
            literals.length > 0);
        check('no popover.js string tells the user to go get hardware',
            !literals.some(s => /\buse a\b/i.test(s)));
        check('the alt-mode PD row states a condition, not an instruction',
            literals.some(s => s.startsWith('Alt mode did not start —')
                && /does not provide USB Power Delivery/.test(s)));
    }
    check('popover.js no longer prints the bcdUSB version beside the rate',
        !src.includes("_('%s (USB %s)')"));
    check('popover.js shows hubs that have an issue',
        src.includes("d.category !== 'hub' || hasIssue(d)"));
    check('popover.js returns the issue count for the header',
        src.includes('issues: devices.filter(hasIssue).length'));

    // Quick task 260917-i43 — popover.js RENDERS the verdict colour and
    // DERIVES none of it. The decision stays in the zero-import module that
    // CI can actually unit-test. Since quick task 261209-l9k the shared
    // helper is rateCaptionStyleClass, which folds in the per-device ignore.
    check('popover.js gets its verdict colour from the shared helper',
        src.includes('rateCaptionStyleClass('));
    check('popover.js imports the shared helper rateCaptionStyleClass from link-verdict.js',
        /import\s*\{[^}]*rateCaptionStyleClass[^}]*\}\s*from\s*'\.\/link-verdict\.js'/s
            .test(src));
    // Quick task 261209-l9l — the same helper also drops the color of a
    // shortfall the device does not need. Both caption sites call it, and
    // popover.js neither reads the fact nor colors a rate on its own.
    check('both rate captions call rateCaptionStyleClass',
        (src.match(/rateCaptionStyleClass\(/g) || []).length >= 2);
    check('popover.js makes no direct verdictStyleClass call',
        !/verdictStyleClass\(/.test(src));
    check("popover.js reads no 'bandwidth_sensitive' fact itself",
        (src.match(/bandwidth_sensitive/g) || []).length === 0);
    check('popover.js derives nothing from the bandwidthSensitive token',
        !/bandwidthSensitive|isBandwidthInsensitive/.test(src));
    // The palette lives in ONE file. A hex here would be a second source of
    // truth that the cross-file stylesheet guard could not see.
    for (const hex of ['#2ec27e', '#e5a50a', '#e01b24']) {
        check(`popover.js hardcodes no ${hex}`, !src.includes(hex));
    }
    // Plan 05-06 replaced the exact use count (7 under the previous
    // interface) with a presence check: the warning rows are now selected by
    // verdict severity, and the count moves with the rows that carry one.
    check('.usbee-detail-warning is still used in popover.js',
        (src.match(/usbee-detail-warning/g) || []).length >= 1);
    // ID-03 — on the collapsed caption the verdict class and the amber are
    // ALTERNATIVES. Additive would put two equally-specific `color` rules on
    // one label and let the stylesheet's source order silently decide.
    check('the collapsed caption treats the verdict and the amber as exclusive',
        /if\s*\(verdictClass !== ''\)\s*\n\s*rateLabel\.add_style_class_name\(verdictClass\);\s*\n\s*else if\s*\(link\.isWarning\)/
            .test(src));
    // ID-02 — the key label keeps the panel-wide amber, the value takes the
    // verdict scale, and the child index is guarded rather than assumed.
    // SRC-01 appends a caption label last, so the guard admits a third
    // child while index 1 stays the value (08 RESEARCH Pitfall 3).
    check('the Link row colours the VALUE column, guarded by child count',
        src.includes('linkCells.length >= 2')
        && !src.includes('linkCells.length === 2')
        && src.includes('linkCells[1].add_style_class_name(linkVerdictClass)'));
}

print('# popover.js renders the Devices6 verdict and section rows');
{
    const src = readSource('usbee@bitcreed.us/src/popover.js');
    check('popover.js imports the verdict vocabulary',
        src.includes("from './verdict-text.js'"));
    check('the charging rows come from chargingRowText',
        src.includes("chargingRowText(verdictOf(device, 'charging'))"));
    check('the trust row names flags through trustFlagText',
        src.includes('trustFlagText(flag.code)'));
    check('the trust row reads trust.flags',
        src.includes('trust?.flags'));
    check('the Type-C data limit row comes from dataLinkForPort',
        src.includes('dataLinkRowText(dataLinkForPort(device, ctx.byId))'));
    check('the link culprit sentence comes from dataRateCulpritText',
        src.includes('dataRateCulpritText(link.dataRate'));
    // RESEARCH Pitfall 3 — ports and displays never carry identity.driver.
    check("the Driver row is limited to 'usb_device' and 'hub'",
        src.includes("device.category === 'usb_device' || device.category === 'hub'")
        && src.includes('identity.driver === undefined'));
    check('the pills read typec.*_active flags',
        src.includes('typec.dp_active === true')
        && src.includes('typec.tb_active === true')
        && src.includes('typec.usb4_active === true'));
    check('the PD contract row is one composite row',
        src.includes("labelForKey('power.contract_mv')")
        && src.includes("_('%s @ %s')"));
    check('the collapsed row header is one reusable helper',
        src.includes('function applyRowHeader(row, device)'));
}

// --- Wrapping labels must clear St.Label's default ellipsize ----------------
// St.Label builds its ClutterText with PANGO_ELLIPSIZE_END. ClutterText hands
// Pango both the ellipsize mode and the wrap mode but never sets a layout
// height, and Pango's default height of -1 means "ellipsize at line one" — so
// a label that sets only line_wrap still renders one truncated line. That was
// quick task 260910-ggy's bug: every value in the device property panel read
// as "Realtek · Vendor Spec…". Guard the pairing, not the individual call
// sites, so a new wrapping label cannot reintroduce it.
print('# every wrapping label also clears the inherited ellipsize');
for (const relPath of ['usbee@bitcreed.us/src/popover.js',
    'usbee@bitcreed.us/src/empty-state.js']) {
    const src = readSource(relPath);
    check(`${relPath} is readable`, src.length > 0);
    const wraps = (src.match(/\.clutter_text\.line_wrap\s*=\s*true/g) || []).length;
    const clears = (src.match(
        /\.clutter_text\.ellipsize\s*=\s*Pango\.EllipsizeMode\.NONE/g) || []).length;
    check(`${relPath} sets line_wrap somewhere`, wraps > 0);
    check(`${relPath} clears ellipsize at least once per wrapping label`,
        clears >= wraps);
    check(`${relPath} imports Pango`, src.includes("from 'gi://Pango'"));
}

print('# property rows never truncate the key column');
{
    const src = readSource('usbee@bitcreed.us/src/popover.js');
    // With an ellipsize mode set, ClutterText reports a minimum width of 0 and
    // a squeezed row can cut the key too; ellipsize NONE without wrap pins the
    // minimum to the natural width instead.
    check('popover.js clears ellipsize on the key label',
        src.includes('keyLbl.clutter_text.ellipsize = Pango.EllipsizeMode.NONE'));
    check('popover.js clears ellipsize on the value label',
        /valLbl\.clutter_text\.ellipsize\s*=\s*Pango\.EllipsizeMode\.NONE/.test(src));
    check('popover.js top-aligns the key beside a wrapped value',
        /y_align:\s*Clutter\.ActorAlign\.START/.test(src));
}

print('# device-store.js has a Tier-0 issue tier');
{
    const src = readSource('usbee@bitcreed.us/src/device-store.js');
    check('device-store.js source is readable', src.length > 0);
    // Plan 05-02 — the Tier 0 / Tier 1 token decisions moved to the
    // bare-gjs tile-policy.js (unit-tested in tests/device-readers.test.js);
    // this module only maps them to gettext strings.
    check("device-store.js imports deriveChargingTier from './tile-policy.js'",
        /import\s*\{[^}]*\bderiveChargingTier\b[^}]*\}\s*from\s*'\.\/tile-policy\.js'/
            .test(src));
    // Quick task 261209-l9k — an ignored device's data_rate warning is
    // skipped, every other family still counts.
    check('hasIssue is the row-attention predicate over verdicts',
        /export function hasIssue\(device\)\s*\{\s*return hasWarningVerdict\(device, isDataRateIgnored\(device\) \? 'data_rate' : null\) \|\| hasLinkIssue\(device\);\s*\}/
            .test(src));
    // The previous interface generation's charging-diagnostic struct. The
    // name is built from two pieces so this file holds no literal of it.
    const oldDiag = 'charging' + '_diag';
    check('device-store.js reads no charging-diagnostic struct',
        !src.includes(oldDiag));
    check('device-store.js has a limited-charging tile subtitle',
        src.includes("_('%s — limited')"));
    check('device-store.js has a slow-link tile title',
        src.includes("_('Slow USB link')"));
    check('device-store.js shares formatRate with the popover',
        src.includes('formatRate(cap.negotiatedMbps)'));
    check('device-store.js exposes setDaemonTooNew', src.includes('setDaemonTooNew()'));

    // Quick task 260917-hkf — Tier 2 names a link CAPABILITY brand and
    // qualifies it, and the ranking is not duplicated here: it comes from
    // the zero-import module where it can really be unit-tested above.
    check('device-store.js delegates the tile ranking to link-verdict.js',
        src.includes('deriveCapabilityTile('));
    check('the capability brand title goes through gettext',
        src.includes("_('USB %s')"));
    check('the below-capability subtitle goes through gettext',
        src.includes("_('linked at %s')"));
    check('the unlinked subtitle goes through gettext',
        src.includes("_('not linked')"));
    check('the full-capability subtitle goes through gettext',
        src.includes("_('full capability')"));

    // Quick task 260915-ung — the pill must not report a measured zero while
    // the very first snapshot is still in flight.
    check('device-store.js has a loading branch in tileText',
        /case DaemonState\.RUNNING:[\s\S]*?if \(this\.awaitingFirstSnapshot\)[\s\S]*?_\('Loading…'\)/.test(src));
    check('the loading branch is guarded by the store getter',
        src.includes('if (this.awaitingFirstSnapshot)'));
    // deriveTileText is a pure function over a device array and must stay
    // ignorant of daemon lifecycle — several tiers above depend on that.
    // Slice the body out by hand: a lazy regex would run past the function
    // and match the getter further down the file.
    const deriveStart = src.indexOf('export function deriveTileText');
    const deriveBody = deriveStart < 0 ? ''
        : src.slice(deriveStart, src.indexOf('\n/**', deriveStart));
    check('deriveTileText stays unaware of the daemon lifecycle',
        deriveBody !== '' && !deriveBody.includes('awaitingFirstSnapshot'));
    // Quick task 260917-hkf — every tile title is now a gettext call, so no
    // tier may build one by template literal. The pre-change source DID
    // match this regex (verified before the change landed), so the guard is
    // not vacuous; the deriveBody !== '' conjunct keeps it that way if the
    // hand-slice above ever stops finding the function.
    check('no tier builds a tile title by string interpolation',
        deriveBody !== '' && !/title:\s*`/.test(deriveBody));
}

print('# popover.js captions the dedicated rows (SRC-01, D-07)');
{
    const src = readSource('usbee@bitcreed.us/src/popover.js');
    const menu = between(src, 'function populateDeviceRowMenu(', '\n}\n');
    const link = between(src, 'function buildLinkBlock(', '\n}\n');
    const pdo = between(src, 'function buildPdoListBlock(', '\n}\n');
    const battery = between(src, 'function buildBatteryBlock(', '\n}\n');
    const network = between(src, 'function buildNetworkBlock(', '\n}\n');
    const display = between(src, 'function buildDisplayBlock(', '\n}\n');
    const trust = between(src, 'function buildTrustRow(', '\n}\n');
    const tb = between(src, 'function buildThunderboltBlock(', '\n}\n');

    check('the PD contract row is captioned from contract_mv and requested_ma',
        menu.includes("sourceCaptionFor(device, ctx, ['power.contract_mv', 'power.requested_ma'])"));
    check('populateDeviceRowMenu passes ctx to buildPdoListBlock',
        menu.includes('buildPdoListBlock(detailBox, device, ctx)'));
    check('the non-PD Power mode row stays uncaptioned (typec.*)',
        /formatValueForKey\('typec\.power_op_mode', nonPdMode\)\)\);/
            .test(menu));
    check('buildPdoListBlock takes ctx',
        src.includes('function buildPdoListBlock(detailBox, device, ctx)'));
    check("the charger's PDO list is captioned from ['power.pdos']",
        pdo.includes("sourceCaptionFor(device, ctx, ['power.pdos'])"));
    // Quick task 261224-h7g: on a port that powers its partner the list is
    // the partner's, so neither the heading nor the caption names a charger.
    const pdoFlat = pdo.replace(/\s+/g, ' ');
    check('the PDO list asks pdoListOwner whose it is, once',
        pdoFlat.includes("pdoListOwner(device.sections?.power) === 'partner'")
        && pdoFlat.split('pdoListOwner(').length - 1 === 1);
    check("the partner's list is headed 'Partner PDOs', any other 'Charger PDOs'",
        /isPartner (?:\/\/ .*?)?\? _\('Partner PDOs'\) : _\('Charger PDOs'\)/
            .test(pdoFlat));
    check("the partner's list has no caption, any other the source caption",
        pdoFlat.includes(
            "isPartner ? null : sourceCaptionFor(device, ctx, ['power.pdos'])"));
    check('the individual PDO rows stay uncaptioned',
        pdo.split('sourceCaptionFor(').length - 1 === 1);
    check("the Link row's caption comes from ['link.speed_mbps']",
        link.includes("sourceCaptionFor(device, ctx, ['link.speed_mbps'])"));
    check('the Link row drops its caption when the "needs" sentence adds a figure',
        link.includes('linkCaptioned = false;')
        && link.includes("linkCaptioned ? sourceCaptionFor(device, ctx, ['link.speed_mbps']) : null"));
    check("the Capability row's caption comes from ['link.capable_speed_mbps']",
        link.includes("sourceCaptionFor(device, ctx, ['link.capable_speed_mbps'])"));
    check('the Link block captions only the Link and Capability rows',
        link.split('sourceCaptionFor(').length - 1 === 2);

    check("buildDisplayBlock's addRow takes a keys parameter",
        display.includes('const addRow = (key, value, keys = null) =>')
        && display.includes('keys === null ? null : sourceCaptionFor(device, ctx, keys)'));
    check('PnP ID passes its display key',
        display.includes("addRow(_('PnP ID'), parts.pnpId, ['display.pnp_id']);"));
    check('Top mode passes the three max keys',
        display.includes("['display.max_width_px', 'display.max_height_px', 'display.max_refresh_hz']"));
    check('Live mode passes the live keys only when the mode was read',
        display.includes("parts.liveModeStatus === 'read'\n        ? ['display.live_width_px', 'display.live_height_px', 'display.live_refresh_hz']\n        : null"));
    check('Connector passes no keys', display.includes("addRow(_('Connector'), connector);"));

    check('the battery summary is captioned from battery.capacity_pct',
        battery.includes("sourceCaptionFor(device, ctx, ['battery.capacity_pct'])"));
    check('the thresholds row is captioned from the two threshold keys',
        battery.includes("'battery.charge_end_threshold_pct'")
        && battery.includes("thresholdKeys.push('battery.charge_start_threshold_pct')")
        && battery.includes('sourceCaptionFor(device, ctx, thresholdKeys)'));
    check('the Ethernet row is captioned from speed and duplex',
        network.includes("['network.speed_mbps', 'network.duplex']"));
    check('the Ethernet caption needs the plain link text',
        network.includes('if (value === linkText) {'));
    check('the Errors row is captioned from the two error-count keys',
        network.includes("errorKeys.push('network.rx_errors_count')")
        && network.includes("errorKeys.push('network.tx_errors_count')")
        && network.includes('sourceCaptionFor(device, ctx, errorKeys)'));

    // Review WR-01: an over-current warning gets its own amber row near the
    // top, and the property loop does not render the count a second time.
    const loop = between(src, 'function buildPropertyLoop(', '\n}\n');
    check('popover.js imports faultRowText from verdict-text.js',
        /import \{[^}]*\bfaultRowText\b[^}]*\}\s*from '\.\/verdict-text\.js'/.test(src));
    check('populateDeviceRowMenu builds the fault row from the fault verdict and the kernel count',
        menu.includes("faultRowText(verdictOf(device, 'fault'),\n        sections.kernel?.over_current_count)"));
    check('the fault row key is amber (usbee-detail-warning)',
        /faultRow\.get_children\(\)\[0\]\.add_style_class_name\('usbee-detail-warning'\)/
            .test(menu));
    check('the fault row is captioned only from its captionKeys',
        menu.includes('fault.captionKeys === null ? null')
        && menu.includes('sourceCaptionFor(device, ctx, fault.captionKeys)'));
    check('the fault row renders after the charging rows and before the property loop',
        menu.indexOf('chargingRowText(') < menu.indexOf('faultRowText(')
        && menu.indexOf('faultRowText(') < menu.indexOf('buildPropertyLoop('));
    check('buildPropertyLoop skips kernel.over_current_count when the fault row renders',
        loop.includes("faultRowText(verdictOf(device, 'fault'),")
        && loop.includes("!(key === 'kernel.over_current_count' && faultShown)"));

    check('buildTrustRow and buildThunderboltBlock are found', trust !== '' && tb !== '');
    check('buildTrustRow never captions', !trust.includes('sourceCaptionFor'));
    check('buildThunderboltBlock never captions', !tb.includes('sourceCaptionFor'));

    // D-07: captions are display-only.
    for (const file of ['tile.js', 'notifier.js', 'verdict-text.js', 'device-store.js']) {
        const other = readSource(`usbee@bitcreed.us/src/${file}`);
        check(`${file} is readable`, other.length > 0);
        check(`${file} mentions neither sourceCaption nor sourceTokenOf`,
            !/sourceCaption|sourceTokenOf/.test(other));
    }
}

// --- Per-device ignore list (quick task 261209-l9k), source guards ---------

print('# the ignore list reaches the tile (261209-l9k)');
{
    const schema = readSource('usbee@bitcreed.us/schemas/org.gnome.shell.extensions.usbee.gschema.xml');
    const key = between(schema, '<key name="data-rate-ignores" type="a(ss)">', '</key>');
    check('the schema declares data-rate-ignores as a(ss)', key !== '');
    check('data-rate-ignores defaults to []', key.includes('<default>[]</default>'));

    const ignores = readSource('usbee@bitcreed.us/src/rate-ignores.js');
    check('rate-ignores.js is readable', ignores.length > 0);
    check('rate-ignores.js has no import statement', !/^import\s/m.test(ignores));

    const ext = readSource('usbee@bitcreed.us/extension.js');
    check("extension.js imports rateIgnoreKeySet from './src/rate-ignores.js'",
        /import\s*\{[^}]*\brateIgnoreKeySet\b[^}]*\}\s*from\s*'\.\/src\/rate-ignores\.js'/.test(ext));
    check('extension.js listens for changed::data-rate-ignores',
        ext.includes("'changed::data-rate-ignores'"));
    check('extension.js applies the key in an idle', ext.includes('GLib.idle_add('));
    check('extension.js registers the idle with the registry', ext.includes('addTimeout('));
    check('extension.js writes the set to the store', ext.includes('setRateIgnores('));

    const store = readSource('usbee@bitcreed.us/src/device-store.js');
    check('tileText marks the gated per-pass view',
        store.includes('markDataRateIgnored(gateEntries(this._devices'));

    const policy = readSource('usbee@bitcreed.us/src/tile-policy.js');
    check("tile-policy.js imports isDataRateIgnored from './rate-ignores.js'",
        /import\s*\{[^}]*\bisDataRateIgnored\b[^}]*\}\s*from\s*'\.\/rate-ignores\.js'/.test(policy));

    const verdict = readSource('usbee@bitcreed.us/src/link-verdict.js');
    const hint = between(verdict, 'export function isActionableBelowCapability(', '\n}\n');
    check('the l9j hint predicate reads the ignore marker',
        hint.includes('isDataRateIgnored(device)'));
}

print('# the per-device ignore switch (261209-l9k)');
{
    const src = readSource('usbee@bitcreed.us/src/popover.js');
    check('the switch label goes through gettext',
        src.includes("_('Ignore speed mismatch on this device')"));
    check('the serial-less subtitle goes through gettext',
        src.includes("_('No serial number, so this applies to every identical device')"));
    check('the switch reuses USBeeSwitchMenuItem',
        (src.match(/new USBeeSwitchMenuItem\(/g) || []).length >= 2);
    const menu = between(src, 'function populateDeviceRowMenu(', '\n}\n');
    check('populateDeviceRowMenu builds the switch',
        menu.includes('buildRateIgnoreSwitch(row, device, ctx)'));
    check('popover.js writes data-rate-ignores', src.includes("'data-rate-ignores'"));
    check('popover.js writes an a(ss) Variant', src.includes("new GLib.Variant('a(ss)'"));
    check('gatedSnapshot marks the per-pass view',
        src.includes('markDataRateIgnored(gateEntries(store.devices'));
    check('both rate captions ask rateCaptionStyleClass(link, ignored)',
        (src.match(/rateCaptionStyleClass\(link, ignored\)/g) || []).length >= 2);
    const switchFn = between(src, 'function buildRateIgnoreSwitch(', '\n}\n');
    check('buildRateIgnoreSwitch is found', switchFn !== '');
    check("the switch writes on 'toggled'", switchFn.includes("connect('toggled'"));

    const css = readSource('usbee@bitcreed.us/stylesheet.css');
    const sub = css.indexOf('.usbee-switch-subtitle');
    check('the stylesheet has .usbee-switch-subtitle', sub >= 0);
    check('.usbee-switch-subtitle comes before the link-verdict block',
        sub >= 0 && sub < css.indexOf('.usbee-link-below-capability'));
}

print('# ignored devices stay quiet and are listed in Preferences (261209-l9k)');
{
    const ext = readSource('usbee@bitcreed.us/extension.js');
    check('extension.js dismisses ignored data-rate notifications after applying',
        ext.includes('this._notifier?.dismissIgnoredRateNotifications()'));

    const client = readSource('usbee@bitcreed.us/src/dbus-client.js');
    check('dbus-client.js hands the notifier rateIgnoreKey',
        client.includes('rateIgnoreKey:'));

    const prefs = readSource('usbee@bitcreed.us/prefs.js');
    check("prefs.js imports from './src/rate-ignores.js'",
        prefs.includes("from './src/rate-ignores.js'"));
    check('prefs.js rebuilds on changed::data-rate-ignores',
        prefs.includes("'changed::data-rate-ignores'"));
    check('prefs.js writes an a(ss) Variant', prefs.includes("new GLib.Variant('a(ss)'"));
    check('prefs.js has the remove tooltip', prefs.includes("_('Stop ignoring this device')"));
    const close = between(prefs, "'close-request'", '});');
    check('the close-request handler disconnects at least two ids',
        (close.match(/\.disconnect\(/g) || []).length >= 2);
}

// --- Summary ----------------------------------------------------------------
print('');
if (failures === 0)
    print('ALL TESTS PASSED');
else
    print(`${failures} ASSERTION(S) FAILED`);

System.exit(failures === 0 ? 0 : 1);
