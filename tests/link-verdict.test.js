// SPDX-License-Identifier: GPL-3.0-or-later
// tests/link-verdict.test.js
//
// Unit tests of src/link-verdict.js: rate formatting, how the data_rate
// verdict becomes the Link block's tokens, the Capability row, hub and
// alt-mode facts, headline resolution, the built-in filter, the USB ID row,
// the PDO ceiling marker, the tile capability brand and ranking, the tile's
// "slower than it can go" predicate and count (quick task 261209-l9j), the
// verdict color classes, and the topology and data_link helpers.
//
// Every fixture is a Devices6 store entry: the six core strings plus the
// unpacked `sections` object that src/wire-unpack.js produces. No fixture
// uses the earlier flat shape (MIG-11).
//
// Runtime: plain GJS, NOT node:test (see tests/forward-compat.test.js for
// why). link-verdict.js imports only src/wire-unpack.js and
// src/rate-ignores.js, which import nothing, so it loads under bare gjs in CI.
//
// Run from the repo root:
//     gjs -m tests/link-verdict.test.js
// Exit status is non-zero if any assertion fails.

import System from 'system';
import GLib from 'gi://GLib';

import {
    countActionableBelowCapability, dataLinkForPort, deriveAltMode,
    deriveCapabilityTile, deriveHubInfo, deriveLinkInfo, deriveTopologyInfo,
    formatCapabilityBrand, formatRate, formatUsbId, hasLinkIssue,
    isActionableBelowCapability, isBandwidthInsensitive, isBuiltInDevice, maxPdoIndex,
    rateCaptionStyleClass,
    resolveHeadline, showsRateIgnoreSwitch, usbIdRowText, verdictStyleClass,
} from '../usbee@bitcreed.us/src/link-verdict.js';
import * as linkVerdict from '../usbee@bitcreed.us/src/link-verdict.js';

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

function throws(fn) {
    try {
        fn();
        return false;
    } catch {
        return true;
    }
}

// --- Fixtures ---------------------------------------------------------------
// Devices6 store entries. The shapes and values come from the live probe of
// usbeehive 0.13.0 on the project's reference machine (05-RESEARCH.md, "Live
// Devices6 payload") and from DBUS-V6-DESIGN-SPEC.md section 12. Numbers are
// numbers and flags are booleans, as the daemon sends them; a key the daemon
// does not know is absent, never 0 or ''.

function device({
    id = 'usb:1-1', category = 'usb_device', status = 'connected',
    headline = 'A Device', subtitle = '', icon = '', sections = {},
} = {}) {
    return {id, category, status, headline, subtitle, icon, sections};
}

// One verdict envelope (design spec 7.1).
function verdict(family, code, severity, culprit, facts = {}, summary = '') {
    return {family, code, severity, culprit, summary, facts,
        since_generation: 1};
}

const dataRate = (code, severity, culprit, facts) =>
    verdict('data_rate', code, severity, culprit, facts);

// The common case: a USB 2 device with no BOS descriptor, so the daemon
// publishes no data_rate verdict at all.
const noBos = () => device({
    id: 'usb:5-2.4.1',
    headline: 'Dell USB Keyboard',
    sections: {
        identity: {vendor: 'Dell', product: 'Dell USB Keyboard',
            vendor_id: 0x413c, product_id: 0x2113, serial: 'ABC',
            mount: 'removable'},
        link: {speed_mbps: 480, usb_version: '2.1', bos_suppressed: false},
        power: {source: 'bus', declared_max_ma: 100},
    },
});

// Live usb:5-2.1.1, the RTL8153 NIC: SuperSpeed-capable, linked at High
// Speed, vendor floor 480. The daemon says only the USB 2 half of the hub
// above enumerated (companion_missing). Informational, NOT a warning.
const belowCapability = () => device({
    id: 'usb:5-2.1.1',
    headline: 'USB 10/100/1000 LAN',
    sections: {
        identity: {device_class: 'network_wired', vendor: 'Realtek',
            product: 'USB 10/100/1000 LAN', vendor_id: 3034,
            product_id: 33107, driver: 'r8152', drivers: ['r8152'],
            mount: 'removable',
            product_db: 'RTL8153 Gigabit Ethernet Adapter'},
        link: {speed_mbps: 480, usb_version: '2.1',
            capable_speed_mbps: 5000, functional_floor_mbps: 480,
            bos_suppressed: false},
        topology: {parent_id: 'usb:5-2.1', hub_depth_raw: 2,
            hub_depth_external: 2, port_id: '5-2.1-port1'},
        power: {source: 'bus', declared_max_ma: 350},
        kernel: {quirks: ['no_lpm']},
        verdicts: [dataRate('below_capability', 'info', 'unknown', {
            negotiated_mbps: 480, capable_mbps: 5000,
            functional_floor_mbps: 480, companion_missing: true,
        })],
    },
});

// Live usb:5-2, the RTS5411 hub whose SuperSpeed companion never trained.
// Self-powered, so it publishes no bus-power budget and no hub_power verdict.
const hubWithDeadCompanion = () => device({
    id: 'usb:5-2',
    category: 'hub',
    headline: '4-Port USB 2.0 Hub',
    sections: {
        identity: {vendor: 'Realtek', product: '4-Port USB 2.0 Hub',
            vendor_id: 0x0bda, product_id: 0x5411,
            container_id: 'f1adf5ec-1150-0540-91ec-71ca7101b6a2',
            product_db: 'RTS5411 Hub'},
        link: {speed_mbps: 480, usb_version: '2.1',
            capable_speed_mbps: 5000, functional_floor_mbps: 12,
            bos_suppressed: false},
        topology: {port_id: 'usb5-port2', peer_port_id: 'usb6-port2',
            peer_port_state: 'not_attached', connect_type: 'hotplug',
            hub_ports_total: 4, hub_ports_used: 2,
            hub_power_committed_ma: 100, hub_depth_raw: 0,
            hub_depth_external: 0},
        power: {source: 'self'},
        verdicts: [dataRate('below_capability', 'info', 'unknown', {
            negotiated_mbps: 480, capable_mbps: 5000,
            functional_floor_mbps: 12, companion_missing: true,
        })],
    },
});

// Live usb:5-2.4, a bus-powered keyboard hub well within its budget.
const keyboardHub = () => device({
    id: 'usb:5-2.4',
    category: 'hub',
    headline: 'Dell USB Keyboard Hub',
    sections: {
        topology: {hub_depth_external: 1, hub_depth_raw: 1,
            hub_ports_total: 3, hub_ports_used: 3,
            hub_power_budget_ma: 500, hub_power_committed_ma: 218,
            parent_id: 'usb:5-2', port_id: '5-2-port4'},
        verdicts: [verdict('hub_power', 'within_budget', 'info', 'none',
            {budget_ma: 500, committed_ma: 218})],
    },
});

// The ICY BOX enclosure: SuperSpeed-capable and actually linked at 5000, so
// the daemon says at_capability. The only live at_capability shape, and it
// renders uncolored.
const atCapability = () => device({
    id: 'usb:2-1',
    headline: 'ICY BOX IB-1817M-C31',
    sections: {
        link: {speed_mbps: 5000, usb_version: '3.1',
            capable_speed_mbps: 5000, bos_suppressed: false},
        power: {source: 'self'},
        verdicts: [dataRate('at_capability', 'info', 'none',
            {negotiated_mbps: 5000, capable_mbps: 5000})],
    },
});

// The actionable case: linked below the device's own floor, behind a hub
// the daemon names.
const degraded = () => device({
    id: 'usb:3-1.2',
    headline: 'Fast Disk',
    sections: {
        link: {speed_mbps: 480, usb_version: '3.2',
            capable_speed_mbps: 10000, capable_gen: 'gen2x1',
            functional_floor_mbps: 5000, bos_suppressed: false},
        topology: {parent_id: 'usb:3-1', hub_depth_raw: 1,
            hub_depth_external: 1},
        verdicts: [dataRate('degraded', 'warning', 'hub', {
            negotiated_mbps: 480, capable_mbps: 10000,
            functional_floor_mbps: 5000, limiting_hub_id: 'usb:3-1',
        })],
    },
});

// --- formatRate -------------------------------------------------------------

print('# formatRate — the shared Mbit/s → human renderer');
{
    check('480 renders as Mb/s', formatRate(480) === '480 Mb/s');
    check('5000 renders without a trailing .0', formatRate(5000) === '5 Gb/s');
    check('1500 keeps one decimal', formatRate(1500) === '1.5 Gb/s');
    check('10000 rounds to whole Gb/s', formatRate(10000) === '10 Gb/s');
    check('40000 rounds to whole Gb/s', formatRate(40000) === '40 Gb/s');
    // A zero rate is "nothing to say": the caller renders no row rather
    // than "0 Mb/s".
    check('0 renders nothing', formatRate(0) === '');
    check('negative renders nothing', formatRate(-1) === '');
    check('NaN renders nothing', formatRate(Number.NaN) === '');
    check('undefined renders nothing', formatRate(undefined) === '');
}

// --- Verdict composition ----------------------------------------------------

