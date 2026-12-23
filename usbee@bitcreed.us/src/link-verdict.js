// SPDX-License-Identifier: GPL-3.0-or-later
// src/link-verdict.js
//
// Everything the popover and the tile need to say about a device's data
// rate, its hub occupancy and power budget, its billboard alt mode, its
// hardware-database name and its place in the USB tree. Structured in,
// structured out: NO user-visible strings are produced here; src/popover.js
// and src/verdict-text.js turn these tokens into translated prose.
//
// The only imports are src/wire-unpack.js and src/rate-ignores.js, which
// themselves import nothing. That keeps this module loadable under bare gjs,
// so CI unit-tests every decision here, including every "say nothing" case
// (tests/link-verdict.test.js).
//
// Wire contract: ../usbeehive/.planning/specs/DBUS-V6-CONSUMER-SPEC.md and
// DBUS-V6-DESIGN-SPEC.md. Every function takes an unpacked store entry (the
// six core strings plus `sections`) and reads typed keys by name: numbers
// are checked with `typeof value === 'number'`, flags with `=== true`, and
// an absent key stays unknown. Nothing here defaults a wire value to 0,
// false or '' (consumer spec section 2 item 11).
//
// THE RULE THAT MATTERS (BOS spec section 6, design spec 7.1): a warning
// comes from the daemon's own verdict severity and from nothing else. USBee
// never derives one from `link.capable_speed_mbps > link.speed_mbps`: on the
// daemon's reference machine that comparison fires on every BOS-bearing
// device, each working exactly as its vendor intends. `below_capability` is
// informational; `link.bos_suppressed` means capability is UNKNOWN, never
// "USB 2 only" (BOS spec section 5.2).
//
// THE OTHER RULE: USBee states facts, never remedies. The daemon sees the
// whole path (hubs, companion ports, host and cable ceilings) and names who
// limits a link through the verdict's `culprit` and its facts
// (`limiting_hub_id`, `companion_missing`). USBee renders that finding; it
// never infers a culprit of its own from the kernel's companion-port link
// (`topology.peer_port_id`), which firmware gets wrong in the field and
// which is not a fact about any receptacle.

import {isDataRateIgnored, rateIgnoreKey} from './rate-ignores.js';
import {verdictOf} from './wire-unpack.js';

// data_rate codes this build understands (design spec table 4.7). Design
// spec section 3 rule 8 lets the daemon add codes without an interface bump,
// so anything else collapses to null and renders neutrally.
const KNOWN_VERDICTS = new Set(['at_capability', 'below_capability', 'degraded']);

/**
 * A section of a store entry, when the daemon published it as a dictionary.
 *
 * @param {?object} device  Unpacked store entry.
 * @param {string} name  Section name, like 'link'.
 * @returns {object|undefined}
 */
function sectionOf(device, name) {
    const section = device?.sections?.[name];
    if (section === null || typeof section !== 'object' || Array.isArray(section))
        return undefined;
    return section;
}

/**
 * A finite number, or null. Keeps absent (and any mistyped value) apart
 * from a real 0.
 *
 * @param {*} value
 * @returns {?number}
 */
