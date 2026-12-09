// SPDX-License-Identifier: GPL-3.0-or-later
// src/verdict-text.js
//
// The one gettext vocabulary for Devices6 verdicts. The notifier (titles and
// bodies) and the popover (verdict rows) both compose their text here, from
// a verdict's `code` and typed `facts`, so a translator sees each sentence
// once (usbeehive DBUS-V6-CONSUMER-SPEC.md section 2 item 7).
//
// Rules every function here keeps:
//   - Every sentence is a `_('…').format(…)` call, never a template literal:
//     xgettext silently skips template literals (RESEARCH Pitfall I).
//   - For a code this file knows, the daemon's `summary` and `detail` are
//     never shown; they are advisory English (design 7.1). Only a code this
//     file does not know falls back to them, verbatim, as plain text. That
//     fallback is what Phases 6-8 replace as they add codes. The known
//     charging codes are one set, KNOWN_CHARGING_CODES in charging-policy.js,
//     shared with the tile so the list cannot drift from the switch below.
//   - A fact the daemon could not read is absent, never 0 (design 3). A
//     missing fact selects the shorter sentence; it never leaves an em-dash
//     placeholder inside prose.
//   - Everything returned is plain text. The callers put it into
//     MessageTray title/body (markup off) or St `.text`, never Pango markup
//     (threat T-05-12).
//
// Units: charging facts are milliwatts and milliamps. formatWatts takes
// watts, so milliwatts are divided by 1000; formatAmps takes milliamps
// unchanged (device-store.js). formatRate takes Mbit/s (link-verdict.js).
//
// This module imports gettext from the extension resource, so it loads only
// inside gnome-shell. Bare-gjs CI covers it with structural guards
// (tests/notify-policy.test.js), the same way popover.js is covered.

import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {KNOWN_CHARGING_CODES, chargeThresholds, token} from './charging-policy.js';
import {formatAmps, formatWatts} from './device-store.js';
import {formatRefresh} from './entry-kinds.js';
import {formatValueForKey} from './label-table.js';
import {formatRate} from './link-verdict.js';

// The verdict's facts dict, or an empty one.
function factsOf(verdict) {
    const facts = verdict?.facts;
    return facts !== null && typeof facts === 'object' ? facts : {};
}

// A non-negative finite number fact, else null (absent means unknown).
function numberFact(facts, key) {
    const value = facts[key];
    return typeof value === 'number' && Number.isFinite(value) && value >= 0
        ? value : null;
}

// An integer percent fact from 0 to 100, else null (absent means unknown).
function percentFact(facts, key) {
    const value = facts[key];
    return Number.isInteger(value) && value >= 0 && value <= 100 ? value : null;
}

// A non-empty string from the daemon, else null.
function daemonText(value) {
    return typeof value === 'string' && value !== '' ? value : null;
}

// "The charger can supply 100 W." — or null when the charger's maximum is
// unknown.
function chargerSentence(facts) {
    const chargerMw = numberFact(facts, 'charger_max_mw');
    if (chargerMw === null) return null;
    // Translators: second line of a charging verdict; %s is a power, e.g. "100 W".
    return _('The charger can supply %s.').format(formatWatts(chargerMw / 1000));
}

/**
 * The popover's charging row, and the source of the charging notification
 * text.
 *
 * @param {?object} verdict  The `charging` verdict, plain JS.
 * @returns {?{key: string, value: string, detail: ?string, isWarning: boolean}}
 *   null when there is no verdict.
 */
