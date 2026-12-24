// SPDX-License-Identifier: GPL-3.0-or-later
// tests/dbus-client.test.js
//
// Regression coverage for the daemon-reconnect state machine in
// src/dbus-client.js (bug 260608: on a daemon restart the tile stayed
// stuck in "daemon not running"). The root cause was that the proxy's
// notify::g-name-owner handler only acted on the *lose* transition
// (gNameOwner -> null); the *acquire* transition (-> new owner) was
// dropped, so nothing re-drove the snapshot after _onAppeared's
// re-entrant branch returned early on the not-yet-propagated owner.
//
// Runtime — plain GJS, NOT node:test. dbus-client.js imports only
// gi://{GObject,Gio,GLib} (no gettext / extension-resource URI), so it
// loads cleanly under bare gjs. We deliberately avoid the `node:test`
// shim the forward-compat test relies on — that shim is absent in some
// gjs builds (e.g. 1.80.2), which would make this test silently un-runnable.
//
// Plan 05-02 adds the Devices6 event layer: two subscriptions
// (VerdictChanged, DevicesChanged), the generation-gated refetch, in-place
// verdicts and the out-of-order snapshot guard. The handlers are driven
// through the real _onAppeared path: _constructProxy is the one seam, and
// the tests replace it so the callback receives a proxy double.
//
// Run from the repo root:
//     gjs -m tests/dbus-client.test.js
// Exit status is non-zero if any assertion fails.

import System from 'system';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import {DBusClient} from '../usbee@bitcreed.us/src/dbus-client.js';
import {DaemonState, IFACE_GENERATION, isAwaitingFirstSnapshot}
    from '../usbee@bitcreed.us/src/daemon-status.js';
import {featureSet, unpackDeviceEntry} from '../usbee@bitcreed.us/src/wire-unpack.js';
import {RENUMBER_HOLD_MS, identityKey} from '../usbee@bitcreed.us/src/notify-policy.js';
import {entryAllowed, kindFlags, verdictAllowed} from '../usbee@bitcreed.us/src/entry-kinds.js';

let failures = 0;
function check(name, cond) {
    if (cond) {
        print(`  ok   - ${name}`);
    } else {
        failures++;
        print(`  FAIL - ${name}`);
    }
}

// Read a repo-relative source file as text, for the structural guards over
// wiring that bare gjs cannot exercise directly (no session daemon here).
function readSource(relPath) {
    const [ok, raw] = GLib.file_get_contents(
        GLib.build_filenamev([GLib.get_current_dir(), relPath]));
    return ok ? new TextDecoder().decode(raw) : '';
}

// Walk a value and report whether any GLib.Variant survives anywhere in it.
function containsVariant(value) {
    if (value instanceof GLib.Variant)
        return true;
    if (Array.isArray(value))
        return value.some(containsVariant);
    if (value !== null && typeof value === 'object')
        return Object.values(value).some(containsVariant);
    return false;
}

// --- Test doubles -----------------------------------------------------------
// Minimal stand-ins matching only the surface dbus-client.js touches on the
// paths under test. Each records enough to assert ordering/idempotency.

// Mirrors the real DeviceStore surface after quick task 260821-ke2: the
// tri-state daemonState is the source of truth and daemonRunning is derived
// from it. The double keeps both fields in sync the same way, so the
// _onVanished idempotency guard (which now reads daemonState) is exercised
// against realistic state.
function makeStore() {
    return {
        daemonRunning: false,
        daemonState: DaemonState.STOPPED,
        daemonVersion: '',
        // Quick task 260915-ung — the third, derived state. Mirrored here (via
        // the real predicate, not a reimplementation) so the ordering that
        // causes the "0 devices" flash is observable in these tests:
        // setDaemonRunning(true) always lands before any snapshot.
        snapshotReceived: false,
        get awaitingFirstSnapshot() {
            return isAwaitingFirstSnapshot(this.daemonState, this.snapshotReceived);
        },
        devices: [],
        calls: [],
        setDaemonRunning(v) {
            this.daemonRunning = v;
            this.daemonState = v ? DaemonState.RUNNING : DaemonState.STOPPED;
            this.daemonVersion = '';
            // Mirrors the real _setDaemonState, which re-arms the wait on every
            // genuine lifecycle transition. The other two state writers below
            // route to non-RUNNING states, where the flag cannot be read.
            this.snapshotReceived = false;
            this.calls.push(['setDaemonRunning', v]);
        },
        setDaemonOutOfDate(version) {
            this.daemonRunning = false;
            this.daemonState = DaemonState.OUT_OF_DATE;
            this.daemonVersion = version || '';
            this.calls.push(['setDaemonOutOfDate', this.daemonVersion]);
        },
        // Quick task 260905-b0s §D-7 — the daemon-is-NEWER state, written by
        // the async interface-generation probe on the Version-unreadable path.
        setDaemonTooNew() {
            this.daemonRunning = false;
            this.daemonState = DaemonState.TOO_NEW;
            this.daemonVersion = '';
            this.calls.push(['setDaemonTooNew']);
        },
        // Quick task 260915-ung D-02 — the failure hand-off. Concludes the
        // wait without touching `devices`, exactly as the real store does.
        noteSnapshotFailed() {
            this.snapshotReceived = true;
            this.calls.push(['noteSnapshotFailed']);
        },
        setDevices(d) {
            // Unpacks wire tuples like the real store, so a post-refetch
            // lookup of category / identity.device_class is realistic.
            this.devices = d.map(e => (Array.isArray(e) ? unpackDeviceEntry(e) : e));
            this.snapshotReceived = true;
            this.calls.push(['setDevices', d.length]);
        },
        // Plan 05-02 mutators. They record their arguments; the list logic
        // itself is unit-tested in tests/store-mutations.test.js.
        applyVerdict(id, family, change, verdict) {
            this.calls.push(['applyVerdict', id, family, change, verdict]);
        },
        moveIds(previousIds, ids) {
            this.calls.push(['moveIds', previousIds, ids]);
        },
        replaceDevice(raw) {
            this.calls.push(['replaceDevice', raw]);
        },
        // Plan 06-01 — the Features gate (RESEARCH Pitfall 5: without these
        // every real-client test throws).
        features: new Set(),
        setFeatures(set) {
            this.features = set;
            this.calls.push(['setFeatures', [...set]]);
        },
        applyFeatures(set) {
            this.features = set;
            this.calls.push(['applyFeatures', [...set]]);
        },
        hasFeature(name) { return this.features.has(name); },
        // WR-03: the real store answers these through entry-kinds.js, the
        // one gate table; so does the double.
        entryAllowed(entry) {
            return entryAllowed(entry, kindFlags(n => this.hasFeature(n)));
        },
        verdictAllowed(family, code) {
            return verdictAllowed(family, code, kindFlags(n => this.hasFeature(n)));
        },
        callsOf(name) { return this.calls.filter(c => c[0] === name); },
    };
}

// Records exactly the notifier contract Plan 05-05 implements.
function makeNotifier() {
    return {
        vanished: 0,
        verdictCalls: [],
        deviceChangeCalls: [],
        reconnectedCalls: [],
        removedCalls: [],
        snapshotCalls: [],
        onEntriesRemoved(ids) { this.removedCalls.push(ids); },
        onDevicesSnapshot(devices) { this.snapshotCalls.push(devices); },
        onVerdictChanged(id, family, change, verdict, context) {
            this.verdictCalls.push([id, family, change, verdict, context]);
        },
        onDeviceChange(kind, members, rootInfo) {
            this.deviceChangeCalls.push([kind, members, rootInfo]);
        },
        onDevicesReconnected(previousIds, ids) {
            this.reconnectedCalls.push([previousIds, ids]);
        },
        onDaemonVanished() { this.vanished++; },
    };
}

// Records every proxy signal id handed to addProxySignal.
function makeRegistry() {
    return {
        proxySignals: [],
        addSignal() {},
        addProxySignal(_proxy, id) { this.proxySignals.push(id); },
        addBusWatch() {},
        addTimeout() { return () => {}; },
    };
}
const registry = makeRegistry();

// Fake proxy. gNameOwner and the cached Version are what the routing and
// the gate read. ListDevicesRemote answers at once with `entries`, unless
// `deferred` is set: then each call parks its callback in `pendingLists`
// for the test to resolve in any order. GetDeviceRemote parks its callback
// in `getDeviceCalls`. The Generation getter counts reads; the client must
// never read it (design 8.2 publishes it without PropertiesChanged).
// connectSignal records handlers by name; _emit(name, args) invokes one as
// (proxy, sender, args), the shape makeProxyWrapper uses.
function makeProxy(owner, version, {entries = [], deferred = false, features} = {}) {
    let nextSignalId = 1;
    const signalHandlers = {};
    const subscribed = [];
    return {
        gNameOwner: owner,
        Version: version,
        // The cached Features property (Plan 06-01); undefined when absent.
        Features: features,
        listCalls: 0,
        pendingLists: [],
        getDeviceCalls: [],
        generationReads: 0,
        get Generation() { this.generationReads++; return 99; },
        ListDevicesRemote(cb) {
            this.listCalls++;
            if (deferred) this.pendingLists.push(cb);
            else cb([entries], null);
        },
        GetDeviceRemote(id, cb) { this.getDeviceCalls.push([id, cb]); },
        // GObject notify::g-name-owner hookup; the tests drive the routing
        // through _onProxyOwnerChanged directly, and assert it was wired.
        connected: [],
        connect(name) { this.connected.push(name); return 1; },
        connectSignal(name, handler) {
            const id = nextSignalId++;
            signalHandlers[name] = handler;
            subscribed.push([name, id]);
            return id;
        },
        _emit(name, args) {
            signalHandlers[name]?.(this, ':1.1', args);
        },
        get subscribedSignals() { return subscribed.map(([n]) => n); },
        get subscribedIds() { return subscribed.map(([, id]) => id); },
    };
}

// Let un-awaited async work (the snapshot promise chain) settle.
async function flush() {
    for (let i = 0; i < 10; i++)
        await Promise.resolve();
}

const v = (type, value) => new GLib.Variant(type, value);

// Drive the real _onAppeared with a proxy double through the one seam.
async function appeared(proxy, {store, notifier, reg} = {}) {
    const s = store ?? makeStore();
    const n = notifier ?? makeNotifier();
    const r = reg ?? makeRegistry();
    const client = new DBusClient(r, s, n);
    client._constructProxy = cb => cb(proxy, null);
    client._onAppeared();
    await flush();
    return {client, store: s, notifier: n, reg: r};
}

// A DevicesChanged argument list as makeProxyWrapper delivers it: members
// as [id, headline] arrays, detail as an object of boxed Variants.
function devicesChanged(generation, kind, rootId, members, detail = {}) {
    const boxed = {};
    for (const [k, [type, value]] of Object.entries(detail))
        boxed[k] = v(type, value);
    return [generation, kind, rootId, members, boxed];
}

function newClient(store, notifier) {
    return new DBusClient(registry, store ?? makeStore(), notifier ?? makeNotifier());
}

// Plan 07-02: a fake clock for the renumber coalescer. Installed through the
// client._schedule seam (like _constructProxy), so no GLib timeout runs under
// bare gjs. fire() runs every record not yet fired or cancelled.
function makeScheduler() {
    const records = [];
    return {
        records,
        schedule(ms, fn) {
            const record = {ms, fn, cancelled: false, fired: false};
            records.push(record);
            return () => { record.cancelled = true; };
        },
        get live() { return records.filter(r => !r.cancelled && !r.fired); },
        fire() {
            for (const r of records.filter(x => !x.cancelled && !x.fired)) {
                r.fired = true;
                r.fn();
            }
        },
    };
}

// The Features a daemon that serves displays and Thunderbolt lists. The
// notifier honors the Features gate (WR-03), so the coalescer tests run
// against a daemon that lists both kinds.
const KIND_FEATURES = ['display', 'drm', 'verdict:display', 'thunderbolt',
    'verdict:data_link', 'verdict:cable_trust'];

// A display entry as ListDevices sends it (Plan 07-02 fixtures).
function displayTuple(id, {pnp = 'DEL', headline = 'DELL U2720Q'} = {}) {
    return [id, 'display', 'connected', headline, '', '',
        {display: v('a{sv}', {pnp_id: v('s', pnp)})}];
}
function displayEntry(id, {pnp = 'DEL', headline = 'DELL U2720Q'} = {}) {
    return {id, category: 'display', status: 'connected', headline,
        subtitle: '', icon: '', sections: {display: {pnp_id: pnp}}};
}

// --- Tests ------------------------------------------------------------------

print('# _onProxyOwnerAcquired — marks running, idempotent');
{
    const store = makeStore();
    const notifier = makeNotifier();
    const client = newClient(store, notifier);
    client._proxy = makeProxy(':1.1', '0.13.0');
    let ready = 0;
    client.connect('ready', () => ready++);

    client._onProxyOwnerAcquired();
    check('sets daemonRunning true', store.daemonRunning === true);
    check('emits ready', ready === 1);
    // Devices6 never replays on start (D-11), so appearance toasts nothing
    // and needs no suppression hook on the notifier.
    check('appearance makes no notifier call',
        notifier.verdictCalls.length + notifier.deviceChangeCalls.length
        + notifier.reconnectedCalls.length + notifier.vanished === 0);

    client._onProxyOwnerAcquired(); // coincident watch-appeared + notify
    check('idempotent: ready not re-emitted', ready === 1);
}

