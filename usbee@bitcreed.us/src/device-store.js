// SPDX-License-Identifier: GPL-3.0-or-later
// src/device-store.js
//
// In-memory device snapshot + tile-subtitle derivation. Pure data — no
// D-Bus, no UI here. The DBusClient mutates this store; the USBeeToggle
// reads store.tileText on 'changed'.
//
// The store consumes the org.usbeehive.Devices6 wire through the single
// unpack boundary in src/wire-unpack.js (consumer spec section 5): each
// entry becomes six core strings (id, category, status, headline, subtitle,
// icon) plus a plain-JS `sections` object. A key or section that is absent
// means unknown, and is never defaulted to 0, false or ''.
//
// Tiers 0 and 1 of deriveTileText read typed power.* and typec.* keys and the
// charging / data_rate verdicts through tile-policy.js; Tier 2 delegates to
// link-verdict.js; the below-capability hint between Tier 1 and Tier 2 reads
// the daemon's data_rate code, culprit and companion_missing fact through
// link-verdict.js (countActionableBelowCapability); Tier 3 reads the status
// token. `formatWatts`,
// `formatVolts` and `formatAmps` are pure UI formatting (mW / mV / mA to
// human display) the daemon does not perform on its side.

import GObject from 'gi://GObject';
import {gettext as _, ngettext} from 'resource:///org/gnome/shell/extensions/extension.js';

import {DaemonState, isAwaitingFirstSnapshot} from './daemon-status.js';
import {countsAsUsbDevice, entryAllowed, gateEntries, kindFlags, verdictAllowed}
    from './entry-kinds.js';
import {countActionableBelowCapability, deriveCapabilityTile, formatRate, hasLinkIssue}
    from './link-verdict.js';
import {isDataRateIgnored, markDataRateIgnored} from './rate-ignores.js';
import {applyVerdictTo, moveIdsIn, replaceDeviceIn} from './store-mutations.js';
import {deriveChargingTier} from './tile-policy.js';
import {hasWarningVerdict, unpackDeviceEntry} from './wire-unpack.js';

/** Integer from 10 W up, one decimal below; em-dash for non-finite or negative input. */
export function formatWatts(w) {
    if (!Number.isFinite(w) || w < 0) return _('—');
    return w >= 10 ? `${Math.round(w)} W` : `${w.toFixed(1)} W`;
}

/** Whole volts without decimal ("5 V"), else one decimal; em-dash for invalid input. */
export function formatVolts(mv) {
    if (!Number.isFinite(mv) || mv < 0) return _('—');
    return mv % 1000 === 0
        ? `${mv / 1000} V`
        : `${(mv / 1000).toFixed(1)} V`;
}

/** Two decimals, because 3.25 A and 2.25 A are standard PD currents; trailing zeros dropped. */
export function formatAmps(ma) {
    if (!Number.isFinite(ma) || ma < 0) return _('—');
    return `${Number((ma / 1000).toFixed(2))} A`;
}

/**
 * Same msgids as the verdict-text.js row values, so xgettext merges them; verdict-text.js
 * imports this module, so it cannot be imported here.
 */
function batteryStateLabel(code) {
    switch (code) {
    case 'battery_full':
        // Translators: Tile subtitle under "Battery" when the battery is full.
        return _('Full');
    case 'charge_limit_reached':
        // Translators: Tile subtitle under "Battery", and a port row value:
        // the battery stopped charging at its configured charge limit.
        return _('Charge limit reached');
    case 'charge_paused':
        // Translators: Tile subtitle under "Battery", and a port row value:
        // charging paused between the charge thresholds.
        return _('Charging paused');
    case 'firmware_charge_limit':
        // Translators: Tile subtitle under "Battery", and a port row value:
        // firmware (e.g. a battery-saver mode) caps the charge.
        return _('Charge limited by firmware');
    case 'charging_on_hold':
        // Translators: Tile subtitle under "Battery", and a port row value:
        // the battery's charge behavior setting holds charging.
        return _('Charging on hold');
    case 'not_charging':
        // Translators: Tile subtitle under "Battery", and a port row value:
        // the battery is not charging and no setting explains it.
        return _('Not charging');
    default:
        return _('—');
    }
}

