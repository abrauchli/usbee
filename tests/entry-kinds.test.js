// SPDX-License-Identifier: GPL-3.0-or-later
// tests/entry-kinds.test.js
//
// Unit tests of src/entry-kinds.js (Phase 7, KIND-01, NET-01): the Features
// flags, the one gate every new entry kind passes through on its way to the
// popover and the tile, and the Ethernet adapter's row parts. Plus source
// guards that popover.js and device-store.js read the gated view and that
// verdict-text.js owns the network sentences.
//
// Runtime — plain GJS, NOT node:test (see tests/forward-compat.test.js for
// why). entry-kinds.js imports only modules that load under bare gjs
// (charging-policy.js, link-verdict.js, wire-unpack.js), so it runs in CI;
// popover.js, device-store.js and verdict-text.js import gnome-shell's
// gettext resource and are only read as text.
//
// Run from the repo root:
//     gjs -m tests/entry-kinds.test.js
// Exit status is non-zero if any assertion fails.

import System from 'system';
import GLib from 'gi://GLib';

import {anchorOf, countsAsUsbDevice, displayRowParts, entryAllowed, formatRefresh,
    gateEntries,
    groupInsertIndex, groupOrder, groupsContiguous, kindFlags, networkRowParts,
    thunderboltRowParts, verdictAllowed}
    from '../usbee@bitcreed.us/src/entry-kinds.js';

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

// The text from `start` to the next top-level closing brace, or ''.
function between(src, start, end = '\n}\n') {
    const from = src.indexOf(start);
    if (from < 0) return '';
    const to = src.indexOf(end, from);
    if (to < 0) return '';
    return src.slice(from, to);
}

const ALL_FEATURES = ['network', 'verdict:network', 'ethtool', 'display', 'drm',
    'verdict:display', 'thunderbolt', 'verdict:data_link', 'verdict:cable_trust',
    'verdict:fault'];

function flagsFrom(names) {
    const set = new Set(names);
    return kindFlags(n => set.has(n));
}

function flagsWithout(...names) {
    return flagsFrom(ALL_FEATURES.filter(n => !names.includes(n)));
}

// --- Fixtures ----------------------------------------------------------------

// Network adapter behind a USB 2.0 hub (usbeehive
// tests/dbus_v6_interface.rs:1657-1697, RESEARCH "Code Examples").
function nic() {
    return {id: 'usb:2-1.1', category: 'usb_device', status: 'connected',
        headline: 'USB LAN',
        sections: {
            link: {speed_mbps: 480},
            network: {ifname: 'enp0s20f0u1u1', speed_mbps: 1000, duplex: 'full',
                carrier: true, operstate: 'up', rx_errors_count: 0,
                tx_errors_count: 3, adapter_max_mbps: 1000},
            verdicts: [
                {family: 'network', code: 'usb_link_limits', severity: 'notice',
                    culprit: 'hub', summary: '',
                    facts: {net_speed_mbps: 1000, usb_speed_mbps: 480,
                        limiting_hub_id: 'usb:2-1'}, since_generation: 1},
                {family: 'data_rate', code: 'at_capability', severity: 'info',
                    culprit: 'none', summary: '', facts: {}, since_generation: 1},
            ],
        }};
}

// The RTL8153 on the development machine, without link (RESEARCH F3).
function rtl8153() {
    return {id: 'usb:4-2', category: 'usb_device', status: 'connected',
        headline: 'RTL8153 Gigabit Ethernet Adapter',
        sections: {
            link: {speed_mbps: 5000},
            network: {ifname: 'enx00e04c680001', carrier: false, operstate: 'down',
                rx_errors_count: 0, tx_errors_count: 0, adapter_max_mbps: 1000},
        }};
}

function hdmi() {
    return {id: 'drm:card1-HDMI-A-1', category: 'display', status: 'connected',
        headline: 'LS34A650U',
        sections: {
            display: {connector: 'HDMI-A-1', connector_type: 'hdmi_a',
                live_mode_status: 'not_live', live_width_px: 1920,
                live_height_px: 1080, live_refresh_hz: 60},
            verdicts: [{family: 'display', code: 'unknown_mode', severity: 'info',
                culprit: 'unknown', summary: '', facts: {}}],
        }};
}

function tbDevice() {
    return {id: 'tb:0-1', category: 'thunderbolt_device', status: 'connected',
        headline: 'Dock', sections: {link: {tb_class: 'gen3_class'},
            verdicts: [{family: 'cable_trust', code: 'trusted', severity: 'info',
                culprit: 'none', summary: '', facts: {}}]}};
}

function tbPeer() {
    return {id: 'tb:0-3', category: 'thunderbolt_peer', status: 'connected',
        headline: 'Other Laptop', sections: {link: {xdomain: true, tb_class: 'gen3_class'},
            verdicts: [{family: 'data_link', code: 'host_to_host', severity: 'info',
                culprit: 'none', summary: '', facts: {active_mbps: 40000, lanes: 2}}]}};
}

function plainUsb() {
    return {id: 'usb:1-1', category: 'usb_device', status: 'connected',
        headline: 'Mouse', sections: {link: {speed_mbps: 12}}};
}

function hub() {
    return {id: 'usb:2-1', category: 'hub', status: 'connected', headline: 'USB2 Hub',
        sections: {}};
}

function port() {
    return {id: 'typec:port0', category: 'typec_port', status: 'empty', headline: 'Port 0',
        sections: {typec: {dp_lanes: 2}}};
}

function future() {
    return {id: 'x:1', category: 'smart_toaster', status: 'connected', headline: 'Toaster',
        sections: {}};
}

function allEntries() {
    return [nic(), rtl8153(), hdmi(), tbDevice(), tbPeer(), plainUsb(), hub(), port(),
        future()];
}

// --- kindFlags ---------------------------------------------------------------

print('# entry-kinds — kindFlags');
{
    const on = flagsFrom(ALL_FEATURES);
    const keys = ['network', 'verdictNetwork', 'ethtool', 'display', 'drm',
        'verdictDisplay', 'thunderbolt', 'verdictDataLink', 'verdictCableTrust',
        'verdictFault'];
    check('every flag is true when Features lists all ten names',
        keys.every(k => on[k] === true));
    check('the result has exactly the ten flags',
        Object.keys(on).length === 10 && keys.every(k => k in on));
    const names = new Map([['network', 'network'], ['verdictNetwork', 'verdict:network'],
        ['ethtool', 'ethtool'], ['display', 'display'], ['drm', 'drm'],
        ['verdictDisplay', 'verdict:display'], ['thunderbolt', 'thunderbolt'],
        ['verdictDataLink', 'verdict:data_link'],
        ['verdictCableTrust', 'verdict:cable_trust'],
        ['verdictFault', 'verdict:fault']]);
    for (const [flag, name] of names) {
        const only = flagsFrom([name]);
        check(`${name} alone turns on ${flag} and nothing else`,
            keys.every(k => only[k] === (k === flag)));
    }
    for (const bad of [undefined, null, 'network', 42, {}]) {
        const off = kindFlags(bad);
        check(`a non-function argument (${String(bad)}) gives all false`,
            keys.every(k => off[k] === false));
    }
    const truthy = kindFlags(() => 1);
    check('a truthy non-true answer reads false', keys.every(k => truthy[k] === false));
}

// --- gateEntries -------------------------------------------------------------

