// SPDX-License-Identifier: GPL-3.0-or-later
// tests/property-policy.test.js
//
// Unit tests of src/property-policy.js: the Devices6 section.key tiers,
// unknown keys contained (never dropped), formatTypedValue returning a
// string for every value type, and the policy key sets staying in step
// with label-table.js.
//
// Moved verbatim out of tests/forward-compat.test.js in Plan 05-01 so each
// zero-import policy module has its own suite and the wave-2 plans of Phase
// 05 can rewrite their cases in parallel without colliding in one file.
//
// Runtime — plain GJS, NOT node:test (see tests/forward-compat.test.js for
// why). property-policy.js imports
// nothing, so it loads under bare gjs in CI.
//
// Run from the repo root:
//     gjs -m tests/property-policy.test.js
// Exit status is non-zero if any assertion fails.

import System from 'system';
import GLib from 'gi://GLib';

import {
    DEDICATED_KEYS, GATED_KEYS, HIDDEN_KEYS, KNOWN_KEYS, SOURCE_TOKENS, TRUE_ONLY_KEYS,
    ZERO_IS_TECH_KEYS, formatTypedValue, isTechnicalKey, propertyTier,
    propertyTierFor, shouldRenderProperty, shouldRenderPropertyValue, sourceTokenOf,
} from '../usbee@bitcreed.us/src/property-policy.js';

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

// --- Unknown-key containment (the reversal of 260526-c6p D-2) --------------

