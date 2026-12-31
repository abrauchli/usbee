// SPDX-License-Identifier: GPL-3.0-or-later
// src/service-probe.js
//
// "Is usbeehive installed, and can we start it — and enable it at login?" —
// the one place that answers those questions and asks systemd to act on
// them, shared by the Shell process, the preferences process and bare-gjs
// CI. It also answers which interface generation the object on the bus serves
// (queryInterfaceGeneration), so the Shell and the preferences agree on which
// side is outdated.
//
// IMPORT CONTRACT (quick task 260910-myu). This module may import
// `gi://Gio` and `gi://GLib` and NOTHING else. In particular:
//
//   - no `resource:///org/gnome/shell/...` URI, because prefs.js runs in
//     a process where those do not resolve at all, and
//   - no gettext, for the same reason. Every user-visible string about
//     this module's results is composed by the caller, in whichever
//     process it lives.
//
// That makes it one tier below src/daemon-status.js (which imports
// literally nothing) and still loadable in all three environments.
// tests/service-probe.test.js asserts the contract against this source.
//
// WHY THIS MODULE EXISTS — the bug it fixes:
//
// src/empty-state.js used to decide "is usbeehive installed?" by stat()ing
// three paths, one of which was `$XDG_DATA_HOME/systemd/user`. usbeehive's
// own installer does not write there. `user_unit_dir()` in
// ../usbeehive/src/bin/usbeehived.rs returns `$XDG_CONFIG_HOME/systemd/user`
// (falling back to `$HOME/.config/systemd/user`) — systemd's HIGHEST
// priority user-unit search path, and the one path the list omitted. Result:
// a user with a correctly installed, merely stopped daemon was told
// usbeehive was "not installed" and pointed at a `cargo install` they had
// already run.
//
// Two further corrections come with it:
//
//   1. Installed-ness is not a boolean. "binary on PATH but no unit file"
//      is a real, common state — it is what you get after `cargo install`
//      but before `usbeehived --install-service` — and it needs its own
//      advice. Hence InstallState, not a bool.
//   2. A path list is a guess about systemd's configuration. systemd knows
//      the answer for certain, so refreshInstallStateAsync() asks it and
//      corrects the cache. The sync probe stays because popover rebuild is
//      synchronous and D-15 forbids sync D-Bus on the Shell's main loop;
//      the async correction lands in time for the next popover open.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

// systemd's user manager, on the SESSION bus: no privilege escalation, polkit prompt or subprocess.
export const SYSTEMD_BUS_NAME = 'org.freedesktop.systemd1';
export const SYSTEMD_OBJECT_PATH = '/org/freedesktop/systemd1';
export const SYSTEMD_MANAGER_IFACE = 'org.freedesktop.systemd1.Manager';

// Both names are fixed by usbeehive, never user-supplied.
export const USBEEHIVE_UNIT = 'usbeehived.service';
export const USBEEHIVE_BINARY = 'usbeehived';

/**
 * SERVICE_MISSING: `cargo install` happened but `--install-service` did not, so the fix is
 * SETUP_CMD.
 */
export const InstallState = Object.freeze({
    NOT_INSTALLED:   'not-installed',
    SERVICE_MISSING: 'service-missing',
    INSTALLED:       'installed',
});

/**
 * User-unit directories in systemd's lookup order (systemd.unit(5)); the first is where
 * `usbeehived --install-service` writes. Runtime paths are left to the async query.
 */
export const UNIT_SEARCH_PATHS = [
    `${GLib.get_user_config_dir()}/systemd/user/${USBEEHIVE_UNIT}`,
    `/etc/systemd/user/${USBEEHIVE_UNIT}`,
    `${GLib.get_user_data_dir()}/systemd/user/${USBEEHIVE_UNIT}`,
    `/usr/local/share/systemd/user/${USBEEHIVE_UNIT}`,
    `/usr/share/systemd/user/${USBEEHIVE_UNIT}`,
    `/usr/local/lib/systemd/user/${USBEEHIVE_UNIT}`,
    `/usr/lib/systemd/user/${USBEEHIVE_UNIT}`,
];

