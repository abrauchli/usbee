// SPDX-License-Identifier: GPL-3.0-or-later
// src/notifier.js
//
// MessageTray-based notifier for the Devices6 events src/dbus-client.js
// forwards (usbeehive DBUS-V6-CONSUMER-SPEC.md section 2 item 6).
//
// Contract (Plan 05-02 calls it, Plan 05-05 implements it):
//   constructor(settings, registry, extension)
//                           — also runs the one-time verdict-mutes migration
//   onVerdictChanged(id, family, change, verdict, context)
//                           — the single verdict path: one persistent
//                             notification per (id, family), warning only
//   onDeviceChange(kind, members, rootInfo)
//                           — one transient toast per notable added/removed
//                             event, titled from its members
//   onDevicesReconnected(previousIds, ids)
//                           — a dock back on a new bus number keeps its open
//                             notifications and its mutes under the new ids
//   onEntriesRemoved(ids)   — dismiss the removed entries' notifications
//                             (design 8.1: no `cleared` fires for them)
//   onDevicesSnapshot(devices)
//                           — dismiss notifications the fresh snapshot no
//                             longer backs with a warning verdict
//   onDaemonVanished()      — destroy every live notification + clear map
//   dismissIgnoredRateNotifications()
//                           — dismiss the data_rate notifications of devices
//                             data-rate-ignores now lists (quick task
//                             261209-l9k; extension.js calls it)
//   dispose()               — destroy source + all notifications
//
// Invariants:
//   - Plain ES class (not GObject) — D-17 / RESEARCH §Code Example #1.
//   - One MessageTray.Source created lazily on first emit; nulled by its
//     own 'destroy' signal handler so the next emit re-creates it
//     (RESEARCH §Pitfall B).
//   - Per-(id, family) coalescing: one Notification per pair in
//     this._notifications; a later warning for the pair reuses it by
//     assigning .title and .body. The GNOME 46 refactor removed both the
//     legacy replace-id constructor parameter AND Notification.update();
//     setting the GObject properties triggers notify::*, which the tray
//     re-renders. Actions are added once at construction and persist.
//   - verdict-mutes, data-rate-ignores and device-change-notify-scope are
//     read LIVE on every event — never cached (RESEARCH §Pitfall G).
//   - Text comes from src/verdict-text.js (verdicts) or the member headlines
//     (toasts), and flows ONLY into plain-text title/body properties with
//     body markup left off. Never Pango markup, never template interpolation
//     of daemon strings (threat T-05-12, RESEARCH §Security V5).
//   - Nothing is suppressed at daemon appearance: usbeehive never replays
//     verdicts or device events on start (RESEARCH, live dbus-monitor
//     probe), and dbus-client.js makes no notifier call when the daemon
//     appears, so there is no burst to drop.

import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

// The mute-list and scope decisions live in a zero-import module with its own
// suite. This file runs in CI through tests/shell-stub.js, over fakes of the
// two Shell UI modules above.
import {deviceChangeSubject, isNotifiableVerdict, isVerdictMuted,
    runVerdictMuteMigration, shouldToastDeviceChange,
    snapshotKeepsVerdictNotification, verdictMuteEntries,
    withMovedVerdictMuteIds, withVerdictMute} from './notify-policy.js';
// The per-device speed-mismatch ignore list (quick task 261209-l9k), also
// zero-import.
import {isRateIgnoredVerdict, rateIgnoreEntries} from './rate-ignores.js';
// Every verdict title and body is composed there, under gettext, from the
// verdict's code and facts. This file never reads the verdict's summary or
// detail prose itself.
import {verdictNotificationText} from './verdict-text.js';

// Persistent notifications are keyed on the (id, family) pair. NUL cannot
// occur in a D-Bus string, so the joined key is unambiguous.
const KEY_SEPARATOR = '\u0000';
const notificationKey = (id, family) => id + KEY_SEPARATOR + family;

const ICON_NAME = 'drive-harddisk-usb-symbolic';

/**
 * The title of a device-change toast. One msgid per shape rather than
 * ngettext: "and 1 more" is the only singular, and the rest share one
 * plural form in English (RESEARCH A2). `_('…').format(…)` is mandatory —
 * xgettext silently skips template literals (RESEARCH §Pitfall I).
 *
 * @param {boolean} added
 * @param {{name: string, more: number}} subject  From deviceChangeSubject().
 * @returns {string}
 */
