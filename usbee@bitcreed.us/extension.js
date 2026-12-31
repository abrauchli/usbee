// SPDX-License-Identifier: GPL-3.0-or-later
// The only file that mounts or destroys the indicator.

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
        initIcons(this.path);

        // Store and indicator must exist before client.start(): "appeared" can fire at once and its
        // 'changed' needs a listener.
        this._registry  = new SignalRegistry();
        this._store     = new DeviceStore();
        this._settings  = this.getSettings();
        // This read also arms GSettings change notification for the key.
        this._store.setRateIgnores(rateIgnoreKeySet(
            this._settings.get_value('data-rate-ignores').deepUnpack()));
        this._notifier  = new Notifier(this._settings, this._registry, this);
        this._client    = new DBusClient(this._registry, this._store, this._notifier);
        this._indicator = new USBeeIndicator(this._store, this._registry, this, this._client);

        Main.panel.statusArea.quickSettings.addExternalIndicator(this._indicator);

        const ignoresId = this._settings.connect('changed::data-rate-ignores',
            () => this._scheduleRateIgnoreApply());
        this._registry.addSignal(this._settings, ignoresId);

        this._client.start();
    }

    /**
     * On idle: changed:: fires synchronously for an in-process write, and a repaint there
     * destroys the popover switch still emitting.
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
                this._notifier?.dismissIgnoredRateNotifications();
            }
            return GLib.SOURCE_REMOVE;
        });
        unregister = this._registry.addTimeout(id);
    }

    disable() {
        if (this._registry) {
            this._registry.dispose();
            this._registry = null;
        }
        this._settings = null;
        this._rateIgnoreApplyPending = false;
        if (this._client) {
            this._client.stop();
            this._client = null;
        }
        if (this._notifier) {
            this._notifier.dispose();
            this._notifier = null;
        }
        // Destroying the indicator does not destroy quickSettingsItems on all Shell versions
        // (gjs.guide, Quick Settings).
        if (this._indicator) {
            this._indicator.quickSettingsItems.forEach(item => item.destroy());
            this._indicator.destroy();
            this._indicator = null;
        }
        this._store = null;
    }
}
