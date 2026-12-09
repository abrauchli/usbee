// SPDX-License-Identifier: GPL-3.0-or-later
// src/entry-kinds.js
//
// The decisions behind the entry kinds Phase 7 adds (KIND-01): which
// Features name each new kind, section, key and verdict family needs, the
// one gate that drops whatever the running daemon does not list, and the
// parts of the rows each new kind renders: a USB network adapter's link
// (NET-01), a monitor's connector and modes (DSP-01) and a Thunderbolt
// router's generation and class (TB-01), over Devices6 entries as
// src/wire-unpack.js leaves them.
//
// It also decides how the list groups those kinds under the USB-C port or
// Thunderbolt dock they hang off (DSP-02, TB-02): anchorOf() and
// groupOrder() below.
//
// Why a separate module: popover.js, label-table.js and device-store.js
// import gnome-shell's extension resource for gettext, so they cannot load
// under bare gjs and could only be guarded at source level. This module
// imports only charging-policy.js and link-verdict.js, which load under
// bare gjs themselves (link-verdict.js imports only the zero-import
// wire-unpack.js), so tests/entry-kinds.test.js really runs it. It returns
// tokens, numbers and filtered entries only; the gettext modules map them
// to strings and must not re-derive any of them.
//
// One gate point (D-01, D-02): gateEntries() returns a copy-on-write view of
// the store entries. The popover (list, byId map, rows) and the tile both
// read that view, so every downstream reader is gated without a flag check
// of its own. The notifier holds single entries and verdicts rather than the
// list, so it asks entryAllowed() and verdictAllowed() (through the store),
// which use the same tables (WR-03). Gate on Features only, never on
// Version (D-01).
//
// Absence means unknown (consumer spec section 2 item 11). A key that is
// missing, of the wrong type or out of range becomes null and is omitted
// from the display, never shown as 0 (D-06).

import {token} from './charging-policy.js';
import {deriveTopologyInfo, MAX_TREE_WALK} from './link-verdict.js';

// Features token per flag. kindFlags() reads exactly these names.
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
    // Phase 8 (FLT-01): the hub port over-current fault.
    ['verdictFault', 'verdict:fault'],
]);

// Entry category -> the flag it needs. `usb_device`, `hub`, `typec_port`
// and any category this build does not know are never gated here.
const CATEGORY_FLAG = new Map([
    ['display', 'display'],
    ['thunderbolt_device', 'thunderbolt'],
    ['thunderbolt_peer', 'thunderbolt'],
]);

// Verdict family -> the flag it needs. Other families are never gated here.
const FAMILY_FLAG = new Map([
    ['network', 'verdictNetwork'],
    ['display', 'verdictDisplay'],
    ['data_link', 'verdictDataLink'],
    ['cable_trust', 'verdictCableTrust'],
    ['fault', 'verdictFault'],
]);

// Keys of the `network` section that need `ethtool`.
const ETHTOOL_NETWORK_KEYS = ['adapter_max_mbps'];

// Keys of the `display` section that need `drm`. `live_mode_status` is kept:
// without `drm` the daemon reports `feature_disabled`, which reads neutrally.
const DRM_DISPLAY_KEYS = ['live_width_px', 'live_height_px', 'live_refresh_hz'];

// Network verdict codes that need `ethtool` (the adapter maximum is an
// ethtool reading).
const ETHTOOL_NETWORK_CODES = ['below_adapter_maximum'];

