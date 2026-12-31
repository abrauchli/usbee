// SPDX-License-Identifier: GPL-3.0-or-later
// deepUnpack() stops at a `v`; unpack here so no later module sees a GLib.Variant. Absent stays
// `undefined`. Zero imports.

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

export function verdictOf(device, family) {
    const verdicts = device?.sections?.verdicts;
    if (!Array.isArray(verdicts))
        return undefined;
    return verdicts.find(v => v !== null && typeof v === 'object'
        && v.family === family);
}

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

export function hasWarningVerdict(device, skipFamily = null) {
    const verdicts = device?.sections?.verdicts;
    if (!Array.isArray(verdicts))
        return false;
    const skip = typeof skipFamily === 'string' && skipFamily !== '' ? skipFamily : null;
    return verdicts.some(v => v !== null && typeof v === 'object'
        && v.severity === 'warning' && (skip === null || v.family !== skip));
}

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
