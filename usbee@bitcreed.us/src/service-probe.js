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

// systemd's user manager. On the SESSION bus — `systemd --user` owns
// org.freedesktop.systemd1 there, exactly as the system manager owns it on
// the system bus. No privilege escalation, no polkit prompt, no subprocess.
export const SYSTEMD_BUS_NAME = 'org.freedesktop.systemd1';
export const SYSTEMD_OBJECT_PATH = '/org/freedesktop/systemd1';
export const SYSTEMD_MANAGER_IFACE = 'org.freedesktop.systemd1.Manager';

// The unit and the binary usbeehive installs. Both names are fixed by
// usbeehive (SERVICE_FILE_NAME / the `usbeehived` bin target); neither is
// user-supplied, so neither is ever interpolated from outside this file.
export const USBEEHIVE_UNIT = 'usbeehived.service';
export const USBEEHIVE_BINARY = 'usbeehived';

/**
 * How far the daemon got towards being runnable.
 *
 *   NOT_INSTALLED   — no unit file anywhere AND no `usbeehived` on PATH.
 *                     The user needs the whole chain (INSTALL_CMD).
 *   SERVICE_MISSING — `usbeehived` is on PATH but no unit file exists.
 *                     `cargo install` happened; `--install-service` did not.
 *                     The user needs SETUP_CMD, not another cargo install.
 *   INSTALLED       — a unit file exists. Starting it is a button press.
 */
export const InstallState = Object.freeze({
    NOT_INSTALLED:   'not-installed',
    SERVICE_MISSING: 'service-missing',
    INSTALLED:       'installed',
});

/**
 * systemd's user-unit search path, in systemd's own lookup order, filtered
 * to the persistent directories a `usbeehived.service` could plausibly live
 * in. `systemd.unit(5)` §"User Unit Search Path" is the reference.
 *
 * The first entry is the one whose absence caused this whole task: it is
 * where `usbeehived --install-service` writes, and it outranks every other
 * entry. tests/service-probe.test.js pins both facts.
 *
 * Transient/generated paths ($XDG_RUNTIME_DIR/systemd/user, /run/systemd/user)
 * are deliberately absent — nothing writes a usbeehived unit there, and
 * refreshInstallStateAsync() covers any exotic location anyway.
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

// The popover is rebuilt on user click, so sub-second freshness is
// pointless — but a user who just ran `usbeehived --install-service` in a
// terminal should see the state flip without restarting gnome-shell. 30 s
// splits that difference, and is inherited unchanged from the boolean probe
// this module replaces.
const PROBE_CACHE_TTL_US = 30 * GLib.USEC_PER_SEC;

let _cachedState = null;
let _cachedAt = 0;

// systemd reported the unit. It can know one that stat() cannot find, so the
// answer has to outlive the cache. Only a yes is remembered: a remembered no
// would hide a unit file the user has just installed.
let _systemdSawUnit = false;

/**
 * Map the two raw facts onto an InstallState. Pure — no I/O, no cache — so
 * the truth table is directly unit-testable under bare gjs.
 *
 * A unit file wins over a missing binary: if the unit exists, `StartUnit`
 * is the right next move and systemd will report the missing ExecStart far
 * more precisely than we could.
 *
 * @param {boolean} hasUnit    A usbeehived.service unit file was found.
 * @param {boolean} hasBinary  `usbeehived` resolves on PATH.
 * @returns {string} one of InstallState.
 */
export function classifyInstall(hasUnit, hasBinary) {
    if (hasUnit) return InstallState.INSTALLED;
    if (hasBinary) return InstallState.SERVICE_MISSING;
    return InstallState.NOT_INSTALLED;
}

/**
 * Does a usbeehived.service unit file exist in any search path?
 *
 * Synchronous local stat() over a small fixed list. Explicitly permitted
 * under D-15, which prohibits synchronous D-Bus and network calls on the
 * Shell's main loop — not local file probes.
 *
 * @returns {boolean}
 */
function unitFileExists() {
    for (const path of UNIT_SEARCH_PATHS) {
        if (Gio.File.new_for_path(path).query_exists(null))
            return true;
    }
    return false;
}

