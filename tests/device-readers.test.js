// SPDX-License-Identifier: GPL-3.0-or-later
// tests/device-readers.test.js
//
// Unit tests for the Devices6 readers that decide what the tile and the
// device rows show: deriveChargingTier (src/tile-policy.js), the token
// decisions behind the tile's Tier 0 and Tier 1, and iconForDevice
// (src/device-icon.js). Both modules load under bare gjs: tile-policy.js
// imports only the zero-import wire-unpack.js, charging-policy.js and
// rate-ignores.js, and
// device-icon.js imports only gi://Gio. device-store.js, which maps the tier
// tokens to gettext strings, imports gnome-shell's extension resource and is
// guarded at source level in tests/forward-compat.test.js and
// tests/charging-policy.test.js instead.
//
// Devices are built inline in the shape src/wire-unpack.js leaves them: six
// core strings plus a plain-JS `sections` object (usbeehive
// DBUS-V6-CONSUMER-SPEC.md section 5).
//
// Runtime — plain GJS, NOT node:test.
//
// Run from the repo root:
//     gjs -m tests/device-readers.test.js
// Exit status is non-zero if any assertion fails.

import System from 'system';
import Gio from 'gi://Gio';

import {deriveChargingTier} from '../usbee@bitcreed.us/src/tile-policy.js';
import {iconForDevice, initIcons} from '../usbee@bitcreed.us/src/device-icon.js';

let failures = 0;
function check(name, cond) {
    if (cond) {
        print(`  ok   - ${name}`);
    } else {
        failures++;
        print(`  FAIL - ${name}`);
    }
}

function doesNotThrow(fn) {
    try {
        fn();
        return true;
    } catch (e) {
        print(`    threw: ${e}`);
        return false;
    }
}

// A Devices6-shaped device: the six core strings plus `sections`.
function dev(id, category, status, sections = {}, extra = {}) {
    return {
        id, category, status,
        headline: extra.headline ?? id,
        subtitle: '',
        icon: extra.icon ?? '',
        sections,
    };
}

function port(n, status, power, extraSections = {}) {
    return dev(`typec:port${n}`, 'typec_port', status, {
        typec: {port_number: n},
        ...(power === undefined ? {} : {power}),
        ...extraSections,
    });
}

const verdict = (family, code, severity) => ({family, code, severity});

// --- Tier 0: charging issue -------------------------------------------------

print('# charging warning gives charging_issue');
{
    const p = port(0, 'charging', {role: 'sink', requested_mw: 30000, contract_mw: 30000},
        {verdicts: [verdict('charging', 'cable_limit', 'warning')]});
    const t = deriveChargingTier([p]);
    check('tier is charging_issue', t?.tier === 'charging_issue');
    check('watts is requested_mw / 1000', t?.watts === 30);

    const both = port(1, 'charging', {requested_mw: 15000, sourcing_mw: 45000},
        {verdicts: [verdict('charging', 'charger_limit', 'warning')]});
    check('watts takes the larger present value',
        deriveChargingTier([both])?.watts === 45);

    const srcOnly = port(2, 'sourcing', {sourcing_mw: 7500},
        {verdicts: [verdict('charging', 'x', 'warning')]});
    check('watts reads sourcing_mw when only it is present',
        deriveChargingTier([srcOnly])?.watts === 7.5);

    const none = port(3, 'connected', undefined,
        {verdicts: [verdict('charging', 'no_pd', 'warning')]});
    const tn = deriveChargingTier([none]);
    check('no power keys gives watts null, not 0',
        tn?.tier === 'charging_issue' && tn.watts === null);

    const zero = port(4, 'charging', {requested_mw: 0},
        {verdicts: [verdict('charging', 'x', 'warning')]});
    check('a present 0 stays 0', deriveChargingTier([zero])?.watts === 0);

    const onDevice = dev('usb:1-1', 'usb_device', 'connected',
        {verdicts: [verdict('charging', 'x', 'warning')]});
    check('a charging warning on any device counts',
        deriveChargingTier([onDevice])?.tier === 'charging_issue');

    const notice = port(5, 'charging', {role: 'sink', requested_mw: 20000},
        {verdicts: [verdict('charging', 'device_limit', 'notice')]});
    check('a charging notice is no Tier 0',
        deriveChargingTier([notice])?.tier === 'power');

    const slow = dev('usb:2-1', 'usb_device', 'connected',
        {verdicts: [verdict('data_rate', 'degraded', 'warning')]});
    check('charging outranks a slow link',
        deriveChargingTier([slow, p])?.tier === 'charging_issue');

    const stringMw = port(6, 'charging', {requested_mw: '30000'},
        {verdicts: [verdict('charging', 'x', 'warning')]});
    check('a non-number wattage is unknown',
        deriveChargingTier([stringMw])?.watts === null);
}

