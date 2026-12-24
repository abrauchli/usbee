// SPDX-License-Identifier: GPL-3.0-or-later
// tests/charging-policy.test.js
//
// Unit tests for src/charging-policy.js, the token and number decisions
// behind the popover's battery block (Phase 6, CHG-01), the charging code
// sets, contract trust and non-PD detection (CHG-02 to CHG-05), whose PDOs a
// port lists, plus structural guards over its gettext consumers.
// charging-policy.js has zero imports and
// property-policy.js likewise, so both load under bare gjs. popover.js,
// label-table.js and device-store.js import gnome-shell's extension resource
// for gettext and cannot load here; their wiring is checked on the source.
//
// Devices are built inline in the shape src/wire-unpack.js leaves them: six
// core strings plus a plain-JS `sections` object (usbeehive
// DBUS-V6-CONSUMER-SPEC.md section 5). The battery fixture is usbeehive's
// tests/battery_scenarios.rs BAT0 payload.
//
// Runtime — plain GJS, NOT node:test.
//
// Run from the repo root:
//     gjs -m tests/charging-policy.test.js
// Exit status is non-zero if any assertion fails.

import System from 'system';
import GLib from 'gi://GLib';

import {CALM_BATTERY_CODES, KNOWN_CHARGING_CODES, NON_PD_POWER_MODES,
    batteryPortIds, batteryRowParts, chargeThresholds, nonPdPowerMode,
    pdoListOwner, token, trustedPower}
    from '../usbee@bitcreed.us/src/charging-policy.js';
import {DEDICATED_KEYS, propertyTier} from '../usbee@bitcreed.us/src/property-policy.js';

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

function readSource(relPath) {
    const [ok, raw] = GLib.file_get_contents(
        GLib.build_filenamev([GLib.get_current_dir(), relPath]));
    return ok ? new TextDecoder().decode(raw) : '';
}

// The body of the function declared by `head`, up to its closing brace at
// column 0.
function between(src, head, tail = '\n}\n') {
    const at = src.indexOf(head);
    if (at < 0) return '';
    const end = src.indexOf(tail, at);
    return end < 0 ? src.slice(at) : src.slice(at, end);
}

// A Devices6-shaped device: the six core strings plus `sections`.
function dev(id, category, status, sections = {}) {
    return {id, category, status, headline: id, subtitle: '', icon: '', sections};
}

// usbeehive tests/battery_scenarios.rs:1824-1836.
const BAT0 = Object.freeze({
    name: 'BAT0',
    status: 'not_charging',
    capacity_pct: 80,
    charge_end_threshold_pct: 80,
    charge_type: 'standard',
    ac_online: true,
});

function port(battery, {n = 0, status = 'empty'} = {}) {
    return dev(`typec:port${n}`, 'typec_port', status, {
        typec: {port_number: n},
        ...(battery === undefined ? {} : {battery}),
    });
}

// The parts of `port(battery)` with the feature on.
const parts = battery => batteryRowParts(port(battery), true);

// --- batteryRowParts --------------------------------------------------------

print('# batteryRowParts: the gate');
{
    check('a false feature flag gives null', batteryRowParts(port(BAT0), false) === null);
    check('a truthy non-true flag gives null', batteryRowParts(port(BAT0), 1) === null);
    check('a missing flag gives null', batteryRowParts(port(BAT0)) === null);
    check('a usb_device carrying a battery section gives null',
        batteryRowParts(dev('usb:1', 'usb_device', 'connected', {battery: BAT0}), true) === null);
    check('a port without a battery section gives null', parts(undefined) === null);
    check('a null battery section gives null', parts(null) === null);
    check('an array battery section gives null', parts([BAT0]) === null);
    check('a string battery section gives null', parts('BAT0') === null);
    check('a number battery section gives null', parts(80) === null);
    for (const [label, device] of [['null', null], ['undefined', undefined],
        ['42', 42], ["'x'", 'x'], ['[]', []], ['{sections: null}', {sections: null}],
        ['{category} only', {category: 'typec_port'}]]) {
        let out;
        check(`device ${label} does not throw`,
            doesNotThrow(() => { out = batteryRowParts(device, true); }));
        check(`device ${label} gives null`, out === null);
    }
}

