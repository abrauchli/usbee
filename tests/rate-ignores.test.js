// SPDX-License-Identifier: GPL-3.0-or-later
// tests/rate-ignores.test.js
//
// Coverage for src/rate-ignores.js, the per-device "Ignore speed mismatch"
// list (quick task 261209-l9k): the identity key, the normalization of a
// `data-rate-ignores` value poisoned out of band with `gsettings` (threat
// T-l9k-01), the idempotent add and remove, the per-pass marker and the
// notifier decision.
//
// Runtime — plain GJS, NOT node:test. rate-ignores.js has no imports, so it
// loads under bare gjs in CI, and so does link-verdict.js, whose formatUsbId
// the identity key must agree with.
//
// Run from the repo root:
//     gjs -m tests/rate-ignores.test.js
// Exit status is non-zero if any assertion fails.

import System from 'system';

import {
    isDataRateIgnored, isRateIgnoredVerdict, markDataRateIgnored,
    rateIgnoreEntries, rateIgnoreIdentity, rateIgnoreKey, rateIgnoreKeyHasSerial,
    rateIgnoreKeySet, withRateIgnore, withoutRateIgnore,
} from '../usbee@bitcreed.us/src/rate-ignores.js';
import {formatUsbId} from '../usbee@bitcreed.us/src/link-verdict.js';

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

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// A Devices6-shaped entry with an identity section.
function usb(identity, category = 'usb_device', extra = {}) {
    return {
        id: 'usb:1-1', category, status: 'connected', headline: 'Dev',
        subtitle: '', icon: '',
        sections: identity === undefined ? {} : {identity},
        ...extra,
    };
}
const RTL = {vendor_id: 0x0bda, product_id: 0x8153};

// --- rateIgnoreIdentity -----------------------------------------------------

print('# rateIgnoreIdentity — the identity key (D-01)');
{
    const withSerial = rateIgnoreIdentity(usb({...RTL, serial: 'ABC123'}));
    check('vendor, product and serial give vvvv:pppp:serial',
        withSerial?.key === '0bda:8153:ABC123');
    check('a serial gives hasSerial true', withSerial?.hasSerial === true);

    const noSerial = rateIgnoreIdentity(usb(RTL));
    check('no serial gives vvvv:pppp', noSerial?.key === '0bda:8153');
    check('no serial gives hasSerial false', noSerial?.hasSerial === false);

    check('a whitespace-only serial counts as absent',
        rateIgnoreIdentity(usb({...RTL, serial: '   '}))?.key === '0bda:8153');
    check('an empty serial counts as absent',
        rateIgnoreIdentity(usb({...RTL, serial: ''}))?.hasSerial === false);
    check('a serial is trimmed',
        rateIgnoreIdentity(usb({...RTL, serial: ' X '}))?.key === '0bda:8153:X');
    check('a 255-character serial is kept',
        rateIgnoreIdentity(usb({...RTL, serial: 'a'.repeat(255)}))?.hasSerial === true);
    check('a 256-character serial counts as absent',
        rateIgnoreIdentity(usb({...RTL, serial: 'a'.repeat(256)}))?.key === '0bda:8153');
    check('a non-string serial counts as absent',
        rateIgnoreIdentity(usb({...RTL, serial: 12345}))?.key === '0bda:8153');
    check('a hub gets a key',
        rateIgnoreIdentity(usb(RTL, 'hub'))?.key === '0bda:8153');

    for (const category of ['typec_port', 'display', 'thunderbolt_device', 'thunderbolt_peer', ''])
        check(`category '${category}' gives null`, rateIgnoreIdentity(usb(RTL, category)) === null);

    check('a missing vendor_id gives null',
        rateIgnoreIdentity(usb({product_id: 0x8153})) === null);
    check('a missing product_id gives null',
        rateIgnoreIdentity(usb({vendor_id: 0x0bda})) === null);
    check('a non-integer vendor_id gives null',
        rateIgnoreIdentity(usb({vendor_id: 1.5, product_id: 1})) === null);
    check('a string product_id gives null',
        rateIgnoreIdentity(usb({vendor_id: 1, product_id: '8153'})) === null);
    check('a negative vendor_id gives null',
        rateIgnoreIdentity(usb({vendor_id: -1, product_id: 1})) === null);
    check('a product_id above 0xffff gives null',
        rateIgnoreIdentity(usb({vendor_id: 1, product_id: 0x10000})) === null);
    check('no identity section gives null', rateIgnoreIdentity(usb(undefined)) === null);
    check('a zero id is a real id',
        rateIgnoreIdentity(usb({vendor_id: 0, product_id: 0}))?.key === '0000:0000');

    check('null, undefined and a string never throw', doesNotThrow(() => {
        rateIgnoreIdentity(null);
        rateIgnoreIdentity(undefined);
        rateIgnoreIdentity('usb:1-1');
        rateIgnoreIdentity({category: 'usb_device', sections: null});
        rateIgnoreIdentity({category: 'usb_device', sections: {identity: 'x'}});
    }));
    check('null gives null', rateIgnoreIdentity(null) === null);
    check('undefined gives null', rateIgnoreIdentity(undefined) === null);
    check('a string gives null', rateIgnoreIdentity('usb:1-1') === null);

    // Drift guard: the key's vendor:product part is formatUsbId's output.
    const d = usb({vendor_id: 0x046d, product_id: 0xc52b, serial: 'S'});
    check('the key starts with formatUsbId(device)',
        rateIgnoreIdentity(d).key.slice(0, 9) === formatUsbId(d)
        && formatUsbId(d) === '046d:c52b');
}