print('# _onVanished — clears, idempotent');
{
    const store = makeStore();
    store.setDaemonRunning(true); // precondition: daemon was up
    store.calls.length = 0;
    const notifier = makeNotifier();
    const client = newClient(store, notifier);
    let lost = 0;
    client.connect('lost', () => lost++);

    client._onVanished();
    check('clears daemonRunning', store.daemonRunning === false);
    check('clears device list', store.calls.some(c => c[0] === 'setDevices' && c[1] === 0));
    check('notifies (onDaemonVanished)', notifier.vanished === 1);
    check('emits lost', lost === 1);

    client._onVanished(); // both bus-watch vanish + notify can fire
    check('idempotent: lost not re-emitted', lost === 1);
    check('idempotent: notifier not re-fired', notifier.vanished === 1);
}

print('# _onProxyOwnerChanged — routes both directions, null-proxy safe');
{
    const store = makeStore();
    const client = newClient(store);
    client._proxy = makeProxy(':1.7', '0.13.0');

    client._onProxyOwnerChanged();
    check('non-null owner routes to acquired', store.daemonRunning === true);

    client._proxy.gNameOwner = null;
    client._onProxyOwnerChanged();
    check('null owner routes to vanished', store.daemonRunning === false);

    client._proxy = null;
    let threw = false;
    try { client._onProxyOwnerChanged(); } catch (_e) { threw = true; }
    check('null proxy does not throw', threw === false);
}

print('# daemon restart — the regression scenario');
{
    // Proxy was built on first connect and never nulled. Daemon exits, then
    // restarts. The bus_watch_name "appeared" callback fires FIRST, before
    // the proxy propagates the new owner.
    const store = makeStore();
    const notifier = makeNotifier();
    const client = newClient(store, notifier);
    client._proxy = makeProxy(null, '0.13.0'); // owner not yet propagated
    let ready = 0;
    client.connect('ready', () => ready++);

    client._onAppeared(); // re-entrant branch, owner still null
    check('appeared w/ null owner does NOT mark running', store.daemonRunning === false);
    check('appeared w/ null owner emits no premature ready', ready === 0);

    // notify::g-name-owner now fires as the owner propagates — the path that
    // was previously dropped, leaving the tile stuck.
    client._proxy.gNameOwner = ':1.99';
    client._onProxyOwnerChanged();
    check('owner propagation recovers daemonRunning', store.daemonRunning === true);
    check('recovery emits ready (tile leaves empty state)', ready === 1);
}

print('# daemon restart — lucky ordering (owner already live at appeared)');
{
    const store = makeStore();
    const client = newClient(store);
    client._proxy = makeProxy(':1.5', '0.13.0'); // owner already propagated
    let ready = 0;
    client.connect('ready', () => ready++);

    client._onAppeared();
    check('appeared w/ live owner marks running', store.daemonRunning === true);
    check('appeared w/ live owner emits ready', ready === 1);
}

print('# _onAppeared subscribes VerdictChanged and DevicesChanged only');
{
    const proxy = makeProxy(':1.3', '0.13.0');
    const {reg, store} = await appeared(proxy);
    check('exactly two subscriptions',
        JSON.stringify(proxy.subscribedSignals.slice().sort())
            === JSON.stringify(['DevicesChanged', 'VerdictChanged']));
    check('each id goes to registry.addProxySignal',
        JSON.stringify(reg.proxySignals) === JSON.stringify(proxy.subscribedIds));
    check('appearance marks the daemon running', store.daemonRunning === true);
    check('appearance takes one unconditional snapshot', proxy.listCalls === 1);
}

print('# DevicesChanged refetches only on a newer generation');
{
    const proxy = makeProxy(':1.3', '0.13.0');
    const {client, store} = await appeared(proxy);
    const base = proxy.listCalls;
    for (const g of [5, 5, 4, 6]) {
        proxy._emit('DevicesChanged', devicesChanged(g, 'changed', 'usb:1',
            [['usb:1', 'Disk']], {notable: ['b', false], reason: ['s', 'state_change']}));
        await flush();
    }
    check('generations 5, 5, 4, 6 cost exactly two ListDevices',
        proxy.listCalls - base === 2);
    check('the held generation is the newest', client._heldGeneration === 6);

    // Second appearance through the NameOwnerChanged path. The held value is
    // forced back up so the appearance reset itself is what is under test,
    // not the vanish reset.
    client._onVanished();
    client._heldGeneration = 6;
    client._onProxyOwnerAcquired();
    await flush();
    check('appearance resets the held generation', client._heldGeneration === 0);
    const afterAppear = proxy.listCalls;
    proxy._emit('DevicesChanged', devicesChanged(1, 'added', 'usb:2',
        [['usb:2', 'Pad']], {notable: ['b', false], reason: ['s', 'hotplug']}));
    await flush();
    check('after the reset generation 1 refetches', proxy.listCalls - afterAppear === 1);
    check('the store saw every snapshot', store.callsOf('setDevices').length >= 4);
}

print('# the cached Generation property is never read');
{
    const proxy = makeProxy(':1.3', '0.13.0');
    const {client} = await appeared(proxy);
    for (const g of [1, 2, 2, 3]) {
        proxy._emit('DevicesChanged', devicesChanged(g, 'changed', 'usb:1',
            [['usb:1', 'Disk']], {notable: ['b', false]}));
        await flush();
    }
    client._onVanished();
    client._onProxyOwnerAcquired();
    await flush();
    check('zero Generation reads', proxy.generationReads === 0);
}

print('# overlapping snapshots: only the newer reply applies');
{
    const store = makeStore();
    const client = new DBusClient(makeRegistry(), store, makeNotifier());
    const proxy = makeProxy(':1.3', '0.13.0', {deferred: true});
    client._proxy = proxy;
    const older = client._snapshotImmediate();
    const newer = client._snapshotImmediate();
    check('both calls reached the daemon', proxy.pendingLists.length === 2);
    const oldEntry = ['usb:old', 'usb_device', 'connected', 'Old', '', '', {}];
    const newEntry = ['usb:new', 'usb_device', 'connected', 'New', '', '', {}];
    // Reverse order: the newer reply lands first, then the stale one.
    proxy.pendingLists[1]([[newEntry, newEntry]], null);
    await newer;
    proxy.pendingLists[0]([[oldEntry]], null);
    await older;
    const sets = store.callsOf('setDevices');
    check('exactly one reply applied', sets.length === 1);
    check('the applied reply is the newer one', sets[0]?.[1] === 2);

    // A stale failure is dropped as well: it must not log or conclude.
    const store2 = makeStore();
    const client2 = new DBusClient(makeRegistry(), store2, makeNotifier());
    const proxy2 = makeProxy(':1.3', '0.13.0', {deferred: true});
    client2._proxy = proxy2;
    const a = client2._snapshotImmediate();
    const b = client2._snapshotImmediate();
    proxy2.pendingLists[1]([[]], null);
    await b;
    proxy2.pendingLists[0](null, new Error('stale failure'));
    await a;
    check('a stale failure is dropped',
        store2.callsOf('noteSnapshotFailed').length === 0
        && store2.callsOf('setDevices').length === 1);
}

print('# VerdictChanged applies in place and reaches the notifier once');
{
    const store = makeStore();
    const proxy = makeProxy(':1.3', '0.13.0');
    const {notifier} = await appeared(proxy, {store});
    store.devices = [{id: 'typec:port1', category: 'typec_port', status: 'charging',
        headline: 'Left port', subtitle: '', icon: '',
        sections: {typec: {port_number: 1}}}];
    const base = proxy.listCalls;
    store.calls.length = 0;

    const verdict = {
        family:   v('s', 'charging'),
        code:     v('s', 'cable_limit'),
        severity: v('s', 'warning'),
        facts:    v('a{sv}', {contract_mw: v('u', 30000)}),
    };
    proxy._emit('VerdictChanged', ['typec:port1', 'charging', 'raised', verdict]);
    await flush();

    const applied = store.callsOf('applyVerdict');
    check('store.applyVerdict called once', applied.length === 1);
    check('with id, family and change',
        applied[0]?.[1] === 'typec:port1' && applied[0]?.[2] === 'charging'
        && applied[0]?.[3] === 'raised');
    const plain = applied[0]?.[4];
    check('the verdict reaching the store holds no GLib.Variant',
        plain !== undefined && !containsVariant(plain));
    check('nested facts are unpacked', plain?.facts?.contract_mw === 30000);
    check('no ListDevices for a verdict', proxy.listCalls === base);

    check('notifier.onVerdictChanged called once', notifier.verdictCalls.length === 1);
    const [nid, nfam, nchange, nverdict, ctx] = notifier.verdictCalls[0] ?? [];
    check('the notifier gets the same arguments',
        nid === 'typec:port1' && nfam === 'charging' && nchange === 'raised'
        && nverdict === plain);
    check('context headline comes from the store', ctx?.headline === 'Left port');
    check('context portNumber is typec.port_number', ctx?.portNumber === 1);
    check('headlineOf resolves through the store',
        ctx?.headlineOf?.('typec:port1') === 'Left port');
    check('headlineOf an unknown id is null', ctx?.headlineOf?.('usb:nope') === null);
    // Without a product string the popover row takes its title from the
    // hardware database, so a notification must name the entry the same way.
    store.devices = [...store.devices, {id: 'usb:9', category: 'hub', status: 'connected',
        headline: 'Genesys Logic, Inc. Hub', subtitle: '', icon: '',
        sections: {identity: {vendor: 'Genesys Logic, Inc.', product_db: 'GL3523 Hub'}}}];
    check('headlineOf names an entry as its popover row does',
        ctx?.headlineOf?.('usb:9') === 'Genesys Logic, Inc. GL3523 Hub');
    // Quick task 261209-l9k: a typec_port has no identity key.
    check('a typec_port context has rateIgnoreKey null', ctx?.rateIgnoreKey === null);

    // Not stored because its ListDevices fails, but named by the
    // DevicesChanged that asked for it.
    const answer = proxy.ListDevicesRemote;
    proxy.ListDevicesRemote = cb => cb(null, new Error('ListDevices failed'));
    proxy._emit('DevicesChanged', devicesChanged(7, 'added', 'usb:4',
        [['usb:4', 'Dock'], ['usb:4.1', 'Dock audio']], {notable: ['b', false]}));
    proxy._emit('VerdictChanged', ['usb:4.1', 'data_rate', 'raised',
        {family: v('s', 'data_rate'), severity: v('s', 'warning')}]);
    await flush();
    proxy.ListDevicesRemote = answer;
    const ctx2 = notifier.verdictCalls[1]?.[4];
    check('headline falls back to the recent members', ctx2?.headline === 'Dock audio');
    check('portNumber is null without typec.port_number', ctx2?.portNumber === null);
    check('headlineOf falls back to the recent members',
        ctx2?.headlineOf?.('usb:4') === 'Dock');

    proxy._emit('VerdictChanged', ['usb:zz', 'data_rate', 'cleared', {}]);
    await flush();
    check('headline falls back to the id', notifier.verdictCalls[2]?.[4]?.headline === 'usb:zz');
    check('an id the store does not hold has rateIgnoreKey null',
        notifier.verdictCalls[2]?.[4]?.rateIgnoreKey === null
        && ctx2?.rateIgnoreKey === null);
}

print('# VerdictChanged hands the notifier the identity key (261209-l9k)');
{
    const store = makeStore();
    const proxy = makeProxy(':1.3', '0.13.0');
    const {notifier} = await appeared(proxy, {store});
    store.devices = [{id: 'usb:5-2', category: 'usb_device', status: 'connected',
        headline: 'USB LAN', subtitle: '', icon: '',
        sections: {identity: {vendor_id: 0x0bda, product_id: 0x8153, serial: 'ABC123'},
            link: {speed_mbps: 480, capable_speed_mbps: 5000}}}];

    proxy._emit('VerdictChanged', ['usb:5-2', 'data_rate', 'raised', {
        family:   v('s', 'data_rate'),
        code:     v('s', 'degraded'),
        severity: v('s', 'warning'),
        facts:    v('a{sv}', {}),
    }]);
    await flush();
    const ctx = notifier.verdictCalls.at(-1)?.[4];
    check('the context carries rateIgnoreKey vvvv:pppp:serial',
        ctx?.rateIgnoreKey === '0bda:8153:ABC123');
    check('the other context fields are unchanged',
        ctx?.headline === 'USB LAN' && ctx?.portNumber === null
        && ctx?.headlineOf?.('usb:5-2') === 'USB LAN');
}

// --- A verdict for an entry whose ListDevices is still in flight ------------
//
// usbeehived emits `added` and then `raised` back to back in one refresh, so
// the verdict arrives before the entry it is about. Only the entry has the
// identity key that data-rate-ignores is checked against.

const LAN_ID = 'usb:5-2';

// The Realtek adapter as ListDevices sends it; no data_rate verdict when
// `verdict` is null.
function lanTuple(verdict = {code: 'degraded', severity: 'warning'}, id = LAN_ID) {
    const sections = {
        identity: v('a{sv}', {vendor_id: v('q', 0x0bda), product_id: v('q', 0x8153),
            serial: v('s', 'ABC123')}),
    };
    if (verdict !== null) {
        sections.verdicts = v('aa{sv}', [{
            family:   v('s', 'data_rate'),
            code:     v('s', verdict.code),
            severity: v('s', verdict.severity),
            culprit:  v('s', 'link'),
        }]);
    }
    return [id, 'usb_device', 'connected', 'USB LAN', '', '', sections];
}