/** Same msgids as label-table.js's typec.power_op_mode values, so xgettext merges them. */
function nonPdModeLabel(token) {
    switch (token) {
    case 'default':
        // Translators: Tile subtitle under the charging direction word, and
        // the "Power mode" row value: the port supplies USB default power
        // (no USB Power Delivery).
        return _('USB default power');
    case 'typec_1_5a':
        // Translators: Tile subtitle under the charging direction word, and
        // the "Power mode" row value: the Type-C 1.5 A current level.
        return _('1.5 A');
    case 'typec_3_0a':
        // Translators: Tile subtitle under the charging direction word, and
        // the "Power mode" row value: the Type-C 3.0 A current level.
        return _('3.0 A');
    default:
        return null;
    }
}

/**
 * Title names the kind of fact, subtitle the value; tiers from a warning down to "Nothing
 * connected". Entries marked `dataRateIgnored` count as nominal.
 */
export function deriveTileText(devices) {
    // Only a warning verdict earns the issue tier, as the tile is the only always-visible surface;
    // charging outranks data rate. Token decisions live in tile-policy.js (unit-tested).
    // A null wattage never reads as 0 W. A powering port without one says "a device": UCSI seldom
    // gives an outbound figure.
    const tier = deriveChargingTier(devices);
    if (tier?.tier === 'on_battery') {
        return {
            // Translators: Tile title when a charger is plugged in but the
            // laptop runs on battery.
            title: _('On battery'),
            // Translators: Tile subtitle under "On battery".
            subtitle: _('charger connected'),
        };
    }
    if (tier?.tier === 'charging_issue') {
        return tier.watts > 0
            ? {
                title: _('Charging'),
                // Translators: Tile subtitle when a port is charging but
                // something (cable, charger, port) is capping it. %s is a
                // formatted wattage like "30 W".
                subtitle: _('%s — limited').format(formatWatts(tier.watts)),
            }
            : {title: _('USB'), subtitle: _('Charging issue')};
    }
    if (tier?.tier === 'slow_link') {
        return {
            title: _('Slow USB link'),
            subtitle: tier.device.headline || tier.device.id || '',
        };
    }
    if (tier?.tier === 'battery') {
        return {
            // Translators: Tile title over a calm battery state such as
            // "Charging paused" or "Charge limit reached".
            title: _('Battery'),
            subtitle: batteryStateLabel(tier.code),
        };
    }
    if (tier?.tier === 'power') {
        const nonPd = tier.watts === null ? nonPdModeLabel(tier.nonPdMode) : null;
        if (tier.direction === 'sink') {
            let subtitle;
            if (nonPd !== null)
                subtitle = nonPd;
            else if (tier.sinkLimited)
                // Translators: Tile subtitle when the sink requests less
                // than its PD contract allows (e.g. a battery charge
                // limit); %s is a formatted wattage like "15 W".
                subtitle = _('up to %s').format(formatWatts(tier.watts));
            else
                subtitle = formatWatts(tier.watts);
            return {title: _('Charging'), subtitle};
        }
        if (tier.direction === 'source') {
            let subtitle;
            if (nonPd !== null)
                subtitle = nonPd;
            else
                // Translators: Tile subtitle under "Powering", when the port
                // powers the device on it but the wattage is not known. Keep
                // it short: the tile cuts off anything wider than about
                // 110 px.
                subtitle = tier.watts > 0 ? formatWatts(tier.watts) : _('a device');
            return {title: _('Powering'), subtitle};
        }
        // Unknown direction — still Tier 1 (charging port is user's focus)
        let subtitle;
        if (nonPd !== null)
            subtitle = nonPd;
        else
            subtitle = tier.watts > 0 ? formatWatts(tier.watts) : _('charging');
        return {title: _('USB-C'), subtitle};
    }

    // Information, never a warning: no color, no icon. The title is "USB" because the brand tier
    // names the best-ranked device, which need not be the slow one.
    const slower = countActionableBelowCapability(devices);
    if (slower > 0) {
        return {
            title: _('USB'),
            // Translators: Tile subtitle under "USB": how many devices run below their own
            // capability because of a hub on the path or a missing SuperSpeed link. %d is the
            // count. Keep it short: the tile ellipsizes anything wider than about 110 px at Sans
            // 11.
            subtitle: ngettext('%d slow device',
                '%d slow devices', slower).format(slower),
        };
    }

    // Ranking and subtitle choice live in link-verdict.js (loads under bare gjs, so unit-tested);
    // this only maps its tokens to gettext.
    const cap = deriveCapabilityTile(devices);
    if (cap !== null) {
        let subtitle;
        if (cap.subtitleKind === 'full') {
            // Translators: Tile subtitle when the fastest attached device is
            // running at the full speed it is capable of.
            subtitle = _('full capability');
        } else if (cap.subtitleKind === 'unlinked') {
            // Translators: Tile subtitle when a device's capability is known
            // but it has negotiated no link at all.
            subtitle = _('not linked');
        } else {
            // Translators: Tile subtitle when the fastest attached device is running below what it
            // is capable of. %s is a measured rate like "480 Mb/s".
            subtitle = _('linked at %s').format(formatRate(cap.negotiatedMbps));
        }
        return {
            // Translators: Tile title naming the best link capability
            // attached. %s is an untranslated technical rate brand in USB-IF
            // form, like "5Gbps" or "480Mbps".
            title: _('USB %s').format(cap.brand),
            // No verdict color on the tile; the words say it.
            subtitle,
        };
    }

    // Empty Type-C ports are not devices; monitors and Thunderbolt routers are not counted under
    // the "USB" title.
    const attached = devices.filter(d => d.status !== 'empty'
        && countsAsUsbDevice(d));
    if (attached.length > 0) {
        return {
            title:    _('USB'),
            subtitle: attached.length === 1
                ? _('1 device')
                : _('%d devices').format(attached.length),
        };
    }

    return {title: _('USB'), subtitle: _('Nothing connected')};
}

