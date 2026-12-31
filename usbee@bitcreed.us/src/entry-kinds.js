// SPDX-License-Identifier: GPL-3.0-or-later
// Devices6 `Features` gating and grouping for network, display and Thunderbolt entries; gate on
// Features, never on `Version`.
// A missing or invalid key is null, never 0.

import {token} from './charging-policy.js';
import {deriveTopologyInfo, MAX_TREE_WALK} from './link-verdict.js';

const FEATURE_NAMES = new Map([
    ['network', 'network'],
    ['verdictNetwork', 'verdict:network'],
    ['ethtool', 'ethtool'],
    ['display', 'display'],
    ['drm', 'drm'],
    ['verdictDisplay', 'verdict:display'],
    ['thunderbolt', 'thunderbolt'],
    ['verdictDataLink', 'verdict:data_link'],
    ['verdictCableTrust', 'verdict:cable_trust'],
    ['verdictFault', 'verdict:fault'],
]);

// Unlisted categories are never gated.
const CATEGORY_FLAG = new Map([
    ['display', 'display'],
    ['thunderbolt_device', 'thunderbolt'],
    ['thunderbolt_peer', 'thunderbolt'],
]);

// Unlisted families are never gated.
const FAMILY_FLAG = new Map([
    ['network', 'verdictNetwork'],
    ['display', 'verdictDisplay'],
    ['data_link', 'verdictDataLink'],
    ['cable_trust', 'verdictCableTrust'],
    ['fault', 'verdictFault'],
]);

const ETHTOOL_NETWORK_KEYS = ['adapter_max_mbps'];

// `live_mode_status` stays without `drm`: `feature_disabled` reads neutrally.
const DRM_DISPLAY_KEYS = ['live_width_px', 'live_height_px', 'live_refresh_hz'];

// The adapter maximum is an ethtool reading.
const ETHTOOL_NETWORK_CODES = ['below_adapter_maximum'];