print('# property-policy — unknown keys are contained, never dropped');
{
    // The regression this whole tier exists to prevent: an unmodified
    // extension printing a pile of raw section.key rows the day the daemon
    // publishes a key this build does not know.
    // A key no daemon publishes, so it stays unknown however the known set
    // grows (Phase 8 made kernel.over_current_count known).
    check('an unknown key is technical',
        propertyTier('kernel.future_counter') === 'tech');
    check('an unknown key is hidden by default',
        shouldRenderProperty('kernel.future_counter', false) === false);
    check('an unknown key IS reachable with the toggle on',
        shouldRenderProperty('kernel.future_counter', true) === true);
    check('an unknown section is technical too',
        propertyTier('some_future_section.some_key') === 'tech');

    // One representative per tier, straight from consumer spec section 8.
    check('identity.serial is tech', propertyTier('identity.serial') === 'tech');
    check('identity.mount is default', propertyTier('identity.mount') === 'default');
    check('identity.container_id is hidden',
        propertyTier('identity.container_id') === 'hidden');
    check('link.speed_mbps is dedicated',
        propertyTier('link.speed_mbps') === 'dedicated');
    check('power.pdos is dedicated', propertyTier('power.pdos') === 'dedicated');
    check('power.contract_mv is dedicated (composite PD contract row)',
        propertyTier('power.contract_mv') === 'dedicated');
    check('topology.connect_type is tech',
        propertyTier('topology.connect_type') === 'tech');

    check('a known glanceable key always renders',
        shouldRenderProperty('identity.mount', false) === true);
    check('a curated technical key needs the toggle',
        shouldRenderProperty('identity.serial', false) === false
        && shouldRenderProperty('identity.serial', true) === true);
    // Wire-only keys: never a row at any setting.
    for (const key of ['identity.container_id', 'link.capable_rx_lanes',
        'link.capable_tx_lanes', 'topology.peer_port_id',
        'topology.peer_port_state', 'topology.parent_id',
        'topology.hub_depth_raw']) {
        check(`${key} is never rendered`,
            shouldRenderProperty(key, true) === false
            && propertyTier(key) === 'hidden');
    }
    // Dedicated-UI keys (including the former positional fields): never a
    // BARE row, at any setting, so the generic loop never prints them twice.
    for (const key of ['identity.vendor', 'identity.product',
        'identity.vendor_id', 'identity.product_id', 'identity.driver',
        'identity.device_class', 'identity.device_subclass',
        'typec.port_number', 'link.speed_mbps', 'link.usb_version',
        'power.requested_mw', 'power.sourcing_mw', 'power.contract_mw',
        'power.role', 'power.pdos', 'power.contract_mv', 'power.requested_ma',
        'trust.flags', 'trust.state', 'typec.dp_active', 'typec.tb_active',
        'typec.usb4_active', 'link.capable_speed_mbps',
        'topology.hub_ports_total', 'topology.hub_ports_used',
        'topology.hub_power_budget_ma', 'topology.hub_power_committed_ma',
        'typec.billboard_altmodes', 'topology.via',
        'topology.hub_depth_external']) {
        check(`${key} is in DEDICATED_KEYS and never a bare row`,
            DEDICATED_KEYS.has(key) && shouldRenderProperty(key, true) === false);
    }
    // The separator hook must fire for unknown keys too.
    check('isTechnicalKey covers unknown keys', isTechnicalKey('nope.not_known'));
    check('isTechnicalKey excludes glanceable keys', !isTechnicalKey('identity.mount'));
    // Sanity on the tier sets themselves.
    check('every hidden key is also a known key',
        [...HIDDEN_KEYS].every(k => KNOWN_KEYS.has(k)));
    check('every gated key is also a known key',
        [...GATED_KEYS].every(k => KNOWN_KEYS.has(k)));
    check('every dedicated key is also a known key',
        [...DEDICATED_KEYS].every(k => KNOWN_KEYS.has(k)));
    check('every known key is a section.key string',
        [...KNOWN_KEYS].every(k => /^[a-z0-9_]+\.[a-z0-9_.]+$/.test(k)));

    // None of the 50 previous-interface keys of consumer spec section 8 survives in
    // any set: each now reads as an unknown key.
    const OLD_KEYS = ['serial', 'mount', 'drivers', 'data_role', 'power_mode',
        'pd_revision', 'plug_orientation', 'pd_contract', 'cable_speed',
        'cable_max_current', 'cable_max_power', 'cable_type', 'cable_vendor',
        'cable.no_emarker', 'cable.data_speed_limit', 'usb_device',
        'charger_max', 'usb_max_power_ma', 'usb_capable_gen',
        'usb_functional_floor_mbps', 'usb_bos_suppressed', 'usb_altmode_state',
        'usb_altmode_failure', 'port.id', 'port.connect_type',
        'kernel.quirks', 'product_db', 'usb_link_degraded',
        'usb_bos_container_id', 'usb_capable_speed_mbps',
        'usb_capable_rx_lanes', 'usb_capable_tx_lanes', 'port.peer_id',
        'cable.trust.zero_vid', 'cable.trust.vid_unknown',
        'cable.trust.reserved_bits', 'transport.dp_altmode', 'transport.tb',
        'usb_link_verdict', 'usb_capable_speed', 'port.peer_state',
        'hub.ports_total', 'hub.ports_used', 'hub.power_budget_ma',
        'hub.power_committed_ma', 'usb_altmode_svids', 'transport.usb2',
        'transport.usb3', 'transport.usb4', 'power.source'];
    check('the spec table lists 50 old keys', OLD_KEYS.length === 50);
    // power.source and kernel.quirks keep their key strings under Devices6
    // (spec action "keep" / same string), so they legitimately stay known.
    const KEPT = new Set(['power.source', 'kernel.quirks']);
    const lingering = OLD_KEYS.filter(k => !KEPT.has(k) && KNOWN_KEYS.has(k));
    check(`no renamed or dropped old key lingers (found: ${lingering.join(', ') || 'none'})`,
        lingering.length === 0);
    check('every renamed or dropped old key now reads as unknown (tech)',
        OLD_KEYS.filter(k => !KEPT.has(k)).every(k => propertyTier(k) === 'tech'));
    // Keys the spec marks dropped or deleted appear in no set.
    check('the dropped keys appear in no set',
        ['cable.no_emarker', 'cable.data_speed_limit', 'usb_link_degraded',
            'usb_capable_speed', 'transport.usb2', 'transport.usb3']
            .every(k => !KNOWN_KEYS.has(k)));
}