/**
 * The install state, computed synchronously and cached for
 * PROBE_CACHE_TTL_US microseconds. A unit counts as installed when systemd
 * has reported it (refreshInstallStateAsync) or when stat() finds its file.
 *
 * @returns {string} one of InstallState.
 */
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
 * Drop the cached probe result and what systemd last said. Call after an action that could have
 * changed the answer — notably a successful StartUnit, or the daemon
 * appearing on / vanishing from the bus.
 */
export function invalidateInstallCache() {
    _cachedState = null;
    _cachedAt = 0;
    _systemdSawUnit = false;
}

/**
 * The remote D-Bus error name carried by a thrown GError, or null when the
 * throw was not a remote D-Bus error at all.
 *
 * `Gio.DBusError` is an enum, not a class, so `e instanceof Gio.DBusError`
 * throws rather than returning false — the guard has to be on GLib.Error.
 * Everything else here is defensive: a non-D-Bus GError makes
 * is_remote_error() return false, and any surprise is swallowed into null
 * so an error-classification helper can never itself raise.
 *
 * @param {*} e  Whatever the failing call threw.
 * @returns {string|null}
 */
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
 * Ask systemd whether it knows a usbeehived.service unit file.
 *
 * GetUnitFileState raises org.freedesktop.DBus.Error.FileNotFound when no
 * unit file exists — that is the negative answer, not an error to log. Any
 * other failure (no systemd user manager at all, e.g. an exotic session)
 * means systemd could not be asked.
 *
 * @param {(hasUnit: boolean|null) => void} onAnswer  Called exactly once;
 *   null when systemd could not be asked.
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
 * Ask systemd whether it knows a usbeehived.service unit file, and correct
 * the cache with the answer. A yes also holds for the probes after the cache
 * has expired, until systemd says no or invalidateInstallCache() runs.
 *
 * This is the authoritative version of unitFileExists(): systemd resolves
 * its own search path, including drop-ins, `systemctl --user link`ed units
 * and any directory this file does not enumerate. It is async because
 * D-15 forbids blocking the Shell's main loop on D-Bus; the corrected value
 * is picked up by the NEXT probeInstallState() caller, which for the
 * popover means the next time the user opens it.
 *
 * When systemd could not be asked, the cache stays untouched: the local
 * stat() answer is then the best available and is not worse for having asked.
 *
 * @param {(state: string) => void} [onSettled]  Called with the resulting
 *   InstallState once the answer is in. Omitted callers just want the cache
 *   warmed.
 * @param {Function} [query]  Asks systemd, shaped like queryUnitFile. Exists
 *   for tests only; real callers pass nothing.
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
 * Ask an object which generation of the usbeehive interface it serves: the
 * highest N of any org.usbeehive.Devices<N> in its introspection XML. Called
 * when Version is unreadable, to tell a daemon that has moved past this build
 * from one that is too old or is something else.
 *
 * Asynchronous (D-15). A regular expression is enough for one interface name,
 * and only the integer leaves this function: whoever owns the bus name wrote
 * the XML, so none of its text may reach the UI.
 *
 * @param {Gio.DBusConnection} conn
 * @param {string} busName
 * @param {string} objectPath
 * @param {(generation: number|null) => void} onDone  Called exactly once;
 *   null when the call failed or the XML names no such interface.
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
 * One async method call on systemd's user manager — the single transport
 * both start paths below go through, and the one seam the tests replace.
 *
 * It exists as a seam because CI has no systemd user manager: the call
 * SEQUENCE of enableAndStartDaemonUnit (enable, maybe reload, start) is the
 * part worth testing, and it is tested against a fake with this exact
 * signature rather than against a bus that is not there.
 *
 * Always the SESSION bus and always async (D-15: never block the Shell's
 * main loop on D-Bus). queryUnitFile() deliberately does not use
 * this: it needs the raw GError to recognise FileNotFound, and this hands
 * back only the stripped message.
 *
 * @param {string} method              Manager method name.
 * @param {GLib.Variant|null} params   Packed arguments, or null for none.
 * @param {string} replyType           Expected reply signature, e.g. '(o)'.
 * @param {(error: string|null, reply: Array|null) => void} onReply  Called
 *   exactly once: with a human-readable error message and null, or with
 *   null and the deep-unpacked reply tuple.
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
                // Two failures dominate and both are worth showing verbatim:
                //   org.freedesktop.systemd1.NoSuchUnit — no unit installed
                //   org.freedesktop.DBus.Error.ServiceUnknown — no user manager
                //
                // strip_remote_error() rewrites the message in place, turning
                // "GDBus.Error:org.freedesktop.systemd1.NoSuchUnit: Unit
                // usbeehived.service not found." into "Unit usbeehived.service
                // not found." — the half a user can act on.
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

