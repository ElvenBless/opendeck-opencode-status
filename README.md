# OpenCode Status — OpenDeck plugin

An [OpenAction](https://openaction.amankhanna.me) / OpenDeck plugin that shows what
[OpenCode](https://opencode.ai) is doing on a key:

| State | Key | When |
|---|---|---|
| `IDLE` | green, `READY` / `ALL DONE` | no session is running |
| `WORK` | amber, timer + session count | at least one session is running |
| `WAIT` | red, `ACTION` / `NEEDS YOU` | a permission request or form is waiting |
| `OFF` | gray, `NO LINK` / `NO SERVER` | the local OpenCode server is unreachable |
| `BOOT` | blue, `START` / `OPENCODE` | the press action just launched OpenCode |

The action is called **Status** and lives under the **OpenCode** category.

![Status action](example.png)

## Requirements

- OpenDeck 2.5.0 or newer (tested on 2.14.3).
- Node.js 20 or newer (OpenDeck launches Node plugins with the installed Node).

## Install

From the OpenDeck plugin store (once the catalogue entry is merged) or:

1. Download `com.elvenbless.opencodestatus.zip` from the latest release.
2. In OpenDeck: **Plugins → Install from file**.
3. Add the **Status** action from the **OpenCode** category to a key.

Manual install: extract the archive into
`<OpenDeck config>/plugins/` so the folder is
`com.elvenbless.opencodestatus.sdPlugin/`.

## How it works

- Reads the OpenCode desktop server address from the same places as the official
  app: `~/.config/opencode/service.json`, the newest
  `ai.opencode.desktop/logs/*/main.log`, with an optional `OPENCODE_PORT` override.
- Subscribes to `GET /api/event?types=session.status` for immediate state changes.
- Uses `/api/session/active`, `/api/session/{id}`,
  `/api/permission/request` and `/api/form` to compute the state.
- A safety poll runs every 5 seconds; the busy timer is rendered locally once per
  second, not polled from the server.
- Pressing the key toggles/focuses OpenCode. On Windows it prefers the optional
  `FifineDeck.Host` named pipe (`opencode.toggle`); otherwise it launches or
  focuses the desktop app. On macOS it uses `open -a OpenCode`; on Linux it tries
  `wmctrl -a OpenCode`.

## Settings

The property inspector has two options:

- **Press toggles OpenCode** (default on) — press the status key to toggle/focus
  OpenCode.
- **Show timer** (default on) — show the elapsed `MM:SS` in the `WORK` state.

## Build / package

```sh
npm install --omit=dev
```

Stage the bundle:

```sh
ID=com.elvenbless.opencodestatus.sdPlugin
rm -rf build
mkdir -p build/$ID
cp -r manifest.json plugin assets pi.html sdpi.css README.md LICENSE build/$ID/
cp -r node_modules build/$ID/
cd build && zip -r ../com.elvenbless.opencodestatus.zip $ID
```

Build the release zip and attach it to the GitHub release:

```sh
gh release create v1.0.0 com.elvenbless.opencodestatus.zip \
  --title "v1.0.0" --notes "OpenCode status for OpenDeck"
```

## Logs

`%TEMP%\opendeck-opencode-status.log` on Windows, `$TMPDIR/opendeck-opencode-status.log`
on macOS/Linux.

## License

MIT
