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

// UPDATE_CMD lives in the shared module so prefs.js — a separate process
// that cannot import anything from this file — renders the exact same
// string in its About group.
import {INSTALL_CMD, MIN_USBEEHIVE_VERSION, SETUP_CMD, UPDATE_CMD}
    from './daemon-status.js';
import {EnableStep, enableAndStartDaemonUnit, startDaemonUnit}
    from './service-probe.js';

// Shell-only command: the preferences window surfaces its own Start button
// instead, so this manual fallback stays local. (INSTALL_CMD and SETUP_CMD
// live in the shared module beside UPDATE_CMD.)
const SYSTEMCTL_CMD = 'systemctl --user enable --now usbeehived';

// How long the copy button shows its confirmation checkmark before
// reverting to the copy icon.
const COPY_FEEDBACK_MS = 1500;

// How long to wait, after systemd accepts the start job, for the daemon to
// actually own its bus name. StartUnit returns once the job is ENQUEUED, so
// success from D-Bus is not success from the user's point of view: a daemon
// that starts and immediately exits produces exactly the silent no-op a
// start button must never be. When the daemon does arrive, DBusClient emits
// 'ready', tile.js rebuilds the popover, this whole item is destroyed and
// the timer is removed with it — so this timeout only ever fires on the
// failure path.
const START_WATCHDOG_MS = 8000;

/**
 * Build one copy row: a selectable, wrapping St.Label carrying a shell
 * command or a web address, plus a copy-to-clipboard button.
 *
 * A reactive child inside a `reactive: false` PopupMenuItem works — the
 * focusable copy button proves it.
 *
 * This used to be an St.Entry, which is single-line and does not reflow: the
 * longest command (INSTALL_CMD, ~100 characters) rendered as
 * `cargo install usbeehive --features=dbu…` in a Quick Settings popover.
 * A truncated shell command is the one thing on this panel that has to be
 * exact, and the copy button alone does not fix it — a user cannot judge
 * whether to run a command they cannot read. An St.Label with line_wrap and
 * ellipsize NONE is the wrapping mechanism this file already proved works
 * (quick task 260910-ggy); St.Entry's multi-line mode is not, so the label
 * is what ships. Its text can be selected, but not copied from the keyboard:
 * in St only StEntry handles that key, so the button is the only way to copy.
 *
 * @param {string} text  What the row shows and the button copies: a command
 *   constant, or the address built from the `url` in the extension's own
 *   metadata.json. Never bus data, since the user pastes it into a terminal
 *   or a browser (T-ke2-02).
 * @param {string} copyLabel  Already-translated accessible name of the button.
 * @returns {St.BoxLayout}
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
    // WORD_CHAR, not WORD: a web address is one long unbreakable token, and
    // shell commands contain some (`--features=dbus`, an absolute path). WORD
    // alone would push them past the popover edge rather than break.
    entry.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;

    const icon = new St.Icon({
        icon_name: 'edit-copy-symbolic',
        style_class: 'popup-menu-icon',
    });
    const button = new St.Button({
        style_class: 'usbee-copy-button',
        can_focus: true,
        reactive: true,
        // START, not CENTER: the label wraps now, so centering the
        // button against a three-line block would drift it away from the
        // first line it belongs to.
        y_align: Clutter.ActorAlign.START,
        accessible_name: copyLabel,
        child: icon,
    });

    // T-ke2-04: the popover section is torn down on every rebuild, so a
    // pending feedback timer would outlive its actor and raise
    // GLib-CRITICAL on the lock/unlock cycle (the project's mandatory QA
    // gate). Track every in-flight source and remove them on destroy.
    const pending = new Set();

    button.connect('clicked', () => {
        // St.Clipboard is the Shell-process clipboard API. prefs.js cannot
        // use it (and this file cannot use Gdk) — the two processes each
        // talk to their own toolkit.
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

/**
 * Build one command line: the copy row of a shell command.
 *
 * @param {string} command  Literal shell command, always a module constant.
 * @returns {St.BoxLayout}
 */
function buildCommandRow(command) {
    return buildCopyRow(command, _('Copy command'));
}

/**
 * A wrapping body label. Every empty state needs several, and every one of
 * them must clear the inherited ellipsize alongside line_wrap — see the
 * file header. Centralising the pair makes forgetting it impossible.
 *
 * @param {string} text            Already-translated text.
 * @param {string} [styleClass]    Optional extra style class.
 * @returns {St.Label}
 */