/**
 * Ask systemd to start usbeehived.service. The one place the StartUnit
 * arguments live, shared by both start paths.
 *
 * @param {Function} call     A callManager-shaped transport.
 * @param {(error: string|null, reply: Array|null) => void} onReply
 */
function requestStart(call, onReply) {
    // 'replace' is systemd's ordinary mode: replace any conflicting queued
    // job rather than failing. Matches `systemctl --user start`.
    call('StartUnit',
        new GLib.Variant('(ss)', [USBEEHIVE_UNIT, 'replace']),
        '(o)',
        onReply);
}

/**
 * Start usbeehived.service through systemd's user manager, for this session
 * only — nothing is persisted.
 *
 * A plain async D-Bus method call — deliberately NOT `Gio.Subprocess`
 * running `systemctl --user start`. EGO reviewers treat subprocess spawning
 * from an extension as a red flag; a session-bus method call to a service
 * the user's own session already runs is not one. D-18 / EGO PACK-05
 * forbid USBee *installing* software; they do not forbid asking the user's
 * own service manager to start a unit the user installed and asked for.
 *
 * StartUnit returns as soon as systemd has ENQUEUED the job, so a
 * successful callback means "systemd accepted it", not "the daemon is
 * serving". Callers must confirm the daemon actually reached the bus —
 * src/empty-state.js does that with a watchdog, because "systemd started it
 * and it immediately exited" is precisely the failure a naive button hides.
 *
 * @param {(error: string|null) => void} onDone  Called with null on success
 *   or a human-readable failure message (untranslated — the caller wraps
 *   it, this module has no gettext). prefs.js depends on this string|null
 *   contract.
 * @param {Function} [call]  The transport. Exists for tests only; real
 *   callers pass nothing.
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

/**
 * Which step of enableAndStartDaemonUnit failed — what the caller needs to
 * tell the user, since a failure after the enable means something
 * persistent already changed.
 *
 *   ENABLE         — systemd refused to enable the unit (masked, conflicting
 *                    symlink, no user manager). Nothing changed.
 *   NOT_ENABLEABLE — the unit has no [Install] section, so there is nothing
 *                    "at login" could hook into. Nothing changed and nothing
 *                    was started; "Start once" is the way to run it.
 *   RELOAD         — the unit IS now enabled at login, but systemd refused
 *                    to reload, so it was not started.
 *   START          — the unit IS now enabled at login, but systemd refused
 *                    to start it.
 */
export const EnableStep = Object.freeze({
    ENABLE:         'enable',
    NOT_ENABLEABLE: 'not-enableable',
    RELOAD:         'reload',
    START:          'start',
});

/**
 * Enable usbeehived.service at login, then start it — the D-Bus equivalent
 * of `systemctl --user enable --now usbeehived`.
 *
 * Same no-subprocess rationale as startDaemonUnit: every step is an async
 * method call to the user's own service manager on the session bus, never
 * a forked `systemctl`. Enabling writes symlinks into the user's own
 * systemd configuration through that same manager — reversible with a
 * disable, and not installing software, so D-18 / EGO PACK-05 are
 * unaffected.
 *
 * The chain, stopping at the first failure:
 *   1. EnableUnitFiles([unit], runtime=false, force=false). Not runtime, so
 *      the enable survives a reboot; not forced, so a conflicting symlink is
 *      reported rather than overwritten.
 *   2. If systemd reports no install info and no changes, the unit has no
 *      [Install] section. A button that promises "at login" must not quietly
 *      degrade to "start once", so this stops with NOT_ENABLEABLE.
 *   3. Reload, only if the enable changed files — systemd asks clients to
 *      reload after changing unit files, and an already-enabled unit changes
 *      nothing.
 *   4. StartUnit, exactly as startDaemonUnit does. The same watchdog caveat
 *      applies to a success.
 *
 * @param {(failure: {step: string, message: string}|null) => void} onDone
 *   Called exactly once: null on success, or the failed EnableStep with the
 *   untranslated systemd message (empty for NOT_ENABLEABLE).
 * @param {Function} [call]  The transport. Exists for tests only; real
 *   callers pass nothing.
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
