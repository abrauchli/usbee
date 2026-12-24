// SPDX-License-Identifier: GPL-3.0-or-later
// src/tile-policy.js
//
// The token decisions behind the tile's Tier 0 (something is wrong), the
// battery tier (a calm battery state, Phase 6) and Tier 1 (an active USB-C
// power port), over Devices6 entries as src/wire-unpack.js leaves them.
//
// Why a separate module: device-store.js imports gnome-shell's extension
// resource for gettext, so it cannot load under bare gjs and could only be
// guarded at source level. This module imports nothing but the zero-import
// wire-unpack.js, charging-policy.js and rate-ignores.js, so
// tests/device-readers.test.js
// really runs it. It returns
// tokens and numbers only; device-store.js deriveTileText maps them to the
// gettext strings and must not re-derive any of them.
//
// Absence means unknown (consumer spec section 2 item 11). Every numeric
// read goes through num(), which keeps only finite numbers of 0 or more; a
// missing or invalid power figure becomes a null wattage. The tile never
// shows that as 0 W; which text it shows instead is device-store.js's
// decision.
// Power figures are read through trustedPower (CHG-04): a figure the daemon
// distrusts is unknown, so it becomes a null wattage too.
// An entry the user ignores (the dataRateIgnored marker DeviceStore.tileText
// sets, quick task 261209-l9k) never qualifies for the slow_link tier.

import {CALM_BATTERY_CODES, nonPdPowerMode, trustedPower} from './charging-policy.js';
import {isDataRateIgnored} from './rate-ignores.js';
import {verdictOf} from './wire-unpack.js';

// A finite, non-negative number from the wire, else null: an absent key, a
// non-number, NaN, an infinity or a negative value is unknown, as in
// verdict-text.js numberFact. Every power figure and port number arrives in
// an a{sv}, so the daemon picks the type and a d variant can carry NaN.
function num(value) {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0
        ? value : null;
}

// The larger of the present values, or null when none is present.
function maxPresent(...values) {
    const present = values.filter(v => v !== null);
    return present.length > 0 ? Math.max(...present) : null;
}

function hasWarning(device, family) {
    return verdictOf(device, family)?.severity === 'warning';
}

// Sort comparator: null sorts after every number; numbers by `dir`.
function nullsLast(a, b, dir) {
    if (a === null && b === null) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    return dir * (a - b);
}

// The charging verdict's code, or null when it is absent or not a string.
function chargingCode(device) {
    const code = verdictOf(device, 'charging')?.code;
    return typeof code === 'string' ? code : null;
}

function rankPowerPort(device) {
    const power = trustedPower(device.sections?.power ?? null);
    const role = power.role;
    const requested = num(power.requested_mw);
    const sourcing = num(power.sourcing_mw);
    const contract = num(power.contract_mw);

    // Power role tokens (design spec table 4.5). dual_role, unknown and any
    // token this build does not know give no direction.
    let direction = null;
    if (role === 'sink') direction = 'sink';
    if (role === 'source') direction = 'source';

    let mw;
    if (direction === 'sink') mw = requested;
    else if (direction === 'source') mw = sourcing;
    else mw = maxPresent(requested, sourcing);

    return {
        device,
        direction,
        watts: mw === null ? null : mw / 1000,
        // The sink requests less than its PD contract allows (for example a
        // battery charge limit): the wattage is a self-imposed ceiling, worth
        // flagging as "up to". Both figures must be known.
        sinkLimited: direction === 'sink'
            && requested !== null && contract !== null && contract > requested,
        portNumber: num(device.sections?.typec?.port_number),
        nonPdMode: nonPdPowerMode(device),
    };
}

