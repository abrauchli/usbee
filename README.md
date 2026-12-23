# USBee

A GNOME Quick Settings indicator for USB and USB-C diagnostics.

USBee mounts a tile next to Wi-Fi, Bluetooth, and Sound. The subtitle
shows live charging wattage and link speed; the popover lists every
attached USB device and USB-C port with a plain-English diagnostic per
port ("Charging at 65 W (PD 3.0)", "Cable limited to USB 2.0", etc.).

USBee is the GNOME-side companion to the
[`usbeehive`](https://github.com/abrauchli/usbeehive) daemon `usbeehived`.
The extension itself performs no `/sys`, udev, or subprocess access — all
USB knowledge flows through `usbeehived` over D-Bus.

## Screenshot

![The USBee tile and its open popover in GNOME Quick Settings, listing seven attached USB devices with their link speeds](docs/quick-settings-popover-link-speeds.png)

## Status

Current release: v3.1.0. It reads the daemon's `org.usbeehive.Devices6`
interface only and needs usbeehive 0.13.0 or later; UI details may still
change.

## Requirements

- GNOME Shell **46-50**
- The [`usbeehive`](https://github.com/abrauchli/usbeehive) daemon
  `usbeehived` **0.13.0 or later** running on the session bus. With an
  older daemon the popover shows a "Daemon out of date" state with the
  update command.

Without `usbeehived`, the tile renders an empty state explaining that the
daemon is not running. The extension auto-recovers when the daemon
appears or disappears on the session bus.

## Install

### USBeehived Daemon Installation

```
cargo install usbeehive --features=dbus
usbeehived --install-service
systemctl --user enable --now usbeehived
```

To upgrade an existing daemon:

```
cargo install usbeehive --features=dbus && systemctl --user restart usbeehived
```

USBee is not published on extensions.gnome.org — install it from a
GitHub Release or from source.

### From a GitHub Release (recommended)

1. Download `usbee@bitcreed.us.shell-extension.zip` from the
   [latest release](https://github.com/abrauchli/usbee/releases/latest).
2. Install it:
   ```
   gnome-extensions install --force usbee@bitcreed.us.shell-extension.zip
   ```
3. Log out and back in (Wayland) or `Alt+F2` → `r` (Xorg).
4. Enable it:
   ```
   gnome-extensions enable usbee@bitcreed.us
   ```

### From source

```
git clone https://github.com/abrauchli/usbee.git
cd usbee
gnome-extensions pack usbee@bitcreed.us \
  --podir=../po \
  --extra-source=src \
  --extra-source=icons \
  --extra-source=stylesheet-dark.css \
  --extra-source=stylesheet-light.css \
  --force
gnome-extensions install --force usbee@bitcreed.us.shell-extension.zip
```

Then log out / back in and enable as above.

## Preferences

Open via the Extensions app or:

```
gnome-extensions prefs usbee@bitcreed.us
```

Muted warnings (one entry per device and kind of warning) and the
popover options are persisted in the GSettings schema
`org.gnome.shell.extensions.usbee`.

## Repository layout

- `usbee@bitcreed.us/` — the actual extension code. This is what ships.
  - `extension.js`, `prefs.js` — lifecycle entry points
  - `src/` — tile, popover, D-Bus client, store, notifier, icon mapping
  - `schemas/` — GSettings schema
- `po/` — translation template (English-only for now)
- `tests/` — `gjs -m` test suites
- `.planning/` — internal planning artifacts (ADRs, phase plans,
  research). Not part of the published extension. Useful for
  understanding *why* the code looks the way it does.
- `AGENTS.md` — contributor / AI-assistant guide. Includes the release
  process.

## License

GPL-3.0-or-later. See [LICENSE](LICENSE).

## Related projects

- [`usbeehive`](https://github.com/abrauchli/usbeehive) — the daemon
  that owns all USB / `/sys` / udev knowledge and publishes
  `org.usbeehive.Devices6` on the session bus (0.13.0 or later).
- [WhatCable](https://github.com/darrylmorley/whatcable) — the macOS
  menu-bar app USBee is conceptually modeled on.