// --- Tier 0: slow link ------------------------------------------------------

print('# data_rate warning gives slow_link');
{
    const slow = dev('usb:2-1', 'usb_device', 'connected',
        {verdicts: [verdict('data_rate', 'degraded', 'warning')]});
    const t = deriveChargingTier([slow]);
    check('tier is slow_link', t?.tier === 'slow_link');
    check('slow_link carries the device', t?.device === slow);

    const below = dev('usb:2-2', 'usb_device', 'connected',
        {verdicts: [verdict('data_rate', 'below_capability', 'notice')]});
    const info = dev('usb:2-3', 'usb_device', 'connected',
        {verdicts: [verdict('data_rate', 'at_capability', 'info')]});
    const hub = dev('usb:3', 'hub', 'connected',
        {verdicts: [verdict('hub_power', 'over_budget', 'notice')]});
    check('data_rate notice gives no Tier 0', deriveChargingTier([below]) === null);
    check('data_rate info gives no Tier 0', deriveChargingTier([info]) === null);
    check('hub_power over_budget notice gives no Tier 0',
        deriveChargingTier([hub]) === null);

    const second = dev('usb:2-4', 'usb_device', 'connected',
        {verdicts: [verdict('data_rate', 'degraded', 'warning')]});
    check('the first slow device in list order wins',
        deriveChargingTier([slow, second])?.device === slow);
    check('slow link outranks an active port',
        deriveChargingTier([port(0, 'charging', {role: 'sink', requested_mw: 60000}), slow])
            ?.tier === 'slow_link');
}

// --- Tier 0: an ignored device (quick task 261209-l9k) ----------------------

// DeviceStore.tileText marks the entries the user ignores with a synthetic
// `dataRateIgnored: true` (src/rate-ignores.js markDataRateIgnored).
print("# an ignored device's data_rate warning gives no Tier 0");
{
    const slow = dev('usb:2-1', 'usb_device', 'connected',
        {verdicts: [verdict('data_rate', 'degraded', 'warning')]});
    const ignored = {...slow, dataRateIgnored: true};
    check('an ignored degraded device gives no tier',
        deriveChargingTier([ignored]) === null);

    const other = dev('usb:2-2', 'usb_device', 'connected',
        {verdicts: [verdict('data_rate', 'degraded', 'warning')]});
    const t = deriveChargingTier([ignored, other]);
    check('an unmarked degraded device beside it still gives slow_link',
        t?.tier === 'slow_link' && t.device === other);

    check('ignored degraded plus an active charging port gives power',
        deriveChargingTier([ignored, port(0, 'charging', {role: 'sink', requested_mw: 60000})])
            ?.tier === 'power');
    check("a string 'true' marker is no ignore",
        deriveChargingTier([{...slow, dataRateIgnored: 'true'}])?.tier === 'slow_link');
}

// --- Tier 1: power ----------------------------------------------------------

