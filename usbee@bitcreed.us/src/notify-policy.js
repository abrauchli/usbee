// SPDX-License-Identifier: GPL-3.0-or-later
// src/notify-policy.js
//
// The "does this event deserve a notification, and is it muted" decisions,
// split out of src/notifier.js so they can be unit-tested under bare gjs
// and shared with prefs.js (notifier.js itself imports gnome-shell's
// MessageTray).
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
// The two keys usbee 2.11.0 wrote, `port-mutes` (`as`, stringified Type-C port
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

/** Tolerates entries poisoned with `gsettings`. Only the migration reads this deprecated key. */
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
 * Drops anything but three strings with non-empty id and family, as another process may write
 * the key; rows are copied.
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

/** Matches on (id, family); the headline plays no part. */
export function isVerdictMuted(entries, id, family) {
    return entries.some(([mutedId, mutedFamily]) =>
        mutedId === id && mutedFamily === family);
}

/** Idempotent; returns a new array, which the caller writes back to GSettings. */
export function withVerdictMute(entries, id, family, headline) {
    if (isVerdictMuted(entries, id, family)) return entries.slice();
    return [...entries, [id, family, headline || id]];
}

export function withoutVerdictMute(entries, id, family) {
    return entries.filter(([mutedId, mutedFamily]) =>
        !(mutedId === id && mutedFamily === family));
}

/**
 * Merges the old mute keys into verdict-mutes: port-mutes N becomes (`typec:port<N>`,
 * `charging`), data-rate-mutes (id, headline) becomes (id, `data_rate`). An existing pair wins,
 * so it is idempotent.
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
 * Old id -> new id from `reconnected`, shared by mutes, notifications and store so they cannot
 * disagree. The first move of an id wins.
 */
export function idMoves(previousIds, ids) {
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
    return moves;
}

/** On a collision with an existing (newId, family) mute, that one is kept. Returns a new array. */
export function withMovedVerdictMuteIds(entries, previousIds, ids) {
    const moves = idMoves(previousIds, ids);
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
 * Runs once per settings database. The old keys are never written and the flag is set only
 * after a successful write, so a failed write loses no mute.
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

/** Only a `warning` raised or updated notifies; anything else dismisses the pair's notification. */
export function isNotifiableVerdict(change, verdict) {
    return (change === 'raised' || change === 'updated')
        && verdict?.severity === 'warning';
}

/**
 * A verdict can leave without `cleared`, so the snapshot decides. A non-array snapshot is no
 * evidence and keeps the notification.
 */
export function snapshotKeepsVerdictNotification(devices, id, family) {
    if (!Array.isArray(devices)) return true;
    const device = devices.find(d => d?.id === id);
    const verdicts = device?.sections?.verdicts;
    if (!Array.isArray(verdicts)) return false;
    return verdicts.some(v => v !== null && typeof v === 'object'
        && v.family === family && v.severity === 'warning');
}

/**
 * 'power' keeps Type-C ports, phones and storage. A missing rootInfo (a root racing its
 * refetch) and unknown scopes default-allow.
 */
export function shouldToastDeviceChange(scope, rootInfo) {
    if (scope === 'off') return false;
    if (rootInfo === undefined || rootInfo === null) return true;
    if (scope === 'power') {
        return rootInfo.category === 'typec_port'
            || rootInfo.deviceClass === 'phone'
            || rootInfo.deviceClass === 'storage';
    }
    return true;
}

/** Null when there is no well-formed root to name; no toast then. */
export function deviceChangeSubject(members) {
    if (!Array.isArray(members) || members.length === 0) return null;
    const root = members[0];
    if (!Array.isArray(root)) return null;
    const [id, headline] = root;
    if (typeof id !== 'string' || id === '') return null;
    const name = typeof headline === 'string' && headline !== '' ? headline : id;
    return {name, more: members.length - 1};
}

/**
 * How long a display or Thunderbolt toast waits for its renumbered counterpart. A pairing
 * window, not a debounce: the daemon already settles hot-plug bursts.
 */
export const RENUMBER_HOLD_MS = 1500;

/**
 * `drm:` and `tb:` ids change on re-enumeration and usbeehive sends no `reconnected` for them;
 * the daemon pairs USB and Type-C itself.
 */
export const RENUMBER_CATEGORIES = Object.freeze(new Set([
    'display', 'thunderbolt_device', 'thunderbolt_peer',
]));

function identityPart(value) {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
}

// The wire's u32 becomes 0x plus at least four hex digits, so it matches a string id of the same
// form.
function vendorIdPart(value) {
    if (Number.isInteger(value))
        return value > 0 && value <= 0xffffffff
            ? `0x${value.toString(16).padStart(4, '0')}` : null;
    const text = identityPart(value);
    return text === null ? null : text.toLowerCase();
}

/**
 * The identity an entry keeps across renumbering, or null (then toast at once). Never from the
 * id or tb_route, which both renumber. Parts are NUL-joined so none can forge a boundary.
 */
export function identityKey(entry) {
    if (entry === null || typeof entry !== 'object') return null;
    const category = entry.category;
    if (!RENUMBER_CATEGORIES.has(category)) return null;
    const sections = entry.sections !== null && typeof entry.sections === 'object'
        ? entry.sections : {};
    let parts;
    if (category === 'display') {
        parts = [identityPart(sections.display?.pnp_id), identityPart(entry.headline)];
    } else {
        parts = [vendorIdPart(sections.identity?.vendor_id),
            identityPart(sections.identity?.product) ?? identityPart(entry.headline)];
    }
    if (parts.some(p => p === null)) return null;
    return [category, ...parts].join('\u0000');
}