print('# deriveLinkInfo — the data_rate verdict, read and not derived');
{
    const info = deriveLinkInfo(noBos());
    check('no verdict: verdict is null', info.verdict === null);
    check('no verdict: severity is null', info.severity === null);
    check('no verdict: not a warning', info.isWarning === false);
    check('no verdict: no culprit', info.culprit === null);
    check('no verdict: dataRate is null', info.dataRate === null);
    check('no BOS: no capability', info.capableMbps === null
        && info.capableText === '');
    check('no BOS: no floor', info.floorMbps === null && info.floorText === '');
    check('no BOS: rate still renders', info.negotiatedMbps === 480
        && info.rateText === '480 Mb/s');
    check('the USB version is read from link.usb_version',
        info.usbVersion === '2.1');
}
{
    const info = deriveLinkInfo(belowCapability());
    check('below_capability: code read', info.verdict === 'below_capability');
    check('below_capability: severity read', info.severity === 'info');
    // THE rule (BOS spec section 6): capable > negotiated is NOT a warning.
    check('below_capability is NOT a warning', info.isWarning === false);
    check('the capability renders through formatRate',
        info.capableMbps === 5000 && info.capableText === '5 Gb/s');
    check('the floor is the typed link.functional_floor_mbps',
        info.floorMbps === 480 && info.floorText === '480 Mb/s');
    check('the culprit token is the daemon\'s', info.culprit === 'unknown');
    check('companion_missing is read from the facts',
        info.companionMissing === true);
    check('no limiting hub on this verdict', info.limitingHubId === null);
    check('the raw verdict rides along for the text module',
        info.dataRate?.family === 'data_rate'
        && info.dataRate?.facts?.capable_mbps === 5000);
}
{
    const info = deriveLinkInfo(degraded());
    check('degraded: code read', info.verdict === 'degraded');
    check('degraded IS a warning', info.isWarning === true);
    check('degraded: the floor drives the "needs" copy',
        info.floorText === '5 Gb/s');
    check('degraded: the generation token is available',
        info.capableGen === 'gen2x1');
    check('degraded: culprit hub', info.culprit === 'hub');
    check('degraded: the limiting hub id comes from the facts',
        info.limitingHubId === 'usb:3-1');
    check('degraded: no companion_missing fact means false',
        info.companionMissing === false);
}
{
    // Design spec section 3 rule 8: a new code may appear without an
    // interface bump. An unrecognised one renders neutrally.
    const info = deriveLinkInfo(device({sections: {
        link: {speed_mbps: 480, capable_speed_mbps: 5000},
        verdicts: [dataRate('cosmically_degraded', 'info', 'unknown')],
    }}));
    check('an unknown code collapses to null', info.verdict === null);
    check('an unknown code at info does not warn', info.isWarning === false);
    // ...but the severity is the daemon's own judgment and is honored.
    const warn = deriveLinkInfo(device({sections: {
        verdicts: [dataRate('cosmically_degraded', 'warning', 'unknown')],
    }}));
    check('an unknown code at severity warning still warns',
        warn.verdict === null && warn.isWarning === true);
    // The old interface's names are not tokens of this one.
    const old = deriveLinkInfo(device({sections: {
        verdicts: [dataRate('Degraded', 'info', 'unknown')],
    }}));
    check('a CamelCase Devices-5-era name is an unknown code',
        old.verdict === null && old.isWarning === false);
    check('notice severity is not a warning',
        deriveLinkInfo(device({sections: {
            verdicts: [dataRate('below_capability', 'notice', 'hub')],
        }})).isWarning === false);
}
{
    // BOS spec section 5.2: the kernel refuses to read this device's BOS.
    // Capability is UNKNOWN. This must never become "USB 2 only".
    const info = deriveLinkInfo(device({sections: {
        link: {speed_mbps: 480, bos_suppressed: true},
    }}));
    check('bos_suppressed is surfaced as a flag', info.bosSuppressed === true);
    check('bos_suppressed produces NO verdict', info.verdict === null);
    check('bos_suppressed produces NO warning', info.isWarning === false);
    check('a stringified "true" is not the flag',
        deriveLinkInfo(device({sections: {link: {bos_suppressed: 'true'}}}))
            .bosSuppressed === false);
}
{
    // Absence is unknown, never 0 or '' (consumer spec section 2 item 11).
    const info = deriveLinkInfo(device());
    check('no sections: negotiated rate is null', info.negotiatedMbps === null);
    check('no sections: no rate text', info.rateText === '');
    check('no sections: usbVersion is null', info.usbVersion === null);
    check('no sections: capableGen is null', info.capableGen === null);
    check('no sections: nothing else to say',
        info.verdict === null && info.severity === null
        && info.culprit === null && info.limitingHubId === null
        && info.companionMissing === false && info.capableMbps === null
        && info.floorMbps === null && info.bosSuppressed === false
        && info.isWarning === false && info.showCapability === false);
    check('no sections: bandwidthSensitive defaults to true',
        info.bandwidthSensitive === true);
    check('undefined in never throws', !throws(() => deriveLinkInfo(undefined)));
    check('a stringified speed is not a number',
        deriveLinkInfo(device({sections: {link: {speed_mbps: '480'}}}))
            .negotiatedMbps === null);
    check('a non-string limiting_hub_id is ignored',
        deriveLinkInfo(device({sections: {verdicts: [dataRate(
            'below_capability', 'info', 'hub', {limiting_hub_id: 7})]}}))
            .limitingHubId === null);
    check('a verdict with no facts dict never throws',
        !throws(() => deriveLinkInfo(device({sections: {verdicts: [
            {family: 'data_rate', code: 'degraded', severity: 'warning'}]}}))));
}

// --- The Capability row (quick task 260910-n10) ----------------------------

print('# deriveLinkInfo — the Capability row states a fact and suppresses noise');
{
    // The live RTL8153: SuperSpeed silicon linked at High Speed. The row
    // carries the device's own rating and NOTHING about where that rating
    // could be met.
    check('a capability above the link shows the row',
        deriveLinkInfo(belowCapability()).showCapability === true);
    check('degraded also shows the row',
        deriveLinkInfo(degraded()).showCapability === true);
}
{
    const withLink = (speed, capable, code) => deriveLinkInfo(device({
        sections: {
            link: {speed_mbps: speed, capable_speed_mbps: capable},
            verdicts: [dataRate(code, 'info', 'unknown')],
        },
    })).showCapability;
    // "Capability: 480 Mb/s" beside "Link: 480 Mb/s" is noise.
    check('capability equal to the link is suppressed',
        withLink(480, 480, 'below_capability') === false);
    // Numbers beat the code: a "below" code with a capability at or under
    // the link gets no row.
    check('a capability below the link is suppressed',
        withLink(5000, 480, 'below_capability') === false);
    check('at_capability is suppressed — the Link row already says it',
        withLink(10000, 10000, 'at_capability') === false);
    check('no BOS at all: no row',
        deriveLinkInfo(noBos()).showCapability === false);
    check('bos_suppressed: no row (capability is UNKNOWN, not slow)',
        deriveLinkInfo(device({sections: {link: {bos_suppressed: true}}}))
            .showCapability === false);
}
{
    // The keyboard and mouse on 0.13.0 publish no link.speed_mbps. With the
    // negotiated rate unknown, the code is the only evidence.
    const noSpeed = code => deriveLinkInfo(device({sections: {
        link: {capable_speed_mbps: 5000},
        verdicts: code === null ? [] : [dataRate(code, 'info', 'unknown')],
    }})).showCapability;
    check('unknown speed + below_capability shows the row',
        noSpeed('below_capability') === true);
    check('unknown speed + degraded shows the row', noSpeed('degraded') === true);
    check('unknown speed + at_capability shows nothing',
        noSpeed('at_capability') === false);
    check('unknown speed + an unknown code shows nothing',
        noSpeed('cosmically_degraded') === false);
    check('unknown speed + no verdict shows nothing', noSpeed(null) === false);
    check('no capability number shows nothing, whatever the code says',
        deriveLinkInfo(device({sections: {
            link: {speed_mbps: 480},
            verdicts: [dataRate('below_capability', 'info', 'unknown')],
        }})).showCapability === false);
}

// --- hasLinkIssue -----------------------------------------------------------

print('# hasLinkIssue — a data_rate warning, hub_power over_budget or a network limit');
{
    check('no BOS is not an issue', hasLinkIssue(noBos()) === false);
    check('below_capability (info) is not an issue',
        hasLinkIssue(belowCapability()) === false);
    check('the live hub case is not an issue',
        hasLinkIssue(hubWithDeadCompanion()) === false);
    check('degraded (warning) is an issue', hasLinkIssue(degraded()) === true);
    check('an over_budget hub is an issue', hasLinkIssue(device({
        category: 'hub',
        sections: {verdicts: [verdict('hub_power', 'over_budget', 'notice',
            'device', {budget_ma: 500, committed_ma: 620})]},
    })) === true);
    check('a within_budget hub is not an issue',
        hasLinkIssue(keyboardHub()) === false);
    check('a device with no sections at all is not an issue',
        hasLinkIssue(device()) === false);
    check('undefined is not an issue', hasLinkIssue(undefined) === false);

    // NET-02, orchestrator ruling 1: the two network codes are daemon
    // notices that earn the row treatment exactly like over_budget.
    const nic = (code, severity = 'notice') => device({
        id: 'usb:2-1.1',
        sections: {
            link: {speed_mbps: 480},
            network: {speed_mbps: 1000, duplex: 'full', carrier: true, operstate: 'up'},
            verdicts: [verdict('network', code, severity, 'hub',
                {net_speed_mbps: 1000, usb_speed_mbps: 480, limiting_hub_id: 'usb:2-1'})],
        },
    });
    check('a usb_link_limits network notice is an issue',
        hasLinkIssue(nic('usb_link_limits')) === true);
    check('a below_adapter_maximum network notice is an issue',
        hasLinkIssue(nic('below_adapter_maximum')) === true);
    check('a network verdict with any other code is not an issue',
        hasLinkIssue(nic('at_maximum', 'info')) === false);
    check('the network codes in another family are not an issue',
        hasLinkIssue(device({sections: {verdicts: [
            verdict('display', 'usb_link_limits', 'notice', 'unknown')]}})) === false);
}

// --- The per-device ignore (quick task 261209-l9k) -------------------------

// popover.js gatedSnapshot marks an ignored entry with `dataRateIgnored:
// true` (src/rate-ignores.js); these spread that marker onto the builders.
const ignoredCopy = d => ({...d, dataRateIgnored: true});
// The builders lack a usable identity on some shapes; the switch needs one.
const withIdentity = (d, identity = {vendor_id: 0x0bda, product_id: 0x8153,
    serial: 'ABC123'}) => ({...d, sections: {...d.sections,
    identity: {...d.sections?.identity, ...identity}}});

print('# an ignored data rate is not a link issue');
{
    check('a marked degraded device is not a link issue',
        hasLinkIssue(ignoredCopy(degraded())) === false);
    check('an unmarked degraded device is still a link issue',
        hasLinkIssue(degraded()) === true);
    check('a marked over_budget hub is still a link issue',
        hasLinkIssue(ignoredCopy(device({
            category: 'hub',
            sections: {verdicts: [verdict('hub_power', 'over_budget', 'notice',
                'device', {budget_ma: 500, committed_ma: 620})]},
        }))) === true);
    check('a marked usb_link_limits network adapter is still a link issue',
        hasLinkIssue(ignoredCopy(device({
            sections: {link: {speed_mbps: 480},
                verdicts: [verdict('network', 'usb_link_limits', 'notice', 'hub', {})]},
        }))) === true);
    check("a marker of 'true' (string) changes nothing",
        hasLinkIssue({...degraded(), dataRateIgnored: 'true'}) === true);
}