print('# active typec_port gives power');
{
    const sink = port(0, 'charging', {role: 'sink', requested_mw: 45000, sourcing_mw: 0});
    const t = deriveChargingTier([sink]);
    check('tier is power', t?.tier === 'power');
    check('sink direction', t?.direction === 'sink');
    check('sink reads requested_mw', t?.watts === 45);
    check('power carries the device', t?.device === sink);

    const source = port(1, 'sourcing', {role: 'source', requested_mw: 99000, sourcing_mw: 15000});
    const ts = deriveChargingTier([source]);
    check('source direction', ts?.direction === 'source');
    check('source reads sourcing_mw', ts?.watts === 15);

    const dual = port(2, 'charging', {role: 'dual_role', requested_mw: 5000, sourcing_mw: 9000});
    const td = deriveChargingTier([dual]);
    check('an unknown role gives direction null', td?.direction === null);
    check('an unknown role takes the larger present value', td?.watts === 9);

    const noRole = port(3, 'sourcing', {sourcing_mw: 4000});
    const tr = deriveChargingTier([noRole]);
    check('an absent role gives direction null', tr?.direction === null);
    check('an absent role reads the one present value', tr?.watts === 4);

    const noPower = port(4, 'charging', undefined);
    const tp = deriveChargingTier([noPower]);
    check('no power section gives watts null',
        tp?.tier === 'power' && tp.watts === null && tp.direction === null);

    const sinkNoMw = port(5, 'charging', {role: 'sink', sourcing_mw: 9000});
    check('a sink without requested_mw has watts null',
        deriveChargingTier([sinkNoMw])?.watts === null);

    const connected = port(6, 'connected', {role: 'sink', requested_mw: 1000});
    const empty = port(7, 'empty', undefined);
    check('connected and empty ports give no Tier 1',
        deriveChargingTier([connected, empty]) === null);

    const wrongCat = dev('usb:1-1', 'usb_device', 'charging',
        {power: {role: 'sink', requested_mw: 1000}});
    check('only typec_port entries count', deriveChargingTier([wrongCat]) === null);
}

print('# sinkLimited');
{
    const limited = port(0, 'charging', {role: 'sink', requested_mw: 15000, contract_mw: 60000});
    check('contract_mw above requested_mw on a sink is limited',
        deriveChargingTier([limited])?.sinkLimited === true);
    const equal = port(0, 'charging', {role: 'sink', requested_mw: 60000, contract_mw: 60000});
    check('equal values are not limited',
        deriveChargingTier([equal])?.sinkLimited === false);
    const noContract = port(0, 'charging', {role: 'sink', requested_mw: 15000});
    check('an absent contract_mw is not limited',
        deriveChargingTier([noContract])?.sinkLimited === false);
    const noRequested = port(0, 'charging', {role: 'sink', contract_mw: 60000});
    check('an absent requested_mw is not limited',
        deriveChargingTier([noRequested])?.sinkLimited === false);
    const source = port(0, 'sourcing', {role: 'source', sourcing_mw: 15000,
        requested_mw: 1000, contract_mw: 60000});
    check('a source is never limited',
        deriveChargingTier([source])?.sinkLimited === false);
    const unknownRole = port(0, 'charging', {requested_mw: 15000, contract_mw: 60000});
    check('an unknown direction is never limited',
        deriveChargingTier([unknownRole])?.sinkLimited === false);
}

print('# ranking');
{
    const a = port(2, 'charging', {role: 'sink', requested_mw: 15000});
    const b = port(1, 'charging', {role: 'sink', requested_mw: 45000});
    check('higher watts wins', deriveChargingTier([a, b])?.device === b);

    const c = port(3, 'charging', {role: 'sink', requested_mw: 20000});
    const d = port(1, 'charging', {role: 'sink', requested_mw: 20000});
    check('equal watts: lower port_number wins', deriveChargingTier([c, d])?.device === d);

    const nullW = port(0, 'charging', {role: 'sink'});
    const small = port(5, 'charging', {role: 'sink', requested_mw: 500});
    check('null watts ranks last', deriveChargingTier([nullW, small])?.device === small);

    const noNum = dev('typec:portX', 'typec_port', 'charging',
        {power: {role: 'sink', requested_mw: 20000}});
    const withNum = port(9, 'charging', {role: 'sink', requested_mw: 20000});
    check('absent port_number ranks last',
        deriveChargingTier([noNum, withNum])?.device === withNum);
}

// --- Phase 6: battery states (CHG-02) ---------------------------------------

// The golden battery_charge_paused rig: a charging sink requesting 7 W of a
// 140 W contract.
const PAUSED_POWER = Object.freeze({role: 'sink', requested_mw: 7000, contract_mw: 140000});

function batteryPort(n, code, severity = 'info', extraSections = {}) {
    return port(n, 'charging', {...PAUSED_POWER},
        {verdicts: [verdict('charging', code, severity)], ...extraSections});
}

const CALM = [
    ['battery_full', 'info'], ['charge_limit_reached', 'info'],
    ['charge_paused', 'info'], ['firmware_charge_limit', 'info'],
    ['charging_on_hold', 'notice'], ['not_charging', 'info'],
];

print('# a calm battery code gives the battery tier, not a low wattage');
{
    for (const [code, severity] of CALM) {
        const p = batteryPort(0, code, severity);
        const t = deriveChargingTier([p]);
        check(`${code} (${severity}) gives tier battery`, t?.tier === 'battery');
        check(`${code} carries its code`, t?.code === code);
        check(`${code} carries the port`, t?.device === p);
    }
}

