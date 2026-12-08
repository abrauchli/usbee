// SPDX-License-Identifier: GPL-3.0-or-later
// tests/link-verdict.test.js
//
// Unit tests of src/link-verdict.js: rate formatting, verdict composition,
// the Capability row, the connector hint, hub and alt-mode facts, headline
// resolution, the built-in filter, the USB ID row, the PDO ceiling marker,
// the tile capability brand and ranking, and the verdict colour classes.
//
// Moved verbatim out of tests/forward-compat.test.js in Plan 05-01 so each
// zero-import policy module has its own suite and the wave-2 plans of Phase
// 05 can rewrite their cases in parallel without colliding in one file.
//
// Runtime — plain GJS, NOT node:test (see tests/forward-compat.test.js for
// why). link-verdict.js imports nothing,
// so it loads under bare gjs in CI.
//
// Run from the repo root:
//     gjs -m tests/link-verdict.test.js
// Exit status is non-zero if any assertion fails.

import System from 'system';
import GLib from 'gi://GLib';

import {
    deriveAltMode, deriveCapabilityTile, deriveHubInfo, deriveLinkInfo,
    formatCapabilityBrand, formatRate, formatUsbId, hasLinkIssue,
    isBuiltInDevice, maxPdoIndex, resolveHeadline, usbIdRowText,
    verdictStyleClass, verdictTileStyleClass, verdictTileStyleClasses,
} from '../usbee@bitcreed.us/src/link-verdict.js';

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

// --- Fixtures ---------------------------------------------------------------
// Every device shape below is either quoted verbatim from the daemon's
// consumer specs (DBUS-BOS-CONSUMER-SPEC.md §7, DBUS-TRIM-CONSUMER-SPEC.md
// §8 — values captured live from the daemon's reference machine) or is the
// deliberate "future daemon" shape.

function device(overrides) {
    return Object.assign({
        id: 'usb:1-1',
        category: 'UsbDevice',
        device_class: 'Unknown',
        device_subclass: '',
        status: 'Attached',
        headline: 'A Device',
        subtitle: '',
        icon: '',
        vendor: '',
        product: 'A Device',
        vendor_id: 0,
        product_id: 0,
        primary_driver: 'usbcore',
        properties: [],
        port_number: -1,
        link_speed_mbps: 480,
        usb_version: '2.1',
        power: {power_in_mw: 0, power_out_mw: 0, contract_mw: 0, power_role: ''},
        charging_diag: {present: false, bottleneck: '', summary: '', detail: '', is_warning: false},
        pdo_list: [],
        active_pdo_index: -1,
    }, overrides);
}

// BOS spec §7.5 — 7 of 11 entries on the reference machine. No BOS at all.
const noBos = () => device({
    properties: [['serial', 'ABC'], ['usb_max_power_ma', '100'],
        ['transport.usb2', 'true']],
});

// BOS spec §7.1 — RTL8153 NIC: SuperSpeed-capable, linked at High Speed,
// vendor declares full function at 480. Informational, NOT a warning.
const belowCapability = () => device({
    id: 'usb:5-2.1.1',
    headline: 'USB 10/100/1000 LAN',
    properties: [
        ['usb_max_power_ma', '350'],
        ['transport.usb2', 'true'],
        ['usb_capable_speed_mbps', '5000'],
        ['usb_capable_speed', 'SuperSpeed 5 Gbps'],
        ['usb_functional_floor_mbps', '480'],
        ['usb_link_verdict', 'BelowCapability'],
        ['port.id', '5-2.1-port1'],
        ['power.source', 'bus'],
        ['kernel.quirks', 'NO_LPM'],
        ['product_db', 'RTL8153 Gigabit Ethernet Adapter'],
    ],
});

// TRIM spec §8.1 — the RTS5411 hub whose SuperSpeed companion never trained.
const hubWithDeadCompanion = () => device({
    id: 'usb:5-2',
    category: 'Hub',
    headline: '4-Port USB 2.0 Hub',
    product: '4-Port USB 2.0 Hub',
    properties: [
        ['usb_bos_container_id', 'f1adf5ec-1150-0540-91ec-71ca7101b6a2'],
        ['usb_capable_speed_mbps', '5000'],
        ['usb_capable_speed', 'SuperSpeed 5 Gbps'],
        ['usb_functional_floor_mbps', '12'],
        ['usb_link_verdict', 'BelowCapability'],
        ['port.id', 'usb5-port2'],
        ['port.peer_id', 'usb6-port2'],
        ['port.peer_state', 'not attached'],
        ['port.connect_type', 'hotplug'],
        ['hub.ports_total', '4'],
        ['hub.ports_used', '2'],
        ['power.source', 'self'],
        ['hub.power_committed_ma', '100'],
        ['product_db', 'RTS5411 Hub'],
    ],
});

// The ICY BOX enclosure on the reporting machine: SuperSpeed-capable and
// actually linked at 5000, so the daemon calls it AtCapability. The ONLY
// live shape that renders green (quick task 260917-i43).
const atCapability = () => device({
    id: 'usb:2-1',
    headline: 'ICY BOX IB-1817M-C31',
    link_speed_mbps: 5000,
    properties: [
        ['usb_capable_speed_mbps', '5000'],
        ['usb_capable_speed', 'SuperSpeed 5 Gbps'],
        ['usb_link_verdict', 'AtCapability'],
        ['power.source', 'self'],
    ],
});

// The genuinely actionable case: linked below the device's own floor.
const degraded = () => device({
    id: 'usb:3-1',
    link_speed_mbps: 480,
    properties: [
        ['usb_capable_speed_mbps', '10000'],
        ['usb_capable_speed', 'SuperSpeed+ 10 Gbps'],
        ['usb_capable_gen', 'Gen 2x1'],
        ['usb_functional_floor_mbps', '5000'],
        ['usb_link_verdict', 'Degraded'],
        ['usb_link_degraded', 'true'],
        ['port.peer_state', 'not attached'],
    ],
});

