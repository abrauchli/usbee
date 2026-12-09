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
//     fallback is what Phases 6-8 replace as they add codes.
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

import {formatAmps, formatWatts} from './device-store.js';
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
        detail = _('Often a battery charge limit.');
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

const KNOWN_CHARGING_CODES = new Set(
    ['cable_limit', 'cable_no_emarker', 'device_limit', 'sink_limit', 'fine']);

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
