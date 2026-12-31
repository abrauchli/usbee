// SPDX-License-Identifier: GPL-3.0-or-later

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

    /** Call the handle once the source fired, or dispose() removes a stale id (GLib-CRITICAL). */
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

    dispose() {
        if (this._disposed) return;
        this._disposed = true;
        for (let i = this._entries.length - 1; i >= 0; i--)
            this._entries[i].dispose();

        this._entries = [];
    }
}
