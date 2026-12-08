// SPDX-License-Identifier: GPL-3.0-or-later
// src/notify-policy.js
//
// The "does this event deserve a notification, and is it muted" decisions,
// split out of src/notifier.js so they can be unit-tested under bare gjs
// (notifier.js itself imports gnome-shell's MessageTray and can only run
// inside the Shell).
//
// THIS MODULE MUST HAVE ZERO IMPORTS — same contract as src/daemon-status.js.
// prefs.js imports it too, and the preferences process cannot resolve the
// gnome-shell resource URIs, so a gi:// or resource:/// import here would
// blank the preferences window. The gettext port label and the GLib.Variant
// factory the migration needs are injected by the caller for that reason.
//
// One mute list, `verdict-mutes` `a(sss)`: (id, family, headline) triples.
// A warning verdict whose (id, family) pair is listed raises no
// notification. The headline is stored so the preferences row can name the
// entry without a daemon lookup (usbeehive DBUS-V6-CONSUMER-SPEC.md 9.2).
//
// The two Devices5-era keys, `port-mutes` (`as`, stringified Type-C port
// numbers) and `data-rate-mutes` (`a(ss)`, id and headline), are read once
// by runVerdictMuteMigration() and never written: they stay in the schema
// for one release so a downgrade to usbee 2.11.0 still finds its mutes.
//
// Keying mutes on the device `id` is deliberate: the id is topological
// (`usb:<bus_port>`, `typec:port<N>`), so "this device on this port" is
// exactly the thing being muted — replug it elsewhere and it has a
// different id, which this mute does not cover. That follows from how ids
// are built; it is not a claim that another port would link any faster
// (quick task 260910-o99). A dock that comes back on a new bus number is the
// exception the daemon reports itself (`DevicesChanged` `reconnected`), and
// withMovedVerdictMuteIds() carries its mutes across.

/**
 * Normalise a raw `data-rate-mutes` GSettings value into `[id, headline]`
 * pairs. Tolerates poisoned entries written out-of-band with `gsettings`
 * (a malformed list must never break the notifier or the prefs window).
 *
 * @param {*} raw  Result of settings.get_value('data-rate-mutes').deep_unpack().
 * @returns {Array<[string, string]>}
 */
export function dataRateMuteEntries(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const entry of raw) {
        if (!Array.isArray(entry)) continue;
        const [id, headline] = entry;
        if (typeof id !== 'string' || id === '') continue;
        out.push([id, typeof headline === 'string' ? headline : '']);
    }
    return out;
}

/**
 * @param {Array<[string, string]>} entries  From dataRateMuteEntries().
 * @param {string} id                        Daemon device id.
 * @returns {boolean}
 */
export function isDataRateMuted(entries, id) {
    return entries.some(([mutedId]) => mutedId === id);
}

/**
 * Add a mute, idempotently. Returns a NEW array — the caller writes it
 * back to GSettings, which is what makes the prefs list refresh.
 *
 * @param {Array<[string, string]>} entries
 * @param {string} id
 * @param {string} headline  Display name; falls back to the id.
 * @returns {Array<[string, string]>}
 */
export function withDataRateMute(entries, id, headline) {
    if (isDataRateMuted(entries, id)) return entries.slice();
    return [...entries, [id, headline || id]];
}

/**
 * Remove a mute by id.
 *
 * @param {Array<[string, string]>} entries
 * @param {string} id
 * @returns {Array<[string, string]>}
 */
export function withoutDataRateMute(entries, id) {
    return entries.filter(([mutedId]) => mutedId !== id);
}

// --- verdict-mutes ----------------------------------------------------------

/**
 * Normalize a raw `verdict-mutes` GSettings value into (id, family,
 * headline) triples. An entry that is not three strings with a non-empty id
 * and family is dropped (threat T-05-10: anything another process wrote
 * with `gsettings` must not break the notifier or the preferences window).
 * The rows are copied, so a caller can never mutate the value it read.
 *
 * @param {*} raw  Result of settings.get_value('verdict-mutes').deepUnpack().
 * @returns {Array<[string, string, string]>}
 */
export function verdictMuteEntries(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const entry of raw) {
        if (!Array.isArray(entry) || entry.length !== 3) continue;
        const [id, family, headline] = entry;
        if (typeof id !== 'string' || id === '') continue;
        if (typeof family !== 'string' || family === '') continue;
        if (typeof headline !== 'string') continue;
        out.push([id, family, headline]);
    }
    return out;
}