print('# warnings outrank a calm battery code');
{
    const calm = batteryPort(0, 'charge_paused');
    const cable = port(1, 'charging', {role: 'sink', requested_mw: 30000},
        {verdicts: [verdict('charging', 'cable_limit', 'warning')]});
    const t = deriveChargingTier([calm, cable]);
    check('a cable_limit warning gives charging_issue', t?.tier === 'charging_issue');
    check('charging_issue carries code cable_limit', t?.code === 'cable_limit');

    const slow = dev('usb:2-1', 'usb_device', 'connected',
        {verdicts: [verdict('data_rate', 'degraded', 'warning')]});
    check('a data_rate warning gives slow_link over a calm code',
        deriveChargingTier([calm, slow])?.tier === 'slow_link');

    const noCode = port(2, 'charging', {requested_mw: 1000},
        {verdicts: [{family: 'charging', severity: 'warning'}]});
    check('a charging warning without a code carries code null',
        deriveChargingTier([noCode])?.code === null);
}

print('# battery tier port ordering');
{
    const p3 = batteryPort(3, 'charge_paused');
    const p1 = batteryPort(1, 'battery_full');
    check('the lower port_number wins', deriveChargingTier([p3, p1])?.device === p1);

    const noNum = dev('typec:portX', 'typec_port', 'charging', {
        power: {...PAUSED_POWER},
        verdicts: [verdict('charging', 'charge_paused', 'info')],
    });
    check('an absent port_number sorts last',
        deriveChargingTier([noNum, p3])?.device === p3);

    const onDevice = dev('usb:1-1', 'usb_device', 'connected',
        {verdicts: [verdict('charging', 'charge_paused', 'info')]});
    check('a calm code on a usb_device gives no battery tier',
        deriveChargingTier([onDevice]) === null);
}

print('# non-calm notices give no battery tier');
{
    for (const code of ['device_limit', 'charger_held_back']) {
        const t = deriveChargingTier([batteryPort(0, code, 'notice')]);
        check(`${code} at notice gives the power tier`, t?.tier === 'power');
    }
}

print('# on_battery_with_charger (CHG-03, CHG-04)');
{
    const p = port(0, 'charging', {role: 'sink', requested_mw: 27000, contract_trusted: true},
        {verdicts: [verdict('charging', 'on_battery_with_charger', 'warning')]});
    const t = deriveChargingTier([p]);
    check('tier is on_battery', t?.tier === 'on_battery');
    check('on_battery carries the port', t?.device === p);
    check('on_battery carries no watts', t !== null && !('watts' in t));

    // WR-01: an earlier charging warning must not hide the on-battery one.
    const cable = port(1, 'charging', {role: 'sink', requested_mw: 27000},
        {verdicts: [verdict('charging', 'cable_limit', 'warning')]});
    const device = dev('usb:1-1', 'usb_device', 'connected',
        {verdicts: [verdict('charging', 'device_limit', 'warning')]});
    const later = deriveChargingTier([cable, p]);
    check('[cable_limit, on_battery] gives on_battery', later?.tier === 'on_battery');
    check('[cable_limit, on_battery] carries the on-battery port', later?.device === p);
    check('[device_limit, cable_limit, on_battery] gives on_battery',
        deriveChargingTier([device, cable, p])?.tier === 'on_battery');
    check('[cable_limit] alone still gives charging_issue',
        deriveChargingTier([cable])?.tier === 'charging_issue');
}

print('# contract trust (CHG-04)');
{
    const distrusted = port(0, 'charging', {role: 'sink', requested_mw: 27000,
        contract_mw: 65000, contract_trusted: false});
    const td = deriveChargingTier([distrusted]);
    check('a distrusted sink gives the power tier', td?.tier === 'power');
    check('a distrusted sink has watts null', td?.watts === null);
    check('a distrusted sink is not limited', td?.sinkLimited === false);

    const trusted = port(0, 'charging', {role: 'sink', requested_mw: 27000, contract_trusted: true});
    check('contract_trusted true keeps 27 W', deriveChargingTier([trusted])?.watts === 27);
    const absent = port(0, 'charging', {role: 'sink', requested_mw: 27000});
    check('an absent contract_trusted keeps 27 W', deriveChargingTier([absent])?.watts === 27);

    const issue = port(1, 'charging', {requested_mw: 27000, contract_trusted: false},
        {verdicts: [verdict('charging', 'cable_limit', 'warning')]});
    check('a distrusted charging_issue has watts null',
        deriveChargingTier([issue])?.watts === null);
}