print('# batteryRowParts: the BAT0 fixture');
{
    const p = parts(BAT0);
    check('name is BAT0', p?.name === 'BAT0');
    check('status is the raw token not_charging', p?.status === 'not_charging');
    check('capacityPct is 80', p?.capacityPct === 80);
    check('endPct is 80', p?.endPct === 80);
    check('chargeType is standard', p?.chargeType === 'standard');
    check('acOnline is true', p?.acOnline === true);
    check('startPct is null (absent)', p?.startPct === null);
    check('behaviour is null (absent)', p?.behaviour === null);
    check('exactly the eight documented fields',
        JSON.stringify(Object.keys(p ?? {}).sort()) === JSON.stringify(
            ['acOnline', 'behaviour', 'capacityPct', 'chargeType', 'endPct',
                'name', 'startPct', 'status']));
    check('empty ports carry it too (the daemon puts the section on every port)',
        batteryRowParts(port(BAT0, {status: 'empty'}), true) !== null);
}

print('# batteryRowParts: thresholds');
{
    check('start 75 with end 80 is kept',
        parts({...BAT0, charge_start_threshold_pct: 75})?.startPct === 75);
    check('start 0 (the firmware default) is dropped',
        parts({...BAT0, charge_start_threshold_pct: 0})?.startPct === null);
    check('start 85 above end 80 is dropped',
        parts({...BAT0, charge_start_threshold_pct: 85})?.startPct === null);
    check('start equal to end is dropped',
        parts({...BAT0, charge_start_threshold_pct: 80})?.startPct === null);
    const startOnly = parts({charge_start_threshold_pct: 40});
    check('start alone is kept when no end is known', startOnly?.startPct === 40
        && startOnly?.endPct === null);
    check('start 101 is dropped', parts({charge_start_threshold_pct: 101}) === null);
    check('end 0 is kept (a real reading)',
        parts({charge_end_threshold_pct: 0})?.endPct === 0);
    check('end 101 is dropped', parts({...BAT0, charge_end_threshold_pct: 101})?.endPct === null);
}

print('# batteryRowParts: numbers and booleans');
{
    for (const bad of [250, -1, 80.5, '80', NaN, Infinity, null, true, [80], {}]) {
        check(`capacity_pct ${String(bad)} is dropped`,
            parts({...BAT0, capacity_pct: bad})?.capacityPct === null);
    }
    check('capacity_pct 0 is kept', parts({...BAT0, capacity_pct: 0})?.capacityPct === 0);
    check('capacity_pct 100 is kept', parts({...BAT0, capacity_pct: 100})?.capacityPct === 100);
    check('ac_online "true" is dropped', parts({...BAT0, ac_online: 'true'})?.acOnline === null);
    check('ac_online 1 is dropped', parts({...BAT0, ac_online: 1})?.acOnline === null);
    check('ac_online false is kept as false', parts({...BAT0, ac_online: false})?.acOnline === false);
}

print('# batteryRowParts: tokens');
{
    check('status unknown is dropped', parts({...BAT0, status: 'unknown'})?.status === null);
    check('charge_behaviour unknown is dropped',
        parts({...BAT0, charge_behaviour: 'unknown'})?.behaviour === null);
    check('charge_type unknown is dropped',
        parts({...BAT0, charge_type: 'unknown'})?.chargeType === null);
    check('an unrecognized status token is kept verbatim',
        parts({...BAT0, status: 'future_mode'})?.status === 'future_mode');
    check('an unrecognized behaviour token is kept verbatim',
        parts({...BAT0, charge_behaviour: 'future_mode'})?.behaviour === 'future_mode');
    check('an unrecognized charge type is kept verbatim',
        parts({...BAT0, charge_type: 'future_mode'})?.chargeType === 'future_mode');
    check('a known behaviour token is kept',
        parts({...BAT0, charge_behaviour: 'inhibit_charge'})?.behaviour === 'inhibit_charge');
    check('an empty status is dropped', parts({...BAT0, status: ''})?.status === null);
    check('a numeric status is dropped', parts({...BAT0, status: 3})?.status === null);
    check('an empty name is dropped', parts({...BAT0, name: ''})?.name === null);
    check('a numeric name is dropped', parts({...BAT0, name: 0})?.name === null);
}

