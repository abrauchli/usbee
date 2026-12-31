// SPDX-License-Identifier: GPL-3.0-or-later
// The D-Bus client mutates it; an absent key or section is unknown, never 0, false or ''.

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

export function formatWatts(w) {
    if (!Number.isFinite(w) || w < 0) return _('—');
    return w >= 10 ? `${Math.round(w)} W` : `${w.toFixed(1)} W`;
}

export function formatVolts(mv) {
    if (!Number.isFinite(mv) || mv < 0) return _('—');
    return mv % 1000 === 0
        ? `${mv / 1000} V`
        : `${(mv / 1000).toFixed(1)} V`;
}

/** Two decimals: 3.25 A and 2.25 A are standard PD currents. */
export function formatAmps(ma) {
    if (!Number.isFinite(ma) || ma < 0) return _('—');
    return `${Number((ma / 1000).toFixed(2))} A`;
}

/** Same msgids as verdict-text.js, which imports this module. */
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

/** Same msgids as label-table.js, so xgettext merges them. */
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

/** Entries marked `dataRateIgnored` count as nominal. */
export function deriveTileText(devices) {
    // Only warnings reach the issue tier. A null wattage never reads as 0 W; UCSI seldom gives an
    // outbound figure.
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
        let subtitle;
        if (nonPd !== null)
            subtitle = nonPd;
        else
            subtitle = tier.watts > 0 ? formatWatts(tier.watts) : _('charging');
        return {title: _('USB-C'), subtitle};
    }

    // The title is "USB" because the brand tier's device need not be the slow one.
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
            subtitle,
        };
    }

    // Empty ports, monitors and Thunderbolt routers do not count as "USB".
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

/** `n` -1 (not counted) gives a count-free title, not a measured zero. */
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

/** A name derived from the title alone would drop the rate and issue mark. */
export function rowAccessibleName(headline, rateText, issue) {
    if (rateText === '' && !issue)
        return null;
    // Translators: spoken by a screen reader after a device's name and link
    // speed, e.g. "Disk, 480 Mb/s, has an issue".
    return [headline, rateText, issue ? _('has an issue') : '']
        .filter(part => part !== '')
        .join(', ');
}

export function hasIssue(device) {
    return hasWarningVerdict(device, isDataRateIgnored(device) ? 'data_rate' : null) || hasLinkIssue(device);
}

export const DeviceStore = GObject.registerClass({
    Signals: {'changed': {}},
}, class DeviceStore extends GObject.Object {
    constructor() {
        super();
        this._devices = [];
        this._daemonState = DaemonState.STOPPED;
        this._daemonVersion = '';
        this._snapshotReceived = false;
        this._features = new Set();
        this._rateIgnores = new Set();
    }

    get devices()        { return this._devices; }
    get daemonState()    { return this._daemonState; }
    get daemonVersion()  { return this._daemonVersion; }

    /** Emits nothing: both callers follow with a lifecycle write that does. */
    setFeatures(features) {
        this._features = features instanceof Set ? new Set(features) : new Set();
    }

    applyFeatures(features) {
        this.setFeatures(features);
        this.emit('changed');
    }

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

    /** Gate optional UI on this, never on `Version`. */
    hasFeature(name) {
        return this._features.has(name);
    }

    entryAllowed(entry) {
        return entryAllowed(entry, kindFlags(name => this.hasFeature(name)));
    }

    verdictAllowed(family, code) {
        return verdictAllowed(family, code, kindFlags(name => this.hasFeature(name)));
    }

    get daemonRunning()  { return this._daemonState === DaemonState.RUNNING; }

    get awaitingFirstSnapshot() {
        return isAwaitingFirstSnapshot(this._daemonState, this._snapshotReceived);
    }

    get tileText() {
        switch (this._daemonState) {
        case DaemonState.RUNNING:
            // Else the pill claims "Nothing connected" before anything is measured.
            if (this.awaitingFirstSnapshot)
                return {title: _('USB'), subtitle: _('Loading…')};
            // Ignore marks go on this per-pass view, never on this._devices.
            return deriveTileText(markDataRateIgnored(gateEntries(this._devices,
                kindFlags(name => this.hasFeature(name))), this._rateIgnores));
        case DaemonState.OUT_OF_DATE:
            return {title: _('USB'), subtitle: _('Daemon out of date')};
        case DaemonState.TOO_NEW:
            return {title: _('USB'), subtitle: _('Extension out of date')};
        default:
            return {title: _('USB'), subtitle: _('Daemon not running')};
        }
    }

    setDevices(rawEntries) {
        this._devices = (rawEntries || []).map(unpackDeviceEntry);
        this._snapshotReceived = true;
        this.emit('changed');
    }

    applyVerdict(id, family, change, verdict) {
        this._commit(applyVerdictTo(this._devices, id, family, change, verdict));
    }

    moveIds(previousIds, ids) {
        this._commit(moveIdsIn(this._devices, previousIds, ids));
    }

    replaceDevice(raw) {
        this._commit(replaceDeviceIn(this._devices, raw));
    }

    _commit(next) {
        if (next === null) return;
        this._devices = next;
        this.emit('changed');
    }

    /** Emits only on the first failure, so repeats cannot storm repaints. */
    noteSnapshotFailed() {
        if (this._snapshotReceived) return;
        this._snapshotReceived = true;
        this.emit('changed');
    }

    _setDaemonState(state, version) {
        if (this._daemonState === state && this._daemonVersion === version)
            return;
        this._daemonState = state;
        this._daemonVersion = version;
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

    setDaemonTooNew() {
        this._setDaemonState(DaemonState.TOO_NEW, '');
    }
});
