// SPDX-License-Identifier: GPL-3.0-or-later
// src/popover.js
//
// Stateless popover render functions called from src/tile.js on the
// menu's 'open-state-changed' signal (D-11 lazy populate, Pattern 2).
//
// v1.1.0 rewrite: replaced the Plan-01/02 stacked-bullets pattern with a
// per-device PopupSubMenuMenuItem accordion layout. Each row carries a
// class/driver-derived symbolic icon, a headline, and a chevron. Clicking
// a row expands its Adwaita-coherent labelled-property detail panel; clicking
// another row collapses the previous one (single-row accordion, UI-02).
//
// SECURITY INVARIANTS (preserved from v1.0):
//   - All daemon strings are rendered verbatim via .text = ... — NEVER via
//     markup APIs (untrusted session D-Bus data, T-01-02 / T-02-01 mitigation).
//   - section.removeAll() is the FIRST call (Pitfall C: never mutate while iterating).

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {buildEmptyStateItem, buildEmptyStateDetailsItem,
    buildDaemonNotInstalledItem, buildDaemonOutOfDateItem,
    buildDaemonTooNewItem, buildServiceNotSetUpItem} from './empty-state.js';
import {hasIssue, formatVolts, formatAmps, formatWatts} from './device-store.js';
import {batteryRowParts, nonPdPowerMode, trustedPower} from './charging-policy.js';
import {iconForDevice} from './device-icon.js';
import {countsAsUsbDevice, displayRowParts, gateEntries, groupInsertIndex, groupOrder,
    groupsContiguous, kindFlags, networkRowParts, thunderboltRowParts} from './entry-kinds.js';
import {formatValueForKey, labelForKey, sourceCaption} from './label-table.js';
import {dataLinkForPort, deriveAltMode, deriveHubInfo, deriveLinkInfo,
    deriveTopologyInfo, formatRate, isBuiltInDevice, maxPdoIndex,
    rateCaptionStyleClass, resolveHeadline, showsRateIgnoreSwitch,
    usbIdRowText} from './link-verdict.js';
import {propertyTierFor, shouldRenderProperty, shouldRenderPropertyValue,
    sourceTokenOf} from './property-policy.js';
import {isDataRateIgnored, markDataRateIgnored, rateIgnoreEntries,
    rateIgnoreIdentity, withRateIgnore, withoutRateIgnore} from './rate-ignores.js';
import {cableTrustVerdictText, chargingRowText, dataLinkRowText,
    dataRateCulpritText, displayVerdictText, faultRowText, formatMode,
    networkLinkRowText, trustFlagText, trustStateText}
    from './verdict-text.js';
import {flattenSections, verdictOf} from './wire-unpack.js';

// The trust flags the trust row names, in the order it names them, so
// the row reads the same on every render: design spec table 4.30, zero VID
// first, reserved current last. trustFlagText() knows exactly these nine
// codes; any other flag code is omitted.
const TRUST_FLAG_ORDER = [
    'zero_vid',
    'vid_unknown',
    'reserved_bits',
    'invalid_vdo_version',
    'invalid_termination',
    'epr_with_20v_max',
    'reserved_latency',
    'reserved_speed',
    'reserved_current',
];

// PDO kind annotations (design spec table 4.6). A closed map: `fixed`,
// `unknown` and any kind this build does not know add nothing, so a token is
// never printed raw beside the numbers. Plain concatenation rather than a
// template literal, because xgettext skips the msgid inside a `${}`.
function pdoKindSuffix(kind) {
    switch (kind) {
    case 'pps':
        return ' (PPS)';
    case 'battery':
        return ' (' + _('Battery') + ')';
    case 'variable':
        return ' (' + _('Variable') + ')';
    default:
        return '';
    }
}

/**
 * Empty a section AND forget everything USBee recorded about its contents
 * (quick task 260915-unh, D-7).
 *
 * Every section.removeAll() in this file goes through here, which is the
 * point. removeAll() calls destroy() on every item, so any inventory USBee
 * stashed on the section (_usbeeRows, _usbeeOwnedItems) describes finalised
 * objects the moment it returns. A stale inventory is exactly what would let
 * a later in-place update call isOpen / close() / destroy() on destroyed rows
 * — the "instance is invalid" class of session-level fault. Clearing it at
 * the one chokepoint makes that physically impossible rather than merely
 * unlikely: an inventory cannot outlive its rows when the only way to empty a
 * section also drops the inventory.
 *
 * Before the teardown, every item has its accordion handler detached and its
 * submenu forgotten by the tile's _openedSubMenu shim, so no populate path can
 * leave a signal or a shim reference bound to a destroyed PopupSubMenu (quick
 * task 261207-f8x).
 *
 * @param {PopupMenuSection} section
 */
function clearSection(section) {
    // CR-02: disconnect any per-row accordion handlers from the prior
    // populate before the teardown destroys the menu actors. Without this, a
    // stale 'open-state-changed' fired mid-rebuild (e.g. the user
    // double-clicks the tile while a row is mid-animation) can call .isOpen /
    // .close() on a destroyed PopupSubMenu, triggering an "instance is
    // invalid" gobject finalize error.
    //
    // Quick task 260915-unh (D-9). `_openedSubMenu` is created and written
    // ONLY by USBee's own _setOpenedSubMenu shim (tile.js), so USBee is also
    // responsible for forgetting a submenu it is about to destroy. Without
    // this the shim keeps a reference to a finalised PopupSubMenu and the
    // next row the user opens calls close() on it.
    //
    // This cleanup used to live in populateDeviceRows alone. It now runs here
    // for every populate path, including the six that never had it (empty,
    // loading, not installed, service missing, out of date, too new). The
    // 'lost' repaint (quick task 261207-f8x) is what made that gap reachable
    // from an open popover: it destroys a possibly expanded device row
    // through one of those six paths.
    for (const item of section._getMenuItems()) {
        detachAccordionHandler(item);
        section._usbeeForgetSubMenu?.(item.menu);
    }
    section.removeAll();
    section._usbeeRows = [];
    section._usbeeOwnedItems = null;
}

/**
 * Live read of the four filter keys (quick task 260915-unh).
 *
 * Extracted so the full-rebuild path and the in-place update path cannot
 * drift apart on what "the current filters" means. Still a live read on every
 * call — the D-11 lazy-rebuild discipline is unchanged.
 *
 * @param {Gio.Settings} settings
 * @returns {{hideEmpty: boolean, showHubs: boolean, showTech: boolean,
 *   hideBuiltin: boolean}}
 */
function readFilterFlags(settings) {
    return {
        // PREFS-04 consumer — live read on every popover open (D-11 lazy-rebuild).
        // The filter compares the Devices6 category and status tokens
        // `typec_port` / `empty` (design spec tables 4.1 and 4.2).
        hideEmpty:   settings.get_boolean('hide-empty-ports'),
        showHubs:    settings.get_boolean('show-hubs'),
        // Quick task 260526-c6p — live read parallel to the two above. Gates
        // the technical tier of src/property-policy.js inside buildDeviceRow's
        // generic property loop.
        showTech:    settings.get_boolean('show-technical-details'),
        // Quick task 260915-i4w — same live-read discipline as the three above.
        hideBuiltin: settings.get_boolean('hide-builtin-devices'),
    };
}

/**
 * Compose the three filters and the grouped, issue-first order (quick task
 * 260915-unh; grouping since Phase 7, DSP-02, TB-02).
 *
 * Extracted from populateDeviceRows verbatim so both render paths agree on
 * which devices are visible and in what order.
 *
 * Takes the Features-gated entries (gatedSnapshot), not the store, so an
 * entry whose kind the daemon does not list never reaches a filter, a row
 * or the header count (KIND-01, D-02).
 *
 * The order comes from groupOrder() (src/entry-kinds.js): a dock, the
 * devices behind it and a monitor are listed right after the USB-C port they
 * hang off, and the issue-first rule applies per group, so an issue on any
 * member lifts the whole group. A member whose port a filter hid stays at
 * its own position, ungrouped.
 *
 * @param {object[]} gated  gatedSnapshot().devices.
 * @param {object} flags  readFilterFlags() result.
 * @param {Map<string, object>} byId  gatedSnapshot().byId (the whole gated
 *   store, so a hidden entry still resolves a Thunderbolt chain).
 * @returns {{devices: object[], anchors: Map<string, string>}}  Filtered,
 *   ordered copy (never the store's own array), and each grouped member's
 *   root id.
 */
function visibleDevices(gated, flags, byId) {
    let devices = gated;
    if (flags.hideEmpty)
        devices = devices.filter(d => !(d.category === 'typec_port' && d.status === 'empty'));
    // Quick task 260905-b0s: a hub with an issue is shown even when hubs are
    // hidden (consumer spec section 6). The issue is the daemon's own
    // finding on the hub: a `data_rate` verdict of severity `warning`, or the
    // `hub_power` verdict `over_budget` (a notice that still earns the row
    // treatment). Hiding such a hub would leave a default-config user with
    // an issue count in the header and no row to open. A `below_capability`
    // hub (the common, benign case) stays hidden.
    if (!flags.showHubs)
        devices = devices.filter(d => d.category !== 'hub' || hasIssue(d));
    // Quick task 260915-i4w — hide hardware soldered into the machine. The
    // test is the daemon's own `mount == 'fixed'` (see isBuiltInDevice); an
    // absent mount is never treated as built-in. The `|| hasIssue(d)` escape
    // hatch is the one the hub filter above already carries, for the same
    // reason (260905-b0s): the header subtitle counts issues, so hiding an
    // issue-carrying row would report a fault with no row to open it.
    //
    // The three filters are independent predicates over the same list, so
    // they compose in any order rather than conflicting — and they do not
    // overlap: hide-empty-ports only ever matches `typec_port` rows, which
    // carry no `identity.mount` and so are never built-in.
    if (flags.hideBuiltin)
        devices = devices.filter(d => !isBuiltInDevice(d) || hasIssue(d));

    // UI-03 — Issue-first stable sort, now per group (DSP-02, TB-02): a
    // group with an issue anywhere floats to the top; equal keys preserve
    // insertion order.
    return groupOrder(devices, byId, hasIssue);
}

/**
 * The per-pass render context every row builder takes (Plan 05-06).
 *
 * `byId` covers the WHOLE store, not just the visible rows: a hidden hub's
 * headline must still resolve for the culprit sentence, the tree-top walk
 * and the Type-C port's data-link lookup (consumer spec sections 6 and 7).
 *
 * `battery` is the Features gate for the battery block (CHG-01): whether
 * the running daemon lists `battery`, never a version check. `kinds` is the
 * same gate for the Phase 7 entry kinds (KIND-01): kindFlags() over
 * Features. `byId` is built from the gated entries, so a culprit sentence or
 * a tree walk never names an entry the gate dropped.
 *
 * `anchors` maps each grouped member's id to the id of the row it is listed
 * under (visibleDevices); a member row is indented (applyRowGrouping).
 *
 * @param {DeviceStore} store
 * @param {object} flags  readFilterFlags() result.
 * @param {{kinds: object, devices: object[], byId: Map<string, object>}}
 *   snapshot  gatedSnapshot() result for the same pass.
 * @param {Map<string, string>} anchors  visibleDevices().anchors.
 * @param {?Gio.Settings} settings  The extension's GSettings, which the
 *   per-row "Ignore speed mismatch" switch writes (quick task 261209-l9k).
 *   It is never part of the row fingerprint.
 * @returns {{showTech: boolean, showHubs: boolean, battery: boolean,
 *   sources: boolean, kinds: object, byId: Map<string, object>,
 *   anchors: Map<string, string>, settings: ?Gio.Settings}}
 */
function buildRenderContext(store, flags, snapshot, anchors, settings) {
    return {
        showTech: flags.showTech,
        showHubs: flags.showHubs,
        battery: store.hasFeature('battery'),
        // Source captions render only when the daemon lists them (D-05).
        sources: store.hasFeature('sources'),
        kinds: snapshot.kinds,
        byId: snapshot.byId,
        anchors: anchors instanceof Map ? anchors : new Map(),
        settings: settings ?? null,
    };
}

/**
 * The store entries as the running daemon's Features allow them, read once
 * per render pass (KIND-01, D-02). Every reader of a pass (the filters, the
 * byId map, the rows, the header count) takes its entries from here, so no
 * row builder needs a flag check of its own.
 *
 * @param {DeviceStore} store
 * @returns {{kinds: object, devices: object[], byId: Map<string, object>}}
 *   kindFlags() result, the gateEntries() view of store.devices, and that
 *   view by id.
 */
