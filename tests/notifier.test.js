// SPDX-License-Identifier: GPL-3.0-or-later
// tests/notifier.test.js
//
// Behavior tests of src/notifier.js: one persistent notification per (id,
// family), mutes and ignores, id moves on reconnect, dismissals, toasts and
// teardown. notifier.js needs the Shell's gettext, ui/main.js and
// ui/messageTray.js; tests/shell-stub.js replaces them, the last two by the
// fakes in tests/shell-fakes/, whose module instances this suite shares.
// The decisions it delegates (src/notify-policy.js, src/rate-ignores.js) and
// the wording (src/verdict-text.js) have their own suites.
//
// Runtime — plain GJS, NOT node:test (see tests/forward-compat.test.js for
// why).
//
// Run from the repo root:
//     gjs -m tests/notifier.test.js
// Exit status is non-zero if any assertion fails.

import System from 'system';

import {messageTray} from './shell-fakes/main.js';
import {NotificationDestroyedReason, Urgency} from './shell-fakes/messageTray.js';
import {importWithShellStub} from './shell-stub.js';

const {'notifier.js': {Notifier}} = await importWithShellStub(['notifier.js']);

let failures = 0;
function check(name, cond) {
    if (cond) {
        print(`  ok   - ${name}`);
    } else {
        failures++;
        print(`  FAIL - ${name}`);
    }
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// --- Test doubles -----------------------------------------------------------

// The Gio.Settings surface notifier.js touches. Values are plain JS; writes
// are recorded.
function makeSettings(values = {}) {
    const data = {
        'verdict-mutes': [],
        'verdict-mutes-migrated': true,
        'data-rate-ignores': [],
        'port-mutes': [],
        'data-rate-mutes': [],
        'device-change-notify-scope': 'all',
        ...values,
    };
    return {
        data,
        writes: [],
        get_value(key) { return {deepUnpack: () => data[key]}; },
        set_value(key, variant) {
            this.writes.push([key, variant.get_type_string()]);
            data[key] = variant.deepUnpack();
            return true;
        },
        get_string(key) { return data[key]; },
        get_strv(key) { return data[key]; },
        get_boolean(key) { return data[key]; },
        set_boolean(key, value) {
            this.writes.push([key, 'b']);
            data[key] = value;
            return true;
        },
    };
}

function setup(values) {
    messageTray.sources.length = 0;
    const settings = makeSettings(values);
    const extension = {opened: 0, openPreferences() { this.opened++; }};
    const notifier = new Notifier(settings, {}, extension);
    return {
        notifier, settings, extension,
        // Every notification ever shown, and the ones still open.
        get shown() { return messageTray.sources.flatMap(s => s.added); },
        get open() { return this.shown.filter(n => !n.destroyed); },
        get titles() { return this.open.map(n => n.title).sort(); },
    };
}

const SLOW = {
    family: 'data_rate', code: 'degraded', severity: 'warning', culprit: 'link',
    summary: 'daemon summary', detail: 'daemon detail',
    facts: {negotiated_mbps: 480, capable_mbps: 5000},
};
const OVER_CURRENT = {
    family: 'fault', code: 'over_current', severity: 'warning', culprit: 'port',
    summary: 'daemon summary', facts: {over_current_count: 2},
};
const slow = severity => ({...SLOW, severity});

function context(headline, rateIgnoreKey = null) {
    return {headline, portNumber: null, headlineOf: () => null, rateIgnoreKey};
}

const DISK_KEY = '0bda:8153:ABC123';
const raiseSlow = (notifier, id, headline = id, key = null, change = 'raised') =>
    notifier.onVerdictChanged(id, 'data_rate', change, SLOW, context(headline, key));
const raiseFault = (notifier, id, headline = id) =>
    notifier.onVerdictChanged(id, 'fault', 'raised', OVER_CURRENT, context(headline));

// --- Tests ------------------------------------------------------------------

print('# a warning raises one notification');
{
    const t = setup();
    raiseSlow(t.notifier, 'usb:1-2', 'Disk');
    check('one source, one notification',
        messageTray.sources.length === 1 && t.shown.length === 1);
    const [n] = t.open;
    check('the title names the device and the finding', n?.title === 'Disk — Slow USB link');
    check('the body is the sentence of verdict-text.js',
        n?.body === 'The cause could be the cable, the port, or a hub in between');
    check('none of the daemon prose is shown', !`${n?.title}${n?.body}`.includes('daemon'));
    check('two actions, mute first',
        same(n?.actions.map(a => a.label), ["Don't notify about this again", 'Open Preferences']));
    check('NORMAL urgency', n?.urgency === Urgency.NORMAL);
    check('not transient', n?.isTransient !== true);
    n?.actions[1].callback();
    check('the second action opens the preferences', t.extension.opened === 1);
}

print('# an update changes the notification in place');
{
    const t = setup();
    raiseFault(t.notifier, 'usb:1-2', 'Disk');
    const [n] = t.open;
    check('the body carries the count',
        n?.body === 'The hub port reported 2 over-current events since this device was connected.');
    t.notifier.onVerdictChanged('usb:1-2', 'fault', 'updated',
        {...OVER_CURRENT, facts: {over_current_count: 3}}, context('Big disk'));
    check('no second notification', t.shown.length === 1 && !n?.destroyed);
    check('title and body are new', n?.title === 'Big disk — Over-current fault'
        && n?.body === 'The hub port reported 3 over-current events since this device was connected.');
    check('the actions are not added twice', n?.actions.length === 2);
}

print('# cleared and a downgrade dismiss, info and notice never raise');
{
    const t = setup();
    raiseSlow(t.notifier, 'usb:1-2');
    raiseFault(t.notifier, 'usb:1-2');
    const [rate, fault] = t.open;
    t.notifier.onVerdictChanged('usb:1-2', 'data_rate', 'cleared', {}, context('Disk'));
    check('cleared destroys that family only', rate?.destroyed && !fault?.destroyed);
    check('with SOURCE_CLOSED',
        rate?.destroyReason === NotificationDestroyedReason.SOURCE_CLOSED);
    raiseSlow(t.notifier, 'usb:1-2');
    t.notifier.onVerdictChanged('usb:1-2', 'data_rate', 'updated', slow('notice'),
        context('Disk'));
    check('a downgrade to notice destroys it', same(t.titles, ['usb:1-2 — Over-current fault']));

    const before = t.shown.length;
    for (const severity of ['info', 'notice'])
        t.notifier.onVerdictChanged('usb:9', 'data_rate', 'raised', slow(severity), context('X'));
    check('info and notice raise nothing', t.shown.length === before);
}

print('# mutes');
{
    const t = setup({'verdict-mutes': [['usb:1-2', 'data_rate', 'Disk']]});
    raiseSlow(t.notifier, 'usb:1-2');
    check('a muted (id, family) raises nothing', t.shown.length === 0);
    raiseFault(t.notifier, 'usb:1-2');
    check('another family of that id still does', t.open.length === 1);
    raiseSlow(t.notifier, 'usb:1-3', 'Camera');
    check('the same family of another id still does', t.open.length === 2);

    const camera = t.open.find(n => n.title.startsWith('Camera'));
    camera?.actions[0].callback();
    check('the mute action writes the triple', same(t.settings.data['verdict-mutes'],
        [['usb:1-2', 'data_rate', 'Disk'], ['usb:1-3', 'data_rate', 'Camera']]));
    check('as a(sss)', same(t.settings.writes, [['verdict-mutes', 'a(sss)']]));
    check('and dismisses the notification', camera?.destroyed && t.open.length === 1);
    raiseSlow(t.notifier, 'usb:1-3', 'Camera');
    check('the list is read live: the next event stays quiet', t.open.length === 1);

    // Muted elsewhere while the notification is open.
    t.settings.data['verdict-mutes'].push(['usb:1-2', 'fault', 'Disk']);
    raiseFault(t.notifier, 'usb:1-2');
    check('an event for a pair muted meanwhile dismisses it', t.open.length === 0);
}

print('# ignored devices');
{
    const t = setup({'data-rate-ignores': [[DISK_KEY, 'Disk']]});
    raiseSlow(t.notifier, 'usb:1-2', 'Disk', DISK_KEY);
    check('an ignored device raises no data_rate notification', t.shown.length === 0);
    t.notifier.onVerdictChanged('usb:1-2', 'fault', 'raised', OVER_CURRENT,
        context('Disk', DISK_KEY));
    check('it does for another family', t.open.length === 1);

    const u = setup();
    raiseSlow(u.notifier, 'usb:1-2', 'Disk', DISK_KEY);
    u.notifier.onVerdictChanged('usb:1-2', 'fault', 'raised', OVER_CURRENT,
        context('Disk', DISK_KEY));
    raiseSlow(u.notifier, 'usb:1-3', 'Camera', '046d:0825');
    raiseSlow(u.notifier, 'usb:1-4', 'Unknown');
    u.notifier.dismissIgnoredRateNotifications();
    check('nothing listed: nothing dismissed', u.open.length === 4);
    u.settings.data['data-rate-ignores'] = [[DISK_KEY, 'Disk']];
    u.notifier.dismissIgnoredRateNotifications();
    check('only the listed device\'s data_rate notification goes', same(u.titles, [
        'Camera — Slow USB link', 'Disk — Over-current fault', 'Unknown — Slow USB link']));
}

print('# a notification raised before the device was identified');
{
    // dbus-client.js has no key while the entry is not stored, as after a
    // failed ListDevices. A later event brings it.
    const t = setup();
    raiseSlow(t.notifier, 'usb:1-2', 'Disk', null);
    raiseSlow(t.notifier, 'usb:1-2', 'Disk', DISK_KEY, 'updated');
    raiseSlow(t.notifier, 'usb:1-2', 'Disk', null, 'updated');
    t.settings.data['data-rate-ignores'] = [[DISK_KEY, 'Disk']];
    t.notifier.dismissIgnoredRateNotifications();
    check('ignoring the device later dismisses it',
        t.shown.length === 1 && t.open.length === 0);
}

print('# reconnected moves notifications and mutes');
{
    const t = setup({'verdict-mutes': [['usb:3-1', 'fault', 'NIC'], ['usb:9', 'fault', 'X']]});
    raiseSlow(t.notifier, 'usb:3-1', 'NIC');
    const [n] = t.open;
    t.notifier.onDevicesReconnected(['usb:3', 'usb:3-1'], ['usb:5', 'usb:5-1']);
    check('the notification stays open', n && !n.destroyed && t.shown.length === 1);
    check('its mutes moved', same(t.settings.data['verdict-mutes'],
        [['usb:5-1', 'fault', 'NIC'], ['usb:9', 'fault', 'X']]));
    t.notifier.onVerdictChanged('usb:3-1', 'data_rate', 'cleared', {}, context('NIC'));
    check('a cleared under the old id does nothing', n && !n.destroyed);
    raiseSlow(t.notifier, 'usb:5-1', 'NIC 2', null, 'updated');
    check('an update under the new id reuses it',
        t.shown.length === 1 && n?.title === 'NIC 2 — Slow USB link');
    t.notifier.onVerdictChanged('usb:5-1', 'data_rate', 'cleared', {}, context('NIC'));
    check('a cleared under the new id destroys it', n?.destroyed === true);

    // The mute action follows the move too.
    raiseSlow(t.notifier, 'usb:5-1', 'NIC');
    const again = t.open[0];
    t.notifier.onDevicesReconnected(['usb:5-1'], ['usb:7-1']);
    again?.actions[0].callback();
    check('the mute action writes the new id', t.settings.data['verdict-mutes']
        .some(e => same(e, ['usb:7-1', 'data_rate', 'NIC'])));
    check('and still dismisses', again?.destroyed === true);
}
{
    const t = setup();
    raiseSlow(t.notifier, 'usb:1', 'One');
    raiseSlow(t.notifier, 'usb:2', 'Two');
    const [one, two] = t.open;
    t.notifier.onDevicesReconnected(['usb:1', 'usb:2'], ['usb:2', 'usb:1']);
    check('an id swap keeps both open', t.open.length === 2);
    t.notifier.onVerdictChanged('usb:2', 'data_rate', 'cleared', {}, context('One'));
    check('and swaps what each id means', one?.destroyed && !two?.destroyed);
    check('no mute moved: nothing written', t.settings.writes.length === 0);

    // Two notifications landing on one pair: the one already there stays.
    raiseSlow(t.notifier, 'usb:8', 'Eight');
    t.notifier.onDevicesReconnected(['usb:8'], ['usb:1']);
    check('a collision keeps the notification already shown',
        same(t.titles, ['Two — Slow USB link']));
    t.notifier.onDevicesReconnected('junk', null);
    check('malformed arguments move nothing', t.open.length === 1);
}

print('# removed entries, snapshots and a vanish dismiss');
{
    const t = setup();
    raiseSlow(t.notifier, 'usb:1', 'One');
    raiseFault(t.notifier, 'usb:1', 'One');
    raiseSlow(t.notifier, 'usb:2', 'Two');
    t.notifier.onEntriesRemoved([]);
    check('an empty removal does nothing', t.open.length === 3);
    t.notifier.onEntriesRemoved(['usb:1', 'usb:77']);
    check('a removal dismisses every family of that id only',
        same(t.titles, ['Two — Slow USB link']));

    raiseFault(t.notifier, 'usb:2', 'Two');
    const devices = [{id: 'usb:2', sections: {verdicts: [SLOW]}}];
    t.notifier.onDevicesSnapshot(devices);
    check('a snapshot dismisses the warning it no longer carries',
        same(t.titles, ['Two — Slow USB link']));
    t.notifier.onDevicesSnapshot([]);
    check('and one whose entry is gone', t.open.length === 0);

    raiseSlow(t.notifier, 'usb:1');
    raiseFault(t.notifier, 'usb:2');
    t.notifier.onDaemonVanished();
    check('a vanish dismisses all', t.open.length === 0);
}

print('# device-change toasts');
{
    const t = setup();
    const members = [['usb:3', 'Dock'], ['usb:3.1', 'NIC'], ['usb:3.2', 'Audio']];
    for (const kind of ['added', 'removed']) {
        for (const count of [1, 2, 3])
            t.notifier.onDeviceChange(kind, members.slice(0, count), null);
    }
    check('the titles count the further members', same(t.shown.map(n => n.title), [
        'Connected: Dock', 'Connected: Dock and 1 more', 'Connected: Dock and 2 more',
        'Disconnected: Dock', 'Disconnected: Dock and 1 more',
        'Disconnected: Dock and 2 more']));
    check('they are transient, without body or action', t.shown.every(n =>
        n.isTransient === true && n.body === '' && n.actions.length === 0));
    t.notifier.onEntriesRemoved(['usb:3']);
    t.notifier.onDevicesSnapshot([]);
    t.notifier.onDaemonVanished();
    check('they stay out of later dismissals', t.open.length === 6);
    t.notifier.onDeviceChange('changed', members, null);
    t.notifier.onDeviceChange('added', [], null);
    check('another kind or no member toasts nothing', t.shown.length === 6);

    const keyboard = {category: 'usb_device', deviceClass: 'keyboard'};
    const disk = {category: 'usb_device', deviceClass: 'storage'};
    t.settings.data['device-change-notify-scope'] = 'power';
    t.notifier.onDeviceChange('added', [['usb:4', 'Keyboard']], keyboard);
    check("scope 'power' drops a keyboard", t.shown.length === 6);
    t.notifier.onDeviceChange('added', [['usb:5', 'Disk']], disk);
    check("scope 'power' keeps a disk", t.shown.length === 7);
    t.settings.data['device-change-notify-scope'] = 'off';
    t.notifier.onDeviceChange('added', [['usb:5', 'Disk']], disk);
    check("scope 'off' drops everything", t.shown.length === 7);
}

print('# a source that destroyed itself is replaced');
{
    const t = setup();
    raiseSlow(t.notifier, 'usb:1');
    t.open[0]?.destroy(NotificationDestroyedReason.DISMISSED);
    check('the source went with its last notification', messageTray.sources[0]?.destroyed);
    raiseSlow(t.notifier, 'usb:1');
    check('the next raise makes a new source and notification',
        messageTray.sources.length === 2 && t.open.length === 1);
}

print('# dispose');
{
    const t = setup();
    raiseSlow(t.notifier, 'usb:1');
    t.notifier.onDeviceChange('added', [['usb:2', 'Disk']], null);
    t.notifier.dispose();
    check('every notification and the source are destroyed',
        t.open.length === 0 && messageTray.sources.every(s => s.destroyed));
    let threw = false;
    try { t.notifier.dispose(); } catch (_e) { threw = true; }
    check('a second dispose does not throw', !threw);
}

print('# the constructor runs the mute migration once');
{
    const old = {
        'verdict-mutes-migrated': false,
        'port-mutes': ['1'],
        'data-rate-mutes': [['usb:1-2', 'Disk']],
    };
    const t = setup(old);
    check('the old mutes are carried over', same(t.settings.data['verdict-mutes'],
        [['typec:port1', 'charging', 'USB-C Port 1'], ['usb:1-2', 'data_rate', 'Disk']]));
    check('and the flag is set', t.settings.data['verdict-mutes-migrated'] === true);
    const writes = t.settings.writes.length;
    new Notifier(t.settings, {}, t.extension);
    check('a second notifier migrates nothing', t.settings.writes.length === writes);
}

// --- Summary ----------------------------------------------------------------
print('');
if (failures === 0)
    print('ALL TESTS PASSED');
else
    print(`${failures} ASSERTION(S) FAILED`);

System.exit(failures === 0 ? 0 : 1);
