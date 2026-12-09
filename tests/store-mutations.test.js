// SPDX-License-Identifier: GPL-3.0-or-later
// tests/store-mutations.test.js
//
// Unit tests for src/store-mutations.js, the pure list operations behind
// DeviceStore.applyVerdict, moveIds and replaceDevice. device-store.js itself
// imports gnome-shell's extension resource and cannot load here; a
// structural section checks that its three methods delegate to these.
//
// Runtime — plain GJS, NOT node:test.
//
// Run from the repo root:
//     gjs -m tests/store-mutations.test.js
// Exit status is non-zero if any assertion fails.

import System from 'system';
import GLib from 'gi://GLib';

import {applyVerdictTo, moveIdsIn, replaceDeviceIn}
    from '../usbee@bitcreed.us/src/store-mutations.js';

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

function makeDevices() {
    return [
        {id: 'usb:1', category: 'usb_device', status: 'connected', headline: 'Disk',
            subtitle: '', icon: '', sections: {
                identity: {device_class: 'storage'},
                verdicts: [
                    {family: 'data_rate', code: 'below_capability', severity: 'notice'},
                    {family: 'hub_power', code: 'within_budget', severity: 'info'},
                ],
            }},
        {id: 'typec:port0', category: 'typec_port', status: 'charging', headline: 'Port 0',
            subtitle: '', icon: '', sections: {typec: {port_number: 0}}},
    ];
}

print('# applyVerdictTo — raised and updated replace the family');
{
    const devices = makeDevices();
    const before = devices[0];
    const beforeSections = before.sections;
    const beforeVerdicts = before.sections.verdicts;
    const v = {family: 'data_rate', code: 'degraded', severity: 'warning'};

    const out = applyVerdictTo(devices, 'usb:1', 'data_rate', 'updated', v);
    check('returns a new list', Array.isArray(out) && out !== devices);
    check('the family verdict is replaced',
        out[0].sections.verdicts.filter(x => x.family === 'data_rate').length === 1
        && out[0].sections.verdicts.find(x => x.family === 'data_rate').code === 'degraded');
    check('the family keeps its position', out[0].sections.verdicts[0] === v);
    check('other families are kept',
        out[0].sections.verdicts.some(x => x.family === 'hub_power'));
    check('the changed device is a new object', out[0] !== before);
    check('its sections is a new object', out[0].sections !== beforeSections);
    check('the old device is untouched',
        before.sections === beforeSections && beforeSections.verdicts === beforeVerdicts
        && beforeVerdicts[0].code === 'below_capability' && beforeVerdicts.length === 2);
    check('untouched devices keep their identity', out[1] === devices[1]);
    check('other sections are carried', out[0].sections.identity === beforeSections.identity);

    const raised = applyVerdictTo(devices, 'typec:port0', 'charging', 'raised',
        {family: 'charging', code: 'cable_limit', severity: 'warning'});
    check('raised on an entry without verdicts adds the list',
        raised[1].sections.verdicts.length === 1
        && raised[1].sections.verdicts[0].family === 'charging');

    const noFamily = applyVerdictTo(devices, 'typec:port0', 'charging', 'raised',
        {code: 'x', severity: 'warning'});
    check('a verdict without its family key is stored with it',
        noFamily[1].sections.verdicts[0].family === 'charging');
}

print('# applyVerdictTo — cleared removes the family');
{
    const devices = makeDevices();
    const out = applyVerdictTo(devices, 'usb:1', 'data_rate', 'cleared',
        {family: 'data_rate', code: 'below_capability', severity: 'notice'});
    check('the family is gone',
        !out[0].sections.verdicts.some(x => x.family === 'data_rate'));
    check('the rest stays', out[0].sections.verdicts.length === 1);

    const out2 = applyVerdictTo(out, 'usb:1', 'hub_power', 'cleared', {});
    check('clearing the last verdict drops the verdicts key',
        !('verdicts' in out2[0].sections));
    check('clearing a family that is not there is no change',
        applyVerdictTo(out2, 'usb:1', 'hub_power', 'cleared', {}) === null);
}

print('# applyVerdictTo — no-ops');
{
    const devices = makeDevices();
    const v = {family: 'data_rate', code: 'degraded', severity: 'warning'};
    check('an unknown id is a silent no-op',
        applyVerdictTo(devices, 'usb:9-9', 'data_rate', 'raised', v) === null);
    check("change 'unknown' is ignored",
        applyVerdictTo(devices, 'usb:1', 'data_rate', 'unknown', v) === null);
    check('an unrecognised change token is ignored',
        applyVerdictTo(devices, 'usb:1', 'data_rate', 'exploded', v) === null);
    check('a non-object verdict on raised is ignored',
        applyVerdictTo(devices, 'usb:1', 'data_rate', 'raised', null) === null);
    check('the input list is untouched',
        devices[0].sections.verdicts[0].code === 'below_capability');
}