/**
 * Kept here so a test can run it. `n` is -1 when not counted, which gives a count-free title
 * rather than a measured zero; `usbOnly` false says "devices" instead of "USB devices".
 */
export function popoverHeaderText(n, issues, usbOnly = true) {
    let title;
    if (n < 0) {
        title = _('USB devices');
    } else if (usbOnly) {
        // Translators: popover header; %d is how many USB devices the
        // list shows.
        title = ngettext('%d USB device', '%d USB devices', n).format(n);
    } else {
        // Translators: popover header; %d is how many rows the list
        // shows, which also include monitors or Thunderbolt docks.
        title = ngettext('%d device', '%d devices', n).format(n);
    }
    const subtitle = issues === 0 ? ''
        : issues === 1 ? _('1 issue') : _('%d issues').format(issues);
    return {title, subtitle};
}

/**
 * Screen-reader name for a collapsed row: a name derived from the title alone would drop the
 * rate and issue mark. Null when the title says it all.
 */
export function rowAccessibleName(headline, rateText, issue) {
    if (rateText === '' && !issue)
        return null;
    // Translators: spoken by a screen reader after a device's name and link
    // speed, e.g. "Disk, 480 Mb/s, has an issue".
    return [headline, rateText, issue ? _('has an issue') : '']
        .filter(part => part !== '')
        .join(', ');
}

/**
 * True when the row sorts first and gets the attention badge. An ignored device's data_rate
 * warning counts as nominal; other warnings still flag it.
 */
export function hasIssue(device) {
    return hasWarningVerdict(device, isDataRateIgnored(device) ? 'data_rate' : null) || hasLinkIssue(device);
}

