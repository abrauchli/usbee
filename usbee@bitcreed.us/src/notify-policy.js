// SPDX-License-Identifier: GPL-3.0-or-later
// Zero imports (prefs loads it); gettext and GLib.Variant are injected. Mutes key on the
// topological id: this device on this port.
// The old port-mutes and data-rate-mutes keys stay in the schema for one release, so a downgrade to
// 2.11.0 keeps its mutes.

/** Only the migration reads this deprecated key. */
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

/** Another process may write the key. */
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

export function isVerdictMuted(entries, id, family) {
    return entries.some(([mutedId, mutedFamily]) =>
        mutedId === id && mutedFamily === family);
}

export function withVerdictMute(entries, id, family, headline) {
    if (isVerdictMuted(entries, id, family)) return entries.slice();
    return [...entries, [id, family, headline || id]];
}

export function withoutVerdictMute(entries, id, family) {
    return entries.filter(([mutedId, mutedFamily]) =>
        !(mutedId === id && mutedFamily === family));
}

/** An existing pair wins, so it is idempotent. */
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

/** The first move of an id wins. */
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

/** On a collision the existing mute is kept. */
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

/** The flag is set only after a successful write, so no mute is lost. */
export function runVerdictMuteMigration(settings, toVariant, portLabel) {
    if (settings.get_boolean('verdict-mutes-migrated')) return 'skipped';

    const merged = migratedVerdictMutes(
        settings.get_strv('port-mutes'),
        settings.get_value('data-rate-mutes').deepUnpack(),
        settings.get_value('verdict-mutes').deepUnpack(),
        portLabel);
    if (!settings.set_value('verdict-mutes', toVariant(merged))) return 'write-failed';

    // A failed flag write is harmless: the next start redoes the union.
    settings.set_boolean('verdict-mutes-migrated', true);
    return 'migrated';
}

export function isNotifiableVerdict(change, verdict) {
    return (change === 'raised' || change === 'updated')
        && verdict?.severity === 'warning';
}

/** A non-array snapshot is no evidence and keeps the notification. */
export function snapshotKeepsVerdictNotification(devices, id, family) {
    if (!Array.isArray(devices)) return true;
    const device = devices.find(d => d?.id === id);
    const verdicts = device?.sections?.verdicts;
    if (!Array.isArray(verdicts)) return false;
    return verdicts.some(v => v !== null && typeof v === 'object'
        && v.family === family && v.severity === 'warning');
}

/** A missing rootInfo and unknown scopes default-allow. */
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

export function deviceChangeSubject(members) {
    if (!Array.isArray(members) || members.length === 0) return null;
    const root = members[0];
    if (!Array.isArray(root)) return null;
    const [id, headline] = root;
    if (typeof id !== 'string' || id === '') return null;
    const name = typeof headline === 'string' && headline !== '' ? headline : id;
    return {name, more: members.length - 1};
}

/** A pairing window, not a debounce. */
export const RENUMBER_HOLD_MS = 1500;

/** These ids change on re-enumeration and usbeehive sends no `reconnected` for them. */
export const RENUMBER_CATEGORIES = Object.freeze(new Set([
    'display', 'thunderbolt_device', 'thunderbolt_peer',
]));

function identityPart(value) {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
}

// Formatted to match a string id of the same form.
function vendorIdPart(value) {
    if (Number.isInteger(value))
        return value > 0 && value <= 0xffffffff
            ? `0x${value.toString(16).padStart(4, '0')}` : null;
    const text = identityPart(value);
    return text === null ? null : text.toLowerCase();
}

/** Never from the id or tb_route, which both renumber. */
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
