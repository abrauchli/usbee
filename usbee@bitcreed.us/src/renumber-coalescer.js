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
        // kind + NUL + key -> {event, cancel}. At most one per kind and key.
        this._held = new Map();
    }

    /**
     * Offer one notable `added` or `removed` event.
     *
     * A null key toasts at once. An opposite event held under the same key
     * is a renumber: its timer is cancelled, neither toast is raised, and
     * per-id state moves from the removed id to the added id (unless they
     * are equal). An event of the same kind already held under the key is
     * flushed first, so two unplugs stay two toasts. Otherwise the event is
     * held until its timer expires and then toasted unchanged.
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
        const counterpart = this._held.get(otherSlot);
        if (counterpart) {
            counterpart.cancel();
            this._held.delete(otherSlot);
            const removed = kind === 'removed' ? event : counterpart.event;
            const added = kind === 'added' ? event : counterpart.event;
            if (removed.rootId !== added.rootId)
                this._onMove(removed.rootId, added.rootId);
            return;
        }

        const slot = kind + '\u0000' + key;
        const older = this._held.get(slot);
        if (older) {
            older.cancel();
            this._held.delete(slot);
            this._onToast(kind, older.event.pairs, older.event.info);
        }

        const record = {event, cancel: null};
        record.cancel = this._schedule(this._holdMs, () => {
            if (this._held.get(slot) === record) this._held.delete(slot);
            this._onToast(kind, event.pairs, event.info);
        });
        this._held.set(slot, record);
    }

    /**
     * Cancel every timer and drop every held event without a toast (the
     * daemon vanished: whatever it was about to say is stale).
     */
    clear() {
        for (const record of this._held.values())
            record.cancel();
        this._held.clear();
    }
}
