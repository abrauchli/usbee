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

/**
 * Format a wattage for display.
 * >= 10 W → integer ("65 W"); < 10 W → one decimal ("9.5 W").
 * Non-finite or negative inputs render as the gettext em-dash placeholder
 * (WR-05: defends against malformed daemon emissions like "e10 W" which
 * parseFloat returns as NaN, or unit-conversion bugs producing Infinity).
 * @param {number} w
 * @returns {string}
 */
export function formatWatts(w) {
    if (!Number.isFinite(w) || w < 0) return _('—');
    return w >= 10 ? `${Math.round(w)} W` : `${w.toFixed(1)} W`;
}

/**
 * Format a millivolt count for display.
 * Whole-volt values drop the decimal ("5 V"); fractional values keep one
 * decimal ("5.5 V"). Non-finite or negative inputs render as the gettext
 * em-dash placeholder (mirrors formatWatts WR-05 defensive guard).
 * @param {number} mv  Millivolts (e.g. 5000 → "5 V").
 * @returns {string}
 */
export function formatVolts(mv) {
    if (!Number.isFinite(mv) || mv < 0) return _('—');
    return mv % 1000 === 0
        ? `${mv / 1000} V`
        : `${(mv / 1000).toFixed(1)} V`;
}

/**
 * Format a milliamp count for display, without trailing zeros ("3 A",
 * "1.5 A"). Two decimals, because 3.25 A and 2.25 A are standard PD currents
 * and one decimal would show a current no charger offers. Non-finite or
 * negative inputs render as the gettext em-dash placeholder (mirrors
 * formatWatts WR-05 defensive guard).
 * @param {number} ma  Milliamps (e.g. 3000 → "3 A").
 * @returns {string}
 */
export function formatAmps(ma) {
    if (!Number.isFinite(ma) || ma < 0) return _('—');
    return `${Number((ma / 1000).toFixed(2))} A`;
}

/**
 * The tile subtitle under "Battery" for a calm battery code (CHG-02). The
 * code decision is tile-policy.js's (CALM_BATTERY_CODES); this only maps it
 * to a string. The msgids are identical to the verdict-text.js row values,
 * so xgettext merges them; this module cannot import verdict-text.js, which
 * imports formatWatts from here.
 *
 * @param {?string} code  A charging verdict code.
 * @returns {string}  The state label, or the em-dash for any other code.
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

/**
 * The tile subtitle for a port without USB Power Delivery (CHG-05), under
 * the charging direction word. The msgids are identical to label-table.js's
 * typec.power_op_mode values, so xgettext merges them.
 *
 * @param {?string} token  A non-PD typec.power_op_mode token from
 *   tile-policy.js (nonPdMode), or null.
 * @returns {?string}  The current level, or null for any other token.
 */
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
 * Derive the tile title + subtitle (two-line pill) from the current device list.
 * Implements CONTEXT.md D-09 / UI-SPEC #copywriting Tier 1-4 in the post-04-02
 * polish shape where the top line carries the *kind* of fact ("Charging",
 * "USB 5Gbps", …) and the bottom line carries the *value* ("65 W",
 * "linked at 480 Mb/s", …).
 *
 *   Tier 0 — Something is wrong (quick task 260905-b0s §D-5)
 *   Tier 1 — Active USB-C charging/sourcing port → direction word + wattage
 *   Hint   — Devices slower than they can go for a reason the user can act
 *            on: a hub on the path, or a missing SuperSpeed link (quick task
 *            261209-l9j). Uncolored, no icon.
 *   Tier 2 — Best attached link CAPABILITY brand, qualified by whether it is
 *            actually being reached (quick task 260917-hkf)
 *   Tier 3 — Anything attached (count)
 *   Tier 4 — Nothing connected
 *
 * Entries may carry the per-pass `dataRateIgnored` marker
 * (src/rate-ignores.js, quick task 261209-l9k): tile-policy.js's Tier 0 and
 * the hint's predicate both honor it, so an ignored device's data rate
 * reads as nominal.
 *
 * @param {object[]} devices  Unpacked DeviceEntry objects from the store.
 * @returns {{title: string, subtitle: string}}
 */