print('# rateCaptionStyleClass — one helper for both rate captions');
{
    const codes = ['at_capability', 'below_capability', 'degraded', 'future_code', null,
        undefined, 5];
    for (const code of codes) {
        const link = {verdict: code};
        check(`ignored: '' for ${String(code)}`, rateCaptionStyleClass(link, true) === '');
        check(`not ignored: verdictStyleClass for ${String(code)}`,
            rateCaptionStyleClass(link, false) === verdictStyleClass(code));
    }
    check('below_capability not ignored is orange',
        rateCaptionStyleClass(deriveLinkInfo(belowCapability()), false)
            === 'usbee-link-below-capability');
    check('degraded not ignored is red',
        rateCaptionStyleClass(deriveLinkInfo(degraded()), false) === 'usbee-link-degraded');
    check('only a literal true ignores',
        rateCaptionStyleClass({verdict: 'degraded'}, 'true') === 'usbee-link-degraded');
    check('a null link gives \'\' without throwing',
        !throws(() => rateCaptionStyleClass(null, false))
        && rateCaptionStyleClass(null, false) === '');
    check('an undefined link gives \'\' without throwing',
        !throws(() => rateCaptionStyleClass(undefined, true))
        && rateCaptionStyleClass(undefined, true) === '');
}

print('# showsRateIgnoreSwitch');
{
    check('below_capability with an identity shows the switch',
        showsRateIgnoreSwitch(belowCapability()) === true);
    check('degraded with an identity shows the switch',
        showsRateIgnoreSwitch(withIdentity(degraded())) === true);
    check('a marked device now at_capability keeps the switch',
        showsRateIgnoreSwitch(ignoredCopy(withIdentity(atCapability()))) === true);
    check('a marked device with no verdict keeps the switch',
        showsRateIgnoreSwitch(ignoredCopy(noBos())) === true);
    check('at_capability unmarked shows no switch',
        showsRateIgnoreSwitch(withIdentity(atCapability())) === false);
    check('no verdict unmarked shows no switch', showsRateIgnoreSwitch(noBos()) === false);
    check('degraded without a vendor or product id shows no switch',
        showsRateIgnoreSwitch(degraded()) === false);
    check('degraded with only a vendor id shows no switch',
        showsRateIgnoreSwitch(withIdentity(degraded(), {vendor_id: 1})) === false);
    check('a typec_port shows no switch',
        showsRateIgnoreSwitch(withIdentity({...degraded(), category: 'typec_port'}))
            === false);
    check('a hub below capability shows the switch',
        showsRateIgnoreSwitch(hubWithDeadCompanion()) === true);
    check('null shows no switch', showsRateIgnoreSwitch(null) === false);
}

// --- isActionableBelowCapability (quick task 261209-l9j) -------------------

print('# isActionableBelowCapability — the tile hint predicate');
{
    const usb = (verdicts, link = {speed_mbps: 480, capable_speed_mbps: 5000},
        category = 'usb_device') =>
        device({id: 'usb:4-1.1', category, sections: {link, verdicts}});
    const hubLimited = () => usb([dataRate('below_capability', 'info', 'hub',
        {negotiated_mbps: 480, capable_mbps: 5000, limiting_hub_id: 'usb:4-1'})]);
    const unknownCulprit = (facts = {negotiated_mbps: 480, capable_mbps: 5000}) =>
        usb([dataRate('below_capability', 'info', 'unknown', facts)]);

    // The two actionable findings.
    check('companion_missing (live NIC fixture) qualifies',
        isActionableBelowCapability(belowCapability()) === true);
    check('culprit hub with limiting_hub_id qualifies',
        isActionableBelowCapability(hubLimited()) === true);
    check('culprit hub with no facts at all qualifies (ID-04)',
        isActionableBelowCapability(usb([{family: 'data_rate',
            code: 'below_capability', severity: 'info', culprit: 'hub'}])) === true);
    check('companion_missing qualifies whatever the culprit',
        isActionableBelowCapability(usb([dataRate('below_capability', 'info',
            'device', {companion_missing: true})])) === true);

    // Unknown culprit without the fact stays popover-only.
    check('culprit unknown without companion_missing does not qualify',
        isActionableBelowCapability(unknownCulprit()) === false);
    check('companion_missing false does not qualify',
        isActionableBelowCapability(unknownCulprit({companion_missing: false})) === false);
    check("companion_missing 'true' (string) does not qualify",
        isActionableBelowCapability(unknownCulprit({companion_missing: 'true'})) === false);
    check('companion_missing 1 does not qualify',
        isActionableBelowCapability(unknownCulprit({companion_missing: 1})) === false);

    // Other codes never qualify.
    check('degraded does not qualify (Tier 0 owns it)',
        isActionableBelowCapability(degraded()) === false);
    check('degraded with culprit hub on a plain usb_device does not qualify',
        isActionableBelowCapability(usb([dataRate('degraded', 'warning', 'hub',
            {limiting_hub_id: 'usb:4-1'})])) === false);
    check('at_capability does not qualify',
        isActionableBelowCapability(atCapability()) === false);
    check('no BOS (no verdict) does not qualify',
        isActionableBelowCapability(noBos()) === false);
    check('an unknown future code with culprit hub does not qualify',
        isActionableBelowCapability(usb([dataRate('way_below_capability', 'info',
            'hub', {})])) === false);

    // Only usb_device entries count (ID-03).
    check('the live hub with a dead companion does not qualify',
        isActionableBelowCapability(hubWithDeadCompanion()) === false);
    check('a hub entry with below_capability + culprit hub does not qualify',
        isActionableBelowCapability(usb([dataRate('below_capability', 'info', 'hub',
            {limiting_hub_id: 'usb:4-1'})], undefined, 'hub')) === false);
    check('a display entry with the same verdict does not qualify',
        isActionableBelowCapability(usb([dataRate('below_capability', 'info', 'hub',
            {limiting_hub_id: 'usb:4-1'})], undefined, 'display')) === false);

    // The verdict decides, never the rates (BOS spec section 6).
    check('rates alone (480 of 5000, no verdict) do not qualify',
        isActionableBelowCapability(usb(undefined)) === false);
    check('a hub verdict qualifies even when the rates are equal',
        isActionableBelowCapability(usb([dataRate('below_capability', 'info', 'hub',
            {})], {speed_mbps: 5000, capable_speed_mbps: 5000})) === true);

    // Malformed input never throws.
    check('null does not qualify', isActionableBelowCapability(null) === false);
    check('a number does not qualify', isActionableBelowCapability(5) === false);
    check('a string does not qualify', isActionableBelowCapability('usb') === false);

    // The ignore marker (261209-l9k D-10, replacing l9j's isIgnored hook):
    // DeviceStore.tileText marks an entry the user ignores with a synthetic
    // `dataRateIgnored: true`, and the predicate reads it directly.
    const marked = d => ({...d, dataRateIgnored: true});
    check('a marked hub-limited device is excluded',
        isActionableBelowCapability(marked(hubLimited())) === false);
    check('a marked companion_missing device is excluded',
        isActionableBelowCapability(marked(belowCapability())) === false);
    check("a marker of 'true' (string) excludes nothing",
        isActionableBelowCapability({...hubLimited(), dataRateIgnored: 'true'}) === true);
    check('a marker of 1 excludes nothing',
        isActionableBelowCapability({...hubLimited(), dataRateIgnored: 1}) === true);
    check('a marker of false excludes nothing',
        isActionableBelowCapability({...hubLimited(), dataRateIgnored: false}) === true);
    check('no marker excludes nothing',
        isActionableBelowCapability(hubLimited()) === true);
    check('the predicate takes no options parameter',
        isActionableBelowCapability.length === 1);

    // The count.
    const companion = belowCapability();
    const hub = hubLimited();
    const mixed = [hub, companion, unknownCulprit(), degraded(), atCapability(),
        hubWithDeadCompanion(), null, 5];
    check('count over a mixed list does not throw',
        !throws(() => countActionableBelowCapability(mixed)));
    check('count over a mixed list is 2', countActionableBelowCapability(mixed) === 2);
    check('count of null is 0', countActionableBelowCapability(null) === 0);
    check('count of undefined is 0', countActionableBelowCapability(undefined) === 0);
    check('count of {} is 0', countActionableBelowCapability({}) === 0);
    check('count of [] is 0', countActionableBelowCapability([]) === 0);
    check('one of the two marked ignored gives 1',
        countActionableBelowCapability(mixed.map(d => (d === hub ? marked(d) : d))) === 1);
    check('both marked ignored gives 0',
        countActionableBelowCapability([marked(hub), marked(companion)]) === 0);
}

// --- bandwidth_sensitive (quick task 261209-l9l) ---------------------------

// A usbeehive revision newer than 0.13.0 may add the optional data_rate fact
// `bandwidth_sensitive`: false when the device's function has no use for the
// higher rate (audio-only, HID-only). Absent means sensitive.
const insensitiveBelow = (culprit = 'hub', extra = {}) => device({
    id: 'usb:4-1.3',
    headline: 'USB Audio',
    sections: {
        link: {speed_mbps: 480, capable_speed_mbps: 5000},
        verdicts: [dataRate('below_capability', 'info', culprit, {
            negotiated_mbps: 480, capable_mbps: 5000, functional_floor_mbps: 480,
            ...extra,
        })],
    },
});
const insensitiveDegraded = (extra = {}) => device({
    id: 'usb:4-1.4',
    headline: 'USB Audio',
    sections: {
        link: {speed_mbps: 480, capable_speed_mbps: 5000},
        verdicts: [dataRate('degraded', 'warning', 'hub', {
            negotiated_mbps: 480, capable_mbps: 5000, functional_floor_mbps: 5000,
            ...extra,
        })],
    },
});

