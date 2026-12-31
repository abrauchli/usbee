// SPDX-License-Identifier: GPL-3.0-or-later
// src/dbus-client.js
//
// Single connectivity authority for org.usbeehive.Devices.
//
// Owns the Gio.bus_watch_name registration. Lazily constructs the proxy
// inside the "name-appeared" callback (D-05). On vanish, clears the
// store cache but does NOT recreate the proxy (D-07) — name-appeared
// will fire again when the daemon comes back, and reuses the existing
// proxy.
//
// Devices6 event layer (Phase 05, Plan 05-02; consumer spec section 2 items
// 2-6): two subscriptions, VerdictChanged and DevicesChanged. A verdict is
// applied to the stored entry in place, with no ListDevices; one for an entry
// whose ListDevices is still in flight reaches the notifier after the reply,
// which has the identity the ignore list is checked against. A DevicesChanged
// refetches only when its generation is newer than the one held, so a burst
// of events from one daemon refresh costs one ListDevices; the daemon settles
// hot-plug bursts itself, so there is no client debounce. The daemon never
// replays devices or verdicts on start (D-11), so nothing here toasts at
// appearance and no suppression window exists.

import GObject from 'gi://GObject';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

// Imports only modules that load under bare gjs: device-store.js pulls in a gnome-shell resource
// URI and would make tests/dbus-client.test.js unloadable in CI.
import {DaemonState, IFACE_GENERATION, MIN_USBEEHIVE_VERSION, isVersionAtLeast}
    from './daemon-status.js';
import {resolveHeadline} from './link-verdict.js';
import {featureSet, unpackDict, verdictOf} from './wire-unpack.js';
import {RENUMBER_CATEGORIES, RENUMBER_HOLD_MS, idMoves, identityKey}
    from './notify-policy.js';
import {rateIgnoreKey} from './rate-ignores.js';
import {RenumberCoalescer} from './renumber-coalescer.js';
import {queryInterfaceGeneration} from './service-probe.js';

// The generation digit is only in the interface name; bus name and object path are
// version-agnostic.
const BUS_NAME       = 'org.usbeehive.Devices';
const OBJECT_PATH    = '/org/usbeehive/Devices';
const INTERFACE_NAME = 'org.usbeehive.Devices6';

// Keep byte-equal to dbus-iface.xml minus the doctype (a test enforces it); inlined to avoid a file
// load at enable().
// Only what USBee calls, except Refresh: it is kept for a planned manual re-snapshot.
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

// Bounds the id -> headline memory, so a signal flood cannot grow it without limit.
const RECENT_HEADLINES_MAX = 64;

// NUL cannot occur in a D-Bus string, so waitingKey(id, '') is a prefix of that id's keys only.
const waitingKey = (id, family) => `${id}\u0000${family}`;

