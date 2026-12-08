// SPDX-License-Identifier: GPL-3.0-or-later
// src/notifier.js
//
// MessageTray-based notifier for CapabilityDegraded / CapabilityRestored
// events forwarded by src/dbus-client.js.
//
// Contract (see 02-01-PLAN.md <interfaces>):
//   constructor(settings, registry, extension)
//   onDaemonAppeared()      — start the 2.5 s suppression window
//   onDaemonVanished()      — destroy every live notification + clear map
//   onCapabilityDegraded(portNumber, summary, detail)
//   onCapabilityRestored(portNumber)
//   onDataRateDegraded(id, summary, _detail, headline)  — persistent, keyed
//                             on the daemon's STRING device id (quick task
//                             260905-b0s §D-5)
//   onDataRateRestored(id)  — dismiss-only
//   onDeviceAdded(id, headline, kind?)    — transient "Connected: …" toast
//   onDeviceRemoved(id, headline, kind?)  — transient "Disconnected: …" toast
//   dispose()               — destroy source + all notifications
//
// Invariants:
//   - Plain ES class (not GObject) — D-17 / RESEARCH §Code Example #1.
//   - One MessageTray.Source created lazily on first emit; nulled by its
//     own 'destroy' signal handler so the next emit re-creates it
//     (RESEARCH §Pitfall B).
//   - Per-port coalescing: one Notification object per portNumber stored
//     in this._notifications; second event reuses it by assigning .title
//     and .body directly. The GNOME 46 refactor removed both the legacy
//     replace-id constructor parameter AND Notification.update(); setting
//     the GObject properties triggers notify::* which the tray re-renders.
//     Actions are added once at construction and persist — same port always
//     means the same two action buttons, so no clear-and-re-add needed.
//   - port-mutes is read LIVE every CapabilityDegraded — never cached
//     (RESEARCH §Pitfall G).
//   - Daemon strings (summary, detail) flow ONLY into plain text properties.
//     Never enable Pango markup on the notification body and never run
//     daemon strings through template interpolation (RESEARCH §Security V5).
//   - The daemon's DataRateDegraded `detail` is accepted and NOT rendered
//     (quick task 260910-o99). usbeehive composes it as
//     "Device advertises up to <rate>; move it to a faster port or use a
//     cable that supports it" (usbeehive src/bos.rs:824), and that second
//     clause is a remedy neither program can back — the reference machine's
//     RTL8153 is capped by a USB-2.0-only GL850 hub INSIDE the monitor, so
//     no port on the computer would help. USBee does not split the daemon's
//     sentence either; splitting on the ';' would invent a claim boundary
//     the wire does not define. It drops the string whole and composes its
//     own body under gettext, the same discipline buildLinkBlock() follows
//     in src/popover.js.

import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

// The mute-list and scope decisions live in a zero-import module so bare-gjs
// CI can unit-test them; this file cannot be loaded outside gnome-shell.
import {dataRateMuteEntries, isDataRateMuted, isNotifiableVerdict,
    isVerdictMuted, runVerdictMuteMigration, shouldToastDeviceChange,
    verdictMuteEntries, withDataRateMute, withVerdictMute} from './notify-policy.js';
// Every verdict title and body is composed there, under gettext, from the
// verdict's code and facts. This file never reads the verdict's summary or
// detail prose itself.
import {verdictNotificationText} from './verdict-text.js';

// Persistent notifications are keyed on the (id, family) pair. NUL cannot
// occur in a D-Bus string, so the joined key is unambiguous.
const KEY_SEPARATOR = '\u0000';
const notificationKey = (id, family) => id + KEY_SEPARATOR + family;

// 2.5 s in microseconds (GLib.get_monotonic_time units). Drops the burst
// of CapabilityDegraded events that the daemon may replay immediately
// after NameOwnerChanged null->owner. RESEARCH §Code Example #3.
const SUPPRESSION_WINDOW_US = 2_500_000;