// --- formatRate -------------------------------------------------------------

print('# formatRate — the shared Mbit/s → human renderer');
{
    check('480 renders as Mb/s', formatRate(480) === '480 Mb/s');
    check('5000 renders without a trailing .0', formatRate(5000) === '5 Gb/s');
    check('1500 keeps one decimal', formatRate(1500) === '1.5 Gb/s');
    check('10000 rounds to whole Gb/s', formatRate(10000) === '10 Gb/s');
    check('40000 rounds to whole Gb/s', formatRate(40000) === '40 Gb/s');
    // A zero link speed on this wire means "not reported", never "stopped",
    // so the caller must render no row rather than "0 Mb/s".
    check('0 renders nothing', formatRate(0) === '');
    check('negative renders nothing', formatRate(-1) === '');
    check('NaN renders nothing', formatRate(Number.NaN) === '');
    check('undefined renders nothing', formatRate(undefined) === '');
}

// --- Verdict composition ----------------------------------------------------

print('# deriveLinkInfo — verdict composition');
{
    const info = deriveLinkInfo(noBos());
    check('no BOS: verdict is null', info.verdict === null);
    check('no BOS: not a warning', info.isWarning === false);
    check('no BOS: no capability text', info.capableText === '');
    check('no BOS: no floor', info.floorMbps === null);
    check('no BOS: rate still renders', info.rateText === '480 Mb/s');
    check('no BOS: no connector hint', info.connectorHint === null);
}
{
    const info = deriveLinkInfo(belowCapability());
    check('BelowCapability: verdict read', info.verdict === 'BelowCapability');
    // THE rule (BOS spec §6): capable > negotiated is NOT a warning.
    check('BelowCapability is NOT a warning', info.isWarning === false);
    check('BelowCapability: capability label available for the copy',
        info.capableText === 'SuperSpeed 5 Gbps');
    check('BelowCapability: floor parsed', info.floorMbps === 480);
    // No companion port on this entry — no evidence, so no cable claim.
    check('BelowCapability without peer state: no connector hint',
        info.connectorHint === null);
}
{
    const info = deriveLinkInfo(degraded());
    check('Degraded: verdict read', info.verdict === 'Degraded');
    check('Degraded IS a warning', info.isWarning === true);
    check('Degraded: floor drives the "needs" copy', info.floorText === '5 Gb/s');
    check('Degraded: generation available for the technical row',
        info.capableGen === 'Gen 2x1');
}
{
    // BOS spec §3.2 — new verdict values may appear without an interface
    // bump. An unrecognised one must render neutrally, never as a warning.
    const info = deriveLinkInfo(device({
        properties: [['usb_link_verdict', 'CosmicallyDegraded'],
            ['usb_capable_speed', 'SuperSpeed 5 Gbps']],
    }));
    check('unknown verdict collapses to null', info.verdict === null);
    check('unknown verdict does not warn', info.isWarning === false);
    check('unknown verdict raises no connector hint', info.connectorHint === null);
}
{
    // BOS spec §5.2 — the kernel refuses to read this device's BOS.
    // Capability is UNKNOWN. This must never become "USB 2 only".
    const info = deriveLinkInfo(device({
        properties: [['usb_bos_suppressed', 'true'],
            ['port.peer_state', 'not attached']],
    }));
    check('bos_suppressed is surfaced as a flag', info.bosSuppressed === true);
    check('bos_suppressed produces NO verdict', info.verdict === null);
    check('bos_suppressed produces NO warning', info.isWarning === false);
    check('bos_suppressed produces NO connector hint', info.connectorHint === null);
}
{
    // BOS spec §5.3 — a BOS with no speed-bearing capability. Render nothing.
    const info = deriveLinkInfo(device({
        properties: [['usb_altmode_svids', 'ff01'],
            ['usb_altmode_state', 'NotAttempted'],
            ['usb_altmode_failure', 'no_battery']],
    }));
    check('billboard-only BOS: no verdict', info.verdict === null);
    check('billboard-only BOS: no warning', info.isWarning === false);
}

// --- The Capability row (quick task 260910-n10) ----------------------------

