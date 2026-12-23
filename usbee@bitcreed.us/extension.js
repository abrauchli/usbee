// SPDX-License-Identifier: GPL-3.0-or-later
// extension.js
//
// Lifecycle owner. The ONLY file that mounts / destroys the indicator
// (D-16). enable() constructs SignalRegistry → DeviceStore → Indicator →
// DBusClient in that order, mounts the indicator, then starts the bus
// watch. disable() calls SignalRegistry.dispose() (single-call teardown,
// D-14) and destroys the indicator.
//
// It is also the one owner of the data-rate-ignores → DeviceStore link
// (quick task 261209-l9k D-04): it seeds the store at enable and re-applies
// the key, in a coalesced idle, whenever it changes.

import GLib from 'gi://GLib';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {DBusClient}       from './src/dbus-client.js';
import {DeviceStore}      from './src/device-store.js';
import {initIcons}        from './src/device-icon.js';
import {Notifier}         from './src/notifier.js';
import {rateIgnoreKeySet} from './src/rate-ignores.js';
import {USBeeIndicator}   from './src/tile.js';
import {SignalRegistry}   from './src/signal-registry.js';

export default class USBeeExtension extends Extension {
    enable() {
        // Register bundled icon paths before any popover renders.
        initIcons(this.path);

        // Construction order matters — RESEARCH §Pitfall D.
        // bus_watch_name "appeared" may fire before client.start() returns
        // if the daemon is already on the bus; the store and indicator must
        // exist by then so the resulting 'changed' signal has a listener.
        this._registry  = new SignalRegistry();
        this._store     = new DeviceStore();
        this._settings  = this.getSettings();
        // Seed the ignore list before anything renders. This read also arms
        // GSettings change notification for the key.
        this._store.setRateIgnores(rateIgnoreKeySet(
            this._settings.get_value('data-rate-ignores').deepUnpack()));
        this._notifier  = new Notifier(this._settings, this._registry, this); // NEW — between Store and Client per RESEARCH §Pattern 1
        this._client    = new DBusClient(this._registry, this._store, this._notifier);
        this._indicator = new USBeeIndicator(this._store, this._registry, this, this._client); // dbusClient threaded through for 'daemon-too-old'

        // Mount the indicator BEFORE starting the watch. D-16: only here.
        Main.panel.statusArea.quickSettings.addExternalIndicator(this._indicator);

        const ignoresId = this._settings.connect('changed::data-rate-ignores',
            () => this._scheduleRateIgnoreApply());
        this._registry.addSignal(this._settings, ignoresId);

        this._client.start();
    }

    /**
     * Apply data-rate-ignores to the store on the next idle, at most once per
     * burst of changes.
     *
     * The idle is required (261209-l9k D-04): the popover's switch writes the
     * key inside its own toggled / activate emission, and GSettings emits
     * changed:: synchronously for an in-process write. Applying it on the
     * same stack would let the in-place repaint destroy that switch
     * mid-emission (the "instance is invalid" class quick task 260915-unh
     * fixed). The source is registered with the SignalRegistry so disable()
     * removes it while pending, and the callback unregisters it before
     * running, the dbus-client.js _schedule pattern.
     */
    _scheduleRateIgnoreApply() {
        if (this._rateIgnoreApplyPending)
            return;
        this._rateIgnoreApplyPending = true;
        let unregister = null;
        const id = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._rateIgnoreApplyPending = false;
            unregister?.();
            if (this._settings) {
                this._store?.setRateIgnores(rateIgnoreKeySet(
                    this._settings.get_value('data-rate-ignores').deepUnpack()));
                // A live data_rate notification for a newly ignored device
                // goes away now, as a mute's does (D-07).
                this._notifier?.dismissIgnoredRateNotifications();
            }
            return GLib.SOURCE_REMOVE;
        });
        unregister = this._registry.addTimeout(id);
    }

    disable() {
        // Single-call teardown — D-14.
        // SignalRegistry releases every bus-watch, proxy signal, GObject
        // signal, and timeout source in reverse registration order.
        if (this._registry) {
            this._registry.dispose();
            this._registry = null;
        }
        // The registry removed a pending ignore-apply idle and the
        // changed::data-rate-ignores handler above.
        this._settings = null;
        this._rateIgnoreApplyPending = false;
        // Stops a proxy construction still under way from wiring itself up.
        if (this._client) {
            this._client.stop();
            this._client = null;
        }
        // Phase 2: destroy live MessageTray notifications + the Source
        // before tearing down the indicator. The registry has already
        // disconnected the Capability* proxy subscriptions above, so no
        // new events can arrive between here and indicator teardown.
        if (this._notifier) {
            this._notifier.dispose();
            this._notifier = null;
        }
        // D-16: only here we destroy the indicator.
        // quickSettingsItems are destroyed explicitly — destroying the
        // indicator alone does NOT cascade-destroy items on all Shell
        // versions (documented pattern from gjs.guide Quick Settings).
        if (this._indicator) {
            this._indicator.quickSettingsItems.forEach(item => item.destroy());
            this._indicator.destroy();
            this._indicator = null;
        }
        this._store = null;
    }
}