// A plain (non-array) object, else false.
function isDict(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// A non-empty string, else null.
function text(value) {
    return typeof value === 'string' && value !== '' ? value : null;
}

// A non-negative integer, else null.
function count(value) {
    return Number.isInteger(value) && value >= 0 ? value : null;
}

// A positive integer, else null (a pixel count of 0 is no reading).
function positiveInt(value) {
    return Number.isInteger(value) && value > 0 ? value : null;
}

// A finite number above 0, else null.
function positive(value) {
    return typeof value === 'number' && Number.isFinite(value) && value > 0
        ? value : null;
}

/**
 * The Features flags the new entry kinds and verdict families are gated on
 * (D-01).
 *
 * @param {function(string): boolean} hasFeature  Usually
 *   `name => store.hasFeature(name)`.
 * @returns {{network: boolean, verdictNetwork: boolean, ethtool: boolean,
 *   display: boolean, drm: boolean, verdictDisplay: boolean,
 *   thunderbolt: boolean, verdictDataLink: boolean,
 *   verdictCableTrust: boolean, verdictFault: boolean}}  Each exactly `hasFeature(name) === true`;
 *   all false for a non-function argument.
 */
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

// A copy of `dict` without `keys`, or `dict` itself when it holds none.
function withoutKeys(dict, keys) {
    if (!keys.some(k => k in dict)) return dict;
    const copy = {...dict};
    for (const k of keys)
        delete copy[k];
    return copy;
}

// Whether the gate keeps this verdict.
function keepVerdict(verdict, flags) {
    if (!isDict(verdict)) return true;
    const flag = FAMILY_FLAG.get(verdict.family);
    if (flag !== undefined && flags[flag] !== true) return false;
    if (verdict.family === 'network' && flags.ethtool !== true
        && ETHTOOL_NETWORK_CODES.includes(verdict.code))
        return false;
    return true;
}

// Returned by gateEntry() for an entry the gate drops. A sentinel rather
// than null, so a null element of a malformed list is kept as is.
const DROPPED = Symbol('dropped');

// One entry through the gate: DROPPED, the same object when nothing
// changed, else a shallow copy with a new `sections` object.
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

/**
 * The store entries as the running daemon's Features allow them (KIND-01,
 * D-01, D-02).
 *
 * - Category `display` needs `display`; `thunderbolt_device` and
 *   `thunderbolt_peer` need `thunderbolt`. Such entries are dropped.
 * - The `network` section needs `network`; `network.adapter_max_mbps` needs
 *   `ethtool`; the `display.live_*` size and refresh keys need `drm`
 *   (`display.live_mode_status` is kept).
 * - Verdict families `network`, `display`, `data_link`, `cable_trust` and
 *   `fault` need `verdict:network`, `verdict:display`, `verdict:data_link`,
 *   `verdict:cable_trust` and `verdict:fault`; the network code `below_adapter_maximum` also
 *   needs `ethtool`. An entry left with no verdict loses the key.
 *
 * Copy-on-write: an unchanged entry is returned as the same object, a
 * changed one as a shallow copy; the input is never mutated. Never throws:
 * a non-object entry is kept as is.
 *
 * @param {*} devices  The store's device list.
 * @param {*} flags  kindFlags() result; anything else gates everything.
 * @returns {object[]}  A new array; [] for a non-array list.
 */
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

// Categories the list shows that are not USB devices: a monitor (which may
// sit on the laptop's own HDMI port) and a Thunderbolt router or peer (the
// USB devices behind a dock are entries of their own).
const NON_USB_CATEGORIES = new Set(['display', 'thunderbolt_device', 'thunderbolt_peer']);

/**
 * Whether an entry counts toward a "USB devices" number: the tile's "N
 * devices" under the USB title (WR-05), and whether the popover header may
 * say "USB devices" rather than "devices" (D-09). Monitors and
 * Thunderbolt routers are listed but are not USB devices. Every other
 * category counts, as before Phase 7, including one this build does not
 * know; a non-object never counts.
 *
 * @param {*} entry  A store entry.
 * @returns {boolean}
 */
export function countsAsUsbDevice(entry) {
    return isDict(entry) && !NON_USB_CATEGORIES.has(entry.category);
}

/**
 * Whether the gate keeps one entry, for a reader that holds a single entry
 * rather than the list: the notifier's device-change toasts (D-02, WR-03).
 * Same tables as gateEntries(), so a toast never names an entry the popover
 * hides. A non-object entry is kept, as in gateEntries().
 *
 * @param {*} entry  A store entry.
 * @param {*} flags  kindFlags() result; anything else gates everything.
 * @returns {boolean}
 */
export function entryAllowed(entry, flags) {
    return gateEntry(entry, isDict(flags) ? flags : {}) !== DROPPED;
}

/**
 * Whether the gate keeps one verdict, for the notifier's verdict toasts
 * (D-02, WR-03). Same rules as gateEntries(): a gated family needs its
 * `verdict:*` Feature, and the network code `below_adapter_maximum` also
 * needs `ethtool`. Families this module does not gate are always kept.
 *
 * @param {*} family  The verdict family.
 * @param {*} code  The verdict code, or undefined.
 * @param {*} flags  kindFlags() result; anything else gates everything.
 * @returns {boolean}
 */
export function verdictAllowed(family, code, flags) {
    return keepVerdict({family, code}, isDict(flags) ? flags : {});
}

/**
 * The parts of a USB network adapter's Ethernet row (NET-01, D-04, D-06).
 *
 * Every field is null when its key is absent or invalid:
 * - `ifname`: a non-empty string (`network.ifname`)
 * - `speedMbps`: a finite number above 0 (`network.speed_mbps`, absent
 *   without carrier)
 * - `duplex`, `operstate`: tokens (`network.duplex`, `network.operstate`),
 *   non-empty and not `unknown`; unrecognized tokens are kept verbatim
 * - `carrier`: a boolean (`network.carrier`, absent when the interface is
 *   down)
 * - `rxErrors`, `txErrors`: non-negative integers
 *   (`network.rx_errors_count`, `network.tx_errors_count`)
 *
 * `linkDown` is true when `carrier` is false or the operstate is known and
 * not `up`, else false.
 *
 * Never throws.
 *
 * @param {*} device  A gated store entry.
 * @param {*} flags  kindFlags() result.
 * @returns {?{ifname: ?string, speedMbps: ?number, duplex: ?string,
 *   carrier: ?boolean, operstate: ?string, linkDown: boolean,
 *   rxErrors: ?number, txErrors: ?number}}  null without the `network` flag,
 *   without a `network` section, or when every field but `linkDown` is null.
 */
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

/**
 * A refresh rate as the number part of "60 Hz" (D-07): at most two
 * decimals, trailing zeros and a trailing dot dropped, so 60 reads "60",
 * 59.951 reads "59.95" and 99.98 reads "99.98". A number, not prose, so no
 * gettext here; the caller adds the unit.
 *
 * @param {*} hz  Refresh rate in hertz (type d on the wire).
 * @returns {?string}  null unless a finite number above 0.
 */
export function formatRefresh(hz) {
    if (positive(hz) === null) return null;
    return hz.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

/**
 * The parts of a monitor's rows (DSP-01, DSP-04, D-06, D-07).
 *
 * Every field is null when its key is absent or invalid:
 * - `connector`, `pnpId`: non-empty strings (`display.connector`, e.g.
 *   "DP-1"; `display.pnp_id`, e.g. "SAM")
 * - `connectorType`, `liveModeStatus`: tokens (`display.connector_type`,
 *   `display.live_mode_status`), non-empty and not `unknown`; an
 *   unrecognized token is kept verbatim (DSP-04)
 * - `maxWidth`, `maxHeight`, `liveWidth`, `liveHeight`: positive integer
 *   pixel counts (`display.max_width_px` and so on)
 * - `maxRefreshHz`, `liveRefreshHz`: finite numbers above 0
 *   (`display.max_refresh_hz`, `display.live_refresh_hz`)
 *
 * The three live values need the `drm` flag. The gate already strips them
 * without it; this is the second line of defense against a hand-built
 * entry. `liveModeStatus` is kept either way (without `drm` the daemon
 * sends `feature_disabled`, which reads neutrally, D-01).
 *
 * Never throws.
 *
 * @param {*} device  A gated store entry.
 * @param {*} flags  kindFlags() result.
 * @returns {?{connector: ?string, connectorType: ?string, pnpId: ?string,
 *   maxWidth: ?number, maxHeight: ?number, maxRefreshHz: ?number,
 *   liveModeStatus: ?string, liveWidth: ?number, liveHeight: ?number,
 *   liveRefreshHz: ?number}}  null without the `display` flag or without a
 *   `display` section.
 */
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

// The categories a Thunderbolt row belongs to.
const THUNDERBOLT_CATEGORIES = ['thunderbolt_device', 'thunderbolt_peer'];

/**
 * The parts of a Thunderbolt router's or peer's row (TB-01, D-11).
 *
 * Every field is null when its key is absent or invalid:
 * - `generation`: a positive integer (`link.tb_generation`). The daemon
 *   omits the kernel's 0 and never sends one for a peer (RESEARCH Pitfall
 *   6), so "Generation 0" can never render.
 * - `tbClass`: a token (`link.tb_class`), not `unknown`; an unrecognized
 *   class is kept verbatim
 * - `hostMaxMbps`: a finite number above 0 (`link.host_max_mbps`, only on
 *   the router attached to a Type-C port)
 * - `xdomain`: a boolean (`link.xdomain`, true for a host-to-host peer)
 *
 * Never throws.
 *
 * @param {*} device  A gated store entry.
 * @param {*} flags  kindFlags() result.
 * @returns {?{generation: ?number, tbClass: ?string, hostMaxMbps: ?number,
 *   xdomain: ?boolean}}  null without the `thunderbolt` flag, for any other
 *   category, or without a `link` section.
 */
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

// --- Grouping under a port or dock (DSP-02, TB-02) ---------------------------

// The `topology` section of an entry, when it is a dictionary, else null.
function topologyOf(entry) {
    const topology = isDict(entry) ? entry.sections?.topology : undefined;
    return isDict(topology) ? topology : null;
}

// Look an id up in the store's id map, tolerating a missing map.
function lookup(byId, id) {
    return byId !== null && typeof byId?.get === 'function'
        ? byId.get(id) : undefined;
}

// The anchor of a Thunderbolt router or peer: the Type-C port whose
// `topology.via` names the top of its chain, else that top, else null.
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
 * The id of the entry this one is listed under, or null (DSP-02, TB-02,
 * D-10, D-12).
 *
 * `topology.via` points a different way per category (usbeehive 0.13.0,
 * RESEARCH F2), so the rule is per category:
 * - `typec_port`: null. A port's `via` names the Thunderbolt router BEHIND
 *   it (downstream), so a port is only ever an anchor, never a member.
 * - `display`: its own `topology.via` (the Type-C port it runs over) when
 *   the store holds that id, else null. No anchor is guessed (D-10).
 * - `thunderbolt_device`, `thunderbolt_peer`: these carry no `via`. Walk
 *   `topology.parent_id` up to the chain top; the anchor is the Type-C port
 *   whose `topology.via` names that top, else the top itself, else null when
 *   the entry is its own top. A cycle, a chain longer than MAX_TREE_WALK or a
 *   parent the store does not hold give null.
 * - `usb_device`, `hub`: the `topology.via` of the entry or its USB tree top
 *   (deriveTopologyInfo). A dock with its own xHCI puts that on its tree top
 *   (consumer spec section 7); usbeehive 0.13.0 publishes it on no USB
 *   entry. A via naming a stored Thunderbolt router resolves to that
 *   router's own anchor (its port), falling back to the router; any other
 *   stored via is the anchor; a via the store does not hold gives null.
 *   Plain USB trees are not regrouped through `typec_port_id` (RESEARCH A2).
 * - Any other category: null.
 *
 * Ids are opaque keys: nothing here parses one, and no bus number is read.
 * Never throws.
 *
 * @param {*} device  A gated store entry.
 * @param {?Map<string, object>} byId  The gated entries by id.
 * @returns {?string}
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
        // typec_port included: its `via` is downstream.
        return null;
    }
}