print('# rateIgnoreKey / rateIgnoreKeyHasSerial');
{
    check('rateIgnoreKey is the identity key',
        rateIgnoreKey(usb({...RTL, serial: 'ABC'})) === '0bda:8153:ABC');
    check('rateIgnoreKey is null without an identity',
        rateIgnoreKey(usb(RTL, 'typec_port')) === null);
    check('rateIgnoreKey(null) is null', rateIgnoreKey(null) === null);

    check('a key with a serial has one', rateIgnoreKeyHasSerial('0bda:8153:ABC') === true);
    check('a bare vendor:product key has none', rateIgnoreKeyHasSerial('0bda:8153') === false);
    check('a trailing colon alone is no serial', rateIgnoreKeyHasSerial('0bda:8153:') === false);
    check("'' has none", rateIgnoreKeyHasSerial('') === false);
    check('a number has none', rateIgnoreKeyHasSerial(5) === false);
    check('null has none', rateIgnoreKeyHasSerial(null) === false);
}

// --- rateIgnoreEntries (T-l9k-01) -------------------------------------------

print('# rateIgnoreEntries — a poisoned value is normalized');
{
    check('a non-array gives []', same(rateIgnoreEntries('junk'), [])
        && same(rateIgnoreEntries(null), []) && same(rateIgnoreEntries(undefined), [])
        && same(rateIgnoreEntries({}), []));
    const raw = [
        ['0bda:8153:A', 'LAN'],
        'not-a-row',
        ['only-one'],
        ['a', 'b', 'c'],
        ['', 'empty key'],
        [5, 'number key'],
        ['0bda:8153', 7],
        ['046d:c52b', ''],
        null,
    ];
    const out = rateIgnoreEntries(raw);
    check('only well-formed rows survive',
        same(out, [['0bda:8153:A', 'LAN'], ['046d:c52b', '']]));
    check('an empty name is kept', out.some(([k, n]) => k === '046d:c52b' && n === ''));
    out[0][1] = 'MUTATED';
    out.push(['x', 'y']);
    check('rows are copied: mutating the result leaves the input intact',
        raw[0][1] === 'LAN' && raw.length === 9);
    check('never throws on a hostile value', doesNotThrow(() =>
        rateIgnoreEntries([[Symbol('s'), 'x'], [{}, {}], [[], []]])));
}

print('# rateIgnoreKeySet');
{
    const set = rateIgnoreKeySet([['a:b', 'A'], ['c:d', 'C'], ['', 'x'], 'junk']);
    check('a Set of the normalized keys', set instanceof Set && set.size === 2
        && set.has('a:b') && set.has('c:d'));
    check('a non-array gives an empty Set',
        rateIgnoreKeySet(42) instanceof Set && rateIgnoreKeySet(42).size === 0);
}