// Short enough that a fresh `--install-service` shows without restarting gnome-shell.
const PROBE_CACHE_TTL_US = 30 * GLib.USEC_PER_SEC;

let _cachedState = null;
let _cachedAt = 0;

// systemd can know a unit stat() cannot find, so a yes outlives the cache. A no is not remembered:
// it would hide a freshly installed unit.
let _systemdSawUnit = false;

/**
 * A unit file wins over a missing binary: systemd reports a missing ExecStart more precisely
 * than we could.
 */
export function classifyInstall(hasUnit, hasBinary) {
    if (hasUnit) return InstallState.INSTALLED;
    if (hasBinary) return InstallState.SERVICE_MISSING;
    return InstallState.NOT_INSTALLED;
}

/**
 * A synchronous stat() is fine here: only sync D-Bus and network calls must stay off the
 * Shell's main loop.
 */
function unitFileExists() {
    for (const path of UNIT_SEARCH_PATHS) {
        if (Gio.File.new_for_path(path).query_exists(null))
            return true;
    }
    return false;
}

/** Cached; installed when systemd has reported the unit or stat() finds its file. */
export function probeInstallState() {
    const now = GLib.get_monotonic_time();
    if (_cachedState !== null && (now - _cachedAt) < PROBE_CACHE_TTL_US)
        return _cachedState;

    const state = classifyInstall(
        _systemdSawUnit || unitFileExists(),
        GLib.find_program_in_path(USBEEHIVE_BINARY) !== null);

    _cachedState = state;
    _cachedAt = now;
    return state;
}

/**
 * Call after anything that may change the answer, such as a successful StartUnit or the daemon
 * appearing or vanishing.
 */
export function invalidateInstallCache() {
    _cachedState = null;
    _cachedAt = 0;
    _systemdSawUnit = false;
}

/** `Gio.DBusError` is an enum, so `instanceof` on it throws; guard on GLib.Error. Never throws. */
function remoteErrorName(e) {
    try {
        if (!(e instanceof GLib.Error)) return null;
        if (!Gio.DBusError.is_remote_error(e)) return null;
        return Gio.DBusError.get_remote_error(e);
    } catch {
        return null;
    }
}

/**
 * FileNotFound is the negative answer, not an error to log. `onAnswer` gets null when systemd
 * could not be asked.
 */
function queryUnitFile(onAnswer) {
    Gio.DBus.session.call(
        SYSTEMD_BUS_NAME,
        SYSTEMD_OBJECT_PATH,
        SYSTEMD_MANAGER_IFACE,
        'GetUnitFileState',
        new GLib.Variant('(s)', [USBEEHIVE_UNIT]),
        new GLib.VariantType('(s)'),
        Gio.DBusCallFlags.NONE,
        -1,
        null,
        (bus, res) => {
            let hasUnit = true;
            try {
                bus.call_finish(res);
            } catch (e) {
                hasUnit = remoteErrorName(e) === 'org.freedesktop.DBus.Error.FileNotFound'
                    ? false : null;
            }
            onAnswer(hasUnit);
        });
}

/**
 * Authoritative (drop-ins, linked units) but async, so the next probeInstallState() sees it. If
 * systemd cannot be asked, the stat() answer stands. `query` is for tests.
 */
export function refreshInstallStateAsync(onSettled = null, query = queryUnitFile) {
    query(hasUnit => {
        if (hasUnit === null) {
            if (onSettled) onSettled(probeInstallState());
            return;
        }
        _systemdSawUnit = hasUnit;
        const state = classifyInstall(
            hasUnit,
            GLib.find_program_in_path(USBEEHIVE_BINARY) !== null);
        _cachedState = state;
        _cachedAt = GLib.get_monotonic_time();
        if (onSettled) onSettled(state);
    });
}

/**
 * Tells a daemon newer than this build from one too old. Only the integer leaves: the bus owner
 * wrote the XML, so none of its text may reach the UI.
 */