// --- formatTypedValue (RESEARCH Pitfall 4) ----------------------------------

print('# formatTypedValue returns a string for every type');
{
    check('undefined gives the empty string', formatTypedValue(undefined) === '');
    check('null gives the empty string', formatTypedValue(null) === '');
    check('a string passes through', formatTypedValue('removable') === 'removable');
    check('the empty string stays empty, with no dangling unit',
        formatTypedValue('', 'mA') === '');
    check('480 gives "480"', formatTypedValue(480) === '480');
    check('500 with unit mA gives "500 mA"', formatTypedValue(500, 'mA') === '500 mA');
    check('0 with a unit is a real answer', formatTypedValue(0, 'mA') === '0 mA');
    check('a fractional number keeps its digits',
        formatTypedValue(59.97) === '59.97');
    check('true gives "true"', formatTypedValue(true) === 'true');
    check('false gives "false"', formatTypedValue(false) === 'false');
    check('a string array joins with the default separator',
        formatTypedValue(['xhci_hcd', 'usbhid']) === 'xhci_hcd, usbhid');
    check('a string array uses the separator argument',
        formatTypedValue(['xhci_hcd', 'usbhid'], null, ' / ') === 'xhci_hcd / usbhid');
    check('an empty array gives the empty string', formatTypedValue([]) === '');
    const objs = [{code: 'zero_vid', severity: 'warning'}];
    check('an array of objects gives its JSON text',
        formatTypedValue(objs) === JSON.stringify(objs));
    const obj = {svid: 0xff01, mode: 1};
    check('a plain object gives its JSON text',
        formatTypedValue(obj) === JSON.stringify(obj));
    check('NaN gives "NaN"', formatTypedValue(NaN) === 'NaN');
    check('a BigInt gives its decimal text', formatTypedValue(10n) === '10');
    check('an object holding a BigInt does not throw',
        typeof formatTypedValue({n: 10n}) === 'string');
    const cyclic = {};
    cyclic.self = cyclic;
    check('a cyclic object does not throw', typeof formatTypedValue(cyclic) === 'string');
    check('every type yields a string',
        [undefined, null, 'x', 1, NaN, Infinity, true, false, ['a'], [{}],
            {}, 5n, [1, 2]].every(v => typeof formatTypedValue(v) === 'string'));
}