const lanVerdict = (change, family = 'data_rate', id = LAN_ID) => [id, family, change, {
    family: v('s', family), code: v('s', 'degraded'), severity: v('s', 'warning')}];

const lanChanged = (generation, kind) => devicesChanged(generation, kind, LAN_ID,
    [[LAN_ID, 'LAN from the event']], {notable: ['b', false]});

// A running client whose ListDevices calls the test answers one by one.
async function deferredClient({takeFirst = true, features} = {}) {
    const store = makeStore();
    const proxy = makeProxy(':1.3', '0.13.0', {deferred: true, features});
    const {client, notifier} = await appeared(proxy, {store});
    if (takeFirst) {
        proxy.pendingLists.shift()([[]], null);
        await flush();
    }
    return {client, notifier, proxy, store,
        async reply(entries) {
            proxy.pendingLists.shift()([entries], null);
            await flush();
        },
        async fail() {
            proxy.pendingLists.shift()(null, new Error('ListDevices failed'));
            await flush();
        }};
}

print('# added then raised: the notifier waits for the entry');
{
    const t = await deferredClient();
    t.proxy._emit('DevicesChanged', lanChanged(2, 'added'));
    t.proxy._emit('VerdictChanged', lanVerdict('raised'));
    await flush();
    check('no notifier call before the reply', t.notifier.verdictCalls.length === 0);
    check('the store gets the verdict at once', t.store.callsOf('applyVerdict').length === 1);
    await t.reply([lanTuple()]);
    check('exactly one call after it', t.notifier.verdictCalls.length === 1);
    const [id, family, change, verdict, ctx] = t.notifier.verdictCalls[0] ?? [];
    check('with id, family and change',
        id === LAN_ID && family === 'data_rate' && change === 'raised');
    check('the context has the identity key', ctx?.rateIgnoreKey === '0bda:8153:ABC123');
    check('and the stored headline', ctx?.headline === 'USB LAN');
    check('the verdict is the stored one', verdict !== undefined
        && verdict === t.store.devices[0]?.sections.verdicts[0]);
}
{
    const t = await deferredClient({takeFirst: false});
    t.proxy._emit('VerdictChanged', lanVerdict('raised'));
    await flush();
    check('raised during the first snapshot waits too', t.notifier.verdictCalls.length === 0);
    await t.reply([lanTuple()]);
    check('and gets its key', t.notifier.verdictCalls.length === 1
        && t.notifier.verdictCalls[0][4].rateIgnoreKey === '0bda:8153:ABC123');
}
{
    const t = await deferredClient();
    t.proxy._emit('DevicesChanged', lanChanged(2, 'added'));
    t.proxy._emit('VerdictChanged', lanVerdict('raised'));
    t.proxy._emit('DevicesChanged', lanChanged(3, 'changed'));
    await t.reply([lanTuple()]);
    check('a reply a newer generation made stale is not enough',
        t.notifier.verdictCalls.length === 0);
    await t.reply([lanTuple()]);
    check('one call after the newest reply', t.notifier.verdictCalls.length === 1
        && t.notifier.verdictCalls[0][4].rateIgnoreKey === '0bda:8153:ABC123');
}

print('# what arrives during the wait wins');
for (const ends of ['cleared', 'removed']) {
    for (const outcome of ['reply', 'fail']) {
        // eslint-disable-next-line no-await-in-loop
        const t = await deferredClient();
        t.proxy._emit('DevicesChanged', lanChanged(2, 'added'));
        t.proxy._emit('VerdictChanged', lanVerdict('raised'));
        // The same generation, so the one ListDevices stays the newest.
        if (ends === 'cleared')
            t.proxy._emit('VerdictChanged', lanVerdict('cleared'));
        else
            t.proxy._emit('DevicesChanged', lanChanged(2, 'removed'));
        // eslint-disable-next-line no-await-in-loop
        await (outcome === 'reply' ? t.reply([lanTuple()]) : t.fail());
        check(`${ends} before the ${outcome}: no raise`,
            !t.notifier.verdictCalls.some(c => c[2] === 'raised'));
    }
}
{
    const t = await deferredClient();
    t.proxy._emit('DevicesChanged', lanChanged(2, 'added'));
    t.proxy._emit('VerdictChanged', lanVerdict('raised'));
    await t.reply([]);
    check('the reply lacks the entry: no call', t.notifier.verdictCalls.length === 0);
}
{
    const t = await deferredClient();
    t.proxy._emit('DevicesChanged', lanChanged(2, 'added'));
    t.proxy._emit('VerdictChanged', lanVerdict('raised'));
    await t.reply([lanTuple(null)]);
    check('the entry has no such verdict any more: no call',
        t.notifier.verdictCalls.length === 0);
}
{
    const t = await deferredClient();
    t.proxy._emit('DevicesChanged', lanChanged(2, 'added'));
    t.proxy._emit('VerdictChanged', lanVerdict('raised'));
    await t.fail();
    const ctx = t.notifier.verdictCalls[0]?.[4];
    check('ListDevices fails: one call', t.notifier.verdictCalls.length === 1);
    check('with the event headline and no key', ctx?.headline === 'LAN from the event'
        && ctx?.portNumber === null && ctx?.rateIgnoreKey === null);
}
{
    const t = await deferredClient();
    t.proxy._emit('DevicesChanged', lanChanged(2, 'added'));
    t.proxy._emit('VerdictChanged', lanVerdict('raised'));
    t.client._onVanished();
    await t.reply([lanTuple()]);
    check('the daemon vanishes meanwhile: no call', t.notifier.verdictCalls.length === 0);
}
{
    // cable_trust is behind a feature this daemon does not list.
    const t = await deferredClient({features: []});
    const gated = [LAN_ID, 'cable_trust', 'raised', {family: v('s', 'cable_trust'),
        code: v('s', 'epr_contradiction'), severity: v('s', 'warning')}];
    const tuple = lanTuple(null);
    tuple[6].verdicts = v('aa{sv}', [gated[3]]);
    t.proxy._emit('DevicesChanged', lanChanged(2, 'added'));
    t.proxy._emit('VerdictChanged', gated);
    await t.reply([tuple]);
    check('a family the daemon does not list: no call after the wait',
        t.store.devices.length === 1 && t.notifier.verdictCalls.length === 0);
}
{
    const t = await deferredClient();
    t.proxy._emit('VerdictChanged', lanVerdict('raised'));
    check('no ListDevices in flight and an unknown id: called at once',
        t.notifier.verdictCalls.length === 1
        && t.notifier.verdictCalls[0][4].headline === LAN_ID);
}

print('# a waiting verdict follows a reconnected event');
// The dock with the adapter comes back on another bus before ListDevices is
// answered. The daemon does not raise an equal verdict again for the new id.
const LAN_NEW_ID = 'usb:6-2';
const lanMoved = generation => devicesChanged(generation, 'reconnected', LAN_NEW_ID,
    [[LAN_NEW_ID, 'LAN after the move']],
    {notable: ['b', false], previous_ids: ['as', [LAN_ID]]});
async function movedClient() {
    const t = await deferredClient();
    t.proxy._emit('DevicesChanged', lanChanged(2, 'added'));
    t.proxy._emit('VerdictChanged', lanVerdict('raised'));
    t.proxy._emit('DevicesChanged', lanMoved(3));
    await flush();
    return t;
}
{
    const t = await movedClient();
    await t.reply([lanTuple()]);
    check('no call before the newest reply', t.notifier.verdictCalls.length === 0);
    await t.reply([lanTuple(undefined, LAN_NEW_ID)]);
    check('exactly one call after it', t.notifier.verdictCalls.length === 1);
    const [id, family, change, , ctx] = t.notifier.verdictCalls[0] ?? [];
    check('for the new id', id === LAN_NEW_ID && family === 'data_rate' && change === 'raised');
    check('with the identity key', ctx?.rateIgnoreKey === '0bda:8153:ABC123');
}
{
    const t = await movedClient();
    await t.reply([lanTuple()]);
    await t.fail();
    check('the newest ListDevices fails: one call for the new id',
        t.notifier.verdictCalls.length === 1 && t.notifier.verdictCalls[0][0] === LAN_NEW_ID);
    check('with the headline from the reconnected event',
        t.notifier.verdictCalls[0]?.[4].headline === 'LAN after the move');
}
for (const ends of ['cleared', 'removed']) {
    // eslint-disable-next-line no-await-in-loop
    const t = await movedClient();
    if (ends === 'cleared') {
        t.proxy._emit('VerdictChanged', lanVerdict('cleared', 'data_rate', LAN_NEW_ID));
    } else {
        // The same generation, so the ListDevices of the move stays the newest.
        t.proxy._emit('DevicesChanged', devicesChanged(3, 'removed', LAN_NEW_ID,
            [[LAN_NEW_ID, 'LAN after the move']], {notable: ['b', false]}));
    }
    // eslint-disable-next-line no-await-in-loop
    await t.reply([lanTuple()]);
    // eslint-disable-next-line no-await-in-loop
    await t.reply([lanTuple(undefined, LAN_NEW_ID)]);
    check(`${ends} for the new id before the reply: no raise`,
        !t.notifier.verdictCalls.some(c => c[2] === 'raised'));
}
{
    const t = await deferredClient();
    t.proxy._emit('DevicesChanged', lanChanged(2, 'added'));
    t.proxy._emit('VerdictChanged', lanVerdict('raised'));
    t.proxy._emit('VerdictChanged', lanVerdict('raised', 'data_rate', LAN_NEW_ID));
    t.proxy._emit('DevicesChanged', devicesChanged(3, 'reconnected', LAN_NEW_ID,
        [[LAN_NEW_ID, 'First'], [LAN_ID, 'Second']],
        {notable: ['b', false], previous_ids: ['as', [LAN_ID, LAN_NEW_ID]]}));
    await t.reply([]);
    await t.reply([lanTuple(), lanTuple(undefined, LAN_NEW_ID)]);
    check('two ids that swap: one call for each',
        JSON.stringify(t.notifier.verdictCalls.map(c => c[0]).sort())
            === JSON.stringify([LAN_ID, LAN_NEW_ID]));
}

print('# recent headlines are capped');
{
    const proxy = makeProxy(':1.3', '0.13.0');
    const {client} = await appeared(proxy);
    const members = [];
    for (let i = 0; i < 80; i++)
        members.push([`usb:${i}`, `Dev ${i}`]);
    proxy._emit('DevicesChanged', devicesChanged(3, 'changed', 'usb:0', members,
        {notable: ['b', false]}));
    await flush();
    check('at most 64 entries', client._recentHeadlines.size === 64);
    check('the oldest went first', !client._recentHeadlines.has('usb:0')
        && client._recentHeadlines.get('usb:79') === 'Dev 79');
}

print('# DevicesChanged removed: one toast, root classified before the refetch');
{
    const store = makeStore();
    const proxy = makeProxy(':1.3', '0.13.0'); // refetch returns no entries
    const {notifier} = await appeared(proxy, {store});
    store.devices = [{id: 'usb:5', category: 'usb_device', status: 'connected',
        headline: 'Phone', subtitle: '', icon: '',
        sections: {identity: {device_class: 'phone'}}}];
    const members = [['usb:5', 'Phone'], ['usb:5.1', 'Phone storage']];
    proxy._emit('DevicesChanged', devicesChanged(4, 'removed', 'usb:5', members,
        {notable: ['b', true], reason: ['s', 'hotplug']}));
    await flush();
    check('onDeviceChange called once', notifier.deviceChangeCalls.length === 1);
    const [kind, gotMembers, rootInfo] = notifier.deviceChangeCalls[0] ?? [];
    check("kind is 'removed'", kind === 'removed');
    check('members carried root first',
        JSON.stringify(gotMembers) === JSON.stringify(members));
    check('rootInfo read from the pre-refetch store',
        rootInfo?.category === 'usb_device' && rootInfo?.deviceClass === 'phone');
    check('the refetch did replace the list', store.devices.length === 0);

    proxy._emit('DevicesChanged', devicesChanged(5, 'removed', 'usb:6',
        [['usb:6', 'Mystery']], {notable: ['b', true]}));
    await flush();
    check('an unstored root gives rootInfo null',
        notifier.deviceChangeCalls[1]?.[2] === null);
}

print('# DevicesChanged added: toast after the refetch settles');
{
    const store = makeStore();
    const proxy = makeProxy(':1.3', '0.13.0', {deferred: true});
    const {notifier} = await appeared(proxy, {store});
    proxy.pendingLists.shift()([[]], null); // the appearance snapshot
    await flush();
    const base = proxy.listCalls;

    const kbd = ['usb:7', 'usb_device', 'connected', 'Keyboard', '', '',
        {identity: v('a{sv}', {device_class: v('s', 'keyboard')})}];
    proxy._emit('DevicesChanged', devicesChanged(3, 'added', 'usb:7',
        [['usb:7', 'Keyboard']], {notable: ['b', true], reason: ['s', 'hotplug']}));
    proxy._emit('DevicesChanged', devicesChanged(3, 'added', 'usb:8',
        [['usb:8', 'Mouse']], {notable: ['b', true], reason: ['s', 'hotplug']}));
    await flush();
    check('two added events in one generation share one ListDevices',
        proxy.listCalls - base === 1);
    check('no toast before the refetch settles', notifier.deviceChangeCalls.length === 0);

    proxy.pendingLists.shift()([[kbd]], null);
    await flush();
    check('one toast per added event', notifier.deviceChangeCalls.length === 2);
    const [kind, members, rootInfo] = notifier.deviceChangeCalls[0] ?? [];
    check("kind is 'added'", kind === 'added');
    check('members carried', JSON.stringify(members) === JSON.stringify([['usb:7', 'Keyboard']]));
    check('rootInfo read from the post-refetch store',
        rootInfo?.category === 'usb_device' && rootInfo?.deviceClass === 'keyboard');
    check('a root missing after the refetch gives rootInfo null',
        notifier.deviceChangeCalls[1]?.[2] === null);
}