print('# bandwidth_sensitive — a below_capability shortfall the device does not need');
{
    const token = extra => deriveLinkInfo(insensitiveBelow('hub', extra)).bandwidthSensitive;
    check('fact absent reads as sensitive', token({}) === true);
    check('fact true reads as sensitive', token({bandwidth_sensitive: true}) === true);
    check('fact false reads as not sensitive', token({bandwidth_sensitive: false}) === false);
    check("the string 'false' reads as sensitive (D-01)",
        token({bandwidth_sensitive: 'false'}) === true);
    check('0 reads as sensitive (D-01)', token({bandwidth_sensitive: 0}) === true);
    check('null reads as sensitive (D-01)', token({bandwidth_sensitive: null}) === true);
    check('an array reads as sensitive (D-01)', token({bandwidth_sensitive: []}) === true);
    check('a mistyped fact never throws',
        !throws(() => token({bandwidth_sensitive: {nested: false}})));

    const insensitive = extra => isBandwidthInsensitive(
        deriveLinkInfo(insensitiveBelow('hub', {bandwidth_sensitive: false, ...extra})));
    check('below_capability with the fact false is insensitive', insensitive() === true);
    check('below_capability with the fact absent is not insensitive',
        isBandwidthInsensitive(deriveLinkInfo(insensitiveBelow())) === false);
    check('below_capability with the fact true is not insensitive',
        insensitive({bandwidth_sensitive: true}) === false);
    check("below_capability with the fact 'false' is not insensitive",
        insensitive({bandwidth_sensitive: 'false'}) === false);
    check('degraded with the fact false is not insensitive (D-02)',
        isBandwidthInsensitive(deriveLinkInfo(
            insensitiveDegraded({bandwidth_sensitive: false}))) === false);
    check('at_capability with the fact false is not insensitive',
        isBandwidthInsensitive(deriveLinkInfo(device({sections: {
            link: {speed_mbps: 5000, capable_speed_mbps: 5000},
            verdicts: [dataRate('at_capability', 'info', 'none',
                {bandwidth_sensitive: false})],
        }}))) === false);
    check('an unknown code with the fact false is not insensitive',
        isBandwidthInsensitive(deriveLinkInfo(device({sections: {
            verdicts: [dataRate('way_below_capability', 'info', 'hub',
                {bandwidth_sensitive: false})],
        }}))) === false);
    check('no verdict is not insensitive',
        isBandwidthInsensitive(deriveLinkInfo(noBos())) === false);
    check('null is not insensitive and never throws',
        !throws(() => isBandwidthInsensitive(null)) && isBandwidthInsensitive(null) === false);
    check('undefined is not insensitive and never throws',
        !throws(() => isBandwidthInsensitive(undefined))
        && isBandwidthInsensitive(undefined) === false);
    check('a hand-built token with bandwidthSensitive false is insensitive',
        isBandwidthInsensitive({verdict: 'below_capability', bandwidthSensitive: false})
            === true);
    check('a hand-built token missing bandwidthSensitive is not insensitive',
        isBandwidthInsensitive({verdict: 'below_capability'}) === false);

    // A degraded verdict still warns whatever the fact says (D-02).
    const deg = insensitiveDegraded({bandwidth_sensitive: false});
    check('degraded with the fact false is still a link issue', hasLinkIssue(deg) === true);
    check('degraded with the fact false keeps the degraded class',
        verdictStyleClass(deriveLinkInfo(deg).verdict) === 'usbee-link-degraded');
    check('degraded with the fact false keeps isWarning',
        deriveLinkInfo(deg).isWarning === true);

    // The tile hint predicate skips an insensitive device.
    check('culprit hub + limiting_hub_id + fact false is excluded from the hint',
        isActionableBelowCapability(insensitiveBelow('hub',
            {limiting_hub_id: 'usb:4-1', bandwidth_sensitive: false})) === false);
    check('culprit unknown + companion_missing + fact false is excluded from the hint',
        isActionableBelowCapability(insensitiveBelow('unknown',
            {companion_missing: true, bandwidth_sensitive: false})) === false);
    check('culprit hub + limiting_hub_id with the fact absent still qualifies',
        isActionableBelowCapability(insensitiveBelow('hub',
            {limiting_hub_id: 'usb:4-1'})) === true);
    check('culprit unknown + companion_missing with the fact absent still qualifies',
        isActionableBelowCapability(insensitiveBelow('unknown',
            {companion_missing: true})) === true);
    check('culprit hub with the fact true still qualifies',
        isActionableBelowCapability(insensitiveBelow('hub',
            {limiting_hub_id: 'usb:4-1', bandwidth_sensitive: true})) === true);
    check("culprit hub with the fact 'false' (string) still qualifies",
        isActionableBelowCapability(insensitiveBelow('hub',
            {limiting_hub_id: 'usb:4-1', bandwidth_sensitive: 'false'})) === true);
    check('the count skips an insensitive device',
        countActionableBelowCapability([
            insensitiveBelow('hub', {bandwidth_sensitive: false}),
            insensitiveBelow('hub'),
            insensitiveBelow('unknown', {companion_missing: true}),
        ]) === 2);

    // D-04: one reader of the fact in src/.
    const src = readSource('usbee@bitcreed.us/src/link-verdict.js');
    check('link-verdict.js reads facts.bandwidth_sensitive exactly once',
        (src.match(/facts\.bandwidth_sensitive/g) ?? []).length === 1);
}

print('# the rate caption class — one helper decides');
{
    const ORANGE = 'usbee-link-below-capability';
    const RED = 'usbee-link-degraded';
    const below = extra => deriveLinkInfo(insensitiveBelow('hub', extra));
    const deg = extra => deriveLinkInfo(insensitiveDegraded(extra));

    check("below_capability, fact false: '' (uncolored)",
        rateCaptionStyleClass(below({bandwidth_sensitive: false}), false) === '');
    check('below_capability, fact absent: orange',
        rateCaptionStyleClass(below({}), false) === ORANGE);
    check('below_capability, fact true: orange',
        rateCaptionStyleClass(below({bandwidth_sensitive: true}), false) === ORANGE);
    check("below_capability, fact 'false' (string): still orange (D-01)",
        rateCaptionStyleClass(below({bandwidth_sensitive: 'false'}), false) === ORANGE);
    check('below_capability, fact 0: still orange (D-01)',
        rateCaptionStyleClass(below({bandwidth_sensitive: 0}), false) === ORANGE);
    check('degraded, fact false: still red (D-02)',
        rateCaptionStyleClass(deg({bandwidth_sensitive: false}), false) === RED);
    check('degraded, fact absent: red', rateCaptionStyleClass(deg({}), false) === RED);

    // The ignore (261209-l9k) still wins over everything.
    check("ignored below_capability, fact absent: ''",
        rateCaptionStyleClass(below({}), true) === '');
    check("ignored below_capability, fact false: ''",
        rateCaptionStyleClass(below({bandwidth_sensitive: false}), true) === '');
    check("ignored degraded, fact false: ''",
        rateCaptionStyleClass(deg({bandwidth_sensitive: false}), true) === '');

    // Nominal and unknown stay uncolored (261209-l9i).
    check("at_capability: ''",
        rateCaptionStyleClass(deriveLinkInfo(atCapability()), false) === '');
    check("no verdict: ''", rateCaptionStyleClass(deriveLinkInfo(noBos()), false) === '');
    check("an unknown code with the fact false: ''",
        rateCaptionStyleClass({verdict: 'way_below_capability', bandwidthSensitive: false},
            false) === '');

    check("a null link gives '' without throwing",
        !throws(() => rateCaptionStyleClass(null, false))
        && rateCaptionStyleClass(null, false) === '');
    check("an undefined link gives '' without throwing",
        !throws(() => rateCaptionStyleClass(undefined, false))
        && rateCaptionStyleClass(undefined, false) === '');

    const src = readSource('usbee@bitcreed.us/src/link-verdict.js');
    const start = src.indexOf('export function rateCaptionStyleClass(');
    const body = src.slice(start, src.indexOf('\n}', start));
    check('rateCaptionStyleClass consults isBandwidthInsensitive',
        start >= 0 && body.includes('isBandwidthInsensitive(link)'));
}

// --- deriveHubInfo ----------------------------------------------------------

print('# deriveHubInfo — typed topology.hub_* keys; absent is not zero');
{
    const hub = deriveHubInfo(hubWithDeadCompanion());
    check('ports read', hub.portsUsed === 2 && hub.portsTotal === 4);
    // A self-powered hub publishes no budget.
    check('absent budget stays null', hub.budgetMa === null);
    check('committed read', hub.committedMa === 100);
    check('no hub_power verdict means not over budget', hub.overBudget === false);
}
{
    const hub = deriveHubInfo(keyboardHub());
    check('the live keyboard hub reads every figure',
        hub.portsUsed === 3 && hub.portsTotal === 3
        && hub.budgetMa === 500 && hub.committedMa === 218);
    check('within_budget is not over budget', hub.overBudget === false);
}
{
    // 0 is a real answer ("this hub has ports and none are occupied").
    const hub = deriveHubInfo(device({sections: {
        topology: {hub_ports_total: 4, hub_ports_used: 0},
    }}));
    check('hub_ports_used 0 is a real 0, not null', hub.portsUsed === 0);
    const missing = deriveHubInfo(device({sections: {
        topology: {hub_ports_total: 4},
    }}));
    check('absent hub_ports_used is null, not 0', missing.portsUsed === null);
    const strings = deriveHubInfo(device({sections: {
        topology: {hub_ports_used: '2', hub_power_budget_ma: ''},
    }}));
    check('a stringified figure is not a number',
        strings.portsUsed === null && strings.budgetMa === null);
}
{
    // overBudget is exactly the daemon's hub_power code, whatever the
    // figures say: the comparison belongs to the daemon.
    const figuresOver = deriveHubInfo(device({sections: {
        topology: {hub_power_budget_ma: 500, hub_power_committed_ma: 620},
        verdicts: [verdict('hub_power', 'within_budget', 'info', 'none')],
    }}));
    check('figures over budget with a within_budget code: not over',
        figuresOver.overBudget === false);
    const codeOver = deriveHubInfo(device({sections: {
        topology: {hub_power_budget_ma: 500, hub_power_committed_ma: 100},
        verdicts: [verdict('hub_power', 'over_budget', 'notice', 'device')],
    }}));
    check('an over_budget code is over budget, whatever the figures',
        codeOver.overBudget === true);
    const noVerdict = deriveHubInfo(device({sections: {
        topology: {hub_power_budget_ma: 500, hub_power_committed_ma: 620},
    }}));
    check('figures alone never make a hub over budget',
        noVerdict.overBudget === false);
    check('an unknown hub_power code is not over budget',
        deriveHubInfo(device({sections: {verdicts: [
            verdict('hub_power', 'way_over_budget', 'notice', 'device')]}}))
            .overBudget === false);
    check('undefined in, all null out',
        (() => {
            const h = deriveHubInfo(undefined);
            return h.portsUsed === null && h.portsTotal === null
                && h.budgetMa === null && h.committedMa === null
                && h.overBudget === false;
        })());
}

// --- deriveAltMode ----------------------------------------------------------