print('# property-policy and label-table stay in step');
{
    // Every key that can reach a row must have a label, or it renders its
    // raw machine key as the row title.
    const src = readSource('usbee@bitcreed.us/src/label-table.js');
    check('label-table.js source is readable', src.length > 0);
    const labelled = new Set(
        [...src.matchAll(/\['([a-z0-9_.]+)',\s*\(\)\s*=>/g)].map(m => m[1]));
    check('label-table.js exports LABELLED_KEYS',
        src.includes('export const LABELLED_KEYS'));
    const renderable = [...KNOWN_KEYS].filter(
        k => propertyTier(k) === 'tech' || propertyTier(k) === 'default');
    const unlabelled = renderable.filter(k => !labelled.has(k));
    check(`every renderable known key has a label (missing: ${unlabelled.join(', ') || 'none'})`,
        unlabelled.length === 0);
    const stray = [...labelled].filter(k => !KNOWN_KEYS.has(k));
    check(`every labelled key is known to property-policy (stray: ${stray.join(', ') || 'none'})`,
        stray.length === 0);
    check('every labelled key is a section.key string',
        labelled.size > 0 && [...labelled].every(k => k.includes('.')));

    // Structural checks on the typed formatter: label-table.js imports
    // gettext, so it cannot load under bare gjs; its wiring is checked on
    // the source instead, and the type dispatch it delegates to is tested
    // directly above (formatTypedValue).
    check('label-table.js imports formatTypedValue from property-policy.js',
        /import\s*\{[^}]*\bformatTypedValue\b[^}]*\}\s*from\s*'\.\/property-policy\.js'/
            .test(src));
    check('formatValueForKey falls back to formatTypedValue',
        /formatTypedValue\(value,/.test(src));
    check('milliwatt keys render through formatWatts(', src.includes('formatWatts('));
    check('Mbit/s keys render through formatRate(', src.includes('formatRate('));
    const valueTableSrc = src.slice(src.indexOf('function valueTable()'),
        src.indexOf('function flagValueTable()'));
    const block = key => {
        const at = valueTableSrc.indexOf(`['${key}', new Map([`);
        return at < 0 ? '' : valueTableSrc.slice(at, valueTableSrc.indexOf('])]', at));
    };
    check("valueTable maps topology.connect_type token 'not_used'",
        block('topology.connect_type').includes("['not_used',"));
    check("valueTable maps typec.billboard_state token 'unsuccessful'",
        block('typec.billboard_state').includes("['unsuccessful',"));
    check('the old space-separated and CamelCase tokens are gone',
        !src.includes("'not used'") && !src.includes("'NotAttempted'")
        && !src.includes("'Unsuccessful'"));
    check('the dropped cable e-marker and data-limit labels are gone',
        !src.includes('cable.no_emarker') && !src.includes('cable.data_speed_limit'));
    // CHG-05 wording: the power-mode token reads "USB default power"; the
    // cable current keeps its own "USB default".
    check("typec.power_op_mode 'default' reads _('USB default power')",
        block('typec.power_op_mode').includes("_('USB default power')"));
    check("cable.current still reads _('USB default')",
        block('cable.current').includes("_('USB default')"));
}

print('# contract trust and non-PD rows (CHG-04, CHG-05)');
{
    check("power.contract_trusted is 'dedicated'",
        propertyTier('power.contract_trusted') === 'dedicated'
        && DEDICATED_KEYS.has('power.contract_trusted'));
    check('power.contract_trusted never renders, even with technical details on',
        shouldRenderProperty('power.contract_trusted', true) === false);

    // popover.js cannot load under bare gjs; guard its wiring as text.
    const src = readSource('usbee@bitcreed.us/src/popover.js');
    const body = head => {
        const start = src.indexOf(head);
        return start < 0 ? '' : src.slice(start, src.indexOf('\n}\n', start));
    };
    check("popover.js imports trustedPower and nonPdPowerMode from './charging-policy.js'",
        /import\s*\{[^}]*\btrustedPower\b[^}]*\}\s*from\s*'\.\/charging-policy\.js'/.test(src)
        && /import\s*\{[^}]*\bnonPdPowerMode\b[^}]*\}\s*from\s*'\.\/charging-policy\.js'/
            .test(src));
    const menu = body('function populateDeviceRowMenu(');
    check('populateDeviceRowMenu reads trustedPower(sections.power)',
        menu.includes('trustedPower(sections.power)'));
    check('populateDeviceRowMenu reads nonPdPowerMode(device)',
        menu.includes('nonPdPowerMode(device)'));
    const loop = body('function buildPropertyLoop(');
    check('buildPropertyLoop reads nonPdPowerMode(device)',
        loop.includes('nonPdPowerMode(device)'));
    check("buildPropertyLoop skips 'typec.power_op_mode' on a non-PD port",
        loop.includes("'typec.power_op_mode'"));
    check("buildPropertyLoop skips 'typec.pd_revision' on a non-PD port",
        loop.includes("'typec.pd_revision'"));
}

