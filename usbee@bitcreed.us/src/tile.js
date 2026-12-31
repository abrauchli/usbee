// SPDX-License-Identifier: GPL-3.0-or-later
// src/tile.js
//
// USBeeToggle (QuickMenuToggle subclass) + USBeeIndicator (SystemIndicator).
// The toggle binds its two-line title/subtitle to store.tileText via store
// 'changed' (TILE-04 / LIVE-03), rebuilds the popover lazily on
// 'open-state-changed' (D-11, Pattern 2), and repaints an open device list
// in place on every later store change (Plan 05-06).
//
// Per D-16: this file does NOT mount the indicator on the panel —
// extension.js owns the addExternal* / destroy lifecycle.

import GObject from 'gi://GObject';
import St from 'gi://St';

import {ensureActorVisibleInScrollView}
    from 'resource:///org/gnome/shell/misc/animationUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as QuickSettings from 'resource:///org/gnome/shell/ui/quickSettings.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {buildOptionsSection, populateDeviceRows, populateEmptyState,
    populateLoadingState, populateNotInstalledState, populateOutOfDateState,
    populateServiceNotSetUpState, populateTooNewState,
    updateDeviceRowsInPlace} from './popover.js';
import {InstallState, probeInstallState, refreshInstallStateAsync}
    from './service-probe.js';
import {batteryPortIds} from './charging-policy.js';
import {DaemonState, showsOptionsSubmenu} from './daemon-status.js';
import {popoverHeaderText} from './device-store.js';

