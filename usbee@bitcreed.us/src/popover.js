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
import {hasIssue, formatVolts, formatAmps, formatWatts, rowAccessibleName}
    from './device-store.js';
import {batteryRowParts, nonPdPowerMode, pdoListOwner, trustedPower}
    from './charging-policy.js';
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

// The order the trust row names its flags: zero VID first, reserved current last (design spec table
// 4.30). A flag code not listed here is omitted.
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

// A closed map (design spec table 4.6), so no raw token is printed beside the numbers.
// Concatenated, not a template literal: xgettext skips a msgid inside `${}`.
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
 * Every removeAll() of a section goes through here: it destroys the rows, so _usbeeRows and
 * _usbeeOwnedItems must drop with them or a later in-place update calls into destroyed objects.
 */
function clearSection(section) {
    // Detach accordion handlers and forget the shim's _openedSubMenu before teardown: a stale one
    // would call into a finalized PopupSubMenu ("instance is invalid").
    for (const item of section._getMenuItems()) {
        detachAccordionHandler(item);
        section._usbeeForgetSubMenu?.(item.menu);
    }
    section.removeAll();
    section._usbeeRows = [];
    section._usbeeOwnedItems = null;
}

/**
 * Shared by the rebuild and in-place paths so they agree on the current filters. Read live on
 * every call.
 */
function readFilterFlags(settings) {
    return {
        hideEmpty:   settings.get_boolean('hide-empty-ports'),
        showHubs:    settings.get_boolean('show-hubs'),
        showTech:    settings.get_boolean('show-technical-details'),
        hideBuiltin: settings.get_boolean('hide-builtin-devices'),
    };
}

/**
 * Shared by both render paths. The order is groupOrder()'s: a dock, its devices and monitors
 * follow their port, and an issue in any member lifts the whole group.
 */
function visibleDevices(gated, flags, byId) {
    let devices = gated;
    if (flags.hideEmpty)
        devices = devices.filter(d => !(d.category === 'typec_port' && d.status === 'empty'));
    // A hub with an issue shows even when hubs are hidden, or the header would count an issue with
    // no row to open.
    if (!flags.showHubs)
        devices = devices.filter(d => d.category !== 'hub' || hasIssue(d));
    // Soldered-in hardware is hidden unless it has an issue, as for hubs above.
    if (flags.hideBuiltin)
        devices = devices.filter(d => !isBuiltInDevice(d) || hasIssue(d));

    return groupOrder(devices, byId, hasIssue);
}

/**
 * `byId` covers every gated entry, hidden rows included, so a hidden hub's headline still
 * resolves. `settings` and `scrollTo` are not part of the row fingerprint.
 */
function buildRenderContext(store, flags, snapshot, anchors, settings, scrollTo) {
    return {
        showTech: flags.showTech,
        showHubs: flags.showHubs,
        battery: store.hasFeature('battery'),
        sources: store.hasFeature('sources'),
        kinds: snapshot.kinds,
        byId: snapshot.byId,
        anchors: anchors instanceof Map ? anchors : new Map(),
        settings: settings ?? null,
        scrollTo: scrollTo ?? null,
    };
}

/**
 * The one Features-gated read per render pass: filters, rows and header count all use it, so no
 * row builder needs its own flag check.
 */
function gatedSnapshot(store) {
    const kinds = kindFlags(name => store.hasFeature(name));
    // Marked on this per-pass view so filters, rows, header and fingerprint agree; store.devices
    // stays wire data.
    const devices = markDataRateIgnored(gateEntries(store.devices, kinds), store.rateIgnoreKeys);
    const byId = new Map();
    for (const device of devices) {
        if (typeof device?.id === 'string')
            byId.set(device.id, device);
    }
    return {kinds, devices, byId};
}

function headlineResolver(ctx) {
    return id => {
        const entry = ctx.byId.get(id);
        return entry === undefined ? null : resolveHeadline(entry);
    };
}

/**
 * Iterates the live `section._usbeeRows`, not a captured array, which would keep rows the
 * in-place update has destroyed. The signal id is stashed so it can be disconnected before the
 * row's menu is destroyed.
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

/** Safe on any menu item, with or without a handler. */
function detachAccordionHandler(row) {
    if (row._usbeeAccordionSigId && row.menu) {
        row.menu.disconnect(row._usbeeAccordionSigId);
        row._usbeeAccordionSigId = 0;
    }
}