print('# entry-kinds — gateEntries with every flag on');
{
    const input = allEntries();
    const out = gateEntries(input, flagsFrom(ALL_FEATURES));
    check('the output equals the input',
        JSON.stringify(out) === JSON.stringify(input));
    check('every unchanged entry is the same object',
        out.length === input.length && out.every((e, i) => e === input[i]));
    check('the output array is a new array', out !== input);
}

print('# entry-kinds — gateEntries drops categories');
{
    const input = allEntries();
    const noDisplay = gateEntries(input, flagsWithout('display'));
    check('without display the display entry is dropped',
        !noDisplay.some(e => e.category === 'display'));
    check('without display every other entry is kept',
        noDisplay.length === input.length - 1);

    const noTb = gateEntries(input, flagsWithout('thunderbolt'));
    check('without thunderbolt both Thunderbolt entries are dropped',
        !noTb.some(e => e.category === 'thunderbolt_device'
            || e.category === 'thunderbolt_peer'));
    check('without thunderbolt every other entry is kept',
        noTb.length === input.length - 2);

    const none = gateEntries(input, kindFlags(null));
    for (const cat of ['usb_device', 'hub', 'typec_port', 'smart_toaster']) {
        check(`${cat} is never dropped, even with no flag at all`,
            none.some(e => e.category === cat));
    }
}

print('# entry-kinds — gateEntries strips sections and keys');
{
    const input = allEntries();
    const noNet = gateEntries(input, flagsWithout('network'));
    const n = noNet.find(e => e.id === 'usb:2-1.1');
    check('without network the network section is removed',
        n !== undefined && !('network' in n.sections));
    check('without network the other sections are kept',
        n.sections.link?.speed_mbps === 480 && Array.isArray(n.sections.verdicts));
    check('without network the changed entry is a copy', n !== input[0]);
    check('without network an entry with no network section is the same object',
        noNet.find(e => e.id === 'usb:1-1') === input[5]);

    const noEth = gateEntries(input, flagsWithout('ethtool'));
    const e = noEth.find(x => x.id === 'usb:2-1.1');
    check('without ethtool network.adapter_max_mbps is removed',
        !('adapter_max_mbps' in e.sections.network));
    check('without ethtool the rest of the network section is kept',
        e.sections.network.speed_mbps === 1000 && e.sections.network.ifname === 'enp0s20f0u1u1'
        && e.sections.network.tx_errors_count === 3);

    const noDrm = gateEntries(input, flagsWithout('drm'));
    const d = noDrm.find(x => x.id === 'drm:card1-HDMI-A-1');
    check('without drm the live_* size and refresh keys are removed',
        d !== undefined && !('live_width_px' in d.sections.display)
        && !('live_height_px' in d.sections.display)
        && !('live_refresh_hz' in d.sections.display));
    check('without drm display.live_mode_status is kept',
        d.sections.display.live_mode_status === 'not_live');
    check('without drm the connector keys are kept',
        d.sections.display.connector === 'HDMI-A-1'
        && d.sections.display.connector_type === 'hdmi_a');
}

print('# entry-kinds — gateEntries removes verdict families');
{
    const input = allEntries();
    const noVNet = gateEntries(input, flagsWithout('verdict:network'));
    const n = noVNet.find(e => e.id === 'usb:2-1.1');
    check('without verdict:network the network verdict is removed',
        !n.sections.verdicts.some(v => v.family === 'network'));
    check('without verdict:network the data_rate verdict is kept',
        n.sections.verdicts.some(v => v.family === 'data_rate'));

    const noVDisp = gateEntries(input, flagsWithout('verdict:display'));
    const d = noVDisp.find(e => e.id === 'drm:card1-HDMI-A-1');
    check('without verdict:display a verdicts list left empty loses the key',
        d !== undefined && !('verdicts' in d.sections));
    check('without verdict:display the display section is kept',
        d.sections.display?.connector === 'HDMI-A-1');

    const noDL = gateEntries(input, flagsWithout('verdict:data_link'));
    check('without verdict:data_link the data_link verdict is removed',
        !('verdicts' in noDL.find(e => e.id === 'tb:0-3').sections));

    const noCT = gateEntries(input, flagsWithout('verdict:cable_trust'));
    check('without verdict:cable_trust the cable_trust verdict is removed',
        !('verdicts' in noCT.find(e => e.id === 'tb:0-1').sections));

    const below = nic();
    below.sections.verdicts[0] = {family: 'network', code: 'below_adapter_maximum',
        severity: 'notice', culprit: 'unknown', summary: '',
        facts: {net_speed_mbps: 100, advertised_max_mbps: 1000}};
    const noEth = gateEntries([below, nic()], flagsWithout('ethtool'));
    check('without ethtool below_adapter_maximum is removed',
        !noEth[0].sections.verdicts.some(v => v.code === 'below_adapter_maximum'));
    check('without ethtool usb_link_limits is kept',
        noEth[1].sections.verdicts.some(v => v.code === 'usb_link_limits'));

    // FLT-01: an over_current fault is gated on verdict:fault.
    const faulty = plainUsb();
    faulty.sections.verdicts = [{family: 'fault', code: 'over_current',
        severity: 'warning', culprit: 'unknown', summary: '',
        facts: {over_current_count: 2}}];
    const noFault = gateEntries([faulty], flagsWithout('verdict:fault'));
    check('without verdict:fault the fault verdict is removed',
        !('verdicts' in noFault[0].sections));
    const withFault = gateEntries([faulty], flagsFrom(ALL_FEATURES));
    check('with every flag on the fault verdict is kept',
        withFault[0].sections.verdicts?.[0]?.code === 'over_current'
        && withFault[0].sections.verdicts[0].facts.over_current_count === 2);
}

print('# entry-kinds — gateEntries never mutates and never throws');
{
    const input = allEntries();
    const before = JSON.stringify(input);
    gateEntries(input, kindFlags(null));
    gateEntries(input, flagsWithout('ethtool', 'drm'));
    gateEntries(input, flagsWithout('verdict:network', 'verdict:display'));
    check('the input is identical after every gate', JSON.stringify(input) === before);

    check('null gives []', Array.isArray(gateEntries(null, kindFlags(null)))
        && gateEntries(null, kindFlags(null)).length === 0);
    check('undefined gives []', gateEntries(undefined, kindFlags(null)).length === 0);
    check('a non-array gives []', gateEntries({0: nic()}, kindFlags(null)).length === 0);

    const odd = [null, 42, 'x', {id: 'y'}, {id: 'z', category: 'usb_device', sections: null},
        {id: 'w', category: 'usb_device', sections: {network: 'bad', verdicts: 'bad'}}];
    let threw = false;
    let out = [];
    try {
        out = gateEntries(odd, kindFlags(null));
    } catch (_e) {
        threw = true;
    }
    check('malformed entries never throw', !threw);
    check('a non-object entry is kept as is', out[0] === null && out[1] === 42);
    let threw2 = false;
    try {
        gateEntries(allEntries(), undefined);
    } catch (_e) {
        threw2 = true;
    }
    check('missing flags never throw', !threw2);
}

// --- networkRowParts ---------------------------------------------------------

