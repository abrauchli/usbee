// SPDX-License-Identifier: GPL-3.0-or-later
// tests/stylesheet.test.js
//
// The light and dark stylesheet variants. stylesheet.css dims text and tints
// chips with white overlays, which vanish on a light popover, so every one of
// them needs a dark twin in stylesheet-light.css, and that file must not take
// the warning colors down with it. A stylesheet that is not in the zip fixes
// nothing, so the pack commands are checked too.
//
// Runtime — plain GJS, NOT node:test (see tests/forward-compat.test.js for
// why).
//
// Run from the repo root:
//     gjs -m tests/stylesheet.test.js
// Exit status is non-zero if any assertion fails.

import System from 'system';
import GLib from 'gi://GLib';

let failures = 0;
function check(name, cond) {
    if (cond) {
        print(`  ok   - ${name}`);
    } else {
        failures++;
        print(`  FAIL - ${name}`);
    }
}

// '' for a missing file, so its absence fails as an assertion.
function readSource(relPath) {
    try {
        const [ok, raw] = GLib.file_get_contents(
            GLib.build_filenamev([GLib.get_current_dir(), relPath]));
        return ok ? new TextDecoder().decode(raw) : '';
    } catch (_e) {
        return '';
    }
}

// Every declaration in source order: {selector, property, value}. Enough for
// these flat files; comments and the @import statement are gone before.
function declarations(css) {
    const out = [];
    for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        for (const line of body.split(';')) {
            const at = line.indexOf(':');
            if (at > 0) {
                out.push({
                    selector: selector.trim(),
                    property: line.slice(0, at).trim(),
                    value: line.slice(at + 1).trim(),
                });
            }
        }
    }
    return out;
}

const EXT = 'usbee@bitcreed.us';
const IMPORT = '@import url("stylesheet.css");';
const strip = css => css.replace(/\/\*[\s\S]*?\*\//g, '').trim();
const baseCss = strip(readSource(`${EXT}/stylesheet.css`));
const darkCss = strip(readSource(`${EXT}/stylesheet-dark.css`));
const lightCss = strip(readSource(`${EXT}/stylesheet-light.css`));
const base = declarations(baseCss);
const light = declarations(lightCss.replace(IMPORT, ''));

const WHITE_OVERLAY = /^rgba\(\s*255\s*,\s*255\s*,\s*255\s*,/;
const isWhite = value => WHITE_OVERLAY.test(value) || /^(#fff(fff)?|white)$/i.test(value);

// --- WCAG contrast ----------------------------------------------------------

// The Shell's own light popover background.
const LIGHT_POPOVER = [0xfa, 0xfa, 0xfb];

function luminance(rgb) {
    const [r, g, b] = rgb.map(c => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
}

// An rgba() value blended over an opaque background, or null.
function blend(value, background) {
    const m = /^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)$/.exec(value);
    if (m === null)
        return null;
    const alpha = Number(m[4]);
    return background.map((c, i) => alpha * Number(m[i + 1]) + (1 - alpha) * c);
}

// --- Tests ------------------------------------------------------------------

print('# both variants load the shared stylesheet');
check('stylesheet-dark.css is the import and nothing else', darkCss === IMPORT);
check('stylesheet-light.css starts with the import', lightCss.startsWith(IMPORT));

print('# every white overlay has a dark twin in the light variant');
{
    const overlays = base.filter(d => WHITE_OVERLAY.test(d.value));
    check('stylesheet.css has white overlays (the premise)', overlays.length > 0);
    check('they are all color or background-color', overlays.every(d =>
        ['color', 'background-color'].includes(d.property)));
    for (const {selector, property} of overlays) {
        const twin = light.filter(d => d.selector === selector && d.property === property);
        check(`${selector} { ${property} }`, twin.length > 0
            && !isWhite(twin.at(-1).value));
        if (property === 'color') {
            const rgb = blend(twin.at(-1)?.value ?? '', LIGHT_POPOVER);
            check(`${selector} reads at 4.5:1 or better`,
                rgb !== null && contrast(rgb, LIGHT_POPOVER) >= 4.5);
        }
    }
}

print('# the warning colors still win the cascade');
{
    // One class each, like the overrides, so only the source order decides.
    const warnings = ['.usbee-detail-warning', '.usbee-link-below-capability',
        '.usbee-link-degraded'];
    const lastOverride = light.findLastIndex(d => !warnings.includes(d.selector));
    for (const selector of warnings) {
        const original = base.findLast(d => d.selector === selector && d.property === 'color');
        const at = light.findLastIndex(d => d.selector === selector && d.property === 'color');
        check(`${selector} is restated with its color`,
            original !== undefined && light[at]?.value === original.value);
        check(`${selector} comes after the last override`,
            lastOverride >= 0 && at > lastOverride);
    }
}

print('# every pack command ships both variants');
{
    // The options of the `gnome-extensions pack` command in a file, sorted.
    const packOptions = relPath => {
        const text = readSource(relPath).replace(/\s*\\\n\s*/g, ' ');
        const m = /gnome-extensions pack usbee@bitcreed\.us (--[^\n]*)/.exec(text);
        return m === null ? [] : m[1].trim().split(/\s+/).sort();
    };
    const release = packOptions('.github/workflows/release.yml');
    for (const file of ['.github/workflows/release.yml', 'AGENTS.md', 'README.md']) {
        const options = packOptions(file);
        for (const variant of ['stylesheet-dark.css', 'stylesheet-light.css']) {
            check(`${file} packs ${variant}`,
                options.includes(`--extra-source=${variant}`));
        }
        check(`${file} has the options of the release workflow`,
            options.length > 0 && options.join(' ') === release.join(' '));
    }
}

// --- Summary ----------------------------------------------------------------
print('');
if (failures === 0)
    print('ALL TESTS PASSED');
else
    print(`${failures} ASSERTION(S) FAILED`);

System.exit(failures === 0 ? 0 : 1);
