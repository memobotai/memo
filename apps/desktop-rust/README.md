# Memo Desktop (Tauri)

The Rust desktop client uses Tauri for the native shell and keeps its React renderer and runtime icons in this app. The renderer was copied from `apps/desktop`; that Electron app remains intact as the visual and behavioral reference while native operations move into Rust commands.

## Prerequisites

- Rust stable and Cargo
- Tauri v2 system dependencies for your platform: https://v2.tauri.app/start/prerequisites/
- Tauri CLI (`cargo install tauri-cli --version '^2'`)

## Run

From this directory:

```sh
cargo tauri dev
```

Build a distributable bundle with:

```sh
cargo tauri build
```

The Tauri shell currently provides native window controls, local chat-history storage, and gateway startup/status. Chat streaming and the remaining Electron-backed settings, voice, and agent operations still need Rust command implementations.