/**
 * Full rebuild on popover open; returns the row count, whether all are USB devices, and the
 * issue count. Pass tile.js's `settings`: getSettings() reads the schema from disk.
 */
export function populateDeviceRows(section, store, settings) {
    // Must be first: never mutate while iterating.
    clearSection(section);

    const flags = readFilterFlags(settings);
    const snapshot = gatedSnapshot(store);
    const {devices, anchors} = visibleDevices(snapshot.devices, flags, snapshot.byId);

    if (devices.length === 0) {
        // An empty list after filtering is not an empty bus: name the filters as the cause.
        const emptiedByFilters = snapshot.devices.length > 0;
        const placeholder = new PopupMenu.PopupMenuItem(
            emptiedByFilters
                ? _('All devices hidden by the current filters')
                : _('No USB devices attached'),
            {reactive: false, can_focus: false},
        );
        section.addMenuItem(placeholder);
        // The placeholder is recorded as ours, so the in-place update may replace it with rows but
        // never touches other single-item states such as Loading….
        section._usbeeRows = [];
        section._usbeeOwnedItems = [placeholder];
        return {count: 0, usbOnly: true, issues: 0};
    }

    const ctx = buildRenderContext(store, flags, snapshot, anchors, settings,
        section._usbeeScrollTo);
    const rows = [];
    for (const device of devices) {
        const row = buildDeviceRow(device, ctx);
        section.addMenuItem(row);
        rows.push(row);
    }

    for (const row of rows)
        attachAccordionHandler(section, row);

    // _usbeeRows and _usbeeOwnedItems are deliberately the same array, so in-place splices keep the
    // ownership check accurate.
    section._usbeeRows = rows;
    section._usbeeOwnedItems = rows;
    return {
        // `usbOnly` lets the header say "USB devices" only when no monitor or Thunderbolt entry is
        // listed.
        count: devices.length,
        usbOnly: devices.every(countsAsUsbDevice),
        issues: devices.filter(hasIssue).length,
    };
}

/**
 * Updates the list without destroying rows, so open panels and the scroll position survive a
 * filter or store change. null: the section is not showing device rows, so leave the header
 * alone.
 */
export function updateDeviceRowsInPlace(section, store, settings) {
    const flags = readFilterFlags(settings);

    // Ownership check first: the live items must be identical, in order, to the recorded ones. A
    // length check would pass for other, destroyed objects. This also leaves the Loading… row
    // alone.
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
        // Safe only after the check above, which proves our own placeholder is on screen and not
        // the Loading… row.
        return populateDeviceRows(section, store, settings);
    }

    const snapshot = gatedSnapshot(store);
    const {devices, anchors} = visibleDevices(snapshot.devices, flags, snapshot.byId);
    if (devices.length === 0) {
        // Delegated so the "hidden by the current filters" wording lives in one place.
        return populateDeviceRows(section, store, settings);
    }

    const ctx = buildRenderContext(store, flags, snapshot, anchors, settings,
        section._usbeeScrollTo);
    const wanted = new Map(devices.map(d => [d.id, d]));

    // Order matters: detach the handler, forget _openedSubMenu, then close and destroy, so nothing
    // fires mid-teardown and no reference to a destroyed submenu stays.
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

    // Survivors are not re-sorted, so groupInsertIndex places new rows. _getMenuItems() leaves
    // submenus out, so the array index is the section position.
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

    // moveMenuItem moves the row actor but not its submenu's, so a member row away from its group
    // forces a rebuild.
    if (!groupsContiguous(rows.map(r => r._usbeeDeviceId), ctx.anchors))
        return populateDeviceRows(section, store, settings);

    // Repaint only rows whose fingerprint changed, keeping each actor so an open panel stays open.
    // Survivors are not re-sorted: that would move the row being read.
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
        count: devices.length,
        usbOnly: devices.every(countsAsUsbDevice),
        issues: devices.filter(hasIssue).length,
    };
}

/**
 * PopupSwitchMenuItem.activate() chains to super for anything but the space key, which closes
 * all of Quick Settings. This override only toggles; 'toggled' does the write, so add no second
 * write path.
 */
const USBeeSwitchMenuItem = GObject.registerClass(
class USBeeSwitchMenuItem extends PopupMenu.PopupSwitchMenuItem {
    activate(_event) {
        this.toggle();
    }
});

/**
 * Two-way bound to the preferences' keys. `syncing` stops a loop: on Shell 50 setToggleState()
 * emits 'toggled', which would write every external change straight back.
 */
