// SPDX-License-Identifier: GPL-3.0-or-later
// The only file that may import Gtk or Adw: in a Shell process that is an EGO rejection.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import Adw from 'gi://Adw?version=1';

import {ExtensionPreferences, gettext as _}
    from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

// This process cannot resolve gnome-shell resource URIs; a module that pulls one in leaves the
// window blank.
import {IFACE_GENERATION, INSTALL_CMD, MIN_USBEEHIVE_VERSION, SETUP_CMD,
    UPDATE_CMD, isVersionAtLeast} from './src/daemon-status.js';
import {InstallState, invalidateInstallCache, probeInstallState,
    queryInterfaceGeneration, refreshInstallStateAsync, startDaemonUnit}
    from './src/service-probe.js';
import {runVerdictMuteMigration, verdictMuteEntries, withoutVerdictMute}
    from './src/notify-policy.js';
import {rateIgnoreEntries, rateIgnoreKeyHasSerial, withoutRateIgnore}
    from './src/rate-ignores.js';

// Must match src/dbus-client.js. The generation digit is only in the interface name.
const USBEEHIVE_BUS_NAME    = 'org.usbeehive.Devices';
const USBEEHIVE_OBJECT_PATH = '/org/usbeehive/Devices';

// Declaring Version makes makeProxyWrapper synthesize its accessor.
const USBEEHIVE_IFACE_XML = `<node>
  <interface name="org.usbeehive.Devices6">
    <property name="Version" type="s" access="read"/>
  </interface>
</node>`;

const UsbeehiveVersionProxy = Gio.DBusProxy.makeProxyWrapper(USBEEHIVE_IFACE_XML);

export default class USBeePreferences extends ExtensionPreferences {

    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window._settings = settings;

        const page = new Adw.PreferencesPage({
            title: _('General'),
            icon_name: 'network-usb-symbolic',
        });
        window.add(page);

