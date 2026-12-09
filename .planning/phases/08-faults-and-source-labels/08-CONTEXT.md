# Phase 8: Faults and source labels - Context

**Gathered:** 2026-12-08
**Status:** Ready for planning
**Mode:** `--auto` (decisions below are inferred from the design spec and planning artifacts; marked *inferred*)

<domain>
## Phase Boundary

Requirements FLT-01, FLT-02, SRC-01, SRC-02, plus the Phase 7 review fix WR-05 (header count). Gated on `Features` through `store.hasFeature()`. The `over_current` verdict goes through the existing single verdict notification path; `kernel.over_current_count` renders in the detail panel; the `sources` section produces small captions on values that are claims. No version bump, CHANGELOG release section, tag or push (coordinator does that).
</domain>

<decisions>
## Implementation Decisions

### Faults
- **D-01:** `fault`/`over_current` (`warning`) needs no new notification machinery. It flows through `notify-policy.js` and `dbus-client.js` exactly like charging/cable_trust/data_rate warnings, keyed on (`id`, `family`) and mutable via `verdict-mutes`. Verify the verdict gate (`verdictAllowed`) admits `fault`/`over_current` and fix it if not. *inferred*
- **D-02:** Add a `fault` + `over_current` branch to `verdictNotificationText` in `verdict-text.js`: gettext title naming the port or device ("... - Over-current fault"), body from the `over_current_count` fact where present (ngettext), else the daemon's advisory text. `reenumerated` (`notice`) stays unhandled: not a warning, no notification (out of scope). *inferred*
- **D-03:** `kernel.over_current_count` renders in the detail panel through the existing label table / property policy as a default-tier row with a label (e.g. "Over-current events"), only when the key is present; absent key means no row. `kernel.reenumeration_count` is not required; leave it technical-tier. *inferred*
- **D-03a (amendment, inferred, from RESEARCH A1):** a count of 0 renders under technical details only (the daemon publishes 0 on nearly every USB device); a count above 0 renders in the default panel. The key renders whenever present, so FLT-02 holds. Likewise the fault body without a count is a fixed gettext sentence, not daemon text (A4).
- **D-04:** Mute management UI in prefs lists mutes generically by (id, family); confirm a `fault` mute lists and unmutes with a readable family label (add a label if the prefs list maps families by a table).

### Source labels
- **D-05:** Source captions only when `store.hasFeature('sources')` is true AND the device's `sections.sources['section.key']` holds a known token. Unknown token, absent `sources`, a non-string value, or a feature not listed: no caption, no error, no log. *(SRC-02)*
- **D-06:** Token to caption (gettext, short, lowercase-ish, dim style class consistent with existing captions): `emarker_claim` "e-marker claim", `charger_claim` "charger claim", `negotiated` "negotiated", `measured` "measured", `descriptor` "from descriptor", `database` "from database", `kernel` "from kernel". A pure mapping function in an existing or new small module (e.g. `property-policy.js` or `label-table.js`), unit-testable without the Shell. *inferred*
- **D-07:** Where captions go: (a) generic property-loop rows (value gets a caption suffix/sub-label for the labeled key); (b) dedicated rows whose value comes from a labeled key: cable rating rows (`cable.*`), charger/PDO and requested/contract power rows, link speed, battery capacity, vendor. Priority is claim-vs-measurement clarity: cable and charger rows MUST be captioned; the rest captioned where the dedicated row has a single clear labeled key. Do not caption `typec.*`, `topology.*`, `trust.*`, verdicts or any key not in `sources`. The captions are display-only and never change tile text, notification text, or sorting. *inferred*
- **D-08:** Caption presentation: appended in a muted `St.Label` style class (reuse existing dim/caption class) or a second line of the row's detail text, whichever the existing row builders support with least change; no new widget kinds, no private Shell API.

### WR-05 header count
- **D-09:** The popover header counts every row the list shows (`devices.length` after gating). Wording *inferred*: when all rows count as USB devices (`countsAsUsbDevice`) keep the existing text ("1 USB device" / "%d USB devices"); otherwise use the neutral "1 device" / "%d devices". Use `ngettext` with proper plural forms for both pairs. Tile Tier 3 (title "USB", subtitle "N devices") keeps counting USB only, since its title says USB. Update the .pot with the exact CLAUDE.md command and the existing tests asserting the USB-only count.

### Claude's Discretion
Module placement, exact label strings, caption style class, test layout, plan split.

</decisions>

<canonical_refs>
## Canonical References

- `.planning/ROADMAP.md` Phase 8 section; `.planning/REQUIREMENTS.md` FLT-01/02, SRC-01/02
- `.planning/MILESTONE-INPUT-usbeehive-0.13-handover.md` (Faults, Source labels rows)
- `/home/blk/projects/oss/usbeehive/.planning/specs/DBUS-V6-DESIGN-SPEC.md` section 4.21 (tokens, labeled keys table), section 7 (fault family, `over_current`), section 5
- `/home/blk/projects/oss/usbeehive/CHANGELOG.md` 0.13.0; `/home/blk/projects/oss/usbeehive/tests/dbus_v6_interface.rs`, `tests/golden/`
- `.planning/phases/07-new-entry-kinds/07-REVIEW.md` WR-05; `07-CONTEXT.md` for gating conventions
- `CLAUDE.md` (project): gettext, .pot regeneration command, GJS/EGO constraints
</canonical_refs>

<code_context>
## Existing Code Insights

- `src/device-store.js`: `hasFeature(name)`, `deriveTileText` Tier 3 (USB-only count via `countsAsUsbDevice`)
- `src/entry-kinds.js`: `countsAsUsbDevice`, `kindFlags`, `gateEntries`, `verdictAllowed`
- `src/popover.js`: header counts at the two `count: devices.filter(countsAsUsbDevice)` sites; `buildPropertyLoop`; dedicated blocks
- `src/tile.js`: `_setHeader(n, issues)`
- `src/verdict-text.js`: `verdictNotificationText` family branches
- `src/notify-policy.js`, `src/notifier.js`, `src/dbus-client.js`: single verdict path and mutes
- `src/property-policy.js`, `src/label-table.js`: tiers and labels
- Tests in `tests/*.test.js` (plain node scripts, `check()` helpers)
</code_context>

<specifics>
- Captions mirror the usbeehive CLI's `[charger claim]` / `[negotiated]` idea.
</specifics>

<deferred>
## Deferred Ideas

- `reenumerated` notice notification; `kernel.reenumeration_count` row (not in FLT-01/02)
- Human UAT of Phases 5-8 popover visuals on a live Shell (deferred in STATE.md)
</deferred>

---
*Phase: 08-faults-and-source-labels*
*Context gathered: 2026-12-08 (auto)*
