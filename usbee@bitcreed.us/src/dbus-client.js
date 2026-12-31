// SPDX-License-Identifier: GPL-3.0-or-later
// The daemon never replays devices or verdicts on start and settles hot-plug bursts itself: no
// suppression window, no debounce.

import GObject from 'gi://GObject';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

// Only modules that load under bare gjs, so not device-store.js.
import {DaemonState, IFACE_GENERATION, MIN_USBEEHIVE_VERSION, isVersionAtLeast}
    from './daemon-status.js';
import {resolveHeadline} from './link-verdict.js';
import {featureSet, unpackDict, verdictOf} from './wire-unpack.js';
import {RENUMBER_CATEGORIES, RENUMBER_HOLD_MS, idMoves, identityKey}
    from './notify-policy.js';
import {rateIgnoreKey} from './rate-ignores.js';
import {RenumberCoalescer} from './renumber-coalescer.js';
import {queryInterfaceGeneration} from './service-probe.js';

const BUS_NAME       = 'org.usbeehive.Devices';
const OBJECT_PATH    = '/org/usbeehive/Devices';
const INTERFACE_NAME = 'org.usbeehive.Devices6';

// Byte-equal to dbus-iface.xml minus the doctype (tested), inlined to avoid a file load. Refresh is
// unused, kept for a manual re-snapshot.
const IFACE_XML = `<node>
  <interface name="org.usbeehive.Devices6">
    <method name="ListDevices">
      <arg type="a(ssssssa{sv})" direction="out" name="entries"/>
    </method>
    <method name="GetDevice">
      <arg type="s" direction="in" name="id"/>
      <arg type="(ssssssa{sv})" direction="out" name="entry"/>
    </method>
    <method name="Refresh">
      <arg type="u" direction="out" name="generation"/>
    </method>
    <property name="Version" type="s" access="read">
      <annotation name="org.freedesktop.DBus.Property.EmitsChangedSignal" value="const"/>
    </property>
    <property name="Features" type="as" access="read">
      <annotation name="org.freedesktop.DBus.Property.EmitsChangedSignal" value="const"/>
    </property>
    <signal name="VerdictChanged">
      <arg type="s" name="id"/>
      <arg type="s" name="family"/>
      <arg type="s" name="change"/>
      <arg type="a{sv}" name="verdict"/>
    </signal>
    <signal name="DevicesChanged">
      <arg type="u" name="generation"/>
      <arg type="s" name="kind"/>
      <arg type="s" name="root_id"/>
      <arg type="a(ss)" name="members"/>
      <arg type="a{sv}" name="detail"/>
    </signal>
  </interface>
</node>
`;

const UsbeehiveProxy = Gio.DBusProxy.makeProxyWrapper(IFACE_XML);

// Bounds the map against a signal flood.
const RECENT_HEADLINES_MAX = 64;

// NUL cannot occur in a D-Bus string, so waitingKey(id, '') prefixes only that id's keys.
const waitingKey = (id, family) => `${id}\u0000${family}`;

// The message match covers an unmapped error.
function isExpectedReadError(error) {
    if (error?.matches?.(Gio.DBusError, Gio.DBusError.UNKNOWN_PROPERTY)
        || error?.matches?.(Gio.DBusError, Gio.DBusError.NAME_HAS_NO_OWNER))
        return true;
    const message = String(error?.message ?? error);
    return message.includes('org.freedesktop.DBus.Error.UnknownProperty')
        || message.includes('org.freedesktop.DBus.Error.NameHasNoOwner');
}