        this._buildNotificationsGroup(page, settings, window);
        this._buildGeneralGroup(page, settings, window);
        this._buildAboutGroup(page, window);
    }

    _buildNotificationsGroup(page, settings, window) {
        const notifGroup = new Adw.PreferencesGroup({
            title: _('Notifications'),
            description: _('Manage which ports and devices may raise warnings'),
        });
        page.add(notifGroup);

        // Whichever process starts first migrates; a failure must not blank the window.
        try {
            runVerdictMuteMigration(settings,
                list => new GLib.Variant('a(sss)', list),
                n => _('USB-C Port %d').format(n));
        } catch (e) {
            console.error(`USBee: verdict-mutes migration failed: ${e}`);
        }

        const readMutes = () =>
            verdictMuteEntries(settings.get_value('verdict-mutes').deepUnpack());
        const readIgnores = () =>
            rateIgnoreEntries(settings.get_value('data-rate-ignores').deepUnpack());

        const subtitleFor = family => {
            switch (family) {
            case 'charging':
                return _('Charging warnings muted');
            case 'data_rate':
                return _('Data-rate warnings muted');
            case 'fault':
                // Translators: subtitle of a muted device in the preferences;
                // its hub port over-current fault warnings are muted.
                return _('Fault warnings muted');
            default:
                return _('Warnings muted');
            }
        };

        // Adw.PreferencesGroup has no bulk clear.
        const mutedRows = [];
        const rebuildMutedRows = () => {
            for (const row of mutedRows) notifGroup.remove(row);
            mutedRows.length = 0;

            const mutes = readMutes();
            const ignores = readIgnores();

            if (mutes.length === 0 && ignores.length === 0) {
                const empty = new Adw.ActionRow({
                    title: _('Nothing muted'),
                    // Translators: hint under "Nothing muted" in the
                    // preferences. It names both ways a row gets here.
                    subtitle: _("Mute a warning from its notification, or ignore a speed mismatch in a device's details, to see it here"),
                    sensitive: false,
                });
                notifGroup.add(empty);
                mutedRows.push(empty);
                return;
            }

            for (const [id, family, headline] of mutes) {
                const row = new Adw.ActionRow({
                    // Adwaita titles parse Pango markup and the headline is bus data.
                    title: GLib.markup_escape_text(
                        String(headline || id).slice(0, 64), -1),
                    subtitle: subtitleFor(family),
                });
                const button = new Gtk.Button({
                    icon_name: 'user-trash-symbolic',
                    tooltip_text: _('Unmute this warning'),
                    valign: Gtk.Align.CENTER,
                    css_classes: ['flat', 'destructive-action'],
                });
                button.connect('clicked', () => {
                    settings.set_value('verdict-mutes', new GLib.Variant('a(sss)',
                        withoutVerdictMute(readMutes(), id, family)));
                });
                // A click on the row must not remove anything.
                row.add_suffix(button);
                notifGroup.add(row);
                mutedRows.push(row);
            }

            for (const [key, name] of ignores) {
                const row = new Adw.ActionRow({
                    // The name is bus data. Never render the key.
                    title: GLib.markup_escape_text(String(name || key).slice(0, 64), -1),
                    subtitle: rateIgnoreKeyHasSerial(key)
                        // Translators: subtitle of an ignored device in the
                        // preferences; its slower-than-capable link is no
                        // longer flagged.
                        ? _('Speed mismatch ignored')
                        // Translators: as above, for a device without a
                        // serial number, so the ignore covers every device
                        // of the same model.
                        : _('Speed mismatch ignored on every identical device'),
                });
                const button = new Gtk.Button({
                    icon_name: 'user-trash-symbolic',
                    // Translators: tooltip of the remove button on an
                    // ignored device's row in the preferences.
                    tooltip_text: _('Stop ignoring this device'),
                    valign: Gtk.Align.CENTER,
                    css_classes: ['flat', 'destructive-action'],
                });
                button.connect('clicked', () => {
                    settings.set_value('data-rate-ignores', new GLib.Variant('a(ss)',
                        withoutRateIgnore(readIgnores(), key)));
                });
                row.add_suffix(button);
                notifGroup.add(row);
                mutedRows.push(row);
            }
        };

        rebuildMutedRows();
        const mutesChangedId = settings.connect('changed::verdict-mutes', rebuildMutedRows);
        const ignoresChangedId = settings.connect('changed::data-rate-ignores',
            rebuildMutedRows);

        window.connect('close-request', () => {
            settings.disconnect(mutesChangedId);
            settings.disconnect(ignoresChangedId);
            return false;
        });
    }

    _buildGeneralGroup(page, settings, window) {
        const generalGroup = new Adw.PreferencesGroup({title: _('General')});
        page.add(generalGroup);

        const hideRow = new Adw.SwitchRow({
            title: _('Hide empty USB-C ports'),
            subtitle: _("Don't list ports with nothing attached"),
        });
        generalGroup.add(hideRow);
        settings.bind('hide-empty-ports', hideRow, 'active',
                      Gio.SettingsBindFlags.DEFAULT);

        // `mount == 'fixed'` means soldered in; not topology, so separate from "Show USB hubs".
        const builtinRow = new Adw.SwitchRow({
            title: _('Hide built-in devices'),
            subtitle: _('Leave out hardware soldered into this machine, like the webcam or fingerprint reader'),
        });
        generalGroup.add(builtinRow);
        settings.bind('hide-builtin-devices', builtinRow, 'active',
                      Gio.SettingsBindFlags.DEFAULT);

        const hubRow = new Adw.SwitchRow({
            title: _('Show USB hubs'),
            subtitle: _('Include USB hub devices in the device list'),
        });
        generalGroup.add(hubRow);
        settings.bind('show-hubs', hubRow, 'active',
                      Gio.SettingsBindFlags.DEFAULT);

        // The subtitle names no keys: the list grows with daemon releases.
        const techRow = new Adw.SwitchRow({
            title: _('Show technical details'),
            subtitle: _('Include advanced rows and unrecognized daemon fields in the device popover'),
        });
        generalGroup.add(techRow);
        settings.bind('show-technical-details', techRow, 'active',
                      Gio.SettingsBindFlags.DEFAULT);

        // GSettings cannot bind ComboRow.selected to a string. Labels over about 26 characters are
        // ellipsized.
        const scopeChoices = [
            {value: 'all',   label: _('All device changes')},
            {value: 'power', label: _('Charging-relevant only')},
            {value: 'off',   label: _('Off')},
        ];
        const scopeModel = new Gtk.StringList();
        for (const c of scopeChoices) scopeModel.append(c.label);

        const scopeRow = new Adw.ComboRow({
            title: _('Notify on device changes'),
            subtitle: _('Toasts when a USB device is connected or disconnected'),
            model: scopeModel,
        });
        generalGroup.add(scopeRow);

        // An unknown value shows as index 0, matching the Notifier's default-allow.
        const currentScope = settings.get_string('device-change-notify-scope');
        const initialIdx = scopeChoices.findIndex(c => c.value === currentScope);
        scopeRow.selected = initialIdx >= 0 ? initialIdx : 0;

        const rowSelectedId = scopeRow.connect('notify::selected', () => {
            const sel = scopeRow.selected;
            if (sel < 0 || sel >= scopeChoices.length) return;
            settings.set_string('device-change-notify-scope', scopeChoices[sel].value);
        });
        const settingsScopeId = settings.connect(
            'changed::device-change-notify-scope', () => {
                const v = settings.get_string('device-change-notify-scope');
                const idx = scopeChoices.findIndex(c => c.value === v);
                if (idx >= 0 && scopeRow.selected !== idx) scopeRow.selected = idx;
            });

        window.connect('close-request', () => {
            scopeRow.disconnect(rowSelectedId);
            settings.disconnect(settingsScopeId);
            return false;
        });
    }

    _buildAboutGroup(page, window) {
        const aboutGroup = new Adw.PreferencesGroup({title: _('About')});
        page.add(aboutGroup);

        const versionRow = new Adw.ActionRow({
            title: _('Version'),
            subtitle: this.metadata['version-name'] || '1.0',
        });
        aboutGroup.add(versionRow);

        const daemonRow = new Adw.ActionRow({
            title: _('usbeehive daemon'),
            subtitle: _('Checking…'),
        });

        const startButton = new Gtk.Button({
            label: _('Start'),
            valign: Gtk.Align.CENTER,
            visible: false,
            css_classes: ['suggested-action'],
        });
        daemonRow.add_suffix(startButton);
        aboutGroup.add(daemonRow);

        const pending = new Set();
        const addTimeout = (ms, fn) => {
            const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
                pending.delete(id);
                fn();
                return GLib.SOURCE_REMOVE;
            });
            pending.add(id);
            return id;
        };

        // A D-Bus reply can land after the window closed; touching a finalized widget logs GTK
        // criticals.
        let alive = true;

        /** `command` is a literal, never built from bus or user data. */
        const buildCommandRow = (title, command) => {
            const row = new Adw.ActionRow({
                title,
                // Subtitles parse Pango markup, which rejects a bare `&&`.
                subtitle: GLib.markup_escape_text(command, -1),
                subtitle_selectable: true,
                visible: false,
            });
            const copyButton = new Gtk.Button({
                icon_name: 'edit-copy-symbolic',
                tooltip_text: _('Copy command'),
                valign: Gtk.Align.CENTER,
                css_classes: ['flat'],
            });
            copyButton.connect('clicked', () => {
                // Gdk.Clipboard.set_text is not introspectable under GJS.
                window.get_display().get_clipboard().set(command);
                copyButton.icon_name = 'object-select-symbolic';
                addTimeout(1500, () => {
                    if (alive) copyButton.icon_name = 'edit-copy-symbolic';
                });
            });
            row.add_suffix(copyButton);
            row.set_activatable_widget(copyButton);
            aboutGroup.add(row);
            return row;
        };

        const updateRow = buildCommandRow(_('Update command'), UPDATE_CMD);
        const setupRow = buildCommandRow(_('Set-up command'), SETUP_CMD);
        const installRow = buildCommandRow(_('Install command'), INSTALL_CMD);

        const hideCommandRows = () => {
            updateRow.visible = false;
            setupRow.visible = false;
            installRow.visible = false;
        };

        let proxy = null;
        let daemonOnBus = false;
        // Lets an async reply detect that its daemon has gone.
        let ownerChanges = 0;

        const setRunning = () => {
            const v = proxy?.Version;
            // `v` is bus data (any session process can own the name) and subtitles parse markup.
            const escaped = GLib.markup_escape_text(String(v).slice(0, 32), -1);
            startButton.visible = false;
            if (isVersionAtLeast(v, MIN_USBEEHIVE_VERSION)) {
                daemonRow.subtitle = `usbeehived ${escaped}`;
                hideCommandRows();
                return;
            }
            // "No readable version" is not "too old".
            daemonRow.subtitle = typeof v === 'string' && v
                ? _('usbeehived %s — out of date, requires %s or newer')
                    .format(escaped, MIN_USBEEHIVE_VERSION)
                : _('usbeehived — version unknown, requires %s or newer')
                    .format(MIN_USBEEHIVE_VERSION);
            hideCommandRows();
            updateRow.visible = true;
            if (typeof v === 'string' && v) return;

            // No Version may also mean USBee is outdated; then no cargo command helps.
            const asked = ownerChanges;
            queryInterfaceGeneration(Gio.DBus.session, USBEEHIVE_BUS_NAME,
                USBEEHIVE_OBJECT_PATH, generation => {
                    if (!alive || !daemonOnBus || asked !== ownerChanges) return;
                    if (generation === null || generation <= IFACE_GENERATION) return;
                    // Translators: subtitle of the "usbeehive daemon" row in
                    // the preferences: the daemon no longer speaks the
                    // interface of this extension.
                    daemonRow.subtitle = _('usbeehived — newer than this version of USBee, update the extension');
                    hideCommandRows();
                });
        };

        const applyStoppedState = state => {
            if (!alive) return;
            hideCommandRows();
            switch (state) {
            case InstallState.INSTALLED:
                daemonRow.subtitle =
                    _('Installed, but not running — start it to see devices');
                startButton.visible = true;
                startButton.sensitive = true;
                break;
            case InstallState.SERVICE_MISSING:
                daemonRow.subtitle =
                    _('Installed, but its systemd service is not set up yet');
                startButton.visible = false;
                setupRow.visible = true;
                break;
            default:
                daemonRow.subtitle = _('Not installed');
                startButton.visible = false;
                installRow.visible = true;
                break;
            }
        };

        const setStopped = () => {
            // systemd's reply corrects the probe if the unit is outside the probed paths.
            applyStoppedState(probeInstallState());
            invalidateInstallCache();
            refreshInstallStateAsync(state => {
                if (!daemonOnBus) applyStoppedState(state);
            });
        };

        startButton.connect('clicked', () => {
            startButton.sensitive = false;
            daemonRow.subtitle = _('Starting…');
            startDaemonUnit(error => {
                if (!alive) return;
                if (error) {
                    startButton.sensitive = true;
                    daemonRow.subtitle = _('Could not start usbeehived: %s')
                        .format(GLib.markup_escape_text(String(error), -1));
                    return;
                }
                // StartUnit only means the job was accepted.
                addTimeout(8000, () => {
                    if (!alive || daemonOnBus) return;
                    startButton.sensitive = true;
                    daemonRow.subtitle = _('Started, but usbeehived did not '
                        + 'reach the bus. Check: journalctl --user -u '
                        + 'usbeehived -e');
                });
            });
        });

        const ensureProxy = () => {
            if (proxy !== null) {
                setRunning();
                return;
            }
            const started = ownerChanges;
            new UsbeehiveVersionProxy(
                Gio.DBus.session,
                USBEEHIVE_BUS_NAME,
                USBEEHIVE_OBJECT_PATH,
                (p, error) => {
                    if (!alive || !daemonOnBus || started !== ownerChanges) return;
                    // After an error the name is still owned: show "version unknown", not "not
                    // running".
                    if (!error) proxy = p;
                    setRunning();
                },
            );
        };

        const busWatchId = Gio.bus_watch_name(
            Gio.BusType.SESSION,
            USBEEHIVE_BUS_NAME,
            Gio.BusNameWatcherFlags.NONE,
            () => {
                ownerChanges++;
                daemonOnBus = true;
                ensureProxy();
            },
            () => {
                ownerChanges++;
                daemonOnBus = false;
                proxy = null;
                setStopped();
            },
        );

        window.connect('close-request', () => {
            alive = false;
            Gio.bus_unwatch_name(busWatchId);
            for (const id of pending) GLib.Source.remove(id);
            pending.clear();
            proxy = null;
            return false;
        });
    }
}