print('# batteryRowParts: nothing usable gives no row');
{
    check('an empty section gives null', parts({}) === null);
    check('a section of only invalid or unknown values gives null',
        parts({name: '', status: 'unknown', capacity_pct: 250,
            charge_end_threshold_pct: -3, charge_start_threshold_pct: 0,
            charge_behaviour: 'unknown', charge_type: 'unknown', ac_online: 'yes'}) === null);
    check('a section of only unknown keys gives null', parts({future_key: 1}) === null);
    check('a single valid key is enough', parts({ac_online: false})?.acOnline === false);
    check('any typed garbage does not throw', [
        {name: {}}, {status: []}, {capacity_pct: 10n}, {charge_type: Symbol.iterator},
        {charge_end_threshold_pct: '80'}, {ac_online: null},
    ].every(b => doesNotThrow(() => parts(b))));
}

// --- batteryPortIds ---------------------------------------------------------

print('# batteryPortIds: the entries refreshed on popover open');
{
    const devices = [
        port(BAT0, {n: 0}),
        port(undefined, {n: 1}),
        port(BAT0, {n: 2, status: 'connected'}),
        port(null, {n: 3}),
        port([BAT0], {n: 4}),
        dev('usb:1', 'usb_device', 'connected', {battery: BAT0}),
        {category: 'typec_port', sections: {battery: BAT0}},   // no id
        {id: 42, category: 'typec_port', sections: {battery: BAT0}},
        null,
        'junk',
    ];
    check('typec ports carrying a battery section, in order',
        JSON.stringify(batteryPortIds(devices, true))
            === JSON.stringify(['typec:port0', 'typec:port2']));
    check('a false flag gives []', batteryPortIds(devices, false).length === 0);
    check('a truthy non-true flag gives []', batteryPortIds(devices, 'yes').length === 0);
    for (const [label, list] of [['null', null], ['undefined', undefined],
        ['a string', 'typec:port0'], ['an object', {0: port(BAT0)}]]) {
        let out;
        check(`a device list that is ${label} does not throw`,
            doesNotThrow(() => { out = batteryPortIds(list, true); }));
        check(`a device list that is ${label} gives []`,
            Array.isArray(out) && out.length === 0);
    }
    check('an empty list gives []', batteryPortIds([], true).length === 0);
    // The battery section alone decides; an all-invalid section still marks
    // the port as one whose facts can go stale.
    check('a battery section of only unknown values is still refreshed',
        batteryPortIds([port({status: 'unknown'})], true)[0] === 'typec:port0');
}

// --- Charging code sets (CHG-02) --------------------------------------------

print('# CALM_BATTERY_CODES and KNOWN_CHARGING_CODES');
{
    const CALM = ['battery_full', 'charge_limit_reached', 'charge_paused',
        'firmware_charge_limit', 'charging_on_hold', 'not_charging'];
    check('CALM is a Set', CALM_BATTERY_CODES instanceof Set);
    check('CALM has exactly six members', CALM_BATTERY_CODES.size === 6);
    for (const code of CALM)
        check(`CALM has ${code}`, CALM_BATTERY_CODES.has(code));
    for (const code of ['on_battery_with_charger', 'charger_held_back',
        'cable_limit', 'cable_no_emarker', 'device_limit', 'sink_limit', 'fine'])
        check(`CALM excludes ${code}`, !CALM_BATTERY_CODES.has(code));

    const KNOWN = ['cable_limit', 'cable_no_emarker', 'device_limit', 'sink_limit',
        'fine', ...CALM, 'on_battery_with_charger', 'charger_held_back'];
    check('KNOWN is a Set', KNOWN_CHARGING_CODES instanceof Set);
    check('KNOWN has 13 members', KNOWN_CHARGING_CODES.size === 13);
    for (const code of KNOWN)
        check(`KNOWN has ${code}`, KNOWN_CHARGING_CODES.has(code));
    check('KNOWN excludes an unknown future code',
        !KNOWN_CHARGING_CODES.has('quantum_charge'));
}

