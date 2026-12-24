// SPDX-License-Identifier: GPL-3.0-or-later
// tests/shell-text.test.js
//
// Runs the user-visible text logic of the modules that import gettext from
// the gnome-shell extension resource (verdict-text.js, label-table.js,
// device-store.js), which earlier suites could only guard by matching
// source text (review 08 WR-02):
//   - the over-current notification body: the count boundary, the
//     singular/plural choice and the fallback sentence;
//   - the dedicated over-current row of the expanded panel (WR-01);
//   - the charging sentences: the current the cable holds the device to, the
//     request that is no measurement, and the notification title built from
//     them;
//   - the display sentences: which mode is unknown, and a refresh shortfall
//     at a picture as large as the native one;
//   - the Ethernet row's advertised maximum, and one sentence about a
//     limiting hub for the Link and Ethernet rows;
//   - the popover header's plural choice for USB-only and mixed lists;
//   - amps with the two decimals the standard PD currents need, and the name
//     a screen reader gets for a row;
//   - a caption for every token in SOURCE_TOKENS, and none for others;
//   - DeviceStore.tileText end to end for a device a hub keeps below its
//     capability (quick task 261209-l9j);
//   - that hint's place among the tile tiers, its plural, the popover-only
//     case and the ignore marker;
//   - the tile over a port that powers its partner, with and without a
//     wattage (quick task 261224-h7f);
//   - the per-device ignore list (quick task 261209-l9k): an ignored
//     device's data rate is nominal for the tile, end to end through
//     DeviceStore.setRateIgnores.
//
// tests/shell-stub.js loads the modules with extension.js replaced by a
// stub whose gettext returns the English msgid, so every assertion below
// reads English text.
//
// Run from the repo root:
//     gjs -m tests/shell-text.test.js
// Exit status is non-zero if any assertion fails.

import System from 'system';
import GLib from 'gi://GLib';

import {SOURCE_TOKENS} from '../usbee@bitcreed.us/src/property-policy.js';
import {importWithShellStub} from './shell-stub.js';

let failures = 0;
function check(name, cond) {
    if (cond) {
        print(`  ok   - ${name}`);
    } else {
        failures++;
        print(`  FAIL - ${name}`);
    }
}

function readSource(relPath) {
    const [ok, raw] = GLib.file_get_contents(
        GLib.build_filenamev([GLib.get_current_dir(), relPath]));
    return ok ? new TextDecoder().decode(raw) : '';
}

const {
    'verdict-text.js': {
        chargingRowText, dataRateCulpritText, displayVerdictText, faultRowText,
        networkLinkRowText, verdictNotificationText,
    },
    'label-table.js': {formatValueForKey, labelForKey, sourceCaption},
    'device-store.js': {
        DeviceStore, deriveTileText, formatAmps, hasIssue, popoverHeaderText,
        rowAccessibleName,
    },
} = await importWithShellStub(['verdict-text.js', 'label-table.js', 'device-store.js']);

// --- The over-current notification (FLT-01, D-02) ---------------------------

print('# verdictNotificationText — fault/over_current');
{
    const SINGULAR = 'The hub port reported 1 over-current event since this device was connected.';
    const FALLBACK = 'The hub port reported an over-current condition.';
    const disk = {headline: 'Disk', portNumber: null};
    const fault = facts => ({family: 'fault', code: 'over_current', severity: 'warning',
        summary: 'DAEMON SUMMARY', detail: 'DAEMON DETAIL', facts});
    const text = facts => verdictNotificationText('fault', fault(facts), disk);

    check('a count of 1 gives the singular body',
        text({over_current_count: 1}).body === SINGULAR);
    check('a count of 2 gives the plural body',
        text({over_current_count: 2}).body
            === 'The hub port reported 2 over-current events since this device was connected.');
    check('a count of 0 gives the fallback, never "reported 0 events"',
        text({over_current_count: 0}).body === FALLBACK);
    check('a fractional count gives the fallback',
        text({over_current_count: 1.5}).body === FALLBACK);
    check('a negative count gives the fallback',
        text({over_current_count: -3}).body === FALLBACK);
    check('a string count gives the fallback',
        text({over_current_count: '2'}).body === FALLBACK);
    check('an absent count gives the fallback', text({}).body === FALLBACK);
    check('absent facts give the fallback', text(undefined).body === FALLBACK);

    check('the title names the device', text({over_current_count: 1}).title
        === 'Disk — Over-current fault');
    check('the title names the port when there is one',
        verdictNotificationText('fault', fault({over_current_count: 1}),
            {headline: 'Disk', portNumber: 3}).title === 'USB-C Port 3 — Over-current fault');
    const both = `${text({over_current_count: 2}).title}\n${text({over_current_count: 2}).body}`;
    check("the daemon's summary and detail never reach the notification",
        !both.includes('DAEMON'));
    check('another fault code falls back to the daemon text',
        verdictNotificationText('fault', {code: 'future_fault', summary: 'S', detail: 'D'},
            disk).body === 'S\nD');
}