print('# moveIdsIn');
{
    const devices = makeDevices();
    const out = moveIdsIn(devices, ['usb:1', 'typec:port0'], ['usb:7', 'typec:port0']);
    check('a differing pair renames the entry', out?.[0].id === 'usb:7');
    check('the renamed entry is a new object', out[0] !== devices[0]);
    check('an equal pair is left alone', out[1] === devices[1]);
    check('the old list is untouched', devices[0].id === 'usb:1');
    check('the other fields move with it', out[0].headline === 'Disk'
        && out[0].sections.verdicts.length === 2);

    check('an existing target id blocks the rename',
        moveIdsIn(devices, ['usb:1'], ['typec:port0']) === null);
    check('non-string values are skipped',
        moveIdsIn(devices, [null, 7], ['usb:2', 'usb:3']) === null);
    check('an unknown previous id moves nothing',
        moveIdsIn(devices, ['usb:5'], ['usb:6']) === null);
    check('a non-array previous_ids moves nothing',
        moveIdsIn(devices, undefined, ['usb:6']) === null);
}

print('# moveIdsIn — chains and swaps land whole (WR-05)');
{
    const dev = id => ({id, category: 'usb_device', status: 'connected',
        headline: id, subtitle: '', icon: '', sections: {}});
    const ids = list => list?.map(d => d.id).join(',');

    const chain = [dev('A'), dev('B')];
    check('a chain A→B, B→C ends as B, C',
        ids(moveIdsIn(chain, ['A', 'B'], ['B', 'C'])) === 'B,C');
    check('the chain in the other order ends the same',
        ids(moveIdsIn(chain, ['B', 'A'], ['C', 'B'])) === 'B,C');
    const moved = moveIdsIn(chain, ['A', 'B'], ['B', 'C']);
    check('a moved entry keeps its other fields', moved?.[0].headline === 'A');

    check('a swap A↔B renames both',
        ids(moveIdsIn([dev('A'), dev('B')], ['A', 'B'], ['B', 'A'])) === 'B,A');

    // A→X is blocked by X, which is not moving, so A keeps its id, and that
    // in turn blocks D→A.
    check('a blocked move cascades: nothing lands on a kept id',
        moveIdsIn([dev('A'), dev('D'), dev('X')], ['A', 'D'], ['X', 'A']) === null);
    check('two moves onto one id: the first wins',
        ids(moveIdsIn([dev('A'), dev('B')], ['A', 'B'], ['Z', 'Z'])) === 'Z,B');
    check('a repeated previous id: the first move wins',
        ids(moveIdsIn([dev('A')], ['A', 'A'], ['B', 'C'])) === 'B');
    check('the result never holds a duplicate id', (() => {
        const out = moveIdsIn([dev('A'), dev('B'), dev('C')],
            ['A', 'B', 'C'], ['B', 'C', 'A']) ?? [];
        return new Set(out.map(d => d.id)).size === out.length && ids(out) === 'B,C,A';
    })());
}

print('# replaceDeviceIn');
{
    const devices = makeDevices();
    const out = replaceDeviceIn(devices, ['usb:1', 'usb_device', 'connected',
        'Disk (fresh)', '', '', {link: {speed_mbps: 5000}}]);
    check('the entry is replaced', out?.[0].headline === 'Disk (fresh)');
    check('sections are unpacked through the boundary',
        out[0].sections.link.speed_mbps === 5000);
    check('the replaced verdicts went with the old entry',
        !('verdicts' in out[0].sections));
    check('others keep their identity', out[1] === devices[1]);
    check('an id that is not stored does nothing',
        replaceDeviceIn(devices, ['usb:9', 'usb_device', 'connected', '', '', '', {}]) === null);
}

print('# DeviceStore delegates to store-mutations.js');
{
    const src = readSource('usbee@bitcreed.us/src/device-store.js');
    check('device-store.js source is readable', src.length > 0);
    check('imports the three helpers',
        /import\s*\{[^}]*applyVerdictTo[^}]*moveIdsIn[^}]*replaceDeviceIn[^}]*\}\s*from\s*'\.\/store-mutations\.js'/
            .test(src));
    check('applyVerdict delegates', src.includes('applyVerdictTo(this._devices, id, family, change, verdict)'));
    check('moveIds delegates', src.includes('moveIdsIn(this._devices, previousIds, ids)'));
    check('replaceDevice delegates', src.includes('replaceDeviceIn(this._devices, raw)'));
    check("emits 'changed' only for a non-null result",
        /_commit\(next\)\s*\{\s*if \(next === null\) return;/.test(src));
}

// --- Summary ----------------------------------------------------------------
print('');
if (failures === 0)
    print('ALL TESTS PASSED');
else
    print(`${failures} ASSERTION(S) FAILED`);

System.exit(failures === 0 ? 0 : 1);
