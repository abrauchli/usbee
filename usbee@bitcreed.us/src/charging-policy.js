// SPDX-License-Identifier: GPL-3.0-or-later
// src/charging-policy.js
//
// The token and number decisions behind the popover's battery block (Phase 6,
// CHG-01) and, later, the charging tiers, over Devices6 entries as
// src/wire-unpack.js leaves them.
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

// A non-empty token other than `unknown`, else null. `unknown` says the
// kernel could not tell, which is the same as not saying (design spec
// 4.26-4.28); any other token, recognized or not, is kept verbatim.
function token(value) {
    const t = text(value);
    return t === 'unknown' ? null : t;
}

// An integer percent within [min, 100], else null.
function percent(value, min = 0) {
    return Number.isInteger(value) && value >= min && value <= 100 ? value : null;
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

    const endPct = percent(battery.charge_end_threshold_pct);
    let startPct = percent(battery.charge_start_threshold_pct, 1);
    if (startPct !== null && endPct !== null && startPct >= endPct)
        startPct = null;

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