print('# deriveAltMode — typed billboard facts, with one actionable case');
{
    // Live usb:5-2.1.2, the Samsung monitor's billboard on a USB-A-to-C
    // cable. A quiet fact, never a fault.
    const alt = deriveAltMode(device({sections: {typec: {
        billboard_altmodes: [{mode: 0, state: 'not_attempted', svid: 65281}],
        billboard_failures: ['no_battery'],
        billboard_state: 'not_attempted',
    }}}));
    check('not_attempted is not actionable', alt.actionable === false);
    check('the svid is the numeric svid of the element',
        alt.svids.length === 1 && alt.svids[0] === 0xff01);
    check('the state token is read verbatim', alt.state === 'not_attempted');
    check('failure reasons are the list as sent',
        alt.failures.length === 1 && alt.failures[0] === 'no_battery');
}
{
    const alt = deriveAltMode(device({sections: {typec: {
        billboard_altmodes: [{svid: 0xff01}, {svid: 0x8087}],
        billboard_state: 'unsuccessful',
        billboard_failures: ['no_usb_pd', 'no_battery'],
    }}}));
    check('unsuccessful + no_usb_pd IS actionable', alt.actionable === true);
    check('every element contributes its svid',
        alt.svids.length === 2 && alt.svids[1] === 0x8087);
}
{
    check('unknown failure tokens are kept but are not actionable',
        deriveAltMode(device({sections: {typec: {
            billboard_state: 'unsuccessful',
            billboard_failures: ['flux_capacitor_offline'],
        }}})).actionable === false);
    check('the Devices-5-era CamelCase state is not a token',
        deriveAltMode(device({sections: {typec: {
            billboard_state: 'Unsuccessful',
            billboard_failures: ['no_usb_pd'],
        }}})).actionable === false);
    // Lists are lists on Devices6; nothing splits a string any more.
    const comma = deriveAltMode(device({sections: {typec: {
        billboard_state: 'unsuccessful',
        billboard_failures: 'no_usb_pd,no_battery',
    }}}));
    check('a comma string is not a list and is not split',
        comma.failures.length === 0 && comma.actionable === false);
    check('elements without a numeric svid are skipped',
        deriveAltMode(device({sections: {typec: {
            billboard_altmodes: [{svid: 'ff01'}, null, {mode: 1},
                {svid: 0x8087}],
        }}})).svids.join(',') === String(0x8087));
    const none = deriveAltMode(noBos());
    check('no billboard: empty, null state, not actionable',
        none.svids.length === 0 && none.state === null
        && none.failures.length === 0 && none.actionable === false);
    check('undefined in never throws', !throws(() => deriveAltMode(undefined)));
}

// --- resolveHeadline --------------------------------------------------------

print('# resolveHeadline — identity.product_db fills in, never overrides');
{
    // Intel Bluetooth publishes no iProduct at all.
    check('no product + product_db + vendor → "Intel AX200 Bluetooth"',
        resolveHeadline(device({headline: 'Intel Wireless', sections: {
            identity: {vendor: 'Intel', product_db: 'AX200 Bluetooth'},
        }})) === 'Intel AX200 Bluetooth');
    check('vendor already in the db name is not repeated',
        resolveHeadline(device({headline: 'Realtek Hub', sections: {
            identity: {vendor: 'Realtek', product_db: 'Realtek RTS5411 Hub'},
        }})) === 'Realtek RTS5411 Hub');
    check('no vendor: the db name alone',
        resolveHeadline(device({headline: 'x', sections: {
            identity: {product_db: 'AX200 Bluetooth'},
        }})) === 'AX200 Bluetooth');
    // Advisory only; a real iProduct always wins.
    check('a real product name is never overridden',
        resolveHeadline(hubWithDeadCompanion()) === '4-Port USB 2.0 Hub');
    check('no product_db falls back to the headline',
        resolveHeadline(device({headline: 'Fallback'})) === 'Fallback');
    check('no headline either falls back to the id',
        resolveHeadline(device({headline: '', id: 'usb:9-9'})) === 'usb:9-9');
    check('undefined in, empty string out', resolveHeadline(undefined) === '');
}

// --- Built-in device filter (quick task 260915-i4w) -------------------------

print('# isBuiltInDevice — only a positive identity.mount "fixed" counts');
{
    const mounted = mount => device({sections: {identity: {mount}}});
    check('mount fixed is built in', isBuiltInDevice(mounted('fixed')) === true);
    check('mount removable is not built in',
        isBuiltInDevice(mounted('removable')) === false);
    // An absent mount means the kernel did not say. It must never read as
    // built-in: that would hide arbitrary hotplugged hardware.
    check('an absent mount is NOT built in',
        isBuiltInDevice(device({sections: {identity: {}}})) === false);
    check('a device with no sections at all is NOT built in',
        isBuiltInDevice(device()) === false);
    check('undefined is NOT built in', isBuiltInDevice(undefined) === false);
    check('the token is matched exactly, not case-insensitively',
        isBuiltInDevice(mounted('Fixed')) === false);
    check('a Type-C port row is never built in',
        isBuiltInDevice(device({category: 'typec_port'})) === false);
}

// --- USB ID row + PDO ceiling marker (quick task 260915-ikd) ----------------

// A device whose identity carries the given ID halves.
const withId = (vendor_id, product_id, extra = {}) => device({
    headline: extra.headline ?? 'A Device',
    id: extra.id ?? 'usb:1-1',
    sections: {identity: {vendor_id, product_id, ...(extra.identity ?? {})}},
});

print('# formatUsbId prints the lsusb form, or nothing at all');
{
    check('a resolved pair formats lowercase and colon separated',
        formatUsbId(withId(0x1d6b, 0x0003)) === '1d6b:0003');
    check('both sides zero-pad to four hex digits',
        formatUsbId(withId(0x5, 0x29)) === '0005:0029');
    check('0xffff on both sides is still in range',
        formatUsbId(withId(0xffff, 0xffff)) === 'ffff:ffff');
    // Lowercase is not cosmetic: the daemon formats its own fallback as
    // {:04x}:{:04x}, and usbIdRowText() compares against that.
    check('hex digits are lowercase',
        formatUsbId(withId(0x8087, 0xABCD)) === '8087:abcd');
    check('the live RTL8153 formats from identity',
        formatUsbId(belowCapability()) === '0bda:8153');
    // Absence, not zero, is the sentinel on Devices6 (consumer spec section
    // 2 item 11): a real 0000 half, or even a real 0000:0000 pair, is shown.
    check('a present 0/0 pair renders 0000:0000',
        formatUsbId(withId(0, 0)) === '0000:0000');
    check('a zero vendor beside a real product still renders',
        formatUsbId(withId(0, 0x1234)) === '0000:1234');
    check('a real vendor beside a zero product still renders',
        formatUsbId(withId(0x1234, 0)) === '1234:0000');
    // The descriptor fields are 16-bit, so anything wider is a malformed
    // wire, and inventing a five-digit ID would be worse than silence.
    check('a vendor above 0xffff says nothing',
        formatUsbId(withId(0x10000, 1)) === '');
    check('a product above 0xffff says nothing',
        formatUsbId(withId(1, 0x10000)) === '');
    check('a negative value says nothing', formatUsbId(withId(-1, 1)) === '');
    check('a non-integer says nothing', formatUsbId(withId(1.5, 1)) === '');
    check('a numeric string says nothing',
        formatUsbId(withId('1d6b', '0003')) === '');
    check('an absent vendor_id says nothing',
        formatUsbId(withId(undefined, 3)) === '');
    check('an absent product_id says nothing',
        formatUsbId(withId(3, undefined)) === '');
    check('NaN says nothing', formatUsbId(withId(NaN, 3)) === '');
    // A Type-C port with nothing attached publishes no identity at all.
    check('no identity section says nothing',
        formatUsbId(device({category: 'typec_port'})) === '');
    // Total function: an exception here would be thrown inside gnome-shell's
    // own process, not inside a sandbox.
    check('undefined in, empty string out — never a throw',
        formatUsbId(undefined) === '');
    check('an empty object says nothing', formatUsbId({}) === '');
}

print('# usbIdRowText suppresses only when the ID is absent or already on screen');
{
    // The daemon substitutes the formatted ID for a missing product name.
    // Repeating it as a row says the same thing twice.
    check('a daemon-fallback headline suppresses the row',
        usbIdRowText(withId(0xdead, 0xbeef, {headline: 'dead:beef'})) === '');
    // The gap this actually closes: the name resolved, so the exact part
    // number is nowhere on screen.
    check('a resolved name renders the row',
        usbIdRowText(withId(0x8087, 0x0029, {headline: 'Intel Wireless',
            identity: {product: 'Intel Wireless'}})) === '8087:0029');
    check('a headline that merely embeds the ID also suppresses it',
        usbIdRowText(withId(0x1d6b, 0x0003, {
            headline: 'Linux Foundation 3.0 root hub (1d6b:0003)',
            identity: {product: 'root hub'}})) === '');
    check('an uppercase headline ID still suppresses',
        usbIdRowText(withId(0xdead, 0xbeef, {headline: 'DEAD:BEEF'})) === '');
    check('surrounding whitespace does not defeat the match',
        usbIdRowText(withId(0xdead, 0xbeef, {headline: '  dead:beef  '})) === '');
    // A near miss is not a match: 1d6b:0003 is not inside 1d6b:0002.
    check('a DIFFERENT ID in the headline does not suppress',
        usbIdRowText(withId(0x1d6b, 0x0003, {headline: '1d6b:0002'}))
            === '1d6b:0003');
    // The comparison runs against what is DISPLAYED, which is
    // resolveHeadline()'s answer: here the id field, not the empty headline.
    check('the comparison runs against the displayed headline',
        usbIdRowText(withId(0x0bda, 0x8153, {headline: '', id: '0bda:8153'}))
            === '');
    check('a real 0000:0000 pair renders the row',
        usbIdRowText(withId(0, 0, {headline: 'Odd Device'})) === '0000:0000');
    check('a port row with no identity renders nothing',
        usbIdRowText(device({category: 'typec_port', headline: 'USB-C port'}))
            === '');
    check('undefined in, empty string out', usbIdRowText(undefined) === '');
}