function deviceChangeTitle(added, {name, more}) {
    if (more === 0) {
        return added
            ? _('Connected: %s').format(name)
            : _('Disconnected: %s').format(name);
    }
    if (more === 1) {
        return added
            // Translators: %s is a device name; the event also brought one more device.
            ? _('Connected: %s and 1 more').format(name)
            : _('Disconnected: %s and 1 more').format(name);
    }
    return added
        // Translators: %s is a device name, %d how many more devices came with it.
        ? _('Connected: %s and %d more').format(name, more)
        : _('Disconnected: %s and %d more').format(name, more);
}

export class Notifier {
    constructor(settings, registry, extension) {
        // Gio.Settings bound to org.gnome.shell.extensions.usbee — extension.getSettings().
        this._settings = settings;
        // SignalRegistry — stored for symmetry with DBusClient. The
        // Notifier registers nothing on it today; per-Notification and
        // per-Source 'destroy' handlers are self-cleaning.
        this._registry = registry;
        // The Extension instance — used by the 'Open Preferences' action
        // to call extension.openPreferences() (RESEARCH §Pitfall K).
        this._extension = extension;

        // Persistent verdict notifications, keyed on notificationKey(id,
        // family). Device-change toasts are transient and never enter it.
        this._notifications = new Map();
        // Notification -> {id, family, headline}: what it is about. Mutable,
        // so a reconnected move updates the id the mute action writes.
        this._subjects = new WeakMap();
        // Lazily constructed in _ensureSource(), nulled by its 'destroy'.
        this._source = null;

        // One-time move of port-mutes / data-rate-mutes into verdict-mutes
        // (consumer spec 9.2), before the client subscribes. prefs.js runs
        // it too; verdict-mutes-migrated makes the second run a no-op. A
        // failure leaves the old keys untouched and retries next enable.
        try {
            runVerdictMuteMigration(this._settings,
                list => new GLib.Variant('a(sss)', list),
                n => _('USB-C Port %d').format(n));
        } catch (e) {
            logError(e, 'USBee: verdict-mutes migration failed');
        }
    }

    /**
     * VerdictChanged, forwarded by DBusClient (design 8.1). The single path
     * for every verdict family: one persistent notification per (id,
     * family), raised or updated in place for a `warning`, dismissed on
     * `cleared` or a downgrade below `warning` (consumer spec section 2
     * item 6). `info` and `notice` never notify.
     *
     * @param {string} id       Daemon entry id.
     * @param {string} family   Verdict family token.
     * @param {string} change   'raised' | 'updated' | 'cleared'.
     * @param {object} verdict  Plain JS {family, code, severity, culprit,
     *   summary, detail?, facts, since_generation}.
     * @param {{headline: string, portNumber: ?number,
     *   headlineOf: function(string): ?string, rateIgnoreKey: ?string}} context
     *   `rateIgnoreKey` is the device's identity key (src/rate-ignores.js),
     *   checked against data-rate-ignores.
     */
    onVerdictChanged(id, family, change, verdict, context) {
        if (typeof id !== 'string' || typeof family !== 'string') return;
        const key = notificationKey(id, family);

        if (!isNotifiableVerdict(change, verdict)) {
            // The notification's own 'destroy' handler drops the map entry.
            this._notifications.get(key)?.destroy(
                MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);
            return;
        }

        // LIVE read — never cache (RESEARCH §Pitfall G / §Pattern 2).
        const entries = verdictMuteEntries(
            this._settings.get_value('verdict-mutes').deepUnpack());
        if (isVerdictMuted(entries, id, family)) {
            this._notifications.get(key)?.destroy(
                MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);
            return;
        }

        // A device whose speed mismatch the user ignores raises no data_rate
        // notification (quick task 261209-l9k D-07). LIVE read, like the
        // mute list above.
        const rateKey = typeof context?.rateIgnoreKey === 'string'
            ? context.rateIgnoreKey : null;
        const ignores = rateIgnoreEntries(
            this._settings.get_value('data-rate-ignores').deepUnpack());
        if (isRateIgnoredVerdict(ignores, family, rateKey)) {
            this._notifications.get(key)?.destroy(
                MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);
            return;
        }

        // Plain text only: the title and body go into GObject properties
        // with body markup left off (the default), never Pango markup
        // (threat T-05-12).
        const {title, body} = verdictNotificationText(family, verdict, context ?? {});

        const existing = this._notifications.get(key);
        if (existing) {
            // GNOME 46 removed Notification.update(); set the GObject
            // properties and notify::title / notify::body re-render the tray
            // item. The actions persist from construction.
            existing.title = title;
            existing.body = body;
            // Raised before the device was identified (a failed
            // ListDevices): keep the key a later event brings, so ignoring
            // the device still dismisses this notification.
            const known = this._subjects.get(existing);
            if (known && rateKey !== null)
                known.rateIgnoreKey = rateKey;
            return;
        }

        const source = this._ensureSource();
        // NORMAL: a warning verdict is informational, not safety-critical.
        // HIGH would override Do Not Disturb; LOW would suppress the banner.
        const notification = new MessageTray.Notification({
            source,
            title,
            body,
            iconName: ICON_NAME,
            urgency: MessageTray.Urgency.NORMAL,
        });

        const subject = {
            id,
            family,
            headline: typeof context?.headline === 'string' && context.headline !== ''
                ? context.headline : id,
            // For dismissIgnoredRateNotifications().
            rateIgnoreKey: rateKey,
        };
        this._subjects.set(notification, subject);

        // UI-SPEC §Focal-Point — primary mute first, secondary prefs second.
        notification.addAction(_("Don't notify about this again"), () => {
            this._muteVerdict(subject.id, subject.family, subject.headline);
        });
        // When the screen is locked the Shell silently refuses to open the
        // prefs window; this action surface is outside our gating reach
        // (RESEARCH §Pitfall K).
        notification.addAction(_('Open Preferences'), () => {
            this._extension.openPreferences();
        });

        // Identity check — a stale destroy callback must not clobber a newer
        // entry that already replaced this one (RESEARCH §Pitfall C). The
        // key is read from the subject at destroy time, because a
        // reconnected move may have changed it since.
        notification.connect('destroy', () => {
            const current = notificationKey(subject.id, subject.family);
            if (this._notifications.get(current) === notification)
                this._notifications.delete(current);
        });

        this._notifications.set(key, notification);
        source.addNotification(notification);
    }