// --- trustedPower (CHG-04) --------------------------------------------------

print('# trustedPower');
{
    const distrusted = Object.freeze({
        role: 'sink', contract_trusted: false, requested_mw: 27000,
        contract_mv: 9000, requested_ma: 3000, contract_mw: 65000,
        charger_max_mw: 65000, pdos: [1, 2],
    });
    const out = trustedPower(distrusted);
    check('contract_trusted false strips requested_mw', !('requested_mw' in out));
    check('contract_trusted false strips contract_mv', !('contract_mv' in out));
    check('contract_trusted false strips requested_ma', !('requested_ma' in out));
    check('exactly the other keys pass through',
        JSON.stringify(Object.keys(out).sort()) === JSON.stringify(
            ['charger_max_mw', 'contract_mw', 'contract_trusted', 'pdos', 'role']));
    check('contract_trusted itself passes through', out.contract_trusted === false);
    check('the input object is left unmodified',
        distrusted.requested_mw === 27000 && distrusted.contract_mv === 9000
        && distrusted.requested_ma === 3000);

    const trusted = {contract_trusted: true, requested_mw: 27000, contract_mv: 9000,
        requested_ma: 3000};
    const t = trustedPower(trusted);
    check('contract_trusted true keeps every key',
        t.requested_mw === 27000 && t.contract_mv === 9000 && t.requested_ma === 3000);
    const absent = {requested_mw: 27000, contract_mv: 9000, requested_ma: 3000};
    const a = trustedPower(absent);
    check('an absent contract_trusted is unknown and keeps every key',
        a.requested_mw === 27000 && a.contract_mv === 9000 && a.requested_ma === 3000);
    for (const notFalse of [0, null, 'false', undefined]) {
        check(`contract_trusted ${String(notFalse)} keeps requested_mw`,
            trustedPower({contract_trusted: notFalse, requested_mw: 5})
                .requested_mw === 5);
    }

    for (const [label, value] of [['null', null], ['undefined', undefined],
        ['a number', 42], ['a string', 'power'], ['an array', [1, 2]]]) {
        let r;
        check(`${label} does not throw`, doesNotThrow(() => { r = trustedPower(value); }));
        check(`${label} gives an empty object`,
            r !== null && typeof r === 'object' && !Array.isArray(r)
            && Object.keys(r).length === 0);
    }
}

// --- pdoListOwner (quick task 261224-h7g) -----------------------------------

print('# pdoListOwner');
{
    check("role source gives 'partner'", pdoListOwner({role: 'source'}) === 'partner');
    check("role source with pdos and sourcing_mw gives 'partner'",
        pdoListOwner({role: 'source', sourcing_mw: 7500,
            pdos: [{index: 1, kind: 'fixed', voltage_mv: 5000}]}) === 'partner');

    for (const role of ['sink', 'dual_role', 'unknown', 'Source', 'future_role', ''])
        check(`role '${role}' gives 'charger'`, pdoListOwner({role}) === 'charger');
    check("an absent role gives 'charger'",
        pdoListOwner({pdos: [{index: 1}]}) === 'charger');

    for (const [label, value] of [['null', null], ['undefined', undefined],
        ['a number', 42], ['a string', 'source'], ['an array', ['source']],
        ['a role that is an array', {role: ['source']}]]) {
        let owner;
        check(`${label} does not throw`,
            doesNotThrow(() => { owner = pdoListOwner(value); }));
        check(`${label} gives 'charger'`, owner === 'charger');
    }
}

// --- nonPdPowerMode (CHG-05) ------------------------------------------------

