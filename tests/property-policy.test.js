// SPDX-License-Identifier: GPL-3.0-or-later
// tests/property-policy.test.js
//
// Unit tests of src/property-policy.js: unknown keys are contained, never
// dropped, and the policy key sets stay in step with label-table.js.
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
    GATED_KEYS, HIDDEN_KEYS, KNOWN_KEYS, isTechnicalKey, propertyTier,
    shouldRenderProperty,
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
    // extension printing ~12 raw machine-key rows the day the daemon
    // updates.
    check('an unknown key is technical', propertyTier('some_future_key') === 'tech');
    check('an unknown key is hidden by default',
        shouldRenderProperty('some_future_key', false) === false);
    check('an unknown key IS reachable with the toggle on',
        shouldRenderProperty('some_future_key', true) === true);
    check('a known glanceable key always renders',
        shouldRenderProperty('mount', false) === true);
    check('a curated technical key needs the toggle',
        shouldRenderProperty('serial', false) === false
        && shouldRenderProperty('serial', true) === true);
    // Wire-only keys: never a row at any setting.
    check('usb_bos_container_id is never rendered',
        shouldRenderProperty('usb_bos_container_id', true) === false);
    check('port.peer_id is never rendered',
        shouldRenderProperty('port.peer_id', true) === false);
    check('usb_link_degraded is never rendered (redundant with the verdict)',
        shouldRenderProperty('usb_link_degraded', true) === false);
    // Dedicated-UI keys: never a BARE row, at any setting.
    check('usb_link_verdict never renders as a bare row',
        shouldRenderProperty('usb_link_verdict', true) === false);
    check('port.peer_state never renders as a bare row',
        shouldRenderProperty('port.peer_state', true) === false);
    check('transport.usb3 never renders as a bare row',
        shouldRenderProperty('transport.usb3', true) === false);
    // The separator hook must fire for unknown keys too.
    check('isTechnicalKey covers unknown keys', isTechnicalKey('nope_not_known'));
    check('isTechnicalKey excludes glanceable keys', !isTechnicalKey('mount'));
    // Sanity on the tier sets themselves.
    check('every hidden key is also a known key',
        [...HIDDEN_KEYS].every(k => KNOWN_KEYS.has(k)));
    check('every gated key is also a known key',
        [...GATED_KEYS].every(k => KNOWN_KEYS.has(k)));
    check('the two new daemon waves are all accounted for',
        ['usb_capable_speed', 'usb_capable_speed_mbps', 'usb_capable_gen',
            'usb_capable_rx_lanes', 'usb_capable_tx_lanes',
            'usb_functional_floor_mbps', 'usb_link_verdict',
            'usb_link_degraded', 'usb_bos_suppressed', 'usb_bos_container_id',
            'usb_altmode_svids', 'usb_altmode_state', 'usb_altmode_failure',
            'port.id', 'port.peer_id', 'port.peer_state', 'port.connect_type',
            'hub.ports_total', 'hub.ports_used', 'power.source',
            'hub.power_budget_ma', 'hub.power_committed_ma', 'kernel.quirks',
            'product_db'].every(k => KNOWN_KEYS.has(k)));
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
}

// --- Summary ----------------------------------------------------------------
print('');
if (failures === 0)
    print('ALL TESTS PASSED');
else
    print(`${failures} ASSERTION(S) FAILED`);

System.exit(failures === 0 ? 0 : 1);
