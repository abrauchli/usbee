// SPDX-License-Identifier: GPL-3.0-or-later
// Zero imports (prefs loads it). The key is USB identity, not the entry id: `vvvv:pppp[:serial]`.
// The `dataRateIgnored` marker goes only on per-pass copies, never on the stored list.

// A USB serial has at most 126 UTF-16 units; the cap guards dconf against a hostile bus owner.
const SERIAL_MAX_LENGTH = 255;

const KEYED_CATEGORIES = Object.freeze(new Set(['usb_device', 'hub']));

function hex16(value) {
    if (!Number.isInteger(value) || value < 0 || value > 0xffff)
        return null;
    return value.toString(16).padStart(4, '0');
}

/** Never throws: this runs inside gnome-shell. */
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

export function rateIgnoreKeyHasSerial(key) {
    return typeof key === 'string' && /^[0-9a-f]{4}:[0-9a-f]{4}:.+/.test(key);
}

/** Another process may write the value. */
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

export function withRateIgnore(entries, key, name) {
    const list = rateIgnoreEntries(entries);
    if (list.some(([listed]) => listed === key))
        return list;
    return [...list, [key, typeof name === 'string' && name !== '' ? name : key]];
}

export function withoutRateIgnore(entries, key) {
    return rateIgnoreEntries(entries).filter(([listed]) => listed !== key);
}

/** Marked without a verdict too, so the popover switch stays while on. */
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

export function isDataRateIgnored(entry) {
    return entry?.dataRateIgnored === true;
}

export function isRateIgnoredVerdict(entries, family, key) {
    if (family !== 'data_rate' || typeof key !== 'string' || key === '')
        return false;
    return rateIgnoreEntries(entries).some(([listed]) => listed === key);
}