print('# NON_PD_POWER_MODES and nonPdPowerMode');
{
    check('NON_PD_POWER_MODES has exactly three members', NON_PD_POWER_MODES.size === 3);
    const withMode = (mode, category = 'typec_port') =>
        dev('typec:port0', category, 'charging', {typec: {port_number: 0, power_op_mode: mode}});
    for (const mode of ['default', 'typec_1_5a', 'typec_3_0a']) {
        check(`${mode} is non-PD`, NON_PD_POWER_MODES.has(mode));
        check(`nonPdPowerMode gives ${mode}`, nonPdPowerMode(withMode(mode)) === mode);
    }
    for (const mode of ['usb_power_delivery', 'unknown', 'typec_9a', '', 3, null]) {
        check(`nonPdPowerMode(${JSON.stringify(mode)}) is null`,
            nonPdPowerMode(withMode(mode)) === null);
    }
    check('an absent power_op_mode gives null',
        nonPdPowerMode(dev('typec:port0', 'typec_port', 'charging', {typec: {}})) === null);
    check('an absent typec section gives null',
        nonPdPowerMode(dev('typec:port0', 'typec_port', 'charging', {})) === null);
    check('a usb_device gives null', nonPdPowerMode(withMode('default', 'usb_device')) === null);
    for (const [label, device] of [['null', null], ['undefined', undefined], ['42', 42],
        ['{sections: null}', {category: 'typec_port', sections: null}]]) {
        let r;
        check(`device ${label} does not throw`, doesNotThrow(() => { r = nonPdPowerMode(device); }));
        check(`device ${label} gives null`, r === null);
    }
}

// --- Property tiers ---------------------------------------------------------

print('# the battery keys are dedicated (never a raw row)');
{
    const KEYS = ['battery.name', 'battery.status', 'battery.capacity_pct',
        'battery.charge_end_threshold_pct', 'battery.charge_start_threshold_pct',
        'battery.charge_behaviour', 'battery.charge_type', 'battery.ac_online'];
    for (const key of KEYS) {
        check(`${key} is dedicated`,
            DEDICATED_KEYS.has(key) && propertyTier(key) === 'dedicated');
    }
}

print('# chargeThresholds: the shared start/end rule (IN-03)');
{
    const t = (start, end) => JSON.stringify(chargeThresholds(start, end));
    check('75 / 80 keeps both', t(75, 80) === JSON.stringify({startPct: 75, endPct: 80}));
    check('80 / 80 drops the start', t(80, 80) === JSON.stringify({startPct: null, endPct: 80}));
    check('90 / 80 drops the start', t(90, 80) === JSON.stringify({startPct: null, endPct: 80}));
    check('0 / 80 drops the start (firmware default)',
        t(0, 80) === JSON.stringify({startPct: null, endPct: 80}));
    check('a start with no end is kept', t(40, undefined)
        === JSON.stringify({startPct: 40, endPct: null}));
    check('an end of 0 is kept', t(undefined, 0) === JSON.stringify({startPct: null, endPct: 0}));
    check('non-integers and out-of-range values are null',
        t(75.5, 101) === JSON.stringify({startPct: null, endPct: null})
        && t('75', null) === JSON.stringify({startPct: null, endPct: null}));
}

print('# token: the shared battery token rule (WR-03)');
{
    check("'inhibit_charge' is kept", token('inhibit_charge') === 'inhibit_charge');
    check('an unrecognized token is kept verbatim', token('levitate') === 'levitate');
    check("'unknown' is null", token('unknown') === null);
    check("'' is null", token('') === null);
    check('a non-string is null', token(7) === null && token(null) === null
        && token(undefined) === null);
}

// --- Structural guards on the gettext consumers -----------------------------