print('# non-PD current level (CHG-05)');
{
    for (const mode of ['default', 'typec_1_5a', 'typec_3_0a']) {
        const p = port(0, 'charging', {role: 'sink'},
            {typec: {port_number: 0, power_op_mode: mode}});
        const t = deriveChargingTier([p]);
        check(`${mode} gives the power tier`, t?.tier === 'power');
        check(`${mode} gives nonPdMode ${mode}`, t?.nonPdMode === mode);
        check(`${mode} gives watts null`, t?.watts === null);
    }
    for (const [label, typec] of [
        ['usb_power_delivery', {port_number: 0, power_op_mode: 'usb_power_delivery'}],
        ['an unknown token', {port_number: 0, power_op_mode: 'typec_9a'}],
        ['an absent key', {port_number: 0}]]) {
        const p = port(0, 'charging', {role: 'sink', requested_mw: 5000}, {typec});
        check(`${label} gives nonPdMode null`, deriveChargingTier([p])?.nonPdMode === null);
    }
}

print('# invalid wire numbers are unknown (WR-02)');
{
    for (const [label, value] of [['NaN', NaN], ['-1', -1], ['Infinity', Infinity]]) {
        const p = port(0, 'charging', {role: 'sink', requested_mw: value},
            {typec: {port_number: 0, power_op_mode: 'typec_1_5a'}});
        const t = deriveChargingTier([p]);
        check(`requested_mw ${label} gives watts null`, t?.watts === null);
        check(`requested_mw ${label} keeps nonPdMode typec_1_5a`, t?.nonPdMode === 'typec_1_5a');
    }

    const negReq = port(0, 'charging', {role: 'sink', requested_mw: -5000, contract_mw: 65000});
    check('a negative requested_mw is not sinkLimited',
        deriveChargingTier([negReq])?.sinkLimited === false);

    const nanPort = port(0, 'charging', {role: 'sink', requested_mw: NaN});
    const good = port(1, 'charging', {role: 'sink', requested_mw: 45000});
    check('a NaN wattage sorts after a known one',
        deriveChargingTier([nanPort, good])?.device === good);

    const issue = port(1, 'charging', {requested_mw: NaN, sourcing_mw: -1},
        {verdicts: [verdict('charging', 'cable_limit', 'warning')]});
    check('a charging_issue with NaN and negative figures has watts null',
        deriveChargingTier([issue])?.watts === null);
}

// --- Forward compat ---------------------------------------------------------

print('# unknown tokens and missing sections fall through');
{
    const weird = [
        dev('typec:port0', 'typec_port', 'levitating', {power: {role: 'sink', requested_mw: 1}}),
        dev('x:1', 'quantum_link', 'charging', {}),
        {id: 'bare', category: 'usb_device', status: 'connected'},
        dev('typec:port1', 'typec_port', 'charging', {power: null, typec: null}),
        dev('usb:1', 'usb_device', 'connected', {verdicts: 'not-a-list'}),
        dev('usb:2', 'usb_device', 'connected', {verdicts: [null, 7,
            verdict('mystery', 'x', 'warning'), verdict('data_rate', 'x', 'catastrophic')]}),
    ];
    let result;
    check('no throw', doesNotThrow(() => { result = deriveChargingTier(weird.filter(
        d => d.id !== 'typec:port1')); }));
    check('result is null', result === null);
    check('a null power section does not throw',
        doesNotThrow(() => deriveChargingTier([weird[3]])));
    check('an empty list is null', deriveChargingTier([]) === null);
}

// --- iconForDevice ----------------------------------------------------------

