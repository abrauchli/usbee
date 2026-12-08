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
    dataRateMuteEntries, isDataRateMuted, isNotifiableVerdict,
    shouldToastDeviceChange, withDataRateMute, withoutDataRateMute,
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

print('# notify-policy — isNotifiableVerdict (warning only)');
{
    const warn = {severity: 'warning'};
    check('raised with warning notifies', isNotifiableVerdict('raised', warn) === true);
    check('updated with warning notifies', isNotifiableVerdict('updated', warn) === true);
    check('raised with notice does not notify',
        isNotifiableVerdict('raised', {severity: 'notice'}) === false);
    check('updated with info does not notify',
        isNotifiableVerdict('updated', {severity: 'info'}) === false);
    check('cleared never notifies, even at warning',
        isNotifiableVerdict('cleared', warn) === false);
    check('an unknown change does not notify', isNotifiableVerdict('someday', warn) === false);
    check('an unknown severity does not notify',
        isNotifiableVerdict('raised', {severity: 'critical'}) === false);
    check('a missing verdict does not notify', isNotifiableVerdict('raised', undefined) === false);
}

// Slice one method body out of a class source by its declaration text. A
// lazy regex would run past the closing brace into the next method.
function methodBody(src, decl) {
    const start = src.indexOf(decl);
    return start < 0 ? '' : src.slice(start, src.indexOf('\n    }\n', start));
}

print('# notifier.js has one verdict path');
{
    const src = readSource('usbee@bitcreed.us/src/notifier.js');
    check('notifier.js source is readable', src.length > 0);
    check('notifier.js defines onVerdictChanged(id, family, change, verdict, context)',
        src.includes('onVerdictChanged(id, family, change, verdict, context) {'));
    check("notifier.js imports from './verdict-text.js'",
        src.includes("from './verdict-text.js'"));
    check('the constructor runs the verdict-mutes migration',
        methodBody(src, 'constructor(settings, registry, extension) {')
            .includes('runVerdictMuteMigration('));
    const verdictBody = methodBody(src, 'onVerdictChanged(id, family, change, verdict, context) {');
    check("onVerdictChanged reads 'verdict-mutes' live",
        verdictBody.includes("this._settings.get_value('verdict-mutes')"));
    check('onVerdictChanged gates on isNotifiableVerdict',
        verdictBody.includes('isNotifiableVerdict(change, verdict)'));
    check('onVerdictChanged checks the (id, family) mute',
        verdictBody.includes('isVerdictMuted(entries, id, family)'));
    check('onVerdictChanged composes text through verdictNotificationText',
        verdictBody.includes('verdictNotificationText(family, verdict,'));
    check('notifications are keyed on (id, family)',
        src.includes('notificationKey(id, family)'));
    check("notifier.js carries the msgid \"Don't notify about this again\"",
        src.includes(`_("Don't notify about this again")`));
    check('the mute action writes verdict-mutes through withVerdictMute',
        src.includes("set_value('verdict-mutes'") && src.includes('withVerdictMute('));
    // Only verdict-text.js reads the daemon's advisory prose; it decides
    // when (an unknown code) and how (plain text) it may be shown.
    check('notifier.js never reads verdict.summary or verdict.detail',
        !/verdict\??\.(summary|detail)\b/.test(src));
}

print('# verdict-text.js covers every parity code');
{
    const src = readSource('usbee@bitcreed.us/src/verdict-text.js');
    check('verdict-text.js source is readable', src.length > 0);
    for (const fn of ['chargingRowText(verdict)', 'dataRateCulpritText(verdict, headlineOf)',
        'dataLinkRowText(verdict)', 'trustFlagText(code)',
        'verdictNotificationText(family, verdict, context)'])
        check(`verdict-text.js exports ${fn}`, src.includes(`export function ${fn}`));
    for (const code of ['cable_limit', 'cable_no_emarker', 'device_limit', 'sink_limit',
        'fine', 'degraded', 'below_capability', 'at_capability', 'zero_vid',
        'vid_unknown', 'reserved_bits']) {
        check(`verdict-text.js has a branch for ${code}`,
            src.includes(`case '${code}':`) || src.includes(`=== '${code}'`));
    }
    check('milliwatt facts are converted for formatWatts( … / 1000)',
        /formatWatts\([^)]*\/ 1000\)/.test(src));
    check('no template literal holding a word sits inside _(',
        !/_\(\s*`[^`]*\w/.test(src));
    check('the unknown-code fallback is the only reader of the daemon prose',
        (src.match(/verdict\??\.(summary|detail)\b/g) ?? []).length > 0);
    check('verdict-text.js imports only gettext and the shared formatters',
        src.includes("from './device-store.js'") && src.includes("from './link-verdict.js'")
        && !src.includes("from 'gi://"));
}

// --- Summary ----------------------------------------------------------------
print('');
if (failures === 0)
    print('ALL TESTS PASSED');
else
    print(`${failures} ASSERTION(S) FAILED`);

System.exit(failures === 0 ? 0 : 1);