print('# non-notable events never toast');
{
    const proxy = makeProxy(':1.3', '0.13.0');
    const {notifier} = await appeared(proxy);
    let g = 10;
    const cases = [
        ['added', {notable: ['b', false]}],
        ['removed', {notable: ['b', false]}],
        ['added', {}],
        ['removed', {reason: ['s', 'hotplug']}],
        ['changed', {notable: ['b', true]}],
        ['unknown', {notable: ['b', true]}],
    ];
    for (const [kind, detail] of cases) {
        proxy._emit('DevicesChanged', devicesChanged(g++, kind, 'usb:1',
            [['usb:1', 'Disk']], detail));
        await flush();
    }
    check('no onDeviceChange call', notifier.deviceChangeCalls.length === 0);
}

print('# DevicesChanged reconnected moves ids, never toasts');
{
    const store = makeStore();
    const proxy = makeProxy(':1.3', '0.13.0');
    const {notifier} = await appeared(proxy, {store});
    store.calls.length = 0;
    proxy._emit('DevicesChanged', devicesChanged(9, 'reconnected', 'usb:4',
        [['usb:4', 'Dock'], ['usb:4.2', 'Dock NIC']],
        {notable: ['b', true], reason: ['s', 'hotplug'],
            previous_ids: ['as', ['usb:3', 'usb:3.2']]}));
    await flush();
    const moves = store.callsOf('moveIds');
    check('store.moveIds called once', moves.length === 1);
    check('with previous_ids and the member ids',
        JSON.stringify(moves[0]?.slice(1)) === JSON.stringify(
            [['usb:3', 'usb:3.2'], ['usb:4', 'usb:4.2']]));
    check('notifier.onDevicesReconnected called once with the same arrays',
        notifier.reconnectedCalls.length === 1
        && JSON.stringify(notifier.reconnectedCalls[0]) === JSON.stringify(
            [['usb:3', 'usb:3.2'], ['usb:4', 'usb:4.2']]));
    check('reconnected never toasts', notifier.deviceChangeCalls.length === 0);

    proxy._emit('DevicesChanged', devicesChanged(10, 'reconnected', 'usb:4',
        [['usb:4', 'Dock']], {notable: ['b', false]}));
    proxy._emit('DevicesChanged', devicesChanged(11, 'reconnected', 'usb:4',
        [['usb:4', 'Dock']], {notable: ['b', false], previous_ids: ['s', 'usb:3']}));
    await flush();
    check('missing or non-array previous_ids moves nothing',
        store.callsOf('moveIds').length === 1 && notifier.reconnectedCalls.length === 1);
}

print('# VerdictChanged refreshes the entry through GetDevice');
{
    const store = makeStore();
    const proxy = makeProxy(':1.3', '0.13.0');
    const {client} = await appeared(proxy, {store});
    store.devices = [{id: 'usb:1', category: 'usb_device', status: 'connected',
        headline: 'Disk', subtitle: '', icon: '', sections: {}}];
    const verdict = {family: v('s', 'data_rate'), severity: v('s', 'warning')};

    proxy._emit('VerdictChanged', ['usb:1', 'data_rate', 'raised', verdict]);
    check('GetDeviceRemote called once for the id',
        proxy.getDeviceCalls.length === 1 && proxy.getDeviceCalls[0][0] === 'usb:1');
    const fresh = ['usb:1', 'usb_device', 'connected', 'Disk', '', '',
        {link: v('a{sv}', {speed_mbps: v('u', 480)})}];
    proxy.getDeviceCalls[0][1]([fresh], null);
    const replaced = store.callsOf('replaceDevice');
    check('the reply goes to store.replaceDevice',
        replaced.length === 1 && replaced[0][1] === fresh);

    proxy._emit('VerdictChanged', ['usb:1', 'data_rate', 'updated', verdict]);
    check('updated refreshes too', proxy.getDeviceCalls.length === 2);
    let threw = false;
    try {
        proxy.getDeviceCalls[1][1](null,
            new Error('GDBus.Error:org.usbeehive.Error.NoSuchDevice: usb:9-9'));
    } catch (_e) { threw = true; }
    check('NoSuchDevice: no throw', threw === false);
    check('NoSuchDevice: no replaceDevice', store.callsOf('replaceDevice').length === 1);

    proxy._emit('VerdictChanged', ['usb:1', 'data_rate', 'cleared', verdict]);
    proxy._emit('VerdictChanged', ['usb:nope', 'data_rate', 'raised', verdict]);
    check('cleared and unstored ids fetch nothing', proxy.getDeviceCalls.length === 2);

    proxy._emit('VerdictChanged', ['usb:1', 'data_rate', 'raised', verdict]);
    client._snapshotImmediate();     // a newer snapshot is issued meanwhile
    proxy.getDeviceCalls[2][1]([fresh], null);
    check('a reply after a newer snapshot is dropped',
        store.callsOf('replaceDevice').length === 1);
    await flush();
}

print('# an added toast whose refetch settles after the daemon vanished');
{
    const store = makeStore();
    const proxy = makeProxy(':1.3', '0.13.0', {deferred: true});
    const {client, notifier} = await appeared(proxy, {store});
    proxy.pendingLists.shift()([[]], null);
    await flush();
    proxy._emit('DevicesChanged', devicesChanged(2, 'added', 'usb:7',
        [['usb:7', 'Keyboard']], {notable: ['b', true]}));
    await flush();
    client._onVanished();
    proxy.pendingLists.shift()([[['usb:7', 'usb_device', 'connected', 'Keyboard', '', '', {}]]], null);
    await flush();
    check('no toast after the daemon left', notifier.deviceChangeCalls.length === 0);
    check('the stale snapshot was dropped too', store.devices.length === 0);
}

print('# a daemon restart replays nothing');
{
    // Devices6 never replays on start (D-11): appearance only snapshots.
    const store = makeStore();
    const proxy = makeProxy(':1.3', '0.13.0', {entries: [
        ['usb:1', 'usb_device', 'connected', 'Disk', '', '', {}]]});
    const {client, notifier} = await appeared(proxy, {store});
    client._onVanished();
    client._onProxyOwnerAcquired();
    await flush();
    check('no toast from appearance or restart',
        notifier.deviceChangeCalls.length === 0 && notifier.verdictCalls.length === 0);
    check('the restart snapshot landed', store.devices.length === 1);
}

print('# identityKey: the display key the coalescer pairs on (KIND-02, D-16)');
{
    const dell = {category: 'display', headline: 'DELL U2720Q',
        sections: {display: {pnp_id: 'DEL'}}};
    const key = identityKey({id: 'drm:card1-DP-1', ...dell});
    check('a display with pnp_id and headline has a string key', typeof key === 'string');
    check('the same identity under another id gives the same key',
        key === identityKey({id: 'drm:card1-DP-3', ...dell}));
    check('no pnp_id gives null',
        identityKey({...dell, sections: {display: {}}}) === null);
    check('an empty pnp_id gives null',
        identityKey({...dell, sections: {display: {pnp_id: ''}}}) === null);
    check('no headline gives null',
        identityKey({category: 'display', sections: {display: {pnp_id: 'DEL'}}}) === null);
    check('an empty headline gives null', identityKey({...dell, headline: ''}) === null);
}

print('# a renumbered display: no toast, per-id state moves (KIND-02, D-15)');
{
    const store = makeStore();
    const proxy = makeProxy(':1.3', '0.13.0', {deferred: true, features: KIND_FEATURES});
    const {client, notifier} = await appeared(proxy, {store});
    const fake = makeScheduler();
    client._schedule = fake.schedule;
    proxy.pendingLists.shift()([[displayTuple('drm:card1-DP-1')]], null);
    await flush();
    store.calls.length = 0;

    proxy._emit('DevicesChanged', devicesChanged(2, 'removed', 'drm:card1-DP-1',
        [['drm:card1-DP-1', 'DELL U2720Q']], {notable: ['b', true]}));
    proxy._emit('DevicesChanged', devicesChanged(3, 'added', 'drm:card1-DP-3',
        [['drm:card1-DP-3', 'DELL U2720Q']], {notable: ['b', true]}));
    await flush();
    check('the removed is held: one timer, no toast',
        fake.live.length === 1 && notifier.deviceChangeCalls.length === 0);
    // Generation 2's reply is stale once 3 was asked for; 3 brings the
    // renumbered entry.
    proxy.pendingLists.shift()([[]], null);
    proxy.pendingLists.shift()([[displayTuple('drm:card1-DP-3')]], null);
    await flush();
    check('the pair raises no toast', notifier.deviceChangeCalls.length === 0);
    check('the held timer was cancelled', fake.live.length === 0);
    const moves = store.callsOf('moveIds');
    check('store.moveIds([old], [new]) once',
        moves.length === 1 && JSON.stringify(moves[0].slice(1))
            === JSON.stringify([['drm:card1-DP-1'], ['drm:card1-DP-3']]));
    check('notifier.onDevicesReconnected([old], [new]) once',
        notifier.reconnectedCalls.length === 1
        && JSON.stringify(notifier.reconnectedCalls[0])
            === JSON.stringify([['drm:card1-DP-1'], ['drm:card1-DP-3']]));
    fake.fire();
    check('nothing toasts later either', notifier.deviceChangeCalls.length === 0);
}

print('# an unpaired display unplug toasts when the hold expires (D-15)');
{
    const store = makeStore();
    const proxy = makeProxy(':1.3', '0.13.0', {deferred: true, features: KIND_FEATURES});
    const {client, notifier} = await appeared(proxy, {store});
    const fake = makeScheduler();
    client._schedule = fake.schedule;
    proxy.pendingLists.shift()([[displayTuple('drm:card1-DP-1')]], null);
    await flush();

    const members = [['drm:card1-DP-1', 'DELL U2720Q']];
    proxy._emit('DevicesChanged', devicesChanged(2, 'removed', 'drm:card1-DP-1',
        members, {notable: ['b', true]}));
    proxy.pendingLists.shift()([[]], null);
    await flush();
    check('no toast before the hold expires', notifier.deviceChangeCalls.length === 0);
    check('the hold is RENUMBER_HOLD_MS',
        fake.records.length === 1 && fake.records[0].ms === RENUMBER_HOLD_MS);
    fake.fire();
    check("one 'removed' toast once the timer runs",
        notifier.deviceChangeCalls.length === 1
        && notifier.deviceChangeCalls[0][0] === 'removed');
    check('the toast carries the members and the pre-refetch rootInfo',
        JSON.stringify(notifier.deviceChangeCalls[0][1]) === JSON.stringify(members)
        && notifier.deviceChangeCalls[0][2]?.category === 'display');
    check('no move without a counterpart', store.callsOf('moveIds').length === 0
        && notifier.reconnectedCalls.length === 0);
}

print('# USB removed and added toast directly, never held (D-17)');
{
    const store = makeStore();
    const proxy = makeProxy(':1.3', '0.13.0', {deferred: true, features: KIND_FEATURES});
    const {client, notifier} = await appeared(proxy, {store});
    const fake = makeScheduler();
    client._schedule = fake.schedule;
    const disk = ['usb:3-1', 'usb_device', 'connected', 'Disk', '', '',
        {identity: v('a{sv}', {device_class: v('s', 'storage')})}];
    proxy.pendingLists.shift()([[disk]], null);
    await flush();

    proxy._emit('DevicesChanged', devicesChanged(2, 'removed', 'usb:3-1',
        [['usb:3-1', 'Disk']], {notable: ['b', true]}));
    check('the usb_device removed toasts at once',
        notifier.deviceChangeCalls.length === 1
        && notifier.deviceChangeCalls[0][0] === 'removed');
    proxy.pendingLists.shift()([[]], null);
    await flush();
    proxy._emit('DevicesChanged', devicesChanged(3, 'added', 'usb:3-2',
        [['usb:3-2', 'Disk']], {notable: ['b', true]}));
    proxy.pendingLists.shift()([[['usb:3-2', 'usb_device', 'connected', 'Disk', '', '',
        {identity: v('a{sv}', {device_class: v('s', 'storage')})}]]], null);
    await flush();
    check('the usb_device added toasts after its refetch',
        notifier.deviceChangeCalls.length === 2
        && notifier.deviceChangeCalls[1][0] === 'added');
    check('no timer was scheduled', fake.records.length === 0);
    check('no move for USB', store.callsOf('moveIds').length === 0
        && notifier.reconnectedCalls.length === 0);

    // A Type-C port and a hub are USB-side too.
    const port = ['typec:port0', 'typec_port', 'connected', 'USB-C Port 0', '', '', {}];
    const hub = ['usb:4', 'hub', 'connected', 'Hub', '', '', {}];
    proxy._emit('DevicesChanged', devicesChanged(4, 'added', 'typec:port0',
        [['typec:port0', 'USB-C Port 0']], {notable: ['b', true]}));
    proxy._emit('DevicesChanged', devicesChanged(5, 'added', 'usb:4',
        [['usb:4', 'Hub']], {notable: ['b', true]}));
    proxy.pendingLists.shift()([[port, hub]], null);
    proxy.pendingLists.shift()([[port, hub]], null);
    await flush();
    check('typec_port and hub added toast directly, no timer',
        notifier.deviceChangeCalls.length === 4 && fake.records.length === 0);
}