print('# entry-kinds — networkRowParts');
{
    const on = flagsFrom(ALL_FEATURES);
    const p = networkRowParts(nic(), on);
    check('the nic gives speedMbps 1000', p?.speedMbps === 1000);
    check("the nic gives duplex 'full'", p?.duplex === 'full');
    check('the nic gives carrier true', p?.carrier === true);
    check("the nic gives operstate 'up'", p?.operstate === 'up');
    check('the nic gives linkDown false', p?.linkDown === false);
    check('the nic gives rxErrors 0 and txErrors 3', p?.rxErrors === 0 && p?.txErrors === 3);
    check("the nic gives ifname 'enp0s20f0u1u1'", p?.ifname === 'enp0s20f0u1u1');

    const r = networkRowParts(rtl8153(), on);
    check('the RTL8153 gives linkDown true', r?.linkDown === true);
    check('the RTL8153 gives speedMbps null and duplex null',
        r?.speedMbps === null && r?.duplex === null);
    check("the RTL8153 gives carrier false and operstate 'down'",
        r?.carrier === false && r?.operstate === 'down');

    check('null without the network flag', networkRowParts(nic(), flagsWithout('network')) === null);
    check('null for no flags at all', networkRowParts(nic(), undefined) === null);
    check('null for an entry with no network section', networkRowParts(plainUsb(), on) === null);
    const nonObj = nic();
    nonObj.sections.network = 'up';
    check('null for a non-object section', networkRowParts(nonObj, on) === null);
    const arr = nic();
    arr.sections.network = [1, 2];
    check('null for an array section', networkRowParts(arr, on) === null);
    const empty = nic();
    empty.sections.network = {duplex: 'unknown', operstate: 'unknown', speed_mbps: -1};
    check('null when every field is null', networkRowParts(empty, on) === null);
    check('null for a null device', networkRowParts(null, on) === null);

    const tokens = nic();
    tokens.sections.network.duplex = 'unknown';
    tokens.sections.network.operstate = 'unknown';
    const t = networkRowParts(tokens, on);
    check("duplex 'unknown' gives null", t?.duplex === null);
    check("operstate 'unknown' gives null and the link stays up",
        t?.operstate === null && t?.linkDown === false);
    const quarter = nic();
    quarter.sections.network.duplex = 'quarter';
    quarter.sections.network.operstate = 'dormant';
    const q = networkRowParts(quarter, on);
    check("an unrecognized duplex token 'quarter' is kept verbatim", q?.duplex === 'quarter');
    check("operstate 'dormant' is kept and reads as link down",
        q?.operstate === 'dormant' && q?.linkDown === true);

    for (const bad of [-100, 0, Infinity, NaN, '1000']) {
        const s = nic();
        s.sections.network.speed_mbps = bad;
        check(`speed ${String(bad)} gives null`, networkRowParts(s, on)?.speedMbps === null);
    }
    const counts = nic();
    counts.sections.network.rx_errors_count = -1;
    counts.sections.network.tx_errors_count = 1.5;
    const c = networkRowParts(counts, on);
    check('negative or fractional error counts give null',
        c?.rxErrors === null && c?.txErrors === null);
    const noIf = nic();
    noIf.sections.network.ifname = '';
    check('an empty ifname gives null', networkRowParts(noIf, on)?.ifname === null);
    const noCarrier = nic();
    noCarrier.sections.network.carrier = 'yes';
    check('a non-boolean carrier gives null', networkRowParts(noCarrier, on)?.carrier === null);
}

// --- formatRefresh -----------------------------------------------------------

print('# entry-kinds — formatRefresh');
{
    check("60 gives '60'", formatRefresh(60) === '60');
    check("60.0 gives '60'", formatRefresh(60.0) === '60');
    check("59.951 gives '59.95'", formatRefresh(59.951) === '59.95');
    check("99.98 gives '99.98'", formatRefresh(99.98) === '99.98');
    check("143.9 gives '143.9'", formatRefresh(143.9) === '143.9');
    check("59.999 rounds to '60'", formatRefresh(59.999) === '60');
    for (const bad of [NaN, -60, 0, '60', undefined, null, Infinity]) {
        check(`${String(bad)} gives null`, formatRefresh(bad) === null);
    }
}

// --- displayRowParts ---------------------------------------------------------

// The ultrawide of the daemon test (usbeehive design spec table lines
// 1537-1539): EDID top mode 3440x1440 @ 100 Hz, driven at 2560x1440.
function ultrawide() {
    return {id: 'drm:card0-DP-1', category: 'display', status: 'connected',
        headline: 'LS34A650U',
        sections: {
            identity: {product: 'LS34A650U'},
            topology: {via: 'typec:port0'},
            display: {connector: 'DP-1', connector_type: 'displayport', pnp_id: 'SAM',
                edid_version: '1.4', max_width_px: 3440, max_height_px: 1440,
                max_refresh_hz: 100, live_mode_status: 'read', live_width_px: 2560,
                live_height_px: 1440, live_refresh_hz: 99.98},
            verdicts: [{family: 'display', code: 'adapter_limit', severity: 'notice',
                culprit: 'adapter', summary: '',
                facts: {max_width_px: 3440, max_height_px: 1440, max_refresh_hz: 100,
                    live_width_px: 2560, live_height_px: 1440, live_refresh_hz: 99.98,
                    dp_lanes: 2}}],
        }};
}

print('# entry-kinds — displayRowParts');
{
    const on = flagsFrom(ALL_FEATURES);
    const p = displayRowParts(ultrawide(), on);
    check("connector 'DP-1'", p?.connector === 'DP-1');
    check("connectorType 'displayport'", p?.connectorType === 'displayport');
    check("pnpId 'SAM'", p?.pnpId === 'SAM');
    check('maxWidth 3440 and maxHeight 1440', p?.maxWidth === 3440 && p?.maxHeight === 1440);
    check('maxRefreshHz 100', p?.maxRefreshHz === 100);
    check("liveModeStatus 'read'", p?.liveModeStatus === 'read');
    check('liveWidth 2560 and liveHeight 1440', p?.liveWidth === 2560 && p?.liveHeight === 1440);
    check('liveRefreshHz 99.98', p?.liveRefreshHz === 99.98);
    check('exactly the ten fields', p !== null && Object.keys(p).length === 10);

    check('null without the display flag',
        displayRowParts(ultrawide(), flagsWithout('display')) === null);
    check('null for no flags at all', displayRowParts(ultrawide(), undefined) === null);
    check('null for an entry with no display section', displayRowParts(plainUsb(), on) === null);
    const nonObj = ultrawide();
    nonObj.sections.display = 'DP-1';
    check('null for a non-object section', displayRowParts(nonObj, on) === null);
    const arr = ultrawide();
    arr.sections.display = ['DP-1'];
    check('null for an array section', displayRowParts(arr, on) === null);
    check('null for a null device', displayRowParts(null, on) === null);

    const unk = ultrawide();
    unk.sections.display.connector_type = 'unknown';
    unk.sections.display.live_mode_status = 'unknown';
    const u = displayRowParts(unk, on);
    check("connector_type 'unknown' gives null", u?.connectorType === null);
    check("live_mode_status 'unknown' gives null", u?.liveModeStatus === null);
    const odd = ultrawide();
    odd.sections.display.connector_type = 'thunderbolt_video';
    odd.sections.display.live_mode_status = 'sleeping';
    const o = displayRowParts(odd, on);
    check("an unrecognized connector type 'thunderbolt_video' is kept verbatim",
        o?.connectorType === 'thunderbolt_video');
    check("an unrecognized live mode token 'sleeping' is kept verbatim",
        o?.liveModeStatus === 'sleeping');

    const noDrm = displayRowParts(ultrawide(), flagsWithout('drm'));
    check('without drm the live width, height and refresh are null',
        noDrm?.liveWidth === null && noDrm?.liveHeight === null
        && noDrm?.liveRefreshHz === null);
    check('without drm liveModeStatus is kept', noDrm?.liveModeStatus === 'read');
    check('without drm the top mode is kept', noDrm?.maxWidth === 3440);

    for (const bad of [0, -1, 1.5, NaN, Infinity, '3440']) {
        const s = ultrawide();
        s.sections.display.max_width_px = bad;
        s.sections.display.live_height_px = bad;
        const r = displayRowParts(s, on);
        check(`pixel count ${String(bad)} gives null`,
            r?.maxWidth === null && r?.liveHeight === null);
    }
    for (const bad of [0, -60, NaN, '60']) {
        const s = ultrawide();
        s.sections.display.max_refresh_hz = bad;
        check(`refresh ${String(bad)} gives null`,
            displayRowParts(s, on)?.maxRefreshHz === null);
    }
    const blank = ultrawide();
    blank.sections.display.connector = '';
    blank.sections.display.pnp_id = 7;
    const b = displayRowParts(blank, on);
    check('an empty connector and a non-string PnP ID give null',
        b?.connector === null && b?.pnpId === null);
}