// --- The dedicated over-current row (FLT-02, review WR-01) ------------------

print('# faultRowText — the amber over-current row');
{
    const KEY = 'kernel.over_current_count';
    const warn = facts => ({family: 'fault', code: 'over_current', severity: 'warning', facts});

    check('no verdict gives no row', faultRowText(undefined, 3) === null);
    check('another fault code gives no row',
        faultRowText({code: 'future_fault', severity: 'warning'}, 3) === null);
    check('a non-warning severity gives no row',
        faultRowText({code: 'over_current', severity: 'note'}, 3) === null);

    const fromKernel = faultRowText(warn({over_current_count: 2}), 3);
    check('a positive kernel count is the value', fromKernel?.value === formatValueForKey(KEY, 3)
        && fromKernel.value === '3');
    check('the row is labelled like the property row it replaces',
        fromKernel?.key === labelForKey(KEY) && fromKernel.key === 'Over-current events');
    check('a kernel-count row is captioned from the kernel key',
        JSON.stringify(fromKernel?.captionKeys) === JSON.stringify([KEY]));

    const fromFact = faultRowText(warn({over_current_count: 2}), 0);
    check('a zero kernel count falls back to the verdict fact', fromFact?.value === '2');
    check('a fact-count row carries no caption', fromFact?.captionKeys === null);
    check('an absent kernel count falls back to the verdict fact',
        faultRowText(warn({over_current_count: 4}), undefined)?.value === '4');

    const fixed = faultRowText(warn({}), undefined);
    check('with no count anywhere the row is a fixed sentence',
        fixed?.key === 'Over-current fault'
        && fixed.value === 'The hub port reported an over-current condition.'
        && fixed.captionKeys === null);
    check('a fractional count is no count',
        faultRowText(warn({over_current_count: 1.5}), 2.5)?.key === 'Over-current fault');
}

// --- The charging row and its notification title -----------------------------

print('# chargingRowText — only what the daemon reported');
{
    const charging = (code, facts, severity = 'info') =>
        ({family: 'charging', code, severity, summary: 'DAEMON SUMMARY', facts});
    const value = (code, facts) => chargingRowText(charging(code, facts))?.value;

    const noEmarker = charging('cable_no_emarker',
        {contract_ma: 5000, requested_ma: 3000}, 'warning');
    const row = chargingRowText(noEmarker);
    check('no e-marker names the requested 3 A, not the 5 A of the contract',
        row?.value === 'No cable e-marker visible; charging held to 3 A');
    check('no e-marker keeps its detail',
        row?.detail === 'Cables without an e-marker are limited to 3 A.');
    check('no e-marker without a requested current never falls back to the contract',
        value('cable_no_emarker', {contract_ma: 5000}) === 'No cable e-marker visible');
    check('the notification title carries the same sentence',
        verdictNotificationText('charging', noEmarker, {headline: 'X', portNumber: 0}).title
            === 'USB-C Port 0 — No cable e-marker visible; charging held to 3 A');

    check('sink_limit words the requested power as a request',
        value('sink_limit', {requested_mw: 45000, contract_mw: 100000})
            === 'Device requests 45 W of a 100 W contract');
    check('sink_limit without the requested power is still a request',
        value('sink_limit', {contract_mw: 100000})
            === 'Device requests less than the contract allows');

    check('fine gives the contract as an upper bound',
        value('fine', {contract_mw: 65000}) === 'Charging at up to 65 W');
    check('fine without a contract reads "Charging normally"',
        value('fine', {}) === 'Charging normally');
}

// --- The display row ---------------------------------------------------------