export const DBusClient = GObject.registerClass({
    Signals: {
        'ready':           {},
        'lost':            {},
        'devices-changed': {},
        'daemon-too-old':  {},
    },
}, class DBusClient extends GObject.Object {
    constructor(registry, store, notifier) {
        super();
        this._registry = registry;
        this._store = store;
        this._notifier = notifier;
        this._proxy = null;
        this._constructing = false;
        this._appearedAgain = false;
        this._stopped = false;
        // From DevicesChanged arguments only: the cached Generation gets no PropertiesChanged.
        this._heldGeneration = 0;
        this._snapshotSeq = 0;
        this._pendingSnapshot = null;
        this._snapshotInFlight = false;
        // `reconnected` renames a record; `cleared`, `removed` or a vanish drops it.
        this._waitingVerdicts = new Map();
        this._recentHeadlines = new Map();
        this._lifecycle = 0;
        this._versionReadOwner = null;
        // A transient Features read failure, retried on the next popover open.
        this._featuresRetry = false;
        this._coalescer = new RenumberCoalescer({
            holdMs: RENUMBER_HOLD_MS,
            schedule: (ms, fn) => this._schedule(ms, fn),
            onToast: (kind, pairs, info) => this._notifier?.onDeviceChange(kind, pairs, info),
            onMove: (from, to) => {
                this._store.moveIds([from], [to]);
                this._notifier?.onDevicesReconnected([from], [to]);
            },
        });
    }

    /**
     * Unregistered before `fn` runs, so dispose() never removes a fired source. Returns a
     * cancel function.
     */
    _schedule(ms, fn) {
        let done = false;
        let unregister = null;
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            done = true;
            unregister?.();
            fn();
            return GLib.SOURCE_REMOVE;
        });
        unregister = this._registry.addTimeout(id);
        return () => {
            if (done) return;
            done = true;
            unregister();
            GLib.Source.remove(id);
        };
    }

    start() {
        const watchId = Gio.bus_watch_name(
            Gio.BusType.SESSION,
            BUS_NAME,
            Gio.BusNameWatcherFlags.NONE,
            () => this._onAppeared(),
            () => this._onVanished(),
        );
        this._registry.addBusWatch(watchId);
    }

    stop() {
        // The SignalRegistry cannot reach a proxy still being built.
        this._stopped = true;
        this._proxy = null;
    }

    _onAppeared() {
        if (this._proxy !== null) {
            // g-name-owner may not have propagated yet; the owner notify then drives the snapshot.
            if (this._proxy.gNameOwner !== null) this._onProxyOwnerAcquired();
            return;
        }
        if (this._constructing) {
            this._appearedAgain = true;
            return;
        }
        this._constructing = true;
        this._constructProxy(
            (proxy, error) => {
                const appearedAgain = this._appearedAgain;
                this._appearedAgain = false;
                this._constructing = false;
                if (this._stopped) return;
                if (error) {
                    logError(error, 'USBee: proxy construction failed');
                    if (appearedAgain) this._onAppeared();
                    return;
                }
                this._proxy = proxy;

                // Wired before the version gate, so a rejected daemon's replacement is still seen.
                const ownerId = this._proxy.connect(
                    'notify::g-name-owner',
                    () => this._onProxyOwnerChanged());
                this._registry.addSignal(this._proxy, ownerId);

                this._subscribeSignals();

                // The daemon exited during construction; its missing Version says nothing.
                if (this._proxy.gNameOwner === null) return;

                if (!this._applyVersionGate()) return;

                this._markRunning(this._proxy.Features);
            });
    }

    /**
     * A new instance restarts Generation at 1. Features is stored first so the snapshot is
     * already gated.
     */
    _markRunning(features, retry = false) {
        this._featuresRetry = retry === true;
        this._store.setFeatures(featureSet(features));
        this._store.setDaemonRunning(true);
        this._heldGeneration = 0;
        this._pendingSnapshot = this._snapshotImmediate();
        this.emit('ready');
    }

    /** Async: a sync constructor would block the Shell's main loop. */
    _constructProxy(callback) {
        new UsbeehiveProxy(Gio.DBus.session, BUS_NAME, OBJECT_PATH, callback);
    }

    /** connectSignal, not connect: D-Bus signals. */
    _subscribeSignals() {
        const verdictId = this._proxy.connectSignal('VerdictChanged',
            (_proxy, _sender, [id, family, change, verdict]) => {
                this._onVerdictChanged(id, family, change, unpackDict(verdict));
            });
        this._registry.addProxySignal(this._proxy, verdictId);

        const devicesId = this._proxy.connectSignal('DevicesChanged',
            (_proxy, _sender, [generation, kind, rootId, members, detail]) => {
                this._onDevicesChanged(generation, kind, rootId, members,
                    unpackDict(detail));
            });
        this._registry.addProxySignal(this._proxy, devicesId);
    }

    _applyVersionGate(daemonVersion = this._proxy?.Version) {
        if (isVersionAtLeast(daemonVersion, MIN_USBEEHIVE_VERSION))
            return true;
        this._store.setDaemonOutOfDate(
            typeof daemonVersion === 'string' ? daemonVersion : '');
        this._store.setDevices([]);
        this.emit('daemon-too-old');
        if (typeof daemonVersion !== 'string' || daemonVersion === '')
            this._probeInterfaceGeneration();
        return false;
    }

    /** A newer Devices<N> means TOO_NEW: do not tell the user to update the daemon. */
    _probeInterfaceGeneration() {
        // Unit-test doubles have no get_connection.
        const conn = this._proxy?.get_connection?.();
        if (!conn) return;
        const lifecycle = this._lifecycle;
        queryInterfaceGeneration(conn, BUS_NAME, OBJECT_PATH, generation => {
            if (lifecycle !== this._lifecycle
                || this._store.daemonState !== DaemonState.OUT_OF_DATE)
                return;
            if (generation === null || generation <= IFACE_GENERATION) return;
            this._store.setDaemonTooNew();
            this._store.setDevices([]);
            this.emit('daemon-too-old');
        });
    }

    /** "appeared" can fire before the new owner propagates. Teardown may null _proxy first. */
    _onProxyOwnerChanged() {
        if (!this._proxy) return;
        if (this._proxy.gNameOwner === null)
            this._onVanished();
        else
            this._onProxyOwnerAcquired();
    }

    /** Every new owner passes the gate again. Idempotent: two paths reach it. */
    _onProxyOwnerAcquired() {
        if (this._store.daemonState !== DaemonState.STOPPED) return;
        const owner = this._proxy?.gNameOwner ?? null;
        if (owner === null || this._versionReadOwner === owner) return;
        this._versionReadOwner = owner;
        const release = () => {
            if (this._versionReadOwner === owner) this._versionReadOwner = null;
        };
        const stale = () => this._proxy?.gNameOwner !== owner
            || this._store.daemonState !== DaemonState.STOPPED;
        this._readDaemonProperty(owner, 'Version', version => {
            if (stale() || !this._applyVersionGate(version)) {
                release();
                return;
            }
            // Never from a cache that may predate the owner change.
            this._readDaemonProperty(owner, 'Features', (features, transient) => {
                release();
                if (stale()) return;
                this._markRunning(features, transient);
            });
        });
    }

    /**
     * Async Get from one instance, never the cache. The second argument marks a transient
     * error.
     */
    _readDaemonProperty(owner, name, callback) {
        const conn = this._proxy?.get_connection?.();
        if (!conn) {
            callback(this._proxy?.[name]);
            return;
        }
        conn.call(
            owner, OBJECT_PATH,
            'org.freedesktop.DBus.Properties', 'Get',
            new GLib.Variant('(ss)', [INTERFACE_NAME, name]),
            new GLib.VariantType('(v)'),
            Gio.DBusCallFlags.NONE, 2000, null,
            (source, res) => {
                let value;
                let transient = false;
                try {
                    [value] = source.call_finish(res).recursiveUnpack();
                } catch (e) {
                    value = undefined;
                    transient = !isExpectedReadError(e);
                    if (transient)
                        logError(e, `USBee: ${name} read failed`);
                }
                callback(value, transient);
            });
    }

    _onVanished() {
        // Before the STOPPED check: the store is STOPPED during the first construction.
        this._appearedAgain = false;
        // Fires twice per disconnect. Keyed on STOPPED so a gate-rejected daemon can still leave
        // OUT_OF_DATE.
        if (this._store.daemonState === DaemonState.STOPPED) return;
        this._featuresRetry = false;
        this._store.setFeatures(new Set());
        this._store.setDaemonRunning(false);
        this._store.setDevices([]);
        this._lifecycle++;
        this._snapshotSeq++;
        this._heldGeneration = 0;
        this._pendingSnapshot = null;
        this._snapshotInFlight = false;
        this._waitingVerdicts.clear();
        this._recentHeadlines.clear();
        this._coalescer.clear();
        this._notifier?.onDaemonVanished();
        this.emit('lost');
    }

    _headlineOf(id) {
        const dev = this._storedEntry(id);
        if (typeof dev?.headline === 'string' && dev.headline !== '')
            return resolveHeadline(dev);
        return this._recentHeadlines.get(id) ?? null;
    }

    /** `added` and `raised` come back to back, so the entry may still be on its way. */
    _onVerdictChanged(id, family, change, verdict) {
        if (!this._store.daemonRunning) return;
        this._store.applyVerdict(id, family, change, verdict);
        const key = waitingKey(id, family);
        this._waitingVerdicts.delete(key);
        if (change === 'raised' || change === 'updated') {
            // A change of facts alone fires no signal.
            if (this._storedEntry(id) !== null) {
                this._refreshEntry(id);
            } else if (this._snapshotInFlight) {
                const waiting = {id, family, change, verdict};
                this._waitingVerdicts.set(key, waiting);
                this._notifyAfterSnapshot(waiting)
                    .catch(e => logError(e, 'USBee: waiting verdict failed'));
                return;
            }
        }
        this._notifyVerdict(id, family, change, verdict);
    }

    /** If the snapshot failed, the event's verdict is all there is. */
    async _notifyAfterSnapshot(waiting) {
        const outcome = await this._newestSnapshot();
        const {id, family, change, verdict} = waiting;
        const key = waitingKey(id, family);
        if (outcome === null || this._waitingVerdicts.get(key) !== waiting) return;
        this._waitingVerdicts.delete(key);
        const current = outcome === false
            ? verdict : verdictOf(this._storedEntry(id), family);
        if (current)
            this._notifyVerdict(id, family, change, current);
    }

    /**
     * The daemon does not re-raise an equal verdict for a renamed entry. One pass, so swapped
     * ids survive.
     */
    _moveWaitingVerdicts(previousIds, ids) {
        const moves = idMoves(previousIds, ids);
        const records = [...this._waitingVerdicts.values()];
        const moving = records.filter(r => moves.has(r.id));
        if (moving.length === 0) return;
        this._waitingVerdicts = new Map(records
            .filter(r => !moves.has(r.id))
            .map(r => [waitingKey(r.id, r.family), r]));
        for (const record of moving) {
            record.id = moves.get(record.id);
            const key = waitingKey(record.id, record.family);
            if (!this._waitingVerdicts.has(key))
                this._waitingVerdicts.set(key, record);
        }
    }

    _notifyVerdict(id, family, change, verdict) {
        const dev = this._storedEntry(id);
        const port = dev?.sections?.typec?.port_number;
        const context = {
            headline: this._headlineOf(id) ?? id,
            portNumber: typeof port === 'number' ? port : null,
            headlineOf: other => this._headlineOf(other),
            rateIgnoreKey: dev ? rateIgnoreKey(dev) : null,
        };
        // `cleared` always passes, so no notification is left behind.
        if (change !== 'cleared'
            && (this._store.verdictAllowed?.(family, verdict?.code) === false
                || (dev && this._store.entryAllowed?.(dev) === false)))
            return;
        this._notifier?.onVerdictChanged(id, family, change, verdict, context);
    }

    refreshFeatures(onApplied) {
        if (!this._featuresRetry || !this._store.daemonRunning) return;
        const owner = this._proxy?.gNameOwner ?? null;
        if (owner === null) return;
        this._featuresRetry = false;
        const lifecycle = this._lifecycle;
        this._readDaemonProperty(owner, 'Features', (features, transient) => {
            if (lifecycle !== this._lifecycle || this._proxy?.gNameOwner !== owner
                || !this._store.daemonRunning)
                return;
            if (transient === true) {
                this._featuresRetry = true;
                return;
            }
            const set = featureSet(features);
            if (set.size === 0) return;
            this._store.applyFeatures(set);
            onApplied?.();
        });
    }

    refreshEntries(ids) {
        if (!this._store.daemonRunning || !Array.isArray(ids)) return;
        for (const id of ids) {
            if (typeof id === 'string')
                this._refreshEntry(id);
        }
    }

    /** NoSuchDevice means the entry is gone, not news. */
    _refreshEntry(id) {
        if (!this._proxy) return;
        const seq = this._snapshotSeq;
        this._proxy.GetDeviceRemote(id, (result, error) => {
            if (error) {
                if (String(error?.message ?? error).includes('org.usbeehive.Error.NoSuchDevice'))
                    return;
                logError(error, 'USBee: GetDevice failed');
                return;
            }
            if (seq !== this._snapshotSeq) return;
            this._store.replaceDevice(result?.[0]);
        });
    }

    _rootInfo(rootId) {
        const dev = this._store?.devices?.find(d => d.id === rootId);
        if (!dev) return null;
        return {
            category: dev.category,
            deviceClass: dev.sections?.identity?.device_class ?? null,
        };
    }

    _storedEntry(id) {
        return this._store?.devices?.find(d => d.id === id) ?? null;
    }

    /** Raised before the refetch, so one refresh costs one ListDevices. */
    _onDevicesChanged(generation, kind, rootId, members, detail) {
        if (!this._store.daemonRunning) return;
        const list = Array.isArray(members) ? members : [];
        const pairs = list.filter(m => Array.isArray(m)
            && typeof m[0] === 'string' && typeof m[1] === 'string');
        this._rememberHeadlines(pairs);
        const notable = detail?.notable === true;

        const removedRoot = kind === 'removed' && notable ? this._rootInfo(rootId) : null;
        const rootEntry = kind === 'removed' && notable ? this._storedEntry(rootId) : null;

        // No `cleared` fires for removed entries.
        if (kind === 'removed') {
            const ids = list
                .map(m => (Array.isArray(m) ? m[0] : undefined))
                .filter(id => typeof id === 'string');
            this._notifier?.onEntriesRemoved(ids);
            for (const key of [...this._waitingVerdicts.keys()]) {
                if (ids.some(id => key.startsWith(waitingKey(id, ''))))
                    this._waitingVerdicts.delete(key);
            }
        }

        if (kind === 'reconnected' && Array.isArray(detail?.previous_ids)) {
            // previous_ids is parallel to members, so keep the indexes.
            const previousIds = detail.previous_ids;
            const ids = list.map(m => (Array.isArray(m) ? m[0] : undefined));
            this._store.moveIds(previousIds, ids);
            this._moveWaitingVerdicts(previousIds, ids);
            this._notifier?.onDevicesReconnected(previousIds, ids);
        }

        if (typeof generation === 'number' && generation > this._heldGeneration) {
            // A failed refetch gives its generation back, so the next event retries.
            const previous = this._heldGeneration;
            this._heldGeneration = generation;
            this._pendingSnapshot = this._snapshotImmediate().then(ok => {
                if (ok === false && this._heldGeneration === generation)
                    this._heldGeneration = previous;
                return ok;
            });
        }

        if (!notable || pairs.length === 0) return;
        if (kind === 'removed') {
            if (!this._rootAllowed(rootEntry)) return;
            // A display or Thunderbolt root may be renumbering; the daemon pairs USB roots itself.
            if (RENUMBER_CATEGORIES.has(rootEntry?.category)) {
                this._coalescer.offer('removed', identityKey(rootEntry),
                    {rootId, pairs, info: removedRoot});
            } else {
                this._notifier?.onDeviceChange('removed', pairs, removedRoot);
            }
        } else if (kind === 'added') {
            this._toastAdded(rootId, pairs).catch(e => logError(e, 'USBee: added toast failed'));
        }
    }

    // Unstored roots pass: toasts fail toward showing.
    _rootAllowed(entry) {
        return entry === null || this._store.entryAllowed?.(entry) !== false;
    }

    async _newestSnapshot() {
        const lifecycle = this._lifecycle;
        let pending;
        let outcome;
        do {
            pending = this._pendingSnapshot;
            outcome = await pending;
            if (this._proxy === null || lifecycle !== this._lifecycle) return null;
        } while (pending !== this._pendingSnapshot);
        return outcome ?? undefined;
    }

    async _toastAdded(rootId, pairs) {
        if (await this._newestSnapshot() === null) return;
        const entry = this._storedEntry(rootId);
        if (!this._rootAllowed(entry)) return;
        const info = this._rootInfo(rootId);
        if (RENUMBER_CATEGORIES.has(entry?.category))
            this._coalescer.offer('added', identityKey(entry), {rootId, pairs, info});
        else
            this._notifier?.onDeviceChange('added', pairs, info);
    }

    _rememberHeadlines(members) {
        if (!Array.isArray(members)) return;
        for (const member of members) {
            if (!Array.isArray(member)) continue;
            const [id, headline] = member;
            if (typeof id !== 'string' || typeof headline !== 'string') continue;
            this._recentHeadlines.delete(id);
            this._recentHeadlines.set(id, headline);
            while (this._recentHeadlines.size > RECENT_HEADLINES_MAX)
                this._recentHeadlines.delete(this._recentHeadlines.keys().next().value);
        }
    }

    /**
     * A stale reply is dropped. Resolves true (stored), false (failed) or undefined (no proxy,
     * or stale).
     */
    async _snapshotImmediate() {
        if (!this._proxy) return undefined;
        const seq = ++this._snapshotSeq;
        this._snapshotInFlight = true;
        try {
            // GJS 1.80 (GNOME 46): *Remote() is callback-style, not Promise-style.
            const [entries] = await new Promise((resolve, reject) => {
                this._proxy.ListDevicesRemote((result, error) => {
                    if (error) reject(error);
                    else resolve(result);
                });
            });
            if (seq !== this._snapshotSeq) return undefined;
            this._snapshotInFlight = false;
            this._store.setDevices(entries);
            // A verdict can leave without `cleared`.
            this._notifier?.onDevicesSnapshot(this._store.devices);
            this.emit('devices-changed');
            return true;
        } catch (e) {
            if (seq !== this._snapshotSeq) return undefined;
            this._snapshotInFlight = false;
            // End the loading state so nothing stays on "Loading…".
            this._store.noteSnapshotFailed?.();
            logError(e, 'USBee: ListDevices failed');
            return false;
        }
    }
});