print('# deriveLinkInfo — the Capability row states a fact and suppresses noise');
{
    // The live RTL8153: SuperSpeed silicon linked at High Speed. The row
    // exists to carry the device's own rating — and NOTHING about where that
    // rating could be met, because this device is capped by a USB-2.0-only
    // hub inside a monitor and no port on the machine would help.
    check('BelowCapability with a higher capability shows the row',
        deriveLinkInfo(belowCapability()).showCapability === true);
    check('the row value is the daemon capability label, verbatim',
        deriveLinkInfo(belowCapability()).capableText === 'SuperSpeed 5 Gbps');
    check('Degraded also shows the row',
        deriveLinkInfo(degraded()).showCapability === true);
}
{
    // A row reading "Capability: 480 Mb/s" beside "Link: 480 Mb/s" is noise.
    const dev = device({
        link_speed_mbps: 480,
        properties: [['usb_capable_speed_mbps', '480'],
            ['usb_capable_speed', 'High Speed 480 Mbps'],
            ['usb_link_verdict', 'BelowCapability']],
    });
    check('capability equal to the link is suppressed',
        deriveLinkInfo(dev).showCapability === false);
}
{
    // Numbers beat prose: a daemon that says "below" while reporting a
    // capability at or under the link gets no row.
    const dev = device({
        link_speed_mbps: 5000,
        properties: [['usb_capable_speed_mbps', '480'],
            ['usb_capable_speed', 'High Speed 480 Mbps'],
            ['usb_link_verdict', 'BelowCapability']],
    });
    check('a capability below the link is suppressed',
        deriveLinkInfo(dev).showCapability === false);
}
{
    check('AtCapability is suppressed — the Link row already says it',
        deriveLinkInfo(device({
            link_speed_mbps: 10000,
            properties: [['usb_capable_speed_mbps', '10000'],
                ['usb_capable_speed', 'SuperSpeed+ 10 Gbps'],
                ['usb_link_verdict', 'AtCapability']],
        })).showCapability === false);
    check('no BOS at all: no row', deriveLinkInfo(noBos()).showCapability === false);
    check('bos_suppressed: no row (capability is UNKNOWN, not slow)',
        deriveLinkInfo(device({
            properties: [['usb_bos_suppressed', 'true']],
        })).showCapability === false);
}
{
    // BOS spec §3.2 forward-compat. Without the numeric twin the verdict is
    // the only evidence, so an unrecognised verdict must say nothing.
    const withVerdict = v => deriveLinkInfo(device({
        properties: [['usb_capable_speed', 'SuperSpeed 5 Gbps'],
            ['usb_link_verdict', v]],
    })).showCapability;
    check('no numeric twin + BelowCapability still shows the row',
        withVerdict('BelowCapability') === true);
    check('no numeric twin + Degraded still shows the row',
        withVerdict('Degraded') === true);
    check('no numeric twin + AtCapability shows nothing',
        withVerdict('AtCapability') === false);
    check('no numeric twin + an unknown verdict shows nothing',
        withVerdict('CosmicallyDegraded') === false);
    check('a capability number with no label shows nothing',
        deriveLinkInfo(device({
            properties: [['usb_capable_speed_mbps', '5000'],
                ['usb_link_verdict', 'BelowCapability']],
        })).showCapability === false);
}

// --- The connector hint (BOS §6 × TRIM §6) ---------------------------------

print('# deriveLinkInfo — the connector hint names no socket and no cause');
{
    const info = deriveLinkInfo(hubWithDeadCompanion());
    check('BelowCapability + companion port → cause-agnostic hint',
        info.connectorHint === 'ss-cause-unknown');
    check('…and it is still not a warning', info.isWarning === false);
}
{
    // THE REGRESSION THIS FIX EXISTS FOR. The kernel's `peer` symlink comes
    // from ACPI `_PLD` (or a bare index guess) and is wrong on the project's
    // reference machine: the USB-C socket's SuperSpeed lanes live on
    // `usb6-port1`, not on the `usb6-port2` that `_PLD` claims. A healthy
    // USB 3 hub on that socket therefore shows a `not attached` companion
    // while its own SuperSpeed half is up and running at 5 Gb/s. USBee must
    // NOT turn that into a "USB 2-only cable" verdict — the peer state's
    // VALUE must select nothing.
    const states = ['not attached', 'powered', 'reconnecting',
        'configured', 'suspended', 'addressed', 'default'];
    const tokens = new Set(states.map(state => {
        const dev = hubWithDeadCompanion();
        dev.properties = dev.properties.map(
            ([k, v]) => k === 'port.peer_state' ? [k, state] : [k, v]);
        return deriveLinkInfo(dev).connectorHint;
    }));
    check('every kernel peer state yields the same cause-agnostic token',
        tokens.size === 1 && tokens.has('ss-cause-unknown'));
}
{
    // TRIM spec §6 row 4 — the live TP-Link UB500 case: a not-attached
    // companion on a device that publishes no BOS is just a fact about the
    // connector. SAY NOTHING.
    const dev = noBos();
    dev.properties = [...dev.properties, ['port.peer_state', 'not attached']];
    check('no BOS + not attached → say nothing',
        deriveLinkInfo(dev).connectorHint === null);
}
{
    // AtCapability: the link is already as fast as the device gets.
    const dev = device({
        link_speed_mbps: 10000,
        properties: [['usb_capable_speed_mbps', '10000'],
            ['usb_link_verdict', 'AtCapability'],
            ['port.peer_state', 'not attached']],
    });
    check('AtCapability raises no connector hint',
        deriveLinkInfo(dev).connectorHint === null);
}
{
    // Not SuperSpeed-capable → the SuperSpeed lanes are not the story.
    const dev = device({
        properties: [['usb_capable_speed_mbps', '480'],
            ['usb_link_verdict', 'BelowCapability'],
            ['port.peer_state', 'not attached']],
    });
    check('sub-SuperSpeed capability raises no connector hint',
        deriveLinkInfo(dev).connectorHint === null);
}
{
    // TRIM spec §3.5 — new kernel states may appear. Render neutrally.
    const dev = hubWithDeadCompanion();
    dev.properties = dev.properties.map(
        ([k, v]) => k === 'port.peer_state' ? [k, 'quantum-tunnelling'] : [k, v]);
    check('unknown peer state raises no hint',
        deriveLinkInfo(dev).connectorHint === null);
}

// --- hasLinkIssue -----------------------------------------------------------

print('# hasLinkIssue — only Degraded and over-budget');
{
    check('no BOS is not an issue', hasLinkIssue(noBos()) === false);
    check('BelowCapability is not an issue', hasLinkIssue(belowCapability()) === false);
    check('the live hub case is not an issue',
        hasLinkIssue(hubWithDeadCompanion()) === false);
    check('Degraded is an issue', hasLinkIssue(degraded()) === true);
    check('an over-budget hub is an issue', hasLinkIssue(device({
        category: 'Hub',
        properties: [['hub.power_budget_ma', '500'],
            ['hub.power_committed_ma', '620']],
    })) === true);
    check('a within-budget hub is not an issue', hasLinkIssue(device({
        category: 'Hub',
        properties: [['hub.power_budget_ma', '500'],
            ['hub.power_committed_ma', '188']],
    })) === false);
    check('a device with no properties at all is not an issue',
        hasLinkIssue(device({properties: undefined})) === false);
}

// --- deriveHubInfo ----------------------------------------------------------

