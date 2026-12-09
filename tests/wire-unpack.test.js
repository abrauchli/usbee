// SPDX-License-Identifier: GPL-3.0-or-later
// tests/wire-unpack.test.js
//
// Coverage for the single Devices6 unpack boundary, src/wire-unpack.js
// (usbeehive DBUS-V6-CONSUMER-SPEC.md section 5). The first section builds a
// real GLib.Variant of the ListDevices reply type, deepUnpack()s it exactly
// as makeProxyWrapper does before handing it to a ListDevicesRemote
// callback, and drives it through the real DBusClient snapshot path into a
// store double that maps entries through the real unpackDeviceEntry. What
// reaches the store must be plain JS, with no GLib.Variant left inside.
//
// Runtime — plain GJS, NOT node:test. wire-unpack.js has no imports and
// dbus-client.js imports only gi:// modules plus daemon-status.js, so both
// load under bare gjs.
//
// Run from the repo root:
//     gjs -m tests/wire-unpack.test.js
// Exit status is non-zero if any assertion fails.

import System from 'system';
import GLib from 'gi://GLib';

import {DBusClient} from '../usbee@bitcreed.us/src/dbus-client.js';
import {DaemonState} from '../usbee@bitcreed.us/src/daemon-status.js';
import {flattenSections, hasWarningVerdict, unpackDeviceEntry, unpackDict,
    verdictOf} from '../usbee@bitcreed.us/src/wire-unpack.js';

let failures = 0;
function check(name, cond) {
    if (cond) {
        print(`  ok   - ${name}`);
    } else {
        failures++;
        print(`  FAIL - ${name}`);
    }
}

// Read a repo-relative source file as text, for the structural guards.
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

const v = (type, value) => new GLib.Variant(type, value);

// --- Real wire, real client -------------------------------------------------

print('# Real Devices6 wire through the real DBusClient into the unpack boundary');
{
    const wire = v('(a(ssssssa{sv}))', [[
        ['typec:port0', 'typec_port', 'empty', 'Port 0', '', 'usb-port-symbolic', {}],
        ['usb:1-2', 'usb_device', 'connected', 'Keyboard', 'Logitech',
            'input-keyboard-symbolic', {
                identity: v('a{sv}', {
                    vendor:       v('s', 'Logitech'),
                    vendor_id:    v('q', 0x046d),
                    device_class: v('s', 'keyboard'),
                }),
                link: v('a{sv}', {
                    speed_mbps: v('u', 480),
                }),
                verdicts: v('aa{sv}', [{
                    family: v('s', 'data_rate'),
                    facts:  v('a{sv}', {
                        negotiated_mbps: v('u', 480),
                        capable_mbps:    v('u', 5000),
                    }),
                }]),
            }],
        ['usb:1-1', 'hub', 'connected', 'USB hub', '', 'usb-hub-symbolic', {
            topology: v('a{sv}', {hub_ports_total: v('u', 4)}),
            trust:    v('a{sv}', {flags: v('aa{sv}', [])}),
        }],
    ]]);
    // Exactly what makeProxyWrapper hands a ListDevicesRemote callback.
    const result = wire.deepUnpack();
    const [entries] = result;
    check('deepUnpack leaves the section values boxed (the premise)',
        entries[1][6].identity instanceof GLib.Variant);

    const store = {
        daemonState: DaemonState.RUNNING,
        devices: [],
        setDevices(raw) {
            this.devices = (raw || []).map(unpackDeviceEntry);
        },
        noteSnapshotFailed() {},
    };
    const registry = {
        addSignal() {},
        addProxySignal() {},
        addBusWatch() {},
        addTimeout() { return () => {}; },
    };
    const notifier = {onDaemonAppeared() {}, onDaemonVanished() {}, onDevicesSnapshot() {}};
    const client = new DBusClient(registry, store, notifier);
    client._proxy = {
        gNameOwner: ':1.42',
        Version: '0.13.0',
        ListDevicesRemote(cb) { cb(result, null); },
        connectSignal() { return 1; },
    };
    await client._snapshotImmediate();

    const devices = store.devices;
    check('three devices reach the store', devices.length === 3);
    check('every core field is a string',
        devices.every(d => ['id', 'category', 'status', 'headline', 'subtitle', 'icon']
            .every(k => typeof d[k] === 'string')));
    check('no GLib.Variant survives anywhere in a stored device',
        !devices.some(containsVariant));

    const kbd = devices.find(d => d.id === 'usb:1-2');
    const hub = devices.find(d => d.id === 'usb:1-1');
    const port = devices.find(d => d.id === 'typec:port0');
    check('link.speed_mbps is the number 480',
        kbd?.sections?.link?.speed_mbps === 480);
    check('identity.vendor_id is a number',
        typeof kbd?.sections?.identity?.vendor_id === 'number');
    check("verdictOf(device, 'data_rate').facts.capable_mbps is a number",
        typeof verdictOf(kbd, 'data_rate')?.facts?.capable_mbps === 'number');
    check('an empty trust.flags unpacks to an array of length 0',
        Array.isArray(hub?.sections?.trust?.flags)
        && hub.sections.trust.flags.length === 0);
    check('topology.hub_ports_total is the number 4',
        hub?.sections?.topology?.hub_ports_total === 4);
    check("the empty port's status is 'empty'", port?.status === 'empty');
    check('the empty port has an empty sections object',
        port !== undefined && Object.keys(port.sections).length === 0);
}

