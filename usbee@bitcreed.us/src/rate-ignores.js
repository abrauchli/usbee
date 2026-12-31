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

// A USB string descriptor holds at most 126 UTF-16 units; the cap keeps a hostile bus owner from
// bloating the dconf key.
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
 * null unless a `usb_device` or `hub` with 16-bit vendor and product ids; a blank or over-long
 * serial counts as absent. Never throws: this runs inside gnome-shell.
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

export function rateIgnoreKey(device) {
    return rateIgnoreIdentity(device)?.key ?? null;
}

/** A key with a serial names one unit, not every identical device. */
export function rateIgnoreKeyHasSerial(key) {
    return typeof key === 'string' && /^[0-9a-f]{4}:[0-9a-f]{4}:.+/.test(key);
}

/**
 * Drops anything but two strings with a non-empty key, as another process may write the value;
 * rows are copied.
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

export function rateIgnoreKeySet(raw) {
    return new Set(rateIgnoreEntries(raw).map(([key]) => key));
}

/** Idempotent; returns a new array, which the caller writes back to GSettings. */
export function withRateIgnore(entries, key, name) {
    const list = rateIgnoreEntries(entries);
    if (list.some(([listed]) => listed === key))
        return list;
    return [...list, [key, typeof name === 'string' && name !== '' ? name : key]];
}

export function withoutRateIgnore(entries, key) {
    return rateIgnoreEntries(entries).filter(([listed]) => listed !== key);
}

/**
 * Marks copies for one rendering pass; nothing is mutated. Marked even without a data_rate
 * verdict, so the popover switch stays while it is on.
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

/** The one reader of the per-pass marker. */
export function isDataRateIgnored(entry) {
    return entry?.dataRateIgnored === true;
}

export function isRateIgnoredVerdict(entries, family, key) {
    if (family !== 'data_rate' || typeof key !== 'string' || key === '')
        return false;
    return rateIgnoreEntries(entries).some(([listed]) => listed === key);
}