print('# displayVerdictText — the modes and what limits them');
{
    const mode = (prefix, width, height, hz) => ({
        [`${prefix}_width_px`]: width,
        [`${prefix}_height_px`]: height,
        [`${prefix}_refresh_hz`]: hz,
    });
    const TOP = mode('max', 3440, 1440, 100);
    const text = (code, facts, culprit = 'unknown') => displayVerdictText(
        {family: 'display', code, severity: 'notice', culprit, summary: 'DAEMON SUMMARY', facts});
    const value = (...args) => text(...args)?.value;

    check('unknown_mode with a live mode blames the top mode',
        value('unknown_mode', mode('live', 1920, 1080, 60))
            === "The monitor's top mode is not known");
    check('unknown_mode with only the top mode blames the current mode',
        value('unknown_mode', TOP) === 'Current mode not known');
    check('unknown_mode without facts blames the current mode',
        value('unknown_mode', {}) === 'Current mode not known');

    const larger = {...TOP, ...mode('live', 3840, 2160, 60)};
    const NEUTRAL = "Running at 3840x2160 @ 60 Hz; the monitor's native picture runs at up to "
        + '3440x1440 @ 100 Hz';
    check('a larger picture is never "below" the top mode',
        value('below_monitor_maximum', larger) === NEUTRAL);
    check('adapter_limit by the adapter at a larger picture is neutral too',
        value('adapter_limit', larger, 'adapter') === NEUTRAL);
    check('adapter_limit by an unknown culprit at a larger picture is neutral too',
        value('adapter_limit', larger) === NEUTRAL);
    check('the same picture at a lower refresh rate is neutral',
        value('below_monitor_maximum', {...TOP, ...mode('live', 3440, 1440, 60)})
            === "Running at 3440x1440 @ 60 Hz; the monitor's native picture runs at up to "
                + '3440x1440 @ 100 Hz');

    const smaller = {...TOP, ...mode('live', 2560, 1440, 60)};
    check('a smaller picture is below the top mode',
        value('below_monitor_maximum', smaller)
            === 'Running at 2560x1440 @ 60 Hz, below the 3440x1440 @ 100 Hz the monitor supports');
    check('a smaller picture limited by the adapter names the adapter',
        value('adapter_limit', smaller, 'adapter')
            === 'The adapter limits this display to 2560x1440 @ 60 Hz; '
                + 'the monitor supports 3440x1440 @ 100 Hz');
    check('a smaller picture with an unknown culprit names none',
        value('adapter_limit', smaller)
            === 'Limited to 2560x1440 @ 60 Hz; the monitor supports 3440x1440 @ 100 Hz');

    check('the neutral sentence keeps the DisplayPort lanes',
        text('adapter_limit', {...larger, dp_lanes: 2})?.detail === 'DisplayPort on 2 lanes');
    check('without the top mode the sentence names no mode',
        value('below_monitor_maximum', mode('live', 3840, 2160, 60))
            === 'Running below the top mode the monitor supports');
}

// --- The Ethernet row and the limiting hub ------------------------------------

print('# networkLinkRowText and dataRateCulpritText');
{
    const BASE = '100 Mb/s full duplex';
    const headlineOf = id => (id === 'usb:1' ? 'Dock hub' : null);

    check('the advertised maximum is what the adapter advertises',
        networkLinkRowText(BASE, {family: 'network', code: 'below_adapter_maximum', facts: {
            net_speed_mbps: 100, advertised_max_mbps: 1000, adapter_max_mbps: 2500,
        }}, headlineOf).value === `${BASE}, below the 1 Gb/s the adapter advertises`);

    const PLAIN = 'Limited by a slower hub on the path';
    for (const [name, facts, sentence] of [
        ['a known hub is named', {limiting_hub_id: 'usb:1'}, 'Limited by the hub Dock hub'],
        ['an unlisted hub is not named', {limiting_hub_id: 'usb:9'}, PLAIN],
        ['an absent hub id names no hub', {}, PLAIN],
    ]) {
        check(`${name} in the Link row`, dataRateCulpritText(
            {family: 'data_rate', code: 'below_capability', culprit: 'hub', facts},
            headlineOf) === sentence);
        check(`${name} in the Ethernet row`, networkLinkRowText(BASE,
            {family: 'network', code: 'usb_link_limits', culprit: 'hub', facts},
            headlineOf).detail === sentence);
    }
}

// --- The popover header (D-09, review 07 WR-05) -----------------------------

print('# popoverHeaderText — plural choice');
{
    check('one USB device is singular', popoverHeaderText(1, 0, true).title === '1 USB device');
    check('two USB devices are plural', popoverHeaderText(2, 0, true).title === '2 USB devices');
    check('zero USB devices are plural', popoverHeaderText(0, 0, true).title === '0 USB devices');
    check('usbOnly defaults to true', popoverHeaderText(1, 0).title === '1 USB device');
    check('a mixed list of one is "1 device"', popoverHeaderText(1, 0, false).title === '1 device');
    check('a mixed list of four is "4 devices"',
        popoverHeaderText(4, 0, false).title === '4 devices');
    check('an uncounted list reads "USB devices"',
        popoverHeaderText(-1, 0, true).title === 'USB devices'
        && popoverHeaderText(-1, 0, false).title === 'USB devices');
    check('no issue gives an empty subtitle', popoverHeaderText(3, 0, true).subtitle === '');
    check('one issue reads "1 issue"', popoverHeaderText(3, 1, false).subtitle === '1 issue');
    check('three issues read "3 issues"', popoverHeaderText(3, 3, true).subtitle === '3 issues');
}

