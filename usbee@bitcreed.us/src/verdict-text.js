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

import {gettext as _, ngettext} from 'resource:///org/gnome/shell/extensions/extension.js';

import {KNOWN_CHARGING_CODES, chargeThresholds, token} from './charging-policy.js';
import {formatAmps, formatWatts} from './device-store.js';
import {formatRefresh} from './entry-kinds.js';
import {formatValueForKey, labelForKey} from './label-table.js';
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
        // The current the device settled for; the contract's own current
        // (contract_ma) is the higher one it could have had. "Visible": some
        // firmware exposes no cable data, so the e-marker may still exist.
        const requestedMa = numberFact(facts, 'requested_ma');
        value = requestedMa !== null
            // Translators: %s is a current, e.g. "3 A".
            ? _('No cable e-marker visible; charging held to %s').format(formatAmps(requestedMa))
            : _('No cable e-marker visible');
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
        // A request, never a measurement (CHG-04).
        value = requestedMw !== null && contractMw !== null
            // Translators: both %s are powers, e.g. "Device requests 15 W of a 65 W contract".
            ? _('Device requests %s of a %s contract').format(
                formatWatts(requestedMw / 1000), formatWatts(contractMw / 1000))
            : _('Device requests less than the contract allows');
        // No hedge about a charge limit: usbeehive 0.13.0 reports battery
        // states as their own codes (RESEARCH Pitfall 7).
        break;
    }
    case 'fine': {
        const contractMw = numberFact(facts, 'contract_mw');
        // "Up to": the daemon also sends `fine` when the request is unknown.
        value = contractMw !== null
            // Translators: %s is a power, e.g. "Charging at up to 65 W".
            ? _('Charging at up to %s').format(formatWatts(contractMw / 1000))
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

// The sentence about the hub that holds a link back, naming the hub when
// `headlineOf` (an entry id to its headline, or null) knows it.
function limitingHubText(facts, headlineOf) {
    const hubId = daemonText(facts.limiting_hub_id);
    const hubName = hubId !== null && typeof headlineOf === 'function'
        ? daemonText(headlineOf(hubId)) : null;
    return hubName !== null
        // Translators: %s is the name of a USB hub.
        ? _('Limited by the hub %s').format(hubName)
        : _('Limited by a slower hub on the path');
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
        if (verdict.culprit === 'hub')
            return limitingHubText(facts, headlineOf);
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
 *   advertises; the detail lists the candidates the design spec names (7.2),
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
        const detail = verdict.culprit === 'hub'
            ? limitingHubText(facts, headlineOf) : null;
        return {value, detail};
    }
    case 'below_adapter_maximum': {
        const advertised = numberFact(facts, 'advertised_max_mbps');
        const advertisedRate = advertised === null ? '' : formatRate(advertised);
        const value = advertisedRate !== ''
            // Translators: an Ethernet link then the maximum the adapter
            // advertises, e.g. "100 Mb/s full duplex, below the 1 Gb/s the
            // adapter advertises". The first %s is the link, the second a rate.
            ? _('%s, below the %s the adapter advertises').format(base, advertisedRate)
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
 * - `below_monitor_maximum`: the live mode has a smaller picture than the
 *   monitor's top mode, or a lower refresh rate at a picture at least as large.
 * - `adapter_limit`: the same shortfall, capped by an adapter; culprit
 *   `adapter` names it, any other culprit stays neutral.
 * - both below-top codes, at a picture at least as large as the top mode's:
 *   one neutral sentence, whatever the culprit.
 * - both below-top codes: the detail names the DisplayPort lane count from
 *   the `dp_lanes` fact.
 * - `unknown_mode`: one of the two modes is unknown. The daemon sends the
 *   live facts only when it is the top mode.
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

    let value;
    switch (verdict.code) {
    case 'fine':
        value = _('Running at the top mode the monitor supports');
        return {value, detail: null};
    case 'below_monitor_maximum':
    case 'adapter_limit':
        if (top === '' || live === '') {
            value = _('Running below the top mode the monitor supports');
        } else if (facts.live_width_px * facts.live_height_px
            >= facts.max_width_px * facts.max_height_px) {
            // Only the refresh rate falls short here; "below" a picture that
            // is no larger would be false.
            // Translators: the first %s is the display's current mode, the
            // second its native one, which has a higher refresh rate but no
            // larger picture, e.g. "Running at 3840x2160 @ 60 Hz; the
            // monitor's native picture runs at up to 3440x1440 @ 100 Hz".
            value = _("Running at %s; the monitor's native picture runs at up to %s")
                .format(live, top);
        } else if (verdict.code === 'below_monitor_maximum') {
            // Translators: the first %s is the display's current mode, the
            // second its top mode, e.g. "Running at 2560x1440 @ 60 Hz,
            // below the 3440x1440 @ 100 Hz the monitor supports".
            value = _('Running at %s, below the %s the monitor supports').format(live, top);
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
        value = live !== ''
            ? _("The monitor's top mode is not known")
            : _('Current mode not known');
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

// A rate fact formatted for prose ("10 Gb/s"), or '' when unknown.
function rateFact(facts, key) {
    const mbps = numberFact(facts, key);
    return mbps === null ? '' : formatRate(mbps);
}

/**
 * The popover's data-link row, for every code of the `data_link` family
 * (TB-03, D-13). The sentence is built from the code and its facts, never
 * from the daemon's summary; a missing or unreadable rate selects the
 * shorter sentence. No code of the family is a warning (design spec 7.2),
 * so the caller renders the row neutrally.
 *
 * - `cable_limit`: key "Cable data limit", the Phase 5 wording, unchanged.
 * - every other code: key "Data link".
 *   - `host_limit`, `device_limit`, `hub_limit`: who caps the rate, with
 *     `host_max_mbps`, `device_max_mbps` or `hub_max_mbps`. The hub is not
 *     named: the signature takes no headline resolver.
 *   - `degraded`: the companion-missing finding when `companion_missing` is
 *     true, else the active rate below every ceiling.
 *   - `unknown_cable`: no e-marker read, with the active rate.
 *   - `cable_contradicts_active`: running faster than the cable claims.
 *   - `blocked_by_security`: an unauthorized Thunderbolt device.
 *   - `host_to_host`: a Thunderbolt peer link, with rate and lanes.
 *   - any other code: the daemon summary verbatim as plain text, or no row
 *     when it is empty.
 *
 * @param {?object} verdict  The `data_link` verdict, plain JS.
 * @returns {?{key: string, value: string}}  null when there is no verdict,
 *   or for an unknown code without a summary.
 */
export function dataLinkRowText(verdict) {
    if (verdict === null || typeof verdict !== 'object') return null;
    const facts = factsOf(verdict);
    // Translators: row label for the data link on a USB-C port or a
    // Thunderbolt device.
    const key = _('Data link');
    let value;

    switch (verdict.code) {
    case 'cable_limit': {
        const cable = formatRate(numberFact(facts, 'cable_max_mbps') ?? 0);
        const active = formatRate(numberFact(facts, 'active_mbps') ?? 0);
        if (cable !== '' && active !== '')
            // Translators: both %s are link rates, e.g. "Cable limits data to 480 Mb/s (running at 480 Mb/s)".
            value = _('Cable limits data to %s (running at %s)').format(cable, active);
        else if (cable !== '')
            value = _('Cable limits data to %s').format(cable);
        else
            value = _('Cable limits data speed');
        return {key: _('Cable data limit'), value};
    }
    case 'host_limit': {
        const rate = rateFact(facts, 'host_max_mbps');
        value = rate !== ''
            // Translators: %s is a link rate, e.g. "10 Gb/s".
            ? _('The host port limits data to %s').format(rate)
            : _('The host port limits data speed');
        break;
    }
    case 'device_limit': {
        const rate = rateFact(facts, 'device_max_mbps');
        value = rate !== ''
            // Translators: %s is a link rate, e.g. "5 Gb/s".
            ? _('The device limits data to %s').format(rate)
            : _('The device limits data speed');
        break;
    }
    case 'hub_limit': {
        const rate = rateFact(facts, 'hub_max_mbps');
        value = rate !== ''
            // Translators: %s is a link rate, e.g. "480 Mb/s".
            ? _('A hub on the path limits data to %s').format(rate)
            : _('A hub on the path limits data speed');
        break;
    }
    case 'degraded': {
        if (facts.companion_missing === true) {
            value = _('The SuperSpeed half of the hub above did not connect; only its USB 2 half is linked');
            break;
        }
        const rate = rateFact(facts, 'active_mbps');
        value = rate !== ''
            // Translators: %s is the link rate in use, e.g. "480 Mb/s".
            ? _('Data runs at %s, below what the host, cable and device support').format(rate)
            : _('Data runs below what the host, cable and device support');
        break;
    }
    case 'unknown_cable': {
        const rate = rateFact(facts, 'active_mbps');
        value = rate !== ''
            // Translators: %s is the link rate in use, e.g. "10 Gb/s". An
            // e-marker is the chip in a USB-C cable that states its rating.
            ? _('Cable speed not known (no e-marker read); running at %s').format(rate)
            : _('Cable speed not known (no e-marker read)');
        break;
    }
    case 'cable_contradicts_active': {
        const active = rateFact(facts, 'active_mbps');
        const cable = rateFact(facts, 'cable_max_mbps');
        value = active !== '' && cable !== ''
            // Translators: the first %s is the link rate in use, the second
            // the rate the cable claims, e.g. "Running at 10 Gb/s, faster
            // than the cable claims (5 Gb/s)".
            ? _('Running at %s, faster than the cable claims (%s)').format(active, cable)
            : _('Running faster than the cable claims');
        break;
    }
    case 'blocked_by_security':
        value = _('Data blocked: the Thunderbolt device is not authorized');
        break;
    case 'host_to_host': {
        const rate = rateFact(facts, 'active_mbps');
        const lanes = numberFact(facts, 'lanes');
        if (rate !== '' && lanes === 1)
            // Translators: a link between two computers over Thunderbolt
            // on a single lane; %s is a link rate, e.g. "20 Gb/s".
            value = _('Host-to-host link at %s over 1 lane').format(rate);
        else if (rate !== '' && Number.isInteger(lanes) && lanes > 1)
            // Translators: a link between two computers over Thunderbolt;
            // %s is a link rate, %d a lane count, e.g. "Host-to-host link
            // at 40 Gb/s over 2 lanes".
            value = _('Host-to-host link at %s over %d lanes').format(rate, lanes);
        else if (rate !== '')
            // Translators: %s is a link rate, e.g. "40 Gb/s".
            value = _('Host-to-host link at %s').format(rate);
        else
            value = _('Host-to-host link');
        break;
    }
    default: {
        const summary = daemonText(verdict.summary);
        if (summary === null) return null;
        value = summary;
        break;
    }
    }
    return {key, value};
}

/**
 * One cable trust flag as a reason phrase, or null for a flag this build
 * does not name (it is then omitted). Covers all nine codes of design spec
 * table 4.30; `unknown` is unmappable and returns null.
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
    case 'invalid_vdo_version':
        return _('Cable VDO version field invalid');
    case 'invalid_termination':
        return _('termination field invalid for this cable type');
    case 'epr_with_20v_max':
        // Translators: EPR is USB PD Extended Power Range (above 20 V).
        return _('claims EPR with a 20 V maximum');
    case 'reserved_latency':
        return _('latency field uses a reserved value');
    case 'reserved_speed':
        return _('speed field uses a reserved value');
    case 'reserved_current':
        return _('current field uses a reserved value');
    default:
        return null;
    }
}

/**
 * The cable trust state as a sentence (TB-03, D-13), from `trust.state`.
 *
 * `proven` says the rating was confirmed by the negotiated link, never that
 * power was delivered (CHG-04). `unknown`, an empty or a missing state
 * gives null (no sentence); a token this build does not know is shown
 * verbatim (DSP-04).
 *
 * `epr_contradiction` is a `cable_trust` verdict code, never a state
 * (orchestrator ruling 6): cableTrustVerdictText() reads it.
 *
 * @param {*} state  `trust.state` token.
 * @returns {?string}
 */
export function trustStateText(state) {
    switch (state) {
    case 'proven':
        // Translators: the cable's rating matches the link it negotiated.
        return _('Rating confirmed by the negotiated link');
    case 'clean':
        return _('Nothing unusual found');
    case 'noted':
        return _('Minor notes');
    case 'warned':
        return _('Warnings found');
    case 'not_read':
        return _('Cable data not read');
    case 'unknown':
        return null;
    default:
        return typeof state === 'string' && state !== '' ? state : null;
    }
}

/**
 * The sentence for a `cable_trust` verdict that the trust state does not
 * cover: `epr_contradiction`, a cable claiming Extended Power Range while
 * reporting a 20 V maximum (TB-03, orchestrator ruling 6). The volts come
 * from the `cable_max_vbus_mv` fact.
 *
 * @param {?object} verdict  The `cable_trust` verdict, plain JS.
 * @returns {?string}  null for no verdict or any other code (the state row
 *   covers those).
 */
export function cableTrustVerdictText(verdict) {
    if (verdict === null || typeof verdict !== 'object') return null;
    if (verdict.code !== 'epr_contradiction') return null;
    const mv = numberFact(factsOf(verdict), 'cable_max_vbus_mv');
    return mv !== null
        // Translators: %d is a voltage in volts, e.g. "Claims Extended Power
        // Range but reports a 20 V maximum".
        ? _('Claims Extended Power Range but reports a %d V maximum')
            .format(Math.round(mv / 1000))
        : _('Claims Extended Power Range, which its maximum voltage contradicts');
}

/**
 * The dedicated over-current row of an expanded entry (FLT-02, review
 * WR-01), or null. A `fault`/`over_current` verdict of severity `warning`
 * makes the collapsed row amber and counts as an issue, so the panel names
 * it in an amber row near the top, like every other warning family.
 *
 * The value is the entry's `kernel.over_current_count` when that is a
 * positive integer (so the row can carry its source caption), else the
 * verdict's `over_current_count` fact; with neither, a fixed sentence. Never
 * the daemon's summary or detail (the rule for a known code).
 *
 * @param {object|undefined} verdict  The entry's `fault` verdict (verdictOf).
 * @param {*} kernelCount  The entry's `kernel.over_current_count`, as read.
 * @returns {?{key: string, value: string, captionKeys: ?string[]}}  The
 *   row's label and value, and the keys its source caption comes from (null
 *   when the value is not the kernel key's).
 */
export function faultRowText(verdict, kernelCount) {
    if (verdict?.code !== 'over_current' || verdict.severity !== 'warning')
        return null;
    const key = 'kernel.over_current_count';
    if (Number.isInteger(kernelCount) && kernelCount > 0) {
        return {key: labelForKey(key), value: formatValueForKey(key, kernelCount),
            captionKeys: [key]};
    }
    const fact = numberFact(factsOf(verdict), 'over_current_count');
    if (fact !== null && Number.isInteger(fact) && fact > 0) {
        return {key: labelForKey(key), value: formatValueForKey(key, fact),
            captionKeys: null};
    }
    return {
        // Translators: label of the detail row for a hub port over-current
        // fault whose event count is unknown.
        key: _('Over-current fault'),
        // Translators: value of that row.
        value: _('The hub port reported an over-current condition.'),
        captionKeys: null,
    };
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

    if (family === 'cable_trust' && verdict?.code === 'epr_contradiction') {
        // Translators: the finding in a notification title about a cable.
        const finding = _('Cable power claim contradicts itself');
        const title = portNumber !== null
            ? _('USB-C Port %d — %s').format(portNumber, finding)
            : _('%s — %s').format(headline, finding);
        return {title, body: cableTrustVerdictText(verdict) ?? ''};
    }

    if (family === 'data_rate' && verdict?.code === 'degraded') {
        return {
            title: _('%s — %s').format(headline, _('Slow USB link')),
            body: dataRateCulpritText(verdict, context?.headlineOf) ?? '',
        };
    }

    // A hub port over-current fault (FLT-01, D-02). The body comes from the
    // over_current_count fact; without a usable count it is a fixed sentence,
    // never the daemon's summary (the rule for a known code, above). It names
    // no cause and gives no remedy: the daemon cannot tell which device on
    // the port drew the current.
    if (family === 'fault' && verdict?.code === 'over_current') {
        // Translators: the finding in a notification title about a hub port.
        const finding = _('Over-current fault');
        const title = portNumber !== null
            ? _('USB-C Port %d — %s').format(portNumber, finding)
            : _('%s — %s').format(headline, finding);
        const count = numberFact(factsOf(verdict), 'over_current_count');
        const body = count !== null && Number.isInteger(count) && count > 0
            // Translators: %d is how many over-current events the hub port
            // reported.
            ? ngettext('The hub port reported %d over-current event since this device was connected.',
                'The hub port reported %d over-current events since this device was connected.',
                count).format(count)
            // Translators: notification body when the event count is unknown.
            : _('The hub port reported an over-current condition.');
        return {title, body};
    }

    // Any other family, or a code this build does not know: name the port or
    // device, and pass the daemon's advisory text through as plain text.
    const title = portNumber !== null ? _('USB-C Port %d').format(portNumber) : headline;
    const lines = [daemonText(verdict?.summary), daemonText(verdict?.detail)]
        .filter(line => line !== null);
    return {title, body: lines.join('\n')};
}
