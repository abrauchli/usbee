// SPDX-License-Identifier: GPL-3.0-or-later
// Imports only Gio and GLib (tested): prefs cannot resolve Shell resources or their gettext.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

// Session bus: no privilege escalation or polkit prompt.
export const SYSTEMD_BUS_NAME = 'org.freedesktop.systemd1';
export const SYSTEMD_OBJECT_PATH = '/org/freedesktop/systemd1';
export const SYSTEMD_MANAGER_IFACE = 'org.freedesktop.systemd1.Manager';

export const USBEEHIVE_UNIT = 'usbeehived.service';
export const USBEEHIVE_BINARY = 'usbeehived';

export const InstallState = Object.freeze({
    NOT_INSTALLED:   'not-installed',
    SERVICE_MISSING: 'service-missing',
    INSTALLED:       'installed',
});

/** systemd.unit(5) lookup order; `usbeehived --install-service` writes to the first. */
export const UNIT_SEARCH_PATHS = [
    `${GLib.get_user_config_dir()}/systemd/user/${USBEEHIVE_UNIT}`,
    `/etc/systemd/user/${USBEEHIVE_UNIT}`,
    `${GLib.get_user_data_dir()}/systemd/user/${USBEEHIVE_UNIT}`,
    `/usr/local/share/systemd/user/${USBEEHIVE_UNIT}`,
    `/usr/share/systemd/user/${USBEEHIVE_UNIT}`,
    `/usr/local/lib/systemd/user/${USBEEHIVE_UNIT}`,
    `/usr/lib/systemd/user/${USBEEHIVE_UNIT}`,
];

const PROBE_CACHE_TTL_US = 30 * GLib.USEC_PER_SEC;

let _cachedState = null;
let _cachedAt = 0;

// Only a yes is remembered: a no would hide a freshly installed unit.
let _systemdSawUnit = false;

/** A unit file wins: systemd reports a missing ExecStart better. */
export function classifyInstall(hasUnit, hasBinary) {
    if (hasUnit) return InstallState.INSTALLED;
    if (hasBinary) return InstallState.SERVICE_MISSING;
    return InstallState.NOT_INSTALLED;
}

/** Sync stat() is fine; sync D-Bus is not. */
function unitFileExists() {
    for (const path of UNIT_SEARCH_PATHS) {
        if (Gio.File.new_for_path(path).query_exists(null))
            return true;
    }
    return false;
}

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

export function invalidateInstallCache() {
    _cachedState = null;
    _cachedAt = 0;
    _systemdSawUnit = false;
}

/** `instanceof Gio.DBusError` throws (it is an enum). */
function remoteErrorName(e) {
    try {
        if (!(e instanceof GLib.Error)) return null;
        if (!Gio.DBusError.is_remote_error(e)) return null;
        return Gio.DBusError.get_remote_error(e);
    } catch {
        return null;
    }
}

/** FileNotFound is the negative answer. `onAnswer` gets null when systemd could not be asked. */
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

/** Authoritative but async: the next probeInstallState() sees it. */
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

/** The bus owner wrote the XML, so only the integer leaves. */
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
            }
            const generations = [...xml.matchAll(/org\.usbeehive\.Devices(\d+)/g)]
                .map(m => Number.parseInt(m[1], 10));
            onDone(generations.length > 0 ? Math.max(...generations) : null);
        });
}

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
                // Rewrites the message in place.
                try {
                    if (e instanceof GLib.Error)
                        Gio.DBusError.strip_remote_error(e);
                } catch {
                }
                onReply(e?.message ?? String(e), null);
                return;
            }
            onReply(null, reply.deepUnpack());
        });
}

function requestStart(call, onReply) {
    call('StartUnit',
        new GLib.Variant('(ss)', [USBEEHIVE_UNIT, 'replace']),
        '(o)',
        onReply);
}

/** Success only means systemd queued the job; confirm the daemon reached the bus. */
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

export const EnableStep = Object.freeze({
    ENABLE:         'enable',
    NOT_ENABLEABLE: 'not-enableable',
    RELOAD:         'reload',
    START:          'start',
});

/**
 * Neither runtime nor forced; no [Install] section stops it rather than degrading to "start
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
