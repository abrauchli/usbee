<!-- GSD:project-start source:PROJECT.md -->
## Project

**USBee**

USBee is a GNOME 46+ Quick Settings indicator that shows, at a glance,
what each attached USB device and USB-C port can actually do — link
speed, USB version, power draw, charging diagnostics, and (where the
hardware exposes it) live wattage. It is the GNOME-side companion to
the [`usbeehive`](https://github.com/) daemon (sibling project at
`../usbeehive`) and a clone-in-concept of the macOS menu-bar app
[WhatCable](https://github.com/darrylmorley/whatcable).

**Core Value:** A GNOME-native, glanceable answer to "is this the fast port?" and
"why is my laptop charging slowly?" — without opening a terminal.

### Constraints

- **License**: GPL-3.0 (matches GNOME ecosystem norms and EGO
  expectations) — *not* the more-permissive license of `usbeehive`
- **Min GNOME**: 46 (modernised Quick Settings API; Ubuntu LTS
  baseline)
- **UI toolkit**: GTK4 + libadwaita 1.5+ if any GTK code is needed;
  otherwise GJS / Shell extension JS for the Shell-extension surface
- **Architecture rule**: All USB knowledge flows through usbeehive
  via D-Bus. USBee performs no `/sys` or udev access of its own
- **Heavy lifting belongs in `usbeehive`**, not USBee. If a desired
  capability would require non-trivial logic in the indicator, push
  the work upstream into the daemon and consume the result via D-Bus
- **Settings**: `GSettings` schema `org.gnome.shell.extensions.usbee`
  (not TOML / not ad-hoc dotfile). The `org.gnome.shell.extensions.*`
  namespace is mandated by EGO's `shexli` lint for extension settings
  schemas (renamed from the project's own `us.bitcreed.usbee` in quick
  task 260514-mq0 on 2026-05-14).
- **i18n**: English strings only for v1, but every user-visible
  string must go through gettext
- **Distribution**: USBee is *not currently submitted* to
  extensions.gnome.org. Releases end at the GitHub Release. The
  EGO-derived rules above and below — no bundled binaries, no minified
  or obfuscated JS, documented API surface only — are kept anyway, so
  that submission remains possible and because each is good practice
  in its own right.
<!-- GSD:project-end -->

<!-- GSD:stack-start source:research/STACK.md -->
## Technology Stack

## Headline Recommendation
- Confidence: **HIGH**
- Two independent constraints force this verdict:
## Recommended Stack
### Core Technologies
| Technology | Version | Purpose | Why Recommended |
|------------|---------|---------|-----------------|
| **GJS (SpiderMonkey)** | gjs 1.80+ (ships with GNOME 46) | Implementation language — ECMAScript modules via GObject Introspection | The only supported language for code running inside `gnome-shell`. ESM-only since GNOME 45 (`import` statements, no `imports.*`). Has direct access to every Gio/GLib/St/Clutter API via gi:// URIs. |
| **GNOME Shell Extension API** | shell-version `"46"`, `"47"`, `"48"` | Extension lifecycle, `enable()`/`disable()`, settings access | Modern `Extension`-class pattern (default-exported subclass from `resource:///org/gnome/shell/extensions/extension.js`). Mandatory since GNOME 45. |
| **`QuickSettings.SystemIndicator`** | resource://…/ui/quickSettings.js (GNOME 46+) | Hosts the indicator icon + Quick Settings items | Canonical 2026 pattern. Replaces the legacy `addQuickSettingsItems` helper. Registered with `Main.panel.statusArea.quickSettings.addExternalIndicator(indicator)`. |
| **`QuickSettings.QuickMenuToggle`** | resource://…/ui/quickSettings.js (GNOME 46+) | The clickable tile + popover for the device list | Exactly matches the Wi-Fi / Bluetooth / Sound UX the project goals call for. Built-in header via `menu.setHeader(icon, title, subtitle)`. |
| **`PopupMenu.PopupMenuSection`** | resource://…/ui/popupMenu.js | Dynamic device list inside the toggle's menu | Allows `removeAll()` + repopulate when `DeviceAdded`/`DeviceRemoved` fires. Same pattern GNOME Shell's own `js/ui/status/network.js` and `bluetooth.js` use. |
| **`Gio.DBusProxy`** (via `makeProxyWrapper`) | Gio 2.80+ (GLib bundled with GNOME 46) | D-Bus client for `org.usbeehive.Devices1` on the session bus | First-class D-Bus support in GJS. `makeProxyWrapper(xml)` produces a typed class with `MethodRemote()` async wrappers and `connectSignal()` for signals. Caches properties; `g-properties-changed` notifies on change. |
| **`Gio.DBusWatchName`** (`Gio.bus_watch_name`) | Gio 2.80+ | Detect when `org.usbeehive.Devices1` appears / disappears | Required for the "daemon not running" empty state and auto-light-up. Native primitive — no polling. |
| **`MessageTray.Source` + `MessageTray.Notification`** | resource://…/ui/messageTray.js | Desktop notifications for `CapabilityDegraded` events | The documented extension API. Supports actions (the "Don't notify for this port" button). `Gio.Notification` is for standalone GTK apps with a `.desktop` file — wrong tool for an extension. |
| **`Extension.getSettings()` (GSettings)** | Provided by base `Extension` class | Persisting per-port mute preferences under `org.gnome.shell.extensions.usbee` | One call returns a `Gio.Settings` bound to the extension's compiled schema. Native — visible in `dconf-editor`, Flatpak-safe. |
| **`gettext` (from extension module)** | bundled | i18n scaffolding for v1 English-only strings | `import {Extension, gettext as _} from '…/extension.js'`. Auto-initialised when `gettext-domain` is set in `metadata.json`. |
### Supporting Libraries (also via GI, no npm)
| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| **St** (Shell Toolkit) | bundled w/ GNOME Shell 46+ | Custom widgets inside the Quick Settings menu (icon labels, two-line text rows, status badges) | When `PopupImageMenuItem` is insufficient (e.g. wattage badge on the right of a device row). St is the Clutter-based toolkit Shell uses internally. |
| **GLib** | 2.80+ | `GLib.Variant` packing for D-Bus args; `GLib.timeout_add` for any throttled refresh | Required for D-Bus method arguments and any deferred-callback work. |
| **GObject** | 2.80+ | `GObject.registerClass` for the `SystemIndicator` / `QuickMenuToggle` subclasses | Mandatory — Shell rejects non-registered GObject subclasses. |
| **Gtk 4.14 + Adw 1.5** | only in `prefs.js` | Preferences window UI (per-port mute toggles list) | Used **only** inside `prefs.js`, which runs in its own process (`gnome-shell-extension-prefs`), not in the Shell. `import Gtk from 'gi://Gtk?version=4.0'` + `import Adw from 'gi://Adw'`. The Shell extension itself does NOT depend on GTK. |
### Development Tools
| Tool | Purpose | Notes |
|------|---------|-------|
| **`gnome-extensions`** CLI | Scaffold, pack, install, enable, disable | Ships with `gnome-shell`. `gnome-extensions create --template`, `gnome-extensions pack`, `gnome-extensions install --force`. Auto-compiles schemas on install (since GNOME 44). |
| **`glib-compile-schemas`** | Compile `schemas/*.gschema.xml` → `schemas/gschemas.compiled` | Needed for local dev when not installing via the CLI. Auto-handled in `pack`. |
| **`xgettext`** + **`msgfmt`** | Extract `.pot`, compile `.mo` files | Standard gettext toolchain. Do **not** improvise the invocation — use the exact one in **Release Process → Regenerating the translation template**: the input order is load-bearing and the command deliberately passes no `--package-version`. |
| **`dbus-monitor`** / **`busctl`** | Debug `org.usbeehive.Devices1` signals during dev | `busctl --user monitor org.usbeehive.Devices1`. |
| **Looking Glass** (`Alt+F2` → `lg`) | Inspect live extension state, eval JS in the Shell | Indispensable for debugging. |
| **`journalctl --user -f /usr/bin/gnome-shell`** | Live extension logs | `console.log()` and stack traces from extensions land here. |
| **ESLint with `eslint-config-gjs`** (optional) | Style + lint | Used by GNOME Shell itself. Not mandatory for EGO but recommended. |
| **TypeScript with `@girs/*` typings** (optional) | Type-checking against GI bindings | Allowed if transpiled to readable JS for submission (EGO requires reviewable JS, no minification). |
## Installation / Project Layout
### `metadata.json` (target shape)
### Common development loop
# Scaffold (one-time)
# Iterate
# Log out + log back in (Xorg: Alt+F2 → r works, Wayland: full re-login)
# Debug
## Alternatives Considered
| Recommended | Alternative | When to Use Alternative |
|-------------|-------------|-------------------------|
| **Pure GJS extension** | Hybrid: GJS tile + Rust user-service binary owning the popover UI | **Never, for this project.** The popover lives in `gnome-shell`'s process; a Rust binary cannot inject widgets into it. The hybrid only makes sense if you also abandon Quick Settings and accept an Adwaita app window — which contradicts the project goal. |
| **Pure GJS extension** | Pure Rust standalone Adwaita app (`gtk4-rs` + `libadwaita-rs` + `zbus` + `tokio` + `relm4` or `async-std`) | When you want a launcher-style app, not a Quick Settings tile. Explicit non-goal in `PROJECT.md` ("Standalone window or full app shell — Quick Settings + popover is the whole UI"). |
| **GNOME 46+ Quick Settings** | Top-panel `PanelMenu.Button` (legacy panel indicator) | If you needed to support GNOME 42–44. We don't — `PROJECT.md` pins min GNOME 46. The modern QuickSettings tile is the user-visible answer to "matches Wi-Fi/Bluetooth UX". |
| **`Gio.DBusProxy.makeProxyWrapper`** | Hand-rolled `Gio.DBusProxy` subclass / raw `Gio.DBusConnection.call()` | If the introspection XML is missing or has unstable types. `usbeehive` already publishes a stable XML interface description — wrapper is the right tool. |
| **`MessageTray.Source/Notification`** | `Gio.Notification` + `Gio.Application.send_notification()` | Standalone GTK apps with a `.desktop` ID. An extension does not have its own GApplication identity inside the Shell process. |
| **GSettings (`org.gnome.shell.extensions.usbee`)** | TOML under `$XDG_CONFIG_HOME/usbee/config.toml` | Never — `PROJECT.md` constraint pins GSettings. Also: GSettings is Flatpak-safe and visible in dconf-editor. |
| **`tokio` (Rust)** | `async-std` (Rust) | Only relevant if a Rust binary existed. It doesn't. GJS uses GLib's main loop — there is no choice to make. |
## What NOT to Use
> The EGO-review language in this table is **prospective**. USBee is not
> currently submitted to extensions.gnome.org, so no reviewer is
> rejecting anything today. The rules are kept because each stands on
> its own merits and because keeping them leaves submission possible at
> zero cost — read "EGO reviewers will reject it" as "this would block
> submission, and is a bad idea regardless".

| Avoid | Why | Use Instead |
|-------|-----|-------------|
| **A bundled Rust / C / Go binary inside the EGO zip** | EGO review guidelines: *"Extensions MUST NOT include binary executables or libraries."* Rejected on submission. | All logic in `usbeehive` (already a separate process). If something is missing from the D-Bus surface, add it upstream — per the user's explicit project rule. |
| **`gtk4-rs` / `libadwaita-rs` / `zbus` / `tokio`** *for the tile itself* | They cannot run inside `gnome-shell`. They would only power a separate Rust binary, which (a) can't be on EGO, (b) duplicates effort with `usbeehive`, (c) the user explicitly said don't put heavy logic in the indicator. | GJS + `Gio.DBusProxy` + St/Clutter widgets inside the tile. |
| **Legacy `imports.*` import system** | Removed from `gnome-shell` 45+. Targeting 46 means ESM only. | `import X from 'gi://X'`, `import * as Main from 'resource:///org/gnome/shell/ui/main.js'`. |
| **Legacy `init()` + `enable()` + `disable()` top-level functions** | GNOME 45+ replaced with default-exported `Extension` subclass. | `export default class USBeeExtension extends Extension { enable() {…} disable() {…} }` |
| **`addQuickSettingsItems` helper / `QuickSettingsMenu._addItems`** | Legacy pre-46 helper, deprecated by `addExternalIndicator(indicator, [position])` + `SystemIndicator.quickSettingsItems`. | Modern `SystemIndicator` + `addExternalIndicator` pattern. |
| **`libappindicator` / `AppIndicator` / `XEmbed` system tray** | Removed from GNOME Shell years ago; only works via 3rd-party AppIndicator extension; not a "first-class Quick Settings UX". | Native Quick Settings tile. |
| **`gnome-shell-extension-prefs` legacy preferences pattern (GtkBuilder + GtkBox without Adw)** | Looks foreign next to other GNOME 46 extension prefs. | `Adw.PreferencesPage` + `Adw.PreferencesGroup` + `Adw.SwitchRow` / `Adw.ActionRow`. |
| **Private `St.*` / `Main.panel._*` internals beyond the documented Quick Settings API** | Breaks across releases; EGO reviewers flag it; you'll re-port every 6 months. | The documented `QuickSettings`/`PopupMenu`/`MessageTray` surface from `gjs.guide`. |
| **`Gio.Notification` from inside the extension** | Designed for GTK apps with their own `.desktop` ID; semantics are wrong in-shell. | `MessageTray.Source` + `MessageTray.Notification`. |
| **Synchronous `Gio.DBusProxy.new_for_bus_sync` on the main thread** | Blocks `gnome-shell` — the whole desktop freezes. EGO reviewers reject this. | `await Gio.DBusProxy.new_for_bus(…)` or `makeProxyWrapper` with the async constructor. |
| **String concatenation for user-visible strings** | Breaks gettext; reviewer-flagged. | `_('Charging slower than expected on %s').format(portName)` |
| **Minified / obfuscated / AI-slop JavaScript** | EGO reviewers will reject it. New 2025 rule explicitly bans AI-generated submissions. | Human-readable, reasonably-structured, single-author-style JS. |
| **Bundling polling timers shorter than ~1s for D-Bus reads** | Battery drain on idle. | Drive UI from `DeviceAdded` / `DeviceRemoved` / `CapabilityDegraded` *signals*. Snapshot only on tile-open or after `NameOwnerChanged`. |
## Stack Patterns by Variant
- Update the XML interface description embedded in `lib/dbus.js`.
- Regenerate the proxy by re-running `Gio.DBusProxy.makeProxyWrapper(NEW_XML)`.
- Wire a new `proxy.connectSignal('NewSignal', cb)` or read via cached property.
- No build step required — GJS picks up the new file on Shell restart.
- Ship that capability as a **separate Flatpak app** with its own D-Bus name on the session bus.
- USBee still stays pure-GJS; it just talks to two D-Bus services instead of one.
- Do **not** try to smuggle a binary into the packed zip — it cannot run in the Shell process, and it would foreclose EGO submission.
- Modern Quick Settings (`SystemIndicator` / `addExternalIndicator`) exists from 45 onward, but several method signatures changed in 46. Test under 45 explicitly before adding `"45"` to `shell-version`.
- Currently out of scope — `PROJECT.md` pins min 46.
- Reuse `lib/dbus.js` semantics in a thin Rust wrapper around `zbus` (same XML).
- The GJS extension and a hypothetical Rust app remain independent — they share an interface, not code.
## Version Compatibility
| Package | Compatible With | Notes |
|---------|-----------------|-------|
| GNOME Shell 46 | gjs 1.80, GLib 2.80, GTK 4.14 (prefs only), libadwaita 1.5 (prefs only) | Ubuntu 24.04 LTS baseline, Fedora 40, Arch rolling. Modern Quick Settings API. |
| GNOME Shell 47 | gjs 1.82, GLib 2.82, GTK 4.16 (prefs only), libadwaita 1.6 (prefs only) | Fedora 41, Ubuntu 24.10, Arch rolling. Toggle groups, dialog redesign — extension code unaffected. |
| GNOME Shell 48 | gjs 1.84, GLib 2.84, GTK 4.18, libadwaita 1.7 (prefs only) | Fedora 42, Ubuntu 25.04. **Verify in QA before claiming compatibility in `shell-version`** — minor API additions only, but worth a smoke test. |
| `metadata.json` `shell-version` | Array of major version strings | `["46", "47", "48"]` — no minor numbers. EGO accepts multi-version packages. |
| `gettext-domain` in `metadata.json` | Any UUID-shaped string | Convention: same as `uuid`. Auto-initialises gettext at extension load. |
| `settings-schema` in `metadata.json` | A schema id present under `schemas/*.gschema.xml` | Lets `Extension.getSettings()` return the right `Gio.Settings` without arguments. |
## Confidence Notes
- **HIGH** — pure-GJS verdict. Anchored in two independent hard constraints (EGO no-binary rule + project's "no heavy lifting in indicator" rule) plus a UI-architecture reality (the Shell process hosts the tile widget tree). All three converge on the same answer.
- **HIGH** — GNOME 46 Quick Settings API surface (`SystemIndicator`, `QuickMenuToggle`, `addExternalIndicator`). Documented on the canonical `gjs.guide`.
- **HIGH** — D-Bus client pattern via `Gio.DBusProxy.makeProxyWrapper`. Mature since GNOME 3 era, ESM-import-only is the only change for 45+.
- **HIGH** — `MessageTray` is the correct notification surface for extensions; `Gio.Notification` is not.
- **HIGH** — EGO review rule on binaries (verified against the official guidelines page on gjs.guide).
- **MEDIUM** — Exact GJS / GLib / GTK versions per GNOME release. These move on a 6-month cadence; numbers above are nominal and should be re-verified against `release.gnome.org/<n>/` when targeting a specific minor.
## Sources
- [Quick Settings | GNOME JavaScript (gjs.guide)](https://gjs.guide/extensions/topics/quick-settings.html) — `SystemIndicator`, `QuickMenuToggle`, `addExternalIndicator`. **Authoritative.**
- [Imports and Modules | GNOME JavaScript](https://gjs.guide/extensions/overview/imports-and-modules.html) — ESM import patterns for GNOME 45+.
- [Port Extensions to GNOME Shell 45 | GNOME JavaScript](https://gjs.guide/extensions/upgrading/gnome-shell-45.html) — Migration to ESM, `Extension` class, `gettext-domain` in metadata.
- [Anatomy of an Extension | GNOME JavaScript](https://gjs.guide/extensions/overview/anatomy.html) — `metadata.json` fields.
- [D-Bus | GNOME JavaScript](https://gjs.guide/guides/gio/dbus.html) — `Gio.DBusProxy`, `makeProxyWrapper`, async constructors, name-watching.
- [Notifications | GNOME JavaScript](https://gjs.guide/extensions/topics/notifications.html) — `MessageTray.Source` / `Notification` for extensions.
- [Popup Menu | GNOME JavaScript](https://gjs.guide/extensions/topics/popup-menu.html) — `PopupMenuSection`, `PopupImageMenuItem`, `PopupSwitchMenuItem`, ornaments.
- [Preferences | GNOME JavaScript](https://gjs.guide/extensions/development/preferences.html) — GSettings, schema compile, `Extension.getSettings()`.
- [Translations | GNOME JavaScript](https://gjs.guide/extensions/development/translations.html) — `gettext as _` from extension module, `xgettext`, `String.prototype.format()`.
- [GNOME Shell Extensions Review Guidelines](https://gjs.guide/extensions/review-guidelines/review-guidelines.html) — **No binary executables.** No minification. JS only. **Authoritative for EGO.**
- [Notifications in 46 and beyond — GNOME Shell & Mutter blog](https://blogs.gnome.org/shell-dev/2024/04/23/notifications-46-and-beyond/) — Distinction between `Gio.Notification`, XDG Notification, and XDG Portal.
- [Extensions in GNOME 45 — GNOME Shell & Mutter blog](https://blogs.gnome.org/shell-dev/2023/09/02/extensions-in-gnome-45/) — Rationale for the ESM migration.
- [GNOME 46 Release Notes — Developers](https://release.gnome.org/46/developers/) — GTK 4.14, libadwaita 1.5 baseline.
- [GNOME 47 Release Notes](https://release.gnome.org/47/) — Toggle groups, dialog redesign.
- [Gio.DBusProxy reference (gjs-documentation)](http://webreflection.github.io/gjs-documentation/Gio-2.0/Gio.DBusProxy.html) — `g-signal`, `g-properties-changed`.
- [GJS DBusClient example (GNOME Wiki Archive)](https://wiki.gnome.org/Gjs/Examples/DBusClient) — Concrete `makeProxyWrapper` walkthrough.
- [gnome-shell-extension-examples — Settings](https://gnome-shell-extension-examples.readthedocs.io/en/latest/gsettings1.html) — `schemas/` directory layout, `glib-compile-schemas`.
<!-- GSD:stack-end -->

<!-- GSD:conventions-start source:CONVENTIONS.md -->
## Conventions

Conventions not yet established. Will populate as patterns emerge during development.
<!-- GSD:conventions-end -->

<!-- GSD:architecture-start source:ARCHITECTURE.md -->
## Architecture

Architecture not yet mapped. Follow existing patterns found in the codebase.
<!-- GSD:architecture-end -->

## Release Process

USBee is a pure GJS GNOME Shell extension. It keeps the EGO rule against
bundled binaries (see **Distribution status** below), so there is no
Rust/C/Go build step and no crates.io / cargo publish path. The release
artifact is a single `.shell-extension.zip` built by
`gnome-extensions pack`.

### Distribution status

**USBee is not currently published on extensions.gnome.org.** A release
ends at the GitHub Release created by `.github/workflows/release.yml`;
users install the attached zip with `gnome-extensions install`.

The EGO-derived constraints are nevertheless kept, deliberately: no
bundled binaries, no minified or obfuscated JavaScript, and only the
documented API surface (no private `St.*` / `Main.panel._*` internals).
Each is good practice on its own merits — a binary could not run in the
Shell process anyway, unreadable JS is unreviewable by anyone, and
private internals break every six months — and keeping them costs
nothing while leaving submission possible should it ever be wanted. CI
runs EGO's `shexli` lint for the same reason
(`.github/workflows/ci.yml`).

Read every EGO reference in this document in that light: a standard the
project holds itself to, not a review it is undergoing.

Version fields in `usbee@bitcreed.us/metadata.json`:
- `version` — monotonic integer, EGO's required shape for the field.
  Increment by 1 per release. Unrelated to semver.
- `version-name` — human-facing semver string. Bumped per release.

### Packing and local install (development)

The pack invocation is *not* a bare `gnome-extensions pack` — the
sources live in subdirectories that pack does not pick up on its own.
`.github/workflows/release.yml` is the source of truth; keep this
command and that workflow step identical:

```sh
gnome-extensions pack usbee@bitcreed.us \
  --podir=../po \
  --extra-source=src \
  --extra-source=icons \
  --extra-source=stylesheet-dark.css \
  --extra-source=stylesheet-light.css \
  --force
```

- `--extra-source=src` is mandatory. By default pack bundles only
  `extension.js`, `prefs.js`, `metadata.json`, `stylesheet.css`,
  `schemas/` and `locale/` — every module under `src/` is dropped
  without it.
- `dbus-iface.xml` is intentionally *not* packed. The interface XML the
  extension actually uses is the inlined `IFACE_XML` literal in
  `src/dbus-client.js`; the file at the extension root is the reference
  copy kept byte-equal to it (less the doctype).
- **A wrong `--extra-source` path is silently ignored.** Pack exits 0
  and prints nothing, so a broken zip looks exactly like a successful
  one. Always confirm the contents before installing:

  ```sh
  unzip -l usbee@bitcreed.us.shell-extension.zip
  ```

  As of quick task 260910-myu a correct zip has **25 entries / ~231 KB**
  uncompressed (14 modules under `src/`). A zip that lost `src/` has
  **10 entries / ~29 KB** — that is the failure signature. The entry
  count grows with every module added under `src/`; the `src/` prefix
  appearing at all is the real signal, so check for it rather than
  pattern-matching the total.

Install the built zip for the current user:

```sh
gnome-extensions install --force usbee@bitcreed.us.shell-extension.zip
```

> **`--force` deletes through a symlinked dev install — verified
> 2026-09-10, quick task 260910-hrj.** If
> `~/.local/share/gnome-shell/extensions/usbee@bitcreed.us` is a symlink
> to this repo's `usbee@bitcreed.us/` (the symlinked-checkout dev setup
> used for e.g. PaperWM), `install --force` removes the *contents of the
> symlink's target* before unpacking, then replaces the symlink with a
> real directory. That wipes the repo's extension sources — every `.js`
> under `src/`, `metadata.json`, `schemas/`, `icons/`, the lot. Recovery
> is `git checkout -- 'usbee@bitcreed.us/'`, which loses any uncommitted
> work in that tree. Check the destination before installing:
>
> ```sh
> ls -ld ~/.local/share/gnome-shell/extensions/usbee@bitcreed.us
> ```
>
> If it is a symlink, either skip the install entirely (the symlink
> already makes the working tree live at next login) or `rm` just the
> symlink first — never `rm -rf` it, which follows it into the repo.

`install` compiles `schemas/gschemas.compiled` itself; no separate
`glib-compile-schemas` run is needed. Verify what actually landed on
disk rather than trusting the CLI:

```sh
grep '"version' ~/.local/share/gnome-shell/extensions/usbee@bitcreed.us/metadata.json
```

The **preferences window can be tested without restarting the Shell** —
it runs in its own process, `org.gnome.Shell.Extensions`, and loads
`prefs.js` from disk. `gnome-extensions prefs usbee@bitcreed.us` opens
it and its errors land in `journalctl --user`. One trap: that process is
D-Bus-activated and *persists* after the window closes, with the ESM
modules cached, so a second launch after a reinstall silently re-runs
the old code. Kill it first:

```sh
pkill -f org.gnome.Shell.Extensions
```

This is the only surface that can be verified end-to-end mid-session;
the popover needs a Shell restart (quick task 260910-myu).

`gnome-extensions info usbee@bitcreed.us` keeps reporting the
*previously loaded* version until the Shell restarts — it reads live
in-process metadata, not the disk. A stale version there right after an
install is expected, not a failed install. Restart the Shell to pick up
the new code (Xorg: `Alt+F2` → `r`; Wayland: full re-login).

### Regenerating the translation template

`po/usbee@bitcreed.us.pot` is regenerated whenever user-visible strings
change, not on a release schedule. The invocation is exact:

```sh
xgettext --from-code=UTF-8 --package-name=USBee \
  -o po/usbee@bitcreed.us.pot \
  usbee@bitcreed.us/prefs.js usbee@bitcreed.us/src/*.js
```

- **Input order is load-bearing.** `prefs.js` must come first. Listing
  `src/*.js` first reorders every msgid block and fabricates a
  several-hundred-line diff (verified in quick task 260910-nge).
- **There is deliberately no `--package-version`.** The header therefore
  reads `Project-Id-Version: USBee`, with no version number, and *that
  is the intended state — do not "fix" it by adding one back.*
  `Project-Id-Version` is free-form metadata that `msgfmt` and the
  gettext runtime never read; it exists so translation platforms
  (Weblate, Transifex, Damned Lies) can label an upload. USBee is
  English-only, is on no translation platform, and is not submitted to
  EGO, so nothing in this repo or its CI consumes the field. Carrying a
  version there only creates a value that every release must remember to
  bump — and it already drifted once, sitting at `2.7.1` while
  `metadata.json` said `2.8.0` (corrected in quick task 260915-mk0).
  Releases bump `metadata.json` and nothing else version-shaped.
- Do not hand-edit the template. Regenerate it and inspect the diff: a
  string-churn regeneration should change `POT-Creation-Date`, line
  references, and the msgids you actually touched — nothing else.

### Steps for a new release

1. **Bump version strings** in `usbee@bitcreed.us/metadata.json`:
   - `version-name` → next semver (e.g. `1.2.0` → `1.3.0`)
   - `version` → previous integer + 1
2. **Update `CHANGELOG.md`** with a new `## [X.Y.Z] — YYYY-MM-DD`
   section. Include an `[X.Y.Z]:` reference link at the bottom.
3. **Commit** the version bump + changelog: `chore: release vX.Y.Z`.
4. **Tag** with an annotated tag whose message is the changelog entry
   body:
   ```
   git tag -a vX.Y.Z -m "vX.Y.Z" -m "$(awk ...)"  # or paste manually
   ```
   The tag name must match `version-name` exactly — the release
   workflow asserts this and fails otherwise.
5. **Push the tag**: `git push origin vX.Y.Z`. The
   `.github/workflows/release.yml` workflow then:
   - Verifies `metadata.json` `version-name` matches the tag.
   - Runs `gnome-extensions pack` to build the zip.
   - Extracts the matching `CHANGELOG.md` section as release notes.
   - Creates the GitHub Release and attaches the zip.

   **That is the end of the release.** There is no upload step — see
   **Distribution status** above.

### What does *not* get published

- The zip is never committed to the repo (`.gitignore` excludes it).
- `.planning/` never ships (the extension dir is the only source for
  `gnome-extensions pack`). It stays in the repo for decision
  provenance; use `/gsd-pr-branch` to filter it out of external PR
  branches.
- No crates.io step. USBee has no Rust component.

<!-- GSD:skills-start source:skills/ -->
## Project Skills

No project skills found. Add skills to any of: `.claude/skills/`, `.agents/skills/`, `.cursor/skills/`, `.github/skills/`, or `.codex/skills/` with a `SKILL.md` index file.
<!-- GSD:skills-end -->

<!-- GSD:workflow-start source:GSD defaults -->
## GSD Workflow Enforcement

Before using Edit, Write, or other file-changing tools, start work through a GSD command so planning artifacts and execution context stay in sync.

Use these entry points:
- `/gsd-quick` for small fixes, doc updates, and ad-hoc tasks
- `/gsd-debug` for investigation and bug fixing
- `/gsd-execute-phase` for planned phase work

Do not make direct repo edits outside a GSD workflow unless the user explicitly asks to bypass it.
<!-- GSD:workflow-end -->



<!-- GSD:profile-start -->
## Developer Profile

> Profile not yet configured. Run `/gsd-profile-user` to generate your developer profile.
> This section is managed by `generate-claude-profile` -- do not edit manually.
<!-- GSD:profile-end -->