function buildWrappedLabel(text, styleClass = '') {
    const props = {text, x_expand: true};
    if (styleClass) props.style_class = styleClass;
    const label = new St.Label(props);
    label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    label.clutter_text.line_wrap = true;
    return label;
}

/**
 * The status line for a failed "Start and enable at login" — one translated
 * sentence per src/service-probe.js EnableStep.
 *
 * service-probe.js has no gettext (it also loads in prefs.js and bare gjs),
 * so it reports WHICH step failed and this composes what the user reads. A
 * failure after the enable succeeded (RELOAD, START) says so up front: the
 * unit is now enabled at login, and the user must learn that something
 * persistent changed even though the daemon is not running.
 *
 * @param {{step: string, message: string}} failure  As passed to
 *   enableAndStartDaemonUnit's callback. `message` is systemd's text, with
 *   the GDBus prefix already stripped.
 * @returns {string}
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
 * Build the start affordance: two stacked buttons plus the status line
 * underneath them that reports what happened (quick task 261207-f8w).
 *
 *   - "Start once" asks systemd to start the unit for this session only —
 *     src/service-probe.js startDaemonUnit, a single StartUnit. Nothing is
 *     persisted; after the next login the daemon is stopped again.
 *   - "Start and enable at login" also makes the daemon start with every
 *     login — src/service-probe.js enableAndStartDaemonUnit: EnableUnitFiles,
 *     a Reload when that changed files, then StartUnit. It is the D-Bus form
 *     of `systemctl --user enable --now usbeehived`, which is what the
 *     project's own install and setup commands do.
 *
 * Neither is a Gio.Subprocess running `systemctl` — EGO reviewers flag
 * subprocess spawning from an extension, and a session-bus method call to
 * the user's own service manager is the documented alternative.
 *
 * Stacked vertically, each full width: the Quick Settings popover leaves
 * roughly 300px of content width at Shell 50.1's metrics, which fits the
 * longer label alone (~220px with button padding) but not both side by side
 * (~330px), and its width is em-based, so the ratio holds at any text
 * scale.
 *
 * Every failure is made visible, because a start button that silently does
 * nothing is worse than no button at all:
 *
 *   1. systemd refuses a step (no unit, no user manager, masked unit, no
 *      [Install] section, reload or start refused). The remote error is
 *      shown with its GDBus prefix stripped; a failure after the enable says
 *      the unit IS now enabled at login (describeEnableFailure).
 *   2. systemd accepts the start job and the daemon never reaches the bus
 *      within START_WATCHDOG_MS — the "starts, then exits" case. The status
 *      line names the journalctl command that explains why.
 *   3. Nothing at all happens: impossible to reach, because the pressed
 *      button commits to a visible state ("Starting…") the instant it is
 *      pressed, and the other goes inert alongside it.
 *
 * Every failure restores both buttons and both labels.
 *
 * The success path needs no handling here. When the daemon owns its name,
 * DBusClient emits 'ready', tile.js rebuilds the popover, and this whole
 * item — buttons, status line, watchdog and all — is destroyed and replaced
 * by the device list.
 *
 * DESTROY GUARD (quick task 261207-f8w, ID-09). The popover can be rebuilt
 * while a call is in flight, and the enable chain is several round trips
 * wide. Every async callback therefore checks an `alive` flag first, cleared
 * on the row's `destroy`: without it a late reply would relabel a disposed
 * button and arm a watchdog that outlives the destroy handler and later
 * fires on a disposed actor. Same pattern as prefs.js.
 *
 * STYLING — why the enable button's class list reads
 * `button default usbee-start-button`, why "Start once" reads
 * `button usbee-start-button`, and why shortening either back to the
 * project class alone reintroduces a bug (quick task 260915-unf). Selector positions below are from Shell 50.1's
 * gnome-shell-{dark,light}.css, read out of
 * /usr/share/gnome-shell/gnome-shell-theme.gresource.
 *
 * The bug: this button's ancestor is the `reactive: false` PopupMenuItem
 * built by buildStateItem. St maps `reactive === false` onto the
 * `:insensitive` pseudo-class, so that ancestor matches the theme's
 * `.popup-menu-item:insensitive` (:967), which sets a dimmed foreground —
 * `st-transparentize(#ffffff, 0.5)` dark, `st-transparentize(#222226, 0.6)`
 * light. `color` INHERITS, and the project class declared none, so the label
 * rendered at the Shell's own 50% disabled dim. The button was always
 * genuinely live (`reactive: true` below) — it worked when clicked and read
 * as deactivated, which is the worst of both.
 *
 * The cure is a class that carries an explicit `color` of its own. The theme
 * has two, and they are the theme's so they are correct in light, dark and
 * high-contrast without USBee naming a single colour:
 *   - `.button` (:60) — `color: #ffffff` dark / `#222226` light, plus a real
 *     background, hover and focus ring. This alone defeats the inheritance,
 *     which is also why the fix degrades safely: on an older theme lacking
 *     the accent rule below, the worst case is an ordinary-looking button,
 *     never a dim one. Nothing here depends on `.default` existing.
 *   - `.button.default` (:148) — `color: -st-accent-fg-color;
 *     background-color: -st-accent-color`: the accent-filled
 *     suggested-action treatment, following the user's chosen GNOME accent.
 *     That declaration lives in the THEME, so USBee never names
 *     `-st-accent-color` itself and does not rely on St resolving an accent
 *     token inside an extension stylesheet.
 *
 * Two buttons, one accent (quick task 261207-f8w, ID-02): "Start and enable
 * at login" carries `button default`, because enabling is the recommended
 * path — the project's own install and setup commands both enable the unit.
 * "Start once" carries plain `.button`, which already supplies the explicit
 * theme `color`, so it does NOT regress to the inherited dim fixed above; it
 * is simply the un-accented secondary choice.
 *
 * `.button.default:insensitive` (:166) and `.button:insensitive` are the
 * rules that mark the in-flight state, once a click handler below drops
 * `reactive` on both buttons. For the accented one that is
 * `st-transparentize(-st-accent-fg-color, 0.5)` over a darkened accent
 * ground in dark, 0.6 over a lightened one in light. The retired local
 * `:insensitive` override used the very same 50% dim the enabled state was
 * already inheriting, so the "Starting…" state it claimed to mark was
 * indistinguishable from idle.
 *
 * Shape is the theme's too (`.button` :43 — 8px radius, bold text), with one
 * wrinkle worth knowing: `.quick-settings .button` (:2061) is more specific
 * and overrides padding to 10.5px. That is the padding the Shell's own Quick
 * Settings buttons carry, so inheriting it is right here.
 *
 * Consequently stylesheet.css declares NO colour, background or hover for
 * either button — see the comment block standing where its three rules were.
 * Its existing `.usbee-empty-state-start { spacing: 6px }` already spaces
 * the vertical stack.
 *
 * @returns {St.BoxLayout}
 */
