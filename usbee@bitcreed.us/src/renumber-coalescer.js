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

/**
 * @typedef {object} HeldEvent
 * @property {string} rootId
 * @property {Array<[string, string]>} pairs  (id, headline), root first.
 * @property {*} info  The root's classification for the notifier.
 */

export class RenumberCoalescer {
    /**
     * @param {object} options
     * @param {number} options.holdMs  How long an event is held.
     * @param {function(number, function()): function()} options.schedule
     *   Runs the callback after the given milliseconds; returns a function
     *   that cancels it.
     * @param {function(string, Array, *)} options.onToast  Raises the toast
     *   for (kind, pairs, info).
     * @param {function(string, string)} options.onMove  Moves per-id state
     *   from the removed root id to the added root id.
     */
    constructor({holdMs, schedule, onToast, onMove}) {
        this._holdMs = holdMs;
        this._schedule = schedule;
        this._onToast = onToast;
        this._onMove = onMove;
        // kind + NUL + key -> [{event, cancel}], oldest first. Two identical
        // monitors share a key (D-16), so one slot can hold several events.
        this._held = new Map();
    }

    /**
     * Offer one notable `added` or `removed` event.
     *
     * A null key toasts at once. An opposite event held under the same key
     * is a renumber: the oldest such event is taken, its timer is cancelled,
     * neither toast is raised, and per-id state moves from the removed id to
     * the added id (unless they are equal). Otherwise the event joins its
     * slot's queue and is toasted unchanged when its own timer expires, so
     * two unplugs stay two toasts while two identical monitors renumbered
     * together pair off one by one (WR-01).
     *
     * @param {'added'|'removed'} kind
     * @param {?string} key  From identityKey().
     * @param {HeldEvent} event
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

    // Remove one record from its slot's queue, and the slot once empty.
    _drop(slot, record) {
        const queue = this._held.get(slot);
        if (!queue) return;
        const index = queue.indexOf(record);
        if (index !== -1) queue.splice(index, 1);
        if (queue.length === 0) this._held.delete(slot);
    }

    /**
     * Cancel every timer and drop every held event without a toast (the
     * daemon vanished: whatever it was about to say is stale).
     */
    clear() {
        for (const queue of this._held.values()) {
            for (const record of queue)
                record.cancel();
        }
        this._held.clear();
    }
}
