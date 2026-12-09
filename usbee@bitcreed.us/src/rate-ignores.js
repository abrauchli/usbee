// SPDX-License-Identifier: GPL-3.0-or-later
// src/rate-ignores.js
//
// The per-device "Ignore speed mismatch on this device" list (quick task
// 261209-l9k), GSettings key `data-rate-ignores` `a(ss)`: (key, display name)
// pairs. A device whose key is listed has its `data_rate` verdict counted as
// nominal: it never reaches the tile's Tier 0 or the "slower than it can go"
// hint, never makes a popover row an issue, renders its rate uncolored and
// raises no `data_rate` notification. The verdict's text is unchanged.
//
// THIS MODULE MUST HAVE ZERO IMPORTS — same contract as src/notify-policy.js.
// prefs.js imports it too, and the preferences process cannot resolve the
// gnome-shell resource URIs, so a gi:// or resource:/// import here would
// blank the preferences window. It also keeps the module loadable under bare
// gjs, where tests/rate-ignores.test.js runs it.
//
// The key (decision D-01) is the device's USB identity, not its topological
// entry id: the lowercase lsusb form `vvvv:pppp` (byte-for-byte
// link-verdict.js formatUsbId), followed by `:<serial>` when the device
// publishes a serial number. A serial-less key therefore covers every
// identical device. Only `usb_device` and `hub` entries get a key, since they
// are the only categories that carry a `data_rate` verdict; a Thunderbolt
// entry's identity ids are not USB ids.
//
// The per-pass marker (decision D-03): markDataRateIgnored() returns the
// device list with each ignored entry replaced by a shallow copy carrying a
// synthetic top-level `dataRateIgnored: true`. It runs only on the two
// per-pass views (DeviceStore.tileText and popover.js gatedSnapshot), never
// on DeviceStore's stored list, so the marker is never stored and never on
// the wire. A Devices6 entry's top-level keys are six strings plus
// `sections`, so the name cannot collide. isDataRateIgnored() is the one
// reader every decision goes through.
//
// Relation to `verdict-mutes`: independent. A verdict mute silences one
// (entry id, family) notification and changes nothing else; an ignore is
// keyed by identity, covers only `data_rate`, and changes the tile and the
// popover too. Existing verdict mutes are not migrated.

// A USB string descriptor holds at most 126 UTF-16 units, so anything longer
// is a malformed wire, not a serial (threat T-l9k-03: a hostile bus owner
// must not bloat the dconf key).
const SERIAL_MAX_LENGTH = 255;

// The categories that carry a data_rate verdict, and so get a key.
const KEYED_CATEGORIES = Object.freeze(new Set(['usb_device', 'hub']));

// A 16-bit descriptor field as four lowercase hex digits, or null.
function hex16(value) {
    if (!Number.isInteger(value) || value < 0 || value > 0xffff)
        return null;
    return value.toString(16).padStart(4, '0');
}

/**
 * The identity key of a device, and whether it names one unit.
 *
 * Total: any input, including null, a string or a malformed entry, gives
 * null or a result, never a throw (this runs inside gnome-shell's process).
 *
 * @param {*} device  Unpacked store entry.
 * @returns {?{key: string, hasSerial: boolean}}  null when the device is not
 *   a `usb_device` or `hub`, or has no integer vendor_id and product_id in
 *   0..0xffff. A blank, non-string or over-long serial counts as absent.
 */
export function rateIgnoreIdentity(device) {
    if (device === null || typeof device !== 'object')
        return null;
    if (!KEYED_CATEGORIES.has(device.category))
        return null;
    const identity = device.sections?.identity;
    if (identity === null || typeof identity !== 'object')
        return null;
    const vid = hex16(identity.vendor_id);
    const pid = hex16(identity.product_id);
    if (vid === null || pid === null)
        return null;
    const base = `${vid}:${pid}`;
    const serial = typeof identity.serial === 'string' ? identity.serial.trim() : '';
    if (serial === '' || serial.length > SERIAL_MAX_LENGTH)
        return {key: base, hasSerial: false};
    return {key: `${base}:${serial}`, hasSerial: true};
}

/**
 * @param {*} device  Unpacked store entry.
 * @returns {?string}  rateIgnoreIdentity(device)?.key, else null.
 */
export function rateIgnoreKey(device) {
    return rateIgnoreIdentity(device)?.key ?? null;
}