function buildStartRow() {
    const box = new St.BoxLayout({
        vertical: true,
        x_expand: true,
        style_class: 'usbee-empty-state-start',
    });

    // Both buttons: `button` (and `default` on the enable one) are the SHELL
    // THEME's classes — they carry the explicit `color` that stops a button
    // inheriting the insensitive dim from its non-reactive ancestor, and the
    // accent fill. See the STYLING section above before shortening either
    // string. `usbee-start-button` stays as a named project hook. FILL, not
    // START: each button takes the full row width, so the two read as one
    // stacked choice.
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

    // Same teardown contract as buildCopyRow (T-ke2-04): the popover
    // section is destroyed on every rebuild, and a surviving timer would
    // raise GLib-CRITICAL on the lock/unlock cycle.
    const pending = new Set();

    // ID-09: cleared on destroy, checked first by every async callback, so a
    // reply that lands after a popover rebuild touches nothing.
    let alive = true;

    // Pressing either button makes BOTH inert; only the pressed one says so.
    const setBusy = pressed => {
        startOnceButton.reactive = false;
        enableButton.reactive = false;
        pressed.label = _('Starting…');   // U+2026
        status.visible = false;
    };

    const setIdle = () => {
        startOnceButton.reactive = true;
        enableButton.reactive = true;
        startOnceButton.label = _('Start once');
        enableButton.label = _('Start and enable at login');
    };

    // systemd took the start job. Give the daemon a moment to own its bus
    // name; if this timer ever fires, it didn't.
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
 * The scaffold every state item shares: a PopupMenuItem with a bold title
 * over the state's own content.
 *
 * The item is `reactive: false`, since there is nothing to activate on it; a
 * reactive child such as a button still works. PopupMenuItem always builds a
 * label, which stays empty and hidden here.
 *
 * @param {string} title  Already-translated title.
 * @param {...Clutter.Actor} children  What follows the title, top to bottom.
 * @returns {PopupMenu.PopupMenuItem}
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

/**
 * Build the daemon-installed-but-stopped empty state. Returns a
 * PopupMenu.PopupMenuItem.
 *
 * Reached when a usbeehived.service unit file exists but nothing owns
 * org.usbeehive.Devices. Since the unit is there, starting it is a button
 * press rather than a trip to a terminal (quick task 260910-myu).
 *
 * Quick task 260915-unf: this item is now title + body + start buttons only.
 * The manual shell fallback it used to print in full lives in the sibling
 * buildEmptyStateDetailsItem disclosure — a panel that leads with a terminal
 * command undersells the one-click buttons sitting right above it. Both items
 * are added by populateEmptyState in src/popover.js.
 *
 * Quick task 261207-f8w: the single Start button became two — "Start once"
 * for this session only, and "Start and enable at login" for every login
 * (see buildStartRow).
 */
export function buildEmptyStateItem() {
    return buildStateItem(
        _('usbeehive daemon not running'),
        buildWrappedLabel(
            _('usbeehive is installed. Start it and this list will populate '
              + 'automatically.')),
        buildStartRow());
}

/**
 * Build the "Show details" disclosure that accompanies the daemon-stopped
 * state above. Returns a collapsed PopupMenu.PopupSubMenuMenuItem.
 *
 * A SIBLING item in the same section, never a child of the state item —
 * populateEmptyState in src/popover.js adds the state item first and this
 * one second.
 *
 * Quick task 260915-unf. The systemctl line used to be printed in full in
 * the default view, immediately below a Start button; leading with a raw
 * terminal command is what made the button look like the afterthought.
 *
 * Quick task 261207-f8w. `systemctl --user enable --now usbeehived` is now
 * exactly what the "Start and enable at login" button does, through
 * systemd's D-Bus interface instead of a terminal. The command stays as
 * that button's terminal form: a manual fallback when the button reports a
 * failure, and a plain statement of what the button does for a user who
 * wants to know before pressing it. The hint says so — the old hint framed
 * the command as the only way to start the daemon with every session, which
 * the buttons have made untrue. It stays reachable, one click away instead
 * of zero.
 *
 * Implemented as a PopupSubMenuMenuItem rather than a hand-rolled St.Button
 * expander: that inherits the standard expander triangle, `.popup-sub-menu`
 * theming and keyboard navigation for free, and this repo already proves the
 * pattern twice (buildOptionsSection and buildDeviceRow in src/popover.js).
 *
 * Constructed with wantIcon false, so no icon slot exists and `.icon` must
 * never be touched on this item — contrast buildOptionsSection, which passes
 * true and then sets one.
 *
 * @returns {PopupMenu.PopupSubMenuMenuItem}
 */
export function buildEmptyStateDetailsItem() {
    // Translators: label on a collapsed row that reveals the manual shell
    // command for starting the daemon. This is a disclosure control — it
    // names what expanding the row shows, and is not an instruction.
    const item = new PopupMenu.PopupSubMenuMenuItem(_('Show details'), false);

    // buildCommandRow returns a bare St.BoxLayout, which a sub-menu cannot
    // hold directly — wrap it in a non-reactive menu item, the same shape the
    // detail panel uses in popover.js buildDeviceRow. The copy button inside
    // stays focusable and clickable: a reactive child inside a
    // `reactive: false` item works.
    const wrapper = new PopupMenu.PopupBaseMenuItem({
        reactive: false,
        can_focus: false,
    });

    const box = new St.BoxLayout({
        vertical: true,
        x_expand: true,
        style_class: 'usbee-empty-state-body',
    });

    // The hint travels with the command it introduces — it says nothing on
    // its own.
    // Translators: introduces a shell command. The quoted part is the label
    // of a button in the same panel and must match the translation of
    // "Start and enable at login" exactly.
    box.add_child(buildWrappedLabel(
        _('From a terminal, the same as “Start and enable at login”:')));
    box.add_child(buildCommandRow(SYSTEMCTL_CMD));

    wrapper.add_child(box);
    item.menu.addMenuItem(wrapper);

    return item;
}

/**
 * Build the binary-installed-but-service-not-set-up empty state. Returns a
 * PopupMenu.PopupMenuItem.
 *
 * Reached when `usbeehived` resolves on PATH but no unit file exists
 * anywhere — i.e. `cargo install usbeehive` has been run and
 * `usbeehived --install-service` has not (quick task 260910-myu). Before
 * this state existed, these users were shown "usbeehive not installed" and
 * a `cargo install` they had already completed.
 *
 * There is nothing to Start: with no unit, StartUnit can only fail. The one
 * useful action is SETUP_CMD.
 */
export function buildServiceNotSetUpItem() {
    return buildStateItem(
        _('usbeehive service not set up'),
        buildWrappedLabel(
            _('usbeehive is installed but has no systemd service yet. Run this '
              + 'once, and this list will populate automatically:')),
        buildCommandRow(SETUP_CMD));
}

/**
 * Build the daemon-not-installed empty-state row. Returns a PopupMenu.PopupMenuItem.
 *
 * Distinct from buildEmptyStateItem() and buildServiceNotSetUpItem(): NO
 * usbeehived.service unit file exists in any systemd user-unit search path
 * AND `usbeehived` does not resolve on PATH (see src/service-probe.js
 * probeInstallState). This is the only one of the three states where
 * `cargo install` is genuinely the user's next move.
 *
 * Quick task 260910-myu narrowed exactly that. The unit-file probe used to
 * miss $XDG_CONFIG_HOME/systemd/user — where usbeehive's own installer
 * writes — so this state also swallowed every merely-stopped daemon and
 * told well-installed users to install what they already had.
 *
 * Wired from src/tile.js _rebuildPopover() via populateNotInstalledState
 * in src/popover.js (quick task 260526-i7q).
 */
export function buildDaemonNotInstalledItem() {
    return buildStateItem(
        _('usbeehive not installed'),
        // Quick task 260905-b0s §D-7: the command used to be only
        // `usbeehived --install-service`, i.e. step two of three.
        buildWrappedLabel(
            _('Install usbeehive, then start it. This list will populate '
              + 'automatically:')),
        buildCommandRow(INSTALL_CMD));
}

/**
 * Build the daemon-out-of-date empty-state row. Returns a PopupMenu.PopupMenuItem.
 *
 * Distinct from buildEmptyStateItem() — the daemon is reachable on the bus
 * but its Version property is below MIN_USBEEHIVE_VERSION (COMPAT-02). The
 * user is expected to upgrade the usbeehive binary themselves first (the
 * extension cannot do that — EGO PACK-05 forbids binary installs); the hint
 * copy reminds them to restart the unit after the cargo install completes.
 *
 * Quick task 260526-i7q: the copy-pasteable entry is now the actual update
 * command rather than the post-upgrade restart command, which was the wrong
 * actionable bit.
 *
 * Quick task 260821-ke2: the item now states BOTH the version USBee
 * requires and the version it actually detected, so a user whose daemon is
 * demonstrably running has a diagnosable fact instead of a dead end. The
 * command line is copy-pasteable and carries a copy button, and the command
 * itself (UPDATE_CMD) now restarts the user unit after `cargo install` so
 * the upgrade takes effect without a re-login.
 *
 * Wired from tile.js via populateOutOfDateState(section, detectedVersion)
 * when store.daemonState is DaemonState.OUT_OF_DATE (see ADR).
 *
 * @param {string} detectedVersion  Version the daemon reported. Empty when
 *   the Version property was missing or unreadable, in which case the label
 *   says "unknown" — which is itself the useful diagnosis.
 */
export function buildDaemonOutOfDateItem(detectedVersion = '') {
    // T-ke2-01: `detectedVersion` is bus data — any session process can own
    // org.usbeehive.Devices and report an arbitrary Version string. Clamp it
    // before rendering. St.Label does not enable Pango markup, so the clamp
    // is the whole mitigation here (prefs.js additionally markup-escapes,
    // because Adwaita subtitles DO parse markup).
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
 * Build the daemon-is-NEWER-than-the-extension empty-state row (quick task
 * 260905-b0s §D-7). Returns a PopupMenu.PopupMenuItem.
 *
 * usbeehive has cut its D-Bus interface generation four times in four
 * months, and every cut keeps the bus name and object path. So a future
 * daemon owns the name USBee watches while exposing nothing the proxy for
 * the generation USBee targets can call: the `Version` read fails, the gate fails closed,
 * and — before this state existed — the popover told the user their
 * *daemon* was out of date and offered a `cargo install` that would have
 * changed nothing.
 *
 * Deliberately carries NO shell command. USBee is distributed as a GitHub
 * release and nothing updates it automatically, so the item shows the address
 * of the latest one, with a button that copies it. A new version loads at the
 * next login.
 *
 * @param {string} projectUrl  The `url` of the extension's own metadata.json,
 *   never bus data.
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