function numberOrNull(value) {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * A string, or null.
 *
 * @param {*} value
 * @returns {?string}
 */
function stringOrNull(value) {
    return typeof value === 'string' ? value : null;
}

/**
 * The facts dictionary of a verdict, or an empty object.
 *
 * @param {?object} verdict
 * @returns {object}
 */
function factsOf(verdict) {
    const facts = verdict?.facts;
    if (facts === null || typeof facts !== 'object' || Array.isArray(facts))
        return {};
    return facts;
}

/**
 * Is this device physically built into the machine, soldered down or
 * otherwise not removable by the user?
 *
 * The daemon answers this directly and USBee does not infer it.
 * `identity.mount` comes from the kernel's sysfs `removable` attribute, as
 * the token `fixed` or `removable` (design spec table 4.23). An ABSENT mount
 * means "the kernel did not say", which is emphatically not "built in":
 * treating absence as built-in would hide arbitrary hotplugged devices on
 * any machine whose sysfs is quiet. Only a positive `fixed` counts, matched
 * exactly.
 *
 * Type-C port entries carry no mount, so this is always false for them, and
 * the `hide-builtin-devices` filter composes cleanly with `hide-empty-ports`
 * (which targets exactly those port rows) instead of overlapping it.
 *
 * @param {object} device  Unpacked store entry.
 * @returns {boolean}  True only when the daemon positively reported `fixed`.
 */
export function isBuiltInDevice(device) {
    return sectionOf(device, 'identity')?.mount === 'fixed';
}

/**
 * Format a link rate for display. The daemon publishes raw Mbit/s; USBee
 * owns the human form (CONTEXT D-2.0-04).
 *
 * Trailing ".0" is trimmed, so 5000 renders "5 Gb/s" rather than
 * "5.0 Gb/s". Zero, negative and non-finite inputs render as '': the caller
 * then renders no row rather than "0 Mb/s".
 *
 * @param {number} mbps
 * @returns {string}  '' when there is nothing to say.
 */
export function formatRate(mbps) {
    if (!Number.isFinite(mbps) || mbps <= 0) return '';
    if (mbps < 1000) return `${mbps} Mb/s`;
    const gbps = mbps / 1000;
    const text = mbps >= 10000
        ? `${Math.round(gbps)}`
        : `${gbps.toFixed(1)}`.replace(/\.0$/, '');
    return `${text} Gb/s`;
}

/**
 * Format a link-capability ceiling as USB-IF's rate brand.
 *
 * The bucket edges mirror `link_speed_tier()` in the daemon (usbeehive
 * src/usb.rs) so the tile and the daemon can never disagree about which
 * tier a given Mbit/s figure belongs to. Two edges diverge from the daemon,
 * deliberately:
 *   - the 80 Gbps tier is AHEAD of the daemon, which tops out at its Usb4
 *     bucket (>= 40000). USB4 v2 hardware will report 80000 and must brand
 *     as itself rather than collapse to 40Gbps (WIRE-04: never blank, never
 *     wrong-by-rounding-down more than a tier).
 *   - the low-speed edge here is >= 1, where the daemon uses >= 2. Nothing
 *     in [1, 2) is a real USB rate under either rule, so both resolve the
 *     same brand and the difference is unobservable on real hardware.
 *
 * The typography is closed-up (`5Gbps`, not `5 Gb/s`). That is USB-IF brand
 * form and it is intentionally DIFFERENT from `formatRate()`'s measured form
 * above: the tile title carries a brand (what the hardware IS), the tile
 * subtitle carries a measurement (what it is DOING). Keeping the two forms
 * visibly distinct is what lets the two lines sit together without reading
 * as a contradiction.
 *
 * Anything below 1, and any non-number, returns '': the same "nothing to
 * say" convention `formatRate()` sets.
 *
 * @param {number} mbps  A capability ceiling in Mbit/s.
 * @returns {string}  '' when there is no brand to name.
 */
export function formatCapabilityBrand(mbps) {
    if (!Number.isFinite(mbps)) return '';
    if (mbps >= 80000) return '80Gbps';
    if (mbps >= 40000) return '40Gbps';
    if (mbps >= 20000) return '20Gbps';
    if (mbps >= 10000) return '10Gbps';
    if (mbps >= 5000)  return '5Gbps';
    if (mbps >= 480)   return '480Mbps';
    if (mbps >= 12)    return '12Mbps';
    if (mbps >= 1)     return '1.5Mbps';
    return '';
}

// The data_rate code → style-class table (quick task 260917-i43). It
// supplies the SUFFIX only; the recognised-set gate is KNOWN_VERDICTS, so a
// code this build does not understand collapses to '' here by exactly the
// rule it collapses to null in deriveLinkInfo(). The two cannot drift.
//
// The keys are design spec table 4.7 tokens; the suffixes are the ones
// v2.11.0 shipped, so stylesheet.css is unchanged for them (consumer spec
// section 2 item 8).
//
// One table, one prefix. at_capability is deliberately absent: nominal
// renders in the default text color, and only the states that call for a
// look are colored (261209-l9i). The orange for below_capability is
// informational, not a fault (decision 260910-n10).
const VERDICT_STYLE_SUFFIXES = new Map([
    ['below_capability', 'below-capability'],
    ['degraded',         'degraded'],
]);

/**
 * Translate the daemon's data_rate code into the St style class that colors
 * a speed label: orange below capability, red degraded, and '' for
 * at_capability and for everything else.
 *
 * This is a STRAIGHT TRANSLATION and derives no judgment of its own. It
 * never compares `link.capable_speed_mbps` with `link.speed_mbps`; that
 * comparison is forbidden by BOS spec section 6 and by the rule at the top
 * of this file.
 *
 * '' is a first-class outcome and the COMMON one: most entries carry no
 * data_rate verdict at all, having no BOS descriptor, and they must render
 * in the label's own neutral color rather than being assigned a verdict
 * nobody asserted. Anything unrecognised (a future code, an old CamelCase
 * name, an empty string, a non-string) lands here too, which is also what
 * keeps a hostile or buggy token away from the style engine: the token
 * SELECTS one of two literal class names and is never itself interpolated
 * into a class or a selector. Non-strings are handled by the Map lookup
 * rather than by coercion, so this cannot throw inside gnome-shell's own
 * process.
 *
 * The two returned strings are LOAD-BEARING: each is matched by a rule at
 * the end of `stylesheet.css`, where a typo on either side would be a silent
 * no-op rather than an error. tests/link-verdict.test.js pins the pairing
 * and the rules' source position.
 *
 * Returning a class for `below_capability` does NOT make it a fault:
 * `hasLinkIssue()` below still excludes it (decision 260910-n10). This is a
 * legibility change only.
 *
 * @param {?string} code  `deriveLinkInfo().verdict`, or the raw code.
 * @returns {string}  '' when there is nothing to say.
 */
export function verdictStyleClass(code) {
    if (!KNOWN_VERDICTS.has(code)) return '';
    const suffix = VERDICT_STYLE_SUFFIXES.get(code);
    return suffix ? `usbee-link-${suffix}` : '';
}

/**
 * The single answer to "what color is this rate caption", used by both
 * popover caption sites: the collapsed row's trailing rate and the Link
 * row's value (quick task 261209-l9k).
 *
 * The caption is uncolored ('') for a device the user ignores, whatever the
 * verdict says, and for a below_capability shortfall the device does not
 * need (isBandwidthInsensitive(), quick task 261209-l9l). A degraded link
 * stays red either way. Otherwise this is verdictStyleClass(link.verdict).
 * It is a straight selection among verdictStyleClass's literal class names
 * or '', so no wire value ever reaches a class name (threat T-l9k-06).
 *
 * @param {?object} link  deriveLinkInfo() result; null or undefined gives ''.
 * @param {boolean} ignored  isDataRateIgnored(device); only a literal true
 *   counts.
 * @returns {string}  '' when the caption takes no color.
 */
export function rateCaptionStyleClass(link, ignored) {
    if (ignored === true || isBandwidthInsensitive(link))
        return '';
    return verdictStyleClass(link?.verdict);
}

/**
 * Everything the Link block needs, as tokens, read from the `link` section
 * and the daemon's `data_rate` verdict.
 *
 * Absence is the common case and is never a problem to report: most entries
 * carry no BOS keys and no data_rate verdict, and 0.13.0 publishes no
 * `link.speed_mbps` for some HID devices.
 *
 * - `verdict` is the data_rate code when this build knows it, else null.
 * - `isWarning` is the verdict's own severity being `warning`; only
 *   `degraded` carries it today (design spec 7.2). An unknown code with
 *   severity `warning` still warns: the severity is the daemon's judgment.
 * - `culprit`, `limitingHubId` and `companionMissing` are the daemon's
 *   finding about who limits the link. USBee renders them; it never
 *   derives a culprit of its own.
 * - `bandwidthSensitive` is the optional `bandwidth_sensitive` fact, from a
 *   usbeehive revision newer than 0.13.0 (design spec 3 rule 9: a new facts
 *   key is an additive revision). It is false only for a literal boolean
 *   false, meaning the device's function has no use for the higher rate; an
 *   absent or non-boolean value reads as true (quick task 261209-l9l, D-01).
 *   The token is raw: isBandwidthInsensitive() gates it on the code.
 * - `dataRate` is the raw verdict, for src/verdict-text.js, which composes
 *   the culprit sentence from its code and facts.
 *
 * @param {object} device  Unpacked store entry.
 * @returns {{
 *   negotiatedMbps: ?number, rateText: string, usbVersion: ?string,
 *   verdict: ?string, severity: ?string, culprit: ?string,
 *   limitingHubId: ?string, companionMissing: boolean,
 *   bandwidthSensitive: boolean,
 *   capableMbps: ?number, capableText: string, capableGen: ?string,
 *   floorMbps: ?number, floorText: string, bosSuppressed: boolean,
 *   isWarning: boolean, showCapability: boolean, dataRate: ?object
 * }}
 */
export function deriveLinkInfo(device) {
    const link = sectionOf(device, 'link') ?? {};
    const dataRate = verdictOf(device, 'data_rate') ?? null;
    const facts = factsOf(dataRate);

    const code = dataRate?.code;
    const severity = stringOrNull(dataRate?.severity);
    const negotiatedMbps = numberOrNull(link.speed_mbps);
    const capableMbps = numberOrNull(link.capable_speed_mbps);
    const floorMbps = numberOrNull(link.functional_floor_mbps);

    const info = {
        negotiatedMbps,
        rateText:      negotiatedMbps === null ? '' : formatRate(negotiatedMbps),
        // Canonicalised `bcdUSB`. Rendered NOWHERE in the UI; kept on the
        // token because it is on the wire. "2.1" (from bcdUSB 2.10, which
        // only declares a BOS descriptor) names no real USB specification.
        usbVersion:    stringOrNull(link.usb_version),
        verdict:       KNOWN_VERDICTS.has(code) ? code : null,
        severity,
        culprit:       stringOrNull(dataRate?.culprit),
        limitingHubId: stringOrNull(facts.limiting_hub_id),
        companionMissing: facts.companion_missing === true,
        bandwidthSensitive: facts.bandwidth_sensitive !== false,
        capableMbps,
        capableText:   capableMbps === null ? '' : formatRate(capableMbps),
        capableGen:    stringOrNull(link.capable_gen),
        floorMbps,
        floorText:     floorMbps === null ? '' : formatRate(floorMbps),
        // BOS spec section 5.2: the kernel refuses to read this device's
        // BOS. Capability is UNKNOWN. Never a verdict, never a warning.
        bosSuppressed: link.bos_suppressed === true,
        isWarning:     severity === 'warning',
        showCapability: false,
        dataRate,
    };
    info.showCapability = deriveShowCapability(info);
    return info;
}

/**
 * Should the popover render a separate Capability row beside the Link row?
 *
 * The row states ONE thing: the speed this device's own BOS descriptor says
 * it can do. That is a fact about the silicon, defensible with no topology
 * knowledge whatsoever. It never adds a remedy ("could run faster on another
 * port"): the reference device is an RTL8153 capped by a USB 2.0 path
 * inside a monitor, where no port on the machine would help. Who limits the
 * link is the daemon's to say, through the data_rate culprit, and the
 * popover renders that separately.
 *
 * Suppression: a Capability row that repeats the Link row is noise, so it
 * renders only when capability EXCEEDS the negotiated rate.
 *   - no capability number → nothing to print;
 *   - negotiated rate known → it decides, and capability must be strictly
 *     greater;
 *   - negotiated rate unknown → fall back to the daemon's own code, both of
 *     whose "below" values mean capable > negotiated (BOS spec section 6).
 *     `at_capability` or an unrecognised code says nothing.
 *
 * @param {object} info  Partially-built deriveLinkInfo result.
 * @returns {boolean}
 */
function deriveShowCapability(info) {
    if (info.capableMbps === null || info.capableText === '') return false;
    if (info.negotiatedMbps !== null)
        return info.capableMbps > info.negotiatedMbps;
    return info.verdict === 'below_capability' || info.verdict === 'degraded';
}

/**
 * Hub occupancy and bus-power budget, from the typed `topology.hub_*` keys
 * (consumer spec section 6).
 *
 * Every figure is null when its key is absent, and absent is NOT the same as
 * zero: `topology.hub_ports_used` of 0 means "this hub has ports and none
 * are occupied", while an absent key means no port object was readable.
 * `topology.hub_power_budget_ma` is absent for self-powered hubs.
 *
 * `overBudget` is exactly the daemon's `hub_power` verdict code being
 * `over_budget`. USBee does not compare the two figures itself: the daemon
 * owns that judgment (design spec 7.2), and its verdict is a `notice`, since
 * the draw is declared, never measured.
 *
 * @param {object} device  Unpacked store entry.
 * @returns {{portsUsed: ?number, portsTotal: ?number, budgetMa: ?number,
 *            committedMa: ?number, overBudget: boolean}}
 */
export function deriveHubInfo(device) {
    const topology = sectionOf(device, 'topology') ?? {};
    return {
        portsUsed:   numberOrNull(topology.hub_ports_used),
        portsTotal:  numberOrNull(topology.hub_ports_total),
        budgetMa:    numberOrNull(topology.hub_power_budget_ma),
        committedMa: numberOrNull(topology.hub_power_committed_ma),
        overBudget:  verdictOf(device, 'hub_power')?.code === 'over_budget',
    };
}

/**
 * Billboard alt-mode facts, from the typed `typec.billboard_*` keys.
 *
 * Facts only: there is no warning for alt mode. The one combination worth
 * stating unprompted is `unsuccessful` together with a `no_usb_pd` failure
 * reason: the daemon has NAMED the cause, so this is the rare case where
 * USBee can say why without inferring topology. `not_attempted` is very
 * often just a device on a USB-A-to-C cable and must read as a quiet fact,
 * never a fault.
 *
 * `actionable` is a row selector, not a promise that the reader has a fix
 * available: it means "this one earns an always-visible row". The row it
 * selects states the condition and stops (quick task 260910-p91): a machine
 * with no PD controller cannot act on a PD instruction at all.
 *
 * Lists are lists on Devices6: `svids` are the numeric `svid` of each
 * `typec.billboard_altmodes` element (0xff01 for DisplayPort) and
 * `failures` is `typec.billboard_failures` as sent. Nothing is split or
 * hex-parsed.
 *
 * @param {object} device  Unpacked store entry.
 * @returns {{svids: number[], state: ?string, failures: string[],
 *            actionable: boolean}}
 */
export function deriveAltMode(device) {
    const typec = sectionOf(device, 'typec') ?? {};
    const altmodes = Array.isArray(typec.billboard_altmodes)
        ? typec.billboard_altmodes : [];
    const svids = altmodes
        .map(mode => mode?.svid)
        .filter(svid => Number.isInteger(svid));
    const state = stringOrNull(typec.billboard_state);
    const failures = Array.isArray(typec.billboard_failures)
        ? typec.billboard_failures.filter(f => typeof f === 'string') : [];
    return {
        svids,
        state,
        failures,
        actionable: state === 'unsuccessful' && failures.includes('no_usb_pd'),
    };
}

/**
 * Resolve the row headline, letting the hardware database fill in for a
 * device that publishes no `iProduct` string at all.
 *
 * `identity.product_db` NEVER overrides a real product name (it is advisory
 * and can be wrong for re-badged PIDs). It is used only when
 * `identity.product` is absent (the "8087:0029 / AX200 Bluetooth" case),
 * and is prefixed with `identity.vendor` when the database name does not
 * already start with it.
 *
 * @param {object} device  Unpacked store entry.
 * @returns {string}
 */
export function resolveHeadline(device) {
    const headline = stringOrNull(device?.headline) ?? '';
    const fallback = headline !== '' ? headline : stringOrNull(device?.id) ?? '';

    const identity = sectionOf(device, 'identity') ?? {};
    const product = stringOrNull(identity.product);
    if (product !== null && product !== '') return fallback;

    const dbName = (stringOrNull(identity.product_db) ?? '').trim();
    if (dbName === '') return fallback;

    const vendor = (stringOrNull(identity.vendor) ?? '').trim();
    if (vendor !== '' && !dbName.toLowerCase().startsWith(vendor.toLowerCase()))
        return `${vendor} ${dbName}`;
    return dbName;
}

/**
 * Format a device's USB vendor:product identifier the way `lsusb` prints
 * it: lowercase, zero-padded to four hex digits, colon separated
 * (`1d6b:0003`). Byte-for-byte the daemon's own `{:04x}:{:04x}`, which
 * matters: usbIdRowText() below compares this against the headline, and the
 * daemon substitutes exactly this form when a device publishes no product
 * name.
 *
 * Says nothing ('') when either `identity.vendor_id` or
 * `identity.product_id` is absent, not an integer, negative, or above
 * 0xffff (the descriptor fields are 16-bit, so a larger value means a
 * malformed wire, and a 5-digit ID would be an invention). A wrong ID is
 * worse than no ID (WR-05 discipline).
 *
 * Absence, not zero, is the sentinel. The previous interface hardcoded the
 * pair to 0 on Type-C port entries, so 0000:0000 used to mean "no ID";
 * Devices6 leaves the keys out instead (consumer spec section 2 item 11),
 * so a present 0 is a real descriptor value and is shown.
 *
 * Total by construction: `undefined` in, '' out, never a throw. This runs
 * inside gnome-shell's own process (quick task 260915-ikd).
 *
 * @param {object} device  Unpacked store entry.
 * @returns {string}  'vvvv:pppp', or '' when there is nothing to say.
 */
export function formatUsbId(device) {
    const identity = sectionOf(device, 'identity') ?? {};
    const vid = identity.vendor_id;
    const pid = identity.product_id;
    if (!Number.isInteger(vid) || !Number.isInteger(pid)) return '';
    if (vid < 0 || pid < 0 || vid > 0xffff || pid > 0xffff) return '';
    const hex = n => n.toString(16).padStart(4, '0');
    return `${hex(vid)}:${hex(pid)}`;
}

/**
 * True for a Thunderbolt router or peer entry (Phase 7). Their identity and
 * link keys share names with USB entries but carry Thunderbolt values, so
 * USB-worded readers skip them.
 *
 * @param {object} device  Unpacked store entry.
 * @returns {boolean}
 */
function isThunderbolt(device) {
    return device?.category === 'thunderbolt_device'
        || device?.category === 'thunderbolt_peer';
}

/**
 * The USB ID as the detail panel should render it: '' when the row would be
 * redundant.
 *
 * The row exists for the case a "show the ID when the name is unknown"
 * feature would MISS: the daemon already falls back to the formatted ID
 * itself when the product is unknown, so the unnamed device reads
 * `1d6b:0003` in the popover today. What is nowhere on screen is the ID of a
 * device whose name DOES resolve ("Intel Wireless"), which is precisely the
 * one a user needs to look the exact part up. So the row renders always, and
 * only suppression is derived here.
 *
 * Suppressed when the displayed headline already CONTAINS the ID (trimmed,
 * case-insensitive substring). A substring rule cannot lose information: if
 * the ID is inside the headline, it is already on screen. Also suppressed
 * for Thunderbolt entries, whose ids are not USB ids (Phase 7).
 *
 * @param {object} device  Unpacked store entry.
 * @returns {string}  '' when the row should not render.
 */
export function usbIdRowText(device) {
    // Thunderbolt routers publish Thunderbolt vendor and device ids in the
    // same identity keys; those are not USB ids, so no "USB ID" row.
    if (isThunderbolt(device)) return '';
    const id = formatUsbId(device);
    if (id === '') return '';
    const headline = resolveHeadline(device).trim().toLowerCase();
    return headline.includes(id) ? '' : id;
}

/**
 * The index of the single highest-power PDO a charger+cable pair
 * advertises: the ceiling, against which the active PDO is read. That
 * comparison ("what it is using versus the most it could use") is the direct
 * answer to USBee's core charging question, and it is a display choice over
 * `power.pdos[].power_mw`, not a verdict.
 *
 * Returns null (say nothing) when:
 *   - the argument is absent or not an array;
 *   - fewer than two PDOs: with one, the ceiling is trivially itself and the
 *     marker carries zero information;
 *   - no entry has a finite `power_mw > 0`;
 *   - the maximum is not UNIQUE: marking several rows "max" is noise;
 *   - the winning entry's `index` is not an integer. The popover matches on
 *     `pdo.index === maxIdx`, so a malformed wire gets no marker rather than
 *     a marker on every indexless row.
 *
 * @param {Array<object>} pdoList  `power.pdos` of an unpacked store entry.
 * @returns {?number}  The daemon's `index` for the ceiling PDO.
 */
export function maxPdoIndex(pdoList) {
    if (!Array.isArray(pdoList) || pdoList.length < 2) return null;

    // `bestPower` starts at 0 and only powers > 0 are considered, so the
    // first valid entry always clears the `>` test. `unique` is re-armed on
    // every strict new maximum and cleared by any tie with the current one,
    // so a tie that is later beaten (100, 100, 200) still yields 200.
    let bestPower = 0;
    let bestIndex = null;
    let unique = false;
    for (const pdo of pdoList) {
        const power = pdo?.power_mw;
        if (!Number.isFinite(power) || power <= 0) continue;
        if (power > bestPower) {
            bestPower = power;
            bestIndex = pdo.index;
            unique = true;
        } else if (power === bestPower) {
            unique = false;
        }
    }

    if (!unique || !Number.isInteger(bestIndex)) return null;
    return bestIndex;
}

// `network` codes that earn the row treatment (NET-02, orchestrator ruling
// 1). Both are daemon notices: a USB link capping the network rate, and a
// network link below the adapter's own maximum.
function isNetworkLimit(device) {
    const code = verdictOf(device, 'network')?.code;
    return code === 'usb_link_limits' || code === 'below_adapter_maximum';
}

/**
 * True when a device's *data* story (as opposed to its charging story)
 * warrants the row's issue treatment.
 *
 * Three conditions qualify, all daemon-asserted:
 *   - a data_rate verdict of severity `warning` (today `degraded`, linked
 *     below the vendor's own floor). `below_capability` is `info` and
 *     deliberately does NOT qualify.
 *   - a `hub_power` verdict with code `over_budget`.
 *   - a `network` verdict with code `usb_link_limits` or
 *     `below_adapter_maximum` (NET-02).
 *
 * The hub and network codes are notices: they earn the row border, the
 * issue-first sort and the header count, and never reach the tile's Tier 0
 * or a notification, which stay warning-only (design spec 7.1).
 *
 *   - A device the user ignores (the per-pass `dataRateIgnored` marker,
 *     quick task 261209-l9k) has its data_rate warning count as nominal.
 *     Its hub_power and network notices still qualify.
 *
 * @param {object} device  Unpacked store entry, possibly marked.
 * @returns {boolean}
 */
export function hasLinkIssue(device) {
    return (deriveLinkInfo(device).isWarning && !isDataRateIgnored(device))
        || deriveHubInfo(device).overBudget
        || isNetworkLimit(device);
}

/**
 * True when the daemon found a link below the device's capability and also
 * reports that the device's function does not need the higher rate (an
 * audio-only or HID-only device, for example), so the shortfall is not worth
 * the user's attention (quick task 261209-l9l).
 *
 * Only a `below_capability` verdict is gated. A `degraded` verdict ignores
 * the fact: a warning is the daemon's judgment and a facts key cannot
 * silence it (D-02). The predicate affects exactly two things, the tile's
 * "slower than it can go" hint and the rate caption color (D-03);
 * hasLinkIssue() is untouched. This is the one consumer of the
 * `bandwidthSensitive` token, so no other module reads the fact (D-04).
 *
 * @param {?object} link  deriveLinkInfo() result; null or undefined gives false.
 * @returns {boolean}
 */
export function isBandwidthInsensitive(link) {
    return link?.verdict === 'below_capability' && link.bandwidthSensitive === false;
}

/**
 * Whether a device's expanded panel carries the "Ignore speed mismatch on
 * this device" switch (quick task 261209-l9k).
 *
 * The device needs an identity key (src/rate-ignores.js: a `usb_device` or
 * `hub` with integer vendor and product ids), and either a data_rate verdict
 * of `below_capability` or `degraded`, or the ignore marker. The marker
 * keeps the switch visible while the ignore is on, even after the verdict
 * changes or goes away, so the user can always undo it where they set it.
 *
 * @param {object} device  Unpacked store entry, possibly marked.
 * @returns {boolean}
 */
export function showsRateIgnoreSwitch(device) {
    if (rateIgnoreKey(device) === null)
        return false;
    if (isDataRateIgnored(device))
        return true;
    const code = deriveLinkInfo(device).verdict;
    return code === 'below_capability' || code === 'degraded';
}

/**
 * True when a device runs below its own capability for a reason the user
 * can act on, which earns the tile's "slower than it can go" hint (quick
 * task 261209-l9j).
 *
 * Only the daemon's finding is read: the data_rate code must be
 * `below_capability`, and either its culprit is `hub` (a hub on the path
 * runs at 480 Mb/s or less, design spec 7.2) or its facts carry
 * `companion_missing: true`, whatever the culprit (only the USB 2 half of a
 * SuperSpeed path enumerated, so the missing SuperSpeed link is the cable
 * or the port). A `below_capability` with culprit `unknown` and no such
 * fact stays popover-only. The link rates are never compared
 * (BOS spec section 6). The finding is informational, so the hint carries
 * no warning, no color and no icon (decision 260910-n10), and
 * `hasLinkIssue()` above still ignores it.
 *
 * Only `usb_device` entries count. Hub rows are hidden by default, and a
 * limit on a hub shows on the devices behind it anyway.
 *
 * A device whose function does not need the higher rate
 * (isBandwidthInsensitive(), quick task 261209-l9l) never counts.
 *
 * An entry the user ignores (the `dataRateIgnored` marker DeviceStore.tileText
 * sets, quick task 261209-l9k) never counts. The check comes last and is the
 * one exclusion path; further exclusions go before it.
 *
 * @param {object} device  Unpacked store entry, possibly marked.
 * @returns {boolean}
 */
export function isActionableBelowCapability(device) {
    if (device?.category !== 'usb_device')
        return false;
    const info = deriveLinkInfo(device);
    if (info.verdict !== 'below_capability')
        return false;
    if (!(info.culprit === 'hub' || info.companionMissing))
        return false;
    if (isBandwidthInsensitive(info))
        return false;
    if (isDataRateIgnored(device))
        return false;
    return true;
}

/**
 * How many entries isActionableBelowCapability() accepts. Returns a count,
 * never a string: src/device-store.js owns the tile's wording.
 *
 * @param {object[]} devices  Unpacked store entries, possibly marked.
 * @returns {number}  0 for a non-array `devices`.
 */
export function countActionableBelowCapability(devices) {
    if (!Array.isArray(devices))
        return 0;
    return devices.filter(d => isActionableBelowCapability(d)).length;
}

/**
 * Rank the device list for the Quick Settings tile and return the winner's
 * capability tokens, or null when no device has a renderable ceiling.
 *
 * "Ceiling" is what the winning device COULD do: its declared
 * `link.capable_speed_mbps` when the BOS descriptor gave one, else the rate
 * it actually negotiated (`link.speed_mbps`). Ranking on the ceiling rather
 * than on the negotiated rate is the whole point: the tile answers "what is
 * the best this machine can do right now", and a SuperSpeed disk sitting
 * behind a USB 2.0 hub is still a 5Gbps device.
 *
 * Returns TOKENS, never translated strings: the caller owns every
 * user-visible string, including the brand prefix and the subtitle wording
 * chosen from `subtitleKind`.
 *
 * @param {object[]} devices  Unpacked store entries.
 * @returns {?{id: string, ceiling: number, capableMbps: ?number,
 *   negotiatedMbps: ?number, brand: string, subtitleKind: string}}
 *   `subtitleKind` is 'full' (reaching the ceiling), 'linked' (below it) or
 *   'unlinked' (capability known, no negotiated rate).
 *   `negotiatedMbps` is null when the daemon published no link speed.
 */
export function deriveCapabilityTile(devices) {
    const ranked = (Array.isArray(devices) ? devices : [])
        // A Thunderbolt link rate is not a USB brand (07-RESEARCH.md A3): a
        // 40000 Mb/s dock must never read "USB 40Gbps".
        .filter(d => !isThunderbolt(d))
        .map(d => {
            const link = sectionOf(d, 'link') ?? {};
            const capableMbps = numberOrNull(link.capable_speed_mbps);
            const negotiatedMbps = numberOrNull(link.speed_mbps);
            return {
                id: typeof d?.id === 'string' ? d.id : '',
                capableMbps,
                negotiatedMbps,
                ceiling: capableMbps ?? negotiatedMbps,
            };
        })
        // Besides not being a Thunderbolt entry (filtered above), a positive
        // ceiling is the only admission test. Type-C port entries carry
        // neither a negotiated speed nor a declared capability, so this one
        // test excludes them too.
        .filter(e => Number.isFinite(e.ceiling) && e.ceiling > 0)
        .sort((a, b) => b.ceiling - a.ceiling
                     || rankNegotiated(b) - rankNegotiated(a)
                     || a.id.localeCompare(b.id));

    // The negotiated tie-break is load-bearing, not cosmetic. On the
    // reporting machine three devices all declare a capability of 5000; with
    // the ceiling alone the id comparison decides, which arbitrarily crowns
    // a 480 Mb/s below_capability hub over the disk that is genuinely linked
    // at 5000.
    const top = ranked[0];
    if (!top) return null;

    const brand = formatCapabilityBrand(top.ceiling);
    // An unbrandable ceiling lies in the open interval (0, 1), and because
    // the sort is descending nothing further down is brandable either. Fall
    // through to the caller's device-count tier rather than ever rendering a
    // brand-less title.
    if (brand === '') return null;

    let subtitleKind;
    if (top.capableMbps !== null && top.capableMbps === top.negotiatedMbps)
        subtitleKind = 'full';
    else if (top.negotiatedMbps === null || top.negotiatedMbps <= 0)
        subtitleKind = 'unlinked';
    else
        subtitleKind = 'linked';

    return {...top, brand, subtitleKind};
}

/**
 * Sort key for the negotiated tie-break: an unknown rate ranks below every
 * known one. Used for ordering only; it never reaches a returned token.
 *
 * @param {{negotiatedMbps: ?number}} entry
 * @returns {number}
 */
function rankNegotiated(entry) {
    return entry.negotiatedMbps === null ? -1 : entry.negotiatedMbps;
}

// Upper bound on the parent_id walk in deriveTopologyInfo(). USB allows at
// most 5 tiers of hubs below a root port, so 16 is far past any real tree;
// a longer chain is a malformed wire, and the walk gives up rather than
// keep the Shell's main loop busy (threat T-05-08). Exported because the
// same bound caps the Thunderbolt parent_id walk and the group-root walk in
// src/entry-kinds.js (threat T-07-10).
export const MAX_TREE_WALK = 16;

/**
 * Look an entry up in the store's id map, tolerating a missing map.
 *
 * @param {?Map<string, object>} byId
 * @param {string} id
 * @returns {object|undefined}
 */
function lookup(byId, id) {
    return byId !== null && typeof byId?.get === 'function'
        ? byId.get(id) : undefined;
}

/**
 * Where an entry sits in the USB tree, for the detail panel's captions.
 *
 * - `hubDepthExternal` is `topology.hub_depth_external`: the hubs between
 *   the device and its root port, built-in hubs excluded (consumer spec
 *   section 6). With hubs hidden, the popover says "Connected through N
 *   hubs" from it, so hiding the hub rows does not hide that hubs are in the
 *   path. It is null when the daemon cannot tell built-in hubs apart, and it
 *   NEVER falls back to `topology.hub_depth_raw`, whose built-in hubs the
 *   user can neither see nor act on.
 * - `viaId` is the entry's own `topology.via`, else the `topology.via` of
 *   its tree top: follow `topology.parent_id` through the store until an
 *   entry has none (consumer spec section 7). `topology.via` points a
 *   different way per category (usbeehive 0.13.0, 07-RESEARCH F2): on a
 *   `display` it names the Type-C port the monitor runs over (upstream); on
 *   a USB tree top it names the Thunderbolt router, or the Type-C port, a
 *   separate xHCI tree hangs off (upstream, spec shape); on a `typec_port`
 *   it names the Thunderbolt router BEHIND the port (downstream). A
 *   `typec_port` therefore gets `viaId` null without reading its own `via`
 *   and without the tree walk: a port never reads "Through:" its own dock
 *   (orchestrator ruling 6, 07-RESEARCH Pitfall 2).
 * - `viaHeadline` is the title the anchor's own row carries
 *   (resolveHeadline), or null when the store does not hold the anchor.
 *
 * No id string is ever parsed: ids are opaque keys, and the tree is learned
 * from `topology.parent_id` alone. The walk is bounded by MAX_TREE_WALK and
 * by a visited set, so a cyclic chain terminates; a cycle, an over-long
 * chain or a parent the store does not hold all mean "tree top unknown",
 * and the anchor is null.
 *
 * usbeehive 0.13.0 publishes `topology.via` on `typec_port` and `display`
 * entries and on no USB entry, so on USB rows this stays inert until the
 * daemon joins a dock tree to its router. The list grouping that reads the
 * same keys lives in src/entry-kinds.js (anchorOf, groupOrder).
 *
 * @param {object} device  Unpacked store entry.
 * @param {?Map<string, object>} byId  The store's entries by id.
 * @returns {{hubDepthExternal: ?number, viaId: ?string, viaHeadline: ?string}}
 */
export function deriveTopologyInfo(device, byId) {
    const topology = sectionOf(device, 'topology') ?? {};
    // A port's via is downstream: never an anchor for the port itself.
    const isPort = device?.category === 'typec_port';
    let viaId = isPort ? null : stringOrNull(topology.via);

    if (viaId === null && !isPort) {
        const visited = new Set();
        if (typeof device?.id === 'string')
            visited.add(device.id);
        let current = device;
        for (let step = 0; step < MAX_TREE_WALK; step++) {
            const currentTopology = sectionOf(current, 'topology') ?? {};
            const parentId = stringOrNull(currentTopology.parent_id);
            if (parentId === null) {
                viaId = stringOrNull(currentTopology.via);
                break;
            }
            if (visited.has(parentId))
                break;
            visited.add(parentId);
            current = lookup(byId, parentId);
            if (current === undefined)
                break;
        }
    }

    const anchor = viaId === null ? undefined : lookup(byId, viaId);
    return {
        hubDepthExternal: numberOrNull(topology.hub_depth_external),
        viaId,
        viaHeadline: anchor === undefined ? null : resolveHeadline(anchor),
    };
}

/**
 * The `data_link` verdict that belongs to a Type-C port.
 *
 * `data_link` judges the link on a port (host, cable, hub and device
 * ceilings against the active rate) but lives on the entry directly
 * attached to that port, which the `typec_port` entry names through
 * `topology.usb_device_id` (design spec 7.2). This reads that id as an
 * opaque key, looks the entry up in the store, and returns its verdict.
 *
 * With a Thunderbolt dock on the port, the dock router carries the verdict
 * instead (07-RESEARCH F2): when the `usb_device_id` lookup finds no
 * `data_link` verdict, the port's `topology.via` is read, and when it names
 * a stored Thunderbolt entry, that entry's verdict is returned. A via naming
 * any other entry is ignored.
 *
 * The popover renders every code of the family from this since Phase 7
 * (TB-03); Phase 5 rendered only `cable_limit`.
 *
 * @param {object} port  Unpacked `typec_port` store entry.
 * @param {?Map<string, object>} byId  The store's entries by id.
 * @returns {object|undefined}  The verdict, else undefined.
 */
export function dataLinkForPort(port, byId) {
    const topology = sectionOf(port, 'topology');
    const usbId = stringOrNull(topology?.usb_device_id);
    const attached = usbId === null
        ? undefined : verdictOf(lookup(byId, usbId), 'data_link');
    if (attached !== undefined)
        return attached;

    const viaId = stringOrNull(topology?.via);
    if (viaId === null)
        return undefined;
    const router = lookup(byId, viaId);
    return isThunderbolt(router) ? verdictOf(router, 'data_link') : undefined;
}
