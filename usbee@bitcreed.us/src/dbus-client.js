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

// The version gate lives in src/daemon-status.js — a module with zero
// imports, so this file keeps importing ONLY gi:// modules, zero-import
// modules (that one, src/wire-unpack.js, src/notify-policy.js,
// src/rate-ignores.js and src/renumber-coalescer.js), src/link-verdict.js,
// which imports only such modules, and the gi-only src/service-probe.js.
// Pulling in device-store.js (which imports the gnome-shell extension
// resource URI for gettext) would make tests/dbus-client.test.js
// unloadable under bare-gjs CI.
import {DaemonState, IFACE_GENERATION, MIN_USBEEHIVE_VERSION, isVersionAtLeast}
    from './daemon-status.js';
// The title of an entry, the same one its popover row shows.
import {resolveHeadline} from './link-verdict.js';
// The single unpack boundary; zero imports, so bare-gjs loading still holds.
import {featureSet, unpackDict, verdictOf} from './wire-unpack.js';
// KIND-02: the hold window, the coalescible categories, the identity key and
// the hold-and-pair state machine; also the id moves of a reconnected event,
// which the waiting verdicts follow. Both zero-import.
import {RENUMBER_CATEGORIES, RENUMBER_HOLD_MS, idMoves, identityKey}
    from './notify-policy.js';
// Quick task 261209-l9k: the identity key the notifier checks against
// data-rate-ignores. Zero-import.
import {rateIgnoreKey} from './rate-ignores.js';
import {RenumberCoalescer} from './renumber-coalescer.js';
// Which interface generation the daemon serves, shared with prefs.js. gi-only.
import {queryInterfaceGeneration} from './service-probe.js';

// Devices6, the interface usbeehive serves from 0.13.0 on (consumer spec
// section 9.4; the daemon declares it in ../usbeehive/src/dbus.rs). The
// generation digit lives ONLY on the interface name — not on the bus name
// or object path; both are version-agnostic.
const BUS_NAME       = 'org.usbeehive.Devices';     // version-agnostic
const OBJECT_PATH    = '/org/usbeehive/Devices';    // version-agnostic
const INTERFACE_NAME = 'org.usbeehive.Devices6';

// IFACE_XML — keep in sync with usbee@bitcreed.us/dbus-iface.xml.
// The .xml file on disk is the authoritative diff target; this template
// literal is what the runtime consumes (RESEARCH.md §How the XML is loaded
// Pattern 1 — avoids an async file load at enable() time, which D-15
// forbids in the sync form). Plan 04-02 Task 13 enforces byte-equality
// between this literal and dbus-iface.xml on disk (less the doctype).
//
// The Devices6 subset USBee calls (consumer spec section 9.4): ListDevices,
// GetDevice, Refresh, the Version property the gate reads, the Features
// property (read once per daemon instance for the optional-surface gate,
// store.hasFeature), and the VerdictChanged / DevicesChanged signals.
// Refresh stays declared against
// the planned manual re-snapshot call site — do not strip it as dead code.
// Diagnose went with the previous interface generation (consumer spec
// section 2 item 1).
//
// SnapshotJson was removed here in quick task 260915-ib9: it had no call
// site and no feature stood on it. The daemon still exports the method —
// this dropped only USBee's client-side declaration, so `busctl` and the
// usbeehive CLI reach it exactly as before. That is what the tier comments
// in src/property-policy.js still mean by "reachable through the daemon's
// SnapshotJson". DeviceCount, SchemaVersion and Generation are left out for
// the same reason: USBee does not read them.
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

// Upper bound on the id -> headline memory filled from DevicesChanged
// members (threat T-05-04: a signal flood cannot grow it without limit).
const RECENT_HEADLINES_MAX = 64;

// The _waitingVerdicts key of an (id, family) pair. NUL cannot occur in a
// D-Bus string, so waitingKey(id, '') is a prefix of that id's keys only.
const waitingKey = (id, family) => `${id}\u0000${family}`;

