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

// Unknown unless finite and non-negative: the daemon picks the a{sv} type, and a double can carry
// NaN.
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
        // The sink requests less than its PD contract (e.g. a charge limit), so the wattage shows
        // as "up to".
        sinkLimited: direction === 'sink'
            && requested !== null && contract !== null && contract > requested,
        portNumber: num(device.sections?.typec?.port_number),
        nonPdMode: nonPdPowerMode(device),
    };
}

/**
 * First match wins: on battery despite a charger, charging warning, data_rate warning (not for
 * ignored devices), calm battery, best active port. A null `watts` is unknown.
 */
export function deriveChargingTier(devices) {
    const list = Array.isArray(devices) ? devices : [];

    // Searched across the whole list first, so an earlier port's cable_limit cannot turn a
    // discharging laptop into "Charging — limited".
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

    // A paused or full battery requesting 7 W of a 140 W contract is not "charging at up to 7 W".
    const calm = list
        .filter(d => d?.category === 'typec_port' && CALM_BATTERY_CODES.has(chargingCode(d)))
        .sort((a, b) => nullsLast(num(a.sections?.typec?.port_number),
            num(b.sections?.typec?.port_number), 1));
    if (calm.length > 0)
        return {tier: 'battery', code: chargingCode(calm[0]), device: calm[0]};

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
