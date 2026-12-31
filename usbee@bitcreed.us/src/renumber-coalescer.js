// SPDX-License-Identifier: GPL-3.0-or-later
// usbeehive sends no `reconnected` for `drm:` or `tb:` ids, so remove and add are held and paired
// by identity. Zero imports.

export class RenumberCoalescer {
    constructor({holdMs, schedule, onToast, onMove}) {
        this._holdMs = holdMs;
        this._schedule = schedule;
        this._onToast = onToast;
        this._onMove = onMove;
        // Identical monitors share a key.
        this._held = new Map();
    }

    /** A null key toasts at once. */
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

    clear() {
        for (const queue of this._held.values()) {
            for (const record of queue)
                record.cancel();
        }
        this._held.clear();
    }
}