print('# Thunderbolt and display entries borrow no USB wording (Phase 7)');
{
    // Daemon-real fixtures (07-RESEARCH.md "Pattern 2" example).
    const tbDock = () => device({id: 'tb:0-1', category: 'thunderbolt_device',
        headline: 'TB3 Dock', icon: 'thunderbolt', sections: {
            identity: {vendor_id: 0x8086, product_id: 0x1234},
            topology: {tb_route: '0-1', tb_depth: 1},
            link: {speed_mbps: 40000, tb_generation: 3, tb_class: 'gen3_class'},
        }});
    const tbPeer = () => device({id: 'tb:0-3', category: 'thunderbolt_peer',
        headline: 'Other Laptop', sections: {
            identity: {vendor_id: 0x8086, product_id: 0x1234},
            link: {speed_mbps: 40000, xdomain: true},
        }});
    check('a thunderbolt_device shows no USB ID row', usbIdRowText(tbDock()) === '');
    check('a thunderbolt_peer shows no USB ID row', usbIdRowText(tbPeer()) === '');
    check('a USB entry with the same ids still shows its USB ID',
        usbIdRowText(withId(0x8086, 0x1234, {headline: 'Intel Thing',
            identity: {product: 'Intel Thing'}})) === '8086:1234');

    const disk = device({id: 'usb:2-1', sections: {link: {speed_mbps: 5000}}});
    const tile = deriveCapabilityTile([disk, tbDock()]);
    check('the tile picks the USB device over a 40000 Mb/s Thunderbolt dock',
        tile?.id === 'usb:2-1');
    check('the tile brand stays the USB device ceiling', tile?.ceiling === 5000);
    check('with only Thunderbolt entries the tile is null',
        deriveCapabilityTile([tbDock(), tbPeer()]) === null);

    const screen = (headline, sections) => device({id: 'drm:card0-DP-1',
        category: 'display', icon: 'video-display', headline, sections});
    check("a display headline equal to identity.product stays 'LS34A650U'",
        resolveHeadline(screen('LS34A650U', {identity: {product: 'LS34A650U'},
            display: {connector: 'DP-1'}})) === 'LS34A650U');
    check("a display headline 'Display on DP-1' with no identity is verbatim",
        resolveHeadline(screen('Display on DP-1', {display: {connector: 'DP-1'}}))
            === 'Display on DP-1');
}

print('# maxPdoIndex marks a ceiling only when it is unambiguous');
{
    // power.pdos elements as design spec section 12 (a) shows them.
    const pdo = (index, powerMw) => ({
        index, kind: 'fixed', voltage_mv: 5000, current_ma: 3000,
        power_mw: powerMw, active: false,
    });

    check('the unique highest power wins',
        maxPdoIndex([pdo(1, 15000), pdo(2, 27000), pdo(3, 100000)]) === 3);
    check('the ceiling need not be last in the list',
        maxPdoIndex([pdo(1, 100000), pdo(2, 27000), pdo(3, 15000)]) === 1);
    check('the daemon index is returned, not the array position',
        maxPdoIndex([pdo(7, 15000), pdo(9, 60000)]) === 9);
    check('the active flag does not pick the ceiling',
        maxPdoIndex([{...pdo(1, 15000), active: true}, pdo(2, 60000)]) === 2);
    check('a tied maximum says nothing',
        maxPdoIndex([pdo(1, 15000), pdo(2, 60000), pdo(3, 60000)]) === null);
    check('a tie BELOW the maximum does not suppress it',
        maxPdoIndex([pdo(1, 15000), pdo(2, 15000), pdo(3, 60000)]) === 3);
    check('a single PDO says nothing', maxPdoIndex([pdo(1, 15000)]) === null);
    check('an empty list says nothing', maxPdoIndex([]) === null);
    check('a list that advertises no power says nothing',
        maxPdoIndex([pdo(1, 0), pdo(2, 0)]) === null);
    check('negative power is not a ceiling',
        maxPdoIndex([pdo(1, -1), pdo(2, -2)]) === null);
    check('a zero-power entry cannot outrank a real one',
        maxPdoIndex([pdo(1, 0), pdo(2, 15000)]) === 2);
    check('a non-finite power is ignored',
        maxPdoIndex([pdo(1, NaN), pdo(2, 15000)]) === 2);
    check('a missing power_mw is ignored',
        maxPdoIndex([{index: 1}, pdo(2, 15000)]) === 2);
    check('a stringified power_mw is ignored',
        maxPdoIndex([pdo(1, '90000'), pdo(2, 15000), pdo(3, 1000)]) === 2);
    // A malformed index on the WINNER yields no marker at all, rather than a
    // marker that would match every indexless row back in the popover loop.
    check('a winner with no usable index says nothing',
        maxPdoIndex([pdo(1, 15000), {power_mw: 60000}]) === null);
    check('undefined in, null out', maxPdoIndex(undefined) === null);
    check('a non-array says nothing', maxPdoIndex('not a list') === null);
    check('a list of holes never throws',
        maxPdoIndex([null, undefined]) === null);
}

// --- Tile capability brand + ranking (quick task 260917-hkf) ----------------

print('# formatCapabilityBrand buckets on the edges the daemon itself uses');
{
    // Each tier at its edge, and one below it, so a mis-typed comparison
    // cannot pass by accident.
    check('80000 is the USB4 v2 brand', formatCapabilityBrand(80000) === '80Gbps');
    check('one below 80000 falls to the tier under it',
        formatCapabilityBrand(79999) === '40Gbps');
    check('40000 is the USB4 brand', formatCapabilityBrand(40000) === '40Gbps');
    check('one below 40000 falls to the tier under it',
        formatCapabilityBrand(39999) === '20Gbps');
    check('20000 brands as 20Gbps', formatCapabilityBrand(20000) === '20Gbps');
    check('one below 20000 falls to the tier under it',
        formatCapabilityBrand(19999) === '10Gbps');
    check('10000 brands as 10Gbps', formatCapabilityBrand(10000) === '10Gbps');
    check('one below 10000 falls to the tier under it',
        formatCapabilityBrand(9999) === '5Gbps');
    check('5000 brands as 5Gbps', formatCapabilityBrand(5000) === '5Gbps');
    check('one below 5000 falls to the tier under it',
        formatCapabilityBrand(4999) === '480Mbps');
    check('480 brands as 480Mbps', formatCapabilityBrand(480) === '480Mbps');
    check('one below 480 falls to the tier under it',
        formatCapabilityBrand(479) === '12Mbps');
    check('12 brands as 12Mbps', formatCapabilityBrand(12) === '12Mbps');
    check('one below 12 falls to low speed',
        formatCapabilityBrand(11) === '1.5Mbps');
    check('1 is still a low-speed brand', formatCapabilityBrand(1) === '1.5Mbps');
    check('zero says nothing', formatCapabilityBrand(0) === '');
    check('a negative ceiling says nothing', formatCapabilityBrand(-1) === '');
    check('NaN says nothing', formatCapabilityBrand(NaN) === '');
    check('an absent ceiling says nothing',
        formatCapabilityBrand(undefined) === '');
    // Devices6 publishes numbers as numbers; a string here means a caller
    // read the wrong thing.
    check('a numeric string says nothing', formatCapabilityBrand('5000') === '');
    check('Infinity says nothing', formatCapabilityBrand(Infinity) === '');
    // WIRE-04: a future rate above every tier we know must still brand as
    // the top tier rather than blank the tile.
    check('a far-future rate never blanks the brand',
        formatCapabilityBrand(200000) === '80Gbps');
}

print('# deriveCapabilityTile ranks by ceiling, tie-breaks on the negotiated link');
{
    // A USB entry with a typed link section. Pass undefined to leave a key
    // out, as the daemon does when it does not know it.
    const linked = (id, speed, capable) => device({id, sections: {link: {
        ...(speed === undefined ? {} : {speed_mbps: speed}),
        ...(capable === undefined ? {} : {capable_speed_mbps: capable}),
    }}});
    // A Type-C port entry: no link section at all.
    const port = id => device({id, category: 'typec_port', status: 'empty'});

    // Case 1: the reporting machine, three devices all declaring 5000,
    // negotiated 5000 / 480 / 480, with ids ordered so that localeCompare
    // ALONE would crown one of the 480s.
    {
        const tie = deriveCapabilityTile([
            linked('usb:1-1', 480, 5000),
            linked('usb:1-2', 480, 5000),
            linked('usb:1-3', 5000, 5000),
        ]);
        check('a 3-way capability tie resolves to the fastest negotiated link',
            tie?.id === 'usb:1-3');
        check('the tied winner brands at the shared ceiling',
            tie?.brand === '5Gbps');
        check('the tied winner is reaching its ceiling',
            tie?.subtitleKind === 'full');
    }

    // Case 2: capability known, running below it.
    {
        const below = deriveCapabilityTile([linked('usb:2-1', 480, 5000)]);
        check('a below-capability device still brands at its ceiling',
            below?.brand === '5Gbps');
        check('a below-capability device reports the linked kind',
            below?.subtitleKind === 'linked');
        check('the negotiated rate is what formatRate will measure',
            formatRate(below?.negotiatedMbps) === '480 Mb/s');
    }

    // Case 3: capability reached exactly.
    check('capability equal to the negotiated rate is full capability',
        deriveCapabilityTile([linked('usb:3-1', 5000, 5000)])?.subtitleKind
            === 'full');

    // Case 4: no BOS at all, but a faster negotiated link. It wins on the
    // negotiated rate alone, and must NOT claim full capability.
    {
        const noBosWins = deriveCapabilityTile([
            linked('usb:4-1', 480, 5000),
            linked('usb:4-2', 10000, undefined),
        ]);
        check('a device with no declared capability ranks on its link rate',
            noBosWins?.id === 'usb:4-2');
        check('its ceiling brands from the negotiated rate',
            noBosWins?.brand === '10Gbps');
        check('full capability is never CLAIMED without a declared ceiling',
            noBosWins?.capableMbps === null
            && noBosWins?.subtitleKind === 'linked');
    }

    // Case 5: Type-C port entries only. The positive-ceiling test excludes
    // them.
    check('port rows alone never win the tile',
        deriveCapabilityTile([port('typec:port0'), port('typec:port1')])
            === null);
    check('a port row cannot displace a real device',
        deriveCapabilityTile([port('typec:port0'),
            linked('usb:5-1', 5000, 5000)])?.id === 'usb:5-1');

    // Case 6: nothing to rank.
    check('an empty list says nothing', deriveCapabilityTile([]) === null);
    check('a list of zero-ceiling devices says nothing',
        deriveCapabilityTile([linked('usb:6-1', 0, undefined),
            linked('usb:6-2', 0, undefined)]) === null);
    check('a list of devices with no link section says nothing',
        deriveCapabilityTile([device({id: 'usb:6-3'})]) === null);

    // Case 7: capability declared, no link rate. Two shapes: a zero rate,
    // and the 0.13.0 HID shape with link.speed_mbps absent altogether.
    {
        const idle = deriveCapabilityTile([linked('usb:7-1', 0, 5000)]);
        check('a known capability with a zero link is unlinked',
            idle?.subtitleKind === 'unlinked');
        check('the unlinked winner still brands at its ceiling',
            idle?.brand === '5Gbps');
        const absent = deriveCapabilityTile([linked('usb:7-2', undefined, 5000)]);
        check('a known capability with no published link is unlinked',
            absent?.subtitleKind === 'unlinked' && absent?.negotiatedMbps === null);
        // An unknown rate ranks below a known one in the tie-break.
        check('a known rate wins the tie-break over an unknown one',
            deriveCapabilityTile([linked('usb:7-0', undefined, 5000),
                linked('usb:7-9', 480, 5000)])?.id === 'usb:7-9');
    }

    // Case 8: a ceiling that brands empty yields no tile.
    check('an unbrandable ceiling yields no tile rather than a blank brand',
        deriveCapabilityTile([linked('usb:8-1', 0.5, undefined)]) === null);

    // Total function: this runs inside gnome-shell's own process.
    check('undefined in, null out', deriveCapabilityTile(undefined) === null);
    check('a non-array says nothing', deriveCapabilityTile('not a list') === null);
    check('a list of holes never throws',
        deriveCapabilityTile([null, undefined]) === null);
    // A stringified capability is not a number, so it is unknown and the
    // negotiated rate decides.
    check('a stringified capability falls back to the negotiated rate',
        deriveCapabilityTile([device({id: 'usb:9-1', sections: {link: {
            speed_mbps: 480, capable_speed_mbps: '5000'}}})])?.brand
            === '480Mbps');
}

