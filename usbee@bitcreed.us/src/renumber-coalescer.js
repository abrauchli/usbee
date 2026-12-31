// SPDX-License-Identifier: GPL-3.0-or-later
// src/renumber-coalescer.js
//
// Hold-and-pair for renumbered display and Thunderbolt entries (KIND-02,
// D-15 to D-17). usbeehive never sends `reconnected` for `drm:` or `tb:`
// groups, so a dock re-enumeration arrives as a `removed` plus an `added`
// under new ids. Their toasts are held for a short window; an opposite event
// with the same identity key inside it drops both toasts and moves per-id
// state instead. A held toast with no counterpart fires unchanged when the
// window expires. USB entries never come here: the daemon pairs them (D-17).
//
// THIS MODULE MUST HAVE ZERO IMPORTS: no gi://, no gettext. The clock is
// injected through `schedule`, so tests/renumber-coalescer.test.js runs it
// under bare gjs with a fake one.

/** A held event: `pairs` are (id, headline), root first; `info` is the root's classification. */

export class RenumberCoalescer {
    /**
     * `schedule(ms, fn)` returns a cancel function; `onMove` moves per-id state from the
     * removed root id to the added one.
     */
    constructor({holdMs, schedule, onToast, onMove}) {
        this._holdMs = holdMs;
        this._schedule = schedule;
        this._onToast = onToast;
        this._onMove = onMove;
        // kind + NUL + key -> held events, oldest first: identical monitors share a key.
        this._held = new Map();
    }

    /**
     * A null key toasts at once. An opposite event held under the same key is a renumber: the
     * oldest is cancelled with no toast and per-id state moves. Otherwise it is toasted when
     * its timer expires.
     */
    offer(kind, key, event) {
        if (key === null || key === undefined) {
            this._onToast(kind, event.pairs, event.info);
            return;
        }
        const other = kind === 'added' ? 'removed' : 'added';
        const otherSlot = other + '\u0000' + key;
        const counterparts = this._held.get(otherSlot);
        if (counterparts) {
            const counterpart = counterparts.shift();
            if (counterparts.length === 0) this._held.delete(otherSlot);
            counterpart.cancel();
            const removed = kind === 'removed' ? event : counterpart.event;
            const added = kind === 'added' ? event : counterpart.event;
            if (removed.rootId !== added.rootId)
                this._onMove(removed.rootId, added.rootId);
            return;
        }

        const slot = kind + '\u0000' + key;
        const record = {event, cancel: null};
        record.cancel = this._schedule(this._holdMs, () => {
            this._drop(slot, record);
            this._onToast(kind, event.pairs, event.info);
        });
        const queue = this._held.get(slot);
        if (queue) queue.push(record);
        else this._held.set(slot, [record]);
    }

    _drop(slot, record) {
        const queue = this._held.get(slot);
        if (!queue) return;
        const index = queue.indexOf(record);
        if (index !== -1) queue.splice(index, 1);
        if (queue.length === 0) this._held.delete(slot);
    }

    /** Drops held events without a toast: the daemon vanished, so they are stale. */
    clear() {
        for (const queue of this._held.values()) {
            for (const record of queue)
                record.cancel();
        }
        this._held.clear();
    }
}