print('# deriveHubInfo — absent is not zero');
{
    const hub = deriveHubInfo(hubWithDeadCompanion());
    check('ports parsed', hub.portsUsed === 2 && hub.portsTotal === 4);
    // TRIM spec §7.3: a self-powered hub publishes no budget.
    check('absent budget stays null', hub.budgetMa === null);
    check('committed parsed', hub.committedMa === 100);
    check('no budget means never over budget', hub.overBudget === false);
}
{
    // TRIM spec §7.3 — "0" is a real answer ("this hub has ports and none
    // are occupied"), and must not collapse into "unknown".
    const hub = deriveHubInfo(device({
        properties: [['hub.ports_total', '4'], ['hub.ports_used', '0']],
    }));
    check('ports_used "0" is a real 0, not null', hub.portsUsed === 0);
    const missing = deriveHubInfo(device({properties: [['hub.ports_total', '4']]}));
    check('absent ports_used is null, not 0', missing.portsUsed === null);
}
{
    const hub = deriveHubInfo(device({
        properties: [['hub.ports_used', 'lots'], ['hub.power_budget_ma', '']],
    }));
    check('garbage integer values collapse to null',
        hub.portsUsed === null && hub.budgetMa === null);
}

// --- deriveAltMode ----------------------------------------------------------

print('# deriveAltMode — facts, with one actionable case');
{
    // BOS spec §7.4 — the Samsung monitor on a USB-A-to-C cable. A quiet
    // fact, never a fault.
    const alt = deriveAltMode(device({
        properties: [['usb_altmode_svids', 'ff01'],
            ['usb_altmode_state', 'NotAttempted'],
            ['usb_altmode_failure', 'no_battery']],
    }));
    check('NotAttempted is not actionable', alt.actionable === false);
    check('svids parsed', alt.svids.length === 1 && alt.svids[0] === 'ff01');
    check('failure reasons parsed', alt.failures.includes('no_battery'));
}
{
    const alt = deriveAltMode(device({
        properties: [['usb_altmode_svids', 'ff01,8087'],
            ['usb_altmode_state', 'Unsuccessful'],
            ['usb_altmode_failure', 'no_usb_pd,no_battery']],
    }));
    check('Unsuccessful + no_usb_pd IS actionable', alt.actionable === true);
    check('multi-SVID list splits', alt.svids.length === 2);
}
{
    const alt = deriveAltMode(device({
        properties: [['usb_altmode_state', 'Unsuccessful'],
            ['usb_altmode_failure', 'flux_capacitor_offline']],
    }));
    check('unknown failure tokens are ignored, not actionable',
        alt.actionable === false);
    const none = deriveAltMode(noBos());
    check('no billboard: empty, not actionable',
        none.svids.length === 0 && none.state === '' && none.actionable === false);
}

// --- resolveHeadline --------------------------------------------------------

print('# resolveHeadline — product_db fills in, never overrides');
{
    // TRIM spec §8.4 — Intel Bluetooth publishes no iProduct at all.
    check('empty product + product_db + vendor → "Intel AX200 Bluetooth"',
        resolveHeadline(device({
            product: '', vendor: 'Intel', headline: 'Intel Wireless',
            properties: [['product_db', 'AX200 Bluetooth']],
        })) === 'Intel AX200 Bluetooth');
    check('vendor already in the db name is not repeated',
        resolveHeadline(device({
            product: '', vendor: 'Realtek', headline: 'Realtek Hub',
            properties: [['product_db', 'Realtek RTS5411 Hub']],
        })) === 'Realtek RTS5411 Hub');
    // §7.4 — advisory only; a real iProduct always wins.
    check('a real product name is never overridden',
        resolveHeadline(hubWithDeadCompanion()) === '4-Port USB 2.0 Hub');
    check('no product_db falls back to the headline',
        resolveHeadline(device({product: '', headline: 'Fallback'})) === 'Fallback');
    check('no headline either falls back to the id',
        resolveHeadline(device({product: '', headline: '', id: 'usb:9-9'}))
            === 'usb:9-9');
}

// --- Built-in device filter (quick task 260915-i4w) -------------------------

print('# isBuiltInDevice — only a positive "fixed" counts');
{
    check('mount=fixed is built in',
        isBuiltInDevice(device({properties: [['mount', 'fixed']]})) === true);
    check('mount=removable is not built in',
        isBuiltInDevice(device({properties: [['mount', 'removable']]})) === false);
    // usbeehive drops "unknown" and "" rather than forwarding them, so an
    // absent mount is the ordinary case on a quiet sysfs. It must never read
    // as built-in — that would hide arbitrary hotplugged hardware.
    check('an absent mount is NOT built in',
        isBuiltInDevice(device({properties: []})) === false);
    check('a device with no properties at all is NOT built in',
        isBuiltInDevice(device({})) === false);
    check('undefined is NOT built in', isBuiltInDevice(undefined) === false);
    // Match the token exactly: a future daemon emitting "Fixed" must not
    // silently start hiding hardware on a case-insensitive compare.
    check('the token is matched exactly, not case-insensitively',
        isBuiltInDevice(device({properties: [['mount', 'Fixed']]})) === false);
    // Type-C port rows carry no mount at all — which is what lets
    // hide-builtin-devices and hide-empty-ports compose instead of overlap.
    check('a Type-C port row is never built in',
        isBuiltInDevice(device({category: 'TypeCPort', properties: []})) === false);
}

// --- USB ID row + PDO ceiling marker (quick task 260915-ikd) ----------------

