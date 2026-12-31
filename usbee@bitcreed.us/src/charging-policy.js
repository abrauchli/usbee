// SPDX-License-Identifier: GPL-3.0-or-later
// src/charging-policy.js
//
// The token and number decisions behind the popover's battery block (Phase 6,
// CHG-01), the charging code sets the tile and the verdict text share
// (CHG-02, CHG-03), contract trust (CHG-04), non-PD detection (CHG-05) and
// whose PDOs a port lists, over Devices6 entries as src/wire-unpack.js leaves
// them.
//
// Why a separate module: popover.js, label-table.js and device-store.js
// import gnome-shell's extension resource for gettext, so they cannot load
// under bare gjs and could only be guarded at source level. This module has
// zero imports, so tests/charging-policy.test.js really runs it. It returns
// tokens and numbers only; the gettext modules map them to strings and must
// not re-derive any of them.
//
// Absence means unknown (consumer spec section 2 item 11). A key that is
// missing, of the wrong type or out of range becomes null and is omitted
// from the display, never shown as 0. The `battery` section is display-only:
// nothing here derives a charging state from it (the daemon's `charging`
// verdict is the source, CONTEXT "Battery row").

// A non-empty string, else null.
function text(value) {
    return typeof value === 'string' && value !== '' ? value : null;
}

/**
 * `unknown` means the kernel could not tell, so it counts as absent; other tokens, recognized
 * or not, are kept verbatim.
 */
export function token(value) {
    const t = text(value);
    return t === 'unknown' ? null : t;
}

// An integer percent within [min, 100], else null.
function percent(value, min = 0) {
    return Number.isInteger(value) && value >= min && value <= 100 ? value : null;
}

/**
 * Shared by the battery block and the charge_paused row. A start of 0 is thinkpad_acpi's
 * firmware default; a start not below the end is dropped.
 */
export function chargeThresholds(start, end) {
    const endPct = percent(end);
    let startPct = percent(start, 1);
    if (startPct !== null && endPct !== null && startPct >= endPct)
        startPct = null;
    return {startPct, endPct};
}

/**
 * The battery block of a Type-C port, or null when it does not show. The daemon puts a
 * `battery` section on every port, empty ones included, while a system battery exists. Never
 * throws.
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

/**
 * Ports whose battery figures go stale while the popover is closed: a capacity tick fires no
 * signal, so tile.js calls GetDevice for these on open.
 */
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

/**
 * The battery explains why little or no power flows, so the tile names the state instead of a
 * low wattage. `on_battery_with_charger` and `charger_held_back` are not calm.
 */
export const CALM_BATTERY_CODES = new Set([
    'battery_full',
    'charge_limit_reached',
    'charge_paused',
    'firmware_charge_limit',
    'charging_on_hold',
    'not_charging',
]);

/**
 * Codes verdict-text.js renders itself; for any other the daemon's `summary` and `detail` show
 * verbatim. verdict-text.js imports this so the list cannot drift.
 */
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

/** `typec.power_op_mode` tokens of a port without USB Power Delivery (design spec table 4.17). */
export const NON_PD_POWER_MODES = new Set(['default', 'typec_1_5a', 'typec_3_0a']);

export function nonPdPowerMode(device) {
    if (device === null || typeof device !== 'object') return null;
    if (device.category !== 'typec_port') return null;
    const mode = device.sections?.typec?.power_op_mode;
    return typeof mode === 'string' && NON_PD_POWER_MODES.has(mode) ? mode : null;
}

/**
 * Whose capabilities `power.pdos` lists: on `role` `source` the powered partner's; any other
 * role, unknown included, reads as the charger's.
 */
export function pdoListOwner(power) {
    return power?.role === 'source' ? 'partner' : 'charger';
}

/**
 * usbeehive marks an unreliable UCSI reading with `contract_trusted: false`; its
 * operating-point figures are then stripped. An absent flag is unknown, not false.
 */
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
