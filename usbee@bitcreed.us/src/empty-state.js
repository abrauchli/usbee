// SPDX-License-Identifier: GPL-3.0-or-later
// The buttons make async D-Bus calls to the user's systemd: no subprocess (EGO), and nothing here
// installs software.
// Wrapping labels need `ellipsize = NONE` too: St.Label defaults to END, which cuts them to one
// line.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {INSTALL_CMD, MIN_USBEEHIVE_VERSION, SETUP_CMD, UPDATE_CMD}
    from './daemon-status.js';
import {EnableStep, enableAndStartDaemonUnit, startDaemonUnit}
    from './service-probe.js';

// The preferences window has its own Start button.
const SYSTEMCTL_CMD = 'systemctl --user enable --now usbeehived';

const COPY_FEEDBACK_MS = 1500;

// StartUnit returns on enqueue; a daemon that exits at once would fail silently.
const START_WATCHDOG_MS = 8000;

/**
 * St.Entry would truncate, and St labels have no keyboard copy. `text` is never bus data: it
 * gets pasted into a terminal.
 */
function buildCopyRow(text, copyLabel) {
    const row = new St.BoxLayout({
        x_expand: true,
        style_class: 'usbee-empty-state-command',
    });

    const entry = new St.Label({
        can_focus: false,
        reactive: true,
        x_expand: true,
        text,
        style_class: 'usbee-empty-state-entry',
    });
    entry.clutter_text.selectable = true;
    entry.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    entry.clutter_text.line_wrap = true;
    // WORD_CHAR: a long token would overflow the popover.
    entry.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;

    const icon = new St.Icon({
        icon_name: 'edit-copy-symbolic',
        style_class: 'popup-menu-icon',
    });
    const button = new St.Button({
        style_class: 'usbee-copy-button',
        can_focus: true,
        reactive: true,
        y_align: Clutter.ActorAlign.START,
        accessible_name: copyLabel,
        child: icon,
    });

    // Remove pending timers, or GLib raises criticals on lock/unlock.
    const pending = new Set();

    button.connect('clicked', () => {
        St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text);
        icon.icon_name = 'object-select-symbolic';
        for (const id of pending) GLib.Source.remove(id);
        pending.clear();
        const id = GLib.timeout_add(
            GLib.PRIORITY_DEFAULT, COPY_FEEDBACK_MS, () => {
                pending.delete(id);
                icon.icon_name = 'edit-copy-symbolic';
                return GLib.SOURCE_REMOVE;
            });
        pending.add(id);
    });

    button.connect('destroy', () => {
        for (const id of pending) GLib.Source.remove(id);
        pending.clear();
    });

    row.add_child(entry);
    row.add_child(button);
    return row;
}

function buildCommandRow(command) {
    return buildCopyRow(command, _('Copy command'));
}

function buildWrappedLabel(text, styleClass = '') {
    const props = {text, x_expand: true};
    if (styleClass) props.style_class = styleClass;
    const label = new St.Label(props);
    label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    label.clutter_text.line_wrap = true;
    return label;
}

/** After RELOAD or START the unit is already enabled at login, and the user must be told. */
function describeEnableFailure(failure) {
    const message = failure?.message ?? '';
    switch (failure?.step) {
    case EnableStep.ENABLE:
        return _('Could not enable the daemon at login: %s').format(message);
    case EnableStep.NOT_ENABLEABLE:
        // Translators: “Start once” is the label of the other button in the
        // same panel and must match its translation.
        return _('The usbeehived unit has no [Install] section, so systemd '
            + 'cannot start it at login. Use “Start once” instead.');
    case EnableStep.RELOAD:
    case EnableStep.START:
    default:
        return _('Enabled at login, but could not start the daemon: %s')
            .format(message);
    }
}

/**
 * D-Bus, not a subprocess, which EGO reviewers flag. A popover rebuild can destroy the row
 * mid-chain.
 */
