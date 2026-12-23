// SPDX-License-Identifier: GPL-3.0-or-later
// tests/shell-fakes/messageTray.js
//
// Test-only stand-in for resource:///org/gnome/shell/ui/messageTray.js: the
// parts src/notifier.js uses, nothing more. tests/shell-stub.js points the
// copied module here. No GObject and no St, so it loads under bare gjs.
//
// Kept from the Shell because notifier.js depends on it: 'destroy' is emitted
// once per object, and a source destroys itself with its last notification.

export const Urgency = Object.freeze({LOW: 0, NORMAL: 1, HIGH: 2, CRITICAL: 3});

export const NotificationDestroyedReason = Object.freeze({
    EXPIRED: 1,
    DISMISSED: 2,
    SOURCE_CLOSED: 3,
    REPLACED: 4,
});

class Destroyable {
    constructor(params) {
        Object.assign(this, params);
        this.destroyed = false;
        this.destroyReason = null;
        this._destroyHandlers = [];
    }

    connect(signal, handler) {
        if (signal !== 'destroy')
            throw new Error(`the fake has no signal '${signal}'`);
        this._destroyHandlers.push(handler);
        return this._destroyHandlers.length;
    }

    _emitDestroy(reason) {
        this.destroyed = true;
        this.destroyReason = reason;
        for (const handler of this._destroyHandlers)
            handler(this, reason);
    }
}

export class Notification extends Destroyable {
    constructor(params) {
        super(params);
        // {label, callback}, in the order addAction() was called.
        this.actions = [];
    }

    addAction(label, callback) {
        this.actions.push({label, callback});
    }

    destroy(reason = NotificationDestroyedReason.DISMISSED) {
        if (!this.destroyed)
            this._emitDestroy(reason);
    }
}

export class Source extends Destroyable {
    constructor(params) {
        super(params);
        // The live ones, as in the Shell.
        this.notifications = [];
        // Every one ever added. Fake only.
        this.added = [];
    }

    addNotification(notification) {
        this.notifications.push(notification);
        this.added.push(notification);
        notification.connect('destroy', (_n, reason) => {
            this.notifications = this.notifications.filter(n => n !== notification);
            if (this.notifications.length === 0)
                this.destroy(reason);
        });
    }

    destroy(reason = NotificationDestroyedReason.SOURCE_CLOSED) {
        if (this.destroyed)
            return;
        // Set first: destroying the last notification comes back here.
        this.destroyed = true;
        for (const notification of this.notifications.slice())
            notification.destroy(reason);
        this._emitDestroy(reason);
    }
}
