// SPDX-License-Identifier: GPL-3.0-or-later
// tests/renumber-coalescer.test.js
//
// Unit tests of src/renumber-coalescer.js, the hold-and-pair state machine
// for renumbered display and Thunderbolt entries (KIND-02, D-15 to D-17).
// The clock is a fake: schedule() records each timer, fire() runs the ones
// still pending, so no GLib main loop is involved.
//
// Runtime — plain GJS, NOT node:test (see tests/forward-compat.test.js for
// why). renumber-coalescer.js imports nothing, so it loads under bare gjs.
//
// Run from the repo root:
//     gjs -m tests/renumber-coalescer.test.js
// Exit status is non-zero if any assertion fails.

import System from 'system';

import {RenumberCoalescer} from '../usbee@bitcreed.us/src/renumber-coalescer.js';

let failures = 0;
function check(name, cond) {
    if (cond) {
        print(`  ok   - ${name}`);
    } else {
        failures++;
        print(`  FAIL - ${name}`);
    }
}

const HOLD = 1234;

// A coalescer wired to a fake clock and recording callbacks.
function make() {
    const timers = [];
    const toasts = [];
    const moves = [];
    const coalescer = new RenumberCoalescer({
        holdMs: HOLD,
        schedule(ms, fn) {
            const t = {ms, fn, cancelled: false, fired: false};
            timers.push(t);
            return () => { t.cancelled = true; };
        },
        onToast(kind, pairs, info) { toasts.push([kind, pairs, info]); },
        onMove(from, to) { moves.push([from, to]); },
    });
    const live = () => timers.filter(t => !t.cancelled && !t.fired);
    const fire = () => {
        for (const t of live()) {
            t.fired = true;
            t.fn();
        }
    };
    return {coalescer, timers, toasts, moves, live, fire};
}

function event(rootId, headline = 'DELL U2720Q') {
    return {rootId, pairs: [[rootId, headline]], info: {category: 'display', deviceClass: null}};
}

print('# a null key toasts at once and schedules nothing');
{
    const t = make();
    const e = event('drm:card1-DP-1');
    t.coalescer.offer('removed', null, e);
    check('one toast', t.toasts.length === 1 && t.toasts[0][0] === 'removed');
    check('same pairs and info objects',
        t.toasts[0][1] === e.pairs && t.toasts[0][2] === e.info);
    check('no timer', t.timers.length === 0);
    t.coalescer.offer('added', undefined, event('drm:card1-DP-2'));
    check('an undefined key toasts at once too', t.toasts.length === 2 && t.timers.length === 0);
}

print('# removed then added with one key: no toast, one move');
{
    const t = make();
    t.coalescer.offer('removed', 'k', event('drm:card1-DP-1'));
    check('the removed is held for holdMs',
        t.timers.length === 1 && t.timers[0].ms === HOLD && t.toasts.length === 0);
    t.coalescer.offer('added', 'k', event('drm:card1-DP-3'));
    check('zero toasts', t.toasts.length === 0);
    check('onMove(removedId, addedId) once',
        t.moves.length === 1 && t.moves[0][0] === 'drm:card1-DP-1'
        && t.moves[0][1] === 'drm:card1-DP-3');
    check('the held timer was cancelled and none started', t.live().length === 0
        && t.timers.length === 1);
    t.fire();
    check('nothing toasts afterwards', t.toasts.length === 0);
}

print('# added then removed: the same move direction, removed id first');
{
    const t = make();
    t.coalescer.offer('added', 'k', event('tb:0-501'));
    t.coalescer.offer('removed', 'k', event('tb:0-301'));
    check('zero toasts', t.toasts.length === 0);
    check('onMove(removedId, addedId)',
        t.moves.length === 1 && t.moves[0][0] === 'tb:0-301' && t.moves[0][1] === 'tb:0-501');
    check('no live timer', t.live().length === 0);
}

print('# a pair with equal ids moves nothing and toasts nothing');
{
    const t = make();
    t.coalescer.offer('removed', 'k', event('drm:card1-DP-1'));
    t.coalescer.offer('added', 'k', event('drm:card1-DP-1'));
    check('no move', t.moves.length === 0);
    check('no toast', t.toasts.length === 0);
    check('no live timer', t.live().length === 0);
}

