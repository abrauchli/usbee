// SPDX-License-Identifier: GPL-3.0-or-later
// src/signal-registry.js
//
// Tracks every signal connection, name-watch, and timeout source created
// during enable() so disable() can release them in reverse order.
//
// Each `add*` call returns a token (the id) for documentation only — the
// caller does not need to retain it; dispose() handles cleanup.
//
// Per CONTEXT.md D-14: this is the single source of truth for lifecycle
// hygiene. Every connect/connectSignal/bus_watch_name/timeout_add site
// MUST register a dispose-fn here.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export class SignalRegistry {
    constructor() {
        this._entries = [];
        this._disposed = false;
    }

    addSignal(target, id) {
        if (this._disposed) throw new Error('SignalRegistry.addSignal after dispose');
        this._entries.push({
            dispose: () => target.disconnect(id),
        });
        return id;
    }

    addProxySignal(proxy, id) {
        if (this._disposed) throw new Error('SignalRegistry.addProxySignal after dispose');
        this._entries.push({
            dispose: () => proxy.disconnectSignal(id),
        });
        return id;
    }

    addBusWatch(watchId) {
        if (this._disposed) throw new Error('SignalRegistry.addBusWatch after dispose');
        this._entries.push({
            dispose: () => Gio.bus_unwatch_name(watchId),
        });
        return watchId;
    }

    /**
     * Call the returned handle once the source has fired, or dispose() removes a stale id and
     * logs a GLib-CRITICAL.
     */
    addTimeout(sourceId) {
        if (this._disposed) throw new Error('SignalRegistry.addTimeout after dispose');
        const entry = {
            dispose: () => GLib.Source.remove(sourceId),
        };
        this._entries.push(entry);
        return () => {
            const i = this._entries.indexOf(entry);
            if (i >= 0) this._entries.splice(i, 1);
        };
    }

    /** Releases in reverse registration order; safe to call more than once. */
    dispose() {
        if (this._disposed) return;
        this._disposed = true;
        for (let i = this._entries.length - 1; i >= 0; i--)
            this._entries[i].dispose();

        this._entries = [];
    }
}