print('# withRateIgnore / withoutRateIgnore');
{
    const base = [['0bda:8153:A', 'LAN']];
    const added = withRateIgnore(base, '046d:c52b', 'Receiver');
    check('adds the pair', same(added, [['0bda:8153:A', 'LAN'], ['046d:c52b', 'Receiver']]));
    check('returns a new array when adding', added !== base && base.length === 1);
    const again = withRateIgnore(added, '046d:c52b', 'Other name');
    check('is idempotent', same(again, added));
    check('returns a new array when already listed', again !== added);
    check('the name falls back to the key',
        same(withRateIgnore([], 'k:k', ''), [['k:k', 'k:k']]));
    check('a poisoned input is normalized first',
        same(withRateIgnore('junk', 'k:k', 'N'), [['k:k', 'N']]));

    const removed = withoutRateIgnore(added, '0bda:8153:A');
    check('removes only that key', same(removed, [['046d:c52b', 'Receiver']]));
    check('returns a new array', removed !== added && added.length === 2);
    check('removing an unlisted key changes nothing',
        same(withoutRateIgnore(added, 'nope'), added));
    check('withoutRateIgnore on junk gives []', same(withoutRateIgnore(null, 'x'), []));
}

// --- The per-pass marker (D-03) ---------------------------------------------

print('# markDataRateIgnored — a shallow-copied marker, never a mutation');
{
    const listed = usb({...RTL, serial: 'ABC'}, 'usb_device',
        {sections: {identity: {...RTL, serial: 'ABC'},
            verdicts: [{family: 'data_rate', code: 'degraded', severity: 'warning'}]}});
    const noVerdict = usb(RTL);           // listed key, no data_rate verdict
    const other = usb({vendor_id: 1, product_id: 2});
    const port = usb(RTL, 'typec_port');
    const list = [listed, noVerdict, other, port];
    const keys = new Set(['0bda:8153:ABC', '0bda:8153']);
    const frozenJson = JSON.stringify(list);

    const out = markDataRateIgnored(list, keys);
    check('returns a new array of the same length', out !== list && out.length === 4);
    check('a listed entry becomes a copy with the marker',
        out[0] !== listed && out[0].dataRateIgnored === true && out[0].id === listed.id
        && out[0].sections === listed.sections);
    check('a listed entry without a data_rate verdict is marked too',
        out[1] !== noVerdict && out[1].dataRateIgnored === true);
    check('an unlisted entry is the same object', out[2] === other);
    check('an unkeyed category is the same object', out[3] === port);
    check('neither the array nor any entry is mutated',
        JSON.stringify(list) === frozenJson && listed.dataRateIgnored === undefined);
    check('a non-array list gives []', same(markDataRateIgnored('junk', keys), []));
    const unmarked = markDataRateIgnored(list, ['0bda:8153:ABC']);
    check('a non-Set keys argument gives an unmarked copy',
        unmarked !== list && unmarked.length === 4
        && unmarked.every((d, i) => d === list[i]));
    check('null entries pass through without throwing', doesNotThrow(() =>
        markDataRateIgnored([null, undefined, 'x'], keys)));
}

print('# isDataRateIgnored');
{
    check('a literal true marker', isDataRateIgnored({dataRateIgnored: true}) === true);
    check("the string 'true' is no marker", isDataRateIgnored({dataRateIgnored: 'true'}) === false);
    check('1 is no marker', isDataRateIgnored({dataRateIgnored: 1}) === false);
    check('no marker', isDataRateIgnored({}) === false);
    check('null and undefined entries', isDataRateIgnored(null) === false
        && isDataRateIgnored(undefined) === false);
}

print('# isRateIgnoredVerdict — the notifier decision (D-07)');
{
    const entries = [['0bda:8153:ABC', 'LAN']];
    check('data_rate with a listed key',
        isRateIgnoredVerdict(entries, 'data_rate', '0bda:8153:ABC') === true);
    check('another family is never ignored',
        isRateIgnoredVerdict(entries, 'charging', '0bda:8153:ABC') === false);
    check('a null key is never ignored',
        isRateIgnoredVerdict(entries, 'data_rate', null) === false);
    check('an unlisted key is not ignored',
        isRateIgnoredVerdict(entries, 'data_rate', '0bda:8153') === false);
    check('a poisoned entries value never throws and ignores nothing',
        isRateIgnoredVerdict('junk', 'data_rate', '0bda:8153:ABC') === false);
}

// --- Summary ----------------------------------------------------------------
print('');
if (failures === 0)
    print('ALL TESTS PASSED');
else
    print(`${failures} ASSERTION(S) FAILED`);

System.exit(failures === 0 ? 0 : 1);