/**
 * @param {Array<[string, string, string]>} entries  From verdictMuteEntries().
 * @param {string} id      Daemon entry id.
 * @param {string} family  Verdict family token, e.g. 'charging'.
 * @returns {boolean}  True when the (id, family) pair is muted. The headline
 *   plays no part.
 */
export function isVerdictMuted(entries, id, family) {
    return entries.some(([mutedId, mutedFamily]) =>
        mutedId === id && mutedFamily === family);
}

/**
 * Add a mute, idempotently. Returns a NEW array either way — the caller
 * writes it back to GSettings, which is what makes the prefs list refresh.
 *
 * @param {Array<[string, string, string]>} entries
 * @param {string} id
 * @param {string} family
 * @param {string} headline  Display name; falls back to the id.
 * @returns {Array<[string, string, string]>}
 */
export function withVerdictMute(entries, id, family, headline) {
    if (isVerdictMuted(entries, id, family)) return entries.slice();
    return [...entries, [id, family, headline || id]];
}

/**
 * Remove the mute for one (id, family) pair.
 *
 * @param {Array<[string, string, string]>} entries
 * @param {string} id
 * @param {string} family
 * @returns {Array<[string, string, string]>}  A new array.
 */
export function withoutVerdictMute(entries, id, family) {
    return entries.filter(([mutedId, mutedFamily]) =>
        !(mutedId === id && mutedFamily === family));
}

/**
 * The one-time migration of the Devices5-era mute keys into
 * `verdict-mutes` (usbeehive DBUS-V6-CONSUMER-SPEC.md 9.2 steps 1-4):
 *
 *  1. Start from the current `verdict-mutes`, normalized.
 *  2. Each `port-mutes` string that is a non-negative integer N becomes
 *     (`typec:port<N>`, `charging`, portLabel(N)). The kernel names the
 *     port `port<N>` with the same N Devices5 sent as `port_number`.
 *     Anything else ('abc', '-1', '1.5', '') is skipped.
 *  3. Each `data-rate-mutes` pair (id, headline) becomes (id, `data_rate`,
 *     headline || id); data-rate ids are `usb:` ids on both interfaces.
 *  4. A triple is added only when its (id, family) pair is not present, so
 *     an existing entry wins and keeps its headline, and running the
 *     migration on its own output gives the same list.
 *
 * @param {*} portMutes      settings.get_strv('port-mutes').
 * @param {*} dataRateMutes  settings.get_value('data-rate-mutes').deepUnpack().
 * @param {*} verdictMutes   settings.get_value('verdict-mutes').deepUnpack().
 * @param {function(number): string} portLabel  The caller's translated
 *   `_('USB-C Port %d').format(n)`.
 * @returns {Array<[string, string, string]>}  The new `verdict-mutes` list.
 */
export function migratedVerdictMutes(portMutes, dataRateMutes, verdictMutes, portLabel) {
    let out = verdictMuteEntries(verdictMutes);
    const add = (id, family, headline) => {
        if (!isVerdictMuted(out, id, family)) out = [...out, [id, family, headline]];
    };

    for (const value of Array.isArray(portMutes) ? portMutes : []) {
        if (typeof value !== 'string' || !/^[0-9]+$/.test(value)) continue;
        const n = parseInt(value, 10);
        add('typec:port' + n, 'charging', String(portLabel(n)));
    }
    for (const [id, headline] of dataRateMuteEntries(dataRateMutes))
        add(id, 'data_rate', headline || id);

    return out;
}

/**
 * Carry mutes across a `DevicesChanged` `reconnected` event (consumer spec
 * section 7): every entry whose id is previousIds[i] gets the id ids[i].
 * When the moved pair collides with an entry already muted under
 * (newId, family), the existing entry is kept and the moved one dropped.
 *
 * @param {Array<[string, string, string]>} entries
 * @param {Array<string>} previousIds  Parallel to ids.
 * @param {Array<string>} ids
 * @returns {Array<[string, string, string]>}  A new array; an equal copy
 *   when nothing moved.
 */