function gatedSnapshot(store) {
    const kinds = kindFlags(name => store.hasFeature(name));
    // The ignored devices are marked on this per-pass view, so the filters,
    // byId, the rows, the header count and the fingerprint all see the same
    // marker (quick task 261209-l9k D-03). store.devices stays wire data.
    const devices = markDataRateIgnored(gateEntries(store.devices, kinds), store.rateIgnoreKeys);
    const byId = new Map();
    for (const device of devices) {
        if (typeof device?.id === 'string')
            byId.set(device.id, device);
    }
    return {kinds, devices, byId};
}

/**
 * Resolve an entry id to its headline through the render context, for the
 * verdict sentences that name another entry. null when the store does not
 * hold it.
 *
 * @param {object} ctx  buildRenderContext() result.
 * @returns {function(string): ?string}
 */
function headlineResolver(ctx) {
    return id => ctx.byId.get(id)?.headline ?? null;
}

/**
 * Wire the single-row accordion constraint on one row (UI-02).
 *
 * The handler iterates `section._usbeeRows` — the LIVE inventory — rather
 * than a captured array (quick task 260915-unh). A captured array would hold
 * references to rows the in-place update has since destroyed, which is the
 * same "instance is invalid" fault CR-02 / T-03-04 guard on the rebuild path.
 *
 * The signal id is stashed on the row so detachAccordionHandler() can
 * disconnect it before the row's menu actor is destroyed (CR-02 mitigation,
 * T-03-04 mitigation).
 *
 * @param {PopupMenuSection} section
 * @param {PopupMenu.PopupSubMenuMenuItem} row
 */
function attachAccordionHandler(section, row) {
    const sigId = row.menu.connect('open-state-changed', (_menu, open) => {
        if (!open) return;
        for (const other of (section._usbeeRows || [])) {
            // Defensive: other.menu may have been destroyed by a
            // concurrent rebuild before this handler ran.
            if (other !== row && other.menu && other.menu.isOpen)
                other.menu.close(/* animate */ true);
        }
    });
    row._usbeeAccordionSigId = sigId;
}

/**
 * Disconnect a row's accordion handler, if it still has one (CR-02).
 *
 * Safe to call on any menu item, including ones that never carried a handler
 * — the rebuild cleanup loop runs over whatever the section happens to hold.
 *
 * @param {PopupMenu.PopupBaseMenuItem} row
 */
function detachAccordionHandler(row) {
    if (row._usbeeAccordionSigId && row.menu) {
        row.menu.disconnect(row._usbeeAccordionSigId);
        row._usbeeAccordionSigId = 0;
    }
}

/**
 * Render the device list as an accordion of PopupSubMenuMenuItem rows.
 *
 * Called from tile.js every time the popover opens (D-11 lazy-rebuild).
 * Signal connections on each sub-menu's 'open-state-changed' are tracked
 * per-row in `row._usbeeAccordionSigId` and explicitly disconnected before
 * the next section.removeAll() so a stale signal cannot fire on a finalised
 * menu object during a rebuild (CR-02 mitigation).
 *
 * UI-03 issue-first sort is a stable sort: Array.prototype.sort is stable
 * in SpiderMonkey (GJS, ES2019+), so daemon-emit order is preserved within
 * each bucket.
 *
 * @param {PopupMenuSection} section  The section to populate.
 * @param {DeviceStore} store         Current device snapshot.
 * @param {Extension} extension       USBee extension instance (for GSettings).
 * @returns {{count: number, usbOnly: boolean, issues: number}}  Every
 *   rendered row, whether all of them count as USB devices
 *   (countsAsUsbDevice), and how many rows carry an issue — the header
 *   subtitle reports the latter.
 */
export function populateDeviceRows(section, store, extension) {
    // Must be first — never mutate while iterating (Pitfall C). clearSection()
    // detaches the accordion handlers (CR-02) and forgets the shim-owned
    // submenu (260915-unh D-9) before the teardown.
    clearSection(section);

    const settings = extension.getSettings();
    const flags = readFilterFlags(settings);
    const snapshot = gatedSnapshot(store);
    const {devices, anchors} = visibleDevices(snapshot.devices, flags, snapshot.byId);

    if (devices.length === 0) {
        // An empty list after filtering is a different fact from an empty
        // bus. Saying "No USB devices attached" when the user's own filters
        // are what emptied the list is simply false, and the Options
        // switches that caused it are one row below — so name the cause.
        // Counted on the gated list: entries the Features gate dropped are
        // not on screen for any filter to have hidden.
        const emptiedByFilters = snapshot.devices.length > 0;
        const placeholder = new PopupMenu.PopupMenuItem(
            emptiedByFilters
                ? _('All devices hidden by the current filters')
                : _('No USB devices attached'),
            {reactive: false, can_focus: false},
        );
        section.addMenuItem(placeholder);
        // Record the placeholder as OURS (D-7). The asymmetry with the rows
        // path below is deliberate and load-bearing: it is what lets
        // updateDeviceRowsInPlace tell "our own placeholder is on screen, so
        // a filter change may legitimately bring rows back" apart from
        // "something that is not ours is on screen — do not touch it", which
        // is quick task 260915-ung's Loading… row and any future single-item
        // state.
        section._usbeeRows = [];
        section._usbeeOwnedItems = [placeholder];
        return {count: 0, usbOnly: true, issues: 0};
    }

    // Build one accordion row per device and wire the single-open constraint.
    const ctx = buildRenderContext(store, flags, snapshot, anchors, settings);
    const rows = [];
    for (const device of devices) {
        const row = buildDeviceRow(device, ctx);
        section.addMenuItem(row);
        rows.push(row);
    }

    // UI-02 — Single-row accordion: when a row opens, close all others.
    for (const row of rows)
        attachAccordionHandler(section, row);

    // USBee-owned bookkeeping on the section — the same `_usbee*` convention
    // row._usbeeAccordionSigId already follows, NOT Shell internals.
    // _usbeeRows and _usbeeOwnedItems are deliberately the SAME array object,
    // so the splices the in-place path performs keep the ownership token
    // accurate with no extra write.
    section._usbeeRows = rows;
    section._usbeeOwnedItems = rows;
    return {
        // D-09: the header counts every listed row; usbOnly says whether all
        // of them are USB devices, so the header can say "USB devices"
        // (monitors and Thunderbolt routers are listed but are not USB
        // devices, WR-05). Issues count every row.
        count: devices.length,
        usbOnly: devices.every(countsAsUsbDevice),
        issues: devices.filter(hasIssue).length,
    };
}

/**
 * Update the device list IN PLACE instead of rebuilding it (quick task
 * 260915-unh).
 *
 * The rebuild path destroys every row, and destroying a PopupSubMenuMenuItem
 * destroys its submenu with it (its _init connects 'destroy' to
 * this.menu.destroy()), so an expanded detail panel collapses and the
 * St.ScrollView loses its offset. A filter change must not collapse what the
 * user is reading, and neither must a store change: tile.js calls this on
 * every store 'changed' while the popover is open (Plan 05-06), so a
 * hotplug inserts or removes just that row and a verdict change repaints
 * just the rows whose fingerprint moved.
 *
 * @param {PopupMenuSection} section
 * @param {DeviceStore} store
 * @param {Extension} extension
 * @returns {?{count: number, usbOnly: boolean, issues: number}}  Every
 *   visible row, whether all of them count as USB devices
 *   (countsAsUsbDevice), and how many rows carry an issue — or
 *   **null**, meaning "the section is not showing the
 *   device-row branch: nothing was read and nothing was changed". A null
 *   tells the caller to leave the header alone, because the surface the
 *   header describes is not on screen.
 */
export function updateDeviceRowsInPlace(section, store, extension) {
    const settings = extension.getSettings();
    const flags = readFilterFlags(settings);

    // Ownership gate (D-7) — before anything else, and before any read of
    // _usbeeRows. The section's live items must be identity-equal, IN ORDER,
    // to the inventory populateDeviceRows recorded. Identity is the point: a
    // length check would pass for a same-sized set of DIFFERENT (already
    // finalised) objects, and only identity proves the recorded rows are the
    // live ones.
    //
    // clearSection() nulls the token at every teardown site, so a section
    // holding quick task 260915-ung's Loading… row fails this check and is
    // left strictly alone. That row is why the gate exists: ung renders it
    // from INSIDE case DaemonState.RUNNING, so daemonState alone cannot
    // distinguish it. Any future single-item state is covered with no change
    // here. `_getMenuItems()` is already used for exactly this purpose at the
    // top of populateDeviceRows, so this adds no new private surface.
    const owned = section._usbeeOwnedItems;
    const live = section._getMenuItems();
    if (!Array.isArray(owned) || owned.length !== live.length)
        return null;
    for (let i = 0; i < owned.length; i++) {
        if (owned[i] !== live[i])
            return null;
    }

    const rows = section._usbeeRows || [];
    if (rows.length === 0) {
        // The gate above has proved OUR placeholder is what is on screen, and
        // a filter change must be able to bring rows back. Without that gate
        // this single line is exactly how 260915-ung's Loading… row would get
        // replaced by _('No USB devices attached') — the flash that task
        // exists to remove.
        return populateDeviceRows(section, store, extension);
    }

    const snapshot = gatedSnapshot(store);
    const {devices, anchors} = visibleDevices(snapshot.devices, flags, snapshot.byId);
    if (devices.length === 0) {
        // Delegate so the "hidden by the current filters" placeholder and its
        // wording live in exactly one place.
        return populateDeviceRows(section, store, extension);
    }

    const ctx = buildRenderContext(store, flags, snapshot, anchors, settings);
    const wanted = new Map(devices.map(d => [d.id, d]));

    // Remove rows whose device is no longer visible. The order is the
    // mitigation (D-9, T-unh-02): detach first so nothing can fire
    // mid-teardown; then forget the shim-owned _openedSubMenu reference,
    // because leaving it pointing at a submenu about to be finalised is what
    // makes the NEXT row the user opens call close() on a dead object — the
    // dangling reference the old teardown left behind; then close; then
    // destroy. close() is called as well, but the mitigation deliberately
    // does NOT depend on upstream close() notifying the top menu, which
    // cannot be verified on this machine.
    for (let i = rows.length - 1; i >= 0; i--) {
        const row = rows[i];
        if (wanted.has(row._usbeeDeviceId)) continue;
        detachAccordionHandler(row);
        section._usbeeForgetSubMenu?.(row.menu);
        if (row.menu?.isOpen)
            row.menu.close(false);
        rows.splice(i, 1);
        row.destroy();
    }

    // Insert rows for newly visible devices, walking `devices` in ascending
    // index order. Survivors are not re-sorted, so their order can differ
    // from groupOrder()'s: groupInsertIndex puts a new member right after its
    // root's group and never splits a group with a new root, so an indent
    // never claims an unrelated row as its parent (WR-02).
    // _getMenuItems() maps box children to _delegate and keeps only
    // PopupBaseMenuItem / PopupMenuSection — a submenu's delegate is a
    // PopupSubMenu (a PopupMenuBase), so it is filtered out and the array
    // index equals the section position (46:827 / 50:933). addMenuItem
    // inserts the row actor and menuItem.menu.actor below the same
    // beforeItem, preserving row-then-submenu order (46:765 / 50:865).
    const present = new Set(rows.map(r => r._usbeeDeviceId));
    for (let index = 0; index < devices.length; index++) {
        const device = devices[index];
        if (present.has(device.id)) continue;
        const at = groupInsertIndex(rows.map(r => r._usbeeDeviceId), device.id,
            index, ctx.anchors);
        const row = buildDeviceRow(device, ctx);
        section.addMenuItem(row, at);
        rows.splice(at, 0, row);
        attachAccordionHandler(section, row);
    }

    // A survivor can also become a member, or lose its root's position, as
    // anchors change. Moving it in place is not an option (moveMenuItem moves
    // the row actor but not its submenu's), so when a member row no longer
    // follows its group, rebuild: a collapsed panel is better than an indent
    // that names the wrong parent (WR-02).
    if (!groupsContiguous(rows.map(r => r._usbeeDeviceId), ctx.anchors))
        return populateDeviceRows(section, store, extension);

    // Refresh the SURVIVING rows whose content changed (Plan 05-06, RESEARCH
    // Pitfall 2): a hotplug elsewhere in the tree, a verdict change, a
    // show-technical-details or show-hubs toggle. The fingerprint covers
    // every input a row renders from, so an unchanged row is left strictly
    // alone. A changed one keeps its actor: applyRowHeader rewrites the
    // collapsed row in place, and populateDeviceRowMenu empties only the
    // submenu's own content, so a panel the user has open STAYS open (D-5).
    // Surviving rows are deliberately not re-sorted — moving the row being
    // read would be the very collapse this path exists to avoid.
    for (const row of rows) {
        const device = wanted.get(row._usbeeDeviceId);
        if (!device) continue;
        const fingerprint = rowFingerprint(device, ctx);
        if (fingerprint !== null && fingerprint === row._usbeeFingerprint)
            continue;
        applyRowHeader(row, device);
        applyRowGrouping(row, ctx.anchors.has(device.id));
        populateDeviceRowMenu(row, device, ctx);
        row._usbeeFingerprint = fingerprint;
    }

    return {
        // D-09: the header counts every listed row; usbOnly says whether all
        // of them are USB devices, so the header can say "USB devices"
        // (monitors and Thunderbolt routers are listed but are not USB
        // devices, WR-05). Issues count every row.
        count: devices.length,
        usbOnly: devices.every(countsAsUsbDevice),
        issues: devices.filter(hasIssue).length,
    };
}