print('# an added that lands before its removed pairs the same way (D-15)');
{
    const store = makeStore();
    const proxy = makeProxy(':1.3', '0.13.0', {deferred: true, features: KIND_FEATURES});
    const {client, notifier} = await appeared(proxy, {store});
    const fake = makeScheduler();
    client._schedule = fake.schedule;
    proxy.pendingLists.shift()([[displayTuple('drm:card1-DP-1')]], null);
    await flush();
    store.calls.length = 0;

    // The added's snapshot still holds the old entry next to the new one.
    proxy._emit('DevicesChanged', devicesChanged(2, 'added', 'drm:card1-DP-3',
        [['drm:card1-DP-3', 'DELL U2720Q']], {notable: ['b', true]}));
    proxy.pendingLists.shift()([[displayTuple('drm:card1-DP-1'),
        displayTuple('drm:card1-DP-3')]], null);
    await flush();
    check('the added is held', fake.live.length === 1
        && notifier.deviceChangeCalls.length === 0);
    proxy._emit('DevicesChanged', devicesChanged(3, 'removed', 'drm:card1-DP-1',
        [['drm:card1-DP-1', 'DELL U2720Q']], {notable: ['b', true]}));
    proxy.pendingLists.shift()([[displayTuple('drm:card1-DP-3')]], null);
    await flush();
    check('no toast', notifier.deviceChangeCalls.length === 0);
    check('no live timer', fake.live.length === 0);
    check('the move goes removed id to added id',
        JSON.stringify(notifier.reconnectedCalls)
            === JSON.stringify([[['drm:card1-DP-1'], ['drm:card1-DP-3']]])
        && JSON.stringify(store.callsOf('moveIds').map(c => c.slice(1)))
            === JSON.stringify([[['drm:card1-DP-1'], ['drm:card1-DP-3']]]));

    // Within one signal batch: added then removed before any refetch lands.
    proxy._emit('DevicesChanged', devicesChanged(4, 'added', 'drm:card1-DP-5',
        [['drm:card1-DP-5', 'DELL U2720Q']], {notable: ['b', true]}));
    proxy._emit('DevicesChanged', devicesChanged(5, 'removed', 'drm:card1-DP-3',
        [['drm:card1-DP-3', 'DELL U2720Q']], {notable: ['b', true]}));
    check('the removed of the batch is held first', fake.live.length === 1);
    // Each D-Bus reply is its own main-loop dispatch in gnome-shell, and
    // promise jobs drain between them: flush after the stale reply alone.
    proxy.pendingLists.shift()([[]], null);                       // stale (4)
    await flush();
    check('the stale reply alone toasts nothing', notifier.deviceChangeCalls.length === 0);
    proxy.pendingLists.shift()([[displayTuple('drm:card1-DP-5')]], null);
    await flush();
    check('the batch pairs too: no toast, a second move',
        notifier.deviceChangeCalls.length === 0 && fake.live.length === 0
        && JSON.stringify(notifier.reconnectedCalls[1])
            === JSON.stringify([['drm:card1-DP-3'], ['drm:card1-DP-5']]));
}

print('# a Thunderbolt dock renumbering pairs on vendor and product (KIND-02)');
{
    const store = makeStore();
    const proxy = makeProxy(':1.3', '0.13.0', {deferred: true, features: KIND_FEATURES});
    const {client, notifier} = await appeared(proxy, {store});
    const fake = makeScheduler();
    client._schedule = fake.schedule;
    const tb = (id, route) => [id, 'thunderbolt_device', 'connected', 'TB3 Dock', '', '',
        {identity: v('a{sv}', {vendor_id: v('u', 0x8086), product: v('s', 'Dock Pro')}),
            topology: v('a{sv}', {tb_route: v('s', route)})}];
    proxy.pendingLists.shift()([[tb('tb:0-301', '301')]], null);
    await flush();
    proxy._emit('DevicesChanged', devicesChanged(2, 'removed', 'tb:0-301',
        [['tb:0-301', 'TB3 Dock']], {notable: ['b', true]}));
    proxy._emit('DevicesChanged', devicesChanged(3, 'added', 'tb:0-501',
        [['tb:0-501', 'TB3 Dock']], {notable: ['b', true]}));
    proxy.pendingLists.shift()([[]], null);                       // stale (2)
    await flush();
    proxy.pendingLists.shift()([[tb('tb:0-501', '501')]], null);
    await flush();
    check('no toast for the renumbered dock', notifier.deviceChangeCalls.length === 0);
    check('mutes move tb:0-301 to tb:0-501',
        JSON.stringify(notifier.reconnectedCalls)
            === JSON.stringify([[['tb:0-301'], ['tb:0-501']]]));
}

print('# a vanish cancels a held toast; its timer never toasts (D-15)');
{
    const store = makeStore();
    const proxy = makeProxy(':1.3', '0.13.0', {deferred: true, features: KIND_FEATURES});
    const {client, notifier} = await appeared(proxy, {store});
    const fake = makeScheduler();
    client._schedule = fake.schedule;
    proxy.pendingLists.shift()([[displayTuple('drm:card1-DP-1')]], null);
    await flush();
    proxy._emit('DevicesChanged', devicesChanged(2, 'removed', 'drm:card1-DP-1',
        [['drm:card1-DP-1', 'DELL U2720Q']], {notable: ['b', true]}));
    check('held before the vanish', fake.live.length === 1);
    client._onVanished();
    check('the vanish cancelled the timer',
        fake.records.length === 1 && fake.records[0].cancelled === true);
    fake.fire();
    check('no toast ever', notifier.deviceChangeCalls.length === 0);
}

print('# a coalescible removed whose root the store no longer holds toasts at once');
{
    const store = makeStore();
    const proxy = makeProxy(':1.3', '0.13.0', {deferred: true, features: KIND_FEATURES});
    const {client, notifier} = await appeared(proxy, {store});
    const fake = makeScheduler();
    client._schedule = fake.schedule;
    proxy.pendingLists.shift()([[]], null);
    await flush();
    proxy._emit('DevicesChanged', devicesChanged(2, 'removed', 'drm:card1-DP-1',
        [['drm:card1-DP-1', 'DELL U2720Q']], {notable: ['b', true]}));
    check('one toast at once, rootInfo null',
        notifier.deviceChangeCalls.length === 1
        && notifier.deviceChangeCalls[0][0] === 'removed'
        && notifier.deviceChangeCalls[0][2] === null);
    check('nothing scheduled', fake.records.length === 0);

    // A stored display with too little identity is not held either (D-16).
    store.devices = [displayEntry('drm:card1-DP-2', {pnp: ''})];
    proxy._emit('DevicesChanged', devicesChanged(3, 'removed', 'drm:card1-DP-2',
        [['drm:card1-DP-2', 'DELL U2720Q']], {notable: ['b', true]}));
    check('a null identity key toasts at once',
        notifier.deviceChangeCalls.length === 2 && fake.records.length === 0);
    proxy.pendingLists.splice(0).forEach(cb => cb([[]], null));
    await flush();
}

print('# a non-notable display removed schedules nothing');
{
    const store = makeStore();
    const proxy = makeProxy(':1.3', '0.13.0', {deferred: true, features: KIND_FEATURES});
    const {client, notifier} = await appeared(proxy, {store});
    const fake = makeScheduler();
    client._schedule = fake.schedule;
    proxy.pendingLists.shift()([[displayTuple('drm:card1-DP-1')]], null);
    await flush();
    proxy._emit('DevicesChanged', devicesChanged(2, 'removed', 'drm:card1-DP-1',
        [['drm:card1-DP-1', 'DELL U2720Q']], {notable: ['b', false]}));
    check('no timer and no toast',
        fake.records.length === 0 && notifier.deviceChangeCalls.length === 0);
    proxy.pendingLists.splice(0).forEach(cb => cb([[]], null));
    await flush();
}

print('# onEntriesRemoved still runs at once for a held removed (design 8.1)');
{
    const store = makeStore();
    const proxy = makeProxy(':1.3', '0.13.0', {deferred: true, features: KIND_FEATURES});
    const {client, notifier} = await appeared(proxy, {store});
    const fake = makeScheduler();
    client._schedule = fake.schedule;
    proxy.pendingLists.shift()([[displayTuple('drm:card1-DP-1')]], null);
    await flush();
    proxy._emit('DevicesChanged', devicesChanged(2, 'removed', 'drm:card1-DP-1',
        [['drm:card1-DP-1', 'DELL U2720Q']], {notable: ['b', true]}));
    check('the toast is held', fake.live.length === 1
        && notifier.deviceChangeCalls.length === 0);
    check('onEntriesRemoved ran with the member ids',
        JSON.stringify(notifier.removedCalls) === JSON.stringify([['drm:card1-DP-1']]));
    proxy.pendingLists.splice(0).forEach(cb => cb([[]], null));
    await flush();
}

print('# the Features gate covers device-change toasts (D-02, WR-03)');
{
    // Features empty, as after a transient Features failure: the popover
    // hides every monitor, so no toast may name one.
    const store = makeStore();
    const proxy = makeProxy(':1.3', '0.13.0', {deferred: true});
    const {client, notifier} = await appeared(proxy, {store});
    const fake = makeScheduler();
    client._schedule = fake.schedule;
    proxy.pendingLists.shift()([[displayTuple('drm:card1-DP-1')]], null);
    await flush();
    proxy._emit('DevicesChanged', devicesChanged(2, 'removed', 'drm:card1-DP-1',
        [['drm:card1-DP-1', 'DELL U2720Q']], {notable: ['b', true]}));
    proxy.pendingLists.shift()([[]], null);
    await flush();
    check('a gated display removed neither toasts nor holds',
        notifier.deviceChangeCalls.length === 0 && fake.records.length === 0);
    check('its notifications are still dropped (design 8.1)',
        notifier.removedCalls.length === 1);
    proxy._emit('DevicesChanged', devicesChanged(3, 'added', 'drm:card1-DP-3',
        [['drm:card1-DP-3', 'DELL U2720Q']], {notable: ['b', true]}));
    proxy.pendingLists.shift()([[displayTuple('drm:card1-DP-3')]], null);
    await flush();
    fake.fire();
    check('a gated display added never toasts',
        notifier.deviceChangeCalls.length === 0 && fake.records.length === 0);

    // USB roots are never gated.
    proxy._emit('DevicesChanged', devicesChanged(4, 'added', 'usb:3-1',
        [['usb:3-1', 'Disk']], {notable: ['b', true]}));
    proxy.pendingLists.shift()([[['usb:3-1', 'usb_device', 'connected', 'Disk', '', '', {}]]],
        null);
    await flush();
    check('a USB added still toasts', notifier.deviceChangeCalls.length === 1);
}

print('# the Features gate covers verdict toasts (D-02, WR-03)');
{
    const store = makeStore();
    const proxy = makeProxy(':1.3', '0.13.0', {features: ['thunderbolt']});
    const {notifier} = await appeared(proxy, {store});
    const epr = {family: v('s', 'cable_trust'), code: v('s', 'epr_contradiction'),
        severity: v('s', 'warning')};
    proxy._emit('VerdictChanged', ['typec:port0-cable', 'cable_trust', 'raised', epr]);
    await flush();
    check('a cable_trust verdict without verdict:cable_trust raises nothing',
        notifier.verdictCalls.length === 0);
    check('the store still applies it', store.callsOf('applyVerdict').length === 1);
    proxy._emit('VerdictChanged', ['typec:port0-cable', 'cable_trust', 'cleared', {}]);
    await flush();
    check('a cleared always reaches the notifier', notifier.verdictCalls.length === 1
        && notifier.verdictCalls[0][2] === 'cleared');
    proxy._emit('VerdictChanged', ['usb:1', 'data_rate', 'raised',
        {family: v('s', 'data_rate'), severity: v('s', 'warning')}]);
    await flush();
    check('an ungated family still raises', notifier.verdictCalls.length === 2);

    const store2 = makeStore();
    const proxy2 = makeProxy(':1.4', '0.13.0', {features: ['verdict:cable_trust']});
    const {notifier: notifier2} = await appeared(proxy2, {store: store2});
    proxy2._emit('VerdictChanged', ['typec:port0-cable', 'cable_trust', 'raised', epr]);
    await flush();
    check('with verdict:cable_trust listed it raises',
        notifier2.verdictCalls.length === 1);
}

print('# an over_current fault takes the single verdict path (FLT-01)');
{
    const fault = () => ({
        family:   v('s', 'fault'),
        code:     v('s', 'over_current'),
        severity: v('s', 'warning'),
        culprit:  v('s', 'unknown'),
        facts:    v('a{sv}', {over_current_count: v('u', 2)}),
    });

    const store = makeStore();
    const proxy = makeProxy(':1.3', '0.13.0', {features: ['thunderbolt']});
    const {notifier} = await appeared(proxy, {store});
    proxy._emit('VerdictChanged', ['usb:2-1.1', 'fault', 'raised', fault()]);
    await flush();
    check('an over_current fault without verdict:fault raises nothing',
        notifier.verdictCalls.length === 0);
    check('the store still applies it', store.callsOf('applyVerdict').length === 1);

    const store2 = makeStore();
    const proxy2 = makeProxy(':1.4', '0.13.0', {features: ['verdict:fault']});
    const {notifier: notifier2} = await appeared(proxy2, {store: store2});
    proxy2._emit('VerdictChanged', ['usb:2-1.1', 'fault', 'raised', fault()]);
    await flush();
    check('with verdict:fault listed exactly one notifier call arrives',
        notifier2.verdictCalls.length === 1);
    const [nid, nfam, nchange, nverdict] = notifier2.verdictCalls[0] ?? [];
    check('it carries id, family and change',
        nid === 'usb:2-1.1' && nfam === 'fault' && nchange === 'raised');
    check('it carries the over_current code and the unpacked count',
        nverdict?.code === 'over_current' && nverdict?.severity === 'warning'
        && nverdict?.facts?.over_current_count === 2);
}