export function buildOptionsSection(settings, registry) {
    const item = new PopupMenu.PopupSubMenuMenuItem(_('Options'), true);
    item.icon.icon_name = 'view-list-symbolic';

    // `hide-*` keys keep their polarity, so each switch reads word for word like its preferences
    // twin.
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

        const toggledId = row.connect('toggled', (_row, state) => {
            if (syncing) return;
            settings.set_boolean(key, state);
        });
        registry.addSignal(row, toggledId);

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
 * Two items: the state item with Start buttons, then the "Show details" disclosure as its
 * sibling, since a submenu item belongs in a section.
 */
export function populateEmptyState(section) {
    clearSection(section);
    section.addMenuItem(buildEmptyStateItem());
    section.addMenuItem(buildEmptyStateDetailsItem());
}

/**
 * Without this row the list would claim "No USB devices attached" before anything is counted.
 * No command or button, and the same msgid as the tile.
 */
export function populateLoadingState(section) {
    clearSection(section);
    section.addMenuItem(new PopupMenu.PopupMenuItem(
        _('Loading…'),
        {reactive: false, can_focus: false},
    ));
}

export function populateNotInstalledState(section) {
    clearSection(section);
    section.addMenuItem(buildDaemonNotInstalledItem());
}

export function populateServiceNotSetUpState(section) {
    clearSection(section);
    section.addMenuItem(buildServiceNotSetUpItem());
}

export function populateOutOfDateState(section, detectedVersion = '') {
    clearSection(section);
    section.addMenuItem(buildDaemonOutOfDateItem(detectedVersion));
}

export function populateTooNewState(section, projectUrl) {
    clearSection(section);
    section.addMenuItem(buildDaemonTooNewItem(projectUrl));
}

/** All device data reaches labels through `.text`, never markup. */
function buildDeviceRow(device, ctx) {
    const row = new PopupMenu.PopupSubMenuMenuItem('', true);
    row.add_style_class_name('usbee-device-row');
    scrollToOnKeyFocus(row, ctx);

    row._usbeeDeviceId = device.id;
    applyRowHeader(row, device);
    applyRowGrouping(row, ctx.anchors.has(device.id));
    populateDeviceRowMenu(row, device, ctx);
    row._usbeeFingerprint = rowFingerprint(device, ctx);
    return row;
}

/**
 * The Shell moves key focus to an off-screen item without scrolling. Hovering also gives focus,
 * so a hovered item is left alone, or scrolling would fight the wheel.
 */
function scrollToOnKeyFocus(item, ctx) {
    // Taken out of ctx first, or the long-lived handler would keep an old device snapshot alive.
    const {scrollTo} = ctx;
    if (scrollTo === null) return;
    item.connect('key-focus-in', () => {
        if (!item.hover)
            scrollTo(item);
    });
}

/**
 * Everything a row renders from, including what it reads from other entries. null never
 * compares equal, so an unserializable row is always repainted.
 */
function rowFingerprint(device, ctx) {
    try {
        const limitingHubId = deriveLinkInfo(device).limitingHubId;
        return JSON.stringify({
            device,
            showTech: ctx.showTech,
            battery: ctx.battery,
            sources: ctx.sources,
            kinds: ctx.kinds,
            showHubs: ctx.showHubs,
            topo:     deriveTopologyInfo(device, ctx.byId),
            dataLink: device.category === 'typec_port'
                ? dataLinkForPort(device, ctx.byId) ?? null : null,
            anchor: ctx.anchors?.get(device.id) ?? null,
            limitingHub: limitingHubId === null
                ? null : headlineResolver(ctx)(limitingHubId),
        });
    } catch (_e) {
        return null;
    }
}

/** Idempotent: the in-place refresh calls it again on a surviving row. */
function applyRowHeader(row, device) {
    const headline = resolveHeadline(device);
    row.label.text = headline;

    const devIcon = iconForDevice(device);
    if (typeof devIcon === 'string')
        row.icon.icon_name = devIcon;
    else
        row.icon.gicon = devIcon;

    const issue = hasIssue(device);
    if (issue)
        row.add_style_class_name('usbee-row-warning');
    else
        row.remove_style_class_name('usbee-row-warning');

    row._usbeeIssueIcon?.destroy();
    row._usbeeIssueIcon = null;
    if (issue) {
        // No color of its own: the row's text color is readable on a light
        // and on a dark style, amber on the light one is not.
        row._usbeeIssueIcon = new St.Icon({
            icon_name:   'dialog-warning-symbolic',
            style_class: 'popup-menu-icon',
        });
        insertBeforeChevron(row, row._usbeeIssueIcon);
    }

    row._usbeeRateLabel?.destroy();
    row._usbeeRateLabel = null;

    const link = deriveLinkInfo(device);
    // null hands the name back to the Shell, which reads the title.
    row.accessible_name = rowAccessibleName(headline, link.rateText, issue);
    if (link.rateText === '') return;

    const rateLabel = new St.Label({
        text:        link.rateText,
        y_align:     Clutter.ActorAlign.CENTER,
        style_class: 'usbee-row-rate',
    });
    // One color class per label avoids a specificity race. Amber is the fallback for a `warning` on
    // a data_rate code this build does not know; an ignored or unneeded rate is uncolored.
    const ignored = isDataRateIgnored(device);
    const verdictClass = rateCaptionStyleClass(link, ignored);
    if (!ignored) {
        if (verdictClass !== '')
            rateLabel.add_style_class_name(verdictClass);
        else if (link.isWarning)
            rateLabel.add_style_class_name('usbee-detail-warning');
    }
    insertBeforeChevron(row, rateLabel);
    row._usbeeRateLabel = rateLabel;
}

/** Before PopupSubMenuMenuItem's `_triangleBin`, or appended when there is none. */
function insertBeforeChevron(row, actor) {
    const index = row.get_children().indexOf(row._triangleBin);
    if (index >= 0)
        row.insert_child_at_index(actor, index);
    else
        row.add_child(actor);
}

/**
 * Grouping is list order plus this style class: a submenu inside a PopupSubMenu is not a
 * supported Shell pattern. Idempotent.
 */
function applyRowGrouping(row, isMember) {
    if (isMember)
        row.add_style_class_name('usbee-device-row-child');
    else
        row.remove_style_class_name('usbee-device-row-child');
}

/**
 * removeAll() leaves the submenu open, so a surviving row is refilled in place. It destroys the
 * ignore switch, so keyboard focus is moved to the new switch or the row.
 */
function populateDeviceRowMenu(row, device, ctx) {
    const focus = global.stage.get_key_focus();
    const hadFocus = focus !== null && row.menu.actor.contains(focus);
    const switchHadFocus = hadFocus && focus === row._usbeeIgnoreSwitch;

    row.menu.removeAll();
    row._usbeeIgnoreSwitch = null;

    const sections = device.sections ?? {};
    const identity = sections.identity ?? {};
    // Distrusted figures are stripped, so no "Powering" or contract row renders from them.
    const power = trustedPower(sections.power);
    const nonPdMode = nonPdPowerMode(device);
    const link = deriveLinkInfo(device);

    const pillStripItem = buildTransportPillStrip(device);
    if (pillStripItem)
        row.menu.addMenuItem(pillStripItem);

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

    if (device.subtitle) {
        detailBox.add_child(buildPropertyRow(
            _('Summary'), device.subtitle));
    }

    buildTopologyCaptions(detailBox, device, ctx);

    // Always rendered, not just as a name fallback: a named device would otherwise show its part
    // number nowhere.
    const usbIdText = usbIdRowText(device);
    if (usbIdText !== '') {
        // Translators: label for a device's USB vendor:product identifier,
        // e.g. "1d6b:0003". Matches the wording `lsusb` prints ("ID
        // 1d6b:0003"), which is where a user meets the term elsewhere.
        detailBox.add_child(buildPropertyRow(
            _('USB ID'), usbIdText));
    }

    buildLinkBlock(detailBox, device, link, ctx);

    buildNetworkBlock(detailBox, device, ctx);

    buildDisplayBlock(detailBox, device, ctx);

    buildThunderboltBlock(detailBox, device, ctx);

    // Before the property loop, so the most actionable rows are at the top; only the verdict's
    // severity decides the amber.
    const charging = chargingRowText(verdictOf(device, 'charging'));
    if (charging !== null) {
        const chargingRow = buildPropertyRow(
            charging.key, charging.value);
        if (charging.isWarning)
            chargingRow.get_children()[0].add_style_class_name('usbee-detail-warning');
        detailBox.add_child(chargingRow);
        if (charging.detail) {
            const detailRow = buildPropertyRow(
                _('Detail'), charging.detail);
            if (charging.isWarning)
                detailRow.get_children()[0].add_style_class_name('usbee-detail-warning');
            detailBox.add_child(detailRow);
        }
    }

    // A fault makes the collapsed row amber, so the panel names it near the top; buildPropertyLoop
    // then skips kernel.over_current_count.
    const fault = faultRowText(verdictOf(device, 'fault'),
        sections.kernel?.over_current_count);
    if (fault !== null) {
        const faultRow = buildPropertyRow(fault.key, fault.value,
            fault.captionKeys === null ? null
                : sourceCaptionFor(device, ctx, fault.captionKeys));
        faultRow.get_children()[0].add_style_class_name('usbee-detail-warning');
        detailBox.add_child(faultRow);
    }

    buildBatteryBlock(detailBox, device, ctx);

    // A Type-C port reads the attached entry's or dock router's `data_link` verdict. Never amber:
    // no code of the family is a warning.
    const dataLink = device.category === 'typec_port'
        ? dataLinkRowText(dataLinkForPort(device, ctx.byId))
        : dataLinkRowText(verdictOf(device, 'data_link'));
    if (dataLink !== null) {
        detailBox.add_child(buildPropertyRow(
            dataLink.key, dataLink.value));
    }

    // Cable trust row (CONTEXT 260526-dmj §B; TB-03), from `trust.state`,
    // `trust.flags` and the `cable_trust` verdict. Always visible when there
    // is something to say, independent of show-technical-details because
    // cable safety is glance priority.
    buildTrustRow(detailBox, device);

    // What the port supplies to the device on it. The daemon publishes the key
    // only while the port sources power.
    if (typeof power.sourcing_mw === 'number' && power.sourcing_mw > 0) {
        detailBox.add_child(buildPropertyRow(
            _('Powering'), formatWatts(power.sourcing_mw / 1000),
            sourceCaptionFor(device, ctx, ['power.sourcing_mw'])));
    }

    if (nonPdMode !== null) {
        // A port without USB PD has no contract, so "Power mode" takes that row's place;
        // buildPropertyLoop skips the key and typec.pd_revision.
        detailBox.add_child(buildPropertyRow(
            labelForKey('typec.power_op_mode'),
            formatValueForKey('typec.power_op_mode', nonPdMode)));
    } else if (typeof power.contract_mv === 'number'
        && typeof power.requested_ma === 'number') {
        detailBox.add_child(buildPropertyRow(
            labelForKey('power.contract_mv'),
            // Translators: a USB PD contract, voltage then current, e.g.
            // "20 V @ 3 A".
            _('%s @ %s').format(formatVolts(power.contract_mv),
                formatAmps(power.requested_ma)),
            sourceCaptionFor(device, ctx, ['power.contract_mv', 'power.requested_ma'])));
    }

    // Always visible when present: charging capability is glance priority.
    buildPdoListBlock(detailBox, device, ctx);

    buildHubBlock(detailBox, device);

    buildAltModeBlock(detailBox, device);

    // An unbound driver is an absent `identity.driver`. Only USB devices and hubs can have one, so
    // testing other categories would flag them all.
    if ((device.category === 'usb_device' || device.category === 'hub')
        && device.status !== 'empty'
        && identity.driver === undefined) {
        const driverRow = buildPropertyRow(
            _('Driver'), _('not bound'));
        driverRow.add_style_class_name('usbee-detail-driver-missing');
        detailBox.add_child(driverRow);
    }

    // Detail panel only: the row title deliberately stays unchanged.
    if (typeof identity.device_subclass === 'string'
        && identity.device_subclass !== '') {
        detailBox.add_child(buildPropertyRow(
            _('Subclass'), identity.device_subclass));
    }

    buildPropertyLoop(detailBox, device, ctx);

    row.menu.addMenuItem(detailItem);

    // Last item of the expanded panel (quick task 261209-l9k D-05).
    buildRateIgnoreSwitch(row, device, ctx);

    if (hadFocus) {
        const next = switchHadFocus ? row._usbeeIgnoreSwitch : null;
        (next ?? row).grab_key_focus();
    }
}

/**
 * No settings listener, which would outlive the row: extension.js applies the key to the store,
 * whose 'changed' repaints. Without a serial the key covers every identical device.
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

    item.connect('toggled', (_item, state) => {
        const entries = rateIgnoreEntries(
            settings.get_value('data-rate-ignores').deepUnpack());
        const listed = entries.some(([listedKey]) => listedKey === key);
        if (state === listed)
            return;
        const next = state
            ? withRateIgnore(entries, key, resolveHeadline(device))
            : withoutRateIgnore(entries, key);
        settings.set_value('data-rate-ignores', new GLib.Variant('a(ss)', next));
    });
    scrollToOnKeyFocus(item, ctx);
    row._usbeeIgnoreSwitch = item;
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
 * The adapter's own link, then errors only when a counter is above zero. Missing or invalid
 * keys are omitted, never shown as 0.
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
    // Both known `network` codes are notices: neutral rows, never amber.
    let detail = null;
    let caption = null;
    if (value !== null && !parts.linkDown) {
        const linkText = value;
        const text = networkLinkRowText(value, verdictOf(device, 'network'),
            headlineResolver(ctx));
        value = text.value;
        detail = text.detail;
        // The plain link text is the negotiated speed; a verdict clause adds another figure, so it
        // takes no caption. "No link" never has one.
        if (value === linkText) {
            caption = sourceCaptionFor(device, ctx, parts.duplex === null
                ? ['network.speed_mbps'] : ['network.speed_mbps', 'network.duplex']);
        }
    }
    if (value !== null) {
        detailBox.add_child(buildPropertyRow(
            // Translators: row label for a USB network adapter's own link.
            _('Ethernet'), value, caption));
        if (detail !== null) {
            detailBox.add_child(buildPropertyRow(
                _('Detail'), detail));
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
            _('Errors'), errors,
            sourceCaptionFor(device, ctx, errorKeys)));
    }
}

/**
 * Missing or invalid keys are omitted, never shown as 0. Live mode shows the figures when read,
 * else the status. Display verdicts are never amber.
 */
function buildDisplayBlock(detailBox, device, ctx) {
    const parts = displayRowParts(device, ctx.kinds);
    if (parts === null) return;

    // `keys` names the display keys behind a row, for its source caption.
    const addRow = (key, value, keys = null) => {
        if (typeof value === 'string' && value !== '') {
            detailBox.add_child(buildPropertyRow(key, value,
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
 * The kernel's generation number and speed class, never a Thunderbolt marketing name. A peer
 * has no generation and shows the class alone.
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
            _('Thunderbolt'), value));
    }
}

/**
 * Display only: no tier, verdict or notification derives from it. Missing or invalid keys are
 * omitted, never shown as 0.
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
        // A status-only summary shows no capacity, so it gets no caption.
        detailBox.add_child(buildPropertyRow(
            labelForKey('battery.capacity_pct'), summary,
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
            sourceCaptionFor(device, ctx, thresholdKeys)));
    }

    if (parts.behaviour !== null) {
        detailBox.add_child(buildPropertyRow(
            labelForKey('battery.charge_behaviour'),
            formatValueForKey('battery.charge_behaviour', parts.behaviour)));
    }
    if (parts.chargeType !== null) {
        detailBox.add_child(buildPropertyRow(
            labelForKey('battery.charge_type'),
            formatValueForKey('battery.charge_type', parts.chargeType)));
    }
    if (parts.acOnline !== null) {
        detailBox.add_child(buildPropertyRow(
            labelForKey('battery.ac_online'),
            // Translators: AC power row value, the mains adapter is plugged in.
            parts.acOnline ? _('connected')
                // Translators: AC power row value, no mains adapter.
                : _('not connected')));
    }
}

/**
 * The hub count never falls back to the raw depth, which counts built-in hubs. A Thunderbolt
 * entry has no `via` and names the row it is listed under; a port gets no "Through:".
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
            _('Path'), depthText));
    }

    let throughHeadline = topo.viaHeadline;
    if ((typeof throughHeadline !== 'string' || throughHeadline === '')
        && (device.category === 'thunderbolt_device'
            || device.category === 'thunderbolt_peer'))
        throughHeadline = headlineResolver(ctx)(ctx.anchors?.get(device.id));

    if (typeof throughHeadline === 'string' && throughHeadline !== '') {
        detailBox.add_child(buildPropertyRow(
            _('Path'),
            // Translators: %s is the name of the dock, Thunderbolt router or
            // USB-C port this device's USB tree is connected through.
            _('Through: %s').format(throughHeadline)));
    }
}

/**
 * null unless the daemon lists `sources` and the present keys share one known token. Display
 * only: never on the collapsed row, tile, notification or sort.
 */
function sourceCaptionFor(device, ctx, keys) {
    return sourceCaption(sourceTokenOf(device?.sections?.sources, keys, ctx?.sources));
}

/**
 * Every `section.key` no dedicated block shows: default tier first, then technical ones. Some
 * are skipped only when a block above already shows them.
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
            labelForKey(key), formatValueForKey(key, value),
            sourceCaptionFor(device, ctx, key)));
    }

    if (!ctx.showTech) return;
    const technical = pairs.filter(([key, value]) => propertyTierFor(key, value) === 'tech');
    if (technical.length === 0) return;

    const sep = buildPropertyRow(_('Technical details'), '');
    sep.add_style_class_name('usbee-detail-separator');
    detailBox.add_child(sep);
    for (const [key, value] of technical) {
        detailBox.add_child(buildPropertyRow(
            labelForKey(key), formatValueForKey(key, value),
            sourceCaptionFor(device, ctx, key)));
    }
}

/**
 * An `epr_contradiction` verdict replaces the state sentence. Amber only for that, state
 * `warned` or a `warning` flag; a `note` flag never reads as a fault.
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
        _('Cable trust'), trustValue);
    const isWarning = epr || trust?.state === 'warned'
        || included.some(i => i.flag.severity === 'warning');
    if (isWarning)
        trustRow.get_children()[0].add_style_class_name('usbee-detail-warning');
    detailBox.add_child(trustRow);
}

/**
 * One fact per row and no instruction; prose comes from code and facts, never the daemon's
 * English summary.
 * below_capability must never look like a fault; only degraded is amber. Color is never the
 * only cue.
 */
function buildLinkBlock(detailBox, device, link, ctx) {
    if (link.rateText === '') return;

    const ignored = isDataRateIgnored(device);

    // The measured rate alone. `link.usb_version` is deliberately left out: its commonest value,
    // "2.1", names no real USB specification.
    const base = link.rateText;

    let valueText = base;
    // The "below the %s this device needs" sentence adds a descriptor figure, so that value takes
    // no caption.
    let linkCaptioned = true;
    if (link.verdict === 'at_capability') {
        // Translators: %s is a link rate ("10 Gb/s"). The device is running as fast as it is able
        // to.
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

    const linkRow = buildPropertyRow(_('Link'), valueText,
        linkCaptioned ? sourceCaptionFor(device, ctx, ['link.speed_mbps']) : null);
    if (link.isWarning && !ignored)
        linkRow.get_children()[0].add_style_class_name('usbee-detail-warning');
    // The value column takes the verdict color, the key keeps the warning amber. Index 1 is the
    // value; on an unexpected child list skip the styling rather than throw in the compositor.
    const linkVerdictClass = rateCaptionStyleClass(link, ignored);
    const linkCells = linkRow.get_children();
    if (linkVerdictClass !== '' && linkCells.length >= 2)
        linkCells[1].add_style_class_name(linkVerdictClass);
    detailBox.add_child(linkRow);

    if (link.showCapability) {
        detailBox.add_child(buildPropertyRow(
            // Translators: row label for the speed the device's own
            // descriptor says it supports, as opposed to the speed it
            // actually negotiated on the "Link" row above.
            _('Capability'), link.capableText,
            sourceCaptionFor(device, ctx, ['link.capable_speed_mbps'])));
    }

    // Names the limiting hub even when its row is hidden. No verdict earns an instruction, not even
    // degraded.
    if (link.verdict === 'below_capability' || link.verdict === 'degraded') {
        const culprit = dataRateCulpritText(link.dataRate, headlineResolver(ctx));
        if (culprit) {
            const culpritRow = buildPropertyRow(
                _('Detail'), culprit);
            if (link.isWarning && !ignored)
                culpritRow.get_children()[0].add_style_class_name('usbee-detail-warning');
            detailBox.add_child(culpritRow);
        }
    }
}

/**
 * The committed figure sums declared maxima, not a measured draw: never say "draws" or "using".
 * A self-powered hub publishes no budget.
 */
function buildHubBlock(detailBox, device) {
    const hub = deriveHubInfo(device);

    // `0` is a real answer ("this hub has ports and none are occupied"),
    // which is why deriveHubInfo distinguishes it from null.
    if (hub.portsUsed !== null && hub.portsTotal !== null) {
        detailBox.add_child(buildPropertyRow(
            _('Ports'),
            // Translators: %1$d hub ports occupied, %2$d ports in total.
            _('%d of %d in use').format(hub.portsUsed, hub.portsTotal)));
    }

    if (hub.committedMa !== null) {
        const valueText = hub.budgetMa !== null
            // Translators: %1$d mA committed to this hub's children, %2$d mA
            // the hub's bus-power budget. "Committed", never "drawn" — the
            // figure is the sum of the children's DECLARED maxima.
            ? _('%d of %d mA committed').format(hub.committedMa, hub.budgetMa)
            : _('%d mA committed').format(hub.committedMa);
        const powerRow = buildPropertyRow(
            _('Bus power'), valueText);
        if (hub.overBudget)
            powerRow.get_children()[0].add_style_class_name('usbee-detail-warning');
        detailBox.add_child(powerRow);
    }
}

function altModeKeyText(svids) {
    if (svids.includes(0xff01)) return _('DisplayPort');
    if (svids.includes(0x8087)) return _('Thunderbolt');
    if (svids.length > 0) return svids[0].toString(16).padStart(4, '0');
    return _('Alt mode');
}

/**
 * Only `unsuccessful` with `no_usb_pd` gets a row, as the daemon names the cause. It gives no
 * instruction: a machine without a PD controller could not follow one.
 */
function buildAltModeBlock(detailBox, device) {
    const alt = deriveAltMode(device);
    if (!alt.actionable) return;

    const altRow = buildPropertyRow(
        altModeKeyText(alt.svids),
        // Translators: shown when alt mode did not come up because USB Power Delivery is missing.
        // State the condition only, never "use a port and cable that support…": a machine with no
        // PD controller leaves nothing to swap.
        _('Alt mode did not start — this connection does not provide USB Power Delivery, which needs both a port and a cable that support it'));
    altRow.get_children()[0].add_style_class_name('usbee-detail-warning');
    detailBox.add_child(altRow);
}

/**
 * Only Type-C ports carry these flags (absent is unknown), and no link speed, so there is no
 * USB 2 or 3 pill.
 */
function buildTransportPillStrip(device) {
    const typec = device.sections?.typec ?? {};
    const usb4 = typec.usb4_active === true;
    const dp   = typec.dp_active === true;
    const tb   = typec.tb_active === true;

    const interesting = dp || tb || usb4;
    if (!interesting) return null;

    const pills = [];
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
 * The partner list has no source caption: the daemon labels `power.pdos` `charger_claim` for
 * every role. The active marker owns the key column, the ceiling bolds the value.
 */
function buildPdoListBlock(detailBox, device, ctx) {
    const list = device.sections?.power?.pdos;
    const pdos = Array.isArray(list)
        ? list.filter(p => p !== null && typeof p === 'object') : [];
    if (pdos.length === 0) return;

    const isPartner = pdoListOwner(device.sections?.power) === 'partner';
    detailBox.add_child(buildPropertyRow(
        isPartner
            // Translators: heads the list of USB Power Delivery profiles
            // (PDOs) that the device powered by this port advertises.
            // "Partner" is the USB-C term for the other end.
            ? _('Partner PDOs')
            : _('Charger PDOs'),
        '',
        isPartner ? null : sourceCaptionFor(device, ctx, ['power.pdos'])));

    const maxIdx = maxPdoIndex(pdos);

    for (const pdo of pdos) {
        const isActive = pdo.active === true;
        const isMax = maxIdx !== null && pdo.index === maxIdx;

        // A maximum equal to the minimum prints flat, not "5–5 V".
        const hasMax = typeof pdo.max_voltage_mv === 'number';
        const isRange = hasMax
            && (pdo.kind === 'pps' || pdo.max_voltage_mv !== pdo.voltage_mv);
        const voltsText = isRange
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
            // Translators: %s is the PDO's number, with the ◀ active marker if in use. "max" is the
            // highest power the list's owner advertises, not the power drawn. Keep the parentheses.
            keyText = _('%s (max)').format(keyText);
        }

        const pdoRow = buildPropertyRow(keyText, valueText);
        if (isActive)
            pdoRow.add_style_class_name('usbee-pdo-active');
        if (isMax)
            pdoRow.add_style_class_name('usbee-pdo-max');
        detailBox.add_child(pdoRow);
    }
}

/**
 * St.Label ellipsizes by default, which cuts a wrapped value to one line: both labels must set
 * ellipsize NONE. The caption is third, so index 1 stays the value.
 */
function buildPropertyRow(key, value, caption = null) {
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