function buildStartRow() {
    const box = new St.BoxLayout({
        vertical: true,
        x_expand: true,
        style_class: 'usbee-empty-state-start',
    });

    // Keep `button` and `default`: their `color` overrides the insensitive dim of the non-reactive
    // item.
    const startOnceButton = new St.Button({
        style_class: 'button usbee-start-button',
        can_focus: true,
        reactive: true,
        x_expand: true,
        x_align: Clutter.ActorAlign.FILL,
        // Translators: a button in the narrow Quick Settings popover that
        // starts the usbeehive daemon for this session only. Keep it short.
        label: _('Start once'),
    });

    const enableButton = new St.Button({
        style_class: 'button default usbee-start-button',
        can_focus: true,
        reactive: true,
        x_expand: true,
        x_align: Clutter.ActorAlign.FILL,
        // Translators: a button in the narrow Quick Settings popover that
        // starts the usbeehive daemon now and at every login. Keep it short.
        label: _('Start and enable at login'),
    });

    // An empty label would still take vertical space.
    const status = buildWrappedLabel('', 'usbee-empty-state-status');
    status.visible = false;

    const setStatus = text => {
        status.text = text;
        status.visible = true;
    };

    const pending = new Set();

    let alive = true;

    const setBusy = pressed => {
        startOnceButton.reactive = false;
        enableButton.reactive = false;
        pressed.label = _('Starting…');
        status.visible = false;
    };

    const setIdle = () => {
        startOnceButton.reactive = true;
        enableButton.reactive = true;
        startOnceButton.label = _('Start once');
        enableButton.label = _('Start and enable at login');
    };

    const armWatchdog = () => {
        const id = GLib.timeout_add(
            GLib.PRIORITY_DEFAULT, START_WATCHDOG_MS, () => {
                pending.delete(id);
                setIdle();
                setStatus(_('systemd started usbeehived, but it did not '
                    + 'appear on the bus. Check: journalctl --user -u '
                    + 'usbeehived -e'));
                return GLib.SOURCE_REMOVE;
            });
        pending.add(id);
    };

    startOnceButton.connect('clicked', () => {
        setBusy(startOnceButton);
        startDaemonUnit(error => {
            if (!alive) return;
            if (error) {
                setIdle();
                setStatus(_('Could not start the daemon: %s').format(error));
                return;
            }
            armWatchdog();
        });
    });

    enableButton.connect('clicked', () => {
        setBusy(enableButton);
        enableAndStartDaemonUnit(failure => {
            if (!alive) return;
            if (failure) {
                setIdle();
                setStatus(describeEnableFailure(failure));
                return;
            }
            armWatchdog();
        });
    });

    box.connect('destroy', () => {
        alive = false;
        for (const id of pending) GLib.Source.remove(id);
        pending.clear();
    });

    box.add_child(startOnceButton);
    box.add_child(enableButton);
    box.add_child(status);
    return box;
}

function buildStateItem(title, ...children) {
    const item = new PopupMenu.PopupMenuItem('', {
        reactive: false,
        can_focus: false,
    });
    item.add_style_class_name('usbee-empty-state');
    item.label.hide();

    const box = new St.BoxLayout({
        // `orientation` needs GNOME 48; the minimum is 46.
        vertical: true,
        x_expand: true,
        style_class: 'usbee-empty-state-body',
    });
    box.add_child(buildWrappedLabel(title, 'usbee-empty-state-title'));
    for (const child of children)
        box.add_child(child);
    item.add_child(box);
    return item;
}

export function buildEmptyStateItem() {
    return buildStateItem(
        _('usbeehive daemon not running'),
        buildWrappedLabel(
            _('usbeehive is installed. Start it and this list will populate '
              + 'automatically.')),
        buildStartRow());
}

/** wantIcon is false, so `.icon` must not be touched. */
export function buildEmptyStateDetailsItem() {
    // Translators: label on a collapsed row that reveals the manual shell
    // command for starting the daemon. This is a disclosure control — it
    // names what expanding the row shows, and is not an instruction.
    const item = new PopupMenu.PopupSubMenuMenuItem(_('Show details'), false);

    // A sub-menu cannot hold a bare St.BoxLayout.
    const wrapper = new PopupMenu.PopupBaseMenuItem({
        reactive: false,
        can_focus: false,
    });

    const box = new St.BoxLayout({
        vertical: true,
        x_expand: true,
        style_class: 'usbee-empty-state-body',
    });

    // Translators: introduces a shell command. The quoted part must match the translation of the
    // "Start and enable at login" button exactly.
    box.add_child(buildWrappedLabel(
        _('From a terminal, the same as “Start and enable at login”:')));
    box.add_child(buildCommandRow(SYSTEMCTL_CMD));

    wrapper.add_child(box);
    item.menu.addMenuItem(wrapper);

    return item;
}

export function buildServiceNotSetUpItem() {
    return buildStateItem(
        _('usbeehive service not set up'),
        buildWrappedLabel(
            _('usbeehive is installed but has no systemd service yet. Run this '
              + 'once, and this list will populate automatically:')),
        buildCommandRow(SETUP_CMD));
}

export function buildDaemonNotInstalledItem() {
    return buildStateItem(
        _('usbeehive not installed'),
        buildWrappedLabel(
            _('Install usbeehive, then start it. This list will populate '
              + 'automatically:')),
        buildCommandRow(INSTALL_CMD));
}

/** The extension must not install binaries (extensions.gnome.org rule). */
export function buildDaemonOutOfDateItem(detectedVersion = '') {
    // `detectedVersion` is bus data.
    const detected = typeof detectedVersion === 'string' && detectedVersion
        ? detectedVersion.slice(0, 32)
        : _('unknown');

    return buildStateItem(
        _('usbeehive daemon out of date'),
        buildWrappedLabel(
            _('Requires usbeehive %s or newer — detected %s')
                .format(MIN_USBEEHIVE_VERSION, detected)),
        buildWrappedLabel(
            _('Update usbeehive, then restart the daemon. This list will populate '
              + 'automatically:')),
        buildCommandRow(UPDATE_CMD));
}

/** `projectUrl` comes from metadata.json, never bus data. */
export function buildDaemonTooNewItem(projectUrl) {
    return buildStateItem(
        _('usbeehive is newer than USBee'),
        buildWrappedLabel(
            _('Install the latest release from USBee’s GitHub page, then log out and back in:')),
        // Translators: a screen reader speaks this for the button that copies
        // the web address of the latest release.
        buildCopyRow(`${projectUrl}/releases/latest`, _('Copy address')));
}
