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

        // The store and indicator must exist before client.start(): "appeared" can fire at once if
        // the daemon is already on the bus, and its 'changed' needs a listener.
        this._registry  = new SignalRegistry();
        this._store     = new DeviceStore();
        this._settings  = this.getSettings();
        // Seed the ignore list before anything renders; this read also arms GSettings change
        // notification for the key.
        this._store.setRateIgnores(rateIgnoreKeySet(
            this._settings.get_value('data-rate-ignores').deepUnpack()));
        this._notifier  = new Notifier(this._settings, this._registry, this);
        this._client    = new DBusClient(this._registry, this._store, this._notifier);
        this._indicator = new USBeeIndicator(this._store, this._registry, this, this._client);

        // Mount the indicator before starting the watch.
        Main.panel.statusArea.quickSettings.addExternalIndicator(this._indicator);

        const ignoresId = this._settings.connect('changed::data-rate-ignores',
            () => this._scheduleRateIgnoreApply());
        this._registry.addSignal(this._settings, ignoresId);

        this._client.start();
    }

    /**
     * Applied on the next idle, once per burst: GSettings emits changed:: synchronously for an
     * in-process write, and a repaint on that stack would destroy the popover switch that is
     * still emitting.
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
                // A live data_rate notification for a newly ignored device goes away now, as a
                // mute's does.
                this._notifier?.dismissIgnoredRateNotifications();
            }
            return GLib.SOURCE_REMOVE;
        });
        unregister = this._registry.addTimeout(id);
    }

    disable() {
        // Releases every bus watch, signal and timeout in reverse registration order.
        if (this._registry) {
            this._registry.dispose();
            this._registry = null;
        }
        this._settings = null;
        this._rateIgnoreApplyPending = false;
        // Stops a proxy construction still under way from wiring itself up.
        if (this._client) {
            this._client.stop();
            this._client = null;
        }
        // The registry has already disconnected the proxy signals, so no notification can arrive
        // between here and indicator teardown.
        if (this._notifier) {
            this._notifier.dispose();
            this._notifier = null;
        }
        // Destroy quickSettingsItems explicitly: destroying the indicator alone does not cascade to
        // them on all Shell versions (gjs.guide, Quick Settings).
        if (this._indicator) {
            this._indicator.quickSettingsItems.forEach(item => item.destroy());
            this._indicator.destroy();
            this._indicator = null;
        }
        this._store = null;
    }
}
