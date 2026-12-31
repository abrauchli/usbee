// SPDX-License-Identifier: GPL-3.0-or-later
// src/daemon-status.js
//
// Daemon version gate + daemon lifecycle vocabulary, shared by BOTH
// processes and by bare-gjs CI.
//
// THIS MODULE MUST HAVE ZERO IMPORTS — no gi:// modules, no gettext, no
// relative imports. That is the only shape which loads in all three of:
//
//   1. the gnome-shell process (src/dbus-client.js, src/device-store.js,
//      src/tile.js, src/empty-state.js),
//   2. the gnome-shell-extension-prefs process (prefs.js), where the
//      `resource:///org/gnome/shell/extensions/extension.js` URI does not
//      resolve at all, and
//   3. bare `gjs -m tests/*.test.js` in CI, which has no gnome-shell
//      resources mapped.
//
// Adding any import here silently breaks tests/dbus-client.test.js and
// tests/daemon-status.test.js in CI, and breaks the preferences window at
// load time. tests/daemon-status.test.js asserts the no-import property
// directly against this file's source.
//
// Consequently: no user-visible string lives here. `_()` needs gettext,
// which needs one of the two process-specific import paths. UPDATE_CMD is
// a literal shell command, not prose, so it is not translated.

// 0.13.0 is the first usbeehive serving org.usbeehive.Devices6; an older daemon has no Devices6
// `Version`, so the gate fails closed to OUT_OF_DATE.
export const MIN_USBEEHIVE_VERSION = '0.13.0';

// The restart matters: the running user unit keeps serving the old binary after `cargo install`.
// Displayed and copied only, never executed.
export const UPDATE_CMD =
    'cargo install usbeehive --features=dbus && systemctl --user restart usbeehived';

// For when no systemd user unit exists, which usually means the binary is missing too. Displayed
// and copied only, never executed.
export const INSTALL_CMD =
    'cargo install usbeehive --features=dbus && usbeehived --install-service '
    + '&& systemctl --user enable --now usbeehived';

// For when `usbeehived` is on PATH but has no systemd unit. Displayed and copied only, never
// executed.
export const SETUP_CMD =
    'usbeehived --install-service && systemctl --user enable --now usbeehived';

// usbeehive renames the interface on each generation but keeps bus name and object path, so a newer
// daemon owns the name yet fails the Version read.
export const IFACE_GENERATION = 6;

/**
 * DeviceStore owns it; tile pill and popover both read it there so they cannot disagree.
 * TOO_NEW: the daemon serves a higher interface generation, so USBee, not usbeehive, must be
 * updated.
 */
export const DaemonState = Object.freeze({
    RUNNING:     'running',
    STOPPED:     'stopped',
    OUT_OF_DATE: 'out-of-date',
    TOO_NEW:     'too-new',
});

/**
 * On the bus but the first ListDevices reply is not in yet, so an empty list is not "Nothing
 * connected". Not a DaemonState value: it would read as not running and trigger a second
 * snapshot.
 */
export function isAwaitingFirstSnapshot(daemonState, snapshotReceived) {
    return daemonState === DaemonState.RUNNING && snapshotReceived !== true;
}

/**
 * Only RUNNING renders the device list the Options switches filter; unknown states hide them.
 * Ignores the first-snapshot flag, so Options shows during Loading….
 */
export function showsOptionsSubmenu(daemonState) {
    return daemonState === DaemonState.RUNNING;
}

/** True iff actual >= minimum; any parse failure returns false, so the gate fails closed. */
export function isVersionAtLeast(actual, minimum) {
    const parse = v => {
        if (typeof v !== 'string') return null;
        const parts = v.split('.').map(s => Number.parseInt(s, 10));
        if (parts.length !== 3 || parts.some(n => !Number.isInteger(n) || n < 0))
            return null;
        return parts;
    };
    const a = parse(actual);
    const m = parse(minimum);
    if (!a || !m) return false;
    for (let i = 0; i < 3; i++) {
        if (a[i] > m[i]) return true;
        if (a[i] < m[i]) return false;
    }
    return true;
}
