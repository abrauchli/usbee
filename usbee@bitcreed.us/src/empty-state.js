// SPDX-License-Identifier: GPL-3.0-or-later
// src/empty-state.js
//
// Daemon empty-state widgets — five distinct flavours:
//   - buildEmptyStateItem()          — unit installed but stopped. Carries
//                                      two start buttons — "Start once" and
//                                      "Start and enable at login" (quick
//                                      tasks 260910-myu, 261207-f8w) — and
//                                      no command line; the manual fallback
//                                      moved out into the sibling
//                                      disclosure below.
//   - buildEmptyStateDetailsItem()   — the collapsed "Show details" row that
//                                      accompanies the state above as a
//                                      SIBLING in the same section, holding
//                                      the systemctl fallback (quick task
//                                      260915-unf). The stopped state is the
//                                      ONLY one that hides its command,
//                                      because it is the only one where the
//                                      command is a fallback rather than the
//                                      sole action available.
//   - buildServiceNotSetUpItem()     — `usbeehived` is on PATH but no unit
//                                      file exists: `cargo install` ran,
//                                      `--install-service` did not. Needs
//                                      SETUP_CMD, not another cargo install
//                                      (quick task 260910-myu).
//   - buildDaemonNotInstalledItem()  — neither binary nor unit file
//                                      (the full install chain, INSTALL_CMD)
//   - buildDaemonOutOfDateItem()     — daemon reachable but Version too old
//                                      ('cargo install usbeehive --features=dbus
//                                        && systemctl --user restart usbeehived',
//                                       see UPDATE_CMD in src/daemon-status.js)
//   - buildDaemonTooNewItem()        — daemon reachable but speaks a NEWER
//                                      interface generation than this build
//                                      (quick task 260905-b0s). The only one
//                                      with no shell command: the fix is to
//                                      install the latest USBee release, so
//                                      it shows the address of that, with a
//                                      copy button, instead.
//
// Each state item is a PopupMenuItem containing a title label, a hint label,
// and usually a copy row (buildCopyRow): a selectable, WRAPPING St.Label
// carrying the command or the address, plus a copy-to-clipboard button. The
// stopped state is the exception — its command row sits in the separate
// disclosure item instead, which is a PopupSubMenuMenuItem rather than a
// PopupMenuItem.
//
// Which of the first three applies is decided by src/service-probe.js
// probeInstallState(), not by this file — see tile.js _rebuildPopover().
//
// No retry button (UI-SPEC #primary-cta): NameOwnerChanged auto-recovers.
// No subprocess spawning (D-18, EGO PACK-05): both start buttons are async
// D-Bus calls to the user's own systemd — "Start once" a single StartUnit,
// "Start and enable at login" EnableUnitFiles, a Reload when files changed,
// then StartUnit — never a Gio.Subprocess forking systemctl, and nothing
// here ever *installs* software.
//
// Every wrapping label here pairs `line_wrap = true` with
// `ellipsize = Pango.EllipsizeMode.NONE`, and the pair is not optional:
// St.Label builds its ClutterText with PANGO_ELLIPSIZE_END, ClutterText
// forwards both the ellipsize mode and the wrap mode to Pango without ever
// setting a layout height, and Pango's default height of -1 means
// "ellipsize at line one". Set only line_wrap and the label still renders a
// single truncated line (quick task 260910-ggy).

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

// Shared so prefs.js, which cannot import this file, shows the same strings.
import {INSTALL_CMD, MIN_USBEEHIVE_VERSION, SETUP_CMD, UPDATE_CMD}
    from './daemon-status.js';
import {EnableStep, enableAndStartDaemonUnit, startDaemonUnit}
    from './service-probe.js';

// Shell-only: the preferences window offers its own Start button instead.
const SYSTEMCTL_CMD = 'systemctl --user enable --now usbeehived';

const COPY_FEEDBACK_MS = 1500;

// StartUnit returns once the job is enqueued; a daemon that exits at once would be a silent no-op.
// Success rebuilds the popover, so this only fires on failure.
const START_WATCHDOG_MS = 8000;

/**
 * A wrapping St.Label, not St.Entry, which would truncate the command. St labels have no
 * keyboard copy, so the button is the only way.
 * `text` is never bus data: the user pastes it into a terminal or browser.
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
    // WORD_CHAR: a URL or a long shell token would otherwise overflow the popover.
    entry.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;

    const icon = new St.Icon({
        icon_name: 'edit-copy-symbolic',
        style_class: 'popup-menu-icon',
    });
    const button = new St.Button({
        style_class: 'usbee-copy-button',
        can_focus: true,
        reactive: true,
        // START keeps the button on the first line of a wrapped label.
        y_align: Clutter.ActorAlign.START,
        accessible_name: copyLabel,
        child: icon,
    });

    // The section is torn down on every rebuild; remove pending timers, or GLib raises criticals on
    // lock/unlock.
    const pending = new Set();

    button.connect('clicked', () => {
        St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text);
        icon.icon_name = 'object-select-symbolic';
        // A second click starts the feedback over; the first click's timer
        // would end it early.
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

/** `command` is always a module constant. */
function buildCommandRow(command) {
    return buildCopyRow(command, _('Copy command'));
}