export function deriveTileText(devices) {
    // --- Tier 0: an issue outranks every healthy fact ---
    // Before this tier existed, a port charging at 30 W through a limiting
    // cable rendered exactly like a healthy 30 W charge: the warning lived
    // only in a dismissable toast and in an amber border nobody sees until
    // they open the popover. The tile is the only always-visible surface.
    //
    // Charging outranks data rate because it is the more common laptop pain
    // and was already Tier 1. Only a warning verdict qualifies — never a
    // notice or info one, which is informational (BOS spec section 6).
    //
    // A charging warning with code on_battery_with_charger (CHG-03) is its
    // own tier, `on_battery`: the laptop runs on battery although a charger
    // is plugged in, so the tile shows no wattage at all.
    //
    // --- Battery tier: a calm battery state (CHG-02) ---
    // A full, limited, paused or held battery reads "Battery" over its state
    // instead of a low wattage ("up to 7 W" while charging is paused). Its
    // codes are info or notice, so it never outranks a warning above.
    //
    // --- Tier 1: Active USB-C charging-or-sourcing port ---
    // DISP-03 / UX-3: Sourcing widens the Tier-1 filter but does NOT
    // trigger issue-first sort (hasIssue keys off warning verdicts only).
    // Wattages are read through trustedPower (CHG-04): a figure the daemon
    // distrusts is a null wattage. A port without USB PD and no wattage
    // shows its current level ("USB default power", "1.5 A", "3.0 A",
    // CHG-05) instead of the em-dash.
    //
    // Every token decision for these tiers (verdict severities, category and
    // status tokens, the power role, which power key to read, the ranking)
    // lives in tile-policy.js, which loads under bare gjs and is unit-tested
    // in tests/device-readers.test.js. This block only maps its result to
    // gettext strings. A null wattage means there is no usable figure, and it
    // never reads as 0 W. A charging port shows formatWatts's em-dash for it.
    // A port that powers its partner says "a device" instead, because there
    // it is the usual case: usbeehive seldom gets an outbound figure from
    // UCSI.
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
        // A non-PD port with no wattage names its current level instead.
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

    // --- Hint: devices slower than they can go (quick task 261209-l9j) ---
    // A device the daemon finds below its own capability because of a hub
    // on the path, or because only the USB 2 half of a SuperSpeed path
    // enumerated, used to show up in the popover only. This is information,
    // never a warning: no color class and no icon (decision 260910-n10), and
    // a degraded link never gets here because Tier 0 caught it. It sits below
    // the power tiers and above Tier 2 (inferred, ID-01). The title reuses
    // "USB" because the Tier 2 brand names the best-ranked device, which
    // need not be the slow one. Which devices count is link-verdict.js's
    // decision; this block only maps the count to a string.
    const slower = countActionableBelowCapability(devices);
    if (slower > 0) {
        return {
            title: _('USB'),
            // Translators: Tile subtitle under "USB": how many devices run
            // below their own capability because of a hub on the path or a
            // missing SuperSpeed link. %d is the count. Keep it short: the
            // tile ellipsizes anything wider than about 110 px at Sans 11,
            // and the longer "%d device slower than it can go" was cut off.
            subtitle: ngettext('%d slow device',
                '%d slow devices', slower).format(slower),
        };
    }

    // --- Tier 2: Maximum link capability, qualified by what it is reaching ---
    // The ranking, the brand and the subtitle CHOICE all live in
    // link-verdict.js (deriveCapabilityTile) — that module imports nothing,
    // so it loads under bare gjs and is really unit-tested in CI, whereas
    // this one imports gnome-shell's extension resource for gettext and can
    // only be guarded at source level. This tier is therefore a pure gettext
    // mapping over the helper's tokens and must not re-derive any of them.
    //
    // The title used to interpolate the canonicalised bcdUSB descriptor
    // version the daemon publishes. That is neither a capability nor a
    // speed, and its commonest value names no real USB specification, so the
    // popover withdrew it (quick task 260910-n10) and this tier — its last
    // render site anywhere in the UI — now names the capability instead.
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
            // Translators: Tile subtitle when the fastest attached device is
            // running BELOW what it is capable of — it can go faster. %s is a
            // formatted measured rate like "480 Mb/s".
            //
            // Daemon emits raw Mbit/s; formatRate owns the UI side of the
            // unit conversion and is shared with the per-device rows in the
            // popover (quick task 260905-b0s) so the tile and the rows cannot
            // disagree.
            subtitle = _('linked at %s').format(formatRate(cap.negotiatedMbps));
        }
        return {
            // Translators: Tile title naming the best link capability
            // attached. %s is an untranslated technical rate brand in USB-IF
            // form, like "5Gbps" or "480Mbps".
            title: _('USB %s').format(cap.brand),
            // No verdict color on the tile; the words say it (261209-l9i).
            subtitle,
        };
    }

    // --- Tier 3: Any attached device (no parseable speed) ---
    // Devices6 status token (design spec table 4.2): an empty Type-C port
    // publishes status 'empty' and is not a device, so it is not counted.
    // Nor are monitors and Thunderbolt routers: the count sits under the
    // "USB" title (WR-05).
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

    // --- Tier 4: Nothing connected ---
    return {title: _('USB'), subtitle: _('Nothing connected')};
}