/**
 * The tile's Tier 0 / battery / Tier 1 decision, first match wins.
 *
 *   - `{tier: 'on_battery', device}`: some device carries a charging warning
 *     with code `on_battery_with_charger`, wherever it sits in the list (the
 *     first such device wins). No wattage: the laptop is discharging, and a
 *     requested figure is never presented as charging power (CHG-04).
 *   - `{tier: 'charging_issue', code, watts}`: otherwise, the first device
 *     (list order) with a charging warning. `code` is the verdict's code string or null;
 *     `watts` is the larger present value of power.requested_mw and
 *     power.sourcing_mw in W, read through trustedPower, else null.
 *   - `{tier: 'slow_link', device}`: no charging warning, and some device
 *     carries a data_rate verdict of severity warning. A notice or info
 *     data_rate verdict, and a hub_power over_budget notice, never qualify.
 *     Nor does an entry the user ignores (marker set by DeviceStore.tileText,
 *     src/rate-ignores.js isDataRateIgnored).
 *   - `{tier: 'battery', code, device}`: no warning above, and some
 *     typec_port carries a charging verdict whose code is in
 *     CALM_BATTERY_CODES; the lowest typec.port_number wins (absent last).
 *     Severity stays the daemon's: a warning was already caught above.
 *   - `{tier: 'power', direction, watts, sinkLimited, nonPdMode, device}`:
 *     the best typec_port with status charging or sourcing, ranked by watts
 *     descending (null last), then typec.port_number ascending (absent
 *     last). `direction` is 'sink', 'source' or null for any other role;
 *     `watts` is read through trustedPower; `nonPdMode` is the port's
 *     non-PD typec.power_op_mode token (nonPdPowerMode) or null.
 *   - null: none of the above.
 *
 * Tier 0 uses list order (`find`), as the tile always has, except that the
 * on-battery warning outranks every other charging warning.
 *
 * @param {object[]} devices  Unpacked store entries.
 * @returns {?object}
 */
export function deriveChargingTier(devices) {
    const list = Array.isArray(devices) ? devices : [];

    // The on-battery warning is searched across the whole list first: an
    // earlier port's cable_limit must not turn a discharging laptop into
    // "Charging / 27 W — limited" (RESEARCH Pitfall 2).
    const onBattery = list.find(d => hasWarning(d, 'charging')
        && chargingCode(d) === 'on_battery_with_charger');
    if (onBattery)
        return {tier: 'on_battery', device: onBattery};

    const chargingIssue = list.find(d => hasWarning(d, 'charging'));
    if (chargingIssue) {
        const code = chargingCode(chargingIssue);
        const power = trustedPower(chargingIssue.sections?.power ?? null);
        const mw = maxPresent(num(power.requested_mw), num(power.sourcing_mw));
        return {tier: 'charging_issue', code, watts: mw === null ? null : mw / 1000};
    }

    const slow = list.find(d => hasWarning(d, 'data_rate') && !isDataRateIgnored(d));
    if (slow)
        return {tier: 'slow_link', device: slow};

    // A calm battery state (CHG-02) outranks the wattage: a paused or full
    // battery requesting 7 W of a 140 W contract is not "charging at up to
    // 7 W".
    const calm = list
        .filter(d => d?.category === 'typec_port' && CALM_BATTERY_CODES.has(chargingCode(d)))
        .sort((a, b) => nullsLast(num(a.sections?.typec?.port_number),
            num(b.sections?.typec?.port_number), 1));
    if (calm.length > 0)
        return {tier: 'battery', code: chargingCode(calm[0]), device: calm[0]};

    // Category and status tokens (design spec tables 4.1, 4.2).
    const ports = list.filter(d => d?.category === 'typec_port'
        && (d.status === 'charging' || d.status === 'sourcing'));
    if (ports.length === 0)
        return null;

    const ranked = ports.map(rankPowerPort).sort((a, b) =>
        nullsLast(a.watts, b.watts, -1)
        || nullsLast(a.portNumber, b.portNumber, 1));
    const top = ranked[0];
    return {
        tier: 'power',
        direction: top.direction,
        watts: top.watts,
        sinkLimited: top.sinkLimited,
        nonPdMode: top.nonPdMode,
        device: top.device,
    };
}
