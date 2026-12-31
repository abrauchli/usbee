// SPDX-License-Identifier: GPL-3.0-or-later
// null means unchanged. Entries are replaced, never mutated: rows are compared by identity.

import {idMoves} from './notify-policy.js';
import {unpackDeviceEntry} from './wire-unpack.js';

const REPLACING_CHANGES = new Set(['raised', 'updated']);

function indexOfId(devices, id) {
    return devices.findIndex(d => d?.id === id);
}

export function applyVerdictTo(devices, id, family, change, verdict) {
    if (!Array.isArray(devices) || typeof family !== 'string')
        return null;
    const replacing = REPLACING_CHANGES.has(change);
    if (!replacing && change !== 'cleared')
        return null;
    if (replacing && (verdict === null || typeof verdict !== 'object'))
        return null;
    const index = indexOfId(devices, id);
    if (index < 0)
        return null;

    const device = devices[index];
    const sections = device.sections ?? {};
    const current = Array.isArray(sections.verdicts) ? sections.verdicts : [];
    const isFamily = v => v !== null && typeof v === 'object' && v.family === family;

    let next;
    if (replacing) {
        const stored = verdict.family === family ? verdict : {...verdict, family};
        const at = current.findIndex(isFamily);
        next = current.filter(v => !isFamily(v));
        next.splice(at < 0 ? next.length : at, 0, stored);
    } else {
        if (!current.some(isFamily))
            return null;
        next = current.filter(v => !isFamily(v));
    }

    const newSections = {...sections};
    if (next.length > 0)
        newSections.verdicts = next;
    else
        delete newSections.verdicts;

    const out = devices.slice();
    out[index] = {...device, sections: newSections};
    return out;
}

/** Decided together so a chain or swap lands whole; a move onto a taken id is dropped. */
export function moveIdsIn(devices, previousIds, ids) {
    if (!Array.isArray(devices))
        return null;
    const moves = idMoves(previousIds, ids);

    // One at a time: each dropped move may block another.
    const moving = new Set(devices.map(d => d?.id).filter(id => moves.has(id)));
    for (let blocked = true; blocked;) {
        blocked = false;
        const fixed = new Set(devices.map(d => d?.id).filter(id => !moving.has(id)));
        const claimed = new Set();
        for (const d of devices) {
            if (!moving.has(d?.id)) continue;
            const to = moves.get(d.id);
            if (fixed.has(to) || claimed.has(to)) {
                moving.delete(d.id);
                blocked = true;
                break;
            }
            claimed.add(to);
        }
    }
    if (moving.size === 0)
        return null;

    return devices.map(d => (moving.has(d?.id)
        ? {...d, id: moves.get(d.id), sections: {...(d.sections ?? {})}}
        : d));
}

export function replaceDeviceIn(devices, raw) {
    if (!Array.isArray(devices) || !Array.isArray(raw))
        return null;
    const entry = unpackDeviceEntry(raw);
    const index = indexOfId(devices, entry.id);
    if (index < 0)
        return null;
    const out = devices.slice();
    out[index] = entry;
    return out;
}