/**
 * A PopupSwitchMenuItem that does NOT dismiss the popover when it is clicked
 * (quick task 260915-unh, D-1).
 *
 * Nothing in USBee asked for the dismissal; it is the Shell's default for an
 * activated menu item and USBee merely inherited it. The inherited
 * PopupSwitchMenuItem.activate() toggles the switch and then chains to
 * super.activate() for every event EXCEPT a KEY_PRESS of Clutter.KEY_space.
 * That chain runs: PopupBaseMenuItem.activate() emits 'activate' ->
 * PopupMenuBase._connectItemSignals() connected it with
 * GObject.ConnectFlags.AFTER to itemActivated() -> _getTopMenu().close().
 * The Options rows live in the toggle's own menu, so _getTopMenu() walks up
 * to the Quick Settings menu and closes the entire panel: one click on a
 * filter switch and the surface the user was reading is gone.
 *
 * Upstream already exempts one case, with the comment "we allow pressing
 * space to toggle the switch without closing the menu". The intent is
 * therefore not in dispute — it simply was never extended to the pointer,
 * and a mouse click is never that exception. This override extends the same
 * intent by toggling and stopping; it deliberately does NOT chain to
 * super.activate().
 *
 * Upstream source says the toggle alone is enough to keep the GSettings
 * write working, because toggle() emits 'toggled' on both versions in the
 * declared range (46 emits directly from toggle(); 50 delegates to
 * this._switch.toggle() and wires the switch's notify::state to _onToggled,
 * which emits). This code deliberately does NOT depend on that. The Shell's
 * JavaScript is absent from this machine's disk and from every installed
 * .gresource, so the claim was read from upstream rather than verified here,
 * and the behaviour is unobservable without a Shell restart — resting all
 * four filter switches on it would be an unforced bet. The override
 * therefore also calls USBee's own _usbeeOnActivate hook, which performs the
 * write itself (D-8). Whichever path runs first does the write; the other
 * finds the key already at that value and returns. Exactly one write either
 * way, and the switches keep working whichever is true.
 *
 * D-2: upstream guards its toggle with `if (this._switch.mapped)`. That is
 * not reproduced here. `_switch` is a private field, and the only thing that
 * unmaps it is setStatus(), which USBee never calls — so an unconditional
 * toggle() is correct for this codebase and touches no internal.
 */
const USBeeSwitchMenuItem = GObject.registerClass(
class USBeeSwitchMenuItem extends PopupMenu.PopupSwitchMenuItem {
    activate(_event) {
        this.toggle();
        // `state` is the public read side, and the same one the `changed::`
        // handler below already compares against.
        this._usbeeOnActivate?.(this.state);
    }
});

/**
 * Build the popover's collapsible "Options" submenu — the same filter
 * switches the preferences window carries, one click from the device list
 * instead of a window launch away (quick task 260915-i4w).
 *
 * Each switch is two-way bound to its GSettings key: toggling the row writes
 * the key, and an external write — the preferences window, `gsettings set`,
 * dconf-editor — moves the row. The `syncing` latch below is what keeps the
 * settings->row direction from feeding back into the row->settings one.
 *
 * That latch is LOAD-BEARING on the Shell this machine runs, not a
 * precaution (quick task 260915-unh). The earlier revision of this comment
 * speculated that setToggleState() sets the underlying switch without
 * emitting 'toggled'; that speculation is now settled and it is FALSE on
 * Shell 50, where setToggleState() is `this.set({state})` -> the item's
 * `state` setter -> `this._switch.set({state})` -> notify::state ->
 * _onToggled() -> emits 'toggled'. (On 46 it genuinely does not emit.) So
 * without the latch two bound surfaces would write to each other in a loop —
 * a dconf write storm — on the current Shell, today. Read from upstream
 * source rather than verified here, which is why the write path below does
 * not depend on any single emission (D-8).
 *
 * Every handler is registered with the SignalRegistry, so disable() releases
 * both the per-row 'toggled' connections and the GSettings 'changed::' ones
 * (D-14). `settings` is also kept alive by those closures.
 *
 * @param {Gio.Settings} settings    The extension's GSettings.
 * @param {SignalRegistry} registry  Lifecycle registry for the handlers.
 * @returns {PopupMenu.PopupSubMenuMenuItem}  The collapsed Options submenu.
 */
export function buildOptionsSection(settings, registry) {
    const item = new PopupMenu.PopupSubMenuMenuItem(_('Options'), true);
    item.icon.icon_name = 'view-list-symbolic';

    // The `hide-*` keys are shown with their own polarity rather than
    // inverted into a "Show ..." phrasing, so each switch reads word for
    // word like its preferences-window twin — two names for one setting is
    // how a user ends up believing there are two settings.
    const toggles = [
        ['hide-empty-ports',       _('Hide empty USB-C ports')],
        ['hide-builtin-devices',   _('Hide built-in devices')],
        ['show-hubs',              _('Show USB hubs')],
        ['show-technical-details', _('Show technical details')],
    ];

    for (const [key, label] of toggles) {
        const row = new USBeeSwitchMenuItem(
            label, settings.get_boolean(key));

        let syncing = false;

        // The row->settings write, reachable from BOTH directions (D-8).
        // The 'toggled' signal below is the normal path, and also carries an
        // external setToggleState() write; the activate() override's
        // _usbeeOnActivate hook is the fallback that keeps the switches
        // working if toggle() does not emit on some Shell in the declared
        // range. The idempotence check is what makes running both harmless —
        // whichever fires first performs the write, and the second sees the
        // key already at `state` and returns. The `syncing` latch guards
        // BOTH entry points, so the settings->row direction can never feed
        // back into this one.
        const writeKey = (state) => {
            if (syncing) return;
            if (settings.get_boolean(key) === state) return;
            settings.set_boolean(key, state);
        };

        const toggledId = row.connect('toggled', (_row, state) => writeKey(state));
        registry.addSignal(row, toggledId);

        // Second entry point, invoked by the USBeeSwitchMenuItem override.
        row._usbeeOnActivate = writeKey;

        const changedId = settings.connect(`changed::${key}`, () => {
            const value = settings.get_boolean(key);
            if (row.state === value) return;
            syncing = true;
            row.setToggleState(value);
            syncing = false;
        });
        registry.addSignal(settings, changedId);

        item.menu.addMenuItem(row);
    }

    return item;
}

/**
 * Render the "installed but stopped" empty state — the one that carries the
 * Start button (quick task 260910-myu).
 *
 * TWO items, not one (quick task 260915-unf): the state item, then the
 * collapsed "Show details" disclosure holding the manual systemctl fallback.
 * The disclosure is a sibling in this section rather than a child of the
 * state item — a PopupSubMenuMenuItem belongs in a section, which is exactly
 * how the device rows already carry theirs.
 *
 * @param {PopupMenuSection} section
 */
export function populateEmptyState(section) {
    clearSection(section);
    section.addMenuItem(buildEmptyStateItem());
    section.addMenuItem(buildEmptyStateDetailsItem());
}

/**
 * Render the transient "daemon is up, first snapshot not back yet" row (quick
 * task 260915-ung). Reached from tile.js while store.awaitingFirstSnapshot is
 * true — otherwise the list would read "No USB devices attached" about devices
 * nobody has counted.
 *
 * Deliberately NOT an empty-state item: this is a passing moment, not one of
 * the daemon-missing states, so it carries no command row and no button.
 * Shares its msgid with the tile pill (src/device-store.js tileText) — two
 * names for one state is how a user comes to believe there are two states.
 *
 * @param {PopupMenuSection} section
 */
export function populateLoadingState(section) {
    // Must be first — never mutate while iterating (Pitfall C). Routed
    // through the chokepoint so this row can never leave a stale row
    // inventory behind it (quick task 260915-unh, D-7).
    clearSection(section);
    section.addMenuItem(new PopupMenu.PopupMenuItem(
        _('Loading…'), // U+2026
        {reactive: false, can_focus: false},
    ));
}

/**
 * Render the "daemon not installed" empty state (quick task 260526-i7q).
 * Wired from tile.js _rebuildPopover() when the daemon is not running and
 * probeInstallState() returns InstallState.NOT_INSTALLED — no unit file
 * anywhere AND no `usbeehived` on PATH.
 *
 * @param {PopupMenuSection} section
 */
export function populateNotInstalledState(section) {
    clearSection(section);
    section.addMenuItem(buildDaemonNotInstalledItem());
}

/**
 * Render the "binary installed, service not set up" empty state (quick task
 * 260910-myu). Wired from tile.js when probeInstallState() returns
 * InstallState.SERVICE_MISSING — `usbeehived` is on PATH but no unit file
 * exists, so the user needs SETUP_CMD rather than another `cargo install`.
 *
 * @param {PopupMenuSection} section
 */
export function populateServiceNotSetUpState(section) {
    clearSection(section);
    section.addMenuItem(buildServiceNotSetUpItem());
}

/**
 * Render the "daemon out of date" empty state (COMPAT-02).
 * Wired from tile.js when store.daemonState is DaemonState.OUT_OF_DATE.
 * Mirrors the populateEmptyState shape but uses the dedicated copy
 * landed in src/empty-state.js by Plan 04-01.
 *
 * @param {PopupMenuSection} section
 * @param {string} detectedVersion  Version the daemon reported; '' when it
 *   could not be read (the item then renders "detected unknown").
 */
export function populateOutOfDateState(section, detectedVersion = '') {
    clearSection(section);
    section.addMenuItem(buildDaemonOutOfDateItem(detectedVersion));
}

/**
 * Render the "daemon is NEWER than this extension" empty state (quick task
 * 260905-b0s §D-7). Wired from tile.js when store.daemonState is
 * DaemonState.TOO_NEW — i.e. the bus name is owned, the proxy for this
 * build's interface generation could not read a Version, and introspection
 * found a higher generation.
 *
 * Distinct from populateOutOfDateState because the actionable component is
 * the opposite one: telling this user to `cargo install usbeehive` would
 * change nothing.
 *
 * @param {PopupMenuSection} section
 */
export function populateTooNewState(section) {
    clearSection(section);
    section.addMenuItem(buildDaemonTooNewItem());
}

/**
 * Build one accordion row for a device.
 *
 * Uses PopupSubMenuMenuItem (the gnome-shell widget from bluetooth.js /
 * network.js) so the row carries a built-in icon slot (.icon), a title
 * label (.label), and a sub-menu (.menu) whose content panel is built as
 * a single non-reactive PopupBaseMenuItem containing a vertical St.BoxLayout
 * of labelled property rows (UI-05 Adwaita-coherent detail panel).
 *
 * Value-column labels use .text = (never .set_markup) — T-01-02 mitigation.
 *
 * @param {object} device  Unpacked store entry (six core strings plus
 *   `sections`).
 * @param {object} ctx  buildRenderContext() result. `ctx.showTech` gates the
 *   technical tier of the generic property loop (src/property-policy.js);
 *   the dedicated blocks render unconditionally.
 * @returns {PopupMenu.PopupSubMenuMenuItem}
 */