// --- Unit cases -------------------------------------------------------------

print('# unpackDict');
{
    let threw = false;
    let a, b, c;
    try {
        a = unpackDict(null);
        b = unpackDict(undefined);
        c = unpackDict(42);
    } catch (_e) {
        threw = true;
    }
    check('null, undefined and a number do not throw', !threw);
    check('unpackDict(null) is {}', a && Object.keys(a).length === 0);
    check('unpackDict(undefined) is {}', b && Object.keys(b).length === 0);
    check('unpackDict(42) is {}', c && Object.keys(c).length === 0);

    const plain = {s: 'x', n: 7, f: false, arr: [1], nul: null};
    const out = unpackDict(plain);
    check('plain values pass through unchanged',
        out.s === 'x' && out.n === 7 && out.f === false
        && out.arr === plain.arr && out.nul === null);
    check('returns a new object', out !== plain);

    const boxed = unpackDict({speed: v('u', 10000), on: v('b', false)});
    check('boxed values are unpacked once to plain JS',
        boxed.speed === 10000 && boxed.on === false);
}

print('# unpackDeviceEntry');
{
    const d = unpackDeviceEntry(['id', 'cat', 'st', 'h', 's', 'i', undefined]);
    check('an undefined sections slot yields sections {}',
        d.sections !== null && typeof d.sections === 'object'
        && Object.keys(d.sections).length === 0);
    check('the six core fields come from positions 0-5',
        d.id === 'id' && d.category === 'cat' && d.status === 'st'
        && d.headline === 'h' && d.subtitle === 's' && d.icon === 'i');
    const extra = unpackDeviceEntry(['a', 'b', 'c', 'd', 'e', 'f', {}, 'ignored']);
    check('no field is read beyond position 6',
        !Object.values(extra).includes('ignored'));
}

print('# verdictOf');
{
    check('undefined for a device without sections',
        verdictOf({id: 'x'}, 'data_rate') === undefined);
    check('undefined for an undefined device',
        verdictOf(undefined, 'data_rate') === undefined);
    check('undefined when verdicts is not an array',
        verdictOf({sections: {verdicts: {family: 'data_rate'}}}, 'data_rate') === undefined);
    check('undefined for a null element',
        verdictOf({sections: {verdicts: [null]}}, 'data_rate') === undefined);
    const hit = {family: 'charging', severity: 'warning'};
    check('the matching element is returned',
        verdictOf({sections: {verdicts: [null, {family: 'data_rate'}, hit]}},
            'charging') === hit);
    check('undefined for a family that is not present',
        verdictOf({sections: {verdicts: [hit]}}, 'data_rate') === undefined);
}