export function withMovedVerdictMuteIds(entries, previousIds, ids) {
    const moves = new Map();
    if (Array.isArray(previousIds) && Array.isArray(ids)) {
        for (let i = 0; i < previousIds.length; i++) {
            const from = previousIds[i];
            const to = ids[i];
            if (typeof from !== 'string' || from === '') continue;
            if (typeof to !== 'string' || to === '' || to === from) continue;
            if (!moves.has(from)) moves.set(from, to);
        }
    }
    if (moves.size === 0) return entries.map(e => e.slice());

    const key = (id, family) => id + '\u0000' + family;
    const stayingKeys = new Set(entries
        .filter(([id]) => !moves.has(id))
        .map(([id, family]) => key(id, family)));
    const out = [];
    const taken = new Set();
    for (const [id, family, headline] of entries) {
        if (!moves.has(id)) {
            out.push([id, family, headline]);
            continue;
        }
        const newId = moves.get(id);
        const k = key(newId, family);
        if (stayingKeys.has(k) || taken.has(k)) continue;
        taken.add(k);
        out.push([newId, family, headline]);
    }
    return out;
}

/**
 * Run the migration once per settings database (spec 9.2 caller steps).
 * Called from the Notifier constructor and from prefs.js, whichever runs
 * first; both are safe because the union is idempotent.
 *
 *  1. If `verdict-mutes-migrated` is true, stop.
 *  2. Read `port-mutes`, `data-rate-mutes` and `verdict-mutes`, merge, and
 *     write `verdict-mutes`.
 *  3. Only if that write returned true, set `verdict-mutes-migrated`.
 *
 * The old keys are read and never written or cleared (threat T-05-11), so a
 * failed write leaves every mute where it was and the next start retries.
 *
 * @param {object} settings  A Gio.Settings for org.gnome.shell.extensions.usbee.
 * @param {function(Array): object} toVariant  Builds the `a(sss)` GLib.Variant.
 * @param {function(number): string} portLabel  Translated port label.
 * @returns {'skipped'|'write-failed'|'migrated'}
 */
export function runVerdictMuteMigration(settings, toVariant, portLabel) {
    if (settings.get_boolean('verdict-mutes-migrated')) return 'skipped';

    const merged = migratedVerdictMutes(
        settings.get_strv('port-mutes'),
        settings.get_value('data-rate-mutes').deepUnpack(),
        settings.get_value('verdict-mutes').deepUnpack(),
        portLabel);
    if (!settings.set_value('verdict-mutes', toVariant(merged))) return 'write-failed';

    // A failed flag write is harmless: the next start recomputes the same
    // union and writes it again.
    settings.set_boolean('verdict-mutes-migrated', true);
    return 'migrated';
}

/**
 * Does a VerdictChanged event deserve a notification? Only a verdict raised
 * or updated at severity `warning` does (design 7.1; consumer spec section 2
 * item 6). Everything else — `cleared`, or an update to `notice` or `info` —
 * means any live notification for the pair should go away. `info` and
 * `notice` reach the tile and popover only.
 *
 * @param {string} change  'raised' | 'updated' | 'cleared'.
 * @param {?object} verdict  Plain JS verdict.
 * @returns {boolean}
 */
export function isNotifiableVerdict(change, verdict) {
    return (change === 'raised' || change === 'updated')
        && verdict?.severity === 'warning';
}

/**
 * Should a DeviceAdded / DeviceRemoved signal raise a transient toast?
 *
 * Three gates, in order:
 *
 *  1. `device-change-notify-scope`. 'off' suppresses everything; 'power'
 *     keeps only charging-relevant devices; anything else (including a
 *     value this build does not know) default-allows, matching the schema
 *     <choices> guard and the forward-compat intent of CONTEXT 260526-c6p.
 *  2. `port.connect_type == 'hardwired'` — a soldered-down device the user
 *     cannot unplug. These re-enumerate on suspend/resume and under
 *     RESET_RESUME quirks, producing "Disconnected: … / Connected: …" pairs
 *     nobody can act on. Suppressed under every scope.
 *  3. `kind === undefined` — the store had no entry for this id yet, which
 *     is normal for DeviceAdded (the signal races ahead of ListDevices).
 *     Default-allow rather than silently dropping the toast; the hardwired
 *     filter is therefore reliable for Removed (pre-removal lookup) and
 *     only best-effort for Added, where it still catches re-enumeration of
 *     a device the store already knows.
 *
 * @param {string} scope  Live `device-change-notify-scope` value.
 * @param {?{category: string, deviceClass: string, connectType: string}} kind
 * @returns {boolean}
 */
export function shouldToastDeviceChange(scope, kind) {
    if (scope === 'off') return false;
    if (kind === undefined || kind === null) return true;
    if (kind.connectType === 'hardwired') return false;
    if (scope === 'power') {
        return kind.category === 'TypeCPort'
            || kind.deviceClass === 'Phone'
            || kind.deviceClass === 'Storage';
    }
    return true;
}