function buildDeviceRow(device, ctx) {
    // Second arg `true` enables the built-in .icon slot on the row. The
    // label text is applyRowHeader()'s to set, like everything else on the
    // collapsed row.
    const row = new PopupMenu.PopupSubMenuMenuItem('', true);
    row.add_style_class_name('usbee-device-row');

    // Keyed on the daemon's own device identity (D-3) — the same `id` that
    // src/dbus-client.js resolves verdicts and device changes by, so the
    // in-place update invents no new identity.
    row._usbeeDeviceId = device.id;
    applyRowHeader(row, device);
    applyRowGrouping(row, ctx.anchors.has(device.id));
    populateDeviceRowMenu(row, device, ctx);
    row._usbeeFingerprint = rowFingerprint(device, ctx);
    return row;
}

/**
 * Everything a row renders from, as one comparable string (Plan 05-06).
 *
 * The device entry, the two flags that change a row's content, and every
 * input a row reads from ANOTHER entry: the topology captions (an anchor's
 * headline), the Type-C port's data-link verdict (which lives on the entry
 * attached to the port, so unplugging that entry changes the port row) and
 * the limiting hub's headline in the culprit sentence. Without those, a
 * change elsewhere in the store would leave a stale row behind.
 *
 * null when the entry cannot be serialised (it never should be: unpacked
 * entries are plain JSON-shaped data). null never compares equal, so such a
 * row is simply always repainted rather than never.
 *
 * @param {object} device  Unpacked store entry.
 * @param {object} ctx  buildRenderContext() result.
 * @returns {?string}
 */
function rowFingerprint(device, ctx) {
    try {
        const limitingHubId = deriveLinkInfo(device).limitingHubId;
        return JSON.stringify({
            device,
            showTech: ctx.showTech,
            // The Features gate: a row repaints when it changes.
            battery: ctx.battery,
            // The source-caption gate: a late Features re-read that turns
            // `sources` on repaints the open rows (RESEARCH Pitfall 6).
            sources: ctx.sources,
            // The Phase 7 Features flags: a late Features re-read
            // (applyFeatures emits 'changed') repaints the open rows (D-03).
            kinds: ctx.kinds,
            showHubs: ctx.showHubs,
            topo:     deriveTopologyInfo(device, ctx.byId),
            dataLink: device.category === 'typec_port'
                ? dataLinkForPort(device, ctx.byId) ?? null : null,
            // The group a row is listed under: a regroup repaints the
            // indent and the caption (RESEARCH Pitfall 10).
            anchor: ctx.anchors?.get(device.id) ?? null,
            limitingHub: limitingHubId === null
                ? null : headlineResolver(ctx)(limitingHubId),
        });
    } catch (_e) {
        return null;
    }
}

/**
 * Write everything the COLLAPSED row shows: the headline, the icon, the
 * issue border and the trailing rate caption (Plan 05-06).
 *
 * Idempotent, so the in-place refresh can call it again on a surviving row:
 * the issue class is toggled rather than only added, and a previous rate
 * caption is destroyed before the current one is inserted, which keeps one
 * `color` class per label instead of an accumulation.
 *
 * @param {PopupMenu.PopupSubMenuMenuItem} row
 * @param {object} device  Unpacked store entry.
 */
function applyRowHeader(row, device) {
    // Quick task 260905-b0s §D-6: `identity.product_db` fills in only for a
    // device that publishes no product string at all. It never overrides a
    // real product name — hwdb entries can be wrong for re-badged PIDs.
    row.label.text = resolveHeadline(device);

    const devIcon = iconForDevice(device);
    if (typeof devIcon === 'string')
        row.icon.icon_name = devIcon;
    else
        row.icon.gicon = devIcon;  // Gio.FileIcon for bundled SVGs

    if (hasIssue(device))
        row.add_style_class_name('usbee-row-warning');
    else
        row.remove_style_class_name('usbee-row-warning');

    // Trailing rate caption on the collapsed row (quick task 260905-b0s
    // §D-1) — the one number this extension exists to show.
    //
    // PopupSubMenuMenuItem's children are [icon, label, _triangleBin], and
    // the bin is what expands to push the chevron to the right edge. To put
    // the caption between the headline and the chevron we expand the label
    // instead and insert before the bin. Every step is guarded: on a shell
    // whose child order differs, the caption simply appends and nothing
    // throws.
    const bin = row._triangleBin;
    if (row._usbeeRateLabel) {
        row._usbeeRateLabel.destroy();
        row._usbeeRateLabel = null;
        if (row._usbeeRateExpanded) {
            row.label.x_expand = false;
            if (bin) bin.x_expand = true;
            row._usbeeRateExpanded = false;
        }
    }

    const link = deriveLinkInfo(device);
    if (link.rateText === '') return;

    const rateLabel = new St.Label({
        text:        link.rateText,
        y_align:     Clutter.ActorAlign.CENTER,
        style_class: 'usbee-row-rate',
    });
    // The verdict colour and the amber are ALTERNATIVES, not additions
    // (quick task 260917-i43). One `color` per label means no cascade race
    // between two equally-specific rules. The amber fallback covers a
    // `warning` severity on a data_rate code this build does not know: the
    // severity is the daemon's judgment, so it still warns
    // (src/link-verdict.js, deriveLinkInfo).
    //
    // A rate the user ignores is uncolored, amber fallback included
    // (quick task 261209-l9k D-02); the rate text itself is unchanged. So is
    // a below-capability rate the daemon says the device does not need
    // (quick task 261209-l9l). rateCaptionStyleClass makes both calls.
    const ignored = isDataRateIgnored(device);
    const verdictClass = rateCaptionStyleClass(link, ignored);
    if (!ignored) {
        if (verdictClass !== '')
            rateLabel.add_style_class_name(verdictClass);
        else if (link.isWarning)
            rateLabel.add_style_class_name('usbee-detail-warning');
    }
    const idx = bin ? row.get_children().indexOf(bin) : -1;
    if (idx >= 0) {
        row.label.x_expand = true;
        bin.x_expand = false;
        row.insert_child_at_index(rateLabel, idx);
        row._usbeeRateExpanded = true;
    } else {
        row.add_child(rateLabel);
    }
    row._usbeeRateLabel = rateLabel;
}

/**
 * Indent a row listed under a USB-C port or Thunderbolt dock (DSP-02,
 * TB-02), or take the indent off again.
 *
 * Idempotent like applyRowHeader, so the in-place refresh can call it on a
 * surviving row whose group changed. Grouping is list order plus this one
 * style class (RESEARCH A4): a submenu inside a PopupSubMenu is not a
 * supported Shell pattern.
 *
 * @param {PopupMenu.PopupSubMenuMenuItem} row
 * @param {boolean} isMember  Whether the row is listed under another row.
 */
function applyRowGrouping(row, isMember) {
    if (isMember)
        row.add_style_class_name('usbee-device-row-child');
    else
        row.remove_style_class_name('usbee-device-row-child');
}

/**
 * Fill (or REfill) one device row's submenu — the pill strip and the whole
 * labelled-property detail panel (quick task 260915-unh).
 *
 * Extracted from buildDeviceRow so the in-place refresh can swap a surviving
 * row's contents without destroying the row (D-5). removeAll() empties a
 * submenu without touching its `isOpen`, so a panel the user has open stays
 * open across the swap (read from upstream popupMenu.js at plan time,
 * 46:1053ff / 50:1166ff — the Shell's JS is on neither this machine's disk
 * nor in any installed .gresource, so that is provenance for a claim, not a
 * file reference).
 *
 * `row.menu.removeAll()` here is the submenu's OWN content, not the device
 * section, so it deliberately does NOT go through clearSection() — there is
 * no USBee inventory recorded on a row's menu.
 *
 * Every value reaches St through `.text` (buildPropertyRow), never markup
 * (consumer spec section 2 item 10).
 *
 * @param {PopupMenu.PopupSubMenuMenuItem} row
 * @param {object} device  Unpacked store entry.
 * @param {object} ctx  buildRenderContext() result.
 */