print('# hasWarningVerdict');
{
    const dev = severity => ({sections: {verdicts: [{family: 'charging', severity}]}});
    check("true for severity 'warning'", hasWarningVerdict(dev('warning')) === true);
    check("false for 'notice'", hasWarningVerdict(dev('notice')) === false);
    check("false for 'info'", hasWarningVerdict(dev('info')) === false);
    check('false for an unknown token', hasWarningVerdict(dev('critical')) === false);
    check('false for a missing severity',
        hasWarningVerdict({sections: {verdicts: [{family: 'charging'}]}}) === false);
    check('false without sections', hasWarningVerdict({}) === false);
    check('false with a null element',
        hasWarningVerdict({sections: {verdicts: [null]}}) === false);

    // The skip family (quick task 261209-l9k): an ignored device's data_rate
    // warning is not an issue, but its other warnings still are.
    const rate = {sections: {verdicts: [{family: 'data_rate', severity: 'warning'}]}};
    const both = {sections: {verdicts: [{family: 'data_rate', severity: 'warning'},
        {family: 'charging', severity: 'warning'}]}};
    const fault = {sections: {verdicts: [{family: 'data_rate', severity: 'warning'},
        {family: 'fault', severity: 'warning'}]}};
    check("skipping 'data_rate' ignores a data_rate warning",
        hasWarningVerdict(rate, 'data_rate') === false);
    check("skipping 'data_rate' still sees a charging warning",
        hasWarningVerdict(both, 'data_rate') === true);
    check("skipping 'data_rate' still sees a fault warning",
        hasWarningVerdict(fault, 'data_rate') === true);
    check('no skip family keeps the old behavior', hasWarningVerdict(rate) === true);
    check('a null skip family skips nothing', hasWarningVerdict(rate, null) === true);
    check("an empty skip family skips nothing", hasWarningVerdict(rate, '') === true);
    check('a non-string skip family skips nothing', hasWarningVerdict(rate, 5) === true);
}

print('# flattenSections');
{
    const pairs = flattenSections({
        identity: {vendor: 'Logitech', product: undefined, vendor_id: 0x046d},
        verdicts: [{family: 'data_rate'}],
        sources:  {identity: 'sysfs'},
        weird:    'not an object',
        list:     [1, 2],
        nothing:  null,
        link:     {speed_mbps: 480},
    });
    const keys = pairs.map(([k]) => k);
    check('keys are shaped like identity.vendor', keys.includes('identity.vendor'));
    check('insertion order is kept',
        JSON.stringify(keys) === JSON.stringify(
            ['identity.vendor', 'identity.vendor_id', 'link.speed_mbps']));
    check('verdicts is left out', !keys.some(k => k.startsWith('verdicts.')));
    check('sources is left out', !keys.some(k => k.startsWith('sources.')));
    check('undefined values are skipped', !keys.includes('identity.product'));
    check('non-object section values are skipped',
        !keys.some(k => k.startsWith('weird.') || k.startsWith('list.')
            || k.startsWith('nothing.')));
    check('values are carried', pairs[0][1] === 'Logitech');
    check('null and undefined sections yield []',
        flattenSections(null).length === 0 && flattenSections(undefined).length === 0);
}

// --- Structural -------------------------------------------------------------

print('# Structural guards');
{
    const unpack = readSource('usbee@bitcreed.us/src/wire-unpack.js');
    check('wire-unpack.js source is readable', unpack.length > 0);
    check('wire-unpack.js has no import statement', !/^import\s/m.test(unpack));

    const store = readSource('usbee@bitcreed.us/src/device-store.js');
    check("device-store.js imports unpackDeviceEntry from './wire-unpack.js'",
        /import\s*\{[^}]*\bunpackDeviceEntry\b[^}]*\}\s*from\s*'\.\/wire-unpack\.js'/
            .test(store));
    check('device-store.js defines no local unpackDeviceEntry',
        !/function\s+unpackDeviceEntry\b/.test(store));
}

// --- Summary ----------------------------------------------------------------
print('');
if (failures === 0)
    print('ALL TESTS PASSED');
else
    print(`${failures} ASSERTION(S) FAILED`);

System.exit(failures === 0 ? 0 : 1);