print('# link.bos_suppressed renders only for true (WR-02)');
{
    check('link.bos_suppressed is a TRUE_ONLY_KEYS key',
        TRUE_ONLY_KEYS.has('link.bos_suppressed'));
    check('bos_suppressed: false renders no row',
        shouldRenderPropertyValue('link.bos_suppressed', false) === false);
    check('bos_suppressed: true renders its row',
        shouldRenderPropertyValue('link.bos_suppressed', true) === true);
    check("a non-boolean 'true' renders no row",
        shouldRenderPropertyValue('link.bos_suppressed', 'true') === false);
    check('an absent value renders no row',
        shouldRenderPropertyValue('link.bos_suppressed', undefined) === false);
    check('every other key is left to the tier decision',
        shouldRenderPropertyValue('identity.serial', false) === true
        && shouldRenderPropertyValue('cable.speed', 0) === true);
    for (const key of TRUE_ONLY_KEYS)
        check(`TRUE_ONLY_KEYS member ${key} is a known key`, KNOWN_KEYS.has(key));

    // popover.js cannot load under bare gjs; guard its property loop as text.
    const src = readSource('usbee@bitcreed.us/src/popover.js');
    const start = src.indexOf('function buildPropertyLoop(');
    const body = start < 0 ? '' : src.slice(start, src.indexOf('\n}\n', start));
    check('buildPropertyLoop filters on shouldRenderPropertyValue(key, value)',
        body.includes('shouldRenderPropertyValue(key, value)'));
}

// --- Phase 8: the over-current count (FLT-02) -------------------------------

print('# kernel.over_current_count (FLT-02)');
{
    const k = 'kernel.over_current_count';
    check('KNOWN_KEYS holds kernel.over_current_count', KNOWN_KEYS.has(k));
    check('its key-only tier is default', propertyTier(k) === 'default');
    check('a count of 3 is default tier', propertyTierFor(k, 3) === 'default');
    check('a count of 1 is default tier', propertyTierFor(k, 1) === 'default');
    check('a count of 0 is technical tier', propertyTierFor(k, 0) === 'tech');
    check('a zero cable power stays default tier (not a ZERO_IS_TECH key)',
        propertyTierFor('cable.max_power_mw', 0) === 'default');
    check('identity.serial stays technical whatever its value',
        propertyTierFor('identity.serial', 5) === 'tech');
    check('an unknown counter at 0 stays technical',
        propertyTierFor('kernel.future_counter', 0) === 'tech');
    check('kernel.reenumeration_count stays technical (D-03)',
        propertyTierFor('kernel.reenumeration_count', 0) === 'tech'
        && propertyTier('kernel.reenumeration_count') === 'tech');
    for (const key of ZERO_IS_TECH_KEYS) {
        check(`ZERO_IS_TECH_KEYS member ${key} is a known default-tier key`,
            KNOWN_KEYS.has(key) && propertyTier(key) === 'default');
    }

    // popover.js cannot load under bare gjs; guard its property loop as text.
    const src = readSource('usbee@bitcreed.us/src/popover.js');
    const start = src.indexOf('function buildPropertyLoop(');
    const loop = start < 0 ? '' : src.slice(start, src.indexOf('\n}\n', start));
    check('buildPropertyLoop decides the tier per pair: propertyTierFor(key, value)',
        loop.includes('propertyTierFor(key, value)'));
    check('buildPropertyLoop drops a technical-tier pair while technical details are off',
        loop.includes("(ctx.showTech || propertyTierFor(key, value) !== 'tech')"));
    check('buildPropertyLoop still filters on shouldRenderProperty(key, ctx.showTech)',
        loop.includes('shouldRenderProperty(key, ctx.showTech)'));
    check('the technical list filters on the per-pair tier',
        loop.includes("([key, value]) => propertyTierFor(key, value) === 'tech'"));
    check('popover.js no longer uses the key-only technical helper',
        !src.includes('isTechnicalKey'));
    check('property-policy.js stays import-free',
        !/^import/m.test(readSource('usbee@bitcreed.us/src/property-policy.js')));
}

// --- Phase 7 keys (KIND-01, D-04, D-07, D-11) -------------------------------