function populateDeviceRowMenu(row, device, ctx) {
    row.menu.removeAll();

    const sections = device.sections ?? {};
    const identity = sections.identity ?? {};
    // CHG-04: on a port whose UCSI reading the daemon distrusts,
    // contract_mv and requested_ma are unknown, so no contract row renders.
    // The PD contract row below is this variable's only reader.
    const power = trustedPower(sections.power);
    // CHG-05: a port without USB PD shows its current level instead.
    const nonPdMode = nonPdPowerMode(device);
    const link = deriveLinkInfo(device);

    // --- Transport pill strip (CONTEXT 260526-dmj §C) ---
    // First child of the expanded menu, ABOVE the detailItem.
    const pillStripItem = buildTransportPillStrip(device);
    if (pillStripItem)
        row.menu.addMenuItem(pillStripItem);

    // --- Detail panel (UI-05) ---
    // One non-reactive PopupBaseMenuItem wrapping a vertical St.BoxLayout.
    const detailItem = new PopupMenu.PopupBaseMenuItem({
        reactive:    false,
        can_focus:   false,
        style_class: 'usbee-detail-panel',
    });

    const detailBox = new St.BoxLayout({
        vertical: true,
        x_expand: true,
    });
    detailItem.add_child(detailBox);

    // Subtitle row (when non-empty) — key: 'Summary'.
    if (device.subtitle) {
        detailBox.add_child(buildPropertyRow(
            _('Summary'), device.subtitle, device.category));
    }

    // Where the entry sits in the tree (consumer spec sections 6 and 7).
    // Rendered right under the Summary, before the identity and link rows.
    buildTopologyCaptions(detailBox, device, ctx);

    // Exact vendor:product ID (quick task 260915-ikd). Placed between the
    // Summary and the Link block so the panel reads what it is → its exact
    // ID → how it is connected; identity belongs beside identity.
    //
    // Rendered ALWAYS, not merely as a name fallback: a device whose name
    // resolves ("Intel Wireless") would otherwise leave the googleable part
    // number nowhere on screen. usbIdRowText() owns every suppression case
    // (headline already carries it, absent IDs on port entries, malformed
    // values).
    const usbIdText = usbIdRowText(device);
    if (usbIdText !== '') {
        // Translators: label for a device's USB vendor:product identifier,
        // e.g. "1d6b:0003". Matches the wording `lsusb` prints ("ID
        // 1d6b:0003"), which is where a user meets the term elsewhere.
        detailBox.add_child(buildPropertyRow(
            _('USB ID'), usbIdText, device.category));
    }

    // Link speed + data_rate verdict (quick task 260905-b0s §D-1/D-3/D-4).
    buildLinkBlock(detailBox, device, link, ctx);

    // A USB network adapter's own link, gated on Features (NET-01).
    buildNetworkBlock(detailBox, device, ctx);

    // A monitor's connector, modes and display verdict, gated on Features
    // (DSP-01, DSP-03).
    buildDisplayBlock(detailBox, device, ctx);

    // A Thunderbolt router's generation and class, gated on Features
    // (TB-01). Host maximum, route and depth come from the property loop.
    buildThunderboltBlock(detailBox, device, ctx);

    // Charging rows from the daemon's `charging` verdict — rendered before
    // the property loop so the most actionable info sits at the top. The
    // verdict's severity alone decides the amber (design spec 7.1).
    const charging = chargingRowText(verdictOf(device, 'charging'));
    if (charging !== null) {
        const chargingRow = buildPropertyRow(
            charging.key, charging.value, device.category);
        if (charging.isWarning)
            chargingRow.get_children()[0].add_style_class_name('usbee-detail-warning');
        detailBox.add_child(chargingRow);
        if (charging.detail) {
            const detailRow = buildPropertyRow(
                _('Detail'), charging.detail, device.category);
            if (charging.isWarning)
                detailRow.get_children()[0].add_style_class_name('usbee-detail-warning');
            detailBox.add_child(detailRow);
        }
    }

    // A hub port over-current fault (FLT-02, review WR-01): it makes the
    // collapsed row amber, so the panel names it in an amber row here, near
    // the top, like every other warning family. buildPropertyLoop skips
    // kernel.over_current_count whenever this row renders.
    const fault = faultRowText(verdictOf(device, 'fault'),
        sections.kernel?.over_current_count);
    if (fault !== null) {
        const faultRow = buildPropertyRow(fault.key, fault.value, device.category,
            fault.captionKeys === null ? null
                : sourceCaptionFor(device, ctx, fault.captionKeys));
        faultRow.get_children()[0].add_style_class_name('usbee-detail-warning');
        detailBox.add_child(faultRow);
    }

    // The laptop battery on a Type-C port, gated on Features (CHG-01).
    buildBatteryBlock(detailBox, device, ctx);

    // The data-link row (TB-03, D-13). A Type-C port reads the `data_link`
    // verdict of the entry attached to it, or of the Thunderbolt router its
    // `via` names (dataLinkForPort); every other entry reads its own (the
    // attached USB entry, a Thunderbolt router, a peer's host_to_host).
    // Neutral, never amber: no code of the family is a warning (design spec
    // 7.2; Plan 05-06 inferred decision).
    const dataLink = device.category === 'typec_port'
        ? dataLinkRowText(dataLinkForPort(device, ctx.byId))
        : dataLinkRowText(verdictOf(device, 'data_link'));
    if (dataLink !== null) {
        detailBox.add_child(buildPropertyRow(
            dataLink.key, dataLink.value, device.category));
    }

    // Cable trust row (CONTEXT 260526-dmj §B; TB-03), from `trust.state`,
    // `trust.flags` and the `cable_trust` verdict. Always visible when there
    // is something to say, independent of show-technical-details because
    // cable safety is glance priority.
    buildTrustRow(detailBox, device);

    if (nonPdMode !== null) {
        // A port without USB PD (CHG-05) has no contract: one always-visible
        // "Power mode" row ("USB default power", "1.5 A", "3.0 A") goes where
        // the contract row would. buildPropertyLoop skips the key and
        // typec.pd_revision on such a port.
        detailBox.add_child(buildPropertyRow(
            labelForKey('typec.power_op_mode'),
            formatValueForKey('typec.power_op_mode', nonPdMode),
            device.category));
    } else if (typeof power.contract_mv === 'number'
        && typeof power.requested_ma === 'number') {
        // The negotiated PD contract, composed from two keys into one row,
        // only from figures the daemon trusts (trustedPower above).
        detailBox.add_child(buildPropertyRow(
            labelForKey('power.contract_mv'),
            // Translators: a USB PD contract, voltage then current, e.g.
            // "20 V @ 3 A".
            _('%s @ %s').format(formatVolts(power.contract_mv),
                formatAmps(power.requested_ma)),
            device.category,
            // "negotiated" against the charger's and the cable's claims is
            // the point of the caption (SRC-01).
            sourceCaptionFor(device, ctx, ['power.contract_mv', 'power.requested_ma'])));
    }

    // Structured charger PDOs (CONTEXT 260526-dmj §D). Always visible when
    // `power.pdos` is non-empty — charging capability is glance priority.
    buildPdoListBlock(detailBox, device, ctx);

    // Hub occupancy + bus-power budget (quick task 260905-b0s). No-op for
    // entries whose daemon omitted the keys.
    buildHubBlock(detailBox, device);

    // Billboard alt mode — facts only, with exactly one case stated
    // unprompted.
    buildAltModeBlock(detailBox, device);

    // DISP-04 / UX-1: flag devices the daemon could not bind a driver to.
    // On Devices6 an unbound driver is an ABSENT `identity.driver`. Only USB
    // devices and hubs can have one at all: Type-C ports and displays never
    // carry the key, so testing absence on them would flag every one
    // (RESEARCH Pitfall 3). Empty ports say nothing about drivers either.
    if ((device.category === 'usb_device' || device.category === 'hub')
        && device.status !== 'empty'
        && identity.driver === undefined) {
        const driverRow = buildPropertyRow(
            _('Driver'), _('not bound'), device.category);
        driverRow.add_style_class_name('usbee-detail-driver-missing');
        detailBox.add_child(driverRow);
    }

    // DISP-05 / UX-2: detail-panel-only treatment for the daemon's advisory
    // subclass hint. The row title is intentionally unchanged (UX-2 rejects
    // "append to title").
    if (typeof identity.device_subclass === 'string'
        && identity.device_subclass !== '') {
        detailBox.add_child(buildPropertyRow(
            _('Subclass'), identity.device_subclass, device.category));
    }

    buildPropertyLoop(detailBox, device, ctx);

    row.menu.addMenuItem(detailItem);

    // Last item of the expanded panel (quick task 261209-l9k D-05).
    buildRateIgnoreSwitch(row, device, ctx);
}

/**
 * Add the "Ignore speed mismatch on this device" switch to the expanded
 * panel of a device whose rate is below its capability or degraded, or which
 * is already ignored (link-verdict.js showsRateIgnoreSwitch). Turning it on
 * writes the device's (identity key, headline) pair to `data-rate-ignores`;
 * turning it off removes it (quick task 261209-l9k).
 *
 * The switch is a USBeeSwitchMenuItem, so a click toggles it without closing
 * Quick Settings, and it writes from both entry points idempotently, like
 * buildOptionsSection (D-8). It attaches no settings listener: that would
 * outlive the row. extension.js applies the key to the store in an idle, and
 * the store's 'changed' repaints this row in place (D-04).
 *
 * A device without a serial number gets a caption under the switch: its key
 * covers every identical device.
 *
 * @param {PopupMenu.PopupSubMenuMenuItem} row
 * @param {object} device  Per-pass entry, possibly marked.
 * @param {object} ctx  buildRenderContext() result; `ctx.settings` is
 *   written.
 */
function buildRateIgnoreSwitch(row, device, ctx) {
    const identity = rateIgnoreIdentity(device);
    if (identity === null || !showsRateIgnoreSwitch(device) || !ctx?.settings)
        return;
    const settings = ctx.settings;
    const key = identity.key;

    const item = new USBeeSwitchMenuItem(
        // Translators: switch at the bottom of a device's details. When on,
        // a device running below its capability is no longer flagged.
        _('Ignore speed mismatch on this device'),
        isDataRateIgnored(device));

    const writeIgnore = state => {
        const entries = rateIgnoreEntries(
            settings.get_value('data-rate-ignores').deepUnpack());
        const listed = entries.some(([listedKey]) => listedKey === key);
        if (state === listed)
            return;
        const next = state
            ? withRateIgnore(entries, key, resolveHeadline(device))
            : withoutRateIgnore(entries, key);
        settings.set_value('data-rate-ignores', new GLib.Variant('a(ss)', next));
    };
    item.connect('toggled', (_item, state) => writeIgnore(state));
    // Second entry point, invoked by the USBeeSwitchMenuItem override.
    item._usbeeOnActivate = writeIgnore;
    row.menu.addMenuItem(item);

    if (identity.hasSerial)
        return;
    const subtitleItem = new PopupMenu.PopupBaseMenuItem({
        reactive: false,
        can_focus: false,
        style_class: 'usbee-switch-subtitle',
    });
    const subtitle = new St.Label({
        // Translators: caption under the "Ignore speed mismatch on this
        // device" switch, for a device that publishes no serial number.
        text: _('No serial number, so this applies to every identical device'),
        x_expand: true,
    });
    subtitle.clutter_text.line_wrap = true;
    subtitle.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    subtitleItem.add_child(subtitle);
    row.menu.addMenuItem(subtitleItem);
}

/**
 * The Ethernet block of a USB network adapter (Phase 7, NET-01): one
 * "Ethernet" row for the adapter's own link, then an "Errors" row only when
 * a counter is above zero.
 *
 * Shows only when the daemon lists `network` in Features (`ctx.kinds`) and
 * the entry carries a `network` section; src/entry-kinds.js networkRowParts
 * makes every presence and validity decision, so a missing or invalid key is
 * omitted here, never shown as 0 (D-06). A down link reads "No link"; an
 * operstate other than `up` or `down` adds its label. A live link carries
 * the `network` verdict's sentence (verdict-text.js networkLinkRowText) and
 * its Detail row. Every value reaches St
 * through buildPropertyRow, as plain `.text`, never markup.
 *
 * @param {St.BoxLayout} detailBox
 * @param {object} device  Gated store entry.
 * @param {object} ctx  buildRenderContext() result.
 */
function buildNetworkBlock(detailBox, device, ctx) {
    const parts = networkRowParts(device, ctx.kinds);
    if (parts === null) return;

    let value = null;
    if (parts.linkDown) {
        if (parts.operstate !== null && parts.operstate !== 'up'
            && parts.operstate !== 'down') {
            // Translators: a network adapter without link, then its
            // interface state, e.g. "No link (dormant)".
            value = _('No link (%s)').format(
                formatValueForKey('network.operstate', parts.operstate));
        } else {
            // Translators: a network adapter's cable is unplugged or the
            // interface is down.
            value = _('No link');
        }
    } else if (parts.speedMbps !== null) {
        const rate = formatRate(parts.speedMbps);
        if (rate !== '') {
            value = parts.duplex === null ? rate
                // Translators: a link rate then the duplex, e.g. "1000 Mb/s
                // full duplex".
                : _('%s %s').format(rate,
                    formatValueForKey('network.duplex', parts.duplex));
        }
    }
    // The daemon's `network` verdict extends a live link's facts (NET-02).
    // Both known codes are notices: neutral rows, never amber (design 7.1).
    let detail = null;
    let caption = null;
    if (value !== null && !parts.linkDown) {
        const linkText = value;
        const text = networkLinkRowText(value, verdictOf(device, 'network'),
            headlineResolver(ctx));
        value = text.value;
        detail = text.detail;
        // The plain link text is the negotiated speed and duplex; a verdict
        // clause adds a USB or adapter figure, so it carries no caption
        // (RESEARCH Pitfall 7). "No link" never does.
        if (value === linkText) {
            caption = sourceCaptionFor(device, ctx, parts.duplex === null
                ? ['network.speed_mbps'] : ['network.speed_mbps', 'network.duplex']);
        }
    }
    if (value !== null) {
        detailBox.add_child(buildPropertyRow(
            // Translators: row label for a USB network adapter's own link.
            _('Ethernet'), value, device.category, caption));
        if (detail !== null) {
            detailBox.add_child(buildPropertyRow(
                _('Detail'), detail, device.category));
        }
    }

    const rx = parts.rxErrors;
    const tx = parts.txErrors;
    if ((rx ?? 0) > 0 || (tx ?? 0) > 0) {
        let errors;
        if (rx !== null && tx !== null) {
            // Translators: network error counters, e.g. "0 received, 3
            // sent". The first %d counts receive errors, the second send
            // errors.
            errors = _('%d received, %d sent').format(rx, tx);
        } else if (rx !== null) {
            // Translators: network receive error counter, e.g. "2 received".
            errors = _('%d received').format(rx);
        } else {
            // Translators: network send error counter, e.g. "3 sent".
            errors = _('%d sent').format(tx);
        }
        const errorKeys = [];
        if (rx !== null)
            errorKeys.push('network.rx_errors_count');
        if (tx !== null)
            errorKeys.push('network.tx_errors_count');
        detailBox.add_child(buildPropertyRow(
            // Translators: row label for a network adapter's error counters.
            _('Errors'), errors, device.category,
            sourceCaptionFor(device, ctx, errorKeys)));
    }
}

/**
 * The display block of a monitor (Phase 7, DSP-01, DSP-03): Connector, PnP
 * ID, Top mode and Live mode rows, then the `display` verdict as a "Display"
 * row with a "Detail" row for the DisplayPort lane count.
 *
 * Shows only when the daemon lists `display` in Features (`ctx.kinds`) and
 * the entry carries a `display` section; src/entry-kinds.js displayRowParts
 * makes every presence and validity decision, so a missing or invalid key is
 * omitted here, never shown as 0 (D-06). The Live mode row shows the live
 * figures when they were read, else the neutral live-mode status. All four
 * display codes are info or notice: neutral rows, never amber. The headline
 * stays the row title through the existing path (D-09); every value reaches
 * St through buildPropertyRow, as plain `.text`, never markup.
 *
 * @param {St.BoxLayout} detailBox
 * @param {object} device  Gated store entry.
 * @param {object} ctx  buildRenderContext() result.
 */