export function chargingRowText(verdict) {
    if (verdict === null || typeof verdict !== 'object') return null;
    const facts = factsOf(verdict);
    const isWarning = verdict.severity === 'warning';
    const key = isWarning ? _('Charging issue') : _('Charging');
    let value;
    let detail = null;

    switch (verdict.code) {
    case 'cable_limit': {
        const cableMw = numberFact(facts, 'cable_max_mw');
        value = cableMw !== null
            // Translators: %s is a power, e.g. "60 W".
            ? _('Cable limits charging to %s').format(formatWatts(cableMw / 1000))
            : _('Cable limits charging');
        detail = chargerSentence(facts);
        break;
    }
    case 'cable_no_emarker': {
        const contractMa = numberFact(facts, 'contract_ma');
        value = contractMa !== null
            // Translators: %s is a current, e.g. "3 A".
            ? _('Cable has no e-marker; charging held to %s').format(formatAmps(contractMa))
            : _('Cable has no e-marker');
        detail = _('Cables without an e-marker are limited to 3 A.');
        break;
    }
    case 'device_limit': {
        const contractMw = numberFact(facts, 'contract_mw');
        value = contractMw !== null
            // Translators: %s is a power, e.g. "45 W".
            ? _('Device accepts up to %s').format(formatWatts(contractMw / 1000))
            : _('Limited by the device');
        detail = chargerSentence(facts);
        break;
    }
    case 'sink_limit': {
        const requestedMw = numberFact(facts, 'requested_mw');
        const contractMw = numberFact(facts, 'contract_mw');
        value = requestedMw !== null && contractMw !== null
            // Translators: both %s are powers, e.g. "Drawing 15 W of a 65 W contract".
            ? _('Drawing %s of a %s contract').format(
                formatWatts(requestedMw / 1000), formatWatts(contractMw / 1000))
            : _('Drawing less than the contract allows');
        // No hedge about a charge limit: usbeehive 0.13.0 reports battery
        // states as their own codes (RESEARCH Pitfall 7).
        break;
    }
    case 'fine': {
        const contractMw = numberFact(facts, 'contract_mw');
        value = contractMw !== null
            // Translators: %s is a power, e.g. "Charging at the full 65 W contract".
            ? _('Charging at the full %s contract').format(formatWatts(contractMw / 1000))
            : _('Charging normally');
        break;
    }
    // --- Battery states (Phase 6, CHG-02): calm, info or notice ---
    case 'battery_full': {
        const cap = percentFact(facts, 'capacity_pct');
        value = _('Battery full');
        detail = cap !== null
            // Translators: second line of a charging row; %d%% is the
            // battery charge, e.g. "100%".
            ? _('The battery is at %d%%; the charger keeps it topped up.').format(cap)
            : _('The charger keeps the battery topped up.');
        break;
    }
    case 'charge_limit_reached': {
        const end = percentFact(facts, 'charge_end_threshold_pct');
        const cap = percentFact(facts, 'capacity_pct');
        value = end !== null
            // Translators: %d%% is the battery charge limit, e.g.
            // "Charge limit reached (80%)".
            ? _('Charge limit reached (%d%%)').format(end)
            : _('Charge limit reached');
        detail = cap !== null
            // Translators: second line of a charging row; %d%% is the
            // battery charge, e.g. "80%".
            ? _('The battery is at %d%%; charging pauses at the limit.').format(cap)
            : null;
        break;
    }
    case 'charge_paused': {
        // The battery block's threshold rule: a start of 0, or one not below
        // the end, is dropped, never rendered as "resumes below 80% and stops
        // at 80%".
        const {startPct: start, endPct: end} = chargeThresholds(
            facts.charge_start_threshold_pct, facts.charge_end_threshold_pct);
        value = _('Charging paused');
        if (start !== null && end !== null) {
            // Translators: second line of a charging row; the first %d%% is
            // the charge start threshold, the second the charge limit, e.g.
            // "Charging resumes below 75% and stops at 80%."
            detail = _('Charging resumes below %d%% and stops at %d%%.').format(start, end);
        } else if (end !== null) {
            // Translators: second line of a charging row; %d%% is the
            // battery charge limit, e.g. "80%".
            detail = _('The battery is just under its %d%% limit; charging usually resumes a few points lower.')
                .format(end);
        }
        break;
    }
    case 'firmware_charge_limit':
        value = _('Charge limited by firmware');
        detail = _('Likely a battery-saver limit set by firmware.');
        break;
    case 'charging_on_hold': {
        // `unknown` (design spec 4.27, "Unmappable") is no setting to name;
        // token() drops it, as the battery block does.
        const behaviour = token(facts.charge_behaviour);
        value = _('Charging on hold');
        detail = behaviour !== null
            // Translators: second line of a charging row; %s is the battery
            // charge behavior setting, e.g. "charging inhibited".
            ? _('Charge behavior: %s').format(
                formatValueForKey('battery.charge_behaviour', behaviour))
            : null;
        break;
    }
    case 'not_charging':
        value = _('Not charging');
        detail = _('No charge limit or hold setting explains it; usually firmware or thermal policy.');
        break;
    // --- The actionable case (CHG-03): a warning, notified ---
    case 'on_battery_with_charger':
        value = _('Charger connected but running on battery');
        // The requested figure is a request, never a measurement (CHG-04),
        // so only the charger's capability is stated.
        detail = chargerSentence(facts);
        break;
    // --- Not produced by usbeehive 0.13.0; rendered from the spec row ---
    case 'charger_held_back': {
        const maxMw = numberFact(facts, 'charger_max_mw');
        const ratedMw = numberFact(facts, 'charger_rated_mw');
        value = _('The cable may be holding the charger back');
        detail = maxMw !== null && ratedMw !== null
            // Translators: second line of a charging row; both %s are
            // powers, e.g. "The charger offers 60 W of the 100 W it is
            // rated for."
            ? _('The charger offers %s of the %s it is rated for.').format(
                formatWatts(maxMw / 1000), formatWatts(ratedMw / 1000))
            : chargerSentence(facts);
        break;
    }
    default:
        // A code this build does not know: the daemon's advisory text,
        // verbatim and plain (consumer spec section 2 item 7).
        value = daemonText(verdict.summary) ?? _('Charging');
        detail = daemonText(verdict.detail);
        break;
    }

    return {key, value, detail, isWarning};
}