/** Every body label must clear the inherited ellipsize alongside line_wrap; this does both. */
function buildWrappedLabel(text, styleClass = '') {
    const props = {text, x_expand: true};
    if (styleClass) props.style_class = styleClass;
    const label = new St.Label(props);
    label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    label.clutter_text.line_wrap = true;
    return label;
}

/**
 * service-probe.js has no gettext, so it reports the failed step and this words it. After
 * RELOAD or START the unit is already enabled at login, and the user must be told.
 */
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
        // The default shares START's text so an unknown step can never
        // render a blank status line.
        return _('Enabled at login, but could not start the daemon: %s')
            .format(message);
    }
}

/**
 * "Start once" runs StartUnit; the enable button is `systemctl --user enable --now` over D-Bus,
 * not a subprocess, which EGO reviewers flag. Stacked: both do not fit side by side. Async
 * callbacks check `alive`, as a popover rebuild destroys the row mid-chain.
 */
function buildStartRow() {
    const box = new St.BoxLayout({
        vertical: true,
        x_expand: true,
        style_class: 'usbee-empty-state-start',
    });

    // Keep `button` (and `default`): these theme classes set an explicit `color`, without which the
    // button inherits the insensitive dim of its non-reactive menu item. stylesheet.css sets no
    // colors for them.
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

    // Hidden until there is something to say. An empty label would still
    // claim vertical space in the BoxLayout.
    const status = buildWrappedLabel('', 'usbee-empty-state-status');
    status.visible = false;

    const setStatus = text => {
        status.text = text;
        status.visible = true;
    };

    const pending = new Set();

    // Checked first by every async callback: a reply may land after a popover rebuild.
    let alive = true;

    // Pressing either button makes BOTH inert; only the pressed one says so.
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

    // If this fires, the daemon never took its bus name.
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

/**
 * A `reactive: false` item has nothing to activate, but a reactive child such as a button still
 * works.
 */
function buildStateItem(title, ...children) {
    const item = new PopupMenu.PopupMenuItem('', {
        reactive: false,
        can_focus: false,
    });
    item.add_style_class_name('usbee-empty-state');
    item.label.hide();

    const box = new St.BoxLayout({
        // Not `orientation`: that needs GNOME 48, and the minimum is 46.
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

/** Empty state for a unit that exists while nothing owns the bus name. */
export function buildEmptyStateItem() {
    return buildStateItem(
        _('usbeehive daemon not running'),
        buildWrappedLabel(
            _('usbeehive is installed. Start it and this list will populate '
              + 'automatically.')),
        buildStartRow());
}

/**
 * The terminal form of the enable button, kept out of the default view. wantIcon is false, so
 * `.icon` must not be touched.
 */
export function buildEmptyStateDetailsItem() {
    // Translators: label on a collapsed row that reveals the manual shell
    // command for starting the daemon. This is a disclosure control — it
    // names what expanding the row shows, and is not an instruction.
    const item = new PopupMenu.PopupSubMenuMenuItem(_('Show details'), false);

    // A sub-menu cannot hold a bare St.BoxLayout, so wrap it in a non-reactive item.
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

/** `usbeehived` is on PATH but has no unit, so there is nothing to start; only SETUP_CMD helps. */
export function buildServiceNotSetUpItem() {
    return buildStateItem(
        _('usbeehive service not set up'),
        buildWrappedLabel(
            _('usbeehive is installed but has no systemd service yet. Run this '
              + 'once, and this list will populate automatically:')),
        buildCommandRow(SETUP_CMD));
}

/** No unit file and no binary on PATH: the only state where `cargo install` is the next step. */
export function buildDaemonNotInstalledItem() {
    return buildStateItem(
        _('usbeehive not installed'),
        buildWrappedLabel(
            _('Install usbeehive, then start it. This list will populate '
              + 'automatically:')),
        buildCommandRow(INSTALL_CMD));
}

/**
 * The daemon is below MIN_USBEEHIVE_VERSION. The extension must not install binaries
 * (extensions.gnome.org rule), so it shows the update command and both versions.
 */
export function buildDaemonOutOfDateItem(detectedVersion = '') {
    // `detectedVersion` is bus data (any session process can own the name): clamp it. St.Label
    // parses no markup here.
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

/**
 * A newer daemon keeps bus name and path but fails the Version read. No shell command: nothing
 * auto-updates USBee, so show the latest release address. `projectUrl` comes from
 * metadata.json, never bus data.
 */
export function buildDaemonTooNewItem(projectUrl) {
    return buildStateItem(
        _('usbeehive is newer than USBee'),
        buildWrappedLabel(
            _('Install the latest release from USBee’s GitHub page, then log out and back in:')),
        // Translators: a screen reader speaks this for the button that copies
        // the web address of the latest release.
        buildCopyRow(`${projectUrl}/releases/latest`, _('Copy address')));
}