function buildDisplayBlock(detailBox, device, ctx) {
    const parts = displayRowParts(device, ctx.kinds);
    if (parts === null) return;

    // `keys` names the display keys a row renders, for its source caption
    // (SRC-01); rows built from no labeled key pass none.
    const addRow = (key, value, keys = null) => {
        if (typeof value === 'string' && value !== '') {
            detailBox.add_child(buildPropertyRow(key, value, device.category,
                keys === null ? null : sourceCaptionFor(device, ctx, keys)));
        }
    };

    const typeLabel = parts.connectorType === null ? null
        : formatValueForKey('display.connector_type', parts.connectorType);
    let connector = parts.connector ?? typeLabel;
    if (parts.connector !== null && typeLabel !== null) {
        // Translators: a display connector then its type, e.g. "DP-1
        // (DisplayPort)".
        connector = _('%s (%s)').format(parts.connector, typeLabel);
    }
    addRow(_('Connector'), connector);

    // Translators: row label for a monitor's three-letter manufacturer code
    // from its EDID (Plug and Play ID), e.g. "SAM".
    addRow(_('PnP ID'), parts.pnpId, ['display.pnp_id']);

    // Translators: row label for the best mode a monitor reports in its
    // EDID, e.g. "3840x2160 @ 60 Hz".
    addRow(_('Top mode'),
        formatMode(parts.maxWidth, parts.maxHeight, parts.maxRefreshHz),
        ['display.max_width_px', 'display.max_height_px', 'display.max_refresh_hz']);

    let liveMode = null;
    if (parts.liveModeStatus === 'read')
        liveMode = formatMode(parts.liveWidth, parts.liveHeight, parts.liveRefreshHz);
    else if (parts.liveModeStatus !== null)
        liveMode = formatValueForKey('display.live_mode_status', parts.liveModeStatus);
    // Translators: row label for the mode a monitor is driven at right now.
    addRow(_('Live mode'), liveMode, parts.liveModeStatus === 'read'
        ? ['display.live_width_px', 'display.live_height_px', 'display.live_refresh_hz']
        : null);

    const verdict = displayVerdictText(verdictOf(device, 'display'));
    if (verdict !== null && verdict.value !== null) {
        // Translators: row label for what USBee concluded about a monitor's
        // mode, e.g. "Running at the top mode the monitor supports".
        addRow(_('Display'), verdict.value);
        if (verdict.detail !== null)
            addRow(_('Detail'), verdict.detail);
    }
}

/**
 * The Thunderbolt block of a router or peer (Phase 7, TB-01): one
 * "Thunderbolt" row with the generation the kernel reports and the speed
 * class, e.g. "Generation 3, Gen 3 class, 20 Gb/s per lane", each part only
 * when present and no row with neither.
 *
 * Shows only when the daemon lists `thunderbolt` in Features (`ctx.kinds`);
 * src/entry-kinds.js thunderboltRowParts makes every presence and validity
 * decision, so a generation of 0 never renders (D-06) and a peer, which
 * carries no generation, shows the class alone. The wording is the kernel's
 * generation number and a speed class, never a Thunderbolt marketing name
 * (D-11). Host maximum, route and depth render through the property loop
 * with their own labels. Every value reaches St through buildPropertyRow,
 * as plain `.text`, never markup.
 *
 * @param {St.BoxLayout} detailBox
 * @param {object} device  Gated store entry.
 * @param {object} ctx  buildRenderContext() result.
 */
function buildThunderboltBlock(detailBox, device, ctx) {
    const parts = thunderboltRowParts(device, ctx.kinds);
    if (parts === null) return;

    const generation = parts.generation;
    const classLabel = parts.tbClass === null ? null
        : formatValueForKey('link.tb_class', parts.tbClass);
    let value = null;
    if (generation !== null && classLabel !== null) {
        // Translators: %d is the Thunderbolt generation number the kernel
        // reports, %s a speed class, e.g. "Generation 3, Gen 3 class, 20 Gb/s
        // per lane". Never a product name.
        value = _('Generation %d, %s').format(generation, classLabel);
    } else if (generation !== null) {
        // Translators: %d is the Thunderbolt generation number the kernel
        // reports, e.g. "Generation 3". Never a product name.
        value = _('Generation %d').format(generation);
    } else {
        value = classLabel;
    }
    if (value !== null) {
        detailBox.add_child(buildPropertyRow(
            _('Thunderbolt'), value, device.category));
    }
}

/**
 * The battery block of a Type-C port (Phase 6, CHG-01): a "Battery" summary
 * row composed from capacity, status and name, then one row per present
 * detail (charge thresholds, charge behavior, charge type, AC power).
 *
 * Shows only when the daemon lists `battery` in Features (`ctx.battery`)
 * and the entry carries a `battery` section; src/charging-policy.js
 * batteryRowParts makes every presence and validity decision, so a missing
 * or invalid key is omitted here, never shown as 0. Display only: no tier,
 * verdict or notification derives from it. Every value reaches St through
 * buildPropertyRow, as plain `.text`, never markup.
 *
 * @param {St.BoxLayout} detailBox
 * @param {object} device  Unpacked store entry.
 * @param {object} ctx  buildRenderContext() result.
 */
function buildBatteryBlock(detailBox, device, ctx) {
    const parts = batteryRowParts(device, ctx.battery);
    if (parts === null) return;

    const status = parts.status === null
        ? null : formatValueForKey('battery.status', parts.status);
    let phrase = null;
    if (parts.capacityPct !== null && status !== null) {
        // Translators: battery charge level then status, e.g. "80%, not
        // charging". %d is the percentage, %s the status.
        phrase = _('%d%%, %s').format(parts.capacityPct, status);
    } else if (parts.capacityPct !== null) {
        // Translators: battery charge level, e.g. "80%".
        phrase = _('%d%%').format(parts.capacityPct);
    } else {
        phrase = status;
    }
    let summary = phrase;
    if (parts.name !== null) {
        // Translators: the battery summary then the battery's kernel name,
        // e.g. "80%, not charging (BAT0)".
        summary = phrase === null ? parts.name : _('%s (%s)').format(phrase, parts.name);
    }
    if (summary !== null) {
        // Captioned from the capacity alone: a status-only summary renders
        // no capacity, so it gets no caption (RESEARCH Pitfall 7).
        detailBox.add_child(buildPropertyRow(
            labelForKey('battery.capacity_pct'), summary, device.category,
            parts.capacityPct === null
                ? null : sourceCaptionFor(device, ctx, ['battery.capacity_pct'])));
    }

    let thresholds = null;
    if (parts.startPct !== null && parts.endPct !== null) {
        // Translators: the battery charge window, e.g. "starts at 75%, stops
        // at 80%". The first %d is where charging starts, the second where
        // it stops.
        thresholds = _('starts at %d%%, stops at %d%%').format(parts.startPct, parts.endPct);
    } else if (parts.endPct !== null) {
        // Translators: the battery charge limit, e.g. "stops at 80%".
        thresholds = _('stops at %d%%').format(parts.endPct);
    } else if (parts.startPct !== null) {
        // Translators: the level below which the battery starts charging,
        // e.g. "starts at 75%".
        thresholds = _('starts at %d%%').format(parts.startPct);
    }
    if (thresholds !== null) {
        // Only the thresholds the row shows count toward its caption.
        const thresholdKeys = [];
        if (parts.endPct !== null)
            thresholdKeys.push('battery.charge_end_threshold_pct');
        if (parts.startPct !== null)
            thresholdKeys.push('battery.charge_start_threshold_pct');
        detailBox.add_child(buildPropertyRow(
            labelForKey('battery.charge_end_threshold_pct'), thresholds,
            device.category, sourceCaptionFor(device, ctx, thresholdKeys)));
    }

    if (parts.behaviour !== null) {
        detailBox.add_child(buildPropertyRow(
            labelForKey('battery.charge_behaviour'),
            formatValueForKey('battery.charge_behaviour', parts.behaviour),
            device.category));
    }
    if (parts.chargeType !== null) {
        detailBox.add_child(buildPropertyRow(
            labelForKey('battery.charge_type'),
            formatValueForKey('battery.charge_type', parts.chargeType),
            device.category));
    }
    if (parts.acOnline !== null) {
        detailBox.add_child(buildPropertyRow(
            labelForKey('battery.ac_online'),
            // Translators: AC power row value, the mains adapter is plugged in.
            parts.acOnline ? _('connected')
                // Translators: AC power row value, no mains adapter.
                : _('not connected'),
            device.category));
    }
}

/**
 * The path captions: how many hubs sit between the entry and its root port
 * when the hub rows are hidden, and the anchor its tree hangs off.
 *
 * - With `show-hubs` off, `topology.hub_depth_external` of 1 or more reads
 *   "Connected through N hubs", so hiding the hub rows does not hide that
 *   hubs are in the path. An absent depth says nothing: the raw depth,
 *   whose built-in hubs the user can neither see nor act on, is never a
 *   fallback (consumer spec section 6). A singular / plural msgid pair, not
 *   ngettext (RESEARCH A2).
 * - When the entry, or the top of its tree, carries `topology.via` and the
 *   store holds that anchor, "Through: <anchor headline>". A missing anchor
 *   says nothing, and no id is ever parsed (consumer spec section 7).
 *   usbeehive 0.13.0 publishes `topology.via` on no USB entry, so this stays
 *   inert on USB rows until the daemon joins a dock tree to its router
 *   (Plan 05-06 inferred decision). A monitor names the USB-C port it runs
 *   over; a Type-C port gets no caption (its `via` is the router behind it).
 * - A Thunderbolt entry carries no `via`, so it is captioned with the
 *   headline of the row it is listed under (`ctx.anchors`, DSP-02, TB-02).
 *
 * @param {St.BoxLayout} detailBox
 * @param {object} device
 * @param {object} ctx  buildRenderContext() result.
 */
function buildTopologyCaptions(detailBox, device, ctx) {
    const topo = deriveTopologyInfo(device, ctx.byId);

    if (!ctx.showHubs && topo.hubDepthExternal !== null
        && topo.hubDepthExternal >= 1) {
        const depthText = topo.hubDepthExternal === 1
            ? _('Connected through 1 hub')
            // Translators: %d is a number of USB hubs, 2 or more.
            : _('Connected through %d hubs').format(topo.hubDepthExternal);
        detailBox.add_child(buildPropertyRow(
            // Translators: row label for where a device sits in the USB tree.
            _('Path'), depthText, device.category));
    }

    // A Thunderbolt entry carries no `via`: it is captioned with the row it
    // is listed under (groupOrder), the USB-C port or the top of its chain.
    let throughHeadline = topo.viaHeadline;
    if ((typeof throughHeadline !== 'string' || throughHeadline === '')
        && (device.category === 'thunderbolt_device'
            || device.category === 'thunderbolt_peer')) {
        const rootId = ctx.anchors?.get(device.id);
        const root = rootId === undefined ? undefined : ctx.byId.get(rootId);
        throughHeadline = typeof root?.headline === 'string' ? root.headline : null;
    }

    if (typeof throughHeadline === 'string' && throughHeadline !== '') {
        detailBox.add_child(buildPropertyRow(
            _('Path'),
            // Translators: %s is the name of the dock, Thunderbolt router or
            // USB-C port this device's USB tree is connected through.
            _('Through: %s').format(throughHeadline),
            device.category));
    }
}

/**
 * The source caption for a row built from the given key or keys of a
 * device's sections (SRC-01): the translated caption when the daemon lists
 * `sources` in Features (ctx.sources, D-05) and the present keys share one
 * known token, else null. Every validation rule lives in
 * property-policy.js `sourceTokenOf`; an unknown token, an absent section
 * or a missing feature gives null without a throw or a log (SRC-02).
 *
 * Display-only (D-07): the caption annotates a detail row and is never used
 * for the collapsed row, the tile, a notification or sorting.
 *
 * @param {object} device  Unpacked store entry.
 * @param {object} ctx  buildRenderContext() result.
 * @param {string|string[]} keys  The `section.key` or keys the row renders.
 * @returns {?string}
 */
function sourceCaptionFor(device, ctx, keys) {
    return sourceCaption(sourceTokenOf(device?.sections?.sources, keys, ctx?.sources));
}