export const DeviceStore = GObject.registerClass({
    Signals: {'changed': {}},
}, class DeviceStore extends GObject.Object {
    constructor() {
        super();
        this._devices = [];
        // Single source of truth for daemon lifecycle, read by tile pill and popover so they cannot
        // disagree.
        this._daemonState = DaemonState.STOPPED;
        // Version the daemon reported when it failed the gate, '' otherwise.
        this._daemonVersion = '';
        // Tells "not answered yet" apart from "answered: nothing".
        this._snapshotReceived = false;
        // Empty while no daemon is consumed.
        this._features = new Set();
        // Identity keys from GSettings data-rate-ignores; extension.js is the only writer.
        this._rateIgnores = new Set();
    }

    get devices()        { return this._devices; }
    get daemonState()    { return this._daemonState; }
    get daemonVersion()  { return this._daemonVersion; }

    /**
     * Emits nothing: both callers follow with a lifecycle write that emits. The set is copied
     * so no caller can change it behind the store's back.
     */
    setFeatures(features) {
        this._features = features instanceof Set ? new Set(features) : new Set();
    }

    /**
     * For the late re-read of Features, which no lifecycle write follows: emits 'changed'
     * itself.
     */
    applyFeatures(features) {
        this.setFeatures(features);
        this.emit('changed');
    }

    /**
     * Emits 'changed' only when the keys differ, so an unrelated GSettings write causes no
     * repaint.
     */
    setRateIgnores(keys) {
        const next = keys instanceof Set ? new Set(keys) : new Set();
        const current = this._rateIgnores;
        if (next.size === current.size && [...next].every(k => current.has(k)))
            return;
        this._rateIgnores = next;
        this.emit('changed');
    }

    get rateIgnoreKeys() {
        return new Set(this._rateIgnores);
    }

    /**
     * Optional UI is gated on this, never on `Version`; an absent or unreadable Features
     * answers false.
     */
    hasFeature(name) {
        return this._features.has(name);
    }

    /**
     * Lets DBusClient gate a device-change toast, since it cannot import entry-kinds.js itself
     * (it keeps to modules that load under bare gjs).
     */
    entryAllowed(entry) {
        return entryAllowed(entry, kindFlags(name => this.hasFeature(name)));
    }

    verdictAllowed(family, code) {
        return verdictAllowed(family, code, kindFlags(name => this.hasFeature(name)));
    }

    /** OUT_OF_DATE reads as not running: no device data is available. */
    get daemonRunning()  { return this._daemonState === DaemonState.RUNNING; }

    /** Read by pill and popover, so they agree on whether the list is empty or not measured yet. */
    get awaitingFirstSnapshot() {
        return isAwaitingFirstSnapshot(this._daemonState, this._snapshotReceived);
    }

    get tileText() {
        switch (this._daemonState) {
        case DaemonState.RUNNING:
            // setDaemonRunning(true) comes before the snapshot, so without this branch the pill
            // would claim "Nothing connected" unmeasured.
            if (this.awaitingFirstSnapshot)
                return {title: _('USB'), subtitle: _('Loading…')};
            // The Features-gated view, as in the popover. Ignore marks go on this per-pass view
            // only, never on this._devices.
            return deriveTileText(markDataRateIgnored(gateEntries(this._devices,
                kindFlags(name => this.hasFeature(name))), this._rateIgnores));
        case DaemonState.OUT_OF_DATE:
            return {title: _('USB'), subtitle: _('Daemon out of date')};
        case DaemonState.TOO_NEW:
            // usbeehive moved to a newer interface generation: USBee is what needs updating.
            return {title: _('USB'), subtitle: _('Extension out of date')};
        default:
            // STOPPED, and any unknown state, fail closed to this copy.
            return {title: _('USB'), subtitle: _('Daemon not running')};
        }
    }

    /** `rawEntries`: ListDevices' a(ssssssa{sv}) as deepUnpack() leaves it. */
    setDevices(rawEntries) {
        this._devices = (rawEntries || []).map(unpackDeviceEntry);
        // Only real data ends the awaiting state: an empty list from here on is a measured zero.
        this._snapshotReceived = true;
        this.emit('changed');
    }

    /**
     * Applied in place: `cleared` removes the family's verdict; an unknown id or change is a
     * no-op. The entry is replaced, not mutated.
     */
    applyVerdict(id, family, change, verdict) {
        this._commit(applyVerdictTo(this._devices, id, family, change, verdict));
    }

    /** Renames entries after `reconnected`, so per-id state survives until the refetch. */
    moveIds(previousIds, ids) {
        this._commit(moveIdsIn(this._devices, previousIds, ids));
    }

    /** An id not stored is ignored; the next snapshot adds it. */
    replaceDevice(raw) {
        this._commit(replaceDeviceIn(this._devices, raw));
    }

    // null means nothing changed: emit nothing.
    _commit(next) {
        if (next === null) return;
        this._devices = next;
        this.emit('changed');
    }

    /**
     * Ends the awaiting state but keeps _devices, so a failed call cannot leave "Loading…"
     * forever. Emits only on the first such change, so repeated failures cannot storm repaints.
     */
    noteSnapshotFailed() {
        if (this._snapshotReceived) return;
        this._snapshotReceived = true;
        this.emit('changed');
    }

    /** The single write path; silent when neither state nor version changed. */
    _setDaemonState(state, version) {
        if (this._daemonState === state && this._daemonVersion === version)
            return;
        this._daemonState = state;
        this._daemonVersion = version;
        // Only a real transition re-arms the loading state; no-op re-asserts returned above.
        this._snapshotReceived = false;
        this.emit('changed');
    }

    setDaemonRunning(running) {
        this._setDaemonState(
            running ? DaemonState.RUNNING : DaemonState.STOPPED, '');
    }

    setDaemonOutOfDate(version) {
        this._setDaemonState(DaemonState.OUT_OF_DATE, version || '');
    }

    /** Distinct from OUT_OF_DATE: here USBee, not usbeehive, must be updated. */
    setDaemonTooNew() {
        this._setDaemonState(DaemonState.TOO_NEW, '');
    }
});