const USBeeToggle = GObject.registerClass(
class USBeeToggle extends QuickSettings.QuickMenuToggle {
    constructor(store, registry, extension, dbusClient) {
        const initial = store.tileText;
        super({
            title:    initial.title,
            subtitle: initial.subtitle,
            iconName: 'drive-harddisk-usb-symbolic',
            toggleMode: false,
        });
        this._store = store;
        this._extension = extension;
        this._dbusClient = dbusClient;
        this._prefsItem = null;
        this._optionsItem = null;
        this._prefsSeparator = null;
        // Latch for the one-shot loading-to-loaded repaint in the store 'changed' handler.
        this._renderedLoading = false;

        this.menu.setHeader('drive-harddisk-usb-symbolic', _('USB devices'), '');

        // Scrollable so a long list never pushes Preferences off screen; _usbeeScrollTo below
        // brings a focused row into view.
        this._rowsSection = new PopupMenu.PopupMenuSection();
        this._rowsSection.actor.add_style_class_name('usbee-device-section');

        // _getTopMenu() can stop at this PopupMenuSection, which lacks _setOpenedSubMenu, so every
        // row open would throw. Installed on both hosts it can stop at.
        const setOpenedSubMenuShim = function (submenu) {
            if (this._openedSubMenu && this._openedSubMenu !== submenu)
                this._openedSubMenu.close(true);
            this._openedSubMenu = submenu;
        };
        this._rowsSection._setOpenedSubMenu = setOpenedSubMenuShim;
        this.menu._setOpenedSubMenu        = setOpenedSubMenuShim;

        // Only the shim above writes _openedSubMenu, so USBee must forget a submenu before
        // destroying it, or the next row opened calls close() on a finalized one.
        const forgetSubMenuShim = (submenu) => {
            for (const host of [this._rowsSection, this.menu]) {
                if (host && host._openedSubMenu === submenu)
                    host._openedSubMenu = null;
            }
        };
        this._rowsSection._usbeeForgetSubMenu = forgetSubMenuShim;
        this._rowsScroll = new St.ScrollView({
            style_class: 'usbee-popover-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            overlay_scrollbars: true,
            enable_mouse_scrolling: true,
        });
        this._rowsScroll.set_child(this._rowsSection.actor);
        this.menu.box.add_child(this._rowsScroll);
        // popover.js calls this when the keyboard focus reaches a row or its
        // ignore switch.
        this._rowsSection._usbeeScrollTo = item =>
            ensureActorVisibleInScrollView(this._rowsScroll, item);

        // Shared by the whole popover: getSettings() reads the schema from disk on every call.
        this._settings = extension.getSettings();

        // `checked` only mirrors daemonRunning; with toggleMode false a click opens the menu
        // instead.
        const changedId = store.connect('changed', () => {
            const txt = store.tileText;
            this.title    = txt.title;
            // No verdict color on the subtitle: the checked tile draws it on the accent fill, where
            // any color fails contrast.
            this.subtitle = txt.subtitle;
            this.checked  = this._store.daemonRunning;
            this._syncOptionsVisibility();
            // A popover open across the first snapshot would keep Loading…, and 'ready' fires too
            // early to help. Latched to once: rebuilding on every change would collapse open
            // submenus.
            if (this.menu.isOpen && this._renderedLoading
                && !this._store.awaitingFirstSnapshot) {
                this._rebuildPopover();
                return;
            }
            // Other store changes repaint an open list in place, so open panels stay open;
            // non-RUNNING states repaint through 'ready', 'lost' and 'daemon-too-old'.
            if (this.menu.isOpen && !this._renderedLoading
                && this._store.daemonState === DaemonState.RUNNING
                && this._store.awaitingFirstSnapshot !== true) {
                const result = updateDeviceRowsInPlace(
                    this._rowsSection, this._store, this._settings);
                // null: nothing was repainted, so the header stays as it is.
                if (result)
                    this._setHeader(result.count, result.issues, result.usbOnly);
            }
        });
        registry.addSignal(store, changedId);

        // Pure repaint triggers for an open popover: the store already holds the daemon state. A
        // closed one rebuilds on its next open.
        if (dbusClient) {
            const tooOldId = dbusClient.connect('daemon-too-old', () => {
                if (this.menu.isOpen)
                    this._rebuildPopover();
            });
            registry.addSignal(dbusClient, tooOldId);

            const readyId = dbusClient.connect('ready', () => {
                if (this.menu.isOpen)
                    this._rebuildPopover();
            });
            registry.addSignal(dbusClient, readyId);

            const lostId = dbusClient.connect('lost', () => {
                if (this.menu.isOpen)
                    this._rebuildPopover();
            });
            registry.addSignal(dbusClient, lostId);
        }

        const openId = this.menu.connect(
            'open-state-changed', (_menu, open) => {
                if (!open) return;
                this._rebuildPopover();
                // Battery figures change without a signal, so refetch those ports on open; the
                // store's 'changed' repaints them. No polling.
                const refreshBattery = () => this._dbusClient?.refreshEntries(
                    batteryPortIds(this._store.devices, this._store.hasFeature('battery')));
                refreshBattery();
                // A transiently failed Features read left the optional UI off; retry, then fetch
                // any battery ports it enables.
                this._dbusClient?.refreshFeatures(refreshBattery);
            });
        registry.addSignal(this.menu, openId);

        // In case 'changed' fired before the connect, e.g. "appeared" ran synchronously.
        const initTxt = store.tileText;
        this.title    = initTxt.title;
        this.subtitle = initTxt.subtitle;
        this.checked  = store.daemonRunning;

        // Added before buildPrefsRow(), giving the order devices, Options, Preferences….
        this._optionsItem = buildOptionsSection(this._settings, registry);
        this.menu.addMenuItem(this._optionsItem);
        this._syncOptionsVisibility();

        // Updated in place so a filter change does not collapse open details; the header is
        // rewritten from the returned counts. A closed popover repopulates on open anyway.
        for (const key of ['hide-empty-ports', 'hide-builtin-devices',
            'show-hubs', 'show-technical-details']) {
            const filterId = this._settings.connect(`changed::${key}`, () => {
                if (!this.menu.isOpen) return;
                // Nothing to filter during Loading…. daemonState is already RUNNING then, hence
                // this separate test.
                if (this._store.awaitingFirstSnapshot === true) return;
                // Other states render one non-expandable item, so a full rebuild costs nothing.
                if (this._store.daemonState !== DaemonState.RUNNING) {
                    this._rebuildPopover();
                    return;
                }
                const result = updateDeviceRowsInPlace(
                    this._rowsSection, this._store, this._settings);
                // null: no device rows on screen, so leave the header alone.
                if (result)
                    this._setHeader(result.count, result.issues, result.usbOnly);
            });
            registry.addSignal(this._settings, filterId);
        }

        // The row is destroyed and recreated on lock-screen changes, not hidden: EGO reviewers flag
        // invisible-but-present items.
        const buildPrefsRow = () => {
            if (!Main.sessionMode.allowSettings) return;
            this._prefsSeparator = new PopupMenu.PopupSeparatorMenuItem();
            this._prefsItem = new PopupMenu.PopupMenuItem(_('Preferences…'));
            this._prefsItem.connect('activate', () => this._extension.openPreferences());
            this.menu.addMenuItem(this._prefsSeparator);
            this.menu.addMenuItem(this._prefsItem);
        };

        const destroyPrefsRow = () => {
            if (this._prefsItem)      { this._prefsItem.destroy();      this._prefsItem = null; }
            if (this._prefsSeparator) { this._prefsSeparator.destroy(); this._prefsSeparator = null; }
        };

        buildPrefsRow();

        // Main.sessionMode outlives enable/disable, so the SignalRegistry must disconnect this.
        const smId = Main.sessionMode.connect('updated', () => {
            if (Main.sessionMode.allowSettings) {
                if (!this._prefsItem) buildPrefsRow();
            } else {
                destroyPrefsRow();
            }
        });
        registry.addSignal(Main.sessionMode, smId);
    }

    /**
     * Hidden, not destroyed: each build registers handlers that only disable() releases. An
     * open submenu is closed first, as its body is a separate actor that would stay on screen.
     */
    _syncOptionsVisibility() {
        const item = this._optionsItem;
        if (!item) return;
        const show = showsOptionsSubmenu(this._store.daemonState);
        if (item.visible === show) return;
        if (!show)
            item.menu.close(false);
        item.visible = show;
    }

    _rebuildPopover() {
        // Routes on the store's DaemonState, as the tile does, so they cannot disagree. STOPPED and
        // unknown states split by probeInstallState().
        let n = -1;
        let issues = 0;
        let usbOnly = true;
        // Assigned from the same condition as the routing switch, so the latch cannot drift from
        // what was rendered.
        let renderedLoading = false;
        switch (this._store.daemonState) {
        case DaemonState.OUT_OF_DATE:
            populateOutOfDateState(this._rowsSection, this._store.daemonVersion);
            break;
        case DaemonState.TOO_NEW:
            populateTooNewState(this._rowsSection, this._extension.metadata.url);
            break;
        case DaemonState.RUNNING: {
            // `n` stays -1, so the header shows the count-free title rather than a measured zero.
            if (this._store.awaitingFirstSnapshot) {
                populateLoadingState(this._rowsSection);
                renderedLoading = true;
                break;
            }
            const result = populateDeviceRows(
                this._rowsSection, this._store, this._settings);
            n = result.count;
            issues = result.issues;
            usbOnly = result.usbOnly;
            break;
        }
        default:
            switch (probeInstallState()) {
            case InstallState.NOT_INSTALLED:
                populateNotInstalledState(this._rowsSection);
                break;
            case InstallState.SERVICE_MISSING:
                populateServiceNotSetUpState(this._rowsSection);
                break;
            default:
                populateEmptyState(this._rowsSection);
                break;
            }
            // The render used a synchronous stat(); ask systemd in the background so the next open
            // is right. Rebuilding under the cursor would be worse.
            refreshInstallStateAsync();
            break;
        }
        this._renderedLoading = renderedLoading;
        this._setHeader(n, issues, usbOnly);
    }

    /** Shared by the full and in-place paths so header and rows agree. `n` -1 means not counted. */
    _setHeader(n, issues, usbOnly = true) {
        const {title, subtitle} = popoverHeaderText(n, issues, usbOnly);
        this.menu.setHeader('drive-harddisk-usb-symbolic', title, subtitle);
    }

    /**
     * The Shell destroys neither the menu nor the rows section with the toggle; both would leak
     * with their Main.sessionMode handlers on every screen lock. Section first, while the menu
     * still holds its actor.
     */
    destroy() {
        this._rowsSection.destroy();
        this.menu.destroy();
        super.destroy();
    }
});

export const USBeeIndicator = GObject.registerClass(
class USBeeIndicator extends QuickSettings.SystemIndicator {
    constructor(store, registry, extension, dbusClient) {
        super();
        this._extension = extension;
        this._toggle = new USBeeToggle(store, registry, extension, dbusClient);
        this.quickSettingsItems.push(this._toggle);
        // No panel icon: the Quick Settings tile already shows in the panel.
    }
});