export class Notifier {
    constructor(settings, registry, extension) {
        // Gio.Settings bound to org.gnome.shell.extensions.usbee — extension.getSettings().
        this._settings = settings;
        // SignalRegistry — stored for symmetry with DBusClient. The
        // Notifier registers nothing on it today; per-Notification and
        // per-Source 'destroy' handlers are self-cleaning. Future rate-cap
        // timers would land here.
        this._registry = registry;
        // The Extension instance — used by the 'Open Preferences' action
        // to call extension.openPreferences() (RESEARCH §Pitfall K).
        this._extension = extension;

        // Coalescing map for PERSISTENT notifications. Two key types share
        // it and cannot collide: an int portNumber for CapabilityDegraded
        // (charging, keyed on a Type-C port) and a string device id for
        // DataRateDegraded (data, keyed on `usb:<bus_port>`). Map keys are
        // compared with SameValueZero, so 5 and '5' are distinct entries.
        this._notifications = new Map();
        // Lazily constructed in _ensureSource(), nulled by its 'destroy'.
        this._source = null;
        // Monotonic deadline; events with now < _suppressUntil are dropped.
        this._suppressUntil = 0;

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
     *   headlineOf: function(string): ?string}} context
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
            return;
        }

        const source = this._ensureSource();
        // NORMAL: a warning verdict is informational, not safety-critical.
        // HIGH would override Do Not Disturb; LOW would suppress the banner.
        const notification = new MessageTray.Notification({
            source,
            title,
            body,
            iconName: 'drive-harddisk-usb-symbolic',
            urgency: MessageTray.Urgency.NORMAL,
        });

        const headline = typeof context?.headline === 'string' && context.headline !== ''
            ? context.headline : id;
        // UI-SPEC §Focal-Point — primary mute first, secondary prefs second.
        notification.addAction(_("Don't notify about this again"), () => {
            this._muteVerdict(id, family, headline);
        });
        // When the screen is locked the Shell silently refuses to open the
        // prefs window; this action surface is outside our gating reach
        // (RESEARCH §Pitfall K).
        notification.addAction(_('Open Preferences'), () => {
            this._extension.openPreferences();
        });

        // Identity check — a stale destroy callback must not clobber a newer
        // entry that already replaced this one (RESEARCH §Pitfall C).
        notification.connect('destroy', () => {
            if (this._notifications.get(key) === notification)
                this._notifications.delete(key);
        });

        this._notifications.set(key, notification);
        source.addNotification(notification);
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

    onDaemonAppeared() {
        this._suppressUntil = GLib.get_monotonic_time() + SUPPRESSION_WINDOW_US;
    }

    onDaemonVanished() {
        // Destroying inside the iteration is fine — the destroy handler
        // mutates the map but we use .values() snapshot semantics via
        // Array.from to be safe against future SpiderMonkey changes.
        for (const n of Array.from(this._notifications.values()))
            n.destroy(MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);

        this._notifications.clear();
    }

    onCapabilityDegraded(portNumber, summary, detail) {
        const now = GLib.get_monotonic_time();
        if (now < this._suppressUntil) return;

        // LIVE read — never cache (RESEARCH §Pitfall G / §Pattern 2).
        const mutes = this._settings.get_strv('port-mutes');
        if (mutes.includes(String(portNumber))) return;

        this._emitDegraded(portNumber, summary, detail);
    }

    onCapabilityRestored(portNumber) {
        const existing = this._notifications.get(portNumber);
        if (!existing) return;
        // The notification's own 'destroy' handler nulls the map entry.
        existing.destroy(MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);
    }

    /**
     * DataRateDegraded — a device linked below the rate its own descriptor
     * says it needs (usbeehive's `usb_link_verdict == "Degraded"`).
     *
     * Persistent and coalesced by device id, the same shape as
     * CapabilityDegraded. What makes it safe to raise as a notification at
     * all is the daemon's conservatism: `Degraded` means `negotiated <
     * functional_floor`, i.e. the device's OWN `bFunctionalitySupport`
     * declares it will not work properly at the speed it got. That is a
     * malfunction report, not advice. The merely informational
     * `BelowCapability` verdict never reaches here and must never raise
     * anything.
     *
     * It still fires, and still at Urgency.NORMAL, even though USBee can
     * name no remedy: the fault is real, it surfaces at plug time when the
     * user is holding the cable, and Urgency.LOW would suppress the banner
     * outright (gnome-shell messageTray `_onNotificationRequestBanner`
     * returns early for LOW) — filing a genuine fault silently in the tray
     * would trade a false remedy for a false calm. The per-device mute
     * action is the exit for anyone who disagrees.
     *
     * The 2.5 s daemon-appear suppression applies, so a permanently
     * misplugged device does not toast on every login; it stays visible on
     * the tile and in the popover instead.
     *
     * @param {string} id        Daemon device id, e.g. 'usb:5-2.1.1'.
     * @param {string} summary   Daemon prose, one line. A measurement
     *                           ("Linked at 480 Mb/s — below the 5 Gb/s
     *                           this device needs"); safe to show verbatim.
     * @param {string} _detail   Daemon prose. Accepted for wire symmetry and
     *                           deliberately NOT rendered — see the header.
     * @param {string} headline  Device name resolved by the caller from the
     *                           store; falls back to the id.
     */
    onDataRateDegraded(id, summary, _detail, headline) {
        if (GLib.get_monotonic_time() < this._suppressUntil) return;

        // LIVE read — never cache (RESEARCH §Pitfall G / §Pattern 2).
        const entries = dataRateMuteEntries(
            this._settings.get_value('data-rate-mutes').deep_unpack());
        if (isDataRateMuted(entries, id)) return;

        this._emitDataRateDegraded(id, summary, headline);
    }

    /**
     * DataRateRestored — dismiss-only, exactly like CapabilityRestored.
     * There is nothing for the user to do; the notification going away IS
     * the feedback, and a "your USB link is fine again" toast would be
     * noise.
     *
     * @param {string} id  Daemon device id.
     */
    onDataRateRestored(id) {
        const existing = this._notifications.get(id);
        if (!existing) return;
        existing.destroy(MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);
    }

    /**
     * Transient "Connected: <headline>" toast for a DeviceAdded D-Bus signal.
     * Deliberately stateless — does NOT participate in the per-port
     * coalescing map (CONTEXT 260526-c6p "transient (do NOT persist across
     * emit)"). The caller resolves the headline string.
     *
     * @param {string} _id        Daemon-emitted device id (unused — present
     *                            for API symmetry with onDeviceRemoved).
     * @param {string} headline   Pre-resolved title string (daemon-sourced).
     * @param {?{category: string, deviceClass: string}} kind  Optional
     *   classification for the 'power' scope filter. When undefined,
     *   default-allow (avoids dropping toasts when DeviceStore lacks the
     *   entry, e.g. DeviceAdded racing ahead of ListDevices).
     */
    onDeviceAdded(_id, headline, kind) {
        this._emitDeviceChange(headline, kind, /* added */ true);
    }

    /**
     * Transient "Disconnected: <headline>" toast for a DeviceRemoved D-Bus
     * signal. The caller (DBusClient) MUST resolve `headline` from the
     * pre-removal DeviceStore snapshot — by the time this method runs the
     * store may already have been mutated.
     *
     * @param {string} _id        Daemon-emitted device id (unused — present
     *                            for API symmetry).
     * @param {string} headline   Pre-resolved title string (falls back to
     *                            id at the call site).
     * @param {?{category: string, deviceClass: string}} kind  Optional
     *   classification for the 'power' scope filter. When undefined,
     *   default-allow.
     */
    onDeviceRemoved(_id, headline, kind) {
        this._emitDeviceChange(headline, kind, /* added */ false);
    }

    _emitDeviceChange(headline, kind, added) {
        // Suppression guard — same 2.5 s window as CapabilityDegraded.
        // Drops the burst of stale Add/Remove events the daemon may replay
        // immediately after NameOwnerChanged null->owner.
        if (GLib.get_monotonic_time() < this._suppressUntil) return;

        // LIVE read — never cache (RESEARCH §Pitfall G / §Pattern 2).
        // The scope filter, the hardwired suppression and the
        // unknown-kind default-allow all live in notify-policy.js so CI can
        // test them without gnome-shell.
        const scope = this._settings.get_string('device-change-notify-scope');
        if (!shouldToastDeviceChange(scope, kind)) return;

        const source = this._ensureSource();

        // Title via _('…').format(…) — xgettext silently skips template
        // literals (RESEARCH §Pitfall I), so the literal stays intact.
        const title = added
            ? _('Connected: %s').format(headline)
            : _('Disconnected: %s').format(headline);

        // Title-only toast — body is empty so the tray renders compactly
        // and the icon column stays meaningful. Daemon string `headline`
        // flows ONLY into the .title property (T-01-02 invariant).
        const notification = new MessageTray.Notification({
            source,
            title,
            body: '',
            iconName: 'drive-harddisk-usb-symbolic',
            urgency: MessageTray.Urgency.NORMAL,
        });

        // Deliberately NOT added to this._notifications — device-change
        // toasts are transient (CONTEXT decision). No actions either —
        // there is no actionable user choice for a connect / disconnect.
        source.addNotification(notification);
    }

    _ensureSource() {
        if (this._source) return this._source;

        this._source = new MessageTray.Source({
            title: _('USBee'),
            iconName: 'drive-harddisk-usb-symbolic',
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

    _emitDegraded(portNumber, summary, detail) {
        const source = this._ensureSource();

        // UI-SPEC §Copywriting — em-dash is U+2014 (single character).
        // The _(...).format(...) shape is mandatory: xgettext silently
        // skips template literals (RESEARCH §Pitfall I).
        const title = _('USB-C Port %d — %s').format(portNumber, summary);
        // Daemon string verbatim — never wrap in _(), never markup
        // (RESEARCH §Security V5, DIAG-02). Unlike the data-rate detail this
        // one IS rendered: every charging detail usbeehive composes is an
        // observation ("Cable rated for 60W, but charger can deliver 100W",
        // usbeehive src/diagnostic.rs:96-140) and none of them prescribes a
        // remedy. Re-audit that if the daemon's charging copy changes.
        const body = detail;

        const existing = this._notifications.get(portNumber);
        if (existing) {
            // GNOME 46 removed Notification.update(); set GObject properties
            // directly — the tray UI listens for notify::title and notify::body
            // and re-renders in place. Actions persist from construction; same
            // port means the same two buttons, so we never re-add them.
            existing.title = title;
            existing.body = body;
            return;
        }

        // RESEARCH §Standard Stack — Urgency.NORMAL: degraded charging is
        // informational, not safety-critical. HIGH would override DND.
        const notification = new MessageTray.Notification({
            source,
            title,
            body,
            iconName: 'drive-harddisk-usb-symbolic',
            urgency: MessageTray.Urgency.NORMAL,
        });

        this._addActions(notification, portNumber);

        // RESEARCH §Pitfall C — identity check prevents a stale destroy
        // callback (fired AFTER a new notification replaced this one in
        // the map) from clobbering the new entry.
        notification.connect('destroy', (_n, _reason) => {
            if (this._notifications.get(portNumber) === notification)
                this._notifications.delete(portNumber);
        });

        this._notifications.set(portNumber, notification);
        source.addNotification(notification);
    }

    _emitDataRateDegraded(id, summary, headline) {
        const source = this._ensureSource();

        // The daemon's summary is one line of English prose describing the
        // shortfall; the headline names the device. `_(…).format(…)` is
        // mandatory — xgettext silently skips template literals
        // (RESEARCH §Pitfall I).
        // Translators: notification title; %1$s is a device name, %2$s the
        // daemon's one-line description of the data-rate shortfall.
        const title = _('%s — %s').format(headline || id, summary);

        // The body USBee composes itself, in place of the daemon's `detail`.
        // It is exhaustive and needs no topology: `Degraded` means the
        // device's own descriptor advertises more than it negotiated, so the
        // device is not the limit by its own account, and everything else on
        // a USB path is the cable, the receptacle or an intervening hub.
        // Which of the three it is, USBee cannot see — so it lists them and
        // stops, exactly as the popover's connector hint does. Naming a
        // culprit needs the daemon to publish an upstream-chain verdict.
        // Translators: notification body for a device that linked below the
        // speed its own descriptor says it needs. USBee can see THAT the
        // link fell short, never WHERE — so this must stay a list of
        // candidates and must never tell the user to change ports.
        const body = _('The cause could be the cable, the port, or a hub in between');

        const existing = this._notifications.get(id);
        if (existing) {
            // Same in-place update as _emitDegraded: GNOME 46 removed
            // Notification.update(), so set the GObject properties and let
            // notify::title / notify::body re-render the tray item.
            existing.title = title;
            existing.body = body;
            return;
        }

        const notification = new MessageTray.Notification({
            source,
            title,
            body,
            iconName: 'drive-harddisk-usb-symbolic',
            // NORMAL, like a degraded charge: informational, not
            // safety-critical. HIGH would override Do Not Disturb.
            urgency: MessageTray.Urgency.NORMAL,
        });

        notification.addAction(_("Don't notify for this device again"), () => {
            this._muteById(id, headline);
        });
        notification.addAction(_('Open Preferences'), () => {
            this._extension.openPreferences();
        });

        // Identity check — a stale destroy callback must not clobber a
        // newer entry that already replaced this one (RESEARCH §Pitfall C).
        notification.connect('destroy', (_n, _reason) => {
            if (this._notifications.get(id) === notification)
                this._notifications.delete(id);
        });

        this._notifications.set(id, notification);
        source.addNotification(notification);
    }

    /**
     * Mute one device's data-rate warnings. Keyed on the daemon id, which is
     * topological — so this means "this device on this port", and replugging
     * it anywhere else yields a different id, which the mute does not cover.
     * That is a statement about how ids are formed, not a promise that a
     * different port would link any faster.
     * The headline travels with it so the preferences row can name the
     * device rather than showing `usb:5-2.1.1`.
     *
     * @param {string} id
     * @param {string} headline
     */
    _muteById(id, headline) {
        const entries = dataRateMuteEntries(
            this._settings.get_value('data-rate-mutes').deep_unpack());
        // Defensive — the user could double-click the action button.
        if (!isDataRateMuted(entries, id)) {
            this._settings.set_value('data-rate-mutes',
                new GLib.Variant('a(ss)', withDataRateMute(entries, id, headline)));
        }
        // The user's intent is "make this go away now". The map entry is
        // cleared by the destroy handler.
        const n = this._notifications.get(id);
        if (n) n.destroy(MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);
    }

    _addActions(notification, portNumber) {
        // UI-SPEC §Focal-Point — primary mute first, secondary prefs second.
        notification.addAction(_("Don't notify for this port again"), () => {
            this._muteByPort(portNumber);
        });
        // Note: when the screen is locked, the Shell silently refuses to
        // open the prefs window. STATE-04 already hides the tile-menu
        // Preferences row in that state, but the notification action
        // surface is outside our gating reach (RESEARCH §Pitfall K).
        notification.addAction(_('Open Preferences'), () => {
            this._extension.openPreferences();
        });
    }

    _muteByPort(portNumber) {
        // RESEARCH §Pitfall F — port-mutes is `as`; the daemon's
        // port_number is `i`. Always stringify on write, compare as
        // strings on read.
        const id = String(portNumber);
        const mutes = this._settings.get_strv('port-mutes');
        // Defensive — the user could double-click the action button.
        if (mutes.includes(id)) {
            const n = this._notifications.get(portNumber);
            if (n) n.destroy(MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);
            return;
        }
        mutes.push(id);
        this._settings.set_strv('port-mutes', mutes);

        // UI-SPEC §Interactions — the user's intent is "make this go away
        // now". The map entry is cleared by the destroy handler.
        const n = this._notifications.get(portNumber);
        if (n) n.destroy(MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);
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
