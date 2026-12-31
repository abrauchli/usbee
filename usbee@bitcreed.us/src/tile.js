// SPDX-License-Identifier: GPL-3.0-or-later
// extension.js owns mounting and destroying the indicator.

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
        this._renderedLoading = false;

        this.menu.setHeader('drive-harddisk-usb-symbolic', _('USB devices'), '');

        // Scrollable so Preferences never goes off screen.
        this._rowsSection = new PopupMenu.PopupMenuSection();
        this._rowsSection.actor.add_style_class_name('usbee-device-section');

        // _getTopMenu() can stop at this section, which lacks _setOpenedSubMenu and would throw.
        const setOpenedSubMenuShim = function (submenu) {
            if (this._openedSubMenu && this._openedSubMenu !== submenu)
                this._openedSubMenu.close(true);
            this._openedSubMenu = submenu;
        };
        this._rowsSection._setOpenedSubMenu = setOpenedSubMenuShim;
        this.menu._setOpenedSubMenu        = setOpenedSubMenuShim;

        // Forget a submenu before destroying it, or the next open calls close() on a finalized one.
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
        this._rowsSection._usbeeScrollTo = item =>
            ensureActorVisibleInScrollView(this._rowsScroll, item);

        this._settings = extension.getSettings();

        // toggleMode false: a click opens the menu; `checked` only mirrors daemonRunning.
        const changedId = store.connect('changed', () => {
            const txt = store.tileText;
            this.title    = txt.title;
            // No verdict color: any color fails contrast on the accent fill.
            this.subtitle = txt.subtitle;
            this.checked  = this._store.daemonRunning;
            this._syncOptionsVisibility();
            // 'ready' fires too early. Once only: each rebuild collapses open submenus.
            if (this.menu.isOpen && this._renderedLoading
                && !this._store.awaitingFirstSnapshot) {
                this._rebuildPopover();
                return;
            }
            if (this.menu.isOpen && !this._renderedLoading
                && this._store.daemonState === DaemonState.RUNNING
                && this._store.awaitingFirstSnapshot !== true) {
                const result = updateDeviceRowsInPlace(
                    this._rowsSection, this._store, this._settings);
                if (result)
                    this._setHeader(result.count, result.issues, result.usbOnly);
            }
        });
        registry.addSignal(store, changedId);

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
                // Battery figures change without a signal.
                const refreshBattery = () => this._dbusClient?.refreshEntries(
                    batteryPortIds(this._store.devices, this._store.hasFeature('battery')));
                refreshBattery();
                this._dbusClient?.refreshFeatures(refreshBattery);
            });
        registry.addSignal(this.menu, openId);

        const initTxt = store.tileText;
        this.title    = initTxt.title;
        this.subtitle = initTxt.subtitle;
        this.checked  = store.daemonRunning;

        this._optionsItem = buildOptionsSection(this._settings, registry);
        this.menu.addMenuItem(this._optionsItem);
        this._syncOptionsVisibility();

        for (const key of ['hide-empty-ports', 'hide-builtin-devices',
            'show-hubs', 'show-technical-details']) {
            const filterId = this._settings.connect(`changed::${key}`, () => {
                if (!this.menu.isOpen) return;
                // daemonState is already RUNNING during Loading….
                if (this._store.awaitingFirstSnapshot === true) return;
                if (this._store.daemonState !== DaemonState.RUNNING) {
                    this._rebuildPopover();
                    return;
                }
                const result = updateDeviceRowsInPlace(
                    this._rowsSection, this._store, this._settings);
                if (result)
                    this._setHeader(result.count, result.issues, result.usbOnly);
            });
            registry.addSignal(this._settings, filterId);
        }

        // Recreated, not hidden: EGO reviewers flag invisible items.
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

        // Main.sessionMode outlives enable/disable.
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
     * Hidden, not destroyed: each build registers handlers until disable(). Close first, or the
     * submenu body stays on screen.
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
        let n = -1;
        let issues = 0;
        let usbOnly = true;
        let renderedLoading = false;
        switch (this._store.daemonState) {
        case DaemonState.OUT_OF_DATE:
            populateOutOfDateState(this._rowsSection, this._store.daemonVersion);
            break;
        case DaemonState.TOO_NEW:
            populateTooNewState(this._rowsSection, this._extension.metadata.url);
            break;
        case DaemonState.RUNNING: {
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
            refreshInstallStateAsync();
            break;
        }
        this._renderedLoading = renderedLoading;
        this._setHeader(n, issues, usbOnly);
    }

    _setHeader(n, issues, usbOnly = true) {
        const {title, subtitle} = popoverHeaderText(n, issues, usbOnly);
        this.menu.setHeader('drive-harddisk-usb-symbolic', title, subtitle);
    }

    /**
     * The Shell destroys neither menu nor rows section; both would leak on screen lock. Section
     * first.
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
    }
});