print('# dbus-client.js structure: the old event path is gone');
{
    const src = readSource('usbee@bitcreed.us/src/dbus-client.js');
    check('dbus-client.js source is readable', src.length > 0);
    check('defines no kindOf helper', !/function\s+kindOf\b/.test(src));
    // Plan 07-02: the renumber hold is the one timeout of this file, and it
    // is registered with the SignalRegistry so disable() releases it.
    check('exactly one GLib.timeout_add( in the source',
        src.split('GLib.timeout_add(').length - 1 === 1);
    const schedStart = src.indexOf('    _schedule(ms, fn) {');
    const schedEnd = schedStart < 0 ? -1 : src.indexOf('\n    }\n', schedStart);
    const schedBody = schedStart < 0 || schedEnd < 0 ? '' : src.slice(schedStart, schedEnd);
    check('the timeout sits inside _schedule(ms, fn)',
        schedBody.includes('GLib.timeout_add('));
    check('_schedule registers it through this._registry.addTimeout(',
        schedBody.includes('this._registry.addTimeout('));
    for (const name of ['DeviceAdded', 'DeviceRemoved', 'DeviceChanged',
        'CapabilityDegraded', 'CapabilityRestored', 'DataRateDegraded',
        'DataRateRestored']) {
        check(`no connectSignal('${name}')`, !src.includes(`connectSignal('${name}'`));
    }
    // Built from two pieces, so this file never holds the literal.
    const appearanceHook = 'onDaemon' + 'Appeared';
    check('no call to the notifier appearance hook', !src.includes(appearanceHook));
    check("connectSignal('VerdictChanged' is present",
        src.includes("connectSignal('VerdictChanged'"));
    check("connectSignal('DevicesChanged' is present",
        src.includes("connectSignal('DevicesChanged'"));
}

print('# _applyVersionGate — one write path for the out-of-date state');
{
    // Too old: store parks in OUT_OF_DATE carrying the reported version, the
    // device list is cleared, and 'daemon-too-old' fires exactly once. The
    // signal stays parameterless — the version travels through the store,
    // which is what the pill and the popover both read (260821-ke2).
    const store = makeStore();
    const client = newClient(store);
    client._proxy = makeProxy(':1.2', '0.9.9');
    let tooOld = 0;
    client.connect('daemon-too-old', () => tooOld++);

    const passed = client._applyVersionGate();
    check('too-old version fails the gate', passed === false);
    check('store parks in OUT_OF_DATE', store.daemonState === DaemonState.OUT_OF_DATE);
    check('store records the reported version', store.daemonVersion === '0.9.9');
    check('derived daemonRunning stays false', store.daemonRunning === false);
    check('clears the device list', store.calls.some(c => c[0] === 'setDevices' && c[1] === 0));
    check("emits 'daemon-too-old' once", tooOld === 1);
}

{
    // A 0.12.x daemon serves only the previous interface generation; it is
    // below the Devices6 floor and parks in OUT_OF_DATE like any old daemon.
    const store = makeStore();
    const client = newClient(store);
    client._proxy = makeProxy(':1.2', '0.12.1');
    let tooOld = 0;
    client.connect('daemon-too-old', () => tooOld++);

    const passed = client._applyVersionGate();
    check('a 0.12.1 daemon fails the gate', passed === false);
    check('a 0.12.1 daemon parks in OUT_OF_DATE',
        store.daemonState === DaemonState.OUT_OF_DATE);
    check('a 0.12.1 daemon records its version', store.daemonVersion === '0.12.1');
    check('a 0.12.1 daemon clears the device list',
        store.calls.some(c => c[0] === 'setDevices' && c[1] === 0));
    check("a 0.12.1 daemon emits 'daemon-too-old' once", tooOld === 1);
}

{
    // Unreadable Version (the F1 false-positive shape): fail closed, and
    // record an EMPTY version so the UI can honestly say "detected unknown"
    // instead of printing "undefined" at the user.
    const store = makeStore();
    const client = newClient(store);
    client._proxy = makeProxy(':1.2'); // no Version property at all
    let tooOld = 0;
    client.connect('daemon-too-old', () => tooOld++);

    check('undefined version fails the gate', client._applyVersionGate() === false);
    check('undefined version parks in OUT_OF_DATE',
        store.daemonState === DaemonState.OUT_OF_DATE);
    check('undefined version is recorded as empty (not "undefined")',
        store.daemonVersion === '');
    check("undefined version emits 'daemon-too-old'", tooOld === 1);
}

{
    // New enough: the gate is a pure predicate — no store mutation, no signal.
    const store = makeStore();
    const client = newClient(store);
    client._proxy = makeProxy(':1.2', '0.13.0');
    let tooOld = 0;
    client.connect('daemon-too-old', () => tooOld++);

    check('new-enough version passes the gate', client._applyVersionGate() === true);
    check('passing gate does not mutate the store', store.calls.length === 0);
    check('passing gate stays in STOPPED (caller marks running)',
        store.daemonState === DaemonState.STOPPED);
    check("passing gate emits no 'daemon-too-old'", tooOld === 0);
}

print('# the daemon-is-NEWER path (quick task 260905-b0s D-7)');
{
    // The unreadable-Version gate fires an async introspection probe.
    // It must stay strictly additive: the synchronous contract asserted
    // above (fail closed to OUT_OF_DATE, record '', emit once) is unchanged,
    // and a proxy with no live connection — every test double, and any
    // future teardown ordering — must not throw.
    const store = makeStore();
    const client = newClient(store);
    client._proxy = makeProxy(':1.2'); // no Version, no get_connection

    let threw = false;
    try { client._applyVersionGate(); } catch (_e) { threw = true; }
    check('probe on a connection-less proxy does not throw', threw === false);
    check('probe leaves the synchronous OUT_OF_DATE verdict in place',
        store.daemonState === DaemonState.OUT_OF_DATE);
    check('probe did not write TOO_NEW without evidence',
        !store.calls.some(c => c[0] === 'setDaemonTooNew'));

    // No probe at all when the daemon DID report a version — that is an
    // honest "your daemon is old", not an interface mismatch.
    const store2 = makeStore();
    const client2 = newClient(store2);
    client2._proxy = makeProxy(':1.2', '0.9.9');
    client2._applyVersionGate();
    check('a readable-but-old version still parks in OUT_OF_DATE',
        store2.daemonState === DaemonState.OUT_OF_DATE);
    check('a readable-but-old version records itself',
        store2.daemonVersion === '0.9.9');

    // Structural: no synchronous D-Bus call in this file (D-15).
    check('dbus-client.js makes no synchronous D-Bus call',
        !readSource('usbee@bitcreed.us/src/dbus-client.js').includes('call_sync('));
}

// A client whose daemon has no readable Version, with the Introspect call it
// makes parked in conn.calls[0].
async function probedClient() {
    const conn = makeConnection();
    const proxy = makeProxy(':1.2');
    proxy.get_connection = () => conn;
    return {conn, proxy, ...await appeared(proxy)};
}
const introspectReply = xml => new GLib.Variant('(s)', [xml]);
const DEVICES_7 = '<node><interface name="org.usbeehive.Devices7"/></node>';

print('# the Introspect reply refines OUT_OF_DATE and nothing else');
{
    const t = await probedClient();
    check('the synchronous answer is OUT_OF_DATE',
        t.store.daemonState === DaemonState.OUT_OF_DATE);
    check('one Introspect call', t.conn.calls.length === 1
        && t.conn.calls[0].method === 'Introspect');
    let repaints = 0;
    t.client.connect('daemon-too-old', () => repaints++);
    t.conn.reply(0, introspectReply(DEVICES_7));
    check('a newer generation gives TOO_NEW', t.store.daemonState === DaemonState.TOO_NEW);
    check('and asks for one repaint', repaints === 1);
}
{
    const t = await probedClient();
    t.conn.reply(0, introspectReply(
        `<node><interface name="org.usbeehive.Devices${IFACE_GENERATION}"/></node>`));
    check('the current generation stays OUT_OF_DATE',
        t.store.daemonState === DaemonState.OUT_OF_DATE);
}
{
    const t = await probedClient();
    t.conn.reply(0, new Error('no reply'));
    check('a failed call stays OUT_OF_DATE', t.store.daemonState === DaemonState.OUT_OF_DATE);
}
{
    const t = await probedClient();
    t.proxy.gNameOwner = null;
    t.client._onProxyOwnerChanged();
    t.conn.reply(0, introspectReply(DEVICES_7));
    check('a reply after the daemon vanished leaves STOPPED',
        t.store.daemonState === DaemonState.STOPPED
        && t.store.callsOf('setDaemonTooNew').length === 0);
}
{
    const t = await probedClient();
    t.proxy.gNameOwner = null;
    t.client._onProxyOwnerChanged();
    t.store.setDaemonOutOfDate('0.12.1');
    t.conn.reply(0, introspectReply(DEVICES_7));
    check('nor does it describe the outdated daemon that followed',
        t.store.daemonState === DaemonState.OUT_OF_DATE);
}

print('# a daemon that exits while the first proxy is built');
// A client whose proxy constructions the test finishes one by one.
function constructingClient() {
    const store = makeStore();
    const reg = makeRegistry();
    const client = new DBusClient(reg, store, makeNotifier());
    const pending = [];
    client._constructProxy = cb => pending.push(cb);
    return {client, store, reg, pending};
}
{
    const t = constructingClient();
    const proxy = makeProxy(null);
    t.client._onAppeared();
    t.pending[0](proxy, null);
    await flush();
    check('the state stays STOPPED', t.store.daemonState === DaemonState.STOPPED);
    check('nobody is told the daemon is out of date',
        t.store.callsOf('setDaemonOutOfDate').length === 0);
    check('the owner handler is wired', proxy.connected.includes('notify::g-name-owner'));
    check('both signals are subscribed', proxy.subscribedSignals.length === 2);
    check('nothing is asked of a daemon that is gone', proxy.listCalls === 0);

    proxy.gNameOwner = ':1.9';
    proxy.Version = '0.13.0';
    t.client._onProxyOwnerChanged();
    await flush();
    check('its successor is picked up', t.store.daemonState === DaemonState.RUNNING
        && proxy.listCalls === 1);
}
{
    const t = constructingClient();
    t.client._onAppeared();
    t.client._onVanished();
    t.client._onAppeared();
    check('a second appearance during the construction builds no second proxy',
        t.pending.length === 1);
    t.pending[0](null, new Error('construction failed'));
    check('after an error the skipped appearance is made up for', t.pending.length === 2);
    t.pending[1]?.(makeProxy(':1.2', '0.13.0'), null);
    await flush();
    check('and that one runs', t.store.daemonState === DaemonState.RUNNING);
}
{
    const t = constructingClient();
    t.client._onAppeared();
    t.client._onVanished();
    t.client._onAppeared();
    t.pending[0](null, new Error('construction failed'));
    t.pending[1]?.(null, new Error('construction failed again'));
    check('the second construction fails too: no third one', t.pending.length === 2);
}
{
    const t = constructingClient();
    t.client._onAppeared();
    t.client._onVanished();
    t.client._onAppeared();
    t.client._onVanished();
    t.pending[0](null, new Error('construction failed'));
    check('the daemon left again before the error: no second construction',
        t.pending.length === 1);
}
{
    const t = constructingClient();
    t.client._onAppeared();
    t.client._onVanished();
    t.client._onAppeared();
    t.client.stop();
    t.pending[0](null, new Error('construction failed'));
    check('stop() before the error: no second construction', t.pending.length === 1);
}
{
    const t = constructingClient();
    t.client._onAppeared();
    t.pending[0](null, new Error('construction failed'));
    check('an error with no skipped appearance builds nothing', t.pending.length === 1);
    t.client._onAppeared();
    check('until the next appearance', t.pending.length === 2);
}
{
    const t = constructingClient();
    const proxy = makeProxy(':1.2', '0.13.0');
    t.client._onAppeared();
    t.client.stop();
    t.pending[0](proxy, null);
    await flush();
    check('stop() before the callback: nothing is connected or subscribed',
        proxy.connected.length === 0 && proxy.subscribedSignals.length === 0
        && t.reg.proxySignals.length === 0);
    check('and no proxy is kept', t.client._proxy === null && t.store.calls.length === 0);
}

print('# Devices6 interface declaration');
{
    const src = readSource('usbee@bitcreed.us/src/dbus-client.js');
    check('declares the VerdictChanged signal',
        src.includes('<signal name="VerdictChanged">'));
    check('declares the DevicesChanged signal',
        src.includes('<signal name="DevicesChanged">'));
    check('declares the GetDevice method', src.includes('<method name="GetDevice">'));
    check('declares ListDevices returning a(ssssssa{sv})',
        /<method name="ListDevices">\s*<arg type="a\(ssssssa\{sv\}\)"/.test(src));
    check(`the interface name is org.usbeehive.Devices${IFACE_GENERATION}`,
        src.includes(`INTERFACE_NAME = 'org.usbeehive.Devices${IFACE_GENERATION}'`));
    const previous = `org.usbeehive.Devices${IFACE_GENERATION - 1}`;
    check('the previous interface generation is named nowhere in the source',
        !src.includes(previous));
}

