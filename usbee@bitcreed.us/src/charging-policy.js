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
 * A non-empty token other than `unknown`, else null. `unknown` says the
 * kernel could not tell, which is the same as not saying (design spec
 * 4.26-4.28); any other token, recognized or not, is kept verbatim. Shared
 * with verdict-text.js so the battery block and the charging row read the
 * same battery tokens the same way.
 *
 * @param {*} value  A value from the wire.
 * @returns {?string}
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
 * The charge start and end thresholds under one rule, shared by the battery
 * block and verdict-text.js's charge_paused row so the two renderings of the
 * same facts agree. `endPct` is an integer 0 to 100; `startPct` is an integer
 * 1 to 100 (0 is thinkpad_acpi's firmware default, design spec row 1112) and
 * null when the end is known and the start is not below it. Each is null when
 * its value is absent or invalid.
 *
 * @param {*} start  `charge_start_threshold_pct` from the wire.
 * @param {*} end  `charge_end_threshold_pct` from the wire.
 * @returns {{startPct: ?number, endPct: ?number}}
 */
export function chargeThresholds(start, end) {
    const endPct = percent(end);
    let startPct = percent(start, 1);
    if (startPct !== null && endPct !== null && startPct >= endPct)
        startPct = null;
    return {startPct, endPct};
}

/**
 * The parts of a Type-C port's battery block, when the block shows at all.
 *
 * The block shows only when the daemon lists `battery` in its Features
 * (store.hasFeature('battery'), passed in as `batteryFeature`), the entry is
 * a `typec_port` and it carries a `battery` section (design spec rows
 * 1108-1115; the daemon puts the section on every port, empty ones
 * included, while a system battery exists).
 *
 * Every field is null when its key is absent or invalid:
 * - `name`: a non-empty string (`battery.name`)
 * - `status`, `behaviour`, `chargeType`: tokens of tables 4.26, 4.27 and
 *   4.28 (`battery.status`, `battery.charge_behaviour`,
 *   `battery.charge_type`), non-empty and not `unknown`; unrecognized
 *   tokens are kept verbatim
 * - `capacityPct`, `endPct`: integers 0 to 100 (`battery.capacity_pct`,
 *   `battery.charge_end_threshold_pct`)
 * - `startPct`: an integer 1 to 100 (`battery.charge_start_threshold_pct`;
 *   0 is thinkpad_acpi's firmware default, design spec row 1112), and null
 *   when the end threshold is known and the start is not below it
 * - `acOnline`: a boolean (`battery.ac_online`)
 *
 * Never throws.
 *
 * @param {*} device  An unpacked store entry.
 * @param {*} batteryFeature  Exactly `true` when Features lists `battery`.
 * @returns {?{name: ?string, status: ?string, capacityPct: ?number,
 *   startPct: ?number, endPct: ?number, behaviour: ?string,
 *   chargeType: ?string, acOnline: ?boolean}}  null when the block does not
 *   show, including when every field is null.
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
 * The ids of the entries whose battery figures go stale while the popover
 * is closed: the `typec_port` entries carrying a `battery` section, and only
 * while Features lists `battery`. Design spec 8.1: a change of facts alone
 * (a capacity tick) fires nothing; a client that wants current facts calls
 * GetDevice. tile.js asks for these on popover open.
 *
 * @param {*} devices  The store's device list.
 * @param {*} batteryFeature  Exactly `true` when Features lists `battery`.
 * @returns {string[]}  In list order; [] for a non-array list or a flag
 *   other than `true`. Entries without a string id are skipped.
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
 * The `charging` verdict codes the tile treats as calm battery states
 * (design spec table 7.2): the battery explains why little or no power
 * flows, so the tile names the state instead of a low wattage. Severity
 * stays the daemon's: all six are `info` except `charging_on_hold`
 * (`notice`), and none can outrank a warning. `on_battery_with_charger`
 * (a warning) and `charger_held_back` (a cable notice) are not calm.
 *
 * @type {Set<string>}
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
 * Every `charging` verdict code verdict-text.js renders from `code` and
 * `facts`. For these the daemon's `summary` and `detail` are never shown;
 * any other code falls back to them verbatim. verdict-text.js imports this
 * set so the list cannot drift from its switch.
 *
 * @type {Set<string>}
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

/**
 * The `typec.power_op_mode` tokens of a port without USB Power Delivery
 * (design spec table 4.17): the partner draws USB default power or a Type-C
 * current level, with no PD contract.
 *
 * @type {Set<string>}
 */
export const NON_PD_POWER_MODES = new Set(['default', 'typec_1_5a', 'typec_3_0a']);

/**
 * The non-PD power mode of a Type-C port, when it has one.
 *
 * @param {*} device  An unpacked store entry.
 * @returns {?string}  The `typec.power_op_mode` token when the entry is a
 *   `typec_port` and the token is in NON_PD_POWER_MODES; null for
 *   `usb_power_delivery`, `unknown`, an unrecognized token, an absent key or
 *   any other entry. Never throws.
 */
export function nonPdPowerMode(device) {
    if (device === null || typeof device !== 'object') return null;
    if (device.category !== 'typec_port') return null;
    const mode = device.sections?.typec?.power_op_mode;
    return typeof mode === 'string' && NON_PD_POWER_MODES.has(mode) ? mode : null;
}

/**
 * Whose capabilities `power.pdos` lists. On a port that takes power
 * (`role` `sink`) they are what the charger advertises. On a port that
 * supplies it (`role` `source`) they are what the powered partner, such as a
 * phone or a power bank, advertises.
 *
 * Only the exact token `source` means the partner. An unknown or absent role
 * keeps the charger reading.
 *
 * @param {*} power  The entry's `power` section.
 * @returns {string}  `'partner'` or `'charger'`. Never throws.
 */
export function pdoListOwner(power) {
    return power?.role === 'source' ? 'partner' : 'charger';
}

/**
 * The `power` section with the operating-point figures the daemon distrusts
 * removed (CHG-04).
 *
 * When `power.contract_trusted` is exactly `false`, usbeehive says its UCSI
 * reading is unreliable: `requested_mw`, `contract_mv` and `requested_ma`
 * are unknown, and are stripped even if a daemon sent them. An absent
 * `contract_trusted` (no UCSI supply) is unknown, not false, and keeps what
 * the daemon sent (CONTEXT "UCSI trust and no-PD"). Every other key,
 * `contract_trusted` itself included, passes through.
 *
 * @param {*} power  The entry's `power` section.
 * @returns {object}  A new object when keys are stripped, else the input
 *   itself (never modified); `{}` for null, non-objects and arrays.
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