/**
 * The popover header's title and subtitle, from a device count and an issue
 * count. tile.js `_setHeader` is the only caller; the derivation lives here,
 * beside deriveTileText, so a test can run it (review 08 WR-02).
 *
 * @param {number} n  Devices rendered, or -1 for "not counted" (the loading
 *   row and every daemon-missing state), which gives the count-free title
 *   rather than claiming a measured zero.
 * @param {number} issues  How many of them carry an issue.
 * @param {boolean} [usbOnly]  Whether every rendered row counts as a USB
 *   device (D-09): "N USB devices" when true, "N devices" when a monitor or
 *   Thunderbolt entry is listed too.
 * @returns {{title: string, subtitle: string}}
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
    // The header's subtitle slot was always set to ''. It is the free place
    // to say how much is wrong without competing with the device count
    // (quick task 260905-b0s).
    const subtitle = issues === 0 ? ''
        : issues === 1 ? _('1 issue') : _('%d issues').format(issues);
    return {title, subtitle};
}

/**
 * What a screen reader says for a collapsed device row. The row shows the
 * rate and the issue mark beside its title, where the accessible name the
 * Shell derives from the title alone would leave them out.
 *
 * @param {string} headline  The row's title.
 * @param {string} rateText  The formatted link rate, '' when the row has none.
 * @param {boolean} issue  Whether the row is flagged (hasIssue).
 * @returns {?string}  null when the title says it all.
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
 * UI-03 row-attention predicate: true iff this device should sort to the top
 * of the popover and carry the attention badge (RESEARCH Pitfall 8).
 *
 * Two daemon-asserted sources, nothing derived here:
 *
 *   - any verdict of severity warning, of any family (hasWarningVerdict in
 *     wire-unpack.js). A healthy sourcing port carries no charging warning
 *     and falls through naturally;
 *   - the cases link-verdict.js owns through hasLinkIssue(): a data_rate
 *     warning, and the hub_power over_budget and network usb_link_limits /
 *     below_adapter_maximum notices, which flag a row without ever
 *     reaching the tile's Tier 0 or a notification. A
 *     below_capability data rate is informational and never qualifies
 *     (BOS spec section 6).
 *
 * For a device the user ignores (the per-pass `dataRateIgnored` marker,
 * quick task 261209-l9k D-02) the data_rate warning counts as nominal on
 * both sides, so it gives no border, no issue-first sort and no header
 * count; a warning of any other family still does.
 *
 * @param {object} device  Unpacked store entry, possibly marked.
 * @returns {boolean}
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
        // Single source of truth for daemon lifecycle. Both the tile pill
        // (tileText below) and the popover routing (tile.js _rebuildPopover)
        // read this one field, so they cannot disagree — the bug quick task
        // 260821-ke2 fixed, where the pill said "Daemon not running" while
        // the expanded popover said "daemon out of date".
        this._daemonState = DaemonState.STOPPED;
        // Version string the daemon reported when it failed the gate.
        // Empty when unknown / not applicable.
        this._daemonVersion = '';
        // Has a device snapshot landed since the last daemon lifecycle
        // transition? Distinguishes "the daemon has not answered yet" from
        // "the daemon answered, and the answer was nothing" — see
        // isAwaitingFirstSnapshot (quick task 260915-ung).
        this._snapshotReceived = false;
        // The running daemon's Features list (src/wire-unpack.js
        // featureSet), empty while no daemon is consumed (CHG-01).
        this._features = new Set();
        // Identity keys of the devices whose speed mismatch the user ignores
        // (GSettings data-rate-ignores, quick task 261209-l9k). extension.js
        // is the only writer, through setRateIgnores().
        this._rateIgnores = new Set();
    }

    get devices()        { return this._devices; }
    get daemonState()    { return this._daemonState; }
    get daemonVersion()  { return this._daemonVersion; }

    /**
     * Store the running daemon's feature set. Emits nothing: both callers
     * follow it with a lifecycle write that emits (setDaemonRunning(true)
     * from STOPPED when a daemon is consumed, setDaemonRunning(false) on
     * vanish), so the repaint sees the new set.
     *
     * The set is copied, and read only through hasFeature, so no caller can
     * change the stored set behind the store's back (it is const per daemon
     * lifetime, CHG-01).
     *
     * @param {Set<string>} features  Any non-Set value stores an empty set.
     */
    setFeatures(features) {
        this._features = features instanceof Set ? new Set(features) : new Set();
    }

    /**
     * Store a feature set read after the daemon was already consumed (the
     * re-read after a failed first read, DBusClient.refreshFeatures) and
     * emit 'changed', since no lifecycle write follows to repaint.
     *
     * @param {Set<string>} features  Any non-Set value stores an empty set.
     */
    applyFeatures(features) {
        this.setFeatures(features);
        this.emit('changed');
    }

    /**
     * Store the identity keys of the ignored devices (src/rate-ignores.js
     * rateIgnoreKeySet) and emit 'changed' when they differ from the current
     * ones. tile.js's store handler turns that emission into new tile text
     * and an in-place repaint of the open popover, which is how a toggle of
     * the per-device switch shows. An equal set emits nothing, so a GSettings
     * write that changes nothing causes no repaint.
     *
     * The set is copied; the stored set is never handed out.
     *
     * @param {Set<string>} keys  Any non-Set value stores an empty set.
     */
    setRateIgnores(keys) {
        const next = keys instanceof Set ? new Set(keys) : new Set();
        const current = this._rateIgnores;
        if (next.size === current.size && [...next].every(k => current.has(k)))
            return;
        this._rateIgnores = next;
        this.emit('changed');
    }

    /**
     * The ignored devices' identity keys, as a new Set.
     *
     * @returns {Set<string>}
     */
    get rateIgnoreKeys() {
        return new Set(this._rateIgnores);
    }

    /**
     * Whether the running daemon lists `name` in its Features property.
     * Optional UI (the battery block first, then Phases 7-8's network,
     * display, Thunderbolt and source surfaces) is gated on this, never on
     * `Version`. An absent or unreadable Features answers false for every
     * name.
     *
     * @param {string} name  A feature token, like 'battery'.
     * @returns {boolean}
     */
    hasFeature(name) {
        return this._features.has(name);
    }

    /**
     * Whether the Features gate keeps this entry (D-02, WR-03). DBusClient
     * asks before a device-change toast, so the notifier never names an
     * entry the popover and the tile hide. dbus-client.js cannot import
     * entry-kinds.js itself (it keeps to zero-import modules, C4), so the
     * store, which already gates the tile, answers for it.
     *
     * @param {object} entry  A store entry.
     * @returns {boolean}
     */
    entryAllowed(entry) {
        return entryAllowed(entry, kindFlags(name => this.hasFeature(name)));
    }

    /**
     * Whether the Features gate keeps a verdict of this family and code
     * (D-02, WR-03), asked by DBusClient before a verdict toast.
     *
     * @param {string} family
     * @param {?string} code
     * @returns {boolean}
     */
    verdictAllowed(family, code) {
        return verdictAllowed(family, code, kindFlags(name => this.hasFeature(name)));
    }

    /**
     * Derived boolean kept for the many call sites that only care whether
     * devices can be listed (tile `checked`, DBusClient guards, tests).
     * OUT_OF_DATE reads as not-running here — no device data is available.
     */
    get daemonRunning()  { return this._daemonState === DaemonState.RUNNING; }

    /**
     * The third, derived state: daemon present, first snapshot not yet in.
     * Both surfaces read it from here, so the pill and the popover cannot
     * disagree about whether the list is empty or merely unmeasured.
     */
    get awaitingFirstSnapshot() {
        return isAwaitingFirstSnapshot(this._daemonState, this._snapshotReceived);
    }

    /**
     * Two-line D-09 tile text {title, subtitle}. Returns a state-specific
     * sentinel when the daemon is unusable (UI-SPEC #copywriting Tile/empty
     * state); otherwise delegates to deriveTileText() for the 4-tier algorithm.
     */
    get tileText() {
        switch (this._daemonState) {
        case DaemonState.RUNNING:
            // Nothing has been counted yet: setDaemonRunning(true) lands one
            // line before the un-awaited _snapshotImmediate() call
            // (src/dbus-client.js), so without this branch deriveTileText
            // falls all the way through to its Tier-4 "Nothing connected" and
            // the pill asserts an absence nobody has measured.
            if (this.awaitingFirstSnapshot)
                return {title: _('USB'), subtitle: _('Loading…')}; // U+2026
            // The tile reads the same Features-gated view as the popover
            // (KIND-01, D-02): it never counts or ranks an entry, section or
            // verdict family the running daemon does not list. The ignored
            // devices are marked on this per-pass view only, never on
            // this._devices (261209-l9k D-03).
            return deriveTileText(markDataRateIgnored(gateEntries(this._devices,
                kindFlags(name => this.hasFeature(name))), this._rateIgnores));
        case DaemonState.OUT_OF_DATE:
            return {title: _('USB'), subtitle: _('Daemon out of date')};
        case DaemonState.TOO_NEW:
            // The opposite failure: usbeehive moved to an interface
            // generation this build does not speak. The component that
            // needs updating is USBee (quick task 260905-b0s §D-7).
            return {title: _('USB'), subtitle: _('Extension out of date')};
        default:
            // STOPPED — and any state this build does not know about, which
            // fails closed to the safest copy.
            return {title: _('USB'), subtitle: _('Daemon not running')};
        }
    }

    /**
     * Replace the device list wholesale (D-08 full re-snapshot strategy).
     * @param {Array} rawEntries  Entries from ListDevicesRemote on
     *   org.usbeehive.Devices6 (signature a(ssssssa{sv})), as deepUnpack()
     *   leaves them: six strings plus a sections object of boxed values.
     *   unpackDeviceEntry (src/wire-unpack.js) unpacks each one.
     */
    setDevices(rawEntries) {
        this._devices = (rawEntries || []).map(unpackDeviceEntry);
        // The only place the awaiting state is concluded by real data. An
        // empty rawEntries here is a measured zero and renders as "Nothing
        // connected"; an empty _devices with this flag still false is an
        // unmeasured zero and renders as "Loading…".
        this._snapshotReceived = true;
        this.emit('changed');
    }

    /**
     * Apply one VerdictChanged in place, with no ListDevices (consumer spec
     * section 2 item 5): `raised` / `updated` replace the family's verdict,
     * `cleared` removes it (and drops `verdicts` once it is empty). An
     * unknown id or change token is a silent no-op. The changed entry is a
     * new object with a new `sections` object (src/store-mutations.js).
     *
     * @param {string} id
     * @param {string} family  Verdict family token.
     * @param {string} change  'raised' | 'updated' | 'cleared'.
     * @param {object} verdict  Plain-JS verdict envelope (already unpacked).
     */
    applyVerdict(id, family, change, verdict) {
        this._commit(applyVerdictTo(this._devices, id, family, change, verdict));
    }

    /**
     * Rename entries after a DevicesChanged `reconnected` event, so per-id
     * state survives until the refetch lands. Parallel arrays.
     *
     * @param {string[]} previousIds
     * @param {string[]} ids
     */
    moveIds(previousIds, ids) {
        this._commit(moveIdsIn(this._devices, previousIds, ids));
    }

    /**
     * Replace one entry with a GetDevice reply. Does nothing when the id is
     * not stored; the next snapshot adds it.
     *
     * @param {Array} raw  `(ssssssa{sv})` tuple as deepUnpack() leaves it.
     */
    replaceDevice(raw) {
        this._commit(replaceDeviceIn(this._devices, raw));
    }

    // Store a new list from a store-mutations.js helper; null means nothing
    // changed, and then nothing is emitted.
    _commit(next) {
        if (next === null) return;
        this._devices = next;
        this.emit('changed');
    }

    /**
     * The ListDevices call failed (src/dbus-client.js `_snapshotImmediate`'s
     * catch). Concludes the awaiting state WITHOUT asserting anything about
     * what is attached: `_devices` is deliberately left untouched, preserving
     * that method's "keep prior store state, let the next signal retry"
     * contract.
     *
     * Without this hand-off the store would sit in awaitingFirstSnapshot
     * indefinitely and both surfaces would read "Loading…" forever — a worse
     * lie than the one the loading state was added to fix (quick task
     * 260915-ung D-02). They instead fall back to exactly the previous
     * behaviour, which is at least honest about having nothing to show.
     *
     * Emits only on the false→true edge, so a daemon failing every retry
     * cannot storm the tile with redundant repaints.
     */
    noteSnapshotFailed() {
        if (this._snapshotReceived) return;
        this._snapshotReceived = true;
        this.emit('changed');
    }

    /**
     * Single write path for the daemon tri-state. No-ops (and stays silent)
     * when neither the state nor the reported version changed, preserving
     * the previous setDaemonRunning idempotency contract.
     *
     * @param {string} state    A DaemonState value.
     * @param {string} version  Reported daemon version ('' when unknown).
     */
    _setDaemonState(state, version) {
        if (this._daemonState === state && this._daemonVersion === version)
            return;
        this._daemonState = state;
        this._daemonVersion = version;
        // Re-arm the loading state on every REAL lifecycle transition. The
        // guard above already swallows no-op re-asserts, so an idempotent
        // setDaemonRunning(true) cannot wrongly re-arm it, while a genuine
        // STOPPED→RUNNING on daemon restart always does — which is what makes
        // the loading state survive a restart with no extra bookkeeping.
        this._snapshotReceived = false;
        this.emit('changed');
    }

    setDaemonRunning(running) {
        this._setDaemonState(
            running ? DaemonState.RUNNING : DaemonState.STOPPED, '');
    }

    /**
     * The daemon is reachable on the bus but its Version failed the gate
     * (COMPAT-02). Records the version so the popover and the prefs About
     * group can state what was detected alongside what is required.
     *
     * @param {string} version  Version the daemon reported ('' if unreadable).
     */
    setDaemonOutOfDate(version) {
        this._setDaemonState(DaemonState.OUT_OF_DATE, version || '');
    }

    /**
     * The daemon is reachable but publishes a HIGHER interface generation
     * than this build consumes — usbeehive moved on and USBee has not
     * (quick task 260905-b0s §D-7). Distinct from OUT_OF_DATE because the
     * component the user must update is the opposite one; telling them to
     * `cargo install usbeehive` here would change nothing.
     */
    setDaemonTooNew() {
        this._setDaemonState(DaemonState.TOO_NEW, '');
    }
});
