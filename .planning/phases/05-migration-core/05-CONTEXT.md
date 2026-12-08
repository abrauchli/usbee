# Phase 5: Migration core - Context

**Gathered:** 2026-12-08
**Status:** Ready for planning

<domain>
## Phase Boundary

USBee v2.11.0 feature parity on `org.usbeehive.Devices6` (usbeehive 0.13.0+), reading daemon verdicts instead of deriving link/hub/charging client-side. Requirements MIG-01..MIG-11. No Devices5 path survives. Release (version bump, tag, pack) is NOT part of this phase; Phases 6-8 (battery, new entry kinds, faults/source labels) are out of scope.

</domain>

<decisions>
## Implementation Decisions

### Spec as source of truth
- The ordered change list is `/home/blk/projects/oss/usbeehive/.planning/specs/DBUS-V6-CONSUMER-SPEC.md` section 10 steps 1-10 (step 11, release, excluded); deletions in section 3; transition, version gate, mute migration and replacement `dbus-iface.xml` in section 9; wire contract in `DBUS-V6-DESIGN-SPEC.md`. Payload examples: `/home/blk/projects/oss/usbeehive/tests/dbus_v6_interface.rs` and `tests/golden/`. The spec decisions are locked; where the spec is silent the choices below apply.
- Interface name `org.usbeehive.Devices6`, `MIN_USBEEHIVE_VERSION` `'0.13.0'`, `IFACE_GENERATION` 6 (MIG-01, MIG-02).
- GSettings `verdict-mutes` (`a(sss)`: id, family, headline) and `verdict-mutes-migrated` per consumer spec 9.2; `port-mutes` and `data-rate-mutes` marked deprecated in the schema, never deleted (**Reversibility:** one-way for users, kept so rollback and the one-time migration still work).

### Constraints from CLAUDE.md
- Pure GJS, no `/sys` or udev access, documented Shell API only, all user-visible strings through gettext (regenerate `.pot` with the exact command in CLAUDE.md when strings change), GSettings namespace `org.gnome.shell.extensions.usbee`.
- Add `CHANGELOG.md` `[Unreleased]` entries; do not bump versions or tag.
- Do not run `gnome-extensions install --force` (the dev install may be a symlink into this repo). Do not restart the user's Shell or real usbeehived.

### Decided autonomously
- [Testing] Q: "How to verify against a live daemon?" -> Selected: "Use `dbus-run-session` with a private daemon only if a >= 0.13.0 `usbeehived` is available (installed one is 0.12.0; try `cargo run` in ../usbeehive); otherwise rely on golden payloads and note the gap" - inferred, reversible, test-approach only.
- [Rendering] Q: "Visual checks of popover and tile?" -> Selected: "Structural unit checks in tests/; Shell-restart visual review recorded as human UAT" - inferred, no human block.
- [Notifications] Q: "Toast text for device-change events?" -> Selected: "Title from event `members`, body per existing v2.11.0 wording, all via gettext" - inferred from success criterion 4, reversible wording.
- [Helper placement] Q: "Where does the unpack helper live?" -> Selected: "New zero-import module under src/ (consumer spec 5)" - reversible file layout.
- [Mute migration trigger] Q: "Where does migration run?" -> Selected: "At notifier construction in extension enable path and in prefs.js, idempotent via `verdict-mutes-migrated`" - spec 9.2 allows either; inferred, reversible.

### Claude's Discretion
All other internal naming, file splitting and test organization within the constraints above.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `usbee@bitcreed.us/src/`: dbus-client.js, device-store.js, link-verdict.js, notifier.js, notify-policy.js, property-policy.js, label-table.js, popover.js, tile.js, device-icon.js, daemon-status.js; `prefs.js`, `extension.js`.
- Tests in `tests/`: daemon-status, dbus-client, forward-compat, service-probe.

### Established Patterns
- ESM GJS modules, `Gio.DBusProxy.makeProxyWrapper` with inlined `IFACE_XML` kept byte-equal to `dbus-iface.xml`.

### Integration Points
- Daemon appearance/disappearance via name watch; store -> tile/popover/notifier.

</code_context>

<specifics>
## Specific Ideas

Success criteria in ROADMAP.md Phase 5 (items 1-5) are the acceptance bar; a repo-wide search for `Devices5` (sources, prefs.js, tests) must come back empty.

</specifics>

<deferred>
## Deferred Ideas

Daemon-side `tier` hint per key and a hub-depth over-limit verdict (consumer spec section 11); Phases 6-8 scope.

</deferred>