    /**
     * A notable `DevicesChanged` `added` or `removed` event (design 8.2):
     * one transient title-only toast, titled from the root member and the
     * count of further members. DBusClient forwards only events whose
     * `detail.notable` is true, so the daemon has already dropped hardwired
     * roots and resume re-enumeration (MIG-08).
     *
     * @param {string} kind  'added' | 'removed'.
     * @param {Array<[string, string]>} members  (id, headline), root first.
     * @param {?{category: string, deviceClass: ?string}} rootInfo  The
     *   root's classification from the store, or null when it is not stored
     *   (the scope filter then default-allows).
     */
    onDeviceChange(kind, members, rootInfo) {
        if (kind !== 'added' && kind !== 'removed') return;
        const subject = deviceChangeSubject(members);
        if (subject === null) return;

        // LIVE read — never cache (RESEARCH §Pitfall G / §Pattern 2).
        const scope = this._settings.get_string('device-change-notify-scope');
        if (!shouldToastDeviceChange(scope, rootInfo)) return;

        const source = this._ensureSource();
        // Title-only toast — body is empty so the tray renders compactly.
        // The member headline is daemon data and flows ONLY into .title.
        const notification = new MessageTray.Notification({
            source,
            title: deviceChangeTitle(kind === 'added', subject),
            body: '',
            iconName: ICON_NAME,
            urgency: MessageTray.Urgency.NORMAL,
            // A banner only: without this every plug and unplug would also
            // pile up in the calendar drawer's list for the user to clear.
            isTransient: true,
        });
        // Deliberately NOT kept in this._notifications — device-change toasts
        // are transient. No actions either: there is no choice to offer for
        // a connect or disconnect.
        source.addNotification(notification);
    }

    /**
     * A `DevicesChanged` `reconnected` event: the dock came back on a new
     * bus number, so its entries have new ids. Open notifications and
     * verdict mutes follow them (consumer spec section 7). No toast.
     *
     * @param {Array<string>} previousIds  Parallel to ids.
     * @param {Array<string>} ids
     */
    onDevicesReconnected(previousIds, ids) {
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
        if (moves.size === 0) return;

        // Rebuild the map in one pass, so a chain or swap of ids within the
        // event cannot collide with an entry that is itself about to move.
        // An entry that lands on a pair already shown keeps the shown one.
        const staying = [];
        const moving = [];
        for (const [key, notification] of this._notifications) {
            const subject = this._subjects.get(notification);
            if (subject && moves.has(subject.id))
                moving.push(notification);
            else
                staying.push([key, notification]);
        }
        if (moving.length > 0) {
            this._notifications = new Map(staying);
            for (const notification of moving) {
                const subject = this._subjects.get(notification);
                subject.id = moves.get(subject.id);
                const key = notificationKey(subject.id, subject.family);
                if (this._notifications.has(key)) {
                    notification.destroy(MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);
                    continue;
                }
                this._notifications.set(key, notification);
            }
        }

        // The mutes move the same way. Persist only on a real change, so an
        // unrelated reconnect never rewrites dconf.
        try {
            const read = verdictMuteEntries(
                this._settings.get_value('verdict-mutes').deepUnpack());
            const moved = withMovedVerdictMuteIds(read, previousIds, ids);
            if (JSON.stringify(moved) !== JSON.stringify(read))
                this._settings.set_value('verdict-mutes', new GLib.Variant('a(sss)', moved));
        } catch (e) {
            logError(e, 'USBee: moving verdict mutes failed');
        }
    }

