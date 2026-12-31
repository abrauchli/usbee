// SPDX-License-Identifier: GPL-3.0-or-later
// Zero imports, so bare gjs can test it; returns tokens and numbers only.
// A missing or invalid key is null, never 0. `battery` is display-only: the daemon's `charging`
// verdict gives the state.

function text(value) {
    return typeof value === 'string' && value !== '' ? value : null;
}

/** `unknown` means the kernel could not tell, so it counts as absent. */
export function token(value) {
    const t = text(value);
    return t === 'unknown' ? null : t;
}

function percent(value, min = 0) {
    return Number.isInteger(value) && value >= min && value <= 100 ? value : null;
}

/** A start of 0 is thinkpad_acpi's firmware default. */
export function chargeThresholds(start, end) {
    const endPct = percent(end);
    let startPct = percent(start, 1);
    if (startPct !== null && endPct !== null && startPct >= endPct)
        startPct = null;
    return {startPct, endPct};
}

/**
 * The daemon puts a `battery` section on every port, empty ones included, while a system
 * battery exists.
 */
export function batteryRowParts(device, batteryFeature) {
    if (batteryFeature !== true) return null;
    if (device === null || typeof device !== 'object') return null;
    if (device.category !== 'typec_port') return null;
    const battery = device.sections?.battery;
    if (battery === null || typeof battery !== 'object' || Array.isArray(battery))
        return null;

    const {startPct, endPct} = chargeThresholds(
        battery.charge_start_threshold_pct, battery.charge_end_threshold_pct);

    const parts = {
        name:        text(battery.name),
        status:      token(battery.status),
        capacityPct: percent(battery.capacity_pct),
        startPct,
        endPct,
        behaviour:   token(battery.charge_behaviour),
        chargeType:  token(battery.charge_type),
        acOnline:    typeof battery.ac_online === 'boolean' ? battery.ac_online : null,
    };
    return Object.values(parts).every(v => v === null) ? null : parts;
}

/** A capacity tick fires no signal, so these ports need GetDevice on popover open. */
export function batteryPortIds(devices, batteryFeature) {
    if (batteryFeature !== true || !Array.isArray(devices)) return [];
    const ids = [];
    for (const device of devices) {
        if (device === null || typeof device !== 'object') continue;
        if (device.category !== 'typec_port' || typeof device.id !== 'string')
            continue;
        const battery = device.sections?.battery;
        if (battery !== null && typeof battery === 'object' && !Array.isArray(battery))
            ids.push(device.id);
    }
    return ids;
}

/** `on_battery_with_charger` and `charger_held_back` are deliberately not calm. */
export const CALM_BATTERY_CODES = new Set([
    'battery_full',
    'charge_limit_reached',
    'charge_paused',
    'firmware_charge_limit',
    'charging_on_hold',
    'not_charging',
]);

/** For any other code the daemon's `summary` and `detail` show verbatim. */
export const KNOWN_CHARGING_CODES = new Set([
    'cable_limit',
    'cable_no_emarker',
    'device_limit',
    'sink_limit',
    'fine',
    ...CALM_BATTERY_CODES,
    'on_battery_with_charger',
    'charger_held_back',
]);

export const NON_PD_POWER_MODES = new Set(['default', 'typec_1_5a', 'typec_3_0a']);

export function nonPdPowerMode(device) {
    if (device === null || typeof device !== 'object') return null;
    if (device.category !== 'typec_port') return null;
    const mode = device.sections?.typec?.power_op_mode;
    return typeof mode === 'string' && NON_PD_POWER_MODES.has(mode) ? mode : null;
}

/** On `role` `source` the PDOs are the powered partner's, else the charger's. */
export function pdoListOwner(power) {
    return power?.role === 'source' ? 'partner' : 'charger';
}

/** An absent `contract_trusted` is unknown, not false. */
export function trustedPower(power) {
    if (power === null || typeof power !== 'object' || Array.isArray(power))
        return {};
    if (power.contract_trusted !== false) return power;
    const out = {...power};
    delete out.requested_mw;
    delete out.contract_mv;
    delete out.requested_ma;
    return out;
}