print('# Phase 7 keys have a tier (KIND-01)');
{
    // Rendered only by the popover's network, display and Thunderbolt
    // blocks: never a bare row at any setting.
    for (const key of ['network.speed_mbps', 'network.duplex', 'network.carrier',
        'network.operstate', 'network.rx_errors_count', 'network.tx_errors_count',
        'display.connector', 'display.connector_type', 'display.pnp_id',
        'display.max_width_px', 'display.max_height_px', 'display.max_refresh_hz',
        'display.live_width_px', 'display.live_height_px', 'display.live_refresh_hz',
        'display.live_mode_status', 'link.tb_generation', 'link.tb_class']) {
        check(`${key} is dedicated and never a bare row`,
            propertyTier(key) === 'dedicated'
            && shouldRenderProperty(key, false) === false
            && shouldRenderProperty(key, true) === false);
    }
    // Technical tier: labelled, shown only with technical details on.
    for (const key of ['network.ifname', 'network.adapter_max_mbps',
        'display.edid_version', 'topology.tb_route', 'topology.tb_depth',
        'link.rx_lanes', 'link.tx_lanes', 'link.rx_lane_speed_mbps',
        'link.tx_lane_speed_mbps', 'link.xdomain', 'link.authorized',
        'typec.dp_pin_assignment']) {
        check(`${key} is tech`,
            propertyTier(key) === 'tech' && GATED_KEYS.has(key)
            && shouldRenderProperty(key, false) === false
            && shouldRenderProperty(key, true) === true);
    }
    // Default tier: known, glanceable.
    for (const key of ['link.host_max_mbps', 'link.cable_max_mbps', 'typec.dp_lanes']) {
        check(`${key} is default`,
            propertyTier(key) === 'default' && KNOWN_KEYS.has(key)
            && shouldRenderProperty(key, false) === true);
    }
}

print('# Phase 7 labels and token tables');
{
    const src = readSource('usbee@bitcreed.us/src/label-table.js');
    const valueTableSrc = src.slice(src.indexOf('function valueTable()'),
        src.indexOf('function flagValueTable()'));
    const block = key => {
        const at = valueTableSrc.indexOf(`['${key}', new Map([`);
        return at < 0 ? '' : valueTableSrc.slice(at, valueTableSrc.indexOf('])]', at));
    };
    check("display.connector_type maps 'hdmi_a'",
        block('display.connector_type').includes("['hdmi_a',"));
    check("display.live_mode_status maps 'feature_disabled'",
        block('display.live_mode_status').includes("['feature_disabled',"));
    check("display.live_mode_status leaves 'read' and 'unknown' unmapped",
        block('display.live_mode_status') !== ''
        && !block('display.live_mode_status').includes("['read',")
        && !block('display.live_mode_status').includes("['unknown',"));
    check("link.tb_class maps 'gen3_class'", block('link.tb_class').includes("['gen3_class',"));
    check("network.duplex maps 'full'", block('network.duplex').includes("['full',"));
    check("network.operstate maps 'lower_layer_down'",
        block('network.operstate').includes("['lower_layer_down',"));
    check('label-table.js names no Thunderbolt marketing generation',
        !/Thunderbolt [45]/.test(src));
    for (const [key, label] of [['network.ifname', 'Interface'],
        ['network.adapter_max_mbps', 'Adapter maximum'],
        ['display.edid_version', 'EDID version'], ['link.host_max_mbps', 'Host maximum'],
        ['topology.tb_route', 'Thunderbolt route'], ['topology.tb_depth', 'Thunderbolt depth'],
        ['typec.dp_lanes', 'DisplayPort lanes']]) {
        check(`${key} reads _('${label}')`,
            new RegExp(`\\['${key.replace('.', '\\.')}',\\s*\\(\\)\\s*=>\\s*_\\('${label}'\\)\\]`)
                .test(src));
    }
    const rateKeys = src.slice(src.indexOf('const RATE_KEYS'),
        src.indexOf(']);', src.indexOf('const RATE_KEYS')));
    for (const key of ['network.adapter_max_mbps', 'link.host_max_mbps',
        'link.cable_max_mbps', 'link.rx_lane_speed_mbps', 'link.tx_lane_speed_mbps'])
        check(`${key} renders through formatRate`, rateKeys.includes(`'${key}'`));
}