export function queryInterfaceGeneration(conn, busName, objectPath, onDone) {
    conn.call(
        busName, objectPath,
        'org.freedesktop.DBus.Introspectable', 'Introspect',
        null, new GLib.VariantType('(s)'),
        Gio.DBusCallFlags.NONE, 2000, null,
        (source, res) => {
            let xml = '';
            try {
                [xml] = source.call_finish(res).deepUnpack();
            } catch {
                // Nothing to log: an unreachable Introspect on an object that
                // just failed to give its Version is not news.
            }
            const generations = [...xml.matchAll(/org\.usbeehive\.Devices(\d+)/g)]
                .map(m => Number.parseInt(m[1], 10));
            onDone(generations.length > 0 ? Math.max(...generations) : null);
        });
}

/**
 * The call path to systemd's user manager that the tests replace, as CI has none.
 * queryUnitFile() does not use it: it needs the raw GError.
 */
function callManager(method, params, replyType, onReply) {
    Gio.DBus.session.call(
        SYSTEMD_BUS_NAME,
        SYSTEMD_OBJECT_PATH,
        SYSTEMD_MANAGER_IFACE,
        method,
        params,
        new GLib.VariantType(replyType),
        Gio.DBusCallFlags.NONE,
        -1,
        null,
        (bus, res) => {
            let reply;
            try {
                reply = bus.call_finish(res);
            } catch (e) {
                // strip_remote_error() rewrites the message in place, leaving the half a user can
                // act on.
                try {
                    if (e instanceof GLib.Error)
                        Gio.DBusError.strip_remote_error(e);
                } catch {
                    // Leave the message as-is; it is still better than nothing.
                }
                onReply(e?.message ?? String(e), null);
                return;
            }
            onReply(null, reply.deepUnpack());
        });
}

function requestStart(call, onReply) {
    // 'replace' swaps out a conflicting queued job, as `systemctl --user start` does.
    call('StartUnit',
        new GLib.Variant('(ss)', [USBEEHIVE_UNIT, 'replace']),
        '(o)',
        onReply);
}

/**
 * A D-Bus call, not a subprocess, which EGO reviewers flag. Success only means systemd queued
 * the job, so callers must confirm the daemon reached the bus. prefs.js relies on `onDone`
 * getting null or a message.
 */
export function startDaemonUnit(onDone, call = callManager) {
    requestStart(call, error => {
        if (error) {
            onDone(error);
            return;
        }
        invalidateInstallCache();
        onDone(null);
    });
}

/** A failure at RELOAD or START leaves the unit enabled at login, which the user must be told. */
export const EnableStep = Object.freeze({
    ENABLE:         'enable',
    NOT_ENABLEABLE: 'not-enableable',
    RELOAD:         'reload',
    START:          'start',
});

/**
 * `enable --now` over D-Bus. Neither runtime (survives reboot) nor forced (a conflicting
 * symlink is reported). No [Install] section stops it: "at login" must not degrade to "start
 * once".
 */
export function enableAndStartDaemonUnit(onDone, call = callManager) {
    const start = () => {
        requestStart(call, error => {
            if (error) {
                onDone({step: EnableStep.START, message: error});
                return;
            }
            invalidateInstallCache();
            onDone(null);
        });
    };

    call('EnableUnitFiles',
        new GLib.Variant('(asbb)', [[USBEEHIVE_UNIT], false, false]),
        '(ba(sss))',
        (error, reply) => {
            if (error) {
                onDone({step: EnableStep.ENABLE, message: error});
                return;
            }

            const carriesInstallInfo = Boolean(reply?.[0]);
            const changes = Array.isArray(reply?.[1]) ? reply[1] : [];
            if (!carriesInstallInfo && changes.length === 0) {
                onDone({step: EnableStep.NOT_ENABLEABLE, message: ''});
                return;
            }
            invalidateInstallCache();

            if (changes.length === 0) {
                start();
                return;
            }
            call('Reload', null, '()', reloadError => {
                if (reloadError) {
                    onDone({step: EnableStep.RELOAD, message: reloadError});
                    return;
                }
                start();
            });
        });
}
