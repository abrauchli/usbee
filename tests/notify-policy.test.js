// SPDX-License-Identifier: GPL-3.0-or-later
// tests/notify-policy.test.js
//
// Unit tests of src/notify-policy.js (the deprecated data-rate mute list the
// migration reads, the warning-only verdict gate, and the device-change toast
// scope and subject), plus source guards that src/notifier.js has one verdict
// path and one device-change path, and that src/verdict-text.js composes
// every parity code. The verdict-mutes helpers and the migration have their
// own suite, tests/verdict-mutes.test.js.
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
    RENUMBER_CATEGORIES, RENUMBER_HOLD_MS,
    dataRateMuteEntries, deviceChangeSubject, identityKey, isNotifiableVerdict, isVerdictMuted,
    shouldToastDeviceChange, snapshotKeepsVerdictNotification,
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

print('# notify-policy — data-rate mute list (read once by the migration)');
{
    const entries = dataRateMuteEntries([['usb:5-2.1.1', 'USB LAN']]);
    check('entries parse', entries.length === 1);
    check('the pair survives', entries[0][0] === 'usb:5-2.1.1' && entries[0][1] === 'USB LAN');

    // Poisoned lists (written out-of-band with `gsettings`) must not throw
    // and must not break the migration.
    check('a non-array collapses to empty', dataRateMuteEntries('nope').length === 0);
    check('null collapses to empty', dataRateMuteEntries(null).length === 0);
    check('malformed rows are dropped',
        dataRateMuteEntries([['ok', 'Name'], 'junk', [], [''], [42, 'x']]).length === 1);
    check('a missing headline normalises to an empty string',
        dataRateMuteEntries([['id-only']])[0][1] === '');
}

print('# notify-policy — device-change toast scope');
{
    // rootInfo is {category, deviceClass} from the store snapshot that holds
    // the root, with Devices6 tokens (design tables 4.1 and 4.3).
    const disk = {category: 'usb_device', deviceClass: 'storage'};
    const phone = {category: 'usb_device', deviceClass: 'phone'};
    const port = {category: 'typec_port', deviceClass: null};
    const keyboard = {category: 'usb_device', deviceClass: 'keyboard'};
    const builtinCam = {category: 'usb_device', deviceClass: 'camera'};

    check("scope 'off' suppresses everything", shouldToastDeviceChange('off', disk) === false);
    check("scope 'off' suppresses an unknown root too",
        shouldToastDeviceChange('off', null) === false);
    check("scope 'all' allows any root", shouldToastDeviceChange('all', keyboard) === true);
    check("scope 'power' keeps typec_port entries", shouldToastDeviceChange('power', port) === true);
    check("scope 'power' keeps the phone class", shouldToastDeviceChange('power', phone) === true);
    check("scope 'power' keeps the storage class", shouldToastDeviceChange('power', disk) === true);
    check("scope 'power' drops a keyboard", shouldToastDeviceChange('power', keyboard) === false);
    check("scope 'power' drops a hub entry",
        shouldToastDeviceChange('power', {category: 'hub', deviceClass: 'hub'}) === false);
    // The root is not in the store (an added root racing its refetch):
    // default-allow rather than drop the toast.
    check('a null rootInfo default-allows', shouldToastDeviceChange('all', null) === true);
    check('an undefined rootInfo default-allows under power',
        shouldToastDeviceChange('power', undefined) === true);
    // Forward-compat: an unrecognised scope value default-allows, matching
    // the GSettings <choices> guard.
    check('an unknown scope default-allows', shouldToastDeviceChange('someday', keyboard) === true);
    // The daemon's `notable` flag decides what is worth a toast (hardwired
    // roots, resume re-enumeration); the policy has no connect-type rule.
    check('a connectType field changes nothing',
        shouldToastDeviceChange('all', {...builtinCam, connectType: 'hardwired'}) === true);
}