// True when a Properties.Get error is an answer: unknown property, or the instance already left the
// bus. The message match covers an unmapped error.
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
        // May be null in unit tests, hence the optional chaining.
        this._notifier = notifier;
        this._proxy = null;
        // Set while a proxy is being built, so a daemon that comes and goes
        // meanwhile does not start a second one.
        this._constructing = false;
        // The daemon reappeared during construction and is still there; if construction fails, that
        // appearance is made up for.
        this._appearedAgain = false;
        // Set by stop(): a construction still under way must not wire up a
        // client the extension has already let go of.
        this._stopped = false;
        // Generation of the last refetch asked for, taken from DevicesChanged arguments only: the
        // proxy's cached Generation gets no PropertiesChanged. Reset on every daemon appearance.
        this._heldGeneration = 0;
        // Bumped by every snapshot and by a vanish; a reply that comes back after it moved on is
        // dropped.
        this._snapshotSeq = 0;
        // The newest snapshot's promise, so an `added` toast or a verdict for an entry not stored
        // yet can wait for it.
        this._pendingSnapshot = null;
        this._snapshotInFlight = false;
        // (id, family) -> {id, family, change, verdict} waiting for that answer. `reconnected`
        // renames a record; `cleared`, `removed` or a vanish drops it.
        this._waitingVerdicts = new Map();
        // id -> headline from recent DevicesChanged members, for a VerdictChanged on an entry not
        // stored yet.
        this._recentHeadlines = new Map();
        // Bumped on every vanish, so async work begun for one daemon
        // instance cannot act after it left.
        this._lifecycle = 0;
        // Owner whose Version and Features reads are in flight, so a coincident watch-appeared and
        // owner-notify pair reads each once.
        this._versionReadOwner = null;
        // The Features read failed transiently, so the empty set is not the daemon's answer;
        // refreshFeatures retries on the next popover open.
        this._featuresRetry = false;
        // Holds display and Thunderbolt toasts so a renumbered entry reads as one device moving.
        // The arrow late-binds _schedule, the test seam.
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
     * The only GLib timeout here; registered with the SignalRegistry and unregistered before
     * `fn` runs, so dispose() never removes a fired source. Returns a cancel function.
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

    /** If the name is already owned, "appeared" fires on the next main-loop tick. */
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
        // The SignalRegistry releases everything else; it cannot reach a proxy still being built,
        // hence the flag.
        this._stopped = true;
        this._proxy = null;
    }

    _onAppeared() {
        if (this._proxy !== null) {
            // This can run before g-name-owner has propagated; a snapshot then fails with
            // NameHasNoOwner, and the owner notify drives it instead.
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
                    // One log, then the empty state stays; a later appearance retries, and one
                    // skipped during construction is made up for here, once.
                    logError(error, 'USBee: proxy construction failed');
                    if (appearedAgain) this._onAppeared();
                    return;
                }
                this._proxy = proxy;

                // Wired before the version gate: a rejected daemon still gets replaced, and only
                // this handler re-drives the client onto the new instance. A GObject property
                // notify, not a D-Bus signal.
                const ownerId = this._proxy.connect(
                    'notify::g-name-owner',
                    () => this._onProxyOwnerChanged());
                this._registry.addSignal(this._proxy, ownerId);

                // Inert while the store is not RUNNING: both handlers drop
                // events from a daemon the gate rejected.
                this._subscribeSignals();

                // The daemon exited during construction; a missing Version says nothing about it.
                // Stay STOPPED until the owner notify brings its successor.
                if (this._proxy.gNameOwner === null) return;

                // The proxy constructor has just loaded Version, so the cache is current; later
                // owners are gated in _onProxyOwnerAcquired.
                if (!this._applyVersionGate()) return;

                // Features is const for a daemon's lifetime, and the constructor just loaded it.
                this._markRunning(this._proxy.Features);
            });
    }

    /**
     * A new instance restarts its Generation at 1, so the first fetch is unconditional.
     * Features is stored first so that snapshot is already gated. `retry`: the read failed
     * transiently.
     */
    _markRunning(features, retry = false) {
        this._featuresRetry = retry === true;
        this._store.setFeatures(featureSet(features));
        this._store.setDaemonRunning(true);
        this._heldGeneration = 0;
        this._pendingSnapshot = this._snapshotImmediate();
        this.emit('ready');
    }

    /**
     * Async: a sync constructor would block the Shell's main loop. The unit tests replace this
     * method.
     */
    _constructProxy(callback) {
        new UsbeehiveProxy(Gio.DBus.session, BUS_NAME, OBJECT_PATH, callback);
    }

    /**
     * connectSignal, not connect: these are D-Bus signals. Their a{sv} arguments are unpacked
     * only here, so later handlers never see a GLib.Variant.
     */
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

    /**
     * Fail-closed: a missing or unparseable version means out of date. Returns true when the
     * daemon passed.
     */
    _applyVersionGate(daemonVersion = this._proxy?.Version) {
        if (isVersionAtLeast(daemonVersion, MIN_USBEEHIVE_VERSION))
            return true;
        this._store.setDaemonOutOfDate(
            typeof daemonVersion === 'string' ? daemonVersion : '');
        this._store.setDevices([]);
        this.emit('daemon-too-old');
        // A missing Version means an ancient daemon or one past Devices6; the gate stays closed,
        // and the probe below only refines the state.
        if (typeof daemonVersion !== 'string' || daemonVersion === '')
            this._probeInterfaceGeneration();
        return false;
    }

    /**
     * If the object implements a newer Devices<N> than this build, set TOO_NEW so the user is
     * not told to update the daemon. Async, and only on the failure path.
     */
    _probeInterfaceGeneration() {
        // Unit-test doubles have no get_connection, which keeps this path off the bus in CI.
        const conn = this._proxy?.get_connection?.();
        if (!conn) return;
        const lifecycle = this._lifecycle;
        queryInterfaceGeneration(conn, BUS_NAME, OBJECT_PATH, generation => {
            // The daemon this was asked about left while the call was out.
            if (lifecycle !== this._lifecycle
                || this._store.daemonState !== DaemonState.OUT_OF_DATE)
                return;
            if (generation === null || generation <= IFACE_GENERATION) return;
            this._store.setDaemonTooNew();
            this._store.setDevices([]);
            this.emit('daemon-too-old');   // repaint trigger only
        });
    }

    /**
     * The only path that re-drives the snapshot after a restart when "appeared" fires before
     * the new owner propagates. Teardown may null _proxy first.
     */
    _onProxyOwnerChanged() {
        if (!this._proxy) return;
        if (this._proxy.gNameOwner === null)
            this._onVanished();
        else
            this._onProxyOwnerAcquired();
    }

    /**
     * Every new owner is a new instance, maybe another version, so it passes the gate again.
     * Idempotent: reached from both "appeared" and notify::g-name-owner, it acts only from
     * STOPPED and reads each owner once.
     */
    _onProxyOwnerAcquired() {
        if (this._store.daemonState !== DaemonState.STOPPED) return;
        const owner = this._proxy?.gNameOwner ?? null;
        if (owner === null || this._versionReadOwner === owner) return;
        this._versionReadOwner = owner;
        const release = () => {
            if (this._versionReadOwner === owner) this._versionReadOwner = null;
        };
        // The owner left or was replaced mid-read; its successor runs its own reads.
        const stale = () => this._proxy?.gNameOwner !== owner
            || this._store.daemonState !== DaemonState.STOPPED;
        this._readDaemonProperty(owner, 'Version', version => {
            if (stale() || !this._applyVersionGate(version)) {
                release();
                return;
            }
            // Read from the owner that passed the Version gate, never from a cache that may predate
            // the owner change.
            this._readDaemonProperty(owner, 'Features', (features, transient) => {
                release();
                if (stale()) return;
                this._markRunning(features, transient);
            });
        });
    }

    /**
     * Async Get from one daemon instance, never a cache that may predate the owner change. On
     * failure the value is undefined (the safe answer); the second argument marks a transient
     * error worth a later retry.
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
        // Must precede the STOPPED check: the store is STOPPED during the first construction.
        this._appearedAgain = false;
        // bus_watch_name and notify::g-name-owner both fire on disconnect. Keyed on STOPPED, not
        // !daemonRunning: a gate-rejected daemon that exits must still leave OUT_OF_DATE.
        if (this._store.daemonState === DaemonState.STOPPED) return;
        this._featuresRetry = false;
        this._store.setFeatures(new Set());
        this._store.setDaemonRunning(false);
        this._store.setDevices([]);
        // A reply still in flight is now stale, and the next instance restarts its Generation at 1.
        this._lifecycle++;
        this._snapshotSeq++;
        this._heldGeneration = 0;
        this._pendingSnapshot = null;
        this._snapshotInFlight = false;
        this._waitingVerdicts.clear();
        this._recentHeadlines.clear();
        // Cancel held renumber toasts without showing them: they are about the instance that left.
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

    /**
     * Applied in place with no ListDevices. `added` and `raised` come back to back, so the
     * entry may still be on its way; the notifier then waits for the reply, which says which
     * device it is.
     */
    _onVerdictChanged(id, family, change, verdict) {
        // A daemon the version gate rejected (or one still being gated) is
        // not consumed: its events are dropped.
        if (!this._store.daemonRunning) return;
        this._store.applyVerdict(id, family, change, verdict);
        // Whatever waits for this pair is older than this event.
        const key = waitingKey(id, family);
        this._waitingVerdicts.delete(key);
        if (change === 'raised' || change === 'updated') {
            // A change of facts alone fires no signal, so refresh the entry's other sections now.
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

    /**
     * The entry decides: without it, or without a verdict of that family, say nothing. If the
     * snapshot failed, the event's verdict is all there is.
     */
    async _notifyAfterSnapshot(waiting) {
        const outcome = await this._newestSnapshot();
        const {id, family, change, verdict} = waiting;
        const key = waitingKey(id, family);
        // The daemon left, or a later event took this record out.
        if (outcome === null || this._waitingVerdicts.get(key) !== waiting) return;
        this._waitingVerdicts.delete(key);
        const current = outcome === false
            ? verdict : verdictOf(this._storedEntry(id), family);
        if (current)
            this._notifyVerdict(id, family, change, current);
    }

    /**
     * The daemon does not raise an equal verdict again for a renamed entry. Rebuilt in one pass
     * so chained or swapped ids cannot overwrite each other.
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
        // The Features gate covers notifications too. A `cleared` always passes, so an earlier
        // notification is never left behind.
        if (change !== 'cleared'
            && (this._store.verdictAllowed?.(family, verdict?.code) === false
                || (dev && this._store.entryAllowed?.(dev) === false)))
            return;
        this._notifier?.onVerdictChanged(id, family, change, verdict, context);
    }

    /**
     * Retries a transiently failed Features read, so one timeout does not hide the optional UI
     * until the daemon restarts. tile.js calls it on popover open.
     */
    refreshFeatures(onApplied) {
        if (!this._featuresRetry || !this._store.daemonRunning) return;
        const owner = this._proxy?.gNameOwner ?? null;
        if (owner === null) return;
        this._featuresRetry = false;
        const lifecycle = this._lifecycle;
        this._readDaemonProperty(owner, 'Features', (features, transient) => {
            // The owner left mid-read; its successor reads its own Features.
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

    /**
     * A change of facts alone, such as a capacity tick, fires no signal; GetDevice fetches the
     * current ones.
     */
    refreshEntries(ids) {
        if (!this._store.daemonRunning || !Array.isArray(ids)) return;
        for (const id of ids) {
            if (typeof id === 'string')
                this._refreshEntry(id);
        }
    }

    /**
     * NoSuchDevice means the entry is gone and is not news. A reply older than a newer
     * ListDevices is dropped.
     */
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

    /**
     * null when the root is not stored; `?? null` only normalizes a missing token for the
     * policy.
     */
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

    /**
     * The held generation is raised before the refetch, so one refresh costs one ListDevices.
     * Only notable `added` and `removed` reach the notifier, classified from the snapshot that
     * holds the root. Nothing runs at daemon appearance, so a restart replays nothing.
     */
    _onDevicesChanged(generation, kind, rootId, members, detail) {
        // Dropped unless RUNNING; the snapshot taken on becoming RUNNING covers it.
        if (!this._store.daemonRunning) return;
        const list = Array.isArray(members) ? members : [];
        const pairs = list.filter(m => Array.isArray(m)
            && typeof m[0] === 'string' && typeof m[1] === 'string');
        this._rememberHeadlines(pairs);
        const notable = detail?.notable === true;

        const removedRoot = kind === 'removed' && notable ? this._rootInfo(rootId) : null;
        const rootEntry = kind === 'removed' && notable ? this._storedEntry(rootId) : null;

        // Removed entries take their verdicts with them and no `cleared` fires, so dismiss now,
        // notable or not.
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
            // previous_ids is parallel to members, so map every member, malformed ones included, to
            // keep indexes.
            const previousIds = detail.previous_ids;
            const ids = list.map(m => (Array.isArray(m) ? m[0] : undefined));
            this._store.moveIds(previousIds, ids);
            this._moveWaitingVerdicts(previousIds, ids);
            this._notifier?.onDevicesReconnected(previousIds, ids);
        }

        if (typeof generation === 'number' && generation > this._heldGeneration) {
            // A failed refetch gives its generation back, so the next event of the same refresh
            // retries.
            const previous = this._heldGeneration;
            this._heldGeneration = generation;
            this._pendingSnapshot = this._snapshotImmediate().then(ok => {
                if (ok === false && this._heldGeneration === generation)
                    this._heldGeneration = previous;
                return ok;
            });
        }

        // A toast is titled from members[0]; without one there is nothing
        // to say.
        if (!notable || pairs.length === 0) return;
        if (kind === 'removed') {
            // A root the Features gate drops is not on screen, so no toast names it.
            if (!this._rootAllowed(rootEntry)) return;
            // A display or Thunderbolt root may be renumbering, so hold its toast for a
            // counterpart; the daemon pairs USB roots itself.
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

    // An unstored root is allowed: toasts fail toward showing.
    _rootAllowed(entry) {
        return entry === null || this._store.entryAllowed?.(entry) !== false;
    }

    /**
     * A newer ListDevices makes an in-flight reply stale, so wait until none replaced the
     * awaited one. Null when the daemon left meanwhile.
     */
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
     * A reply that arrives after a newer call or a vanish is dropped, so older state never
     * overwrites newer. Resolves true (stored), false (failed) or undefined (no proxy, or
     * stale).
     */
    async _snapshotImmediate() {
        if (!this._proxy) return undefined;
        const seq = ++this._snapshotSeq;
        this._snapshotInFlight = true;
        try {
            // GJS 1.80 (GNOME 46): makeProxyWrapper *Remote() is callback-style, not Promise-style.
            const [entries] = await new Promise((resolve, reject) => {
                this._proxy.ListDevicesRemote((result, error) => {
                    if (error) reject(error);
                    else resolve(result);
                });
            });
            if (seq !== this._snapshotSeq) return undefined;
            this._snapshotInFlight = false;
            this._store.setDevices(entries);
            // A verdict can leave without `cleared` (partner detach, removal); the fresh snapshot
            // finds its notification stale.
            this._notifier?.onDevicesSnapshot(this._store.devices);
            this.emit('devices-changed');
            return true;
        } catch (e) {
            if (seq !== this._snapshotSeq) return undefined;
            this._snapshotInFlight = false;
            // Keep prior state and let the next signal retry, but end the loading state so no
            // surface stays on "Loading…". Optional call for test doubles.
            this._store.noteSnapshotFailed?.();
            logError(e, 'USBee: ListDevices failed');
            return false;
        }
    }
});