print('# sourceTokenOf (SRC-01, SRC-02, D-05, D-07)');
{
    const S = {
        'cable.max_power_mw': 'emarker_claim', 'power.pdos': 'charger_claim',
        'cable.vendor': 'database', 'x.future': 'telepathy', 'x.num': 3,
        'x.null': null, 'x.obj': {token: 'kernel'},
    };
    check('a known token reads back',
        sourceTokenOf(S, 'cable.max_power_mw', true) === 'emarker_claim');
    check('a charger claim reads back', sourceTokenOf(S, 'power.pdos', true) === 'charger_claim');
    for (const off of [false, undefined, 'true', 1, null])
        check(`the Features flag ${JSON.stringify(off) ?? 'undefined'} gives null`,
            sourceTokenOf(S, 'cable.max_power_mw', off) === null);
    check('an unknown token gives null', sourceTokenOf(S, 'x.future', true) === null);
    check('a number token gives null', sourceTokenOf(S, 'x.num', true) === null);
    check('a null token gives null', sourceTokenOf(S, 'x.null', true) === null);
    check('an object token gives null', sourceTokenOf(S, 'x.obj', true) === null);
    check('a key absent from sources gives null', sourceTokenOf(S, 'cable.speed', true) === null);
    for (const bad of [undefined, null, 'emarker_claim', 42, ['emarker_claim']])
        check(`a non-dict sources (${JSON.stringify(bad) ?? 'undefined'}) gives null`,
            sourceTokenOf(bad, 'cable.speed', true) === null);
    for (const name of ['toString', '__proto__', 'constructor', 'hasOwnProperty'])
        check(`a prototype name (${name}) is not a key`, sourceTokenOf({}, name, true) === null);

    const contract = {'power.contract_mv': 'negotiated', 'power.requested_ma': 'negotiated'};
    check('agreeing composite keys share the token',
        sourceTokenOf(contract, ['power.contract_mv', 'power.requested_ma'], true) === 'negotiated');
    check('disagreeing composite keys give null',
        sourceTokenOf({'a.b': 'kernel', 'a.c': 'measured'}, ['a.b', 'a.c'], true) === null);
    check('a composite with one unknown token gives null',
        sourceTokenOf({'a.b': 'kernel', 'a.c': 'telepathy'}, ['a.b', 'a.c'], true) === null);
    check('composite keys absent from sources are skipped',
        sourceTokenOf(contract, ['power.contract_mv', 'power.missing'], true) === 'negotiated');
    check('a composite with no present key gives null',
        sourceTokenOf(contract, ['a.x', 'a.y'], true) === null);
    check('an empty key list gives null', sourceTokenOf(contract, [], true) === null);
    check('non-string entries in the key list are skipped',
        sourceTokenOf(contract, [null, 7, {}, 'power.contract_mv'], true) === 'negotiated');
    for (const bad of [null, undefined, 42, {}, true])
        check(`a keys argument of ${JSON.stringify(bad) ?? 'undefined'} gives null`,
            sourceTokenOf(contract, bad, true) === null);

    // D-07: these sections never carry a caption, even with a known token.
    for (const key of ['typec.power_op_mode', 'topology.usb_device_id',
        'trust.state', 'verdicts.charging'])
        check(`${key} never yields a token (D-07)`,
            sourceTokenOf({[key]: 'kernel'}, key, true) === null);
    check('a D-07 key in a composite gives null',
        sourceTokenOf({'typec.x': 'negotiated', 'power.contract_mv': 'negotiated'},
            ['power.contract_mv', 'typec.x'], true) === null);

    const spec = ['emarker_claim', 'charger_claim', 'negotiated', 'measured',
        'descriptor', 'database', 'kernel'];
    check('SOURCE_TOKENS holds exactly the seven spec tokens',
        SOURCE_TOKENS.size === 7 && spec.every(t => SOURCE_TOKENS.has(t)));
    for (const t of spec)
        check(`token ${t} reads back`, sourceTokenOf({'cable.x': t}, 'cable.x', true) === t);

    let threw = false;
    try {
        for (const s of [undefined, null, 5, 'x', [], {}, Object.create(null), S])
            for (const k of [undefined, null, 5, 'x', [], ['x'], 'cable.vendor'])
                sourceTokenOf(s, k, true);
    } catch {
        threw = true;
    }
    check('sourceTokenOf never throws', !threw);
    check('a null-prototype sources still reads',
        sourceTokenOf(Object.assign(Object.create(null), {'cable.speed': 'emarker_claim'}),
            'cable.speed', true) === 'emarker_claim');
}

