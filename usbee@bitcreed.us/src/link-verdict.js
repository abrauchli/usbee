// SPDX-License-Identifier: GPL-3.0-or-later
// Only the daemon's verdict severity makes a warning: capable above negotiated is normal, and
// `bos_suppressed` means capability unknown.
// State facts, never remedies; never infer a culprit (`topology.peer_port_id` is often wrong).

import {isDataRateIgnored, rateIgnoreKey} from './rate-ignores.js';
import {verdictOf} from './wire-unpack.js';

// Unknown codes render neutrally.
const KNOWN_VERDICTS = new Set(['at_capability', 'below_capability', 'degraded']);

function sectionOf(device, name) {
    const section = device?.sections?.[name];
    if (section === null || typeof section !== 'object' || Array.isArray(section))
        return undefined;
    return section;
}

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

/** An absent mount means the kernel did not say, never "built in". */
export function isBuiltInDevice(device) {
    return sectionOf(device, 'identity')?.mount === 'fixed';
}

/** '' for zero or invalid input, so no row says "0 Mb/s". */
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
 * USB-IF brand form; bucket edges mirror link_speed_tier() in usbeehive src/usb.rs, plus 80
 * Gbps for USB4 v2.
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

// at_capability is deliberately absent: nominal stays uncolored.
const VERDICT_STYLE_SUFFIXES = new Map([
    ['below_capability', 'below-capability'],
    ['degraded',         'degraded'],
]);

/** Returns only literal class names, so no wire value reaches the style engine. */
export function verdictStyleClass(code) {
    if (!KNOWN_VERDICTS.has(code)) return '';
    const suffix = VERDICT_STYLE_SUFFIXES.get(code);
    return suffix ? `usbee-link-${suffix}` : '';
}

/** degraded stays red even when ignored or unneeded. */
export function rateCaptionStyleClass(link, ignored) {
    if (ignored === true || isBandwidthInsensitive(link))
        return '';
    return verdictStyleClass(link?.verdict);
}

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
        // Not rendered: bcdUSB "2.1" only declares a BOS descriptor.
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
        bosSuppressed: link.bos_suppressed === true,
        isWarning:     severity === 'warning',
        showCapability: false,
        dataRate,
    };
    info.showCapability = deriveShowCapability(info);
    return info;
}

/** Else the row repeats the Link row; without a rate the "below" codes decide. */
function deriveShowCapability(info) {
    if (info.capableMbps === null || info.capableText === '') return false;
    if (info.negotiatedMbps !== null)
        return info.capableMbps > info.negotiatedMbps;
    return info.verdict === 'below_capability' || info.verdict === 'degraded';
}

/** `overBudget` is the daemon's `hub_power` verdict. */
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

/** No warning: `not_attempted` is often just a USB-A-to-C cable. */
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

/** `identity.product_db` is wrong for some re-badged PIDs, so only a fallback. */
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

/** The form lsusb prints. A present 0 is real. */
export function formatUsbId(device) {
    const identity = sectionOf(device, 'identity') ?? {};
    const vid = identity.vendor_id;
    const pid = identity.product_id;
    if (!Number.isInteger(vid) || !Number.isInteger(pid)) return '';
    if (vid < 0 || pid < 0 || vid > 0xffff || pid > 0xffff) return '';
    const hex = n => n.toString(16).padStart(4, '0');
    return `${hex(vid)}:${hex(pid)}`;
}

/** Thunderbolt entries reuse the identity and link keys with other values. */
function isThunderbolt(device) {
    return device?.category === 'thunderbolt_device'
        || device?.category === 'thunderbolt_peer';
}

export function usbIdRowText(device) {
    if (isThunderbolt(device)) return '';
    const id = formatUsbId(device);
    if (id === '') return '';
    const headline = resolveHeadline(device).trim().toLowerCase();
    return headline.includes(id) ? '' : id;
}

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

function isNetworkLimit(device) {
    const code = verdictOf(device, 'network')?.code;
    return code === 'usb_link_limits' || code === 'below_adapter_maximum';
}

/** The notices flag the row only; top tile tier and notifications stay warning-only. */
export function hasLinkIssue(device) {
    return (deriveLinkInfo(device).isWarning && !isDataRateIgnored(device))
        || deriveHubInfo(device).overBudget
        || isNetworkLimit(device);
}

/** Cannot silence a degraded warning. */
export function isBandwidthInsensitive(link) {
    return link?.verdict === 'below_capability' && link.bandwidthSensitive === false;
}

/** Also shown while the ignore is on, so it can be undone. */
export function showsRateIgnoreSwitch(device) {
    if (rateIgnoreKey(device) === null)
        return false;
    if (isDataRateIgnored(device))
        return true;
    const code = deriveLinkInfo(device).verdict;
    return code === 'below_capability' || code === 'degraded';
}

/**
 * `companion_missing`: only the USB 2 half of a SuperSpeed path enumerated. New exclusions go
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

/** Ranks by ceiling, so a 5Gbps disk behind a USB 2.0 hub still wins. */
export function deriveCapabilityTile(devices) {
    const ranked = (Array.isArray(devices) ? devices : [])
        // A dock must never read "USB 40Gbps".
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
        .filter(e => Number.isFinite(e.ceiling) && e.ceiling > 0)
        .sort((a, b) => b.ceiling - a.ceiling
                     || rankNegotiated(b) - rankNegotiated(a)
                     || a.id.localeCompare(b.id));

    // Else the id could crown a slow hub over an equal disk at full speed.
    const top = ranked[0];
    if (!top) return null;

    const brand = formatCapabilityBrand(top.ceiling);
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

function rankNegotiated(entry) {
    return entry.negotiatedMbps === null ? -1 : entry.negotiatedMbps;
}

// USB allows 5 hub tiers; the bound keeps a malformed chain from spinning the Shell.
export const MAX_TREE_WALK = 16;

function lookup(byId, id) {
    return byId !== null && typeof byId?.get === 'function'
        ? byId.get(id) : undefined;
}

/** `hub_depth_raw` counts built-in hubs the user cannot see, so no fallback to it. */
export function deriveTopologyInfo(device, byId) {
    const topology = sectionOf(device, 'topology') ?? {};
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
 * data_link is judged per port but lives on the attached entry, or on the `via` router behind a
 * Thunderbolt dock.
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