/**
 * The list order with each port or dock group kept together (DSP-02, TB-02,
 * D-12).
 *
 * Each entry's anchorOf() counts only when it names another entry in
 * `devices`: an anchor a filter hid leaves its members ungrouped, at their
 * own position. An anchor that is itself a member is followed to its root,
 * so there is one indent level; that walk is bounded by MAX_TREE_WALK and a
 * visited set, and a cycle drops the membership.
 *
 * Roots are the entries that are not members, in input order. A group has
 * an issue when `isIssue` holds for its root or any member; groups with an
 * issue come first, and the sort is stable, so the issue-first rule (UI-03)
 * now applies per group. Each root is followed by its members in input
 * order.
 *
 * The result holds every input entry exactly once (a permutation). Never
 * throws for a malformed list: entries without a string id are roots.
 *
 * @param {*} devices  The filtered, gated list.
 * @param {?Map<string, object>} byId  The gated entries by id (the whole
 *   store, so a hidden entry still resolves a chain).
 * @param {function(object): boolean} isIssue  Usually hasIssue.
 * @returns {{devices: object[], anchors: Map<string, string>}}  `anchors`
 *   maps each member id to its root id.
 */
export function groupOrder(devices, byId, isIssue) {
    if (!Array.isArray(devices)) return {devices: [], anchors: new Map()};

    const idOf = d => (isDict(d) ? text(d.id) : null);
    const present = new Set();
    for (const d of devices) {
        const id = idOf(d);
        if (id !== null) present.add(id);
    }

    // Direct anchors that name another listed entry.
    const direct = new Map();
    for (const d of devices) {
        const id = idOf(d);
        if (id === null) continue;
        const anchor = anchorOf(d, byId);
        if (anchor !== null && anchor !== id && present.has(anchor))
            direct.set(id, anchor);
    }

    // Follow each anchor to its root.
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

/**
 * Where the popover's in-place refresh inserts a newly visible row (WR-02).
 *
 * The refresh never re-sorts surviving rows, so their order can differ from
 * groupOrder()'s. A new member therefore goes right after its root's group
 * (the root row and the members already listed under it), not at its index
 * in groupOrder()'s list, where it could land under an unrelated row. Any
 * other new row goes at `index`, stepped past member rows so it never
 * splits a group. A member whose root is not among `ids` falls back to the
 * same rule.
 *
 * @param {string[]} ids  The row ids as they are listed now.
 * @param {string} id  The new row's id.
 * @param {number} index  Its index in groupOrder()'s list.
 * @param {Map<string, string>} anchors  groupOrder().anchors.
 * @returns {number}  An index from 0 to ids.length.
 */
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

/**
 * Whether every member row directly follows its group: its root row, or a
 * member listed under the same root (WR-02). An indented row claims the
 * row group above it as its parent, so a member anywhere else is a false
 * statement and the popover rebuilds the list instead.
 *
 * @param {string[]} ids  The row ids as they are listed.
 * @param {Map<string, string>} anchors  groupOrder().anchors.
 * @returns {boolean}
 */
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