function isDict(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function text(value) {
    return typeof value === 'string' && value !== '' ? value : null;
}

function count(value) {
    return Number.isInteger(value) && value >= 0 ? value : null;
}

function positiveInt(value) {
    return Number.isInteger(value) && value > 0 ? value : null;
}

function positive(value) {
    return typeof value === 'number' && Number.isFinite(value) && value > 0
        ? value : null;
}

export function kindFlags(hasFeature) {
    const flags = {};
    for (const [flag, name] of FEATURE_NAMES) {
        let on = false;
        if (typeof hasFeature === 'function') {
            try {
                on = hasFeature(name) === true;
            } catch (_e) {
                on = false;
            }
        }
        flags[flag] = on;
    }
    return flags;
}

function withoutKeys(dict, keys) {
    if (!keys.some(k => k in dict)) return dict;
    const copy = {...dict};
    for (const k of keys)
        delete copy[k];
    return copy;
}

function keepVerdict(verdict, flags) {
    if (!isDict(verdict)) return true;
    const flag = FAMILY_FLAG.get(verdict.family);
    if (flag !== undefined && flags[flag] !== true) return false;
    if (verdict.family === 'network' && flags.ethtool !== true
        && ETHTOOL_NETWORK_CODES.includes(verdict.code))
        return false;
    return true;
}

// Not null, so a null element of a malformed list is kept.
const DROPPED = Symbol('dropped');

function gateEntry(entry, flags) {
    if (!isDict(entry)) return entry;
    const flag = CATEGORY_FLAG.get(entry.category);
    if (flag !== undefined && flags[flag] !== true) return DROPPED;

    const sections = entry.sections;
    if (!isDict(sections)) return entry;

    const next = {...sections};
    let changed = false;

    if ('network' in next) {
        if (flags.network !== true) {
            delete next.network;
            changed = true;
        } else if (isDict(next.network) && flags.ethtool !== true) {
            const network = withoutKeys(next.network, ETHTOOL_NETWORK_KEYS);
            if (network !== next.network) {
                next.network = network;
                changed = true;
            }
        }
    }

    if (isDict(next.display) && flags.drm !== true) {
        const display = withoutKeys(next.display, DRM_DISPLAY_KEYS);
        if (display !== next.display) {
            next.display = display;
            changed = true;
        }
    }

    if (Array.isArray(next.verdicts)) {
        const verdicts = next.verdicts.filter(v => keepVerdict(v, flags));
        if (verdicts.length !== next.verdicts.length) {
            if (verdicts.length === 0)
                delete next.verdicts;
            else
                next.verdicts = verdicts;
            changed = true;
        }
    }

    return changed ? {...entry, sections: next} : entry;
}

/** Copy-on-write: the input is never mutated. */
export function gateEntries(devices, flags) {
    if (!Array.isArray(devices)) return [];
    const f = isDict(flags) ? flags : {};
    const out = [];
    for (const entry of devices) {
        const gated = gateEntry(entry, f);
        if (gated !== DROPPED)
            out.push(gated);
    }
    return out;
}

// A monitor may be on the laptop's own HDMI port; devices behind a dock have their own entries.
const NON_USB_CATEGORIES = new Set(['display', 'thunderbolt_device', 'thunderbolt_peer']);

export function countsAsUsbDevice(entry) {
    return isDict(entry) && !NON_USB_CATEGORIES.has(entry.category);
}

export function entryAllowed(entry, flags) {
    return gateEntry(entry, isDict(flags) ? flags : {}) !== DROPPED;
}

export function verdictAllowed(family, code, flags) {
    return keepVerdict({family, code}, isDict(flags) ? flags : {});
}

/** `linkDown`: no carrier, or a known operstate other than `up`. */
export function networkRowParts(device, flags) {
    if (!isDict(flags) || flags.network !== true) return null;
    if (!isDict(device)) return null;
    const network = device.sections?.network;
    if (!isDict(network)) return null;

    const speed = network.speed_mbps;
    const fields = {
        ifname:    text(network.ifname),
        speedMbps: typeof speed === 'number' && Number.isFinite(speed) && speed > 0
            ? speed : null,
        duplex:    token(network.duplex),
        carrier:   typeof network.carrier === 'boolean' ? network.carrier : null,
        operstate: token(network.operstate),
        rxErrors:  count(network.rx_errors_count),
        txErrors:  count(network.tx_errors_count),
    };
    if (Object.values(fields).every(v => v === null)) return null;

    const linkDown = fields.carrier === false
        || (fields.operstate !== null && fields.operstate !== 'up');
    return {...fields, linkDown};
}

export function formatRefresh(hz) {
    if (positive(hz) === null) return null;
    return hz.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

/** `drm` stripping repeats the gate, as a second defense. */
export function displayRowParts(device, flags) {
    if (!isDict(flags) || flags.display !== true) return null;
    if (!isDict(device)) return null;
    const display = device.sections?.display;
    if (!isDict(display)) return null;

    const live = flags.drm === true;
    return {
        connector:      text(display.connector),
        connectorType:  token(display.connector_type),
        pnpId:          text(display.pnp_id),
        maxWidth:       positiveInt(display.max_width_px),
        maxHeight:      positiveInt(display.max_height_px),
        maxRefreshHz:   positive(display.max_refresh_hz),
        liveModeStatus: token(display.live_mode_status),
        liveWidth:      live ? positiveInt(display.live_width_px) : null,
        liveHeight:     live ? positiveInt(display.live_height_px) : null,
        liveRefreshHz:  live ? positive(display.live_refresh_hz) : null,
    };
}

const THUNDERBOLT_CATEGORIES = ['thunderbolt_device', 'thunderbolt_peer'];

/** `generation` is never 0; `hostMaxMbps` only on the router at a Type-C port. */
export function thunderboltRowParts(device, flags) {
    if (!isDict(flags) || flags.thunderbolt !== true) return null;
    if (!isDict(device) || !THUNDERBOLT_CATEGORIES.includes(device.category))
        return null;
    const link = device.sections?.link;
    if (!isDict(link)) return null;

    return {
        generation:  positiveInt(link.tb_generation),
        tbClass:     token(link.tb_class),
        hostMaxMbps: positive(link.host_max_mbps),
        xdomain:     typeof link.xdomain === 'boolean' ? link.xdomain : null,
    };
}

function topologyOf(entry) {
    const topology = isDict(entry) ? entry.sections?.topology : undefined;
    return isDict(topology) ? topology : null;
}

function lookup(byId, id) {
    return byId !== null && typeof byId?.get === 'function'
        ? byId.get(id) : undefined;
}

function thunderboltAnchor(device, byId) {
    const ownId = text(device.id);
    if (ownId === null) return null;

    const visited = new Set([ownId]);
    let top = device;
    for (let step = 0; ; step++) {
        const parentId = text(topologyOf(top)?.parent_id);
        if (parentId === null) break;
        if (step >= MAX_TREE_WALK || visited.has(parentId)) return null;
        visited.add(parentId);
        const parent = lookup(byId, parentId);
        if (!isDict(parent)) return null;
        top = parent;
    }

    const topId = text(top.id);
    if (topId === null) return null;
    if (typeof byId?.values === 'function') {
        for (const entry of byId.values()) {
            if (isDict(entry) && entry.category === 'typec_port'
                && topologyOf(entry)?.via === topId && text(entry.id) !== null)
                return entry.id;
        }
    }
    return top === device ? null : topId;
}

/**
 * `topology.via` differs per category: a port's is downstream. No anchor is guessed, ids are
 * never parsed.
 */
export function anchorOf(device, byId) {
    if (!isDict(device)) return null;

    switch (device.category) {
    case 'display': {
        const via = text(topologyOf(device)?.via);
        return via !== null && isDict(lookup(byId, via)) ? via : null;
    }
    case 'thunderbolt_device':
    case 'thunderbolt_peer':
        return thunderboltAnchor(device, byId);
    case 'usb_device':
    case 'hub': {
        const via = text(deriveTopologyInfo(device, byId).viaId);
        if (via === null) return null;
        const target = lookup(byId, via);
        if (!isDict(target)) return null;
        if (THUNDERBOLT_CATEGORIES.includes(target.category))
            return thunderboltAnchor(target, byId) ?? via;
        return via;
    }
    default:
        return null;
    }
}

export function groupOrder(devices, byId, isIssue) {
    if (!Array.isArray(devices)) return {devices: [], anchors: new Map()};

    const idOf = d => (isDict(d) ? text(d.id) : null);
    const present = new Set();
    for (const d of devices) {
        const id = idOf(d);
        if (id !== null) present.add(id);
    }

    const direct = new Map();
    for (const d of devices) {
        const id = idOf(d);
        if (id === null) continue;
        const anchor = anchorOf(d, byId);
        if (anchor !== null && anchor !== id && present.has(anchor))
            direct.set(id, anchor);
    }

    const anchors = new Map();
    for (const [id, first] of direct) {
        const visited = new Set([id]);
        let root = first;
        let ok = true;
        for (let step = 0; direct.has(root); step++) {
            if (step >= MAX_TREE_WALK || visited.has(root)) {
                ok = false;
                break;
            }
            visited.add(root);
            root = direct.get(root);
        }
        if (ok && root !== id)
            anchors.set(id, root);
    }

    const issue = d => {
        if (typeof isIssue !== 'function') return false;
        try {
            return isIssue(d) === true;
        } catch (_e) {
            return false;
        }
    };

    const roots = [];
    const members = new Map();
    for (const d of devices) {
        const id = idOf(d);
        const root = id === null ? undefined : anchors.get(id);
        if (root === undefined) {
            roots.push(d);
            continue;
        }
        if (!members.has(root)) members.set(root, []);
        members.get(root).push(d);
    }

    const groupIssue = new Map();
    for (const [root, list] of members)
        groupIssue.set(root, list.some(issue));
    const rank = d => {
        const id = idOf(d);
        return issue(d) || (id !== null && groupIssue.get(id) === true) ? 1 : 0;
    };
    const ranked = roots.map(d => ({d, r: rank(d)}));
    ranked.sort((a, b) => b.r - a.r);

    const out = [];
    const emitted = new Set();
    for (const {d} of ranked) {
        out.push(d);
        const id = idOf(d);
        if (id === null || emitted.has(id)) continue;
        emitted.add(id);
        out.push(...(members.get(id) ?? []));
    }
    return {devices: out, anchors};
}

/** The refresh never re-sorts, so a new member goes right after its root's group. */
export function groupInsertIndex(ids, id, index, anchors) {
    const list = Array.isArray(ids) ? ids : [];
    const map = anchors instanceof Map ? anchors : new Map();
    const root = map.get(id);
    if (root !== undefined) {
        const at = list.indexOf(root);
        if (at !== -1) {
            let pos = at + 1;
            while (pos < list.length && map.get(list[pos]) === root) pos++;
            return pos;
        }
    }
    let pos = Number.isInteger(index) ? Math.max(0, Math.min(index, list.length)) : list.length;
    while (pos < list.length && map.has(list[pos])) pos++;
    return pos;
}

export function groupsContiguous(ids, anchors) {
    if (!Array.isArray(ids)) return true;
    const map = anchors instanceof Map ? anchors : new Map();
    let currentRoot = null;
    for (const id of ids) {
        const root = map.get(id);
        if (root === undefined) {
            currentRoot = id;
            continue;
        }
        if (root !== currentRoot) return false;
    }
    return true;
}