print('# structure: charging-policy.js and its consumers');
{
    const policy = readSource('usbee@bitcreed.us/src/charging-policy.js');
    check('charging-policy.js source is readable', policy.length > 0);
    check('charging-policy.js has no import statement', !/^import\s/m.test(policy));

    const popover = readSource('usbee@bitcreed.us/src/popover.js');
    check("popover.js imports from './charging-policy.js'",
        /from\s+'\.\/charging-policy\.js'/.test(popover));
    check("buildRenderContext reads battery: store.hasFeature('battery')",
        between(popover, 'function buildRenderContext(')
            .includes("battery: store.hasFeature('battery')"));
    check('rowFingerprint covers battery: ctx.battery',
        between(popover, 'function rowFingerprint(').includes('battery: ctx.battery'));
    check('the battery block renders batteryRowParts(device, ctx.battery)',
        popover.includes('batteryRowParts(device, ctx.battery)'));
    check('the battery block is called from populateDeviceRowMenu',
        between(popover, 'function populateDeviceRowMenu(')
            .includes('buildBatteryBlock(detailBox, device, ctx)'));
    const block = between(popover, 'function buildBatteryBlock(');
    check('no template literal inside _( in the battery block',
        block.length > 0 && !/_\(\s*`/.test(block));
    check('every percent in the battery block is %d%%',
        !/%d%(?!%)/.test(block.replace(/%d%%/g, '')));

    const labels = readSource('usbee@bitcreed.us/src/label-table.js');
    for (const key of ['battery.status', 'battery.charge_behaviour', 'battery.charge_type']) {
        check(`label-table.js maps the ${key} tokens`,
            labels.includes(`['${key}', new Map([`));
    }

    const store = readSource('usbee@bitcreed.us/src/device-store.js');
    check('device-store.js has hasFeature(name)', store.includes('hasFeature(name)'));
    check('device-store.js has setFeatures(', store.includes('setFeatures('));
    check('device-store.js exposes no features getter (IN-05)',
        !store.includes('get features()'));
    check('setFeatures stores a copy (IN-05)', store.includes('new Set(features)'));
    for (const needle of ["tier?.tier === 'on_battery'", "tier?.tier === 'battery'",
        "_('Charging paused')", "_('Charge limit reached')", "_('On battery')",
        "_('USB default power')", "_('Full')"]) {
        check(`device-store.js contains ${needle}`, store.includes(needle));
    }
    check('device-store.js imports neither verdict-text.js nor label-table.js',
        !/from\s+'\.\/(verdict-text|label-table)\.js'/.test(store));

    const verdictText = readSource('usbee@bitcreed.us/src/verdict-text.js');
    check('charge_paused reads its thresholds through chargeThresholds() (IN-03)',
        between(verdictText, "    case 'charge_paused': {", '\n        break;\n')
            .includes('chargeThresholds('));
    check('charging_on_hold reads charge_behaviour through token() (WR-03)',
        between(verdictText, "    case 'charging_on_hold': {", '\n        break;\n')
            .includes('token(facts.charge_behaviour)'));

    const tilePolicy = readSource('usbee@bitcreed.us/src/tile-policy.js');
    check("tile-policy.js imports from './charging-policy.js'",
        /from\s+'\.\/charging-policy\.js'/.test(tilePolicy));

    const tile = readSource('usbee@bitcreed.us/src/tile.js');
    check("tile.js imports from './charging-policy.js'",
        /from\s+'\.\/charging-policy\.js'/.test(tile));
    check('popover open refreshes the battery ports: refreshEntries(batteryPortIds(',
        /refreshEntries\(\s*batteryPortIds\(/.test(tile));
    check('popover open re-reads a failed Features read: refreshFeatures(refreshBattery) (WR-04)',
        tile.includes('refreshFeatures(refreshBattery)'));
    check('the refresh is gated on the Features flag',
        tile.includes("this._store.hasFeature('battery')"));
    check('no timer in tile.js drives the refresh',
        !/timeout_add|setInterval|setTimeout/.test(tile));
}

// --- Summary ----------------------------------------------------------------
print('');
if (failures === 0)
    print('ALL TESTS PASSED');
else
    print(`${failures} ASSERTION(S) FAILED`);

System.exit(failures === 0 ? 0 : 1);
