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

// CI runs this file through tests/shell-stub.js, which fakes the two Shell UI modules above.
import {deviceChangeSubject, idMoves, isNotifiableVerdict, isVerdictMuted,
    runVerdictMuteMigration, shouldToastDeviceChange,
    snapshotKeepsVerdictNotification, verdictMuteEntries,
    withMovedVerdictMuteIds, withVerdictMute} from './notify-policy.js';
import {isRateIgnoredVerdict, rateIgnoreEntries} from './rate-ignores.js';
// This file never reads a verdict's summary or detail prose itself.
import {verdictNotificationText} from './verdict-text.js';

// NUL cannot occur in a D-Bus string, so the joined (id, family) key is unambiguous.
const KEY_SEPARATOR = '\u0000';
const notificationKey = (id, family) => id + KEY_SEPARATOR + family;

const ICON_NAME = 'drive-harddisk-usb-symbolic';

/**
 * One msgid per shape, not ngettext. _('…').format() is mandatory: xgettext silently skips
 * template literals.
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
        this._settings = settings;
        // Unused here; kept for symmetry with DBusClient.
        this._registry = registry;
        this._extension = extension;

        // Persistent verdict notifications by notificationKey(id, family); transient device-change
        // toasts never enter.
        this._notifications = new Map();
        // Mutable: a reconnected move updates the id the mute action writes.
        this._subjects = new WeakMap();
        this._source = null;

        // Migrate the old mute keys before the client subscribes; a failure keeps them and retries
        // on the next enable.
        try {
            runVerdictMuteMigration(this._settings,
                list => new GLib.Variant('a(sss)', list),
                n => _('USB-C Port %d').format(n));
        } catch (e) {
            logError(e, 'USBee: verdict-mutes migration failed');
        }
    }

    /**
     * One persistent notification per (id, family) for a `warning`, updated in place, dismissed
     * on `cleared` or a downgrade. `info` and `notice` never notify.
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

        // Read live, never cached.
        const entries = verdictMuteEntries(
            this._settings.get_value('verdict-mutes').deepUnpack());
        if (isVerdictMuted(entries, id, family)) {
            this._notifications.get(key)?.destroy(
                MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);
            return;
        }

        // An ignored device raises no data_rate notification; read live, like the mute list.
        const rateKey = typeof context?.rateIgnoreKey === 'string'
            ? context.rateIgnoreKey : null;
        const ignores = rateIgnoreEntries(
            this._settings.get_value('data-rate-ignores').deepUnpack());
        if (isRateIgnoredVerdict(ignores, family, rateKey)) {
            this._notifications.get(key)?.destroy(
                MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);
            return;
        }

        // Plain text only: body markup stays off, never Pango markup.
        const {title, body} = verdictNotificationText(family, verdict, context ?? {});

        const existing = this._notifications.get(key);
        if (existing) {
            // GNOME 46 removed Notification.update(); setting the properties re-renders the tray
            // item.
            existing.title = title;
            existing.body = body;
            // Raised before the device was identified: keep the key a later event brings, so
            // ignoring the device still dismisses it.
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

        notification.addAction(_("Don't notify about this again"), () => {
            this._muteVerdict(subject.id, subject.family, subject.headline);
        });
        // On a locked screen the Shell silently refuses to open the prefs window.
        notification.addAction(_('Open Preferences'), () => {
            this._extension.openPreferences();
        });

        // Identity check: a stale destroy must not drop a newer entry. The key is read at destroy
        // time, as a reconnected move may change it.
        notification.connect('destroy', () => {
            const current = notificationKey(subject.id, subject.family);
            if (this._notifications.get(current) === notification)
                this._notifications.delete(current);
        });

        this._notifications.set(key, notification);
        source.addNotification(notification);
    }

    /** One transient title-only toast per event; DBusClient forwards only notable ones. */
    onDeviceChange(kind, members, rootInfo) {
        if (kind !== 'added' && kind !== 'removed') return;
        const subject = deviceChangeSubject(members);
        if (subject === null) return;

        // Read live, never cached.
        const scope = this._settings.get_string('device-change-notify-scope');
        if (!shouldToastDeviceChange(scope, rootInfo)) return;

        const source = this._ensureSource();
        // Title only, for a compact tray item. The headline is daemon data and goes only into
        // .title.
        const notification = new MessageTray.Notification({
            source,
            title: deviceChangeTitle(kind === 'added', subject),
            body: '',
            iconName: ICON_NAME,
            urgency: MessageTray.Urgency.NORMAL,
            // Transient, or every plug and unplug would pile up in the calendar drawer.
            isTransient: true,
        });
        source.addNotification(notification);
    }

    /** A dock comes back with new ids; open notifications and mutes follow them. No toast. */
    onDevicesReconnected(previousIds, ids) {
        const moves = idMoves(previousIds, ids);
        if (moves.size === 0) return;

        // Rebuilt in one pass so chained or swapped ids cannot collide; on a clash the shown one
        // stays.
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
     * Removed entries take their verdicts with them and no `cleared` fires: dismiss here or
     * never.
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
     * Dismisses notifications whose warning the snapshot lacks, for verdicts that left without
     * a `cleared`.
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
     * Dismisses live data_rate notifications of ignored devices; un-ignoring re-raises nothing
     * until the next warning.
     */
    dismissIgnoredRateNotifications() {
        // Read live, never cached.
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

    _muteVerdict(id, family, headline) {
        const entries = verdictMuteEntries(
            this._settings.get_value('verdict-mutes').deepUnpack());
        // Defensive — the user could double-click the action button.
        if (!isVerdictMuted(entries, id, family)) {
            this._settings.set_value('verdict-mutes',
                new GLib.Variant('a(sss)', withVerdictMute(entries, id, family, headline)));
        }
        this._notifications.get(notificationKey(id, family))?.destroy(
            MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);
    }

    _ensureSource() {
        if (this._source) return this._source;

        this._source = new MessageTray.Source({
            title: _('USBee'),
            iconName: ICON_NAME,
        });

        // The Source destroys itself when its last notification is dismissed; drop the reference or
        // the next emit uses a dead handle.
        this._source.connect('destroy', () => {
            this._source = null;
        });

        Main.messageTray.add(this._source);
        return this._source;
    }

    dispose() {
        // Notifications first, then the source, whose 'destroy' handler nulls this._source.
        this.onDaemonVanished();
        if (this._source) {
            this._source.destroy();
            this._source = null;
        }
    }
}
