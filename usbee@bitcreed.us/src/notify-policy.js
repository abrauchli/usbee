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

/**
 * Normalise a raw `data-rate-mutes` GSettings value into `[id, headline]`
 * pairs. Tolerates poisoned entries written out-of-band with `gsettings`.
 * The only reader left is migratedVerdictMutes(): the key is deprecated and
 * read once by the migration.
 *
 * @param {*} raw  Result of settings.get_value('data-rate-mutes').deepUnpack().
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
 * The one-time migration of the usbee 2.11.0 mute keys into
 * `verdict-mutes` (usbeehive DBUS-V6-CONSUMER-SPEC.md 9.2 steps 1-4):
 *
 *  1. Start from the current `verdict-mutes`, normalized.
 *  2. Each `port-mutes` string that is a non-negative integer N becomes
 *     (`typec:port<N>`, `charging`, portLabel(N)). The kernel names the
 *     port `port<N>` with the same N usbee 2.11.0 stored as the port number.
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
 * The id moves a `DevicesChanged` `reconnected` event reports, old id to new
 * id. The mutes, the open notifications and the store all take their moves
 * from here, so they cannot disagree about one event. An index without two
 * different, non-empty id strings is no move; the first move of an id wins.
 *
 * @param {Array<string>} previousIds  detail.previous_ids, parallel to ids.
 * @param {Array<string>} ids  The member ids.
 * @returns {Map<string, string>}  Empty when nothing moved.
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
 * Does a fresh ListDevices snapshot still back a live verdict notification
 * for (id, family)? Only when the snapshot holds the entry and the entry
 * still carries a `warning` verdict of that family.
 *
 * Design 8.1: an entry that disappears takes its verdicts with it and no
 * `cleared` fires — its `removed` (or `reconnected`) event is the only
 * signal — and a `fault` on a `typec_port` goes away on partner detach the
 * same way. The snapshot is therefore where such a notification is found
 * stale. A snapshot that is not an array is no evidence either way, and
 * keeps the notification.
 *
 * @param {*} devices  The store's entries after the snapshot.
 * @param {string} id
 * @param {string} family
 * @returns {boolean}
 */
export function snapshotKeepsVerdictNotification(devices, id, family) {
    if (!Array.isArray(devices)) return true;
    const device = devices.find(d => d?.id === id);
    const verdicts = device?.sections?.verdicts;
    if (!Array.isArray(verdicts)) return false;
    return verdicts.some(v => v !== null && typeof v === 'object'
        && v.family === family && v.severity === 'warning');
}

// --- device-change toasts ---------------------------------------------------

/**
 * Should a notable `DevicesChanged` `added` or `removed` event raise a
 * transient toast?
 *
 * The daemon already decided the event is worth telling: only events with
 * `detail.notable` true reach the notifier, and usbeehive leaves out
 * soldered-down roots and resume re-enumeration itself (MIG-08). What is left
 * here is the user's `device-change-notify-scope`:
 *
 *  - 'off' suppresses everything.
 *  - A null or undefined rootInfo default-allows: the root is not in the
 *    store snapshot (an added root racing its refetch), and dropping a toast
 *    for want of a classification would be the worse error.
 *  - 'power' keeps charging-relevant roots: category `typec_port` (design
 *    table 4.1), or device class `phone` or `storage` (table 4.3).
 *  - 'all', and any value this build does not know, default-allow, matching
 *    the schema <choices> guard.
 *
 * @param {string} scope  Live `device-change-notify-scope` value.
 * @param {?{category: string, deviceClass: ?string}} rootInfo  The root's
 *   classification from the store, or null.
 * @returns {boolean}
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

/**
 * Who a device-change toast is about: the root member's headline (else its
 * id) and how many further members the event carried. The caller turns it
 * into "Connected: X" or "Connected: X and 2 more" under gettext.
 *
 * @param {Array<[string, string]>} members  (id, headline), root first.
 * @returns {?{name: string, more: number}}  null when there is no
 *   well-formed root to name, and then no toast is raised.
 */
export function deviceChangeSubject(members) {
    if (!Array.isArray(members) || members.length === 0) return null;
    const root = members[0];
    if (!Array.isArray(root)) return null;
    const [id, headline] = root;
    if (typeof id !== 'string' || id === '') return null;
    const name = typeof headline === 'string' && headline !== '' ? headline : id;
    return {name, more: members.length - 1};
}

// --- renumber coalescing (KIND-02) ------------------------------------------

/**
 * How long a display or Thunderbolt device-change toast is held while usbee
 * looks for its renumbered counterpart (D-15). The daemon already settles
 * hot-plug bursts itself, so this is a pairing window, not a debounce.
 */
export const RENUMBER_HOLD_MS = 1500;

/**
 * Root categories whose `removed` / `added` toasts are held and paired by
 * usbee. Their ids (`drm:<card>-<connector>`, `tb:<domain>-<route>`) change
 * on re-enumeration and usbeehive never sends `reconnected` for them. USB
 * devices, hubs and Type-C ports are left out: the daemon pairs those
 * itself through `reconnected` (D-17).
 */
export const RENUMBER_CATEGORIES = Object.freeze(new Set([
    'display', 'thunderbolt_device', 'thunderbolt_peer',
]));

// A text part counts only as a string that is not empty after trimming.
function identityPart(value) {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
}

// A vendor id part. The wire carries `identity.vendor_id` as `u`, which
// unpacks to a number; a positive u32 is rendered as `0x` plus at least four
// lowercase hex digits. A string id is still accepted for leniency, and the
// same `0x` form of a string matches its numeric twin.
function vendorIdPart(value) {
    if (Number.isInteger(value))
        return value > 0 && value <= 0xffffffff
            ? `0x${value.toString(16).padStart(4, '0')}` : null;
    const text = identityPart(value);
    return text === null ? null : text.toLowerCase();
}

/**
 * The identity a renumbered entry keeps across its old and new id (D-16,
 * KIND-02), or null when the entry is not coalescible or too little is
 * known about it to pair it safely.
 *
 *  - `display`: `sections.display.pnp_id` and the headline (the EDID name;
 *    monitor serials are never published, so two identical monitors share
 *    a key, which D-16 accepts).
 *  - `thunderbolt_device` / `thunderbolt_peer`: `sections.identity.vendor_id`
 *    (a `u` on the wire, so a number here) and `sections.identity.product`,
 *    else the headline.
 *
 * Both parts must be present, else null and the toast is shown at once
 * (fail toward showing a toast). The id is never parsed and
 * `topology.tb_route` is never used: both renumber. Parts are joined with
 * a NUL character, so no part can forge another's boundary.
 *
 * @param {*} entry  A store entry.
 * @returns {?string}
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