// --- Amps and the row's accessible name (261223-lin F5, F3) -----------------

print('# formatAmps — standard PD currents keep both decimals');
{
    for (const [ma, text] of [[3250, '3.25 A'], [2250, '2.25 A'], [1500, '1.5 A'],
        [3000, '3 A'], [0, '0 A'], [NaN, '—'], [-1, '—']])
        check(`${ma} mA gives "${text}"`, formatAmps(ma) === text);
}

print('# rowAccessibleName — what a screen reader says for a row');
{
    check('rate and issue follow the device name',
        rowAccessibleName('Disk', '480 Mb/s', true) === 'Disk, 480 Mb/s, has an issue');
    check('a healthy device reads name and rate',
        rowAccessibleName('Disk', '480 Mb/s', false) === 'Disk, 480 Mb/s');
    check('an issue without a rate leaves no gap',
        rowAccessibleName('Disk', '', true) === 'Disk, has an issue');
    check('with neither, the row keeps the name the Shell gives it',
        rowAccessibleName('Disk', '', false) === null);
}

// --- Source captions (SRC-01, SRC-02) ---------------------------------------

print('# sourceCaption — every token has a caption');
{
    for (const token of SOURCE_TOKENS) {
        const caption = sourceCaption(token);
        check(`${token} has a caption`, typeof caption === 'string' && caption !== '');
    }
    const captions = [...SOURCE_TOKENS].map(sourceCaption);
    check('the seven captions are distinct',
        SOURCE_TOKENS.size === 7 && new Set(captions).size === 7);
    check("'unknown' has no caption", sourceCaption('unknown') === null);
    check('a non-string has no caption', sourceCaption(null) === null
        && sourceCaption(undefined) === null && sourceCaption(5) === null);

    // The other direction: the caption table names no token SOURCE_TOKENS
    // lacks, so a token added to one table but not the other fails here.
    const labels = readSource('usbee@bitcreed.us/src/label-table.js');
    const body = labels.slice(labels.indexOf('export function sourceCaption(token)'));
    const tableTokens = [...body.slice(0, body.indexOf('\n}\n'))
        .matchAll(/\['([a-z_]+)', _\(/g)].map(m => m[1]);
    check('the caption table is found', tableTokens.length > 0);
    check('the caption table holds exactly the SOURCE_TOKENS',
        tableTokens.length === SOURCE_TOKENS.size
        && tableTokens.every(t => SOURCE_TOKENS.has(t)));
}

// --- deriveTileText: no verdict color on the tile (261209-l9i) -------------

// The checked tile draws its second line on the accent fill, where no color
// holds contrast, so the words carry the state and the result has no class.
print('# deriveTileText: the tile subtitle carries no verdict color (261209-l9i)');
{
    const usbDevice = (code, severity, culprit, facts, link, headline = 'A Device') => ({
        id: 'usb:1-1', category: 'usb_device', status: 'connected',
        headline, subtitle: '', icon: '',
        sections: {link, verdicts: [{family: 'data_rate', code, severity, culprit,
            summary: '', facts, since_generation: 1}]},
    });
    const keysOf = txt => Object.keys(txt).sort().join(',');

    const at = deriveTileText([usbDevice('at_capability', 'info', 'none',
        {negotiated_mbps: 5000, capable_mbps: 5000},
        {speed_mbps: 5000, capable_speed_mbps: 5000})]);
    check('at_capability: title is the capability brand', at.title === 'USB 5Gbps');
    check('at_capability: the words say full capability', at.subtitle === 'full capability');
    check('at_capability: only title and subtitle', keysOf(at) === 'subtitle,title');

    const below = deriveTileText([usbDevice('below_capability', 'info', 'unknown',
        {negotiated_mbps: 480, capable_mbps: 5000},
        {speed_mbps: 480, capable_speed_mbps: 5000})]);
    check('below_capability: title is the capability brand', below.title === 'USB 5Gbps');
    check('below_capability: the words give the linked rate',
        below.subtitle === 'linked at 480 Mb/s');
    check('below_capability: only title and subtitle', keysOf(below) === 'subtitle,title');

    const degraded = deriveTileText([usbDevice('degraded', 'warning', 'hub',
        {negotiated_mbps: 480, capable_mbps: 10000, functional_floor_mbps: 5000},
        {speed_mbps: 480, capable_speed_mbps: 10000, functional_floor_mbps: 5000}, 'X')]);
    check('degraded: Tier 0 names the slow link', degraded.title === 'Slow USB link');
    check('degraded: only title and subtitle', keysOf(degraded) === 'subtitle,title');
}

// --- DeviceStore.tileText: the below-capability hint (261209-l9j) ---------

// A raw snapshot tuple through the real store: unpack, Features gate,
// deriveTileText. A hub on the path keeps the device at 480 Mb/s.
print('# DeviceStore.tileText — below-capability hint end to end');
{
    const store = new DeviceStore();
    store.setDaemonRunning(true);
    store.setDevices([[
        'usb:5-2.1.1', 'usb_device', 'connected', 'USB 10/100/1000 LAN', '', '',
        {
            link: {speed_mbps: 480, capable_speed_mbps: 5000},
            verdicts: [{family: 'data_rate', code: 'below_capability', severity: 'info',
                culprit: 'hub', facts: {limiting_hub_id: 'usb:5-2.1'}}],
        },
    ]]);
    const txt = store.tileText;
    check('hub-limited device: title is USB', txt.title === 'USB');
    check('hub-limited device: subtitle counts it',
        txt.subtitle === '1 slow device');
    check('hub-limited device: no color class, no icon',
        Object.keys(txt).sort().join() === 'subtitle,title');
}

// --- deriveTileText: the hint's precedence and plural (261209-l9j) --------

print('# deriveTileText — below-capability hint precedence and plural');
{
    const usbDev = (id, verdicts, link = {speed_mbps: 480, capable_speed_mbps: 5000}) => ({
        id, category: 'usb_device', status: 'connected', headline: 'Dev ' + id,
        subtitle: '', icon: '', sections: link === null ? {verdicts} : {link, verdicts},
    });
    const rate = (code, severity, culprit, facts = {}) =>
        ({family: 'data_rate', code, severity, culprit, summary: '', facts});
    const hubLimited = (id = 'usb:5-2.1.1', link) => usbDev(id,
        [rate('below_capability', 'info', 'hub', {limiting_hub_id: 'usb:5-2.1'})], link);
    const companion = (id = 'usb:5-2.1.2') => usbDev(id,
        [rate('below_capability', 'info', 'unknown', {companion_missing: true})]);
    const port = verdicts => ({
        id: 'typec:port0', category: 'typec_port', status: 'charging',
        headline: 'USB-C Port 0', subtitle: '', icon: '',
        sections: {typec: {port_number: 0},
            power: {role: 'sink', requested_mw: 45000, contract_mw: 45000},
            ...(verdicts ? {verdicts} : {})},
    });
    const keysOf = txt => Object.keys(txt).sort().join(',');
    const HINT1 = '1 slow device';

    // Plural through ngettext.
    const two = [hubLimited(), companion()];
    const twoTxt = deriveTileText(two);
    check('two qualifying devices: title USB', twoTxt.title === 'USB');
    check('two qualifying devices: plural subtitle',
        twoTxt.subtitle === '2 slow devices');
    check('two qualifying devices: only title and subtitle',
        keysOf(twoTxt) === 'subtitle,title');

    const comp = deriveTileText([companion()]);
    check('a companion_missing device alone gives the hint',
        comp.title === 'USB' && comp.subtitle === HINT1);
    check('companion hint: only title and subtitle', keysOf(comp) === 'subtitle,title');

    // Unknown culprit, no companion_missing: popover-only, Tier 2 unchanged.
    const unknown = deriveTileText([usbDev('usb:1-1',
        [rate('below_capability', 'info', 'unknown')])]);
    check('unknown culprit renders the Tier 2 title',
        unknown.title === 'USB 5Gbps');
    check('unknown culprit renders the Tier 2 subtitle',
        unknown.subtitle === 'linked at 480 Mb/s');

    // Above Tier 2 and Tier 3.
    const atCap = usbDev('usb:2-1', [rate('at_capability', 'info', 'none')],
        {speed_mbps: 10000, capable_speed_mbps: 10000});
    const overCap = deriveTileText([atCap, hubLimited()]);
    check('the hint outranks Tier 2 (not USB 10Gbps)',
        overCap.title === 'USB' && overCap.subtitle === HINT1);
    const noLink = deriveTileText([hubLimited('usb:5-2.1.1', null)]);
    check('the hint outranks Tier 3 (no link section, not "1 device")',
        noLink.title === 'USB' && noLink.subtitle === HINT1);

    // Below every charging and warning tier.
    check('a charging port outranks the hint',
        deriveTileText([port(), hubLimited()]).title === 'Charging');
    check('a calm battery state outranks the hint',
        deriveTileText([port([{family: 'charging', code: 'battery_full',
            severity: 'info'}]), hubLimited()]).title === 'Battery');
    check('a degraded link (Tier 0 slow_link) outranks the hint',
        deriveTileText([usbDev('usb:3-1.2',
            [rate('degraded', 'warning', 'hub', {limiting_hub_id: 'usb:3-1'})]),
        hubLimited()]).title === 'Slow USB link');
    const issue = deriveTileText([port([{family: 'charging', code: 'cable_limit',
        severity: 'warning'}]), hubLimited()]);
    check('a charging warning outranks the hint (title)', issue.title === 'Charging');
    check('a charging warning outranks the hint (subtitle)',
        issue.subtitle.endsWith('— limited'));

    // The ignore marker (261209-l9k D-10 replaced the isIgnored hook).
    const ignored = deriveTileText([{...hubLimited(), dataRateIgnored: true}]);
    check('a marked device falls through to Tier 2',
        ignored.title === 'USB 5Gbps' && ignored.subtitle === 'linked at 480 Mb/s');
    const omitted = deriveTileText([hubLimited()]);
    check('an unmarked device gives the hint',
        omitted.title === 'USB' && omitted.subtitle === HINT1);
    check('hint: only title and subtitle', keysOf(omitted) === 'subtitle,title');

    // Source guard: the plural goes through gettext, not a ternary.
    const store = readSource('usbee@bitcreed.us/src/device-store.js');
    check('the plural is an ngettext call',
        /ngettext\('%d slow device',\s*'%d slow devices'/
            .test(store));
}

// --- deriveTileText: a port that powers its partner (261224-h7f) ----------

print('# deriveTileText — a port that powers its partner');
{
    const sourcing = (typec, power = {}) => ({
        id: 'typec:port0', category: 'typec_port', status: 'sourcing',
        headline: 'USB-C Port 0', subtitle: '', icon: '',
        sections: {typec: {port_number: 0, ...typec},
            power: {role: 'source', ...power}},
    });
    const PD = {power_op_mode: 'usb_power_delivery'};
    const cases = [
        ['USB PD, no wattage', sourcing(PD), 'a device'],
        ['no power mode, no wattage', sourcing({}), 'a device'],
        ['default, no wattage', sourcing({power_op_mode: 'default'}), 'USB default power'],
        ['typec_1_5a, no wattage', sourcing({power_op_mode: 'typec_1_5a'}), '1.5 A'],
        ['typec_3_0a, no wattage', sourcing({power_op_mode: 'typec_3_0a'}), '3.0 A'],
        ['USB PD, 0 mW', sourcing(PD, {sourcing_mw: 0}), 'a device'],
        ['USB PD, 15000 mW', sourcing(PD, {sourcing_mw: 15000}), '15 W'],
    ];
    for (const [label, entry, subtitle] of cases) {
        const txt = deriveTileText([entry]);
        check(`${label}: title Powering`, txt.title === 'Powering');
        check(`${label}: subtitle "${subtitle}"`, txt.subtitle === subtitle);
    }
}

// --- bandwidth_sensitive keeps a device out of the hint (261209-l9l) -------

print('# the tile hint skips a device that does not need its top speed');
{
    const usbDev = (id, verdicts) => ({
        id, category: 'usb_device', status: 'connected', headline: 'Dev ' + id,
        subtitle: '', icon: '',
        sections: {link: {speed_mbps: 480, capable_speed_mbps: 5000}, verdicts},
    });
    const rate = (code, severity, culprit, facts = {}) =>
        ({family: 'data_rate', code, severity, culprit, summary: '', facts});
    const base = {negotiated_mbps: 480, capable_mbps: 5000, functional_floor_mbps: 480};
    const hubLimited = (id, extra = {}) => usbDev(id, [rate('below_capability', 'info',
        'hub', {...base, limiting_hub_id: 'usb:5-2.1', ...extra})]);
    const companion = (id, extra = {}) => usbDev(id, [rate('below_capability', 'info',
        'unknown', {...base, companion_missing: true, ...extra})]);
    const HINT1 = '1 slow device';
    const HINT2 = '2 slow devices';
    const OFF = {bandwidth_sensitive: false};

    const hubOff = deriveTileText([hubLimited('usb:5-2.1.1', OFF)]);
    check('insensitive hub-limited device: no hint, Tier 2 title',
        hubOff.title === 'USB 5Gbps');
    check('insensitive hub-limited device: Tier 2 subtitle',
        hubOff.subtitle === 'linked at 480 Mb/s');
    const compOff = deriveTileText([companion('usb:5-2.1.2', OFF)]);
    check('insensitive companion_missing device: no hint, Tier 2 title',
        compOff.title === 'USB 5Gbps');
    check('insensitive companion_missing device: Tier 2 subtitle',
        compOff.subtitle === 'linked at 480 Mb/s');

    for (const [label, extra] of [['absent', {}], ['true', {bandwidth_sensitive: true}]]) {
        const h = deriveTileText([hubLimited('usb:5-2.1.1', extra)]);
        check(`hub-limited device, fact ${label}: the singular hint`,
            h.title === 'USB' && h.subtitle === HINT1);
        const c = deriveTileText([companion('usb:5-2.1.2', extra)]);
        check(`companion_missing device, fact ${label}: the singular hint`,
            c.title === 'USB' && c.subtitle === HINT1);
    }

    const twoPlusOne = deriveTileText([hubLimited('usb:5-2.1.1'),
        companion('usb:5-2.1.2'), hubLimited('usb:5-2.1.3', OFF)]);
    check('two sensitive plus one insensitive: the plural hint for 2',
        twoPlusOne.title === 'USB' && twoPlusOne.subtitle === HINT2);
    const onePlusOne = deriveTileText([hubLimited('usb:5-2.1.1', OFF),
        companion('usb:5-2.1.2')]);
    check('one sensitive plus one insensitive: the singular hint',
        onePlusOne.title === 'USB' && onePlusOne.subtitle === HINT1);

    const degOff = deriveTileText([usbDev('usb:3-1.2', [rate('degraded', 'warning', 'hub',
        {negotiated_mbps: 480, capable_mbps: 5000, functional_floor_mbps: 5000,
            bandwidth_sensitive: false})])]);
    check('a degraded device with the fact false is still "Slow USB link" (D-02)',
        degOff.title === 'Slow USB link');
}

// The tracer: a raw wire entry carrying the boolean fact, through
// wire-unpack and the real store.
print('# DeviceStore.tileText — a wire bandwidth_sensitive false drops the hint');
{
    const v = (type, value) => new GLib.Variant(type, value);
    const raw = sensitive => v('(ssssssa{sv})', [
        'usb:5-2.1.1', 'usb_device', 'connected', 'USB Audio', '', '', {
            link: v('a{sv}', {
                speed_mbps:         v('u', 480),
                capable_speed_mbps: v('u', 5000),
            }),
            verdicts: v('aa{sv}', [{
                family:   v('s', 'data_rate'),
                code:     v('s', 'below_capability'),
                severity: v('s', 'info'),
                culprit:  v('s', 'hub'),
                facts:    v('a{sv}', {
                    limiting_hub_id: v('s', 'usb:5-2.1'),
                    ...(sensitive === undefined ? {}
                        : {bandwidth_sensitive: v('b', sensitive)}),
                }),
            }]),
        },
    ]).deepUnpack();

    const tile = sensitive => {
        const store = new DeviceStore();
        store.setDaemonRunning(true);
        store.setDevices([raw(sensitive)]);
        return store.tileText;
    };
    check('wire fact false: the tile falls to Tier 2',
        tile(false).title === 'USB 5Gbps' && tile(false).subtitle === 'linked at 480 Mb/s');
    check('wire fact true: the hint',
        tile(true).subtitle === '1 slow device');
    check('wire fact absent: the hint',
        tile(undefined).subtitle === '1 slow device');
}

// --- The ignore list reaches the tile (261209-l9k) -------------------------

print("# the tile treats an ignored device's data rate as nominal");
{
    const usbDev = (id, verdicts, extra = {}) => ({
        id, category: 'usb_device', status: 'connected', headline: 'Dev ' + id,
        subtitle: '', icon: '',
        sections: {link: {speed_mbps: 480, capable_speed_mbps: 5000}, verdicts},
        ...extra,
    });
    const rate = (code, severity, culprit, facts = {}) =>
        ({family: 'data_rate', code, severity, culprit, summary: '', facts});
    const degradedDev = extra => usbDev('usb:2-1',
        [rate('degraded', 'warning', 'unknown')], extra);
    const hubLimited = (id, extra) => usbDev(id,
        [rate('below_capability', 'info', 'hub', {limiting_hub_id: 'usb:5-2.1'})], extra);
    const HINT1 = '1 slow device';

    const marked = deriveTileText([degradedDev({dataRateIgnored: true})]);
    check('an ignored degraded device is not "Slow USB link"',
        marked.title !== 'Slow USB link');
    check('an ignored degraded device reads the Tier 2 title', marked.title === 'USB 5Gbps');
    check('an ignored degraded device reads the Tier 2 subtitle',
        marked.subtitle === 'linked at 480 Mb/s');
    check('the same device unmarked is "Slow USB link"',
        deriveTileText([degradedDev()]).title === 'Slow USB link');

    const hintMarked = deriveTileText([hubLimited('usb:5-2.1.1', {dataRateIgnored: true})]);
    check('a marked hub-limited device gives no hint',
        hintMarked.subtitle !== HINT1 && hintMarked.title === 'USB 5Gbps');
    const hintUnmarked = deriveTileText([hubLimited('usb:5-2.1.1')]);
    check('the same device unmarked gives the singular hint',
        hintUnmarked.title === 'USB' && hintUnmarked.subtitle === HINT1);
    const oneOfTwo = deriveTileText([hubLimited('usb:5-2.1.1', {dataRateIgnored: true}),
        hubLimited('usb:5-2.1.2')]);
    check('two hub-limited devices with one marked give the singular hint',
        oneOfTwo.title === 'USB' && oneOfTwo.subtitle === HINT1);
}

// The tracer: a raw wire entry through the real store, ignored and restored.
print('# DeviceStore.setRateIgnores — the ignore set reaches tileText');
{
    const v = (type, value) => new GLib.Variant(type, value);
    // A raw entry exactly as makeProxyWrapper hands it over.
    const raw = v('(ssssssa{sv})', [
        'usb:5-2', 'usb_device', 'connected', 'USB LAN', '', '', {
            identity: v('a{sv}', {
                vendor_id:  v('u', 0x0bda),
                product_id: v('u', 0x8153),
                serial:     v('s', 'ABC123'),
            }),
            link: v('a{sv}', {
                speed_mbps:         v('u', 480),
                capable_speed_mbps: v('u', 5000),
            }),
            verdicts: v('aa{sv}', [{
                family:   v('s', 'data_rate'),
                code:     v('s', 'degraded'),
                severity: v('s', 'warning'),
                facts:    v('a{sv}', {}),
            }]),
        },
    ]).deepUnpack();

    const store = new DeviceStore();
    store.setDaemonRunning(true);
    store.setDevices([raw]);
    check('the degraded device reads "Slow USB link"',
        store.tileText.title === 'Slow USB link');

    let emitted = 0;
    store.connect('changed', () => emitted++);

    store.setRateIgnores(new Set(['0bda:8153:ABC123']));
    check('ignoring its key emits changed once', emitted === 1);
    check('the ignored device no longer reads "Slow USB link"',
        store.tileText.title !== 'Slow USB link');

    store.setRateIgnores(new Set(['0bda:8153:ABC123']));
    check('the same set again emits nothing', emitted === 1);

    store.setRateIgnores('junk');
    check('a non-Set clears the set and emits once', emitted === 2);
    check('cleared, it reads "Slow USB link" again',
        store.tileText.title === 'Slow USB link');

    store.setRateIgnores(new Set(['0bda:8153:ABC123']));
    check('the store data stays wire-pure (no marker on store.devices)',
        store.devices[0].dataRateIgnored === undefined);
    const copy = store.rateIgnoreKeys;
    copy.add('ffff:ffff');
    copy.delete('0bda:8153:ABC123');
    check('rateIgnoreKeys returns a copy',
        store.rateIgnoreKeys.has('0bda:8153:ABC123') && !store.rateIgnoreKeys.has('ffff:ffff'));
    const input = new Set(['1111:2222']);
    store.setRateIgnores(input);
    input.add('3333:4444');
    check('setRateIgnores copies its input', !store.rateIgnoreKeys.has('3333:4444'));
}

print('# hasIssue honors the ignore marker');
{
    const rateWarn = {family: 'data_rate', code: 'degraded', severity: 'warning',
        culprit: 'unknown', facts: {}};
    const chargeWarn = {family: 'charging', code: 'cable_limit', severity: 'warning',
        facts: {}};
    const entry = (verdicts, extra = {}) => ({
        id: 'usb:2-1', category: 'usb_device', status: 'connected', headline: 'Disk',
        subtitle: '', icon: '', sections: {link: {speed_mbps: 480}, verdicts}, ...extra,
    });
    check('a marked degraded device is no issue',
        hasIssue(entry([rateWarn], {dataRateIgnored: true})) === false);
    check('a marked degraded device with a charging warning is an issue',
        hasIssue(entry([rateWarn, chargeWarn], {dataRateIgnored: true})) === true);
    check('an unmarked degraded device is an issue', hasIssue(entry([rateWarn])) === true);
}

// --- Summary ----------------------------------------------------------------
print('');
if (failures === 0)
    print('ALL TESTS PASSED');
else
    print(`${failures} ASSERTION(S) FAILED`);

System.exit(failures === 0 ? 0 : 1);