print('# structure: source captions (SRC-01, D-05, D-08)');
{
    const labels = readSource('usbee@bitcreed.us/src/label-table.js');
    const pop = readSource('usbee@bitcreed.us/src/popover.js');
    const css = readSource('usbee@bitcreed.us/stylesheet.css');
    check('label-table.js exports sourceCaption(token)',
        labels.includes('export function sourceCaption(token)'));
    const capSrc = labels.slice(labels.indexOf('export function sourceCaption(token)'));
    check('the caption table is built lazily',
        labels.includes('let _sourceTable = null;')
        && capSrc.includes('if (_sourceTable === null)'));
    for (const [token, msgid] of [['emarker_claim', 'e-marker claim'],
        ['charger_claim', 'charger claim'], ['negotiated', 'negotiated'],
        ['measured', 'measured'], ['descriptor', 'from descriptor'],
        ['database', 'from database'], ['kernel', 'from kernel']])
        check(`${token} reads _('${msgid}')`,
            capSrc.includes(`['${token}', _('${msgid}')]`));
    check('label-table.js imports nothing new for captions',
        !/import[^;]*sourceTokenOf/.test(labels));

    check("buildRenderContext reads sources: store.hasFeature('sources')",
        pop.includes("sources: store.hasFeature('sources')"));
    const fp = pop.slice(pop.indexOf('function rowFingerprint('),
        pop.indexOf('\n}\n', pop.indexOf('function rowFingerprint(')));
    check('rowFingerprint covers sources: ctx.sources', fp.includes('sources: ctx.sources'));
    check('buildPropertyRow takes a fourth caption argument',
        pop.includes('function buildPropertyRow(key, value, _category, caption = null)'));
    const rowSrc = pop.slice(pop.indexOf('function buildPropertyRow('));
    check('the caption label carries usbee-detail-source',
        rowSrc.includes("style_class: 'usbee-detail-source'"));
    check('the caption is set through .text, never markup',
        rowSrc.includes('text:        caption,') && !/markup/.test(rowSrc));
    check('popover.js defines sourceCaptionFor(device, ctx, keys)',
        pop.includes('function sourceCaptionFor(device, ctx, keys)'));
    check('sourceCaptionFor composes sourceCaption(sourceTokenOf(',
        pop.includes('sourceCaption(sourceTokenOf(device?.sections?.sources, keys, ctx?.sources))'));
    const loop = pop.slice(pop.indexOf('function buildPropertyLoop('),
        pop.indexOf('\n}\n', pop.indexOf('function buildPropertyLoop(')));
    check('both buildPropertyLoop row loops pass sourceCaptionFor(device, ctx, key)',
        loop.split('sourceCaptionFor(device, ctx, key)').length - 1 === 2);
    check("the 'Technical details' separator gets no caption",
        loop.includes("buildPropertyRow(_('Technical details'), '', device.category);"));
    check('stylesheet.css has .usbee-detail-source', css.includes('.usbee-detail-source {'));
}

// --- Summary ----------------------------------------------------------------
print('');
if (failures === 0)
    print('ALL TESTS PASSED');
else
    print(`${failures} ASSERTION(S) FAILED`);

System.exit(failures === 0 ? 0 : 1);