print('# out-of-date daemon that exits — returns to STOPPED (the ke2 regression)');
{
    // Before 260821-ke2 the _onVanished guard read !daemonRunning, which is
    // ALREADY false in the out-of-date state — so the store stayed parked in
    // OUT_OF_DATE forever and the pill kept claiming the daemon was out of
    // date with nothing on the bus.
    const store = makeStore();
    const notifier = makeNotifier();
    const client = newClient(store, notifier);
    client._proxy = makeProxy(':1.2', '0.9.9');
    client._applyVersionGate();
    store.calls.length = 0;
    let lost = 0;
    client.connect('lost', () => lost++);

    client._onVanished();
    check('OUT_OF_DATE → STOPPED on vanish', store.daemonState === DaemonState.STOPPED);
    check('clears the device list on vanish',
        store.calls.some(c => c[0] === 'setDevices' && c[1] === 0));
    check('notifies (onDaemonVanished)', notifier.vanished === 1);
    check("emits 'lost'", lost === 1);

    client._onVanished(); // bus-watch vanish + notify::g-name-owner both fire
    check('idempotent from STOPPED: lost not re-emitted', lost === 1);
    check('idempotent from STOPPED: notifier not re-fired', notifier.vanished === 1);
}

print('# a failed ListDevices concludes the wait instead of stranding it');
{
    // Quick task 260915-ung D-02. Without the hand-off the store sits in
    // awaitingFirstSnapshot forever and both surfaces read "Loading…"
    // indefinitely — a worse lie than the "Nothing connected" the loading
    // state was added to replace.
    const store = makeStore();
    const client = newClient(store);
    client._proxy = makeProxy(':1.8');
    client._proxy.ListDevicesRemote = cb => cb(null, new Error('ListDevices exploded'));
    store.setDaemonRunning(true);
    store.calls.length = 0;
    check('precondition: the store is awaiting a first snapshot',
        store.awaitingFirstSnapshot === true);

    await client._snapshotImmediate();

    check('the failure concludes the awaiting state',
        store.calls.some(c => c[0] === 'noteSnapshotFailed'));
    check('the surfaces leave the loading state',
        store.awaitingFirstSnapshot === false);
    // The "keep prior store state, let the next signal retry" contract: a
    // failed call must never fabricate a device list.
    check('a failed snapshot never calls setDevices',
        !store.calls.some(c => c[0] === 'setDevices'));
}

print('# the daemon reads RUNNING before any snapshot — the flash root cause');
{
    // setDaemonRunning(true) lands one line before the deliberately un-awaited
    // _snapshotImmediate(), so there is always a window where the store is
    // RUNNING with an empty device list. Pinning the ordering means a future
    // reordering cannot silently reintroduce the "0 devices" flash.
    const store = makeStore();
    const client = newClient(store);
    client._proxy = makeProxy(':1.42', '0.13.0');

    client._onProxyOwnerAcquired();
    check('the store is RUNNING but still awaiting its first snapshot',
        store.daemonState === DaemonState.RUNNING
        && store.awaitingFirstSnapshot === true);

    // The caller does not await _snapshotImmediate(); drain the microtask
    // queue so its setDevices lands before we inspect the recorded order.
    for (let i = 0; i < 5; i++)
        await Promise.resolve();

    const runIdx = store.calls.findIndex(
        c => c[0] === 'setDaemonRunning' && c[1] === true);
    const devIdx = store.calls.findIndex(c => c[0] === 'setDevices');
    check('setDaemonRunning(true) is recorded', runIdx >= 0);
    check('the snapshot is recorded only after it', devIdx > runIdx);
    check('the snapshot clears the awaiting state',
        store.awaitingFirstSnapshot === false);
}

// A Gio.DBusConnection double for the owner-acquired Version read. call()
// parks each request; reply(i, res) answers it, an Error making
// call_finish throw as the real one does.
function makeConnection() {
    return {
        calls: [],
        call(name, path, iface, method, params, _replyType, _flags, _timeout,
            _cancellable, cb) {
            this.calls.push({name, path, iface, method, params, cb});
        },
        call_finish(res) {
            // A GLib.Error is not an instanceof Error in gjs.
            if (res instanceof Error || res instanceof GLib.Error) throw res;
            return res;
        },
        reply(i, res) { this.calls[i].cb(this, res); },
    };
}

const verdictArgs = id => [id, 'data_rate', 'raised',
    {family: v('s', 'data_rate'), severity: v('s', 'warning')}];

print('# an out-of-date daemon replaced by an upgraded one recovers (CR-01)');
{
    const store = makeStore();
    const proxy = makeProxy(':1.2', '0.12.1');
    const {client, notifier} = await appeared(proxy, {store});
    check('the 0.12.1 daemon parks in OUT_OF_DATE',
        store.daemonState === DaemonState.OUT_OF_DATE);
    check('the owner handler is wired although the gate failed',
        proxy.connected.includes('notify::g-name-owner'));
    check('both signals are subscribed although the gate failed',
        JSON.stringify(proxy.subscribedSignals.slice().sort())
            === JSON.stringify(['DevicesChanged', 'VerdictChanged']));
    check('a rejected daemon is never snapshotted', proxy.listCalls === 0);

    store.calls.length = 0;
    proxy._emit('VerdictChanged', verdictArgs('usb:1'));
    proxy._emit('DevicesChanged', devicesChanged(3, 'added', 'usb:1',
        [['usb:1', 'Disk']], {notable: ['b', true]}));
    await flush();
    check("a rejected daemon's VerdictChanged is dropped",
        store.callsOf('applyVerdict').length === 0 && notifier.verdictCalls.length === 0);
    check("a rejected daemon's DevicesChanged is dropped",
        proxy.listCalls === 0 && notifier.deviceChangeCalls.length === 0);

    // The user upgrades and restarts the daemon: the old owner leaves, the
    // new one arrives, and both the watch and the owner notify fire.
    let ready = 0;
    client.connect('ready', () => ready++);
    proxy.gNameOwner = null;
    client._onProxyOwnerChanged();
    check('the old daemon exiting returns to STOPPED',
        store.daemonState === DaemonState.STOPPED);
    proxy.Version = '0.13.0';
    proxy.gNameOwner = ':1.9';
    client._onAppeared();
    client._onProxyOwnerChanged();
    await flush();
    check('the upgraded daemon is RUNNING', store.daemonState === DaemonState.RUNNING);
    check('the coincident pair emits one ready', ready === 1);
    check('the coincident pair takes one snapshot', proxy.listCalls === 1);

    proxy._emit('DevicesChanged', devicesChanged(2, 'changed', 'usb:1',
        [['usb:1', 'Disk']], {notable: ['b', false]}));
    await flush();
    check('DevicesChanged now refetches', proxy.listCalls === 2);
    proxy._emit('VerdictChanged', verdictArgs('usb:1'));
    check('VerdictChanged now applies', store.callsOf('applyVerdict').length === 1);
}

print('# a restart into a too-old daemon is gated again (CR-01)');
{
    const proxy = makeProxy(':1.3', '0.13.0');
    const {client, store} = await appeared(proxy);
    let tooOld = 0;
    client.connect('daemon-too-old', () => tooOld++);
    proxy.gNameOwner = null;
    client._onProxyOwnerChanged();
    proxy.Version = '0.12.1';
    proxy.gNameOwner = ':1.4';
    client._onAppeared();
    client._onProxyOwnerChanged();
    await flush();
    check('the downgraded daemon parks in OUT_OF_DATE',
        store.daemonState === DaemonState.OUT_OF_DATE);
    check('with its version recorded', store.daemonVersion === '0.12.1');
    check("'daemon-too-old' fires once for the coincident pair", tooOld === 1);
    check('the downgraded daemon is never snapshotted', proxy.listCalls === 1);
}

// Index of the Properties.Get call sent to `owner` for property `name`, or -1.
function readIndex(conn, owner, name) {
    return conn.calls.findIndex(c => c.name === owner
        && c.params?.deepUnpack()?.[1] === name);
}

const asReply = list => new GLib.Variant('(v)', [new GLib.Variant('as', list)]);
const sReply = s => new GLib.Variant('(v)', [new GLib.Variant('s', s)]);

print('# the owner-acquired gate reads Version from the new owner (CR-01)');
{
    const store = makeStore();
    const proxy = makeProxy(':1.3', '0.13.0');
    const {client} = await appeared(proxy, {store});
    const conn = makeConnection();
    proxy.get_connection = () => conn;

    proxy.gNameOwner = null;
    client._onProxyOwnerChanged();
    proxy.Version = '0.12.1';   // a stale cached value the read must not use
    proxy.gNameOwner = ':1.5';
    client._onAppeared();
    client._onProxyOwnerChanged();
    check('one Properties.Get for the coincident pair', conn.calls.length === 1);
    const c = conn.calls[0];
    check('the read goes to the new owner for Devices6.Version',
        c?.name === ':1.5' && c?.iface === 'org.freedesktop.DBus.Properties'
        && c?.method === 'Get'
        && JSON.stringify(c?.params?.deepUnpack()) === JSON.stringify(
            [`org.usbeehive.Devices${IFACE_GENERATION}`, 'Version']));
    check('not RUNNING before the reply', store.daemonState === DaemonState.STOPPED);
    conn.reply(readIndex(conn, ':1.5', 'Version'), sReply('0.13.2'));
    await flush();
    // The passing Version read is followed by the Features read (Plan 06-01).
    const f15 = readIndex(conn, ':1.5', 'Features');
    check('a passing Version read is followed by a Features read', f15 >= 0);
    conn.reply(f15, asReply([]));
    await flush();
    check('the read version decides, not the cached one',
        store.daemonState === DaemonState.RUNNING);

    // A reply about an owner that has already left is dropped, and its
    // successor gets a read of its own.
    proxy.gNameOwner = null;
    client._onProxyOwnerChanged();
    proxy.gNameOwner = ':1.6';
    client._onProxyOwnerChanged();
    proxy.gNameOwner = null;
    client._onProxyOwnerChanged();
    proxy.gNameOwner = ':1.7';
    client._onProxyOwnerChanged();
    check('a new owner gets its own read',
        readIndex(conn, ':1.6', 'Version') >= 0 && readIndex(conn, ':1.7', 'Version') >= 0);
    store.calls.length = 0;
    conn.reply(readIndex(conn, ':1.6', 'Version'),
        new Error('GDBus.Error:org.freedesktop.DBus.Error.NameHasNoOwner'));
    await flush();
    check('the failed read of a departed owner changes nothing',
        store.daemonState === DaemonState.STOPPED && store.calls.length === 0);
    conn.reply(readIndex(conn, ':1.7', 'Version'), sReply('0.13.0'));
    await flush();
    conn.reply(readIndex(conn, ':1.7', 'Features'), asReply(['battery']));
    await flush();
    check('the live owner is gated on its own read',
        store.daemonState === DaemonState.RUNNING);
}

print('# removed entries take their notifications with them (CR-02)');
{
    const store = makeStore();
    const proxy = makeProxy(':1.3', '0.13.0');
    const {notifier} = await appeared(proxy, {store});
    proxy._emit('DevicesChanged', devicesChanged(4, 'removed', 'usb:5',
        [['usb:5', 'Phone'], ['usb:5.1', 'Phone storage']],
        {notable: ['b', true], reason: ['s', 'hotplug']}));
    await flush();
    check('a notable removal dismisses every member',
        JSON.stringify(notifier.removedCalls) === JSON.stringify([['usb:5', 'usb:5.1']]));

    // Non-notable (a hardwired root, resume) and malformed members alike:
    // the verdicts still left with the entries.
    proxy._emit('DevicesChanged', devicesChanged(5, 'removed', 'usb:6',
        [['usb:6', 'Hub'], 'junk', [42, 'x'], ['usb:6.1', 7]],
        {notable: ['b', false]}));
    await flush();
    check('a non-notable removal dismisses too, string ids only',
        JSON.stringify(notifier.removedCalls[1]) === JSON.stringify(['usb:6', 'usb:6.1']));
    check('the non-notable removal still toasts nothing',
        notifier.deviceChangeCalls.length === 1);

    for (const kind of ['added', 'changed', 'reconnected']) {
        proxy._emit('DevicesChanged', devicesChanged(9, kind, 'usb:7',
            [['usb:7', 'Disk']], {notable: ['b', true]}));
    }
    await flush();
    check('only removed dismisses', notifier.removedCalls.length === 2);
}

print('# every applied snapshot reconciles the notifications (CR-02)');
{
    const store = makeStore();
    const port = ['typec:port0', 'typec_port', 'empty', 'Left port', '', '', {}];
    const proxy = makeProxy(':1.3', '0.13.0', {entries: [port]});
    const {client, notifier} = await appeared(proxy, {store});
    check('the appearance snapshot reaches the notifier',
        notifier.snapshotCalls.length === 1);
    check('with the store as it stands after setDevices',
        notifier.snapshotCalls[0] === store.devices
        && store.devices[0]?.id === 'typec:port0');

    // A failed or stale snapshot is no evidence: nothing is reconciled.
    proxy.ListDevicesRemote = cb => cb(null, new Error('ListDevices exploded'));
    await client._snapshotImmediate();
    check('a failed snapshot does not reconcile', notifier.snapshotCalls.length === 1);
}

