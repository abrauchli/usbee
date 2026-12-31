// SPDX-License-Identifier: GPL-3.0-or-later
// Zero-import dependencies only, so bare gjs tests it. A missing or distrusted power figure is
// null, never 0 W.

import {CALM_BATTERY_CODES, nonPdPowerMode, trustedPower} from './charging-policy.js';
import {isDataRateIgnored} from './rate-ignores.js';
import {verdictOf} from './wire-unpack.js';

// A double can carry NaN.
function num(value) {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0
        ? value : null;
}

function maxPresent(...values) {
    const present = values.filter(v => v !== null);
    return present.length > 0 ? Math.max(...present) : null;
}

function hasWarning(device, family) {
    return verdictOf(device, family)?.severity === 'warning';
}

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

    // dual_role and unknown tokens give no direction.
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
        sinkLimited: direction === 'sink'
            && requested !== null && contract !== null && contract > requested,
        portNumber: num(device.sections?.typec?.port_number),
        nonPdMode: nonPdPowerMode(device),
    };
}

export function deriveChargingTier(devices) {
    const list = Array.isArray(devices) ? devices : [];

    // Whole list first, so an earlier cable_limit cannot hide that the laptop is discharging.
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

    // A full battery requesting 7 W of 140 W is not "charging".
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