/**
 * Why a USB device linked below its capability, for the popover's link
 * block and the data-rate notification body.
 *
 * @param {?object} verdict  The `data_rate` verdict, plain JS.
 * @param {function(string): ?string} headlineOf  Resolves an entry id to its
 *   headline, or null.
 * @returns {?string}  null when there is nothing to explain.
 */
export function dataRateCulpritText(verdict, headlineOf) {
    if (verdict === null || typeof verdict !== 'object') return null;
    if (verdict.code === 'at_capability') return null;

    if (verdict.code === 'below_capability' || verdict.code === 'degraded') {
        const facts = factsOf(verdict);
        if (verdict.culprit === 'hub') {
            const hubId = daemonText(facts.limiting_hub_id);
            const hubName = hubId !== null && typeof headlineOf === 'function'
                ? daemonText(headlineOf(hubId)) : null;
            return hubName !== null
                // Translators: %s is the name of a USB hub.
                ? _('Limited by the hub %s').format(hubName)
                : _('Limited by a slower hub on the path');
        }
        // A finding, not a remedy: USBee states facts, never instructions.
        if (facts.companion_missing === true)
            return _('The SuperSpeed half of the hub above did not connect; only its USB 2 half is linked');
        // USBee can see THAT the link fell short, not WHERE — so this stays a
        // list of candidates and never tells the user to change ports.
        return _('The cause could be the cable, the port, or a hub in between');
    }

    return daemonText(verdict.summary);
}

/**
 * The Ethernet row of a USB network adapter with the daemon's `network`
 * verdict folded in (NET-02, D-05). `base` is the facts text the popover
 * composed ("1000 Mb/s full duplex"); a known code extends it with a
 * sentence built from the code and its facts, never from the daemon's
 * summary. Both known codes are notices, so the caller renders them
 * neutrally, never amber (design 7.1).
 *
 * - `usb_link_limits`: the USB link caps the network rate. With a `hub`
 *   culprit the detail names the hub when the store holds it.
 * - `below_adapter_maximum`: the network negotiated below what the adapter
 *   supports; the detail lists the candidates the design spec names (7.2),
 *   never an instruction.
 * - any other code: the base text and the daemon summary verbatim, the
 *   plain-text fallback this file allows for codes it does not know.
 *
 * @param {string} base  The Ethernet facts text.
 * @param {?object} verdict  The `network` verdict, plain JS.
 * @param {function(string): ?string} headlineOf  Resolves an entry id to its
 *   headline, or null.
 * @returns {{value: string, detail: ?string}}
 */
