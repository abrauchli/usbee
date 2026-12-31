// SPDX-License-Identifier: GPL-3.0-or-later
// Invariants: daemon strings go only into plain-text title/body with markup off, never Pango;
// settings are read live, never cached.

import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

// CI fakes the two Shell UI modules above via tests/shell-stub.js.
import {deviceChangeSubject, idMoves, isNotifiableVerdict, isVerdictMuted,
    runVerdictMuteMigration, shouldToastDeviceChange,
    snapshotKeepsVerdictNotification, verdictMuteEntries,
    withMovedVerdictMuteIds, withVerdictMute} from './notify-policy.js';
import {isRateIgnoredVerdict, rateIgnoreEntries} from './rate-ignores.js';
import {verdictNotificationText} from './verdict-text.js';

const KEY_SEPARATOR = '\u0000';
const notificationKey = (id, family) => id + KEY_SEPARATOR + family;

const ICON_NAME = 'drive-harddisk-usb-symbolic';

/** xgettext silently skips template literals. */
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
        this._registry = registry;
        this._extension = extension;

        this._notifications = new Map();
        // A reconnected move updates the id the mute action writes.
        this._subjects = new WeakMap();
        this._source = null;

        // Migrate before the client subscribes; a failure retries on the next enable.
        try {
            runVerdictMuteMigration(this._settings,
                list => new GLib.Variant('a(sss)', list),
                n => _('USB-C Port %d').format(n));
        } catch (e) {
            logError(e, 'USBee: verdict-mutes migration failed');
        }
    }

    /** `info` and `notice` never notify. */
    onVerdictChanged(id, family, change, verdict, context) {
        if (typeof id !== 'string' || typeof family !== 'string') return;
        const key = notificationKey(id, family);

        if (!isNotifiableVerdict(change, verdict)) {
            this._notifications.get(key)?.destroy(
                MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);
            return;
        }

        const entries = verdictMuteEntries(
            this._settings.get_value('verdict-mutes').deepUnpack());
        if (isVerdictMuted(entries, id, family)) {
            this._notifications.get(key)?.destroy(
                MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);
            return;
        }

        const rateKey = typeof context?.rateIgnoreKey === 'string'
            ? context.rateIgnoreKey : null;
        const ignores = rateIgnoreEntries(
            this._settings.get_value('data-rate-ignores').deepUnpack());
        if (isRateIgnoredVerdict(ignores, family, rateKey)) {
            this._notifications.get(key)?.destroy(
                MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);
            return;
        }

        const {title, body} = verdictNotificationText(family, verdict, context ?? {});

        const existing = this._notifications.get(key);
        if (existing) {
            // GNOME 46 removed Notification.update().
            existing.title = title;
            existing.body = body;
            // Keep the key a later event brings, so ignoring the device still dismisses it.
            const known = this._subjects.get(existing);
            if (known && rateKey !== null)
                known.rateIgnoreKey = rateKey;
            return;
        }

        const source = this._ensureSource();
        // NORMAL: HIGH would override Do Not Disturb, LOW would suppress the banner.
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
            rateIgnoreKey: rateKey,
        };
        this._subjects.set(notification, subject);

        notification.addAction(_("Don't notify about this again"), () => {
            this._muteVerdict(subject.id, subject.family, subject.headline);
        });
        // On a locked screen the Shell silently refuses to open prefs.
        notification.addAction(_('Open Preferences'), () => {
            this._extension.openPreferences();
        });

        // A stale destroy must not drop a newer entry; a reconnected move may change the key.
        notification.connect('destroy', () => {
            const current = notificationKey(subject.id, subject.family);
            if (this._notifications.get(current) === notification)
                this._notifications.delete(current);
        });

        this._notifications.set(key, notification);
        source.addNotification(notification);
    }

    onDeviceChange(kind, members, rootInfo) {
        if (kind !== 'added' && kind !== 'removed') return;
        const subject = deviceChangeSubject(members);
        if (subject === null) return;

        const scope = this._settings.get_string('device-change-notify-scope');
        if (!shouldToastDeviceChange(scope, rootInfo)) return;

        const source = this._ensureSource();
        const notification = new MessageTray.Notification({
            source,
            title: deviceChangeTitle(kind === 'added', subject),
            body: '',
            iconName: ICON_NAME,
            urgency: MessageTray.Urgency.NORMAL,
            // Transient, or plugs pile up in the calendar drawer.
            isTransient: true,
        });
        source.addNotification(notification);
    }

    onDevicesReconnected(previousIds, ids) {
        const moves = idMoves(previousIds, ids);
        if (moves.size === 0) return;

        // One pass so swapped ids cannot collide; on a clash the shown one stays.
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

        // Write only on real change, so dconf is not rewritten.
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

    /** No `cleared` fires for removed entries. */
    onEntriesRemoved(ids) {
        if (!Array.isArray(ids) || ids.length === 0) return;
        const gone = new Set(ids);
        // Copy first: destroy handlers mutate the map.
        for (const n of Array.from(this._notifications.values())) {
            const subject = this._subjects.get(n);
            if (subject && gone.has(subject.id))
                n.destroy(MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);
        }
    }

    onDevicesSnapshot(devices) {
        for (const n of Array.from(this._notifications.values())) {
            const subject = this._subjects.get(n);
            if (subject && !snapshotKeepsVerdictNotification(devices, subject.id, subject.family))
                n.destroy(MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);
        }
    }

    onDaemonVanished() {
        // Copy first: destroy handlers mutate the map.
        for (const n of Array.from(this._notifications.values()))
            n.destroy(MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);

        this._notifications.clear();
    }

    dismissIgnoredRateNotifications() {
        const ignores = rateIgnoreEntries(
            this._settings.get_value('data-rate-ignores').deepUnpack());
        // Copy first: destroy handlers mutate the map.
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

        // The Source destroys itself with its last notification; drop the dead handle.
        this._source.connect('destroy', () => {
            this._source = null;
        });

        Main.messageTray.add(this._source);
        return this._source;
    }

    dispose() {
        this.onDaemonVanished();
        if (this._source) {
            this._source.destroy();
            this._source = null;
        }
    }
}