print('# iconForDevice');
{
    check('a valid daemon icon wins',
        iconForDevice(dev('usb:1', 'usb_device', 'connected',
            {identity: {device_class: 'keyboard'}}, {icon: 'audio-headset-symbolic'}))
            === 'audio-headset-symbolic');
    check('an invalid daemon icon is ignored',
        iconForDevice(dev('usb:1', 'usb_device', 'connected',
            {identity: {device_class: 'keyboard'}}, {icon: '/etc/passwd'}))
            === 'input-keyboard-symbolic');
    check('a typec_port keeps the removable-media icon',
        iconForDevice(port(0, 'empty', undefined)) === 'drive-removable-media-symbolic');
    check("device_class 'keyboard' gives input-keyboard-symbolic",
        iconForDevice(dev('usb:1', 'usb_device', 'connected',
            {identity: {device_class: 'keyboard'}})) === 'input-keyboard-symbolic');
    check("device_class 'video_capture' gives camera-video-symbolic",
        iconForDevice(dev('usb:1', 'usb_device', 'connected',
            {identity: {device_class: 'video_capture'}})) === 'camera-video-symbolic');
    check('the previous CamelCase token is not recognised',
        iconForDevice(dev('usb:1', 'usb_device', 'connected',
            {identity: {device_class: 'Keyboard'}})) === 'drive-removable-media-symbolic');
    check('an unknown class token gives the default',
        iconForDevice(dev('usb:1', 'usb_device', 'connected',
            {identity: {device_class: 'telepathy'}})) === 'drive-removable-media-symbolic');
    check('an absent identity section gives the default',
        iconForDevice(dev('usb:1', 'usb_device', 'connected', {}))
            === 'drive-removable-media-symbolic');
    check('absent sections give the default',
        iconForDevice({id: 'x', category: 'usb_device', icon: ''})
            === 'drive-removable-media-symbolic');

    // The Phase 7 kinds carry no identity.device_class, and their daemon
    // icons ('video-display', 'thunderbolt') fail the symbolic regex (D-14).
    const screen = dev('drm:card0-DP-1', 'display', 'connected',
        {display: {connector: 'DP-1'}}, {icon: 'video-display', headline: 'LS34A650U'});
    const dock = dev('tb:0-1', 'thunderbolt_device', 'connected',
        {link: {tb_generation: 3}}, {icon: 'thunderbolt', headline: 'TB3 Dock'});
    const peer = dev('tb:0-3', 'thunderbolt_peer', 'connected',
        {link: {xdomain: true}}, {icon: 'thunderbolt', headline: 'Other Laptop'});
    check("a display with daemon icon 'video-display' gives video-display-symbolic",
        iconForDevice(screen) === 'video-display-symbolic');
    check("a thunderbolt_device before initIcons gives the theme name thunderbolt-symbolic",
        iconForDevice(dock) === 'thunderbolt-symbolic');
    check('a thunderbolt_peer gives computer-symbolic',
        iconForDevice(peer) === 'computer-symbolic');
    check('a symbolic daemon icon still wins over the category',
        iconForDevice(dev('drm:card0-DP-2', 'display', 'connected', {},
            {icon: 'video-joined-displays-symbolic'})) === 'video-joined-displays-symbolic');
    check('a display without any daemon icon gives video-display-symbolic',
        iconForDevice(dev('drm:card0-DP-3', 'display', 'connected', {}))
            === 'video-display-symbolic');

    const hub = dev('usb:3', 'hub', 'connected', {identity: {device_class: 'hub'}});
    check("'hub' before initIcons is the theme name",
        iconForDevice(hub) === 'network-proxy-symbolic');
    initIcons('/nonexistent/usbee');
    const gicon = iconForDevice(hub);
    check("'hub' after initIcons is a Gio icon", gicon instanceof Gio.Icon);
    check('the Gio icon points at the bundled SVG',
        gicon instanceof Gio.Icon
        && gicon.to_string().endsWith('/icons/network-proxy-symbolic.svg'));

    const bolt = iconForDevice(dock);
    check('a thunderbolt_device after initIcons is a Gio icon', bolt instanceof Gio.Icon);
    check('the bolt points at the bundled thunderbolt SVG',
        bolt instanceof Gio.Icon
        && bolt.to_string().endsWith('/icons/thunderbolt-symbolic.svg'));
    check('a display after initIcons is still the theme name',
        iconForDevice(screen) === 'video-display-symbolic');
    check('a thunderbolt_peer after initIcons is still the theme name',
        iconForDevice(peer) === 'computer-symbolic');
}

// --- Summary ----------------------------------------------------------------
print('');
if (failures === 0)
    print('ALL TESTS PASSED');
else
    print(`${failures} ASSERTION(S) FAILED`);

System.exit(failures === 0 ? 0 : 1);