print('# a held removed toasts unchanged only when the clock fires');
{
    const t = make();
    const e = event('drm:card1-DP-1');
    t.coalescer.offer('removed', 'k', e);
    check('nothing before the timer', t.toasts.length === 0);
    check('scheduled for holdMs', t.timers[0].ms === HOLD);
    t.fire();
    check('one toast', t.toasts.length === 1);
    check('kind, pairs and info are the offered ones',
        t.toasts[0][0] === 'removed' && t.toasts[0][1] === e.pairs && t.toasts[0][2] === e.info);
    check('no move', t.moves.length === 0);
}

print('# two keys are independent');
{
    const t = make();
    t.coalescer.offer('removed', 'a', event('drm:card1-DP-1', 'A'));
    t.coalescer.offer('added', 'b', event('drm:card1-DP-3', 'B'));
    check('both held, no move', t.live().length === 2 && t.moves.length === 0
        && t.toasts.length === 0);
    t.fire();
    check('both toast on expiry', t.toasts.length === 2
        && t.toasts.map(x => x[0]).sort().join() === 'added,removed');
}

print('# two removed events under one key give two toasts');
{
    const t = make();
    const first = event('drm:card1-DP-1');
    const second = event('drm:card1-DP-2');
    t.coalescer.offer('removed', 'k', first);
    t.coalescer.offer('removed', 'k', second);
    check('both are held, nothing toasts yet',
        t.toasts.length === 0 && t.live().length === 2);
    t.fire();
    check('each toasts on its own expiry, oldest first',
        t.toasts.length === 2 && t.toasts[0][1] === first.pairs
        && t.toasts[1][1] === second.pairs);
    check('no move', t.moves.length === 0);
}

print('# two identical monitors renumbered together: zero toasts, two moves (WR-01)');
{
    const t = make();
    t.coalescer.offer('removed', 'k', event('drm:card1-DP-1'));
    t.coalescer.offer('removed', 'k', event('drm:card1-DP-2'));
    t.coalescer.offer('added', 'k', event('drm:card1-DP-5'));
    t.coalescer.offer('added', 'k', event('drm:card1-DP-6'));
    check('zero toasts', t.toasts.length === 0);
    check('two moves, each added paired with the oldest held removed',
        JSON.stringify(t.moves) === JSON.stringify([
            ['drm:card1-DP-1', 'drm:card1-DP-5'], ['drm:card1-DP-2', 'drm:card1-DP-6']]));
    check('no live timer', t.live().length === 0);
    t.fire();
    check('nothing toasts afterwards', t.toasts.length === 0);
}

print('# a paired record leaves the other held one alone; that one expires on its own');
{
    const t = make();
    const lone = event('drm:card1-DP-2');
    t.coalescer.offer('removed', 'k', event('drm:card1-DP-1'));
    t.coalescer.offer('removed', 'k', lone);
    t.coalescer.offer('added', 'k', event('drm:card1-DP-5'));
    check('one move, one held removed left',
        t.moves.length === 1 && t.live().length === 1 && t.toasts.length === 0);
    t.fire();
    check('the unpaired removed toasts once',
        t.toasts.length === 1 && t.toasts[0][1] === lone.pairs);
    t.coalescer.offer('added', 'k', event('drm:card1-DP-6'));
    check('a later added is held anew, not paired with the expired one',
        t.moves.length === 1 && t.live().length === 1);
}

print('# clear() cancels every timer and toasts nothing');
{
    const t = make();
    t.coalescer.offer('removed', 'a', event('drm:card1-DP-1'));
    t.coalescer.offer('added', 'b', event('drm:card1-DP-3'));
    t.coalescer.clear();
    check('every timer cancelled', t.timers.every(x => x.cancelled));
    t.fire();
    check('no toast', t.toasts.length === 0);
    t.coalescer.offer('added', 'a', event('drm:card1-DP-5'));
    check('a counterpart after clear() is held anew, not paired',
        t.moves.length === 0 && t.live().length === 1);
}

print('# a fired timer drops its record, so a late counterpart is held anew');
{
    const t = make();
    t.coalescer.offer('removed', 'k', event('drm:card1-DP-1'));
    t.fire();
    check('the removed toasted on expiry', t.toasts.length === 1);
    t.coalescer.offer('added', 'k', event('drm:card1-DP-3'));
    check('the late added is held, not paired',
        t.moves.length === 0 && t.live().length === 1 && t.toasts.length === 1);
    t.fire();
    check('and toasts on its own expiry',
        t.toasts.length === 2 && t.toasts[1][0] === 'added');
}

// --- Summary ----------------------------------------------------------------
print('');
if (failures === 0)
    print('ALL TESTS PASSED');
else
    print(`${failures} ASSERTION(S) FAILED`);

System.exit(failures === 0 ? 0 : 1);