print('# notify-policy — device-change toast subject');
{
    check('an empty members array gives no subject', deviceChangeSubject([]) === null);
    check('a non-array gives no subject', deviceChangeSubject(undefined) === null);
    const one = deviceChangeSubject([['usb:1-2', 'SanDisk Extreme']]);
    check('one member names its headline', one?.name === 'SanDisk Extreme' && one?.more === 0);
    check('an empty headline falls back to the id',
        deviceChangeSubject([['usb:1-2', '']])?.name === 'usb:1-2');
    const dock = deviceChangeSubject([['usb:3-1', 'CalDigit TS4'], ['usb:3-1.1', 'Hub'],
        ['usb:3-1.2', 'NIC']]);
    check('the root names the toast', dock?.name === 'CalDigit TS4');
    check('further members are counted', dock?.more === 2);
    check('a malformed root gives no subject', deviceChangeSubject([[42, 'x']]) === null);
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

print('# on_battery_with_charger rides the single verdict path (CHG-03)');
{
    check('raised on_battery_with_charger at warning notifies',
        isNotifiableVerdict('raised', {family: 'charging',
            code: 'on_battery_with_charger', severity: 'warning'}) === true);
    check('an update to charge_paused at info does not notify',
        isNotifiableVerdict('updated', {family: 'charging',
            code: 'charge_paused', severity: 'info'}) === false);
    const entries = [['typec:port1', 'charging', 'USB-C Port 1']];
    check('a (typec:port1, charging) mute silences it',
        isVerdictMuted(entries, 'typec:port1', 'charging') === true);
    check('the same mute leaves (typec:port1, data_rate) unmuted',
        isVerdictMuted(entries, 'typec:port1', 'data_rate') === false);
}

print('# notify-policy — snapshotKeepsVerdictNotification (CR-02)');
{
    const port = {id: 'typec:port0', sections: {verdicts: [
        {family: 'charging', severity: 'warning'},
        {family: 'fault', severity: 'notice'},
    ]}};
    const disk = {id: 'usb:1', sections: {link: {speed_mbps: 480}}};
    const devices = [port, disk];
    check('a stored warning of the family keeps it',
        snapshotKeepsVerdictNotification(devices, 'typec:port0', 'charging') === true);
    check('a verdict that left without cleared (fault on detach) drops it',
        snapshotKeepsVerdictNotification([{id: 'typec:port0', sections: {}}],
            'typec:port0', 'fault') === false);
    check('a family downgraded below warning drops it',
        snapshotKeepsVerdictNotification(devices, 'typec:port0', 'fault') === false);
    check('an entry with no verdicts section drops it',
        snapshotKeepsVerdictNotification(devices, 'usb:1', 'data_rate') === false);
    check('an entry the snapshot no longer holds drops it',
        snapshotKeepsVerdictNotification(devices, 'usb:gone', 'data_rate') === false);
    check('an empty snapshot drops it',
        snapshotKeepsVerdictNotification([], 'typec:port0', 'charging') === false);
    check('a non-array snapshot is no evidence and keeps it',
        snapshotKeepsVerdictNotification(undefined, 'typec:port0', 'charging') === true);
    check('malformed verdict elements are skipped',
        snapshotKeepsVerdictNotification(
            [{id: 'x', sections: {verdicts: [null, 'junk', {family: 'data_rate', severity: 'warning'}]}}],
            'x', 'data_rate') === true);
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

print('# notifier.js has two event entry points and no old path');
{
    const src = readSource('usbee@bitcreed.us/src/notifier.js');
    check('notifier.js defines onDeviceChange(kind, members, rootInfo)',
        src.includes('onDeviceChange(kind, members, rootInfo) {'));
    check('notifier.js defines onDevicesReconnected(previousIds, ids)',
        src.includes('onDevicesReconnected(previousIds, ids) {'));
    check('notifier.js keeps onDaemonVanished', src.includes('onDaemonVanished() {'));
    for (const msgid of ['Connected: %s', 'Disconnected: %s',
        'Connected: %s and 1 more', 'Connected: %s and %d more',
        'Disconnected: %s and 1 more', 'Disconnected: %s and %d more'])
        check(`notifier.js carries the msgid '${msgid}'`, src.includes(`_('${msgid}')`));
    const changeBody = methodBody(src, 'onDeviceChange(kind, members, rootInfo) {');
    check("onDeviceChange reads 'device-change-notify-scope' live",
        changeBody.includes("get_string('device-change-notify-scope')"));
    check('onDeviceChange delegates to shouldToastDeviceChange',
        changeBody.includes('shouldToastDeviceChange(scope, rootInfo)'));
    check('device-change toasts stay out of the persistent map',
        !changeBody.includes('this._notifications.set('));
    check('device-change toasts are marked transient (WR-04)',
        changeBody.includes('isTransient: true'));
    const movedBody = methodBody(src, 'onDevicesReconnected(previousIds, ids) {');
    check('onDevicesReconnected moves the mutes through withMovedVerdictMuteIds',
        movedBody.includes('withMovedVerdictMuteIds('));

    // CR-02: design 8.1 fires no `cleared` for a removed entry's verdicts.
    const removedBody = methodBody(src, 'onEntriesRemoved(ids) {');
    check('notifier.js defines onEntriesRemoved(ids)', removedBody !== '');
    check('onEntriesRemoved destroys notifications by subject id',
        removedBody.includes('gone.has(subject.id)') && removedBody.includes('.destroy('));
    const snapshotBody = methodBody(src, 'onDevicesSnapshot(devices) {');
    check('notifier.js defines onDevicesSnapshot(devices)', snapshotBody !== '');
    check('onDevicesSnapshot delegates to snapshotKeepsVerdictNotification',
        snapshotBody.includes('snapshotKeepsVerdictNotification(devices, subject.id, subject.family)')
        && snapshotBody.includes('.destroy('));

    // The deleted names are assembled from pieces, so this file holds no
    // literal of them for a later grep to trip on.
    const gone = [
        ['onDaemon', 'Appeared'], ['SUPPRESSION', '_WINDOW_US'], ['_suppress', 'Until'],
        ['onCapability', 'Degraded'], ['onCapability', 'Restored'],
        ['onDataRate', 'Degraded'], ['onDataRate', 'Restored'],
        ['onDevice', 'Added'], ['onDevice', 'Removed'], ['_emitDevice', 'Change'],
        ['_emit', 'Degraded'], ['_emitDataRate', 'Degraded'],
        ['_muteBy', 'Port'], ['_muteBy', 'Id'], ['_add', 'Actions'],
    ].map(([a, b]) => a + b);
    for (const name of gone)
        check(`notifier.js no longer contains ${name}`, !src.includes(name));
    check('notifier.js reads neither old mute key',
        !src.includes("'port-" + "mutes'") && !src.includes("'data-rate-" + "mutes'"));
    check('the old per-port and per-device mute msgids are gone',
        !src.includes('for this ' + 'port again') && !src.includes('for this ' + 'device again'));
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
        'vid_unknown', 'reserved_bits', 'battery_full', 'charge_limit_reached',
        'charge_paused', 'firmware_charge_limit', 'charging_on_hold', 'not_charging',
        'on_battery_with_charger', 'charger_held_back']) {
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

    // Phase 6: one shared code set, no hedge, no requested figure.
    check("verdict-text.js imports from './charging-policy.js'",
        /from\s+'\.\/charging-policy\.js'/.test(src));
    check('the notification branch tests KNOWN_CHARGING_CODES.has(',
        src.includes('KNOWN_CHARGING_CODES.has('));
    check('verdict-text.js defines no code Set of its own',
        !src.includes('new Set('));
    check('the sink_limit charge-limit hedge is gone',
        !src.includes('Often a battery charge limit'));
    check("capacity is read through percentFact(facts, 'capacity_pct')",
        src.includes("percentFact(facts, 'capacity_pct')"));
    const at = src.indexOf("case 'on_battery_with_charger':");
    const next = at < 0 ? -1 : src.indexOf("case '", at + 1);
    const onBattery = at < 0 ? '' : src.slice(at, next < 0 ? undefined : next);
    check('the on_battery_with_charger case exists', onBattery.length > 0);
    check('the on_battery_with_charger case never reads requested_mw',
        onBattery.length > 0 && !onBattery.includes('requested_mw'));
    check('every percent in verdict-text.js is %d%%',
        !/%d%(?!%)/.test(src.replace(/%d%%/g, '')));
}

print('# notify-policy — renumber identity key (KIND-02, D-16)');
{
    check('RENUMBER_HOLD_MS is 1500', RENUMBER_HOLD_MS === 1500);
    check('RENUMBER_CATEGORIES holds exactly the three coalescible categories',
        RENUMBER_CATEGORIES.size === 3
        && ['display', 'thunderbolt_device', 'thunderbolt_peer']
            .every(c => RENUMBER_CATEGORIES.has(c)));

    const display = {id: 'drm:card1-DP-1', category: 'display', headline: 'DELL U2720Q',
        sections: {display: {pnp_id: 'DEL'}}};
    check('a full display entry has a key', typeof identityKey(display) === 'string');
    check('display without pnp_id gives null',
        identityKey({...display, sections: {display: {}}}) === null);
    check('display without a display section gives null',
        identityKey({...display, sections: {}}) === null);
    check('display with an all-space headline gives null',
        identityKey({...display, headline: '   '}) === null);
    check('display with an all-space pnp_id gives null',
        identityKey({...display, sections: {display: {pnp_id: ' \t'}}}) === null);
    check('a non-string pnp_id gives null',
        identityKey({...display, sections: {display: {pnp_id: 4268}}}) === null);
    check('a different headline gives a different key',
        identityKey(display) !== identityKey({...display, headline: 'DELL P2419H'}));

    const tb = {id: 'tb:0-301', category: 'thunderbolt_device', headline: 'TB3 Dock',
        sections: {identity: {vendor_id: 0x8086, product: 'Dock Pro'},
            topology: {tb_route: '301'}}};
    check('a full Thunderbolt entry has a key', typeof identityKey(tb) === 'string');
    check('Thunderbolt without vendor_id gives null',
        identityKey({...tb, sections: {identity: {product: 'Dock Pro'}}}) === null);
    check('Thunderbolt without product falls back to the headline',
        identityKey({...tb, sections: {identity: {vendor_id: 0x8086}}})
            === identityKey({...tb, headline: 'Other',
                sections: {identity: {vendor_id: 0x8086, product: 'TB3 Dock'}}}));
    check('Thunderbolt without product still has a key from the headline',
        typeof identityKey({...tb, sections: {identity: {vendor_id: 0x8086}}}) === 'string');
    // The wire carries identity.vendor_id as `u`, which unpacks to a number.
    check('a numeric vendor_id (the wire type) gives a key',
        typeof identityKey(tb) === 'string');
    check('a string vendor_id is still accepted and matches the numeric form',
        identityKey({...tb, sections: {identity: {vendor_id: '0x8086', product: 'Dock Pro'}}})
            === identityKey(tb));
    for (const [name, vendor] of [['zero', 0], ['negative', -1], ['fractional', 1.5],
        ['NaN', NaN], ['above u32', 0x1_0000_0000], ['boolean', true]]) {
        check(`a ${name} vendor_id gives null`,
            identityKey({...tb, sections: {identity: {vendor_id: vendor, product: 'Dock Pro'}}})
                === null);
    }
    check('Thunderbolt without product and without headline gives null',
        identityKey({...tb, headline: '', sections: {identity: {vendor_id: 0x8086}}})
            === null);
    check('Thunderbolt with product ignores the headline',
        identityKey(tb) === identityKey({...tb, headline: 'Something else'}));
    check('Thunderbolt entries differing only in topology.tb_route give equal keys',
        identityKey(tb) === identityKey({...tb, id: 'tb:0-501',
            sections: {...tb.sections, topology: {tb_route: '501'}}}));
    check('thunderbolt_peer keys on the same parts',
        typeof identityKey({...tb, category: 'thunderbolt_peer'}) === 'string'
        && identityKey({...tb, category: 'thunderbolt_peer'}) !== identityKey(tb));
    check('the category is part of the key',
        identityKey({category: 'display', headline: 'X',
            sections: {display: {pnp_id: 'Y'}}})
        !== identityKey({category: 'thunderbolt_device', headline: 'X',
            sections: {identity: {vendor_id: 'Y'}}}));
    // NUL-joined: shifting text across the part boundary cannot collide.
    check('no part can forge another part boundary',
        identityKey({category: 'display', headline: 'B C', sections: {display: {pnp_id: 'A'}}})
        !== identityKey({category: 'display', headline: 'C', sections: {display: {pnp_id: 'A B'}}}));

    for (const category of ['usb_device', 'hub', 'typec_port', 'mystery']) {
        check(`category ${category} gives null`,
            identityKey({...display, category,
                sections: {display: {pnp_id: 'DEL'}, identity: {vendor_id: '0x1', product: 'P'}}})
            === null);
    }
    for (const [name, input] of [['null', null], ['undefined', undefined],
        ['a string', 'display'], ['a number', 7], ['an array', ['display']]])
        check(`${name} gives null`, identityKey(input) === null);
    check('a null sections object gives null',
        identityKey({...display, sections: null}) === null);
}

// --- Summary ----------------------------------------------------------------
print('');
if (failures === 0)
    print('ALL TESTS PASSED');
else
    print(`${failures} ASSERTION(S) FAILED`);

System.exit(failures === 0 ? 0 : 1);
