// SPDX-License-Identifier: GPL-3.0-or-later
// tests/verdict-mutes.test.js
//
// Coverage for the verdict-mutes helpers and the one-time mute migration in
// src/notify-policy.js (usbeehive DBUS-V6-CONSUMER-SPEC.md section 9.2).
//
// The migration is the one place a user's existing choices cross from the
// old keys (`port-mutes`, `data-rate-mutes`) into `verdict-mutes`. The rules
// pinned here are the ones that keep a mute from being dropped or duplicated
// (threat T-05-11): the old keys are read and never written, the flag is set
// only after the verdict-mutes write succeeded, and the union is idempotent.
//
// Runtime — plain GJS, NOT node:test. notify-policy.js has no imports, so it
// loads under bare gjs in CI. The runner's settings object is a recording
// fake; real GLib.Variants stand in for what Gio.Settings.get_value returns.
//
// Run from the repo root:
//     gjs -m tests/verdict-mutes.test.js
// Exit status is non-zero if any assertion fails.

import System from 'system';
import GLib from 'gi://GLib';

import {
    idMoves, isVerdictMuted, migratedVerdictMutes, runVerdictMuteMigration,
    verdictMuteEntries, withMovedVerdictMuteIds, withVerdictMute,
    withoutVerdictMute,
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

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const portLabel = n => 'P' + n;

// --- verdictMuteEntries -------------------------------------------------------

print('# verdictMuteEntries — normalizes a poisoned list');
{
    check('a non-array gives []', same(verdictMuteEntries('nope'), []));
    check('null gives []', same(verdictMuteEntries(null), []));
    check('undefined gives []', same(verdictMuteEntries(undefined), []));
    check('a well-formed triple is kept',
        same(verdictMuteEntries([['usb:1-2', 'data_rate', 'Disk']]),
            [['usb:1-2', 'data_rate', 'Disk']]));
    check('an empty headline is kept (only id and family must be non-empty)',
        same(verdictMuteEntries([['usb:1-2', 'data_rate', '']]),
            [['usb:1-2', 'data_rate', '']]));
    const poisoned = [
        ['ok', 'charging', 'Fine'],
        'junk',
        [],
        ['', 'charging', 'x'],        // empty id
        ['id', '', 'x'],              // empty family
        ['id', 'charging'],           // two elements
        ['id', 'charging', 'x', 'y'], // four elements
        [42, 'charging', 'x'],        // non-string id
        ['id', 'charging', 7],        // non-string headline
        null,
    ];
    check('only the well-formed entry survives a poisoned list',
        same(verdictMuteEntries(poisoned), [['ok', 'charging', 'Fine']]));
    const input = [['a', 'charging', 'A']];
    const out = verdictMuteEntries(input);
    out[0][2] = 'changed';
    check('the result does not alias the input rows', input[0][2] === 'A');
}

// --- isVerdictMuted / withVerdictMute / withoutVerdictMute --------------------

print('# isVerdictMuted — matches on the (id, family) pair only');
{
    const entries = [['typec:port0', 'charging', 'USB-C Port 0']];
    check('the pair is muted', isVerdictMuted(entries, 'typec:port0', 'charging'));
    check('same id, other family is not muted',
        !isVerdictMuted(entries, 'typec:port0', 'data_rate'));
    check('same family, other id is not muted',
        !isVerdictMuted(entries, 'typec:port1', 'charging'));
    check('the headline plays no part',
        isVerdictMuted([['x', 'charging', 'Something else']], 'x', 'charging'));
    check('an empty list mutes nothing', !isVerdictMuted([], 'x', 'charging'));
}

print('# withVerdictMute / withoutVerdictMute — new arrays, idempotent');
{
    const entries = [['usb:1-2', 'data_rate', 'Disk']];
    const added = withVerdictMute(entries, 'typec:port0', 'charging', 'USB-C Port 0');
    check('adding grows the list', added.length === 2);
    check('adding appends the triple',
        same(added[1], ['typec:port0', 'charging', 'USB-C Port 0']));
    check('adding does not mutate the input', entries.length === 1);
    const again = withVerdictMute(added, 'typec:port0', 'charging', 'Other name');
    check('adding an existing pair leaves the list unchanged', same(again, added));
    check('adding an existing pair returns a copy, not the input', again !== added);
    check('an empty headline falls back to the id',
        same(withVerdictMute([], 'usb:9-9', 'data_rate', ''),
            [['usb:9-9', 'data_rate', 'usb:9-9']]));
    check('an undefined headline falls back to the id',
        withVerdictMute([], 'usb:9-9', 'data_rate', undefined)[0][2] === 'usb:9-9');
    check('the same id under another family is a separate mute',
        withVerdictMute(entries, 'usb:1-2', 'charging', 'Disk').length === 2);

    const removed = withoutVerdictMute(added, 'typec:port0', 'charging');
    check('removing drops the pair', same(removed, entries));
    check('removing does not mutate the input', added.length === 2);
    check('removing matches the family too',
        withoutVerdictMute(added, 'typec:port0', 'data_rate').length === 2);
    check('removing an absent pair returns a copy',
        withoutVerdictMute(entries, 'nope', 'charging') !== entries);
}

// --- migratedVerdictMutes ------------------------------------------------------

print('# migratedVerdictMutes — spec 9.2 steps 1-4');
{
    check("port-mutes '0' gives typec:port0 / charging / portLabel(0)",
        same(migratedVerdictMutes(['0'], [], [], portLabel),
            [['typec:port0', 'charging', 'P0']]));
    check("port-mutes '12' gives typec:port12",
        same(migratedVerdictMutes(['12'], [], [], portLabel),
            [['typec:port12', 'charging', 'P12']]));
    check("'abc', '-1', '1.5' and '' are skipped",
        same(migratedVerdictMutes(['abc', '-1', '1.5', ''], [], [], portLabel), []));
    check('a non-array port-mutes is tolerated',
        same(migratedVerdictMutes(null, [], [], portLabel), []));
    check('a data-rate pair carries over with family data_rate',
        same(migratedVerdictMutes([], [['usb:1-2', 'Disk']], [], portLabel),
            [['usb:1-2', 'data_rate', 'Disk']]));
    check('an empty data-rate headline falls back to the id',
        same(migratedVerdictMutes([], [['usb:1-3', '']], [], portLabel),
            [['usb:1-3', 'data_rate', 'usb:1-3']]));
    check('malformed data-rate pairs are skipped',
        same(migratedVerdictMutes([], ['junk', ['', 'x'], [5, 'y']], [], portLabel), []));

    const existing = [['typec:port0', 'charging', 'Kept name']];
    check('an existing (id, family) entry wins and keeps its headline',
        same(migratedVerdictMutes(['0'], [], existing, portLabel),
            [['typec:port0', 'charging', 'Kept name']]));
    check('existing entries come first, in order',
        same(migratedVerdictMutes(['1'], [], existing, portLabel),
            [['typec:port0', 'charging', 'Kept name'], ['typec:port1', 'charging', 'P1']]));
    check('a duplicated port-mutes value yields one entry',
        migratedVerdictMutes(['3', '3'], [], [], portLabel).length === 1);

    const once = migratedVerdictMutes(['0', '2'], [['usb:1-2', 'Disk'], ['usb:1-3', '']],
        [['usb:7-1', 'data_rate', 'Hub']], portLabel);
    const twice = migratedVerdictMutes(['0', '2'], [['usb:1-2', 'Disk'], ['usb:1-3', '']],
        once, portLabel);
    check('the full union has every mute once', once.length === 5);
    check('running it on its own output gives the same list (idempotent)',
        same(once, twice));

    check('poisoned verdict-mutes entries are dropped',
        same(migratedVerdictMutes([], [], [['ok', 'charging', 'X'], ['bad'], 'junk'],
            portLabel), [['ok', 'charging', 'X']]));
    check('a non-array verdict-mutes is tolerated',
        same(migratedVerdictMutes(['0'], [], 'junk', portLabel),
            [['typec:port0', 'charging', 'P0']]));
}

// --- idMoves --------------------------------------------------------------------

print('# idMoves — the one rule for a reconnected event');
{
    const pairs = (from, to) => [...idMoves(from, to)];
    check('the two lists are paired up',
        same(pairs(['a', 'b'], ['c', 'd']), [['a', 'c'], ['b', 'd']]));
    check('a non-string id on either side is skipped',
        same(pairs([1, 'b', 'c'], ['x', null, 'd']), [['c', 'd']]));
    check('an empty id on either side is skipped',
        same(pairs(['', 'b', 'c'], ['x', '', 'd']), [['c', 'd']]));
    check('equal ids are no move', same(pairs(['a'], ['a']), []));
    check('the first move of an id wins', same(pairs(['a', 'a'], ['b', 'c']), [['a', 'b']]));
    check('a previous id without a partner is skipped',
        same(pairs(['a', 'b'], ['c']), [['a', 'c']]));
    check('non-arrays give an empty Map',
        idMoves(null, ['a']) instanceof Map && idMoves(null, ['a']).size === 0
        && idMoves(['a'], undefined).size === 0);
}

// --- withMovedVerdictMuteIds ----------------------------------------------------

print('# withMovedVerdictMuteIds — a reconnected dock keeps its mutes');
{
    const entries = [
        ['usb:3-1', 'data_rate', 'Dock NIC'],
        ['usb:3-2', 'data_rate', 'Dock disk'],
        ['typec:port0', 'charging', 'P0'],
    ];
    const moved = withMovedVerdictMuteIds(entries, ['usb:3-1', 'usb:3-2'], ['usb:5-1', 'usb:5-2']);
    check('each previous id is rewritten to the new id',
        same(moved, [
            ['usb:5-1', 'data_rate', 'Dock NIC'],
            ['usb:5-2', 'data_rate', 'Dock disk'],
            ['typec:port0', 'charging', 'P0'],
        ]));
    check('the input is not mutated', entries[0][0] === 'usb:3-1');

    const unchanged = withMovedVerdictMuteIds(entries, ['usb:9-9'], ['usb:8-8']);
    check('nothing moved gives an equal list', same(unchanged, entries));
    check('nothing moved still returns a copy', unchanged !== entries);
    check('equal previous and new ids move nothing',
        same(withMovedVerdictMuteIds(entries, ['usb:3-1'], ['usb:3-1']), entries));

    const collide = [
        ['usb:3-1', 'data_rate', 'Old name'],
        ['usb:5-1', 'data_rate', 'Existing name'],
    ];
    check('a collision keeps the existing (newId, family) entry',
        same(withMovedVerdictMuteIds(collide, ['usb:3-1'], ['usb:5-1']),
            [['usb:5-1', 'data_rate', 'Existing name']]));
    const otherFamily = [
        ['usb:3-1', 'data_rate', 'Old'],
        ['usb:5-1', 'charging', 'Other'],
    ];
    check('the same new id under another family is no collision',
        withMovedVerdictMuteIds(otherFamily, ['usb:3-1'], ['usb:5-1']).length === 2);
    check('a non-string new id moves nothing',
        same(withMovedVerdictMuteIds(entries, ['usb:3-1'], [undefined]), entries));
    check('non-array id lists move nothing',
        same(withMovedVerdictMuteIds(entries, null, null), entries));
}

// --- runVerdictMuteMigration -----------------------------------------------------

// A Gio.Settings stand-in that records every call. get_value returns a real
// GLib.Variant so deepUnpack() runs exactly as it does in the Shell.
function fakeSettings({migrated = false, portMutes = [], dataRateMutes = [],
    verdictMutes = [], writeOk = true} = {}) {
    const calls = [];
    const state = {migrated, verdictMutes};
    const types = {'data-rate-mutes': 'a(ss)', 'verdict-mutes': 'a(sss)'};
    return {
        calls,
        state,
        get_boolean(key) {
            calls.push(['get_boolean', key]);
            return key === 'verdict-mutes-migrated' ? state.migrated : false;
        },
        get_strv(key) {
            calls.push(['get_strv', key]);
            return key === 'port-mutes' ? portMutes.slice() : [];
        },
        get_value(key) {
            calls.push(['get_value', key]);
            const value = key === 'data-rate-mutes' ? dataRateMutes : state.verdictMutes;
            return new GLib.Variant(types[key], value);
        },
        set_value(key, variant) {
            calls.push(['set_value', key]);
            if (!writeOk) return false;
            if (key === 'verdict-mutes') state.verdictMutes = variant.deepUnpack();
            return true;
        },
        set_boolean(key, value) {
            calls.push(['set_boolean', key]);
            if (key === 'verdict-mutes-migrated') state.migrated = value;
            return true;
        },
        set_strv(key) {
            calls.push(['set_strv', key]);
            return true;
        },
    };
}

const toVariant = list => new GLib.Variant('a(sss)', list);
const setterCalls = s => s.calls.filter(([m]) => m.startsWith('set_'));
const touchesOldKeys = s => setterCalls(s).some(([, key]) =>
    key === 'port-mutes' || key === 'data-rate-mutes');

print('# runVerdictMuteMigration — the caller steps of spec 9.2');
{
    const done = fakeSettings({migrated: true, portMutes: ['0']});
    check("flag already true returns 'skipped'",
        runVerdictMuteMigration(done, toVariant, portLabel) === 'skipped');
    check('flag already true writes nothing', setterCalls(done).length === 0);
    check('flag already true reads no old key',
        !done.calls.some(([, key]) => key === 'port-mutes' || key === 'data-rate-mutes'));

    const failing = fakeSettings({portMutes: ['0'], writeOk: false});
    check("a failed write returns 'write-failed'",
        runVerdictMuteMigration(failing, toVariant, portLabel) === 'write-failed');
    check('a failed write leaves the flag false', failing.state.migrated === false);
    check('a failed write never sets the flag',
        !failing.calls.some(([m, key]) => m === 'set_boolean'
            && key === 'verdict-mutes-migrated'));

    const ok = fakeSettings({
        portMutes: ['0', 'junk'],
        dataRateMutes: [['usb:1-2', 'Disk']],
        verdictMutes: [['usb:7-1', 'data_rate', 'Hub']],
    });
    check("a successful write returns 'migrated'",
        runVerdictMuteMigration(ok, toVariant, portLabel) === 'migrated');
    check('a successful write sets the flag', ok.state.migrated === true);
    check('verdict-mutes holds the union',
        same(ok.state.verdictMutes, [
            ['usb:7-1', 'data_rate', 'Hub'],
            ['typec:port0', 'charging', 'P0'],
            ['usb:1-2', 'data_rate', 'Disk'],
        ]));
    const order = ok.calls.map(([m, key]) => `${m}:${key}`);
    check('the flag is set after the verdict-mutes write',
        order.indexOf('set_value:verdict-mutes')
            < order.indexOf('set_boolean:verdict-mutes-migrated'));
    check('port-mutes is read with get_strv', order.includes('get_strv:port-mutes'));
    check('data-rate-mutes is read with get_value', order.includes('get_value:data-rate-mutes'));

    check('the runner never writes port-mutes or data-rate-mutes',
        !touchesOldKeys(done) && !touchesOldKeys(failing) && !touchesOldKeys(ok));
    check('the runner never calls set_strv',
        ![done, failing, ok].some(s => s.calls.some(([m]) => m === 'set_strv')));

    check("a second run after success returns 'skipped'",
        runVerdictMuteMigration(ok, toVariant, portLabel) === 'skipped');

    const retry = fakeSettings({portMutes: ['4'], writeOk: false});
    runVerdictMuteMigration(retry, toVariant, portLabel);
    check('a retry after a failed write runs the migration again',
        retry.calls.filter(([m]) => m === 'set_value').length === 1
        && runVerdictMuteMigration(retry, toVariant, portLabel) === 'write-failed'
        && retry.calls.filter(([m]) => m === 'set_value').length === 2);
}

// --- Summary ----------------------------------------------------------------
print('');
if (failures === 0)
    print('ALL TESTS PASSED');
else
    print(`${failures} ASSERTION(S) FAILED`);

System.exit(failures === 0 ? 0 : 1);
