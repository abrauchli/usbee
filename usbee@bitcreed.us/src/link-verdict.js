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

// The daemon may add data_rate codes without an interface bump; unknown ones render neutrally.
const KNOWN_VERDICTS = new Set(['at_capability', 'below_capability', 'degraded']);

function sectionOf(device, name) {
    const section = device?.sections?.[name];
    if (section === null || typeof section !== 'object' || Array.isArray(section))
        return undefined;
    return section;
}

/** Keeps absent or mistyped apart from a real 0. */
function numberOrNull(value) {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function stringOrNull(value) {
    return typeof value === 'string' ? value : null;
}

function factsOf(verdict) {
    const facts = verdict?.facts;
    if (facts === null || typeof facts !== 'object' || Array.isArray(facts))
        return {};
    return facts;
}

/**
 * Built in means `identity.mount` is exactly `fixed` (from sysfs `removable`). An absent mount
 * means the kernel did not say, never "built in".
 */
export function isBuiltInDevice(device) {
    return sectionOf(device, 'identity')?.mount === 'fixed';
}

/** "5 Gb/s", no trailing ".0"; '' for zero or invalid input, so no row says "0 Mb/s". */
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
 * USB-IF brand form ("5Gbps"), deliberately unlike formatRate()'s measured form. Bucket edges
 * mirror link_speed_tier() in usbeehive src/usb.rs, plus an 80 Gbps tier for USB4 v2. '' below
 * 1.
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

// Code -> class suffix, matched in stylesheet.css. at_capability is deliberately absent: nominal
// stays uncolored, and orange is information, not a fault.
const VERDICT_STYLE_SUFFIXES = new Map([
    ['below_capability', 'below-capability'],
    ['degraded',         'degraded'],
]);

/**
 * Translates the daemon's code only; never compare capable and negotiated speeds here. It
 * returns literal class names that stylesheet.css matches, so no wire value reaches the style
 * engine.
 */
export function verdictStyleClass(code) {
    if (!KNOWN_VERDICTS.has(code)) return '';
    const suffix = VERDICT_STYLE_SUFFIXES.get(code);
    return suffix ? `usbee-link-${suffix}` : '';
}

/**
 * Uncolored for an ignored device, and for a below_capability the device does not need;
 * degraded stays red. Only literal class names or '' come out.
 */
export function rateCaptionStyleClass(link, ignored) {
    if (ignored === true || isBandwidthInsensitive(link))
        return '';
    return verdictStyleClass(link?.verdict);
}

/**
 * Absence is normal, never a problem to report. culprit, limitingHubId and companionMissing are
 * the daemon's findings, never derived here. bandwidthSensitive is false only for a literal
 * false.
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
        // bcdUSB, rendered nowhere: "2.1" only declares a BOS descriptor and names no real USB
        // specification.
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
        // The kernel refuses to read this device's BOS: capability is unknown, never a warning.
        bosSuppressed: link.bos_suppressed === true,
        isWarning:     severity === 'warning',
        showCapability: false,
        dataRate,
    };
    info.showCapability = deriveShowCapability(info);
    return info;
}

/**
 * Only when capability exceeds the negotiated rate, else the row repeats the Link row; with no
 * rate, the daemon's "below" codes decide. The row never suggests a remedy: no port may help.
 */
function deriveShowCapability(info) {
    if (info.capableMbps === null || info.capableText === '') return false;
    if (info.negotiatedMbps !== null)
        return info.capableMbps > info.negotiatedMbps;
    return info.verdict === 'below_capability' || info.verdict === 'degraded';
}

/**
 * A null figure means absent, not 0. `overBudget` is the daemon's `hub_power` verdict; USBee
 * compares nothing.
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
 * Facts only, no warning: `not_attempted` is often just a USB-A-to-C cable. `actionable` earns
 * an always-visible row; it does not promise the user a fix.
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
 * `identity.product_db` is advisory (wrong for some re-badged PIDs), so it is used only when
 * the device has no product string.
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
 * `vvvv:pppp` as lsusb and the daemon print it; usbIdRowText() compares this with the headline.
 * '' when either id is absent or over 16 bits; a present 0 is real.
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
 * Thunderbolt entries reuse the identity and link key names with Thunderbolt values, so
 * USB-worded readers skip them.
 */
function isThunderbolt(device) {
    return device?.category === 'thunderbolt_device'
        || device?.category === 'thunderbolt_peer';
}

/**
 * The row lets a named device's exact part be looked up, so it is dropped only when the
 * headline already contains the ID, or for Thunderbolt entries.
 */
export function usbIdRowText(device) {
    if (isThunderbolt(device)) return '';
    const id = formatUsbId(device);
    if (id === '') return '';
    const headline = resolveHeadline(device).trim().toLowerCase();
    return headline.includes(id) ? '' : id;
}

/**
 * The ceiling PDO to read the active one against; null with fewer than two PDOs or no unique
 * maximum, where a marker says nothing.
 */
export function maxPdoIndex(pdoList) {
    if (!Array.isArray(pdoList) || pdoList.length < 2) return null;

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

// Both are daemon notices: a USB link capping the network rate, and a link below the adapter's
// maximum.
function isNetworkLimit(device) {
    const code = verdictOf(device, 'network')?.code;
    return code === 'usb_link_limits' || code === 'below_adapter_maximum';
}

/**
 * A data_rate warning (ignored devices excepted), hub_power over_budget or a network limit. The
 * notices flag the row only; the tile's top tier and notifications stay warning-only.
 */
export function hasLinkIssue(device) {
    return (deriveLinkInfo(device).isWarning && !isDataRateIgnored(device))
        || deriveHubInfo(device).overBudget
        || isNetworkLimit(device);
}

/**
 * A below_capability the device has no use for (audio, HID) is not worth attention. This fact
 * cannot silence a degraded warning.
 */
export function isBandwidthInsensitive(link) {
    return link?.verdict === 'below_capability' && link.bandwidthSensitive === false;
}

/**
 * Shown for a below_capability or degraded verdict, and while the ignore is on, so it can
 * always be undone where it was set.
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
 * A below_capability the user can act on: a 480 Mb/s or slower hub on the path, or
 * `companion_missing` (only the USB 2 half of a SuperSpeed path enumerated). New exclusions go
 * before the ignore check.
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

export function countActionableBelowCapability(devices) {
    if (!Array.isArray(devices))
        return 0;
    return devices.filter(d => isActionableBelowCapability(d)).length;
}

/**
 * Ranks by ceiling (capable speed, else negotiated), so a 5Gbps disk behind a USB 2.0 hub still
 * wins. Returns tokens only; the caller words them.
 */
export function deriveCapabilityTile(devices) {
    const ranked = (Array.isArray(devices) ? devices : [])
        // A Thunderbolt rate is not a USB brand: a dock must never read "USB 40Gbps".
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
        // This also excludes Type-C ports, which carry no speeds.
        .filter(e => Number.isFinite(e.ceiling) && e.ceiling > 0)
        .sort((a, b) => b.ceiling - a.ceiling
                     || rankNegotiated(b) - rankNegotiated(a)
                     || a.id.localeCompare(b.id));

    // The negotiated tie-break matters: otherwise the id decides and can crown a slow hub over a
    // disk of equal capability linked at full speed.
    const top = ranked[0];
    if (!top) return null;

    const brand = formatCapabilityBrand(top.ceiling);
    // An unbrandable ceiling (below 1) means nothing further down is brandable; fall through to the
    // count tier.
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

/** An unknown rate ranks below every known one; ordering only. */
function rankNegotiated(entry) {
    return entry.negotiatedMbps === null ? -1 : entry.negotiatedMbps;
}

// USB allows 5 hub tiers, so a longer chain is a malformed wire; the bound keeps the Shell's main
// loop from spinning.
export const MAX_TREE_WALK = 16;

function lookup(byId, id) {
    return byId !== null && typeof byId?.get === 'function'
        ? byId.get(id) : undefined;
}

/**
 * `hubDepthExternal` never falls back to `hub_depth_raw`, which counts built-in hubs the user
 * cannot see. `viaId` is the entry's or its tree top's `topology.via`; a port's is downstream,
 * so a port gets none. Ids are opaque; a cycle or missing parent gives null.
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
 * data_link is judged per port but lives on the entry attached to it
 * (`topology.usb_device_id`); with a Thunderbolt dock, the router named by `via` carries it
 * instead.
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
