// SPDX-License-Identifier: GPL-3.0-or-later
// tests/notify-policy.test.js
//
// Unit tests of src/notify-policy.js (the data-rate mute list and the
// connect/disconnect toast discipline), plus the source guard that
// src/notifier.js tiers the signals through it.
//
// Moved verbatim out of tests/forward-compat.test.js in Plan 05-01 so each
// zero-import policy module has its own suite and the wave-2 plans of Phase
// 05 can rewrite their cases in parallel without colliding in one file.
//
// Runtime — plain GJS, NOT node:test (see tests/forward-compat.test.js for
// why). notify-policy.js imports nothing,
// so it loads under bare gjs in CI; notifier.js is only read as text.
//
// Run from the repo root:
//     gjs -m tests/notify-policy.test.js
// Exit status is non-zero if any assertion fails.

import System from 'system';
import GLib from 'gi://GLib';

import {
    dataRateMuteEntries, isDataRateMuted, shouldToastDeviceChange,
    withDataRateMute, withoutDataRateMute,
} from '../usbee@bitcreed.us/src/notify-policy.js';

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

// --- Notification discipline ------------------------------------------------

print('# notify-policy — data-rate mute list');
{
    const entries = dataRateMuteEntries([['usb:5-2.1.1', 'USB LAN']]);
    check('entries parse', entries.length === 1);
    check('muted id is recognised', isDataRateMuted(entries, 'usb:5-2.1.1'));
    check('another id is not muted', !isDataRateMuted(entries, 'usb:1-4'));

    const added = withDataRateMute(entries, 'usb:1-4', 'Intel AX200 Bluetooth');
    check('adding a mute grows the list', added.length === 2);
    check('adding does not mutate the input', entries.length === 1);
    check('adding twice is idempotent',
        withDataRateMute(added, 'usb:1-4', 'x').length === 2);
    check('an empty headline falls back to the id',
        withDataRateMute([], 'usb:9-9', '')[0][1] === 'usb:9-9');
    check('removing works', withoutDataRateMute(added, 'usb:1-4').length === 1);

    // Poisoned lists (written out-of-band with `gsettings`) must not throw
    // and must not blank the preferences window.
    check('a non-array collapses to empty', dataRateMuteEntries('nope').length === 0);
    check('null collapses to empty', dataRateMuteEntries(null).length === 0);
    check('malformed rows are dropped',
        dataRateMuteEntries([['ok', 'Name'], 'junk', [], [''], [42, 'x']]).length === 1);
    check('a missing headline normalises to an empty string',
        dataRateMuteEntries([['id-only']])[0][1] === '');
}

print('# notify-policy — connect/disconnect toast discipline');
{
    const usb = {category: 'UsbDevice', deviceClass: 'Storage', connectType: 'hotplug'};
    const builtin = {category: 'UsbDevice', deviceClass: 'Bluetooth', connectType: 'hardwired'};
    check("scope 'off' suppresses everything",
        shouldToastDeviceChange('off', usb) === false);
    check("scope 'all' allows a hot-pluggable device",
        shouldToastDeviceChange('all', usb) === true);
    // The hardwired filter: a soldered-down device the user cannot unplug,
    // re-enumerating on suspend/resume, is pure noise.
    check('hardwired devices never toast, even under scope all',
        shouldToastDeviceChange('all', builtin) === false);
    check('hardwired devices never toast under scope power',
        shouldToastDeviceChange('power', builtin) === false);
    check("scope 'power' keeps Type-C ports",
        shouldToastDeviceChange('power',
            {category: 'TypeCPort', deviceClass: '', connectType: ''}) === true);
    check("scope 'power' drops a plain HID",
        shouldToastDeviceChange('power',
            {category: 'UsbDevice', deviceClass: 'Input', connectType: 'hotplug'}) === false);
    // DeviceAdded routinely races ahead of ListDevices — default-allow.
    check('unknown kind default-allows', shouldToastDeviceChange('all', undefined) === true);
    check('unknown kind still respects off',
        shouldToastDeviceChange('off', undefined) === false);
    // Forward-compat: an unrecognised scope value default-allows, matching
    // the GSettings <choices> guard.
    check('unknown scope default-allows', shouldToastDeviceChange('someday', usb) === true);
}

print('# notifier.js tiers the new signals correctly');
{
    const src = readSource('usbee@bitcreed.us/src/notifier.js');
    check('notifier.js source is readable', src.length > 0);
    check('notifier.js handles DataRateDegraded',
        src.includes('onDataRateDegraded(id, summary, _detail, headline)'));
    check('notifier.js handles DataRateRestored', src.includes('onDataRateRestored(id)'));
    check('DataRateDegraded honours the suppression window',
        src.includes('onDataRateDegraded') && src.includes('this._suppressUntil'));
    check('DataRateDegraded coalesces in the shared map',
        src.includes('this._notifications.set(id, notification)'));
    // Dismiss-only: the handler destroys a coalesced notification and never
    // constructs one. Slice the method body out by hand — a lazy regex
    // would run past the closing brace and match a later constructor.
    const restoredStart = src.indexOf('onDataRateRestored(id) {');
    const restoredBody = restoredStart < 0 ? ''
        : src.slice(restoredStart, src.indexOf('\n    }', restoredStart));
    check('DataRateRestored is dismiss-only (no new Notification)',
        restoredBody !== ''
        && restoredBody.includes('.destroy(')
        && !restoredBody.includes('new MessageTray.Notification'));
    // Quick task 260910-o99 — usbeehive composes the DataRateDegraded detail
    // as "…; move it to a faster port or use a cable that supports it"
    // (usbeehive src/bos.rs:824). It is daemon-asserted, so USBee neither
    // renders it nor splits it: the body is composed here under gettext.
    // Slice out _emitDataRateDegraded so a later _emitDegraded (charging,
    // where the daemon's detail IS rendered and is remedy-free) cannot
    // satisfy the guard by accident.
    const drStart = src.indexOf('\n    _emitDataRateDegraded(');
    const drBody = drStart < 0 ? ''
        : src.slice(drStart, src.indexOf('\n    }', drStart));
    check('DataRateDegraded body is composed by USBee, not the daemon',
        drBody !== ''
        && !/body\s*=\s*detail/.test(drBody)
        && drBody.includes("_('The cause could be the cable, the port, or a hub in between')"));
    check('the daemon detail never reaches a DataRateDegraded notification',
        src.includes('onDataRateDegraded(id, summary, _detail, headline)')
        && !/_emitDataRateDegraded\([^)]*detail/.test(src));
    check('notifier.js reads data-rate-mutes live',
        src.includes("this._settings.get_value('data-rate-mutes')"));
    check('notifier.js delegates the toast decision to notify-policy.js',
        src.includes('shouldToastDeviceChange(scope, kind)'));
}

// --- Summary ----------------------------------------------------------------
print('');
if (failures === 0)
    print('ALL TESTS PASSED');
else
    print(`${failures} ASSERTION(S) FAILED`);

System.exit(failures === 0 ? 0 : 1);