print('# formatUsbId prints the lsusb form, or nothing at all');
{
    check('a resolved pair formats lowercase and colon separated',
        formatUsbId(device({vendor_id: 0x1d6b, product_id: 0x0003})) === '1d6b:0003');
    check('both sides zero-pad to four hex digits',
        formatUsbId(device({vendor_id: 0x5, product_id: 0x29})) === '0005:0029');
    check('0xffff on both sides is still in range',
        formatUsbId(device({vendor_id: 0xffff, product_id: 0xffff})) === 'ffff:ffff');
    // Lowercase is not cosmetic: the daemon formats its own fallback as
    // {:04x}:{:04x}, and usbIdRowText() compares against that.
    check('hex digits are lowercase',
        formatUsbId(device({vendor_id: 0x8087, product_id: 0xABCD})) === '8087:abcd');
    // Type-C port entries hardcode the pair to zero, so 0000:0000 would
    // otherwise render on every port row and say nothing.
    check('0/0 says nothing (the Type-C port row case)',
        formatUsbId(device({vendor_id: 0, product_id: 0})) === '');
    // ...but a lone zero is a legal half of a real ID, not a sentinel.
    check('a zero vendor beside a real product still renders',
        formatUsbId(device({vendor_id: 0, product_id: 0x1234})) === '0000:1234');
    check('a real vendor beside a zero product still renders',
        formatUsbId(device({vendor_id: 0x1234, product_id: 0})) === '1234:0000');
    // The descriptor fields are 16-bit, so anything wider is a malformed
    // wire — and inventing a five-digit ID would be worse than silence.
    check('a vendor above 0xffff says nothing',
        formatUsbId(device({vendor_id: 0x10000, product_id: 1})) === '');
    check('a product above 0xffff says nothing',
        formatUsbId(device({vendor_id: 1, product_id: 0x10000})) === '');
    check('a negative value says nothing',
        formatUsbId(device({vendor_id: -1, product_id: 1})) === '');
    check('a non-integer says nothing',
        formatUsbId(device({vendor_id: 1.5, product_id: 1})) === '');
    check('a numeric string says nothing',
        formatUsbId(device({vendor_id: '1d6b', product_id: '0003'})) === '');
    check('an absent field says nothing',
        formatUsbId(device({vendor_id: undefined, product_id: 3})) === '');
    check('NaN says nothing',
        formatUsbId(device({vendor_id: NaN, product_id: 3})) === '');
    // Total function: an exception here would be thrown inside gnome-shell's
    // own process, not inside a sandbox.
    check('undefined in, empty string out — never a throw',
        formatUsbId(undefined) === '');
    check('an empty object says nothing', formatUsbId({}) === '');
}

print('# usbIdRowText suppresses only when the ID is already on screen');
{
    // The case the daemon already covers by itself: it substitutes the
    // formatted ID for a missing product name, and pins that with its own
    // test (headline == "dead:beef"). Repeating it as a row says the same
    // thing twice.
    check('a daemon-fallback headline suppresses the row',
        usbIdRowText(device({
            headline: 'dead:beef', product: '',
            vendor_id: 0xdead, product_id: 0xbeef,
        })) === '');
    // The gap this actually closes: the name resolved, so the exact part
    // number is nowhere on screen.
    check('a resolved name renders the row',
        usbIdRowText(device({
            headline: 'Intel Wireless', product: 'Intel Wireless',
            vendor_id: 0x8087, product_id: 0x0029,
        })) === '8087:0029');
    check('a headline that merely embeds the ID also suppresses it',
        usbIdRowText(device({
            headline: 'Linux Foundation 3.0 root hub (1d6b:0003)',
            product: 'root hub', vendor_id: 0x1d6b, product_id: 0x0003,
        })) === '');
    // Case-insensitive, so a future daemon emitting uppercase still
    // suppresses even though both sides lowercase today.
    check('an uppercase headline ID still suppresses',
        usbIdRowText(device({
            headline: 'DEAD:BEEF', product: '',
            vendor_id: 0xdead, product_id: 0xbeef,
        })) === '');
    check('surrounding whitespace does not defeat the match',
        usbIdRowText(device({
            headline: '  dead:beef  ', product: '',
            vendor_id: 0xdead, product_id: 0xbeef,
        })) === '');
    // A near miss is not a match — 1d6b:0003 is not inside 1d6b:0002.
    check('a DIFFERENT ID in the headline does not suppress',
        usbIdRowText(device({
            headline: '1d6b:0002', product: '',
            vendor_id: 0x1d6b, product_id: 0x0003,
        })) === '1d6b:0003');
    // The comparison must run against what is DISPLAYED, which is
    // resolveHeadline()'s answer — here the id field, not the empty headline.
    check('the comparison runs against the displayed headline',
        usbIdRowText(device({
            headline: '', id: '0bda:8153', product: '',
            vendor_id: 0x0bda, product_id: 0x8153,
        })) === '');
    check('the 0/0 port row stays suppressed here too',
        usbIdRowText(device({headline: 'USB-C port'})) === '');
    check('undefined in, empty string out', usbIdRowText(undefined) === '');
}

