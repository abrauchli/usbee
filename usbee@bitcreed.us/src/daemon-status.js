// SPDX-License-Identifier: GPL-3.0-or-later
// Zero imports: it loads in gnome-shell, in prefs and under bare gjs (a test asserts it). So no
// gettext strings here.

// First usbeehive with Devices6; older ones have no `Version` there, so the gate fails closed.
export const MIN_USBEEHIVE_VERSION = '0.13.0';

// The restart matters: the running unit keeps the old binary. Displayed and copied, never executed.
export const UPDATE_CMD =
    'cargo install usbeehive --features=dbus && systemctl --user restart usbeehived';

// Displayed and copied, never executed.
export const INSTALL_CMD =
    'cargo install usbeehive --features=dbus && usbeehived --install-service '
    + '&& systemctl --user enable --now usbeehived';

// For `usbeehived` on PATH without a unit. Never executed.
export const SETUP_CMD =
    'usbeehived --install-service && systemctl --user enable --now usbeehived';

// Each generation renames only the interface, so a newer daemon owns the name yet fails the Version
// read.
export const IFACE_GENERATION = 6;

/** TOO_NEW: USBee, not usbeehive, must be updated. */
export const DaemonState = Object.freeze({
    RUNNING:     'running',
    STOPPED:     'stopped',
    OUT_OF_DATE: 'out-of-date',
    TOO_NEW:     'too-new',
});

/** Not a DaemonState: it would read as not running and trigger a second snapshot. */
export function isAwaitingFirstSnapshot(daemonState, snapshotReceived) {
    return daemonState === DaemonState.RUNNING && snapshotReceived !== true;
}

export function showsOptionsSubmenu(daemonState) {
    return daemonState === DaemonState.RUNNING;
}

/** A parse failure returns false, so the gate fails closed. */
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