// --- Verdict color classes (quick task 260917-i43) --------------------------
// `verdictStyleClass()` is a closed lookup: two data_rate codes map to two
// literal class names and EVERYTHING else (at_capability, absent, empty, a
// future code, an old CamelCase name, a non-string) renders neutrally. The daemon's
// string never reaches the style engine, so a hostile or buggy code cannot
// inject a class name or a selector.

print('# verdictStyleClass — one data_rate code, one color class');
{
    check('at_capability keeps the default text color (261209-l9i)',
        verdictStyleClass('at_capability') === '');
    check('below_capability is the orange class',
        verdictStyleClass('below_capability') === 'usbee-link-below-capability');
    check('degraded is the red class',
        verdictStyleClass('degraded') === 'usbee-link-degraded');

    check('an absent code says nothing', verdictStyleClass(null) === '');
    check('an undefined code says nothing', verdictStyleClass(undefined) === '');
    check('an empty code says nothing', verdictStyleClass('') === '');
    check('an unrecognised future code says nothing',
        verdictStyleClass('renegotiating') === '');
    // The Devices-5-era names are not tokens of this interface.
    check('the old CamelCase names say nothing',
        verdictStyleClass('AtCapability') === ''
        && verdictStyleClass('BelowCapability') === ''
        && verdictStyleClass('Degraded') === '');
    check('a class-name-shaped code says nothing',
        verdictStyleClass('at-capability') === '');
    check('a number cannot throw and says nothing', verdictStyleClass(5) === '');
    check('an object cannot throw and says nothing',
        verdictStyleClass({}) === '');

    // Through deriveLinkInfo rather than a bare string, so the wiring is
    // tested and not merely the lookup table.
    check('a device with no capability data is uncolored',
        verdictStyleClass(deriveLinkInfo(noBos()).verdict) === '');
    check('the LAN adapter below its capability is orange',
        verdictStyleClass(deriveLinkInfo(belowCapability()).verdict)
            === 'usbee-link-below-capability');
    check('the hub with the dead companion is orange',
        verdictStyleClass(deriveLinkInfo(hubWithDeadCompanion()).verdict)
            === 'usbee-link-below-capability');
    check('the degraded link is red',
        verdictStyleClass(deriveLinkInfo(degraded()).verdict)
            === 'usbee-link-degraded');

    // Color WITHOUT fault: below_capability gains a color and still never
    // becomes an issue (decision 260910-n10).
    check('below_capability is colored but still not a fault',
        verdictStyleClass(deriveLinkInfo(belowCapability()).verdict) !== ''
        && hasLinkIssue(belowCapability()) === false);
}

print('# the tile carries no verdict color (261209-l9i)');
{
    check('verdictTileStyleClass is gone', !('verdictTileStyleClass' in linkVerdict));
    check('verdictTileStyleClasses is gone',
        !('verdictTileStyleClasses' in linkVerdict));
}

print('# deriveCapabilityTile carries no verdict field (261209-l9i)');
{
    check('an at_capability winner carries no verdict field',
        !('verdict' in deriveCapabilityTile([atCapability()])));
    check('a below_capability winner carries no verdict field',
        !('verdict' in deriveCapabilityTile([belowCapability()])));
    check('a degraded winner carries no verdict field',
        !('verdict' in deriveCapabilityTile([degraded()])));
    // The ICY BOX outranks the 480 Mb/s hub on the negotiated tie-break.
    const ranked = deriveCapabilityTile(
        [hubWithDeadCompanion(), atCapability(), belowCapability()]);
    check('the ranked winner is the ICY BOX, not the list head',
        ranked?.id === 'usb:2-1');
}

print('# the live device population, as the reporting machine presents it');
{
    // 13 entries. Three carry a data_rate verdict: the ICY BOX at
    // capability, the RTS5411 hub and the RTL8153 LAN adapter below theirs.
    // The other ten have no BOS descriptor, so the UNCOLORED path is the
    // majority path and is asserted as such.
    check('the ICY BOX at its capability is uncolored',
        verdictStyleClass(deriveLinkInfo(atCapability()).verdict) === '');
    const live = [atCapability(), hubWithDeadCompanion(), belowCapability(),
        noBos(), noBos(), noBos(), noBos(), noBos(), noBos(), noBos(),
        noBos(), noBos(), keyboardHub()];
    const colored = live
        .map(d => verdictStyleClass(deriveLinkInfo(d).verdict))
        .filter(c => c !== '');
    check('exactly 2 of the 13 live entries are colored',
        live.length === 13 && colored.length === 2);
    check('both live colors are orange',
        colored.every(c => c === 'usbee-link-below-capability'));
    check('no live entry reports degraded',
        !live.some(d => deriveLinkInfo(d).verdict === 'degraded'));
    check('coloring two entries promoted none of them to a fault',
        live.filter(hasLinkIssue).length === 0);
}

// --- Topology: hub depth and the topology.via anchor ------------------------

print('# deriveTopologyInfo — hub depth and the tree top\'s via, no id parsing');
{
    // A Thunderbolt dock with its own xHCI: the tree top carries
    // topology.via naming the router entry; deeper entries carry parent_id.
    const router = device({id: 'tb:0-1', category: 'thunderbolt_device',
        headline: 'CalDigit TS4'});
    const dockHub = device({id: 'usb:7-1', category: 'hub',
        headline: 'Dock Hub', sections: {topology: {via: 'tb:0-1',
            hub_depth_raw: 0, hub_depth_external: 0}}});
    const dockDisk = device({id: 'usb:7-1.3', headline: 'Dock Disk',
        sections: {topology: {parent_id: 'usb:7-1', hub_depth_raw: 1,
            hub_depth_external: 1}}});
    const dockKey = device({id: 'usb:7-1.3.1', headline: 'Dock Key',
        sections: {topology: {parent_id: 'usb:7-1.3'}}});
    const byId = new Map([router, dockHub, dockDisk, dockKey]
        .map(d => [d.id, d]));

    const own = deriveTopologyInfo(dockHub, byId);
    check('the tree top\'s own via is the anchor',
        own.viaId === 'tb:0-1' && own.viaHeadline === 'CalDigit TS4');
    check('a depth of 0 is a real 0', own.hubDepthExternal === 0);

    const deep = deriveTopologyInfo(dockKey, byId);
    check('a deeper entry walks parent_id up to the tree top\'s via',
        deep.viaId === 'tb:0-1' && deep.viaHeadline === 'CalDigit TS4');
    check('an absent hub_depth_external is null', deep.hubDepthExternal === null);
    check('one level down resolves too',
        deriveTopologyInfo(dockDisk, byId).viaId === 'tb:0-1');

    // The anchor entry may not be in the store (filtered, or not yet
    // fetched): say the id, but no headline.
    const orphanTop = device({id: 'usb:8-1', sections: {topology: {
        via: 'tb:0-9'}}});
    const orphan = deriveTopologyInfo(orphanTop,
        new Map([[orphanTop.id, orphanTop]]));
    check('a missing anchor gives the id and a null headline',
        orphan.viaId === 'tb:0-9' && orphan.viaHeadline === null);
    check('an anchor with a non-string headline gives its id, as its own row does',
        deriveTopologyInfo(orphanTop, new Map([['tb:0-9',
            {id: 'tb:0-9', headline: 7}]])).viaHeadline === 'tb:0-9');
    // Without a product string the row title comes from the hardware
    // database, so the caption must name the hub the same way.
    const nameless = device({id: 'tb:0-9', headline: 'Genesys Logic, Inc. Hub',
        sections: {identity: {vendor: 'Genesys Logic, Inc.', product_db: 'GL3523 Hub'}}});
    check('an anchor without a product string is named as its own row is',
        deriveTopologyInfo(orphanTop, new Map([['tb:0-9', nameless]])).viaHeadline
            === 'Genesys Logic, Inc. GL3523 Hub');
}
{
    // The 0.13.0 USB case: a built-in tree, whose top is on the host's own
    // controller, carries no via. The caption stays inert.
    const top = hubWithDeadCompanion();
    const mid = device({id: 'usb:5-2.1', category: 'hub', sections: {
        topology: {parent_id: 'usb:5-2', hub_depth_raw: 1,
            hub_depth_external: 1}}});
    const leaf = belowCapability();
    const byId = new Map([top, mid, leaf].map(d => [d.id, d]));
    const info = deriveTopologyInfo(leaf, byId);
    check('the live RTL8153 reports its external hub depth',
        info.hubDepthExternal === 2);
    check('a tree top with no via gives no anchor',
        info.viaId === null && info.viaHeadline === null);
    // Never fall back to the raw depth, whose built-in hubs the user can
    // neither see nor act on.
    check('hub_depth_raw is never a fallback',
        deriveTopologyInfo(device({sections: {topology: {hub_depth_raw: 3}}}),
            byId).hubDepthExternal === null);
    check('a stringified depth is not a number',
        deriveTopologyInfo(device({sections: {topology: {
            hub_depth_external: '2'}}}), byId).hubDepthExternal === null);
}
{
    // The id is opaque: an entry whose id looks like it sits under a dock's
    // bus learns nothing from that. Only topology keys count.
    const router = device({id: 'tb:0-1', headline: 'CalDigit TS4'});
    const lookalike = device({id: 'usb:7-1.4'});
    check('no anchor is ever derived from the id string',
        deriveTopologyInfo(lookalike, new Map([[router.id, router]])).viaId
            === null);
}
{
    // Threat T-05-08: a cyclic or very deep parent_id chain must not hang
    // the Shell's main loop.
    const a = device({id: 'usb:1-1', sections: {topology: {parent_id: 'usb:1-2'}}});
    const b = device({id: 'usb:1-2', sections: {topology: {parent_id: 'usb:1-1',
        via: 'tb:0-1'}}});
    const cyc = new Map([[a.id, a], [b.id, b]]);
    check('a two-entry parent_id cycle terminates with no anchor',
        !throws(() => deriveTopologyInfo(a, cyc))
        && deriveTopologyInfo(a, cyc).viaId === null);
    // The entry's own via would win before any walk, so the self-loop sits
    // on the parent.
    const child = device({id: 'usb:2-1.1', sections: {topology: {
        parent_id: 'usb:2-1'}}});
    const self = device({id: 'usb:2-1', sections: {topology: {
        parent_id: 'usb:2-1', via: 'tb:0-1'}}});
    check('a parent that names itself as parent terminates',
        deriveTopologyInfo(child, new Map([[child.id, child],
            [self.id, self]])).viaId === null);
    check('an entry whose own parent_id is itself terminates',
        !throws(() => deriveTopologyInfo(device({id: 'usb:2-2', sections: {
            topology: {parent_id: 'usb:2-2'}}}), new Map())));

    // A chain longer than the 16-step bound gives up rather than walking on.
    const chain = (length, viaOnTop) => {
        const map = new Map();
        for (let i = 0; i < length; i++) {
            const topology = i === 0
                ? (viaOnTop ? {via: 'tb:0-1'} : {})
                : {parent_id: `usb:9-${i - 1}`};
            map.set(`usb:9-${i}`, device({id: `usb:9-${i}`,
                sections: {topology}}));
        }
        map.set('tb:0-1', device({id: 'tb:0-1', headline: 'Router'}));
        return map;
    };
    const longChain = chain(40, true);
    check('a chain past the bound gives up with no anchor',
        deriveTopologyInfo(longChain.get('usb:9-39'), longChain).viaId === null);
    const shortChain = chain(10, true);
    check('a chain within the bound still resolves',
        deriveTopologyInfo(shortChain.get('usb:9-9'), shortChain).viaHeadline
            === 'Router');
    // A parent the store does not hold: the tree top is unknown.
    const lost = device({id: 'usb:3-1.1', sections: {topology: {
        parent_id: 'usb:3-1'}}});
    check('a parent missing from the store gives no anchor',
        deriveTopologyInfo(lost, new Map([[lost.id, lost]])).viaId === null);
}
{
    check('no byId: the entry\'s own via still reads, headline null',
        (() => {
            const t = deriveTopologyInfo(device({sections: {topology: {
                via: 'typec:port0'}}}), undefined);
            return t.viaId === 'typec:port0' && t.viaHeadline === null;
        })());
    check('undefined in, all null out',
        (() => {
            const t = deriveTopologyInfo(undefined, undefined);
            return t.hubDepthExternal === null && t.viaId === null
                && t.viaHeadline === null;
        })());
    check('a non-string via is ignored',
        deriveTopologyInfo(device({sections: {topology: {via: 5}}}), new Map())
            .viaId === null);
}

