// SPDX-License-Identifier: GPL-3.0-or-later
// src/wire-unpack.js
//
// The single Devices6 unpack boundary (usbeehive DBUS-V6-CONSUMER-SPEC.md
// section 5). makeProxyWrapper hands every method reply and signal argument
// list through GLib.Variant.deepUnpack(), which stops at a `v`: each value
// of an entry's `sections` dictionary, and each value of a VerdictChanged
// verdict or a DevicesChanged detail, still arrives as a boxed GLib.Variant.
// unpackDict() calls recursiveUnpack() once per value, so no module past
// this boundary ever sees a GLib.Variant.
//
// Absence means unknown. A key that is not in its section, or a section the
// daemon did not publish, stays `undefined` after unpacking. Nothing here
// (and nothing downstream) defaults a wire value to 0, false or '': that
// would turn "the daemon does not know" into a claim.
//
// This module has no imports. recursiveUnpack is a method on the Variant
// instances it receives, so it needs no gi:// module and loads under bare
// gjs, where tests/wire-unpack.test.js drives it with real GLib.Variants.

/**
 * Map an object of boxed values to plain JS values. Each value whose
 * `recursiveUnpack` is a function is unpacked once; any other value is kept
 * as it is.
 *
 * @param {?object} obj  An `a{sv}` as deepUnpack() leaves it.
 * @returns {object}  A new plain object; `{}` for a null, undefined or
 *   non-object argument.
 */
export function unpackDict(obj) {
    const out = {};
    if (obj === null || typeof obj !== 'object')
        return out;
    for (const key of Object.keys(obj)) {
        const value = obj[key];
        out[key] = value !== null && typeof value?.recursiveUnpack === 'function'
            ? value.recursiveUnpack()
            : value;
    }
    return out;
}

/**
 * Turn one `(ssssssa{sv})` entry from ListDevices or GetDevice into a plain
 * store entry. Reads tuple positions 0-6 only and parses no strings.
 *
 * @param {Array} tuple  [id, category, status, headline, subtitle, icon,
 *   sections] as deepUnpack() leaves it.
 * @returns {{id: string, category: string, status: string, headline: string,
 *   subtitle: string, icon: string, sections: object}}
 */
export function unpackDeviceEntry(tuple) {
    const [id, category, status, headline, subtitle, icon, sections] = tuple;
    return {
        id,
        category,
        status,
        headline,
        subtitle,
        icon,
        sections: unpackDict(sections),
    };
}

/**
 * The verdict of one family on a device, if the daemon published one.
 *
 * @param {?object} device  An unpacked store entry.
 * @param {string} family  A verdict family token, like 'data_rate'.
 * @returns {object|undefined}  The matching element of
 *   `device.sections.verdicts`, else undefined.
 */
export function verdictOf(device, family) {
    const verdicts = device?.sections?.verdicts;
    if (!Array.isArray(verdicts))
        return undefined;
    return verdicts.find(v => v !== null && typeof v === 'object'
        && v.family === family);
}

/**
 * Normalize the daemon's `Features` property (`as`, const per daemon
 * lifetime) into the set of feature names optional surfaces are gated on.
 * Absent or unreadable Features means "no optional surface": any non-array
 * value gives an empty set, never an error.
 *
 * @param {*} raw  The property value as read: an array of strings when the
 *   daemon published it, else anything (null, undefined, a wrong type).
 * @returns {Set<string>}  A new Set of every non-empty string element.
 */
export function featureSet(raw) {
    const out = new Set();
    if (!Array.isArray(raw))
        return out;
    for (const name of raw) {
        if (typeof name === 'string' && name !== '')
            out.add(name);
    }
    return out;
}

/**
 * Whether any verdict on the device carries the severity token 'warning'.
 * 'notice', 'info', an unknown token and a missing severity all read false.
 *
 * @param {?object} device  An unpacked store entry.
 * @param {?string} [skipFamily]  When a non-empty string, verdicts of this
 *   family are not considered. device-store.js hasIssue passes 'data_rate'
 *   for a device the user ignores (quick task 261209-l9k); anything else
 *   skips nothing.
 * @returns {boolean}
 */
export function hasWarningVerdict(device, skipFamily = null) {
    const verdicts = device?.sections?.verdicts;
    if (!Array.isArray(verdicts))
        return false;
    const skip = typeof skipFamily === 'string' && skipFamily !== '' ? skipFamily : null;
    return verdicts.some(v => v !== null && typeof v === 'object'
        && v.severity === 'warning' && (skip === null || v.family !== skip));
}

/**
 * Flatten the dictionary sections of a device into dotted key / value
 * pairs, in insertion order. The `verdicts` and `sources` sections are left
 * out (consumer spec section 8, last paragraph), as is any section whose
 * value is not a plain object (an array or a scalar), and any undefined
 * value.
 *
 * @param {?object} sections  An unpacked `sections` object.
 * @returns {Array<[string, *]>}  Pairs like ['identity.vendor', 'Logitech'].
 */
export function flattenSections(sections) {
    const pairs = [];
    if (sections === null || typeof sections !== 'object')
        return pairs;
    for (const section of Object.keys(sections)) {
        if (section === 'verdicts' || section === 'sources')
            continue;
        const dict = sections[section];
        if (dict === null || typeof dict !== 'object' || Array.isArray(dict))
            continue;
        for (const key of Object.keys(dict)) {
            const value = dict[key];
            if (value === undefined)
                continue;
            pairs.push([`${section}.${key}`, value]);
        }
    }
    return pairs;
}