    /**
     * A `DevicesChanged` `removed` event, notable or not. Design 8.1: the
     * removed entries take their verdicts with them and no `cleared` fires,
     * so their notifications are dismissed here or never.
     *
     * @param {Array<string>} ids  The removed members' ids.
     */
    onEntriesRemoved(ids) {
        if (!Array.isArray(ids) || ids.length === 0) return;
        const gone = new Set(ids);
        // Snapshot first: each destroy handler mutates the map.
        for (const n of Array.from(this._notifications.values())) {
            const subject = this._subjects.get(n);
            if (subject && gone.has(subject.id))
                n.destroy(MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);
        }
    }

    /**
     * A ListDevices snapshot landed in the store. Dismiss every notification
     * whose (id, family) warning the snapshot no longer carries: a verdict
     * that left without a `cleared`, such as a `fault` on a `typec_port`
     * after partner detach, or a removal whose event was missed.
     *
     * @param {Array<object>} devices  The store's entries after the snapshot.
     */
    onDevicesSnapshot(devices) {
        for (const n of Array.from(this._notifications.values())) {
            const subject = this._subjects.get(n);
            if (subject && !snapshotKeepsVerdictNotification(devices, subject.id, subject.family))
                n.destroy(MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);
        }
    }

    onDaemonVanished() {
        // Snapshot first: each destroy handler mutates the map.
        for (const n of Array.from(this._notifications.values()))
            n.destroy(MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);

        this._notifications.clear();
    }

    /**
     * data-rate-ignores changed (extension.js calls this after applying it
     * to the store): dismiss every live data_rate notification whose device
     * the list now names, mirroring the mute action's "make it go away now"
     * (quick task 261209-l9k D-07). Un-ignoring re-raises nothing, mirroring
     * unmute: the next warning event raises it again.
     */
    dismissIgnoredRateNotifications() {
        // LIVE read — never cache (RESEARCH §Pitfall G).
        const ignores = rateIgnoreEntries(
            this._settings.get_value('data-rate-ignores').deepUnpack());
        // Snapshot first: each destroy handler mutates the map.
        for (const n of Array.from(this._notifications.values())) {
            const subject = this._subjects.get(n);
            if (subject?.family === 'data_rate'
                && isRateIgnoredVerdict(ignores, subject.family, subject.rateIgnoreKey))
                n.destroy(MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);
        }
    }

    /**
     * Mute one (id, family) pair: write it to verdict-mutes with the
     * headline the preferences row will show, then dismiss the notification.
     *
     * @param {string} id
     * @param {string} family
     * @param {string} headline
     */
    _muteVerdict(id, family, headline) {
        const entries = verdictMuteEntries(
            this._settings.get_value('verdict-mutes').deepUnpack());
        // Defensive — the user could double-click the action button.
        if (!isVerdictMuted(entries, id, family)) {
            this._settings.set_value('verdict-mutes',
                new GLib.Variant('a(sss)', withVerdictMute(entries, id, family, headline)));
        }
        // The user's intent is "make this go away now". The map entry is
        // cleared by the destroy handler.
        this._notifications.get(notificationKey(id, family))?.destroy(
            MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);
    }

    _ensureSource() {
        if (this._source) return this._source;

        this._source = new MessageTray.Source({
            title: _('USBee'),
            iconName: ICON_NAME,
        });

        // RESEARCH §Pitfall B — Source destroys itself when the user
        // dismisses the last notification; we MUST null our ref so the
        // next emit recreates it. Otherwise we'd hand out a dead handle.
        this._source.connect('destroy', () => {
            this._source = null;
        });

        Main.messageTray.add(this._source);
        return this._source;
    }

    dispose() {
        // Drop live notifications first; then destroy the source. The
        // source's 'destroy' handler will null this._source.
        this.onDaemonVanished();
        if (this._source) {
            this._source.destroy();
            this._source = null;
        }
    }
}