print('# a failed refetch gives its generation back (WR-01)');
{
    const store = makeStore();
    const proxy = makeProxy(':1.3', '0.13.0', {deferred: true});
    const {client} = await appeared(proxy, {store});
    proxy.pendingLists.shift()([[]], null); // the appearance snapshot
    await flush();
    client._heldGeneration = 2;

    proxy._emit('DevicesChanged', devicesChanged(3, 'added', 'usb:7',
        [['usb:7', 'Keyboard']], {notable: ['b', false]}));
    check('generation 3 claims a refetch', proxy.pendingLists.length === 1
        && client._heldGeneration === 3);
    proxy.pendingLists.shift()(null, new Error('ListDevices exploded'));
    await flush();
    check('the failed refetch rolls the held generation back',
        client._heldGeneration === 2);

    proxy._emit('DevicesChanged', devicesChanged(3, 'added', 'usb:8',
        [['usb:8', 'Mouse']], {notable: ['b', false]}));
    check('the next event of the same generation retries',
        proxy.pendingLists.length === 1);
    proxy.pendingLists.shift()([[['usb:7', 'usb_device', 'connected', 'Keyboard', '', '', {}]]], null);
    await flush();
    check('the retry lands and keeps its generation',
        client._heldGeneration === 3 && store.devices.length === 1);

    // A newer claim made while the failing call was in flight is not undone.
    proxy._emit('DevicesChanged', devicesChanged(4, 'changed', 'usb:7',
        [['usb:7', 'Keyboard']], {notable: ['b', false]}));
    proxy._emit('DevicesChanged', devicesChanged(5, 'changed', 'usb:7',
        [['usb:7', 'Keyboard']], {notable: ['b', false]}));
    proxy.pendingLists.shift()(null, new Error('ListDevices exploded'));
    await flush();
    check('a failure under a newer claim leaves the newer generation',
        client._heldGeneration === 5);
    proxy.pendingLists.shift()([[]], null);
    await flush();
}

print('# Features gate (CHG-01)');
{
    // a. First construction reads the cached Features, before anything renders.
    const port = ['typec:port0', 'typec_port', 'empty', 'Left port', '', '', {}];
    const proxy = makeProxy(':1.3', '0.13.0',
        {entries: [port], features: ['battery', 'typec', 42, '']});
    const {client, store} = await appeared(proxy);
    check('a listed battery feature answers hasFeature', store.hasFeature('battery'));
    check('non-strings and empty names are dropped', store.features.size === 2);
    const names = store.calls.map(c => c[0]);
    const featIdx = names.indexOf('setFeatures');
    check('setFeatures lands before setDaemonRunning(true)',
        featIdx >= 0 && featIdx < names.indexOf('setDaemonRunning'));
    check('setFeatures lands before the first setDevices',
        featIdx < names.indexOf('setDevices'));

    // c. A vanish clears it, before the lifecycle write that repaints.
    store.calls.length = 0;
    proxy.gNameOwner = null;
    client._onProxyOwnerChanged();
    check('a vanish empties the feature set', store.features.size === 0
        && !store.hasFeature('battery'));
    const after = store.calls.map(c => c[0]);
    check('setFeatures precedes setDaemonRunning(false)',
        after.indexOf('setFeatures') >= 0
        && after.indexOf('setFeatures') < after.indexOf('setDaemonRunning'));
}
{
    // b. Absent or wrongly typed Features: RUNNING, empty, nothing thrown.
    for (const [label, features] of [['absent', undefined], ['a string', 'battery'],
        ['an object', {}], ['null', null]]) {
        let threw = false;
        let store;
        try {
            ({store} = await appeared(makeProxy(':1.3', '0.13.0', {features})));
        } catch (_e) {
            threw = true;
        }
        check(`Features ${label}: RUNNING with an empty set, nothing thrown`,
            !threw && store?.daemonState === DaemonState.RUNNING
            && store?.features.size === 0);
    }
}
{
    // d. The owner path reads Features from the owner that passed the gate.
    const store = makeStore();
    const proxy = makeProxy(':1.3', '0.13.0', {features: ['stale-cache']});
    const {client} = await appeared(proxy, {store});
    const conn = makeConnection();
    proxy.get_connection = () => conn;
    const restartTo = owner => {
        proxy.gNameOwner = null;
        client._onProxyOwnerChanged();
        proxy.gNameOwner = owner;
        client._onAppeared();
        client._onProxyOwnerChanged();
    };

    restartTo(':1.20');
    conn.reply(readIndex(conn, ':1.20', 'Version'), sReply('0.13.0'));
    await flush();
    check('exactly one further Get goes to the same owner naming Features',
        conn.calls.length === 2 && readIndex(conn, ':1.20', 'Features') === 1);
    check('still STOPPED before the Features reply',
        store.daemonState === DaemonState.STOPPED);
    conn.reply(1, asReply(['battery']));
    await flush();
    check('the Features reply gives RUNNING with battery',
        store.daemonState === DaemonState.RUNNING && store.hasFeature('battery')
        && !store.hasFeature('stale-cache'));
    check('one snapshot for the owner', proxy.listCalls === 2);

    restartTo(':1.21');
    conn.reply(readIndex(conn, ':1.21', 'Version'), sReply('0.13.0'));
    await flush();
    conn.reply(readIndex(conn, ':1.21', 'Features'),
        new Error('GDBus.Error:org.freedesktop.DBus.Error.UnknownProperty'));
    await flush();
    check('a failed Features read gives RUNNING with an empty set',
        store.daemonState === DaemonState.RUNNING && store.features.size === 0);

    restartTo(':1.22');
    conn.reply(readIndex(conn, ':1.22', 'Version'), sReply('0.13.0'));
    await flush();
    proxy.gNameOwner = null;
    client._onProxyOwnerChanged();
    store.calls.length = 0;
    conn.reply(readIndex(conn, ':1.22', 'Features'), asReply(['battery']));
    await flush();
    check("a departed owner's Features reply is dropped",
        store.daemonState === DaemonState.STOPPED && store.calls.length === 0
        && store.features.size === 0);

    // e. A Version below the floor issues no Features read.
    const before = conn.calls.length;
    proxy.gNameOwner = ':1.23';
    client._onProxyOwnerChanged();
    conn.reply(readIndex(conn, ':1.23', 'Version'), sReply('0.12.1'));
    await flush();
    check('a rejected Version issues no Features read',
        conn.calls.length === before + 1 && readIndex(conn, ':1.23', 'Features') === -1
        && store.daemonState === DaemonState.OUT_OF_DATE);
}

print('# a transient Features failure is re-read on popover open (WR-04)');
{
    const store = makeStore();
    const proxy = makeProxy(':1.3', '0.13.0', {features: ['battery']});
    const {client} = await appeared(proxy, {store});
    const conn = makeConnection();
    proxy.get_connection = () => conn;
    const restartTo = owner => {
        proxy.gNameOwner = null;
        client._onProxyOwnerChanged();
        proxy.gNameOwner = owner;
        client._onProxyOwnerChanged();
    };
    let applied = 0;
    const onApplied = () => applied++;

    // UnknownProperty is the daemon's answer: no re-read.
    restartTo(':1.30');
    conn.reply(readIndex(conn, ':1.30', 'Version'), sReply('0.13.0'));
    await flush();
    conn.reply(readIndex(conn, ':1.30', 'Features'),
        new Error('GDBus.Error:org.freedesktop.DBus.Error.UnknownProperty'));
    await flush();
    let before = conn.calls.length;
    client.refreshFeatures(onApplied);
    check('UnknownProperty: refreshFeatures issues no read', conn.calls.length === before);

    // The same answer as a mapped GLib.Error, the shape GDBus really gives.
    restartTo(':1.29');
    conn.reply(readIndex(conn, ':1.29', 'Version'), sReply('0.13.0'));
    await flush();
    conn.reply(readIndex(conn, ':1.29', 'Features'), new GLib.Error(Gio.DBusError,
        Gio.DBusError.UNKNOWN_PROPERTY, 'No such property “Features”'));
    await flush();
    before = conn.calls.length;
    client.refreshFeatures(onApplied);
    check('a mapped UNKNOWN_PROPERTY GLib.Error: no re-read', conn.calls.length === before);

    // A timeout is an accident: RUNNING empty, then one re-read on open.
    restartTo(':1.31');
    conn.reply(readIndex(conn, ':1.31', 'Version'), sReply('0.13.0'));
    await flush();
    conn.reply(readIndex(conn, ':1.31', 'Features'),
        new Error('GDBus.Error:org.freedesktop.DBus.Error.Timeout: timed out'));
    await flush();
    check('a timed-out Features read still gives RUNNING with an empty set',
        store.daemonState === DaemonState.RUNNING && store.features.size === 0);
    before = conn.calls.length;
    client.refreshFeatures(onApplied);
    client.refreshFeatures(onApplied);
    check('refreshFeatures reads Features once from the running owner',
        conn.calls.length === before + 1
        && conn.calls[before].name === ':1.31'
        && conn.calls[before].params.deepUnpack()[1] === 'Features');

    // The re-read fails transiently again: the next open tries again.
    conn.reply(before, new Error('GDBus.Error:org.freedesktop.DBus.Error.NoReply'));
    await flush();
    check('a failing re-read stores nothing', store.callsOf('applyFeatures').length === 0
        && applied === 0);
    before = conn.calls.length;
    client.refreshFeatures(onApplied);
    check('a failing re-read flags the next open', conn.calls.length === before + 1);

    // The re-read succeeds: applied, announced, callback run, flag cleared.
    conn.reply(before, asReply(['battery']));
    await flush();
    check('a successful re-read applies the set with a changed emission',
        store.hasFeature('battery') && store.callsOf('applyFeatures').length === 1);
    check('the onApplied callback runs once', applied === 1);
    before = conn.calls.length;
    client.refreshFeatures(onApplied);
    check('a successful re-read clears the flag', conn.calls.length === before);

    // A re-read whose owner left is dropped.
    restartTo(':1.32');
    conn.reply(readIndex(conn, ':1.32', 'Version'), sReply('0.13.0'));
    await flush();
    conn.reply(readIndex(conn, ':1.32', 'Features'), new Error('timed out'));
    await flush();
    before = conn.calls.length;
    client.refreshFeatures(onApplied);
    const pending = before;
    proxy.gNameOwner = null;
    client._onProxyOwnerChanged();
    store.calls.length = 0;
    conn.reply(pending, asReply(['battery']));
    await flush();
    check("a departed owner's re-read is dropped",
        store.calls.length === 0 && applied === 1);
    client.refreshFeatures(onApplied);
    check('a vanish clears the flag', conn.calls.length === pending + 1);
}

print('# featureSet normalizes the Features list');
{
    for (const [label, raw] of [['null', null], ['undefined', undefined],
        ['a string', 'battery'], ['an object', {battery: true}]]) {
        const set = featureSet(raw);
        check(`${label} gives an empty Set`, set instanceof Set && set.size === 0);
    }
    const mixed = featureSet(['battery', 7, '', null, 'drm', {}]);
    check('non-strings and empty strings are dropped',
        mixed.size === 2 && mixed.has('battery') && mixed.has('drm'));
    const wire = featureSet(new GLib.Variant('as', ['battery', 'drm']).recursiveUnpack());
    check('an unpacked as gives exactly its members',
        wire.size === 2 && wire.has('battery') && wire.has('drm'));
}

print('# refreshEntries (CHG-01 freshness)');
{
    const {client, store, notifier} = await appeared(makeProxy(':1.3', '0.13.0'));
    const proxy = client._proxy;
    check('the client is RUNNING', store.daemonRunning === true);

    client.refreshEntries(['typec:port0', 42, 'typec:port1']);
    check('one GetDevice per string id',
        JSON.stringify(proxy.getDeviceCalls.map(([id]) => id))
            === JSON.stringify(['typec:port0', 'typec:port1']));

    const before = proxy.getDeviceCalls.length;
    client.refreshEntries('typec:port0');
    client.refreshEntries(null);
    client.refreshEntries(undefined);
    check('a non-array argument issues nothing', proxy.getDeviceCalls.length === before);

    // A reply replaces that entry in the store.
    const entry = ['typec:port0', 'typec_port', 'empty', 'Left port', '', '', {}];
    store.calls.length = 0;
    proxy.getDeviceCalls[0][1]([entry], null);
    check('a GetDevice reply records replaceDevice',
        store.callsOf('replaceDevice').length === 1
        && store.callsOf('replaceDevice')[0][1] === entry);
    check('the refresh never notifies', notifier.verdictCalls.length === 0);

    // Not RUNNING: nothing is asked.
    proxy.gNameOwner = null;
    client._onProxyOwnerChanged();
    const parked = proxy.getDeviceCalls.length;
    client.refreshEntries(['typec:port0']);
    check('after a vanish a call issues nothing',
        store.daemonRunning === false && proxy.getDeviceCalls.length === parked);
}

print('# both XML copies declare the Features property');
{
    const element = '<property name="Features" type="as" access="read">';
    const src = readSource('usbee@bitcreed.us/src/dbus-client.js');
    const literal = src.split('const IFACE_XML = `')[1]?.split('`;')[0] ?? '';
    check('IFACE_XML declares Features', literal.includes(element));
    check('dbus-iface.xml declares Features',
        readSource('usbee@bitcreed.us/dbus-iface.xml').includes(element));
}

// --- Summary ----------------------------------------------------------------
print('');
if (failures === 0)
    print('ALL TESTS PASSED');
else
    print(`${failures} ASSERTION(S) FAILED`);

System.exit(failures === 0 ? 0 : 1);