export function networkLinkRowText(base, verdict, headlineOf) {
    if (verdict === null || typeof verdict !== 'object')
        return {value: base, detail: null};

    const facts = factsOf(verdict);
    switch (verdict.code) {
    case 'usb_link_limits': {
        const usbMbps = numberFact(facts, 'usb_speed_mbps');
        const usbRate = usbMbps === null ? '' : formatRate(usbMbps);
        const value = usbRate !== ''
            // Translators: an Ethernet link then the USB link that caps it,
            // e.g. "1000 Mb/s full duplex, limited by the 480 Mb/s USB
            // link". The first %s is the Ethernet link, the second a rate.
            ? _('%s, limited by the %s USB link').format(base, usbRate)
            // Translators: an Ethernet link capped by its USB link, e.g.
            // "1000 Mb/s full duplex, limited by the USB link".
            : _('%s, limited by the USB link').format(base);
        let detail = null;
        if (verdict.culprit === 'hub') {
            const hubId = daemonText(facts.limiting_hub_id);
            const hubName = hubId !== null && typeof headlineOf === 'function'
                ? daemonText(headlineOf(hubId)) : null;
            detail = hubName !== null
                // Translators: %s is the name of a USB hub.
                ? _('Limited by the hub %s').format(hubName)
                : _('Limited by a slower hub on the path');
        }
        return {value, detail};
    }
    case 'below_adapter_maximum': {
        const advertised = numberFact(facts, 'advertised_max_mbps');
        const advertisedRate = advertised === null ? '' : formatRate(advertised);
        const value = advertisedRate !== ''
            // Translators: an Ethernet link then the adapter's own maximum,
            // e.g. "100 Mb/s full duplex, below the 1 Gb/s the adapter
            // supports". The first %s is the link, the second a rate.
            ? _('%s, below the %s the adapter supports').format(base, advertisedRate)
            // Translators: an Ethernet link slower than the adapter can go,
            // e.g. "100 Mb/s full duplex, below the adapter maximum".
            : _('%s, below the adapter maximum').format(base);
        // Translators: why an Ethernet link is slower than the adapter can
        // go. A list of candidates, not an instruction.
        return {value, detail: _('The cause could be the cable, the switch or the router')};
    }
    default:
        return {value: base, detail: daemonText(verdict.summary)};
    }
}

/**
 * A display mode as "3840x2160 @ 60 Hz" (D-07), or "3840x2160" when the
 * refresh rate is unknown.
 *
 * @param {*} width  Horizontal pixel count.
 * @param {*} height  Vertical pixel count.
 * @param {*} hz  Refresh rate in hertz.
 * @returns {string}  '' unless width and height are positive integers.
 */
export function formatMode(width, height, hz) {
    if (!Number.isInteger(width) || width <= 0
        || !Number.isInteger(height) || height <= 0)
        return '';
    const refresh = formatRefresh(hz);
    return refresh !== null
        // Translators: a display mode. The two %d are the width and height
        // in pixels, %s the refresh rate in hertz, e.g. "3840x2160 @ 60 Hz".
        ? _('%dx%d @ %s Hz').format(width, height, refresh)
        // Translators: a display mode without a known refresh rate. The two
        // %d are the width and height in pixels, e.g. "3840x2160".
        : _('%dx%d').format(width, height);
}

// The mode named by the `<prefix>_width_px`, `<prefix>_height_px` and
// `<prefix>_refresh_hz` facts, or '' when the size is unknown.
function modeFact(facts, prefix) {
    return formatMode(numberFact(facts, `${prefix}_width_px`),
        numberFact(facts, `${prefix}_height_px`),
        numberFact(facts, `${prefix}_refresh_hz`));
}

/**
 * The popover's "Display" row of a monitor, from the daemon's `display`
 * verdict (DSP-01, DSP-03, D-07, D-08). The sentence is built from the code
 * and its facts, never from the daemon's summary. All four known codes are
 * info or notice, so the caller renders them neutrally, never amber.
 *
 * - `fine`: the monitor runs at its top mode.
 * - `below_monitor_maximum`: the live mode is below the monitor's top mode.
 * - `adapter_limit`: an adapter caps the mode; culprit `adapter` names it,
 *   any other culprit stays neutral.
 * - both below-top codes: the detail names the DisplayPort lane count from
 *   the `dp_lanes` fact.
 * - `unknown_mode`: the live mode could not be read.
 * - any other code: the daemon summary verbatim, the plain-text fallback
 *   this file allows for codes it does not know (DSP-04).
 *
 * @param {?object} verdict  The `display` verdict, plain JS.
 * @returns {?{value: ?string, detail: ?string}}  null when there is no
 *   verdict; `value` is null only for an unknown code without a summary.
 */