// --- thunderboltRowParts -----------------------------------------------------

// Daemon-real fixtures (RESEARCH "Pattern 2" example).
function tbDock() {
    return {id: 'tb:0-1', category: 'thunderbolt_device', status: 'connected',
        headline: 'TB3 Dock',
        sections: {
            identity: {vendor_id: 0x8086, product_id: 0x1234},
            topology: {tb_route: '0-1', tb_depth: 1, via: 'typec:port0'},
            link: {speed_mbps: 40000, rx_lanes: 2, tx_lanes: 2, tb_generation: 3,
                tb_class: 'gen3_class', host_max_mbps: 40000, xdomain: false,
                authorized: true},
        }};
}

function tbSsd() {
    return {id: 'tb:0-301', category: 'thunderbolt_device', status: 'connected',
        headline: 'TB SSD',
        sections: {
            topology: {tb_route: '0-301', tb_depth: 2, parent_id: 'tb:0-1'},
            link: {speed_mbps: 40000, tb_generation: 3},
        }};
}

print('# entry-kinds — thunderboltRowParts');
{
    const on = flagsFrom(ALL_FEATURES);
    const p = thunderboltRowParts(tbDock(), on);
    check('the dock gives generation 3', p?.generation === 3);
    check("the dock gives tbClass 'gen3_class'", p?.tbClass === 'gen3_class');
    check('the dock gives hostMaxMbps 40000', p?.hostMaxMbps === 40000);
    check('the dock gives xdomain false', p?.xdomain === false);
    check('exactly the four fields', p !== null && Object.keys(p).length === 4);

    check('null without the thunderbolt flag',
        thunderboltRowParts(tbDock(), flagsWithout('thunderbolt')) === null);
    check('null for no flags at all', thunderboltRowParts(tbDock(), undefined) === null);
    const usb = plainUsb();
    usb.sections.link.tb_generation = 3;
    check('null for a usb_device, even with a tb_generation key',
        thunderboltRowParts(usb, on) === null);
    check('null for a display entry', thunderboltRowParts(ultrawide(), on) === null);
    const noLink = tbDock();
    delete noLink.sections.link;
    check('null for a Thunderbolt entry with no link section',
        thunderboltRowParts(noLink, on) === null);
    const badLink = tbDock();
    badLink.sections.link = 'gen3';
    check('null for a non-object link section', thunderboltRowParts(badLink, on) === null);
    check('null for a null device', thunderboltRowParts(null, on) === null);

    for (const bad of [0, -1, 2.5, NaN, '3']) {
        const d = tbDock();
        d.sections.link.tb_generation = bad;
        check(`tb_generation ${String(bad)} gives generation null`,
            thunderboltRowParts(d, on)?.generation === null);
    }
    const unk = tbDock();
    unk.sections.link.tb_class = 'unknown';
    check("tb_class 'unknown' gives tbClass null", thunderboltRowParts(unk, on)?.tbClass === null);
    const gen5 = tbDock();
    gen5.sections.link.tb_class = 'gen5_class';
    check("an unrecognized class token 'gen5_class' is kept verbatim",
        thunderboltRowParts(gen5, on)?.tbClass === 'gen5_class');
    const noHost = tbDock();
    noHost.sections.link.host_max_mbps = 0;
    check('host_max_mbps 0 gives null', thunderboltRowParts(noHost, on)?.hostMaxMbps === null);

    const s = thunderboltRowParts(tbSsd(), on);
    check('the tb:0-301 SSD gives generation 3 and tbClass null',
        s?.generation === 3 && s?.tbClass === null);
    check('the tb:0-301 SSD gives hostMaxMbps null and xdomain null',
        s?.hostMaxMbps === null && s?.xdomain === null);

    const peer = thunderboltRowParts(tbPeer(), on);
    check('a peer with xdomain true and no generation gives generation null',
        peer?.generation === null);
    check('the peer gives xdomain true', peer?.xdomain === true);
}

// --- Structural guards on the gettext consumers ------------------------------

