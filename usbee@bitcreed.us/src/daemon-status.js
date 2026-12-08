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

// Minimum supported usbeehive daemon version. usbeehive 0.13.0 is the first
// daemon serving org.usbeehive.Devices6 (usbeehive DBUS-V6-CONSUMER-SPEC.md
// section 9.1): six core strings plus an `a{sv}` sections dictionary per
// entry, verdicts as data, and the VerdictChanged / DevicesChanged signal
// pair. A 0.12.x daemon serves only the previous interface generation, so it
// exposes no Devices6 `Version`: the read fails, the gate fails closed to
// OUT_OF_DATE (populateOutOfDateState), and the generation probe finds
// nothing above the previous generation, so the state stays there.
export const MIN_USBEEHIVE_VERSION = '0.13.0';

// The command a user must run to get a new-enough daemon. `cargo install`
// replaces the binary on disk, but the already-running user unit keeps
// serving the old code until it is restarted — hence the second half.
// Displayed and copied only; never executed (D-18 / EGO PACK-05).
// It already meets MIG-02 unchanged: `cargo install usbeehive` installs the
// newest crates.io release, which serves Devices6 from 0.13.0 on. That
// release must be published before the USBee release ships (consumer spec
// section 10, step 11).
export const UPDATE_CMD =
    'cargo install usbeehive --features=dbus && systemctl --user restart usbeehived';

// The full install chain, for the state where no systemd user unit exists
// on disk at all. Reaching that state usually means the *binary* is missing
// too, so showing only `usbeehived --install-service` was step two of three
// (quick task 260905-b0s §D-7). Displayed and copied only; never executed.
export const INSTALL_CMD =
    'cargo install usbeehive --features=dbus && usbeehived --install-service '
    + '&& systemctl --user enable --now usbeehived';

// The tail of INSTALL_CMD, for the state where the `usbeehived` binary is
// already on PATH but no systemd unit exists — i.e. `cargo install` has
// been run and `--install-service` has not (quick task 260910-myu). Telling
// this user to `cargo install` again is the exact complaint that motivated
// the state split. Displayed and copied only; never executed.
export const SETUP_CMD =
    'usbeehived --install-service && systemctl --user enable --now usbeehived';

// The interface generation this build's proxy speaks:
// org.usbeehive.Devices<N>, here Devices6. usbeehive has cut the interface
// repeatedly, and each cut renames the interface while KEEPING the bus name
// and object path — so a future daemon that serves only a newer generation
// owns the name USBee watches while exposing nothing USBee can call, and the
// Version read fails. Distinguishing that from "the daemon is ancient" is
// what DaemonState.TOO_NEW exists for; see
// DBusClient._probeInterfaceGeneration.
export const IFACE_GENERATION = 6;

/**
 * The daemon's lifecycle state as seen by USBee. Owned by DeviceStore;
 * every surface (tile pill, popover routing) reads it from there so the
 * pill and the popover cannot disagree.
 *
 *   RUNNING     — on the bus, version accepted by the gate.
 *   STOPPED     — not on the bus (never started, or exited).
 *   OUT_OF_DATE — on the bus, but Version failed isVersionAtLeast.
 *   TOO_NEW     — on the bus, Version unreadable, and introspection found a
 *                 HIGHER org.usbeehive.Devices<N> generation than this build
 *                 speaks. The user must update USBee, not usbeehive.
 */
export const DaemonState = Object.freeze({
    RUNNING:     'running',
    STOPPED:     'stopped',
    OUT_OF_DATE: 'out-of-date',
    TOO_NEW:     'too-new',
});

/**
 * True iff the daemon is present but its first device snapshot has not landed
 * yet — the transient window between `setDaemonRunning(true)` and the
 * `ListDevices` reply (src/dbus-client.js `_snapshotImmediate`, deliberately
 * not awaited). Without this distinction the store looks identical to a
 * genuinely empty bus and the tile asserts "Nothing connected" about devices
 * nobody has counted (quick task 260915-ung).
 *
 * Deliberately NOT a fifth DaemonState value. DaemonState answers "what is
 * the daemon's liveness/version status"; "have we heard back yet" is a
 * different question, and one that is only meaningful while RUNNING. A fifth
 * value would also read as not-running in DeviceStore.daemonRunning, which
 * DBusClient._onProxyOwnerAcquired guards on to stay idempotent — a STARTING
 * state there would re-drive a second snapshot.
 *
 * Fails closed the way the rest of this module does: any state other than
 * RUNNING is never awaiting, so an unknown future state cannot strand a
 * surface in the loading copy. `snapshotReceived !== true` rather than
 * `!snapshotReceived` so an undefined field on an older store double reads as
 * "not yet", not as an error.
 *
 * @param {string} daemonState        A DaemonState value.
 * @param {boolean} snapshotReceived  Whether a snapshot has landed since the
 *   last daemon lifecycle transition.
 * @returns {boolean}
 */
export function isAwaitingFirstSnapshot(daemonState, snapshotReceived) {
    return daemonState === DaemonState.RUNNING && snapshotReceived !== true;
}

/**
 * True iff the popover should show its Options submenu (quick task
 * 261207-f8x). The Options switches filter the device list, and only RUNNING
 * renders one:
 *
 *   STOPPED     — not on the bus. Covers not installed, unit missing and
 *                 installed-but-stopped; all three share the tile's default
 *                 routing branch and render an empty state.
 *   OUT_OF_DATE,
 *   TOO_NEW     — on the bus but rejected; each renders a single state item.
 *
 * Any other value fails closed (hidden), so an unknown future state shows
 * nothing it has not opted into.
 *
 * Deliberately ignores the first-snapshot flag: the daemon has appeared at
 * `setDaemonRunning(true)`, so Options is back during the Loading… window.
 * The tile's filter handler already does nothing in that window, and the
 * loading→loaded repaint picks up the live filter values.
 *
 * @param {string} daemonState  A DaemonState value.
 * @returns {boolean}
 */
export function showsOptionsSubmenu(daemonState) {
    return daemonState === DaemonState.RUNNING;
}

/**
 * Fail-closed lexical-tuple semver compare. Returns true iff
 * `actual >= minimum`.
 *
 * Any parse failure returns false — the gate routes to 'daemon-too-old'
 * rather than throwing or proceeding optimistically
 * (04-01-ADR-daemon-version-gate step 4). Moved here verbatim from
 * src/dbus-client.js so the Shell process, the prefs process and the
 * tests all share one implementation; the logic is unchanged.
 *
 * @param {*} actual   Version string reported by the daemon.
 * @param {*} minimum  Version string USBee requires.
 * @returns {boolean}
 */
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