print('# maxPdoIndex marks a ceiling only when it is unambiguous');
{
    const pdo = (index, powerMw) => ({
        index, kind: 'Fixed', voltage_mv: 5000, max_voltage_mv: 5000,
        current_ma: 3000, power_mw: powerMw, is_active: false,
    });

    check('the unique highest power wins',
        maxPdoIndex([pdo(0, 15000), pdo(1, 27000), pdo(2, 100000)]) === 2);
    check('the ceiling need not be last in the list',
        maxPdoIndex([pdo(0, 100000), pdo(1, 27000), pdo(2, 15000)]) === 0);
    check('the daemon index is returned, not the array position',
        maxPdoIndex([pdo(7, 15000), pdo(9, 60000)]) === 9);
    // Marking several rows "max" is noise, not guidance.
    check('a tied maximum says nothing',
        maxPdoIndex([pdo(0, 15000), pdo(1, 60000), pdo(2, 60000)]) === null);
    // ...but a tie that is later beaten is not a tie at the top.
    check('a tie BELOW the maximum does not suppress it',
        maxPdoIndex([pdo(0, 15000), pdo(1, 15000), pdo(2, 60000)]) === 2);
    // With one PDO the ceiling is trivially itself: zero information.
    check('a single PDO says nothing', maxPdoIndex([pdo(0, 15000)]) === null);
    check('an empty list says nothing', maxPdoIndex([]) === null);
    check('a list that advertises no power says nothing',
        maxPdoIndex([pdo(0, 0), pdo(1, 0)]) === null);
    check('negative power is not a ceiling',
        maxPdoIndex([pdo(0, -1), pdo(1, -2)]) === null);
    check('a zero-power entry cannot outrank a real one',
        maxPdoIndex([pdo(0, 0), pdo(1, 15000)]) === 1);
    check('a non-finite power is ignored',
        maxPdoIndex([pdo(0, NaN), pdo(1, 15000)]) === 1);
    check('a missing power_mw is ignored',
        maxPdoIndex([{index: 0}, pdo(1, 15000)]) === 1);
    // A malformed index on the WINNER yields no marker at all, rather than a
    // marker that would match every indexless row back in the popover loop.
    check('a winner with no usable index says nothing',
        maxPdoIndex([pdo(0, 15000), {power_mw: 60000}]) === null);
    check('undefined in, null out', maxPdoIndex(undefined) === null);
    check('a non-array says nothing', maxPdoIndex('not a list') === null);
    check('a list of holes never throws',
        maxPdoIndex([null, undefined]) === null);
}

// --- Tile capability brand + ranking (quick task 260917-hkf) ----------------

print('# formatCapabilityBrand buckets on the edges the daemon itself uses');
{
    // Each tier at its edge, and one below it, so a mis-typed comparison
    // cannot pass by accident. The edges mirror link_speed_tier() in
    // usbeehive src/usb.rs:362-375.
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
    // Below 1 there is no brand to name. '' is formatRate()'s own "nothing to
    // say" convention, so the two sibling formatters behave alike.
    check('zero says nothing', formatCapabilityBrand(0) === '');
    check('a negative ceiling says nothing', formatCapabilityBrand(-1) === '');
    check('NaN says nothing', formatCapabilityBrand(NaN) === '');
    check('an absent ceiling says nothing',
        formatCapabilityBrand(undefined) === '');
    // The wire carries decimal STRINGS; intProp is what converts them. A
    // string arriving here means a caller skipped that step.
    check('a numeric string says nothing', formatCapabilityBrand('5000') === '');
    check('Infinity says nothing', formatCapabilityBrand(Infinity) === '');
    // WIRE-04 — a future rate above every tier we know must still brand as
    // the top tier rather than blank the tile.
    check('a far-future rate never blanks the brand',
        formatCapabilityBrand(200000) === '80Gbps');
}

print('# deriveCapabilityTile ranks by ceiling, tie-breaks on the negotiated link');
{
    // Capability is a properties pair carrying a decimal string, because
    // that is exactly what the wire carries.
    const capable = (mbps) => [['usb_capable_speed_mbps', String(mbps)]];
    // A Type-C port row: no negotiated speed, no BOS capability, no
    // descriptor version. device()'s defaults are 480 and '2.1', so all
    // three must be overridden explicitly.
    const port = (id) => device({
        id, category: 'TypeCPort', status: 'Empty',
        link_speed_mbps: 0, usb_version: '', properties: [],
    });

    // Case 1 — the reporting machine: three devices all declaring 5000,
    // negotiated 5000 / 480 / 480, with ids ordered so that localeCompare
    // ALONE would crown one of the 480s. The negotiated tie-break is what
    // stops a BelowCapability hub outranking the disk doing the work.
    {
        const tie = deriveCapabilityTile([
            device({id: 'usb:1-1', link_speed_mbps: 480, properties: capable(5000)}),
            device({id: 'usb:1-2', link_speed_mbps: 480, properties: capable(5000)}),
            device({id: 'usb:1-3', link_speed_mbps: 5000, properties: capable(5000)}),
        ]);
        check('a 3-way capability tie resolves to the fastest negotiated link',
            tie.id === 'usb:1-3');
        check('the tied winner brands at the shared ceiling',
            tie.brand === '5Gbps');
        check('the tied winner is reaching its ceiling',
            tie.subtitleKind === 'full');
    }

    // Case 2 — capability known, running below it. The subtitle measures the
    // negotiated rate through the SAME formatter the popover Link row uses.
    {
        const below = deriveCapabilityTile([
            device({id: 'usb:2-1', link_speed_mbps: 480, properties: capable(5000)}),
        ]);
        check('a below-capability device still brands at its ceiling',
            below.brand === '5Gbps');
        check('a below-capability device reports the linked kind',
            below.subtitleKind === 'linked');
        check('the negotiated rate is what formatRate will measure',
            formatRate(below.negotiatedMbps) === '480 Mb/s');
    }

    // Case 3 — capability reached exactly.
    check('capability equal to the negotiated rate is full capability',
        deriveCapabilityTile([
            device({id: 'usb:3-1', link_speed_mbps: 5000, properties: capable(5000)}),
        ]).subtitleKind === 'full');

    // Case 4 — no BOS at all, but a faster negotiated link. It wins on the
    // negotiated rate alone, and must NOT claim full capability: with no
    // declared ceiling there is nothing to say it has reached one.
    {
        const noBosWins = deriveCapabilityTile([
            device({id: 'usb:4-1', link_speed_mbps: 480, properties: capable(5000)}),
            device({id: 'usb:4-2', link_speed_mbps: 10000, properties: []}),
        ]);
        check('a device with no declared capability ranks on its link rate',
            noBosWins.id === 'usb:4-2');
        check('its ceiling brands from the negotiated rate',
            noBosWins.brand === '10Gbps');
        check('full capability is never CLAIMED without a declared ceiling',
            noBosWins.capableMbps === null && noBosWins.subtitleKind === 'linked');
    }

    // Case 5 — Type-C port rows only. They are excluded by the positive
    // ceiling test, with no descriptor-version test anywhere in the helper.
    check('port rows alone never win the tile',
        deriveCapabilityTile([port('port:0'), port('port:1')]) === null);
    // ...and they never outrank a real device either.
    check('a port row cannot displace a real device',
        deriveCapabilityTile([
            port('port:0'),
            device({id: 'usb:5-1', link_speed_mbps: 5000, properties: capable(5000)}),
        ]).id === 'usb:5-1');

    // Case 6 — nothing to rank.
    check('an empty list says nothing', deriveCapabilityTile([]) === null);
    check('a list of zero-ceiling devices says nothing',
        deriveCapabilityTile([
            device({id: 'usb:6-1', link_speed_mbps: 0, properties: []}),
            device({id: 'usb:6-2', link_speed_mbps: 0, properties: []}),
        ]) === null);

    // Case 7 — capability declared, nothing linked. Distinct from case 2:
    // there is no measured rate to print, so the subtitle must not try.
    {
        const idle = deriveCapabilityTile([
            device({id: 'usb:7-1', link_speed_mbps: 0, properties: capable(5000)}),
        ]);
        check('a known capability with no link is unlinked, not linked-at-zero',
            idle.subtitleKind === 'unlinked');
        check('the unlinked winner still brands at its ceiling',
            idle.brand === '5Gbps');
    }

    // Case 8 — a ceiling that brands empty. Returning null here is what
    // keeps the title from ever reading "USB " with nothing after it; the
    // caller falls through to its device-count tier instead.
    check('an unbrandable ceiling yields no tile rather than a blank brand',
        deriveCapabilityTile([
            device({id: 'usb:8-1', link_speed_mbps: 0.5, properties: []}),
        ]) === null);

    // Total function: this runs inside gnome-shell's own process.
    check('undefined in, null out', deriveCapabilityTile(undefined) === null);
    check('a non-array says nothing', deriveCapabilityTile('not a list') === null);
    check('a list of holes never throws',
        deriveCapabilityTile([null, undefined]) === null);
    // Garbage in the capability property must collapse to "unknown" through
    // intProp, not become a ceiling of its own.
    check('a garbage capability property falls back to the negotiated rate',
        deriveCapabilityTile([device({
            id: 'usb:9-1', link_speed_mbps: 480,
            properties: [['usb_capable_speed_mbps', 'very fast']],
        })]).brand === '480Mbps');
}