/**
 * The generic property rows: every `section.key` the daemon published,
 * flattened in insertion order, minus the `verdicts` and `sources` sections
 * (consumer spec section 8).
 *
 * The four tiers live in src/property-policy.js. Keys a dedicated block
 * above already renders are skipped, and an unrecognised key is technical:
 * it renders verbatim (its raw `section.key` as the label) only under "Show
 * technical details". Unknown keys never throw and never log.
 *
 * Two passes, so the panel reads as two tiers: the default-tier keys first,
 * then, when showTech is on, a "Technical details" separator and the
 * technical keys. Every value goes through formatValueForKey(), which
 * returns a string for every type, so no number, boolean, list or object
 * reaches a label (RESEARCH Pitfall 4).
 *
 * `power.charger_max_mw` is skipped when `power.pdos` is non-empty: the
 * Charger PDOs block already shows that capability. On a port without USB
 * PD (nonPdPowerMode, CHG-05), `typec.power_op_mode` is skipped because the
 * "Power mode" row above already shows it, and `typec.pd_revision` is
 * skipped too: the daemon omits it on a non-PD port only when the partner
 * also shows no PD evidence, so the client suppresses it (RESEARCH Pitfall
 * 4). For `usb_power_delivery`, `unknown`, an unrecognized token or an
 * absent key nothing changes. A TRUE_ONLY_KEYS key
 * (`link.bos_suppressed`) renders only for `true`: every USB entry carries
 * it, and a "false" row would read as "no capability".
 *
 * The tier is decided per pair, not per key, through propertyTierFor(): a
 * `kernel.over_current_count` of 0 (published on essentially every USB
 * device) is technical, so it shows only under technical details, while a
 * non-zero count renders in the default panel (FLT-02, D-03a). An absent
 * key gives no pair and no row. Every other key keeps its key-only tier.
 * When the entry carries an over-current warning, the amber fault row in
 * populateDeviceRowMenu (faultRowText) already shows the count, so the key
 * is skipped here and never renders twice (review WR-01).
 *
 * @param {St.BoxLayout} detailBox
 * @param {object} device
 * @param {object} ctx  buildRenderContext() result.
 */
function buildPropertyLoop(detailBox, device, ctx) {
    const pdos = device.sections?.power?.pdos;
    const hasPdos = Array.isArray(pdos) && pdos.length > 0;
    const nonPdMode = nonPdPowerMode(device);
    const faultShown = faultRowText(verdictOf(device, 'fault'),
        device.sections?.kernel?.over_current_count) !== null;

    const pairs = flattenSections(device.sections).filter(([key, value]) =>
        !(key === 'power.charger_max_mw' && hasPdos)
        && !(key === 'kernel.over_current_count' && faultShown)
        && !(nonPdMode !== null
            && (key === 'typec.power_op_mode' || key === 'typec.pd_revision'))
        && shouldRenderPropertyValue(key, value)
        && shouldRenderProperty(key, ctx.showTech)
        && (ctx.showTech || propertyTierFor(key, value) !== 'tech'));

    for (const [key, value] of pairs) {
        if (propertyTierFor(key, value) === 'tech') continue;
        detailBox.add_child(buildPropertyRow(
            labelForKey(key), formatValueForKey(key, value), device.category,
            sourceCaptionFor(device, ctx, key)));
    }

    if (!ctx.showTech) return;
    const technical = pairs.filter(([key, value]) => propertyTierFor(key, value) === 'tech');
    if (technical.length === 0) return;

    // A thin separator above the first technical row.
    const sep = buildPropertyRow(_('Technical details'), '', device.category);
    sep.add_style_class_name('usbee-detail-separator');
    detailBox.add_child(sep);
    for (const [key, value] of technical) {
        detailBox.add_child(buildPropertyRow(
            labelForKey(key), formatValueForKey(key, value), device.category,
            sourceCaptionFor(device, ctx, key)));
    }
}

/**
 * The trust row for a cable, from `trust.state`, `trust.flags` and the
 * `cable_trust` verdict (design spec tables 4.29-4.31; TB-03, D-13).
 *
 * - The state sentence comes from trustStateText(trust.state). An
 *   `epr_contradiction` `cable_trust` verdict replaces it with
 *   cableTrustVerdictText() and forces amber; it is read from the verdict,
 *   never from `trust.state` (orchestrator ruling 6).
 * - The flag sentence names every flag this build knows (all nine codes of
 *   table 4.30) in the fixed TRUST_FLAG_ORDER, so the row is deterministic
 *   across renders; a flag code this build cannot name is omitted.
 * - Both sentences join with "%s — %s" when both exist, else whichever
 *   exists; no row renders when neither does.
 *
 * The key is amber only for a warning: `epr_contradiction`, `trust.state`
 * `warned`, or an included flag of severity `warning`. A `note` flag (a zero
 * VID on a clean VDO, say) is shown, but never as a fault.
 *
 * @param {St.BoxLayout} detailBox
 * @param {object} device
 */
function buildTrustRow(detailBox, device) {
    const trust = device.sections?.trust;
    const flags = Array.isArray(trust?.flags) ? trust.flags : [];

    const included = [];
    for (const code of TRUST_FLAG_ORDER) {
        const flag = flags.find(f => f !== null && typeof f === 'object'
            && f.code === code);
        const text = flag ? trustFlagText(flag.code) : null;
        if (text !== null)
            included.push({flag, text});
    }

    const eprText = cableTrustVerdictText(verdictOf(device, 'cable_trust'));
    const epr = eprText !== null;
    const stateText = epr ? eprText : trustStateText(trust?.state);
    const flagText = included.length === 0 ? null
        : _('This cable looks unusual: %s')
            .format(included.map(i => i.text).join(_(', ')));

    let trustValue;
    if (stateText !== null && flagText !== null)
        trustValue = _('%s — %s').format(stateText, flagText);
    else
        trustValue = stateText ?? flagText;
    if (trustValue === null) return;

    const trustRow = buildPropertyRow(
        _('Cable trust'), trustValue, device.category);
    const isWarning = epr || trust?.state === 'warned'
        || included.some(i => i.flag.severity === 'warning');
    if (isWarning)
        trustRow.get_children()[0].add_style_class_name('usbee-detail-warning');
    detailBox.add_child(trustRow);
}

/**
 * Render the Link block: the negotiated rate, the device's own capability
 * and, for a link below capability, the daemon's finding about who limits
 * it — one fact per row, and no instruction.
 *
 * The prose is composed HERE and in src/verdict-text.js from the verdict's
 * code and facts, never read out of the daemon's `summary` / `detail`, which
 * are advisory English while these go through gettext.
 *
 * The verdict rules are not negotiable (BOS spec §6). Each names the colour
 * the Link row's VALUE label carries as of quick task 260917-i43 — an
 * ADDITIONAL channel over the prose, which is never removed or shortened to
 * make room for it, because colour must never be the only cue:
 *   at_capability    — neutral confirmation in words ("— full capability").
 *                      The value label carries no color class, so nominal
 *                      keeps the default text color (261209-l9i).
 *   below_capability — informational: the bare rate on the Link row and the
 *                      device's own rating on the Capability row. On the
 *                      daemon's reference machine 2 of 2 BOS-bearing devices
 *                      land here and both work exactly as intended, so this
 *                      must never look like a fault and never suggest a fix.
 *                      Value label ORANGE; `hasLinkIssue()` still excludes
 *                      it, so no border, no sort change, no tile badge.
 *   degraded         — the only warning. Amber Link row and amber Detail
 *                      row. Value label RED. The hex values live only in
 *                      stylesheet.css — a test asserts none appears here.
 *   absent/unknown   — say nothing beyond the rate itself, and carry NO
 *                      colour class: the common case.
 *   ignored          — the user turned on "Ignore speed mismatch on this
 *                      device" (quick task 261209-l9k): the text is unchanged
 *                      (Link prose, Capability row, culprit Detail), but no
 *                      value color and no amber key labels.
 *
 * @param {St.BoxLayout} detailBox
 * @param {object} device
 * @param {object} link  deriveLinkInfo() result.
 * @param {object} ctx  buildRenderContext() result.
 */
function buildLinkBlock(detailBox, device, link, ctx) {
    if (link.rateText === '') return;

    // The user ignores this device's speed mismatch (quick task 261209-l9k).
    const ignored = isDataRateIgnored(device);

    // The MEASURED fact, alone. `link.usb_version` is deliberately NOT
    // appended: it is the daemon's canonicalised `bcdUSB`, and its commonest
    // value — "2.1", from `bcdUSB 2.10` — names a USB specification that does
    // not exist. As of quick task 260917-hkf it renders NOWHERE in the UI.
    const base = link.rateText;

    let valueText = base;
    // The rate alone is the negotiated `link.speed_mbps`; the "below the %s
    // this device needs" sentence adds a descriptor figure, so that value
    // carries no caption (RESEARCH Pitfall 7).
    let linkCaptioned = true;
    if (link.verdict === 'at_capability') {
        // Translators: %s is a link rate ("10 Gb/s"). The device is running
        // as fast as it is able to. The Capability row below is suppressed
        // in this case, so this is where "as fast as it gets" is said.
        valueText = _('%s — full capability').format(base);
    } else if (link.isWarning) {
        const needed = link.floorText || link.capableText;
        valueText = needed
            // Translators: %1$s is the current link, %2$s the rate the
            // device's own descriptor says it needs to work properly.
            ? _('%s — below the %s this device needs').format(base, needed)
            : base;
        if (needed)
            linkCaptioned = false;
    }

    const linkRow = buildPropertyRow(_('Link'), valueText, device.category,
        linkCaptioned ? sourceCaptionFor(device, ctx, ['link.speed_mbps']) : null);
    if (link.isWarning && !ignored)
        linkRow.get_children()[0].add_style_class_name('usbee-detail-warning');
    // The verdict colour takes the VALUE column, leaving the key label's
    // amber above exactly as it was (quick task 260917-i43). The key is the
    // panel-wide "this row is a warning" convention; the verdict is a
    // different scale, so the two compose across COLUMNS instead of
    // competing in one.
    //
    // buildPropertyRow returns [keyLbl, valLbl] plus, when captioned, a
    // source label appended last, so index 1 stays the value (RESEARCH
    // Pitfall 3). The index is guarded the way the collapsed caption guards
    // _triangleBin: on an unexpected child list the styling is skipped
    // silently rather than throwing inside the compositor.
    const linkVerdictClass = rateCaptionStyleClass(link, ignored);
    const linkCells = linkRow.get_children();
    if (linkVerdictClass !== '' && linkCells.length >= 2)
        linkCells[1].add_style_class_name(linkVerdictClass);
    detailBox.add_child(linkRow);

    // What the DEVICE can do, as its own BOS descriptor declares it — a fact
    // about the silicon. It states the capability and stops, and is
    // suppressed when it would only repeat the Link row (deriveShowCapability
    // in src/link-verdict.js).
    if (link.showCapability) {
        detailBox.add_child(buildPropertyRow(
            // Translators: row label for the speed the device's own
            // descriptor says it supports, as opposed to the speed it
            // actually negotiated on the "Link" row above.
            _('Capability'), link.capableText, device.category,
            sourceCaptionFor(device, ctx, ['link.capable_speed_mbps'])));
    }

    // Who limits the link, as the daemon found it (consumer spec section 6).
    // The sentence names the limiting hub's headline from the store even
    // when the hub row itself is hidden. Reuses the existing 'Detail' key so
    // the panel keeps one vocabulary for "here is why".
    //
    // No verdict earns an instruction — not even degraded. The culprit is
    // a finding about WHERE the link fell short; USBee renders it and stops
    // (quick task 260910-o99 withdrew the old Fix row).
    if (link.verdict === 'below_capability' || link.verdict === 'degraded') {
        const culprit = dataRateCulpritText(link.dataRate, headlineResolver(ctx));
        if (culprit) {
            const culpritRow = buildPropertyRow(
                _('Detail'), culprit, device.category);
            if (link.isWarning && !ignored)
                culpritRow.get_children()[0].add_style_class_name('usbee-detail-warning');
            detailBox.add_child(culpritRow);
        }
    }
}

/**
 * Hub occupancy and bus-power budget rows (TRIM spec §3.1/§3.2), from the
 * typed `topology.hub_*` keys.
 *
 * Wording matters: the committed figure is the sum of *declared* maxima,
 * not a measured draw (TRIM spec §8.2). Never say "draws" or "using".
 *
 * A self-powered hub publishes no budget — there is no bus-derived ceiling
 * worth quoting — so the committed figure renders alone in that case.
 *
 * @param {St.BoxLayout} detailBox
 * @param {object} device
 */
