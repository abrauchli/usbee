// SPDX-License-Identifier: GPL-3.0-or-later
// src/tile-policy.js
//
// The token decisions behind the tile's Tier 0 (something is wrong) and
// Tier 1 (an active USB-C power port), over Devices6 entries as
// src/wire-unpack.js leaves them.
//
// Why a separate module: device-store.js imports gnome-shell's extension
// resource for gettext, so it cannot load under bare gjs and could only be
// guarded at source level. This module imports nothing but the zero-import
// wire-unpack.js, so tests/device-readers.test.js really runs it. It returns
// tokens and numbers only; device-store.js deriveTileText maps them to the
// gettext strings and must not re-derive any of them.
//
// Absence means unknown (consumer spec section 2 item 11). Every numeric
// read checks `typeof value === 'number'`; a missing power figure becomes a
// null wattage, which formatWatts renders as the em-dash, never as 0 W.

import {verdictOf} from './wire-unpack.js';

// A number from the wire, or null when the key is absent or not a number.
function num(value) {
    return typeof value === 'number' ? value : null;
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

function rankPowerPort(device) {
    const power = device.sections?.power ?? null;
    const role = power?.role;
    const requested = num(power?.requested_mw);
    const sourcing = num(power?.sourcing_mw);
    const contract = num(power?.contract_mw);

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
    };
}

/**
 * The tile's Tier 0 / Tier 1 decision.
 *
 *   - `{tier: 'charging_issue', watts}`: some device carries a charging
 *     verdict of severity warning. `watts` is the larger present value of
 *     power.requested_mw and power.sourcing_mw in W, else null.
 *   - `{tier: 'slow_link', device}`: no charging warning, and some device
 *     carries a data_rate verdict of severity warning. A notice or info
 *     data_rate verdict, and a hub_power over_budget notice, never qualify.
 *   - `{tier: 'power', direction, watts, sinkLimited, device}`: the best
 *     typec_port with status charging or sourcing, ranked by watts
 *     descending (null last), then typec.port_number ascending (absent last).
 *     `direction` is 'sink', 'source' or null for any other role.
 *   - null: none of the above.
 *
 * Tier 0 uses list order (`find`), as the tile always has.
 *
 * @param {object[]} devices  Unpacked store entries.
 * @returns {?object}
 */
export function deriveChargingTier(devices) {
    const list = Array.isArray(devices) ? devices : [];

    const chargingIssue = list.find(d => hasWarning(d, 'charging'));
    if (chargingIssue) {
        const power = chargingIssue.sections?.power ?? null;
        const mw = maxPresent(num(power?.requested_mw), num(power?.sourcing_mw));
        return {tier: 'charging_issue', watts: mw === null ? null : mw / 1000};
    }

    const slow = list.find(d => hasWarning(d, 'data_rate'));
    if (slow)
        return {tier: 'slow_link', device: slow};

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
        device: top.device,
    };
}