// --- Verdict colour classes (quick task 260917-i43) -------------------------
// The daemon's verdict gains a pre-attentive channel. `verdictStyleClass()`
// is a closed lookup: three known tokens map to three literal class names and
// EVERYTHING else — absent, empty, a future daemon value, a non-string —
// renders neutrally. The daemon's string never reaches the style engine, so a
// hostile or buggy verdict cannot inject a class name or a selector.

print('# verdictStyleClass — one daemon verdict, one colour class');
{
    check('AtCapability is the green class',
        verdictStyleClass('AtCapability') === 'usbee-link-at-capability');
    check('BelowCapability is the orange class',
        verdictStyleClass('BelowCapability') === 'usbee-link-below-capability');
    check('Degraded is the red class',
        verdictStyleClass('Degraded') === 'usbee-link-degraded');

    // '' is a first-class outcome and the COMMON one: 10 of 13 entries on the
    // reporting machine carry no verdict at all, having no BOS descriptor.
    check('an absent verdict says nothing', verdictStyleClass(null) === '');
    check('an undefined verdict says nothing',
        verdictStyleClass(undefined) === '');
    check('an empty verdict says nothing', verdictStyleClass('') === '');
    // BOS spec §3.2 lets the daemon add verdicts without an interface bump.
    check('an unrecognised future verdict says nothing',
        verdictStyleClass('Renegotiating') === '');
    // This runs inside gnome-shell's own process: it must not be able to throw.
    check('a number cannot throw and says nothing',
        verdictStyleClass(5) === '');
    check('an object cannot throw and says nothing',
        verdictStyleClass({}) === '');

    // Through deriveLinkInfo rather than a bare string, so the wiring is
    // tested and not merely the lookup table.
    check('a device with no capability data is uncoloured',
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

    // Colour WITHOUT fault. Tier 0 is unchanged: BelowCapability gains a
    // colour and still never becomes an issue (decision 260910-n10).
    check('BelowCapability is coloured but still not a fault',
        verdictStyleClass(deriveLinkInfo(belowCapability()).verdict) !== ''
        && hasLinkIssue(belowCapability()) === false);
}

print('# the tile carries the same verdict, in its own class family');
{
    // A SEPARATE family from the popover's, because the class lands on the
    // toggle (the only object USBee owns) and the colour is then narrowed to
    // the subtitle by a descendant selector. A flat popover-style class there
    // would be inherited by the tile's title too.
    check('AtCapability is the green tile class',
        verdictTileStyleClass('AtCapability') === 'usbee-tile-at-capability');
    check('BelowCapability is the orange tile class',
        verdictTileStyleClass('BelowCapability')
            === 'usbee-tile-below-capability');
    check('Degraded is the red tile class',
        verdictTileStyleClass('Degraded') === 'usbee-tile-degraded');
    check('the tile helper says nothing for an absent verdict',
        verdictTileStyleClass(null) === ''
        && verdictTileStyleClass(undefined) === ''
        && verdictTileStyleClass('') === '');
    check('the tile helper says nothing for a future verdict',
        verdictTileStyleClass('Renegotiating') === '');
    check('the tile helper cannot throw on a non-string',
        verdictTileStyleClass(5) === '' && verdictTileStyleClass({}) === '');
    // The two families must never collide: a tile class matching a flat
    // popover rule is exactly the title-bleed bug the split exists to avoid.
    check('the two class families are disjoint',
        !verdictTileStyleClasses().some(c => c.startsWith('usbee-link-')));
    check('the strip list covers every class the tile helper can return',
        verdictTileStyleClasses().length === 3
        && ['AtCapability', 'BelowCapability', 'Degraded'].every(
            v => verdictTileStyleClasses().includes(verdictTileStyleClass(v))));
}

print('# deriveCapabilityTile carries the WINNER\'s own verdict');
{
    // The tile must never wear a verdict belonging to a different device.
    check('the winner\'s verdict rides along',
        deriveCapabilityTile([atCapability()]).verdict === 'AtCapability');
    check('a below-capability winner carries its own verdict',
        deriveCapabilityTile([belowCapability()]).verdict
            === 'BelowCapability');
    check('a degraded winner carries its own verdict',
        deriveCapabilityTile([degraded()]).verdict === 'Degraded');
    check('a winner with no BOS descriptor carries no verdict',
        deriveCapabilityTile([noBos()]).verdict === null);
    // BOS spec §3.2 — an unrecognised token must collapse identically here
    // and in deriveLinkInfo, or the tile could colour what the row does not.
    const future = () => device({
        link_speed_mbps: 5000,
        properties: [['usb_capable_speed_mbps', '5000'],
            ['usb_link_verdict', 'Renegotiating']],
    });
    check('an unrecognised verdict collapses to null on the tile too',
        deriveCapabilityTile([future()]).verdict === null);
    check('and therefore colours the tile with nothing',
        verdictTileStyleClass(deriveCapabilityTile([future()]).verdict) === '');
    // The ranked winner, not merely the sole entry: the ICY BOX outranks the
    // 480 Mb/s hub on the negotiated tie-break, so the green must follow it.
    const ranked = deriveCapabilityTile(
        [hubWithDeadCompanion(), atCapability(), belowCapability()]);
    check('the colour follows the ranked winner, not the list order',
        ranked.verdict === 'AtCapability'
        && verdictTileStyleClass(ranked.verdict)
            === 'usbee-tile-at-capability');
}

print('# the live device population, as the reporting machine presents it');
{
    // 13 entries attached at the time of the task. Three carry a verdict:
    // the ICY BOX at capability, the RTS5411 hub and the RTL8153 LAN adapter
    // below theirs. The other ten have no BOS descriptor, so the UNCOLOURED
    // path is the majority path and is asserted as such, not as an edge case.
    check('the ICY BOX at its capability is green',
        verdictStyleClass(deriveLinkInfo(atCapability()).verdict)
            === 'usbee-link-at-capability');
    const live = [atCapability(), hubWithDeadCompanion(), belowCapability(),
        noBos(), noBos(), noBos(), noBos(), noBos(), noBos(), noBos(),
        noBos(), noBos(), noBos()];
    const coloured = live
        .map(d => verdictStyleClass(deriveLinkInfo(d).verdict))
        .filter(c => c !== '');
    check('exactly 3 of the 13 live entries are coloured',
        live.length === 13 && coloured.length === 3);
    check('the three live colours are one green and two orange',
        coloured.filter(c => c === 'usbee-link-at-capability').length === 1
        && coloured.filter(c => c === 'usbee-link-below-capability').length === 2);
    // No live device reports Degraded, so the red path has no live example
    // and is covered by the unit assertions above alone.
    check('no live entry reports Degraded',
        !live.some(d => deriveLinkInfo(d).verdict === 'Degraded'));
    // Constraint 2 restated over the whole population: colour changed, the
    // fault set did not.
    check('colouring three entries promoted none of them to a fault',
        live.filter(hasLinkIssue).length === 0);
}

print('# every class the helper returns has a stylesheet rule behind it');
{
    const css = readSource('usbee@bitcreed.us/stylesheet.css');
    check('stylesheet.css is readable', css.length > 0);
    // Cross-file link: a typo on either side is a silent no-op, never an
    // error, so the pairing is pinned here rather than left to the eye.
    for (const cls of ['usbee-link-at-capability',
        'usbee-link-below-capability', 'usbee-link-degraded']) {
        check(`stylesheet.css declares a rule for .${cls}`,
            css.includes(`.${cls}`));
    }
    for (const hex of ['#2ec27e', '#e5a50a', '#e01b24']) {
        check(`stylesheet.css declares ${hex}`, css.includes(hex));
    }

    // Source order is load-bearing, not cosmetic. `.usbee-row-rate` and
    // `.usbee-detail-value` both set `color` at the same single-class
    // specificity, so a verdict rule placed EARLIER loses the cascade and
    // renders nothing at all.
    for (const cls of ['.usbee-link-at-capability',
        '.usbee-link-below-capability', '.usbee-link-degraded']) {
        check(`${cls} sits after .usbee-row-rate in source order`,
            css.indexOf(cls) > css.indexOf('.usbee-row-rate'));
        check(`${cls} sits after .usbee-detail-value in source order`,
            css.indexOf(cls) > css.indexOf('.usbee-detail-value'));
    }

    // The tile family, scoped to the subtitle by a DESCENDANT selector. A
    // flat rule on the tile class would be inherited by the tile's title,
    // which sets no colour of its own in the Shell's theme.
    for (const cls of verdictTileStyleClasses()) {
        check(`stylesheet.css scopes .${cls} to the tile subtitle`,
            css.includes(`.${cls} .quick-toggle-subtitle`));
        check(`.${cls} is never a flat colour rule`,
            !new RegExp(`\\.${cls}\\s*\\{`).test(css));
    }
}

// --- Summary ----------------------------------------------------------------
print('');
if (failures === 0)
    print('ALL TESTS PASSED');
else
    print(`${failures} ASSERTION(S) FAILED`);

System.exit(failures === 0 ? 0 : 1);