export function displayVerdictText(verdict) {
    if (verdict === null || typeof verdict !== 'object') return null;
    const facts = factsOf(verdict);
    const top = modeFact(facts, 'max');
    const live = modeFact(facts, 'live');
    const bothModes = top !== '' && live !== '';

    let value;
    switch (verdict.code) {
    case 'fine':
        value = _('Running at the top mode the monitor supports');
        return {value, detail: null};
    case 'below_monitor_maximum':
        value = bothModes
            // Translators: the first %s is the display's current mode, the
            // second its top mode, e.g. "Running at 2560x1440 @ 60 Hz,
            // below the 3440x1440 @ 100 Hz the monitor supports".
            ? _('Running at %s, below the %s the monitor supports').format(live, top)
            : _('Running below the top mode the monitor supports');
        break;
    case 'adapter_limit':
        if (!bothModes) {
            value = _('Running below the top mode the monitor supports');
        } else if (verdict.culprit === 'adapter') {
            // Translators: the first %s is the display's current mode, the
            // second its top mode, e.g. "The adapter limits this display to
            // 2560x1440 @ 99.98 Hz; the monitor supports 3440x1440 @ 100 Hz".
            value = _('The adapter limits this display to %s; the monitor supports %s')
                .format(live, top);
        } else {
            // Translators: the first %s is the display's current mode, the
            // second its top mode, e.g. "Limited to 2560x1440 @ 60 Hz; the
            // monitor supports 3440x1440 @ 100 Hz".
            value = _('Limited to %s; the monitor supports %s').format(live, top);
        }
        break;
    case 'unknown_mode':
        value = _('Current mode not known');
        return {value, detail: null};
    default:
        return {value: daemonText(verdict.summary), detail: null};
    }

    const lanes = numberFact(facts, 'dp_lanes');
    let detail = null;
    if (lanes === 1)
        // Translators: the picture travels over a single DisplayPort lane.
        detail = _('DisplayPort on 1 lane');
    else if (Number.isInteger(lanes) && lanes > 1)
        // Translators: how many DisplayPort lanes carry the picture, e.g.
        // "DisplayPort on 2 lanes".
        detail = _('DisplayPort on %d lanes').format(lanes);
    return {value, detail};
}

/**
 * The popover's cable data-limit row. Only `cable_limit` is rendered in
 * Phase 5; the rest of the `data_link` family belongs to Phase 7.
 *
 * @param {?object} verdict  The `data_link` verdict, plain JS.
 * @returns {?{key: string, value: string}}
 */
export function dataLinkRowText(verdict) {
    if (verdict === null || typeof verdict !== 'object') return null;
    if (verdict.code !== 'cable_limit') return null;
    const facts = factsOf(verdict);
    const cable = formatRate(numberFact(facts, 'cable_max_mbps') ?? 0);
    const active = formatRate(numberFact(facts, 'active_mbps') ?? 0);
    let value;
    if (cable !== '' && active !== '')
        // Translators: both %s are link rates, e.g. "Cable limits data to 480 Mb/s (running at 480 Mb/s)".
        value = _('Cable limits data to %s (running at %s)').format(cable, active);
    else if (cable !== '')
        value = _('Cable limits data to %s').format(cable);
    else
        value = _('Cable limits data speed');
    return {key: _('Cable data limit'), value};
}

/**
 * One cable trust flag as a reason phrase, or null for a flag this build
 * does not name (it is then omitted).
 *
 * @param {string} code  Trust flag token.
 * @returns {?string}
 */
export function trustFlagText(code) {
    switch (code) {
    case 'zero_vid':
        return _('vendor ID is zero');
    case 'vid_unknown':
        return _('vendor ID not in USB-IF list');
    case 'reserved_bits':
        return _('reserved bits set in Cable VDO');
    default:
        return null;
    }
}

/**
 * The title and body of a warning-verdict notification.
 *
 * @param {string} family  Verdict family token.
 * @param {object} verdict  Plain JS verdict.
 * @param {{headline: string, portNumber: ?number,
 *   headlineOf: function(string): ?string}} context  From dbus-client.js.
 * @returns {{title: string, body: string}}  Plain text.
 */
export function verdictNotificationText(family, verdict, context) {
    const headline = daemonText(context?.headline) ?? '';
    const portNumber = typeof context?.portNumber === 'number' ? context.portNumber : null;

    if (family === 'charging' && KNOWN_CHARGING_CODES.has(verdict?.code)) {
        const row = chargingRowText(verdict);
        const title = portNumber !== null
            // Translators: notification title; %d is a port number, %s the charging finding.
            ? _('USB-C Port %d — %s').format(portNumber, row.value)
            // Translators: notification title; the first %s is a device name,
            // the second the finding.
            : _('%s — %s').format(headline, row.value);
        return {title, body: row.detail ?? ''};
    }

    if (family === 'data_rate' && verdict?.code === 'degraded') {
        return {
            title: _('%s — %s').format(headline, _('Slow USB link')),
            body: dataRateCulpritText(verdict, context?.headlineOf) ?? '',
        };
    }

    // Any other family, or a code this build does not know: name the port or
    // device, and pass the daemon's advisory text through as plain text.
    const title = portNumber !== null ? _('USB-C Port %d').format(portNumber) : headline;
    const lines = [daemonText(verdict?.summary), daemonText(verdict?.detail)]
        .filter(line => line !== null);
    return {title, body: lines.join('\n')};
}
