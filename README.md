# Memo

Memo is a local-first AI desktop app built with Electron, React, TypeScript and
Python. The Electron process manages the FastAPI gateway, window, tray,
workspace settings and updates. Chat, browser automation, computer tools and
local speech run through the Python gateway.

## Install

Memo keeps its source checkout in `~/.memo/app` as a managed clone of this
repository. Git must already be installed. Release builds compile the desktop
application, and the installers download that compiled desktop app from GitHub
Releases into `~/.memo/bin`. The installers also add `uv` and `pnpm` when they
are missing, install the locked dependencies, and add the `memo` command to your
user PATH.

### Windows

Download `scripts/install.ps1` from the GitHub repository's `main` branch, then run:

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

Or get it online and run it:

```powershell
Invoke-WebRequest https://raw.githubusercontent.com/memobotai/memo/main/install.ps1 -OutFile install.ps1
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

Open a new terminal after installation and run `memo`, or launch Memo from the
Windows Start menu. The Start menu shortcut opens the installed desktop app.
Closing its window keeps Memo running in the system tray; use the tray menu to
reopen or quit it.
Memo also appears in Windows Installed Apps. Remove it there or run
`memo uninstall` from a terminal.

### Linux and macOS

Download `scripts/install.sh` from the GitHub repository's `main` branch, then run:

```sh
sh install.sh
```

Or get it online and run it:

```sh
curl -fsSL https://raw.githubusercontent.com/memobotai/memo/main/install.sh | sh
```

The launcher is written to `~/.memo/bin/memo` and added to the shell PATH. The
compiled desktop app is installed in `~/.memo/bin/Memo-<platform>-<arch>`. Run
`memo desktop` to launch it. That command adds Memo to the Linux application
menu or `~/Applications` on macOS.

When the latest GitHub Release changes, `memo desktop` downloads the new
compiled desktop app into `~/.memo/bin`.

## Releases

GitHub Actions creates a release automatically after a push to `main` when the
version in `package.json` has no complete release yet. The workflow builds the
desktop packages for Linux, Windows and macOS and attaches them to the new
`v<version>` release. If a release exists but is missing platform archives in
the expected format, the workflow builds them and attaches them. Linux
downloads are `.tar.gz` files; Windows and macOS downloads are `.zip` files.
The release also includes the phone app as an Android `.apk` file and an
unsigned iOS `.ipa` file. Installers download the desktop app from the latest
release. The installer app also downloads the install script from the `main`
branch when it starts, and uses its bundled copy when it is offline. Bump the
version, then push to `main` to publish a new release.

### iPhone and iPad (AltStore and SideStore)

The release includes an AltStore source file for the Memo phone app. Add this
source in AltStore Classic or SideStore:

```text
https://github.com/memobotai/memo/releases/latest/download/altstore-source.json
```

AltStore and SideStore sign the unsigned IPA with your own Apple ID.

## Updates

Memo desktop checks the official `main` branch after launch and every four hours. When
an update is available, it fast-forwards `~/.memo/app`, refreshes dependencies,
downloads the latest compiled desktop app from GitHub Releases, and restarts.
Updates stop when the managed checkout has local modifications so user work is
never overwritten.

Use **Settings → Updates** to check manually and install an update from the
desktop app. From a terminal, use `memo update --check` to check without making
changes or `memo update` to install the latest source and locked dependencies.

Running either installer again performs the same safe update and dependency
sync.

The installer asks whether to start the Memo gateway automatically at sign-in.
This installs a per-user service (systemd user unit on Linux, LaunchAgent on
macOS, or a Windows logon task). Manage it later from a terminal:

```sh
memo gateway service enable
memo gateway service status
memo gateway service disable
```

The service listens on `127.0.0.1:4010` by default, matching the desktop app.
Override it with `MEMO_GATEWAY_SERVICE_HOST` and
`MEMO_GATEWAY_SERVICE_PORT`, or pass `--host` and `--port` to the service
command.

## Development

Requirements:

- Python 3.13
- `uv`
- Node.js 24
- `pnpm` 11.20.0

```powershell
uv sync --locked
pnpm install --frozen-lockfile
pnpm dev
```

Run the Python gateway separately with:

```powershell
uv run memo gateway --host 127.0.0.1 --port 4010
```

## Validation

```powershell
uv run python -m unittest discover -s tests
pnpm typecheck
pnpm lint
node --test scripts/tests/*.test.mjs
```

Chat history and settings are stored under the platform Electron user-data
directory. The managed application source and its virtual environment live
under `~/.memo/app`.

## Credits

Memo includes code and ideas from [OpenMausBot](https://github.com/milind-soni/OpenMausBot).

## License

MIT. See [LICENSE](./LICENSE).