print('# structure: the Thunderbolt row (TB-01)');
{
    const popover = readSource('usbee@bitcreed.us/src/popover.js');
    check('popover.js defines buildThunderboltBlock',
        popover.includes('function buildThunderboltBlock'));
    const menu = between(popover, 'function populateDeviceRowMenu(');
    check('populateDeviceRowMenu calls buildThunderboltBlock(detailBox, device, ctx)',
        menu.includes('buildThunderboltBlock(detailBox, device, ctx)'));
    check('buildThunderboltBlock comes after buildDisplayBlock',
        menu.indexOf('buildDisplayBlock(') >= 0
        && menu.indexOf('buildThunderboltBlock(') > menu.indexOf('buildDisplayBlock('));
    const block = between(popover, 'function buildThunderboltBlock(');
    check('buildThunderboltBlock reads thunderboltRowParts(device, ctx.kinds)',
        block.includes('thunderboltRowParts(device, ctx.kinds)'));
    check("buildThunderboltBlock uses _('Generation %d, %s')",
        block.includes("_('Generation %d, %s')"));
    check("buildThunderboltBlock maps the class through formatValueForKey('link.tb_class'",
        block.includes("formatValueForKey('link.tb_class'"));
    check('no template literal inside _( in buildThunderboltBlock',
        block.length > 0 && !/_\(\s*`/.test(block));
    check('popover.js names no Thunderbolt marketing generation',
        !/Thunderbolt [45]/.test(popover));
}

print('# structure: the display text (DSP-01, DSP-03, DSP-04)');
{
    const text = readSource('usbee@bitcreed.us/src/verdict-text.js');
    check('verdict-text.js exports displayVerdictText(verdict)',
        text.includes('export function displayVerdictText(verdict)'));
    check('verdict-text.js exports formatMode(width, height, hz)',
        text.includes('export function formatMode(width, height, hz)'));
    const fn = between(text, 'export function displayVerdictText(');
    for (const code of ['fine', 'below_monitor_maximum', 'adapter_limit', 'unknown_mode']) {
        check(`displayVerdictText has case '${code}':`, fn.includes(`case '${code}':`));
    }
    check("displayVerdictText uses _('DisplayPort on %d lanes')",
        fn.includes("_('DisplayPort on %d lanes')"));
    check('displayVerdictText falls back to the daemon summary',
        fn.includes('daemonText(verdict.summary)'));
    check('no template literal inside _( in displayVerdictText',
        fn.length > 0 && !/_\(\s*`/.test(fn));
    check('verdict-text.js still defines no Set', !text.includes('new Set('));
    check('verdict-text.js still imports no gi module', !/from\s+'gi:/.test(text));

    const popover = readSource('usbee@bitcreed.us/src/popover.js');
    check('popover.js defines buildDisplayBlock', popover.includes('function buildDisplayBlock'));
    const menu = between(popover, 'function populateDeviceRowMenu(');
    check('populateDeviceRowMenu calls buildDisplayBlock(detailBox, device, ctx)',
        menu.includes('buildDisplayBlock(detailBox, device, ctx)'));
    check('buildDisplayBlock comes after buildNetworkBlock',
        menu.indexOf('buildNetworkBlock(') >= 0
        && menu.indexOf('buildDisplayBlock(') > menu.indexOf('buildNetworkBlock('));
    const block = between(popover, 'function buildDisplayBlock(');
    check('buildDisplayBlock reads displayRowParts(device, ctx.kinds)',
        block.includes('displayRowParts(device, ctx.kinds)'));
    check('buildDisplayBlock renders the verdict through displayVerdictText(',
        block.includes('displayVerdictText('));
    check("buildDisplayBlock reads verdictOf(device, 'display')",
        block.includes("verdictOf(device, 'display')"));
    check('buildDisplayBlock never paints the display rows amber',
        block.length > 0 && !block.includes('usbee-detail-warning'));
    check('buildDisplayBlock adds no markup',
        block.length > 0 && !block.includes('use_markup') && !block.includes('set_markup'));
    check('no template literal inside _( in buildDisplayBlock',
        block.length > 0 && !/_\(\s*`/.test(block));
}


print('# structure: entry-kinds.js and its consumers');
{
    const policy = readSource('usbee@bitcreed.us/src/entry-kinds.js');
    check('entry-kinds.js source is readable', policy.length > 0);
    const code = policy.split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n');
    check('entry-kinds.js imports no resource or gi module',
        !/from\s+'(resource|gi):/.test(code));
    check('entry-kinds.js calls no gettext', !/\b_\(/.test(code));

    const popover = readSource('usbee@bitcreed.us/src/popover.js');
    check('popover.js gates the store entries', popover.includes('gateEntries('));
    check('popover.js reads the Features flags', popover.includes('kindFlags('));
    check('popover.js defines buildNetworkBlock',
        popover.includes('function buildNetworkBlock'));
    check('populateDeviceRowMenu calls buildNetworkBlock(detailBox, device, ctx)',
        between(popover, 'function populateDeviceRowMenu(')
            .includes('buildNetworkBlock(detailBox, device, ctx)'));
    check('rowFingerprint covers kinds: ctx.kinds',
        between(popover, 'function rowFingerprint(').includes('kinds: ctx.kinds'));

    const store = readSource('usbee@bitcreed.us/src/device-store.js');
    check('device-store.js feeds the tile the gated list',
        store.includes('gateEntries(this._devices'));
}

print('# structure: the network verdict text (NET-02)');
{
    const text = readSource('usbee@bitcreed.us/src/verdict-text.js');
    check('verdict-text.js exports networkLinkRowText(base, verdict, headlineOf)',
        text.includes('export function networkLinkRowText(base, verdict, headlineOf)'));
    const fn = between(text, 'export function networkLinkRowText(');
    check("networkLinkRowText has case 'usb_link_limits':",
        fn.includes("case 'usb_link_limits':"));
    check("networkLinkRowText has case 'below_adapter_maximum':",
        fn.includes("case 'below_adapter_maximum':"));
    check('networkLinkRowText calls limitingHubText(facts, headlineOf)',
        fn.includes('limitingHubText(facts, headlineOf)'));
    check("verdict-text.js has _('Limited by the hub %s') exactly once",
        text.split("_('Limited by the hub %s')").length === 2);
    check('no template literal inside _( in networkLinkRowText',
        fn.length > 0 && !/_\(\s*`/.test(fn));
    check('verdict-text.js still defines no code Set', !text.includes('new Set('));

    const popover = readSource('usbee@bitcreed.us/src/popover.js');
    const block = between(popover, 'function buildNetworkBlock(');
    check('buildNetworkBlock composes the row through networkLinkRowText(',
        block.includes('networkLinkRowText('));
    check("buildNetworkBlock reads verdictOf(device, 'network')",
        block.includes("verdictOf(device, 'network')"));
    check('buildNetworkBlock never paints the network rows amber',
        block.length > 0 && !block.includes('usbee-detail-warning'));
    check('no template literal inside _( in buildNetworkBlock',
        block.length > 0 && !/_\(\s*`/.test(block));
}

// --- anchorOf / groupOrder (DSP-02, TB-02, D-10, D-12) -----------------------

// Daemon-real topology (RESEARCH F2 and "Pattern 2"): the port's `via` names
// the router BEHIND it, the display's `via` names its port, and Thunderbolt
// entries carry no `via`, only route, depth and parent_id.
function gPort() {
    return {id: 'typec:port0', category: 'typec_port', status: 'connected',
        headline: 'USB-C Port 0',
        sections: {topology: {via: 'tb:0-1'}, typec: {dp_lanes: 4}}};
}

function gDock() {
    return {id: 'tb:0-1', category: 'thunderbolt_device', status: 'connected',
        headline: 'TB3 Dock',
        sections: {topology: {tb_route: '0-1', tb_depth: 1}}};
}

function gSsd() {
    return {id: 'tb:0-301', category: 'thunderbolt_device', status: 'connected',
        headline: 'TB SSD',
        sections: {topology: {tb_route: '0-301', tb_depth: 2, parent_id: 'tb:0-1'}}};
}

function gScreen() {
    return {id: 'drm:card0-DP-1', category: 'display', status: 'connected',
        headline: 'LS34A650U',
        sections: {topology: {via: 'typec:port0'}}};
}

function gUsbX() {
    return {id: 'usb:1-1', category: 'usb_device', status: 'connected',
        headline: 'Keyboard', sections: {topology: {parent_id: 'usb:1'}}};
}

// A dock with its own xHCI (consumer spec section 7): the USB tree top
// carries `via`. usbeehive 0.13.0 never publishes this shape.
function gXhciHub() {
    return {id: 'usb:3', category: 'hub', status: 'connected',
        headline: 'Dock hub', sections: {topology: {via: 'tb:0-1'}}};
}

function gXhciDisk() {
    return {id: 'usb:3-1', category: 'usb_device', status: 'connected',
        headline: 'Dock disk', sections: {topology: {parent_id: 'usb:3'}}};
}

function mapOf(list) {
    return new Map(list.map(d => [d.id, d]));
}

function idsOf(list) {
    return list.map(d => d.id);
}

function sameIdSet(a, b) {
    return JSON.stringify([...idsOf(a)].sort()) === JSON.stringify([...idsOf(b)].sort());
}

const noIssue = () => false;

print('# entry-kinds — anchorOf');
{
    const all = mapOf([gPort(), gDock(), gSsd(), gScreen()]);
    check('a typec_port never has an anchor (its via is downstream)',
        anchorOf(gPort(), all) === null);
    check("a display anchors to the port its via names: 'typec:port0'",
        anchorOf(gScreen(), all) === 'typec:port0');
    check('a display whose port the store does not hold has no anchor',
        anchorOf(gScreen(), mapOf([gScreen()])) === null);
    const bare = gScreen();
    delete bare.sections.topology.via;
    check('a display without via has no anchor (D-10, no guess)',
        anchorOf(bare, all) === null);

    check("the dock anchors to the port whose via names it: 'typec:port0'",
        anchorOf(gDock(), all) === 'typec:port0');
    check("a device behind the dock anchors to the port: 'typec:port0'",
        anchorOf(gSsd(), all) === 'typec:port0');
    const noPort = mapOf([gDock(), gSsd()]);
    check("without the port, the SSD anchors to its chain top 'tb:0-1'",
        anchorOf(gSsd(), noPort) === 'tb:0-1');
    check('without the port, the chain top itself has no anchor',
        anchorOf(gDock(), noPort) === null);

    const xhci = mapOf([gPort(), gDock(), gXhciHub(), gXhciDisk()]);
    check("an own-xHCI dock hub (via on the tree top) anchors to 'typec:port0'",
        anchorOf(gXhciHub(), xhci) === 'typec:port0');
    check("a device in that USB tree anchors to 'typec:port0'",
        anchorOf(gXhciDisk(), xhci) === 'typec:port0');
    const xhciNoPort = mapOf([gDock(), gXhciHub(), gXhciDisk()]);
    check("without the port, that USB tree anchors to the router 'tb:0-1'",
        anchorOf(gXhciDisk(), xhciNoPort) === 'tb:0-1');
    check('a USB entry with no via anywhere on its tree has no anchor',
        anchorOf(gUsbX(), mapOf([gUsbX(), gPort(), gDock()])) === null);
    const lostVia = gXhciHub();
    lostVia.sections.topology.via = 'tb:9-9';
    check('a USB via the store does not hold gives no anchor',
        anchorOf(lostVia, mapOf([lostVia, gPort()])) === null);
    check('an unknown category has no anchor',
        anchorOf({id: 'x:1', category: 'future_kind',
            sections: {topology: {via: 'typec:port0'}}}, all) === null);
    check('a non-object entry has no anchor', anchorOf(null, all) === null);
    check('a missing byId map gives no anchor and does not throw',
        anchorOf(gSsd(), undefined) === null);

    const tbA = {id: 'tb:a', category: 'thunderbolt_device',
        sections: {topology: {parent_id: 'tb:b'}}};
    const tbB = {id: 'tb:b', category: 'thunderbolt_device',
        sections: {topology: {parent_id: 'tb:a'}}};
    check('a cyclic Thunderbolt parent_id chain gives null',
        anchorOf(tbA, mapOf([tbA, tbB])) === null);
    const usbA = {id: 'usb:c1', category: 'usb_device',
        sections: {topology: {parent_id: 'usb:c2'}}};
    const usbB = {id: 'usb:c2', category: 'hub',
        sections: {topology: {parent_id: 'usb:c1', via: 'tb:0-1'}}};
    check('a cyclic USB parent_id chain gives null',
        anchorOf(usbA, mapOf([usbA, usbB, gDock(), gPort()])) === null);

    const chain = [];
    for (let i = 0; i < 20; i++) {
        chain.push({id: `tb:n${i}`, category: 'thunderbolt_device',
            sections: {topology: i === 0 ? {} : {parent_id: `tb:n${i - 1}`}}});
    }
    const chainMap = mapOf(chain);
    check("a short Thunderbolt chain reaches its top 'tb:n0'",
        anchorOf(chain[3], chainMap) === 'tb:n0');
    check('a chain longer than MAX_TREE_WALK gives null',
        anchorOf(chain[19], chainMap) === null);
}

print('# entry-kinds — groupOrder');
{
    const all = mapOf([gPort(), gDock(), gSsd(), gScreen(), gUsbX()]);

    const plain = [gPort(), gDock(), gSsd(), gScreen()];
    const a = groupOrder(plain, all, noIssue);
    check('port, dock, ssd, screen (the RESEARCH expected order)',
        JSON.stringify(idsOf(a.devices))
            === JSON.stringify(['typec:port0', 'tb:0-1', 'tb:0-301', 'drm:card0-DP-1']));
    check('the plain case returns a permutation', sameIdSet(a.devices, plain));

    const mixed = [gScreen(), gPort(), gUsbX(), gDock(), gSsd()];
    const b = groupOrder(mixed, all, noIssue);
    check('roots in input order, members in input order after their root',
        JSON.stringify(idsOf(b.devices)) === JSON.stringify(
            ['typec:port0', 'drm:card0-DP-1', 'tb:0-1', 'tb:0-301', 'usb:1-1']));
    check('anchors maps the dock, the SSD and the screen to the port',
        b.anchors.get('tb:0-1') === 'typec:port0'
        && b.anchors.get('tb:0-301') === 'typec:port0'
        && b.anchors.get('drm:card0-DP-1') === 'typec:port0');
    check('anchors holds no entry for the port or the unrelated USB device',
        !b.anchors.has('typec:port0') && !b.anchors.has('usb:1-1'));
    check('the mixed case returns a permutation', sameIdSet(b.devices, mixed));

    const lifted = [gUsbX(), gPort(), gDock(), gSsd(), gScreen()];
    const c = groupOrder(lifted, all, d => d.id === 'drm:card0-DP-1');
    check('an issue on one member lifts the whole port group',
        JSON.stringify(idsOf(c.devices)) === JSON.stringify(
            ['typec:port0', 'tb:0-1', 'tb:0-301', 'drm:card0-DP-1', 'usb:1-1']));
    const d = groupOrder(lifted, all, noIssue);
    check('with no issue the groups keep their input order (stable)',
        JSON.stringify(idsOf(d.devices)) === JSON.stringify(
            ['usb:1-1', 'typec:port0', 'tb:0-1', 'tb:0-301', 'drm:card0-DP-1']));
    check('the issue case returns a permutation', sameIdSet(c.devices, lifted));

    const filtered = [gDock(), gSsd(), gScreen()];
    const e = groupOrder(filtered, all, noIssue);
    check('with the port filtered away its members stay ungrouped',
        JSON.stringify(idsOf(e.devices))
            === JSON.stringify(['tb:0-1', 'tb:0-301', 'drm:card0-DP-1']));
    check('with the port filtered away anchors is empty for them',
        e.anchors.size === 0);
    check('the filtered case returns a permutation', sameIdSet(e.devices, filtered));

    const xhci = [gXhciDisk(), gPort(), gXhciHub(), gDock()];
    const f = groupOrder(xhci, mapOf(xhci), noIssue);
    check('an own-xHCI dock tree groups under the router port',
        JSON.stringify(idsOf(f.devices))
            === JSON.stringify(['typec:port0', 'usb:3-1', 'usb:3', 'tb:0-1']));

    const g = groupOrder('not a list', all, noIssue);
    check('a non-array gives an empty list',
        Array.isArray(g.devices) && g.devices.length === 0);
    check('a non-array gives an empty anchors map',
        g.anchors instanceof Map && g.anchors.size === 0);
    const h = groupOrder([], all, noIssue);
    check('an empty list gives an empty list', h.devices.length === 0);
}

print('# structure: grouped rows in popover.js and stylesheet.css (DSP-02, TB-02)');
{
    const popover = readSource('usbee@bitcreed.us/src/popover.js');
    check('popover.js orders the list through groupOrder(',
        popover.includes('groupOrder('));
    check('popover.js defines function applyRowGrouping(row, isMember)',
        popover.includes('function applyRowGrouping(row, isMember)'));
    check('applyRowGrouping(row, is called in both render paths',
        popover.split('applyRowGrouping(row,').length - 1 >= 2);
    check('rowFingerprint covers anchor: ctx.anchors',
        between(popover, 'function rowFingerprint(').includes('anchor: ctx.anchors'));
    check('both render paths keep issues: devices.filter(hasIssue).length',
        popover.split('issues: devices.filter(hasIssue).length').length - 1 >= 2);
    check('applyRowHeader keeps its signature',
        popover.includes('function applyRowHeader(row, device)'));

    const css = readSource('usbee@bitcreed.us/stylesheet.css');
    check('stylesheet.css defines .usbee-device-row-child',
        css.includes('.usbee-device-row-child'));
    check('a grouped warning row keeps the indent',
        css.includes('.usbee-device-row-child.usbee-row-warning'));

    const linkVerdict = readSource('usbee@bitcreed.us/src/link-verdict.js');
    check('link-verdict.js exports MAX_TREE_WALK',
        linkVerdict.includes('export const MAX_TREE_WALK'));
}

print('# structure: the data_link family and the cable trust row (TB-03, D-13)');
{
    const text = readSource('usbee@bitcreed.us/src/verdict-text.js');
    const dataLink = between(text, 'export function dataLinkRowText(verdict)');
    check('dataLinkRowText keeps its one-parameter signature',
        text.includes('export function dataLinkRowText(verdict)'));
    for (const code of ['cable_limit', 'host_limit', 'device_limit', 'hub_limit',
        'degraded', 'unknown_cable', 'cable_contradicts_active',
        'blocked_by_security', 'host_to_host']) {
        check(`dataLinkRowText has case '${code}':`,
            dataLink.includes(`case '${code}':`));
    }
    check("the cable_limit key _('Cable data limit') is kept",
        dataLink.includes("_('Cable data limit')"));
    check("the family key is _('Data link')", dataLink.includes("_('Data link')"));
    check('degraded reuses the companion-missing msgid',
        dataLink.includes('facts.companion_missing === true')
        && dataLink.includes("_('The SuperSpeed half of the hub above did not connect; only its USB 2 half is linked')"));
    check('an unknown data_link code shows the daemon summary',
        dataLink.includes('daemonText(verdict.summary)'));
    // WR-04: a single-lane peer link must not read "over 1 lanes".
    check("host_to_host words one lane as _('Host-to-host link at %s over 1 lane')",
        /lanes === 1\)[\s\S]{0,200}_\('Host-to-host link at %s over 1 lane'\)/.test(dataLink));
    check('the %d lanes msgid is only used above one lane',
        /lanes > 1\)[\s\S]{0,300}_\('Host-to-host link at %s over %d lanes'\)/.test(dataLink)
        && !/lanes > 0\)/.test(dataLink));

    const flags = between(text, 'export function trustFlagText(code)');
    for (const code of ['zero_vid', 'vid_unknown', 'reserved_bits',
        'invalid_vdo_version', 'invalid_termination', 'epr_with_20v_max',
        'reserved_latency', 'reserved_speed', 'reserved_current']) {
        check(`trustFlagText has case '${code}':`, flags.includes(`case '${code}':`));
    }
    check('verdict-text.js exports trustStateText(state)',
        text.includes('export function trustStateText(state)'));
    check('verdict-text.js exports cableTrustVerdictText(verdict)',
        text.includes('export function cableTrustVerdictText(verdict)'));
    check("trustStateText has case 'not_read':",
        between(text, 'export function trustStateText(state)').includes("case 'not_read':"));
    check("verdictNotificationText has a family === 'cable_trust' branch",
        between(text, 'export function verdictNotificationText(')
            .includes("family === 'cable_trust'"));
    check('the epr_contradiction text reads cable_max_vbus_mv',
        between(text, 'export function cableTrustVerdictText(verdict)')
            .includes("'cable_max_vbus_mv'"));
    check('no template literal inside _( in verdict-text.js',
        !/_\(\s*`/.test(text));
    check('verdict-text.js still defines no code Set', !text.includes('new Set('));

    const popover = readSource('usbee@bitcreed.us/src/popover.js');
    check("popover.js renders data_link on the carrying entry: verdictOf(device, 'data_link')",
        popover.includes("verdictOf(device, 'data_link')"));
    check('the port keeps dataLinkRowText(dataLinkForPort(device, ctx.byId))',
        popover.includes('dataLinkRowText(dataLinkForPort(device, ctx.byId))'));
    const trustRow = between(popover, 'function buildTrustRow(');
    check('buildTrustRow states the trust state through trustStateText(',
        trustRow.includes('trustStateText('));
    check('buildTrustRow reads epr_contradiction through cableTrustVerdictText(',
        trustRow.includes('cableTrustVerdictText('));
    check("buildTrustRow reads the cable_trust verdict",
        trustRow.includes("verdictOf(device, 'cable_trust')"));
    const order = between(popover, 'const TRUST_FLAG_ORDER', ';');
    check("TRUST_FLAG_ORDER lists 'reserved_current'", order.includes("'reserved_current'"));
    check('TRUST_FLAG_ORDER lists all nine codes',
        (order.match(/'[a-z0-9_]+'/g) ?? []).length === 9);
}

// --- entryAllowed / verdictAllowed (WR-03) -------------------------------------

print('# entry-kinds — entryAllowed and verdictAllowed share the gate tables');
{
    const all = flagsFrom(ALL_FEATURES);
    const none = flagsFrom([]);
    const monitor = {id: 'drm:card1-DP-1', category: 'display', sections: {}};
    const dock = {id: 'tb:0-1', category: 'thunderbolt_device', sections: {}};
    const disk = {id: 'usb:1', category: 'usb_device', sections: {}};
    check('a display is allowed with display listed', entryAllowed(monitor, all));
    check('a display is dropped without display', !entryAllowed(monitor, none));
    check('a Thunderbolt router is dropped without thunderbolt', !entryAllowed(dock, none));
    check('a USB device is never gated', entryAllowed(disk, none));
    check('a non-object entry is kept, as in gateEntries', entryAllowed(null, none));
    check('non-flags gate everything', !entryAllowed(monitor, 'nope'));
    for (const family of ['network', 'display', 'data_link', 'cable_trust', 'fault']) {
        check(`verdict family ${family} needs its Feature`,
            verdictAllowed(family, 'x', all) && !verdictAllowed(family, 'x', none));
    }
    check('below_adapter_maximum also needs ethtool',
        !verdictAllowed('network', 'below_adapter_maximum', flagsWithout('ethtool'))
        && verdictAllowed('network', 'below_adapter_maximum', all));
    check('an ungated family is always allowed',
        verdictAllowed('data_rate', 'below_capability', none));
    check('over_current is allowed with verdict:fault listed',
        verdictAllowed('fault', 'over_current', flagsFrom(['verdict:fault'])));
    check('over_current is dropped without verdict:fault',
        !verdictAllowed('fault', 'over_current', flagsWithout('verdict:fault')));
}

print('# structure: the fault notification (FLT-01, D-02, D-04)');
{
    // The body's count boundary and plural choice are run by
    // tests/shell-text.test.js (review 08 WR-02); these guard the wiring.
    const text = readSource('usbee@bitcreed.us/src/verdict-text.js');
    check('verdict-text.js imports ngettext from the extension resource',
        text.includes("import {gettext as _, ngettext} from 'resource:///org/gnome/shell/extensions/extension.js';"));
    const fault = between(text, "family === 'fault'", '// Any other family');
    check("verdictNotificationText has a family === 'fault' branch for over_current",
        fault.includes("verdict?.code === 'over_current'"));
    check("the finding is _('Over-current fault')",
        fault.includes("_('Over-current fault')"));
    check('the body reads the over_current_count fact',
        fault.includes("numberFact(factsOf(verdict), 'over_current_count')"));
    check('the body counts through ngettext',
        fault.includes('ngettext(') && fault.includes('.format(count)'));
    check('the title reuses the port and headline msgids',
        fault.includes("_('USB-C Port %d — %s').format(portNumber, finding)")
        && fault.includes("_('%s — %s').format(headline, finding)"));
    check('the fault branch reads neither summary nor detail',
        fault !== '' && !fault.includes('summary') && !fault.includes('detail'));
    check('no template literal inside ngettext( in verdict-text.js',
        !/ngettext\(\s*`/.test(text));

    const prefs = readSource('usbee@bitcreed.us/prefs.js');
    check("prefs.js labels a fault mute _('Fault warnings muted')",
        /case 'fault':[\s\S]{0,200}_\('Fault warnings muted'\)/.test(prefs));
}

print('# structure: the store answers the gate for dbus-client.js (WR-03)');
{
    const store = readSource('usbee@bitcreed.us/src/device-store.js');
    check('DeviceStore.entryAllowed goes through entry-kinds entryAllowed',
        /entryAllowed\(entry\) \{\s*return entryAllowed\(entry, kindFlags\(/.test(store));
    check('DeviceStore.verdictAllowed goes through entry-kinds verdictAllowed',
        /verdictAllowed\(family, code\) \{\s*return verdictAllowed\(family, code, kindFlags\(/
            .test(store));
}

// --- countsAsUsbDevice (WR-05) ---------------------------------------------------

print('# entry-kinds — countsAsUsbDevice');
{
    for (const category of ['usb_device', 'hub', 'typec_port', 'some_future_kind'])
        check(`${category} counts as a USB device`, countsAsUsbDevice({category}));
    for (const category of ['display', 'thunderbolt_device', 'thunderbolt_peer'])
        check(`${category} does not count as a USB device`, !countsAsUsbDevice({category}));
    check('a non-object never counts', !countsAsUsbDevice(null) && !countsAsUsbDevice('x'));
}

print('# structure: the header counts every listed row (WR-05, D-09)');
{
    const popover = readSource('usbee@bitcreed.us/src/popover.js');
    const populate = between(popover, 'export function populateDeviceRows(');
    const inPlace = between(popover, 'export function updateDeviceRowsInPlace(');
    for (const [name, body] of [['populateDeviceRows', populate],
        ['updateDeviceRowsInPlace', inPlace]]) {
        check(`${name} counts every listed row: count: devices.length,`,
            body.includes('count: devices.length,'));
        check(`${name} returns usbOnly: devices.every(countsAsUsbDevice)`,
            body.includes('usbOnly: devices.every(countsAsUsbDevice),'));
        check(`${name} keeps issues: devices.filter(hasIssue).length`,
            body.includes('issues: devices.filter(hasIssue).length'));
    }
    check('the empty path returns {count: 0, usbOnly: true, issues: 0}',
        populate.includes('{count: 0, usbOnly: true, issues: 0}'));
    check('popover.js no longer filters the count down to USB devices',
        !popover.includes('devices.filter(countsAsUsbDevice)'));

    // The header wording itself is run by tests/shell-text.test.js
    // (popoverHeaderText, review 08 WR-02); here only the wiring.
    const tileSrc = readSource('usbee@bitcreed.us/src/tile.js');
    const header = between(tileSrc, '    _setHeader(', '\n    }\n');
    check('tile.js imports popoverHeaderText from ./device-store.js',
        tileSrc.includes("import {popoverHeaderText} from './device-store.js';"));
    check('_setHeader takes usbOnly', header.includes('_setHeader(n, issues, usbOnly = true)'));
    check('_setHeader takes its title and subtitle from popoverHeaderText',
        header.includes('const {title, subtitle} = popoverHeaderText(n, issues, usbOnly);')
        && header.includes("this.menu.setHeader('drive-harddisk-usb-symbolic', title, subtitle);"));
    check('no hard-coded singular msgid for one USB device',
        !tileSrc.includes("_('1 USB device')")
        && !readSource('usbee@bitcreed.us/src/device-store.js').includes("_('1 USB device')"));
    check('the rebuild path passes usbOnly from populateDeviceRows',
        tileSrc.includes('usbOnly = result.usbOnly;')
        && tileSrc.includes('this._setHeader(n, issues, usbOnly)'));
    check('both in-place callers pass result.usbOnly',
        tileSrc.split('this._setHeader(result.count, result.issues, result.usbOnly)').length - 1
            === 2);

    const store = readSource('usbee@bitcreed.us/src/device-store.js');
    const tile = between(store, 'export function deriveTileText(');
    check('deriveTileText Tier 3 still counts only USB devices',
        /const attached = devices\.filter\(d => d\.status !== 'empty'\s*&& countsAsUsbDevice\(d\)\)/
            .test(tile));
}

// --- groupInsertIndex / groupsContiguous (WR-02) ------------------------------

print('# entry-kinds — groupInsertIndex');
{
    // The review's example: survivors [A(issue), B, Port], a Thunderbolt
    // router with a warning appears behind Port. groupOrder gives
    // [A, Port, TB, B], so TB's index is 2; inserting there would list it
    // under B. It belongs right after Port.
    const anchors = new Map([['tb', 'port']]);
    check('a new member goes right after its root row, not at its sorted index',
        groupInsertIndex(['a', 'b', 'port'], 'tb', 2, anchors) === 3);
    const grouped = new Map([['m1', 'port'], ['m2', 'port'], ['m3', 'port']]);
    check('a new member goes after the members already under its root',
        groupInsertIndex(['port', 'm1', 'm2', 'x'], 'm3', 1, grouped) === 3);
    check('a new root is never inserted inside a group',
        groupInsertIndex(['port', 'm1', 'm2', 'x'], 'new', 1, grouped) === 3);
    check('a new root at a group boundary keeps its index',
        groupInsertIndex(['port', 'm1', 'x'], 'new', 2, grouped) === 2);
    check('a member whose root is not listed falls back to its index',
        groupInsertIndex(['a', 'b'], 'tb', 1, anchors) === 1);
    check('an index past the end clamps to the end',
        groupInsertIndex(['a'], 'n', 9, new Map()) === 1);
    check('a malformed list or map never throws',
        groupInsertIndex(null, 'n', 0, null) === 0);
}

print('# entry-kinds — groupsContiguous');
{
    const anchors = new Map([['tb', 'port'], ['m', 'port']]);
    check('root then its members is contiguous',
        groupsContiguous(['a', 'port', 'tb', 'm', 'b'], anchors));
    check('a member under an unrelated row is not',
        !groupsContiguous(['a', 'b', 'tb', 'port'], anchors));
    check('a member split from its group by a root is not',
        !groupsContiguous(['port', 'tb', 'x', 'm'], anchors));
    check('a member before its root is not',
        !groupsContiguous(['tb', 'port'], anchors));
    check('no members is contiguous', groupsContiguous(['a', 'b'], new Map()));
    check('a malformed list is treated as contiguous', groupsContiguous(null, anchors));
}

print('# structure: the in-place refresh keeps groups together (WR-02)');
{
    const popover = readSource('usbee@bitcreed.us/src/popover.js');
    const inPlace = between(popover, 'export function updateDeviceRowsInPlace(');
    check('updateDeviceRowsInPlace places new rows with groupInsertIndex',
        inPlace.includes('groupInsertIndex('));
    check('updateDeviceRowsInPlace rebuilds when groupsContiguous fails',
        /if \(!groupsContiguous\([\s\S]*?\)\)\s*return populateDeviceRows\(/.test(inPlace));
}

// --- Summary -----------------------------------------------------------------
print('');
if (failures === 0)
    print('ALL TESTS PASSED');
else
    print(`${failures} ASSERTION(S) FAILED`);

System.exit(failures === 0 ? 0 : 1);