{
    // Phase 7 (orchestrator ruling 6, RESEARCH Pitfall 2): a Type-C port's
    // topology.via names the Thunderbolt router BEHIND it, so the port never
    // reads "Through:" its own dock. A display's via names its port.
    const port = device({id: 'typec:port0', category: 'typec_port',
        headline: 'USB-C Port 0', sections: {topology: {via: 'tb:0-1'},
            typec: {dp_lanes: 4}}});
    const dock = device({id: 'tb:0-1', category: 'thunderbolt_device',
        headline: 'TB3 Dock', sections: {topology: {tb_route: '0-1', tb_depth: 1}}});
    const screen = device({id: 'drm:card0-DP-1', category: 'display',
        headline: 'LS34A650U', sections: {topology: {via: 'typec:port0'}}});
    const byId = new Map([port, dock, screen].map(d => [d.id, d]));
    const p = deriveTopologyInfo(port, byId);
    check('a typec_port with a downstream via has no anchor',
        p.viaId === null && p.viaHeadline === null);
    const parentless = device({id: 'typec:port1', category: 'typec_port',
        sections: {topology: {via: 'tb:0-1', parent_id: 'typec:port9'}}});
    check('a typec_port never walks a tree for an anchor',
        deriveTopologyInfo(parentless, byId).viaId === null);
    const s = deriveTopologyInfo(screen, byId);
    check("the display still anchors to its port 'typec:port0'",
        s.viaId === 'typec:port0' && s.viaHeadline === 'USB-C Port 0');
}

// --- dataLinkForPort --------------------------------------------------------

print('# dataLinkForPort — the data_link verdict of the port\'s USB entry');
{
    const cableLimit = verdict('data_link', 'cable_limit', 'notice', 'cable', {
        active_mbps: 480, cable_max_mbps: 480, host_max_mbps: 10000,
        device_max_mbps: 10000,
    });
    const attached = device({id: 'usb:3-1', sections: {
        link: {speed_mbps: 480},
        verdicts: [dataRate('below_capability', 'info', 'unknown'), cableLimit],
    }});
    const plain = device({id: 'usb:4-1', sections: {link: {speed_mbps: 480}}});
    const byId = new Map([[attached.id, attached], [plain.id, plain]]);
    const port = usbId => device({id: 'typec:port0', category: 'typec_port',
        sections: {topology: {usb_device_id: usbId}}});

    const found = dataLinkForPort(port('usb:3-1'), byId);
    check('the port reaches the data_link verdict through usb_device_id',
        found?.code === 'cable_limit' && found?.facts?.cable_max_mbps === 480);
    check('it is the data_link family, not data_rate',
        found?.family === 'data_link');
    check('an attached entry with no data_link verdict gives undefined',
        dataLinkForPort(port('usb:4-1'), byId) === undefined);
    check('an id the store does not hold gives undefined',
        dataLinkForPort(port('usb:9-9'), byId) === undefined);
    check('a non-string usb_device_id gives undefined',
        dataLinkForPort(port(7), byId) === undefined);
    check('a port with no topology gives undefined',
        dataLinkForPort(device({category: 'typec_port'}), byId) === undefined);
    check('no byId gives undefined',
        dataLinkForPort(port('usb:3-1'), undefined) === undefined);
    check('undefined in never throws',
        !throws(() => dataLinkForPort(undefined, undefined))
        && dataLinkForPort(undefined, undefined) === undefined);
}
{
    // Phase 7 (TB-03, RESEARCH F2): with a Thunderbolt dock on the port, the
    // dock carries the data_link verdict and the port names it through via.
    const hostLimit = verdict('data_link', 'host_limit', 'info', 'host', {
        active_mbps: 20000, host_max_mbps: 20000, device_max_mbps: 40000,
    });
    const dock = device({id: 'tb:0-1', category: 'thunderbolt_device',
        headline: 'TB3 Dock', sections: {topology: {tb_route: '0-1', tb_depth: 1},
            verdicts: [hostLimit]}});
    const cableLimit = verdict('data_link', 'cable_limit', 'notice', 'cable', {
        active_mbps: 480, cable_max_mbps: 480,
    });
    const usbWith = device({id: 'usb:3-1', sections: {verdicts: [cableLimit]}});
    const usbWithout = device({id: 'usb:4-1', sections: {link: {speed_mbps: 480}}});
    const usbVia = device({id: 'usb:5-1', sections: {verdicts: [cableLimit]}});
    const byId = new Map([dock, usbWith, usbWithout, usbVia].map(d => [d.id, d]));
    const port = topology => device({id: 'typec:port0', category: 'typec_port',
        sections: {topology}});

    check('usb_device_id with a cable_limit verdict is unchanged',
        dataLinkForPort(port({usb_device_id: 'usb:3-1', via: 'tb:0-1'}), byId)
            ?.code === 'cable_limit');
    check('no usb_device_id: the via router carries the verdict',
        dataLinkForPort(port({via: 'tb:0-1'}), byId)?.code === 'host_limit');
    check('a via naming a stored usb_device gives undefined',
        dataLinkForPort(port({via: 'usb:5-1'}), byId) === undefined);
    check('a via the store does not hold gives undefined',
        dataLinkForPort(port({via: 'tb:9-9'}), byId) === undefined);
    check('a usb_device_id entry without data_link falls back to the router',
        dataLinkForPort(port({usb_device_id: 'usb:4-1', via: 'tb:0-1'}), byId)
            ?.code === 'host_limit');
}

print('# every class the helper returns has a stylesheet rule behind it');
{
    const css = readSource('usbee@bitcreed.us/stylesheet.css');
    check('stylesheet.css is readable', css.length > 0);
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, '');
    // Cross-file link: a typo on either side is a silent no-op, never an
    // error, so the pairing is pinned here rather than left to the eye.
    check('.usbee-link-below-capability is exactly the orange',
        /\.usbee-link-below-capability\s*\{\s*color:\s*#e5a50a;\s*\}/.test(rules));
    check('.usbee-link-degraded is exactly the red',
        /\.usbee-link-degraded\s*\{\s*color:\s*#e01b24;\s*\}/.test(rules));

    // Source order is load-bearing, not cosmetic. `.usbee-row-rate` and
    // `.usbee-detail-value` both set `color` at the same single-class
    // specificity, so a verdict rule placed EARLIER loses the cascade and
    // renders nothing at all.
    for (const cls of ['.usbee-link-below-capability', '.usbee-link-degraded']) {
        check(`${cls} sits after .usbee-row-rate in source order`,
            css.indexOf(cls) > css.indexOf('.usbee-row-rate'));
        check(`${cls} sits after .usbee-detail-value in source order`,
            css.indexOf(cls) > css.indexOf('.usbee-detail-value'));
    }

    // Nominal and the tile carry no verdict color (261209-l9i).
    check('the removed hex appears nowhere, comments included',
        !/2ec27e/i.test(css));
    check('there is no at-capability rule',
        !rules.includes('.usbee-link-at-capability'));
    check('there is no tile-family selector', !rules.includes('usbee-tile-'));
    check('there is no selector on the Shell\'s subtitle class',
        !rules.includes('quick-toggle-subtitle'));
}

// --- Summary ----------------------------------------------------------------
print('');
if (failures === 0)
    print('ALL TESTS PASSED');
else
    print(`${failures} ASSERTION(S) FAILED`);

System.exit(failures === 0 ? 0 : 1);
