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
// only the zero-import wire-unpack.js, so tests/store-mutations.test.js runs
// it for real.

import {unpackDeviceEntry} from './wire-unpack.js';

// VerdictChanged `change` tokens (design spec table 4.44). Any other token,
// `unknown` included, is ignored.
const REPLACING_CHANGES = new Set(['raised', 'updated']);

function indexOfId(devices, id) {
    return devices.findIndex(d => d?.id === id);
}

/**
 * Apply one VerdictChanged to the device list in place of a refetch
 * (consumer spec section 2 item 5): `raised` and `updated` replace the
 * family's verdict, `cleared` removes it.
 *
 * @param {object[]} devices  Current store entries.
 * @param {string} id  Entry id from the signal.
 * @param {string} family  Verdict family token.
 * @param {string} change  'raised' | 'updated' | 'cleared'; others ignored.
 * @param {object} verdict  The unpacked verdict envelope.
 * @returns {?object[]}  The new list, or null when nothing changed (unknown
 *   id, unknown change token, a cleared family that was not there, or a
 *   non-object verdict on raised / updated).
 */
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
 * Rename entries after a DevicesChanged `reconnected` event: the location
 * kept its name but, for example, came back on a new bus number. For each
 * index where both ids are strings and differ, the entry with the previous
 * id takes the new id, unless that id stays taken.
 *
 * The moves are decided together against the original list, not one after
 * another, so a chain (A→B, B→C) or a swap (A↔B) in one event lands whole —
 * the same rule Notifier.onDevicesReconnected and withMovedVerdictMuteIds
 * apply, so the three per-id stores agree. The first move of an id wins. A
 * move whose target is held by an entry that is not moving, or claimed by
 * an earlier move, is dropped, and its entry keeps its id (which can in turn
 * block a move onto it).
 *
 * @param {object[]} devices  Current store entries.
 * @param {string[]} previousIds  detail.previous_ids.
 * @param {string[]} ids  Member ids, parallel to previousIds.
 * @returns {?object[]}  The new list, or null when nothing was renamed.
 */
export function moveIdsIn(devices, previousIds, ids) {
    if (!Array.isArray(devices) || !Array.isArray(previousIds) || !Array.isArray(ids))
        return null;
    const moves = new Map();
    const n = Math.min(previousIds.length, ids.length);
    for (let i = 0; i < n; i++) {
        const from = previousIds[i];
        const to = ids[i];
        if (typeof from !== 'string' || typeof to !== 'string' || from === to)
            continue;
        if (!moves.has(from)) moves.set(from, to);
    }

    // Settle which entries really move: drop one blocked move at a time
    // until none is blocked, since each drop turns its entry into a fixed
    // id that may block another move.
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

/**
 * Replace one entry with a fresh GetDevice reply. An id the list does not
 * hold is left alone: the next ListDevices snapshot adds it.
 *
 * @param {object[]} devices  Current store entries.
 * @param {Array} raw  A `(ssssssa{sv})` tuple as deepUnpack() leaves it.
 * @returns {?object[]}  The new list, or null when the id is not stored.
 */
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