// Whether a Properties.Get error is an answer rather than an accident: the
// daemon has no such property (UnknownProperty), or the instance asked has
// already left the bus (NameHasNoOwner; its successor runs its own reads).
// GDBus maps both remote names to Gio.DBusError codes; the message match
// covers an error that arrives unmapped.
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
        // May be null in unit-test paths; all call sites use optional
        // chaining (?.) below. Phase 2 NOTIF-01..04 wiring.
        this._notifier = notifier;
        this._proxy = null;
        // Set while a proxy is being built, so a daemon that comes and goes
        // meanwhile does not start a second one.
        this._constructing = false;
        // Whether the daemon appeared again during that construction and is
        // still there. Such an appearance builds nothing itself; if the
        // construction fails, it is made up for.
        this._appearedAgain = false;
        // Set by stop(): a construction still under way must not wire up a
        // client the extension has already let go of.
        this._stopped = false;
        // D-11: the generation of the last refetch this client asked for,
        // taken from DevicesChanged arguments only (never from the proxy's
        // cached Generation, which design 8.2 publishes without
        // PropertiesChanged). Reset to 0 on every daemon appearance.
        this._heldGeneration = 0;
        // Bumped by every _snapshotImmediate (and by a vanish); a reply that
        // comes back after it moved on is stale and dropped (RESEARCH
        // Pitfall 5, threat T-05-05).
        this._snapshotSeq = 0;
        // The promise of the newest snapshot, resolving to its outcome (see
        // _snapshotImmediate), so an `added` toast and a verdict for an entry
        // not stored yet can wait for the entries they name.
        this._pendingSnapshot = null;
        // Whether the newest ListDevices has not been answered yet.
        this._snapshotInFlight = false;
        // (id, family) key -> the {id, family, change, verdict} record that
        // waits for that answer. A `reconnected` renames it; a `cleared`, a
        // `removed` or a vanish takes it out again.
        this._waitingVerdicts = new Map();
        // id -> headline from recent DevicesChanged members: the headline of
        // a VerdictChanged for an entry the store does not hold yet
        // (consumer spec section 2 item 7). Capped at RECENT_HEADLINES_MAX.
        this._recentHeadlines = new Map();
        // Bumped on every vanish, so async work begun for one daemon
        // instance cannot act after it left.
        this._lifecycle = 0;
        // The unique bus name whose owner reads (Version, then Features) are
        // in flight, so a coincident watch-appeared + owner-notify pair reads
        // each once. Held until the Features read returns, or until the
        // Version gate rejects the owner.
        this._versionReadOwner = null;
        // Set when the Features read for the running owner failed for a
        // reason other than UnknownProperty (a timeout, a busy bus): the
        // empty set it left is an accident, not the daemon's answer, so
        // refreshFeatures reads it again on the next popover open (WR-04).
        this._featuresRetry = false;
        // KIND-02 (D-15): display and Thunderbolt toasts are held for
        // RENUMBER_HOLD_MS so a renumbered entry reads as one device moving,
        // not an unplug plus a plug. The schedule arrow late-binds
        // _schedule, the test seam for the timer.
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
     * Run `fn` once after `ms` milliseconds: the one GLib timeout of this
     * file (the renumber hold, KIND-02). The source is registered with the
     * SignalRegistry, so disable() removes it if it is still pending; the
     * callback drops that record before running `fn`, so dispose() never
     * removes a source that already fired.
     *
     * @param {number} ms
     * @param {function()} fn
     * @returns {function()}  Cancels the timeout if it has not fired yet.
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

    /**
     * Install the bus_watch_name. Per RESEARCH §Pitfall D, if the name is
     * already owned, "appeared" fires on the next main-loop tick.
     */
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
        // SignalRegistry.dispose() (called from extension.disable()) handles
        // the bus_watch_name, all proxy signal connections, and the
        // notify::g-name-owner handler. What it cannot reach is a proxy still
        // being built: the flag makes that callback return at once.
        this._stopped = true;
        this._proxy = null;
    }

    _onAppeared() {
        // Already constructed (re-entrant on owner transition)? Just refresh.
        if (this._proxy !== null) {
            // Owner-transition orderings can deliver this callback before the
            // proxy's g-name-owner has propagated. Snapshotting against a
            // null owner yields NameHasNoOwner; skip — the proxy's
            // notify::g-name-owner handler drives the refresh once the new
            // owner lands (it fires for BOTH the acquire and the lose
            // transition; see _onProxyOwnerAcquired / _onVanished).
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
                    // Per PITFALLS §6: one logError, then the empty state
                    // remains. A later appearance retries by itself; one
                    // skipped during this construction is made up for here,
                    // once.
                    logError(error, 'USBee: proxy construction failed');
                    if (appearedAgain) this._onAppeared();
                    return;
                }
                this._proxy = proxy;

                // The lifecycle handlers are wired BEFORE the version gate,
                // whatever it decides. A daemon the gate rejects still exits
                // and gets replaced (the out-of-date state tells the user to
                // upgrade and restart it), and only the owner-notify handler
                // re-drives the client onto the new instance. Returning ahead
                // of this wiring stranded every rejected daemon's successor in
                // "Daemon not running", or RUNNING with no signal subscribed.
                //
                // D-07: notify::g-name-owner handles future owner transitions
                // in BOTH directions. A daemon restart drives owner null ->
                // new-owner; the bus_watch_name "appeared" callback often
                // fires before that propagates, so _onAppeared returns early
                // and THIS handler is the path that re-drives the snapshot.
                // Lose (-> null) routes to _onVanished; acquire (-> non-null)
                // routes to _onProxyOwnerAcquired. Both are idempotent so a
                // coincident watch-appeared call does not double-fire.
                // This is a GObject property notify, NOT a D-Bus signal —
                // use plain connect/disconnect (RESEARCH.md §Pitfall E).
                const ownerId = this._proxy.connect(
                    'notify::g-name-owner',
                    () => this._onProxyOwnerChanged());
                this._registry.addSignal(this._proxy, ownerId);

                // Inert while the store is not RUNNING: both handlers drop
                // events from a daemon the gate rejected.
                this._subscribeSignals();

                // The daemon exited while the proxy was being built. An
                // absent Version says nothing about it then: stay STOPPED,
                // and let the owner notify above bring in its successor.
                if (this._proxy.gNameOwner === null) return;

                // COMPAT-01: refuse to consume a daemon older than the
                // pinned minimum. The proxy's async constructor has just
                // loaded its properties, so the cached Version is current
                // here. Later owners are gated in _onProxyOwnerAcquired.
                if (!this._applyVersionGate()) return;

                // Features is const for the daemon's lifetime and the cache
                // was loaded by the same constructor, for the same reason as
                // the cached Version above.
                this._markRunning(this._proxy.Features);
            });
    }

    /**
     * Mark the daemon running and take the first snapshot of this instance.
     * A new daemon instance restarts its Generation at 1, so the held one is
     * forgotten and the fetch is unconditional (D-11).
     *
     * The Features gate is stored first, so the first snapshot already
     * renders with the optional surfaces decided (CHG-01).
     *
     * @param {*} features  This instance's `Features` value as read; any
     *   unreadable or absent value means "no optional surface".
     * @param {boolean} [retry]  The read failed transiently; refreshFeatures
     *   reads it again on the next popover open.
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
     * Build the proxy asynchronously (D-15: never the sync constructor on
     * the Shell's main loop). The one seam the unit tests replace, so the
     * real _onAppeared runs against a proxy double under bare gjs.
     *
     * @param {function(?object, ?Error)} callback
     */
    _constructProxy(callback) {
        new UsbeehiveProxy(Gio.DBus.session, BUS_NAME, OBJECT_PATH, callback);
    }

    /**
     * Subscribe the two Devices6 signals (design 8.1, 8.2) for the proxy's
     * lifetime. Use proxy.connectSignal (NOT .connect): these are D-Bus
     * signals, not GObject property notifies (RESEARCH §Pitfall E). The
     * boxed a{sv} arguments go through unpackDict exactly once here
     * (consumer spec section 5), so no handler past this point sees a
     * GLib.Variant.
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
     * COMPAT-01 version gate. Reads the proxy's cached `Version` property
     * (eagerly populated by makeProxyWrapper) and decides whether this
     * daemon may be consumed.
     *
     * Fail-closed: a missing / non-string / unparseable version routes to
     * the out-of-date state rather than proceeding optimistically (see
     * 04-01-ADR-daemon-version-gate.md). The detected version travels into
     * the store, which is the single source of truth every surface reads —
     * the 'daemon-too-old' signal stays parameterless and is now only a
     * repaint trigger.
     *
     * @param {*} [daemonVersion]  The version to judge. Defaults to the
     *   proxy's cached `Version`; the owner-acquired path passes the value
     *   it read from the new owner.
     * @returns {boolean} true when the daemon passed the gate.
     */
    _applyVersionGate(daemonVersion = this._proxy?.Version) {
        if (isVersionAtLeast(daemonVersion, MIN_USBEEHIVE_VERSION))
            return true;
        this._store.setDaemonOutOfDate(
            typeof daemonVersion === 'string' ? daemonVersion : '');
        this._store.setDevices([]);
        this.emit('daemon-too-old');
        // A non-string Version has two very different causes: an ancient
        // daemon, or one that has moved past org.usbeehive.Devices6 (the
        // interface generation has been cut repeatedly) so our proxy is
        // talking to an interface that no longer exists. The gate stays
        // fail-closed and synchronous either way; the probe below can only
        // refine the state afterwards, never loosen it.
        if (typeof daemonVersion !== 'string' || daemonVersion === '')
            this._probeInterfaceGeneration();
        return false;
    }

    /**
     * Ask the object what interfaces it actually implements, and if it
     * publishes an org.usbeehive.Devices<N> newer than this build speaks,
     * flip the store to TOO_NEW (quick task 260905-b0s §D-7).
     *
     * Without this the user is told "usbeehive daemon out of date — requires
     * 0.10.0 or newer — detected unknown" alongside a `cargo install` command
     * that changes nothing, i.e. asked to update the wrong component.
     *
     * Asynchronous and only on the failure path, so D-15 (no sync D-Bus on
     * the Shell's main loop) holds. A failed or fruitless query leaves the
     * honest "detected unknown" state in place: it now means "something else
     * owns this bus name", which is itself the diagnosis.
     */
    _probeInterfaceGeneration() {
        // makeProxyWrapper proxies expose the underlying connection; the
        // unit-test doubles do not, which is also the guard that keeps this
        // path off the bus in bare-gjs CI.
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
     * notify::g-name-owner handler for the constructed proxy. The owner
     * changes in BOTH directions over the extension lifetime: a daemon exit
     * drives it to null, a daemon (re)start drives it to a new owner string.
     *
     * The bus_watch_name "appeared" callback frequently fires before the
     * proxy propagates the new owner, so _onAppeared's re-entrant branch
     * returns early — THIS handler is the path that re-drives the snapshot on
     * restart (the bug fixed in 260608: previously only the null transition
     * was handled, so the tile stayed stuck in "daemon not running").
     *
     * Defensive null check: if a future teardown path nulls _proxy before the
     * registry disconnects this handler, the dereference would throw. Both
     * routed methods are idempotent (CR-01 guards), so a coincident
     * watch-appeared call does not double-fire.
     */
    _onProxyOwnerChanged() {
        if (!this._proxy) return;
        if (this._proxy.gNameOwner === null)
            this._onVanished();
        else
            this._onProxyOwnerAcquired();
    }

    /**
     * Owner-acquired path for an already-constructed proxy: the daemon is
     * (back) on the bus with a live g-name-owner. Every new owner is a new
     * daemon instance, possibly a different version, so it passes the
     * version gate again before the store is marked running. That is what
     * lets a user who upgraded an out-of-date daemon recover without
     * reloading the extension, and what keeps a downgrade from being
     * accepted silently.
     *
     * Idempotent: reached from both the bus_watch_name "appeared" callback
     * and the proxy's notify::g-name-owner handler, which can fire in either
     * order on a restart. It acts only from STOPPED (every owner change
     * passes through _onVanished first), and the owner reads (Version, then,
     * once the gate passes, Features) run at most once per owner, so a
     * coincident pair yields one gate decision, one Features read, one
     * snapshot and one 'ready'. (First-ever construction takes the inline
     * path in _onAppeared's proxy callback, not this method.)
     */
    _onProxyOwnerAcquired() {
        if (this._store.daemonState !== DaemonState.STOPPED) return;
        const owner = this._proxy?.gNameOwner ?? null;
        if (owner === null || this._versionReadOwner === owner) return;
        this._versionReadOwner = owner;
        const release = () => {
            if (this._versionReadOwner === owner) this._versionReadOwner = null;
        };
        // The owner left (or was replaced) while a read was in flight: the
        // answer is about an instance that is gone. Its successor runs its
        // own reads from its own owner notify.
        const stale = () => this._proxy?.gNameOwner !== owner
            || this._store.daemonState !== DaemonState.STOPPED;
        this._readDaemonProperty(owner, 'Version', version => {
            if (stale() || !this._applyVersionGate(version)) {
                release();
                return;
            }
            // The Features gate is read from the same owner that passed the
            // Version gate, never from a cache that may predate the owner
            // change (the CR-01 precedent). The in-flight marker stays set
            // until this read returns, so a coincident pair still reads once.
            this._readDaemonProperty(owner, 'Features', (features, transient) => {
                release();
                if (stale()) return;
                this._markRunning(features, transient);
            });
        });
    }

    /**
     * Read one property straight from one daemon instance with an
     * asynchronous org.freedesktop.DBus.Properties.Get (D-15: never a sync
     * call on the Shell's main loop), so a decision never rests on a cached
     * value that may predate the owner change. A failed read passes
     * undefined: the Version gate treats that as fail-closed (the same
     * answer a daemon that does not serve this interface generation gets),
     * and featureSet treats it as "no optional surface".
     *
     * The unit-test doubles have no connection; for them the cached property
     * is passed synchronously, which also keeps this path off the bus in
     * bare-gjs CI.
     *
     * A failure other than UnknownProperty or NameHasNoOwner (a timeout, a
     * busy bus) is an accident rather than an answer: it is logged, and the
     * callback's second argument is true so a caller can read again later.
     * The two expected errors are the cases the safe answer exists for and
     * log nothing.
     *
     * @param {string} owner  The unique bus name of the instance to ask.
     * @param {string} name  The Devices6 property, 'Version' or 'Features'.
     * @param {function(*, boolean)} callback  Receives the value, or
     *   undefined, and whether the read failed transiently.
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
                    // Recovery strategy: undefined, which every caller
                    // treats as the safe answer (gate closed, no surface).
                    value = undefined;
                    transient = !isExpectedReadError(e);
                    if (transient)
                        logError(e, `USBee: ${name} read failed`);
                }
                callback(value, transient);
            });
    }

    _onVanished() {
        // Ahead of the STOPPED check: the store is STOPPED during the first
        // construction, so below it this would never run.
        this._appearedAgain = false;
        // Idempotency guard — both bus_watch_name and notify::g-name-owner
        // fire on daemon disconnect. Without this guard, setDevices([])
        // and 'lost' would emit twice per vanish event.
        //
        // Keyed on DaemonState.STOPPED, NOT on !daemonRunning: a daemon
        // rejected by the version gate already has daemonRunning === false,
        // so the old guard returned early here and left the store parked in
        // OUT_OF_DATE forever after that daemon exited — the pill kept
        // reading "Daemon out of date" with nothing on the bus.
        if (this._store.daemonState === DaemonState.STOPPED) return;
        // The Features list belongs to the instance that left; the next one
        // publishes its own.
        this._featuresRetry = false;
        this._store.setFeatures(new Set());
        this._store.setDaemonRunning(false);
        this._store.setDevices([]);
        // Forget everything tied to the daemon instance that left: an
        // in-flight reply from it is stale (the _snapshotSeq bump drops it),
        // and the next instance restarts its Generation at 1.
        this._lifecycle++;
        this._snapshotSeq++;
        this._heldGeneration = 0;
        this._pendingSnapshot = null;
        this._snapshotInFlight = false;
        this._waitingVerdicts.clear();
        this._recentHeadlines.clear();
        // A held renumber toast is about the instance that left: cancel
        // every hold and its timer, toasting nothing (KIND-02).
        this._coalescer.clear();
        this._notifier?.onDaemonVanished(); // drop live notifications — they're stale
        this.emit('lost');
    }

    /**
     * The title a stored entry's popover row carries, else the headline from
     * recent DevicesChanged members, else null.
     *
     * @param {string} id
     * @returns {?string}
     */
    _headlineOf(id) {
        const dev = this._storedEntry(id);
        if (typeof dev?.headline === 'string' && dev.headline !== '')
            return resolveHeadline(dev);
        return this._recentHeadlines.get(id) ?? null;
    }

    /**
     * VerdictChanged (design 8.1): apply the verdict to the stored entry in
     * place, with no ListDevices (consumer spec section 2 item 5), then hand
     * it to the notifier.
     *
     * The daemon emits `added` and `raised` back to back, so the entry is
     * often still on its way. Then the notifier hears of the verdict after
     * the reply, because only the entry says which device this is, and with
     * that whether the user ignores it.
     *
     * @param {string} id
     * @param {string} family
     * @param {string} change  'raised' | 'updated' | 'cleared'.
     * @param {object} verdict  Plain JS, already through unpackDict.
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
            // Design 8.1: a change of facts alone fires nothing, so the
            // verdict event is the moment to refresh the entry's other
            // sections too (MIG-09). Only for an entry the store holds; an
            // unknown one arrives with the next snapshot.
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
     * Notify a verdict whose entry was not stored when it arrived, once the
     * newest snapshot is in. The entry then decides: without it, or without a
     * verdict of that family, there is nothing left to say. When the snapshot
     * failed, the verdict from the event is all there is.
     *
     * @param {{id: string, family: string, change: string, verdict: object}}
     *   waiting  The record in _waitingVerdicts; change is 'raised' or
     *   'updated'. Its id may change during the wait (_moveWaitingVerdicts).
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
     * Let the waiting verdicts follow a `reconnected` event to the new ids.
     * The daemon does not raise an equal verdict again for a renamed entry,
     * so one left under the old id would never be shown.
     *
     * The map is rebuilt in one pass, so a chain or swap of ids cannot
     * overwrite a record that is itself about to move. A record that lands on
     * a pair already waiting is dropped, as Notifier.onDevicesReconnected
     * keeps the notification already shown.
     *
     * @param {Array<string>} previousIds  Parallel to ids.
     * @param {Array<string>} ids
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

    /**
     * Hand a verdict to the notifier with the context it needs to title it,
     * from the store as it stands now.
     *
     * @param {string} id
     * @param {string} family
     * @param {string} change  'raised' | 'updated' | 'cleared'.
     * @param {object} verdict  Plain JS.
     */
    _notifyVerdict(id, family, change, verdict) {
        const dev = this._storedEntry(id);
        const port = dev?.sections?.typec?.port_number;
        const context = {
            headline: this._headlineOf(id) ?? id,
            portNumber: typeof port === 'number' ? port : null,
            headlineOf: other => this._headlineOf(other),
            // The identity the notifier checks against data-rate-ignores.
            rateIgnoreKey: dev ? rateIgnoreKey(dev) : null,
        };
        // The Features gate covers the notifier too (D-02, WR-03): a family
        // or code the running daemon does not list, or a verdict on an
        // entry the gate drops, raises nothing. A `cleared` always passes,
        // so a notification raised before is never left behind.
        if (change !== 'cleared'
            && (this._store.verdictAllowed?.(family, verdict?.code) === false
                || (dev && this._store.entryAllowed?.(dev) === false)))
            return;
        this._notifier?.onVerdictChanged(id, family, change, verdict, context);
    }

    /**
     * Read Features again when the read for the running owner failed
     * transiently (WR-04). Features is const for a daemon's lifetime, so
     * without this a single timeout would hide every optional surface until
     * usbeehived restarts. tile.js calls it on popover open; it does nothing
     * unless the daemon is RUNNING and the last read was flagged. One read
     * is in flight at a time, and a re-read that fails transiently again
     * flags the next open.
     *
     * @param {function()} [onApplied]  Runs after a non-empty set was
     *   stored and the store emitted 'changed'.
     */
    refreshFeatures(onApplied) {
        if (!this._featuresRetry || !this._store.daemonRunning) return;
        const owner = this._proxy?.gNameOwner ?? null;
        if (owner === null) return;
        this._featuresRetry = false;
        const lifecycle = this._lifecycle;
        this._readDaemonProperty(owner, 'Features', (features, transient) => {
            // The owner left while the read was in flight: its successor
            // reads its own Features on the owner-acquired path.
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
     * Refetch the given entries with GetDevice, one asynchronous call per id
     * (CHG-01 freshness). Design spec 8.1: a change of facts alone, such as
     * a battery capacity tick, fires no signal; a client that wants current
     * facts calls GetDevice. The replies land through store.replaceDevice.
     * Does nothing unless the daemon is RUNNING; non-string ids and a
     * non-array argument are ignored.
     *
     * @param {string[]} ids
     */
    refreshEntries(ids) {
        if (!this._store.daemonRunning || !Array.isArray(ids)) return;
        for (const id of ids) {
            if (typeof id === 'string')
                this._refreshEntry(id);
        }
    }

    /**
     * Fetch one entry with GetDevice and replace it in the store. An unknown
     * id (org.usbeehive.Error.NoSuchDevice) means the entry is gone and is
     * not news (consumer spec section 2 item 4). A reply that arrives after
     * a newer ListDevices was issued is dropped, like a stale snapshot.
     *
     * @param {string} id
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
     * The root's classification for the notifier's scope filter, from the
     * store as it stands now, or null when the root is not stored. The
     * `?? null` only normalizes a missing token for the policy, which
     * default-allows on a miss; it is never displayed.
     *
     * @param {string} rootId
     * @returns {?{category: string, deviceClass: ?string}}
     */
    _rootInfo(rootId) {
        const dev = this._store?.devices?.find(d => d.id === rootId);
        if (!dev) return null;
        return {
            category: dev.category,
            deviceClass: dev.sections?.identity?.device_class ?? null,
        };
    }

    /**
     * @param {string} id
     * @returns {?object}  The stored entry for an id, or null.
     */
    _storedEntry(id) {
        return this._store?.devices?.find(d => d.id === id) ?? null;
    }

    /**
     * DevicesChanged (design 8.2). Remembers the member headlines, then
     * refetches when the generation is newer than the one held. The held
     * value is raised BEFORE the refetch starts, so every other event of the
     * same refresh shares that one ListDevices.
     *
     * Only `added` and `removed` with detail.notable === true reach the
     * notifier, as one call carrying the event's members, root first
     * (consumer spec section 2 item 6). The daemon decides what is notable
     * (hardwired roots, resume re-enumeration). The root's classification
     * comes from the store snapshot that holds the root: the pre-refetch one
     * for `removed`, read synchronously before the refetch starts, and the
     * post-refetch one for `added`. `reconnected` moves per-id state and
     * never toasts. Nothing here runs at daemon appearance, so a daemon
     * restart replays nothing (MIG-08). A display or Thunderbolt root's
     * toast goes through the renumber coalescer, which drops a same-identity
     * removed/added pair inside RENUMBER_HOLD_MS and moves per-id state
     * instead (KIND-02, D-15 to D-17).
     *
     * @param {number} generation
     * @param {string} kind  'added' | 'removed' | 'changed' | 'reconnected'.
     * @param {string} rootId
     * @param {Array<[string, string]>} members  (id, headline), root first.
     * @param {object} detail  Plain JS, already through unpackDict.
     */
    _onDevicesChanged(generation, kind, rootId, members, detail) {
        // Not consumed unless RUNNING, like _onVerdictChanged. The snapshot
        // taken when the daemon is marked running covers anything dropped.
        if (!this._store.daemonRunning) return;
        const list = Array.isArray(members) ? members : [];
        const pairs = list.filter(m => Array.isArray(m)
            && typeof m[0] === 'string' && typeof m[1] === 'string');
        this._rememberHeadlines(pairs);
        const notable = detail?.notable === true;

        const removedRoot = kind === 'removed' && notable ? this._rootInfo(rootId) : null;
        // The removed root's identity, from the same pre-refetch store
        // (D-16); the added root's comes from the post-refetch one.
        const rootEntry = kind === 'removed' && notable ? this._storedEntry(rootId) : null;

        // Design 8.1: removed entries take their verdicts with them and no
        // `cleared` fires, so their notifications go now, notable or not.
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
            // previous_ids is parallel to members (same length and order),
            // so map every member, malformed ones included, to keep indexes.
            const previousIds = detail.previous_ids;
            const ids = list.map(m => (Array.isArray(m) ? m[0] : undefined));
            this._store.moveIds(previousIds, ids);
            this._moveWaitingVerdicts(previousIds, ids);
            this._notifier?.onDevicesReconnected(previousIds, ids);
        }

        if (typeof generation === 'number' && generation > this._heldGeneration) {
            // A refetch that fails gives its generation back, so the next
            // event of the same refresh retries instead of being skipped as
            // already held. Only while no newer claim replaced it.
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
            // A root the Features gate drops is not on screen, so no toast
            // names it (D-02, WR-03).
            if (!this._rootAllowed(rootEntry)) return;
            // A display or Thunderbolt root may be renumbering: hold its
            // toast for a counterpart (KIND-02, D-15). USB roots toast
            // directly; the daemon pairs those itself (D-17).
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

    // Whether the Features gate keeps a toast's root entry (D-02, WR-03).
    // A root the store does not hold is allowed: nothing is known to gate
    // on, and device-change toasts fail toward showing.
    _rootAllowed(entry) {
        return entry === null || this._store.entryAllowed?.(entry) !== false;
    }

    /**
     * Wait for the newest snapshot. A newer generation that starts another
     * ListDevices while one is in flight makes that reply stale, and
     * _snapshotImmediate drops it without touching the store, so wait again
     * until no newer snapshot replaced the one awaited (CR-02).
     *
     * @returns {Promise<boolean|undefined|null>}  Its outcome, as
     *   _snapshotImmediate gives it (undefined when there was none to wait
     *   for), or null when the daemon left meanwhile.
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

    // Wait for the refetch that brings the added entries, then toast with
    // the root's post-refetch classification, through the renumber
    // coalescer for a display or Thunderbolt root (KIND-02). Bails when the
    // daemon left meanwhile.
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

    // Record each well-formed (id, headline) member, oldest dropped first.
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
     * One ListDevices into the store. Returns its promise. Each call takes a
     * new sequence number; a reply (success or failure) that arrives after a
     * newer call was issued, or after the daemon vanished, is dropped, so an
     * older snapshot never overwrites newer state (RESEARCH Pitfall 5).
     *
     * @returns {Promise<boolean|undefined>}  true when the reply was written
     *   to the store, false when the call failed and was not stale, and
     *   undefined when there was no proxy or the reply was dropped as stale.
     */
    async _snapshotImmediate() {
        if (!this._proxy) return undefined;
        const seq = ++this._snapshotSeq;
        this._snapshotInFlight = true;
        try {
            // GJS 1.80 (GNOME 46): makeProxyWrapper *Remote() is callback-style,
            // not Promise-style. Wrap it ourselves. (Confirmed against the
            // ubuntu-dock extension's nautilus.EmptyTrashRemote pattern.)
            const [entries] = await new Promise((resolve, reject) => {
                this._proxy.ListDevicesRemote((result, error) => {
                    if (error) reject(error);
                    else resolve(result);
                });
            });
            if (seq !== this._snapshotSeq) return undefined;
            this._snapshotInFlight = false;
            this._store.setDevices(entries);
            // A verdict can leave without a `cleared` (design 8.1: a
            // `fault` on partner detach, an entry's removal); the fresh
            // snapshot is where its notification is found stale.
            this._notifier?.onDevicesSnapshot(this._store.devices);
            this.emit('devices-changed');
            return true;
        } catch (e) {
            if (seq !== this._snapshotSeq) return undefined;
            this._snapshotInFlight = false;
            // Per PITFALLS §7 — catch only because we have a recovery strategy:
            // keep prior store state, log once, let next signal retry (the
            // `false` lets _onDevicesChanged give the generation back, so
            // that retry is not skipped as already held).
            //
            // Conclude the loading state first (quick task 260915-ung D-02):
            // the store keeps its prior devices, but a surface that is still
            // waiting on this very call must not be left reading "Loading…"
            // until some future signal happens to arrive. Optional-call
            // because the unit-test doubles implement only the store surface
            // the paths under test touch.
            this._store.noteSnapshotFailed?.();
            logError(e, 'USBee: ListDevices failed');
            return false;
        }
    }
});