function buildHubBlock(detailBox, device) {
    const hub = deriveHubInfo(device);

    // `0` is a real answer ("this hub has ports and none are occupied"),
    // which is why deriveHubInfo distinguishes it from null.
    if (hub.portsUsed !== null && hub.portsTotal !== null) {
        detailBox.add_child(buildPropertyRow(
            _('Ports'),
            // Translators: %1$d hub ports occupied, %2$d ports in total.
            _('%d of %d in use').format(hub.portsUsed, hub.portsTotal),
            device.category));
    }

    if (hub.committedMa !== null) {
        const valueText = hub.budgetMa !== null
            // Translators: %1$d mA committed to this hub's children, %2$d mA
            // the hub's bus-power budget. "Committed", never "drawn" — the
            // figure is the sum of the children's DECLARED maxima.
            ? _('%d of %d mA committed').format(hub.committedMa, hub.budgetMa)
            : _('%d mA committed').format(hub.committedMa);
        const powerRow = buildPropertyRow(
            _('Bus power'), valueText, device.category);
        // The daemon's `hub_power` verdict is `over_budget` (a notice).
        if (hub.overBudget)
            powerRow.get_children()[0].add_style_class_name('usbee-detail-warning');
        detailBox.add_child(powerRow);
    }
}

/**
 * The key-column name of a Billboard alt mode's numeric SVID: DisplayPort
 * and Thunderbolt by name (the strings the transport pills already use),
 * anything else as bare 4-digit lowercase hex (BOS spec §3.3).
 *
 * @param {number[]} svids  deriveAltMode().svids
 * @returns {string}
 */
function altModeKeyText(svids) {
    if (svids.includes(0xff01)) return _('DisplayPort');
    if (svids.includes(0x8087)) return _('Thunderbolt');
    if (svids.length > 0) return svids[0].toString(16).padStart(4, '0');
    return _('Alt mode');
}

/**
 * Billboard alt-mode row (BOS spec §7.4).
 *
 * Facts only — there is no warning for alt mode, and a Billboard device
 * reporting `not_attempted` is very often simply not connected through a
 * Type-C port at all. The single combination worth an always-visible row is
 * `unsuccessful` + `no_usb_pd`: the daemon has NAMED the cause, so USBee can
 * state it without inferring anything. Every other state is left to the
 * technical tier via the `typec.billboard_state` property row.
 *
 * The row states a condition and stops — it does not tell the user to go
 * get a PD-capable port and cable. Quick task 260910-p91: a machine with no
 * PD controller cannot act on that instruction at all.
 *
 * @param {St.BoxLayout} detailBox
 * @param {object} device
 */
function buildAltModeBlock(detailBox, device) {
    const alt = deriveAltMode(device);
    if (!alt.actionable) return;

    const altRow = buildPropertyRow(
        altModeKeyText(alt.svids),
        // Translators: shown when a Billboard device reports that alt mode
        // did not come up because USB Power Delivery is missing. State the
        // condition only — PD needs a capable port AND a capable cable, and
        // on a machine with no PD controller there is nothing the reader can
        // swap. Must not become "use a USB-C port and cable that support…".
        _('Alt mode did not start — this connection does not provide USB Power Delivery, which needs both a port and a cable that support it'),
        device.category);
    altRow.get_children()[0].add_style_class_name('usbee-detail-warning');
    detailBox.add_child(altRow);
}

/**
 * Build the transport pill strip menu item (CONTEXT 260526-dmj §C).
 *
 * "Interesting" predicate: an active DisplayPort or Thunderbolt alt mode, or
 * USB4, from `typec.dp_active`, `typec.tb_active` and `typec.usb4_active`
 * tested `=== true` (an absent flag is unknown, never false-as-shown). The
 * USB 2 and USB 3 pills are derived from `link.speed_mbps` and join the
 * strip only when it renders at all: USB 2 or 3 on its own is the expected
 * baseline and would be noise. Port entries carry no link speed, so the old
 * "Type-C port negotiated USB 2 only" trigger cannot fire on Devices6 and is
 * gone (consumer spec section 8, closing note).
 *
 * Pills render in a fixed order — USB → DisplayPort → Thunderbolt — so
 * grouping reads predictably across devices.
 *
 * @param {object} device  Unpacked store entry.
 * @returns {PopupMenu.PopupBaseMenuItem|null}  null when no pill should render.
 */
function buildTransportPillStrip(device) {
    const typec = device.sections?.typec ?? {};
    const speed = device.sections?.link?.speed_mbps;
    const hasSpeed = typeof speed === 'number' && Number.isFinite(speed);
    const usb2 = hasSpeed && speed >= 1 && speed <= 480;
    const usb3 = hasSpeed && speed >= 5000;
    const usb4 = typec.usb4_active === true;
    const dp   = typec.dp_active === true;
    const tb   = typec.tb_active === true;

    const interesting = dp || tb || usb4;
    if (!interesting) return null;

    const pills = [];
    if (usb2) pills.push(_('USB 2'));
    if (usb3) pills.push(_('USB 3'));
    if (usb4) pills.push(_('USB 4'));
    if (dp)   pills.push(_('DisplayPort'));
    if (tb)   pills.push(_('Thunderbolt'));

    const item = new PopupMenu.PopupBaseMenuItem({
        reactive:  false,
        can_focus: false,
    });
    const strip = new St.BoxLayout({
        vertical:    false,
        x_expand:    true,
        style_class: 'usbee-pill-strip',
    });
    for (const label of pills) {
        strip.add_child(new St.Label({
            text:        label,
            style_class: 'usbee-pill',
        }));
    }
    item.add_child(strip);
    return item;
}

/**
 * Render the structured Charger PDOs block (CONTEXT 260526-dmj §D), from
 * `power.pdos`.
 *
 * No-op when the list is absent or empty. When non-empty, renders a header
 * row followed by one row per advertised PDO. The active PDO (`active ===
 * true`, the daemon's only marker) gets a leading ◀ and a bolder key label.
 *
 * The CEILING PDO — the highest power this charger and cable advertise — is
 * marked too (quick task 260915-ikd), because "what it is using versus the
 * most it could use" is the direct answer to why a laptop charges slowly.
 * The two markers compose across COLUMNS rather than competing in one: the
 * active marker owns the key (◀ plus bold), the ceiling appends "(max)" to
 * the key and bolds the VALUE, whose numbers are what the reader came for.
 *
 * Voltage rendering: a PDO with a `max_voltage_mv` (PPS and variable
 * supplies; the key is absent for fixed ones) renders as a range "5–11 V",
 * anything else as "5 V". The kind annotation comes from pdoKindSuffix().
 * Voltages and currents are millivolts and milliamps on the wire and go
 * straight to formatVolts / formatAmps.
 *
 * The "Charger PDOs" header row carries the list's source caption
 * ("charger claim", SRC-01); the individual PDO rows carry none.
 *
 * @param {St.BoxLayout} detailBox  Parent vertical box.
 * @param {object} device           Unpacked store entry.
 * @param {object} ctx              buildRenderContext() result.
 */
function buildPdoListBlock(detailBox, device, ctx) {
    const list = device.sections?.power?.pdos;
    const pdos = Array.isArray(list)
        ? list.filter(p => p !== null && typeof p === 'object') : [];
    if (pdos.length === 0) return;

    detailBox.add_child(buildPropertyRow(
        _('Charger PDOs'), '', device.category,
        sourceCaptionFor(device, ctx, ['power.pdos'])));

    // Derived client-side from `power.pdos[].power_mw`. null when the list
    // has one entry (the ceiling would be itself), when the maximum is tied,
    // or when nothing advertises real power; the marker is then simply not
    // rendered.
    const maxIdx = maxPdoIndex(pdos);

    for (const pdo of pdos) {
        const isActive = pdo.active === true;
        const isMax = maxIdx !== null && pdo.index === maxIdx;

        // A range needs a maximum to print. A PPS PDO always carries one; a
        // present maximum equal to the minimum would read "5–5 V", so it
        // prints flat.
        const hasMax = typeof pdo.max_voltage_mv === 'number';
        const isRange = hasMax
            && (pdo.kind === 'pps' || pdo.max_voltage_mv !== pdo.voltage_mv);
        const voltsText = isRange
            // Strip the trailing " V" from the min side so the unit only
            // appears once after the en-dash (e.g. "5–11 V", not "5 V–11 V").
            ? `${formatVolts(pdo.voltage_mv).replace(' V', '')}–${formatVolts(pdo.max_voltage_mv)}`
            : formatVolts(pdo.voltage_mv);
        const ampsText = formatAmps(pdo.current_ma);
        const wattsText = formatWatts(pdo.power_mw / 1000);

        const valueText = `${voltsText} — ${ampsText} — ${wattsText}`
            + pdoKindSuffix(pdo.kind);

        let keyText = isActive
            ? `${_('◀')} ${pdo.index}`
            : `${pdo.index}`;
        if (isMax) {
            // Translators: %s is the PDO's number, already carrying the ◀
            // active marker when this is also the one in use. "max" means
            // the highest power this charger and cable ADVERTISE — not the
            // power being drawn. Keep it an annotation; the parentheses are
            // what let it sit beside a number in any locale.
            keyText = _('%s (max)').format(keyText);
        }

        const pdoRow = buildPropertyRow(keyText, valueText, device.category);
        if (isActive)
            pdoRow.add_style_class_name('usbee-pdo-active');
        if (isMax)
            pdoRow.add_style_class_name('usbee-pdo-max');
        detailBox.add_child(pdoRow);
    }
}

/**
 * Build a single horizontal property row (key + value labels).
 *
 * The key label uses .usbee-detail-key (dim secondary colour).
 * The value label uses .usbee-detail-value (regular weight).
 * DIAG-02: value wraps cleanly via clutter_text.line_wrap.
 *
 * Both labels MUST clear the ellipsize mode St.Label ships with
 * (PANGO_ELLIPSIZE_END). ClutterText hands Pango both the ellipsize mode
 * and the wrap mode but never sets a layout height, and Pango's default
 * height of -1 means "ellipsize at line one" — so an St.Label with
 * line_wrap = true and the stock ellipsize still renders exactly one
 * truncated line. Setting ellipsize = NONE is what makes the wrap above
 * take effect (quick task 260910-ggy).
 *
 * Clearing it on the KEY label matters for a second reason: with an
 * ellipsize mode set, ClutterText reports a minimum width of 0, so a
 * squeezed row could truncate the key too. With ellipsize = NONE and no
 * wrap, its minimum width is its natural width — the key is always shown
 * in full and the value column absorbs the squeeze.
 *
 * An optional caption (SRC-01, D-08) is appended as a third label after the
 * value, in the dim .usbee-detail-source style, so index 1 stays the value
 * label. It is set through .text like the others and is never ellipsized:
 * a short caption must never be cut. Without one the row keeps exactly its
 * two children.
 *
 * @param {string} key    Translated left-column label (e.g. 'Speed').
 * @param {string} value  Raw daemon string — rendered via .text, never markup.
 * @param {string} _category  Device category (unused here; passed for forward use).
 * @param {?string} [caption]  Translated source caption from sourceCaptionFor().
 * @returns {St.BoxLayout}
 */
function buildPropertyRow(key, value, _category, caption = null) {
    // WR-06: St.BoxLayout defaults to horizontal (vertical: false). The
    // .usbee-detail-row style_class gives the inter-column spacing instead of
    // a generic descendant selector on StBoxLayout.
    const row = new St.BoxLayout({
        vertical:    false,
        x_expand:    true,
        style_class: 'usbee-detail-row',
    });

    const keyLbl = new St.Label({
        text:        key,
        x_expand:    false,
        // Sit on the first line of a value that wrapped to several.
        y_align:     Clutter.ActorAlign.START,
        style_class: 'usbee-detail-key',
    });
    keyLbl.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;

    const valLbl = new St.Label({
        text:        value,
        x_expand:    true,
        style_class: 'usbee-detail-value',
    });
    // DIAG-02: multi-line diagnostic strings must wrap cleanly.
    valLbl.clutter_text.ellipsize      = Pango.EllipsizeMode.NONE;
    valLbl.clutter_text.line_wrap      = true;
    valLbl.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;

    row.add_child(keyLbl);
    row.add_child(valLbl);

    if (typeof caption === 'string' && caption !== '') {
        const srcLbl = new St.Label({
            text:        caption,
            x_expand:    false,
            y_align:     Clutter.ActorAlign.START,
            style_class: 'usbee-detail-source',
        });
        srcLbl.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
        row.add_child(srcLbl);
    }
    return row;
}
