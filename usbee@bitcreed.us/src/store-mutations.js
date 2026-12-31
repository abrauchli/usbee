// SPDX-License-Identifier: GPL-3.0-or-later
// src/store-mutations.js
//
// Pure list operations behind DeviceStore.applyVerdict, moveIds and
// replaceDevice. Each takes the current device list and returns a NEW list,
// or null when nothing changed, so the store emits 'changed' only for a real
// change. A changed entry is a new object with a new `sections` object; the
// old entry is never mutated, so a consumer can detect a changed row by
// object identity (Plan 05-06).
//
// Why a separate module: device-store.js imports gnome-shell's extension
// resource for gettext and cannot load under bare gjs. This module imports
// only the zero-import notify-policy.js and wire-unpack.js, so
// tests/store-mutations.test.js runs it for real.

import {idMoves} from './notify-policy.js';
import {unpackDeviceEntry} from './wire-unpack.js';

// VerdictChanged `change` tokens (design spec table 4.44). Any other token,
// `unknown` included, is ignored.
const REPLACING_CHANGES = new Set(['raised', 'updated']);

function indexOfId(devices, id) {
    return devices.findIndex(d => d?.id === id);
}

/** Returns null when nothing changed. */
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
        // Keep the family's position; everything before its first index is
        // another family, so the filtered list has the same prefix.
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

/**
 * The moves are decided together against the original list, so a chain or swap lands whole; a
 * move onto a taken id is dropped. Returns null when nothing was renamed.
 */
export function moveIdsIn(devices, previousIds, ids) {
    if (!Array.isArray(devices))
        return null;
    const moves = idMoves(previousIds, ids);

    // Drop one blocked move at a time: each drop turns its entry into a fixed id that may block
    // another.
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

/** An id not held returns null: the next snapshot adds it. */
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