/**
 * Whether a stored key names one unit (it carries a serial) rather than
 * every identical device. Used by the preferences row's subtitle.
 *
 * @param {*} key
 * @returns {boolean}
 */
export function rateIgnoreKeyHasSerial(key) {
    return typeof key === 'string' && /^[0-9a-f]{4}:[0-9a-f]{4}:.+/.test(key);
}

/**
 * Normalize a raw `data-rate-ignores` value into (key, name) pairs. A row
 * that is not exactly two strings with a non-empty key is dropped (threat
 * T-l9k-01: anything another process wrote with `gsettings` must not break
 * the Shell, the popover or the preferences window). An empty name is kept.
 * The rows are copied, so a caller can never mutate the value it read.
 *
 * @param {*} raw  Result of settings.get_value('data-rate-ignores').deepUnpack().
 * @returns {Array<[string, string]>}
 */
export function rateIgnoreEntries(raw) {
    if (!Array.isArray(raw))
        return [];
    const out = [];
    for (const entry of raw) {
        if (!Array.isArray(entry) || entry.length !== 2)
            continue;
        const [key, name] = entry;
        if (typeof key !== 'string' || key === '')
            continue;
        if (typeof name !== 'string')
            continue;
        out.push([key, name]);
    }
    return out;
}

/**
 * The listed keys of a raw `data-rate-ignores` value, normalized.
 *
 * @param {*} raw  As for rateIgnoreEntries().
 * @returns {Set<string>}  A new Set.
 */
export function rateIgnoreKeySet(raw) {
    return new Set(rateIgnoreEntries(raw).map(([key]) => key));
}

/**
 * Add an ignore, idempotently. Returns a NEW array either way: the caller
 * writes it back to GSettings.
 *
 * @param {*} entries  From rateIgnoreEntries(); normalized again here.
 * @param {string} key   From rateIgnoreKey().
 * @param {string} name  Display name; falls back to the key.
 * @returns {Array<[string, string]>}
 */
export function withRateIgnore(entries, key, name) {
    const list = rateIgnoreEntries(entries);
    if (list.some(([listed]) => listed === key))
        return list;
    return [...list, [key, typeof name === 'string' && name !== '' ? name : key]];
}

/**
 * Remove the ignore for one key.
 *
 * @param {*} entries  From rateIgnoreEntries(); normalized again here.
 * @param {string} key
 * @returns {Array<[string, string]>}  A new array.
 */
export function withoutRateIgnore(entries, key) {
    return rateIgnoreEntries(entries).filter(([listed]) => listed !== key);
}

/**
 * Mark the entries whose identity key is in `keys`, for one rendering pass.
 *
 * Each ignored entry becomes a shallow copy with `dataRateIgnored: true`;
 * every other entry is passed through as the same object. Neither the array
 * nor any entry is mutated. An entry is marked whether or not it carries a
 * data_rate verdict right now, so the popover switch stays while it is on.
 *
 * @param {*} devices  The per-pass (gated) list.
 * @param {*} keys  A Set of keys; anything else marks nothing.
 * @returns {object[]}  A new array; [] for a non-array `devices`.
 */
export function markDataRateIgnored(devices, keys) {
    if (!Array.isArray(devices))
        return [];
    if (!(keys instanceof Set) || keys.size === 0)
        return devices.slice();
    return devices.map(device => {
        const key = rateIgnoreKey(device);
        return key !== null && keys.has(key)
            ? {...device, dataRateIgnored: true}
            : device;
    });
}

/**
 * The one reader of the per-pass marker.
 *
 * @param {*} entry  A per-pass entry.
 * @returns {boolean}  True only for a literal `true` marker.
 */
export function isDataRateIgnored(entry) {
    return entry?.dataRateIgnored === true;
}

/**
 * The notifier's decision: is this verdict an ignored device's data rate?
 *
 * @param {*} entries  From rateIgnoreEntries(); normalized again here.
 * @param {string} family  The verdict family token.
 * @param {?string} key  The device's rateIgnoreKey(), or null.
 * @returns {boolean}  True only for family `data_rate` with a listed key.
 */
export function isRateIgnoredVerdict(entries, family, key) {
    if (family !== 'data_rate' || typeof key !== 'string' || key === '')
        return false;
    return rateIgnoreEntries(entries).some(([listed]) => listed === key);
}
