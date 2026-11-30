# Memo Desktop (GPUI)

This is the staged Rust port of `apps/desktop`. The existing Electron desktop
remains the behavior and design reference while each feature area is migrated.

## Stages

1. **Setup** — Rust package and GPUI dependency. Complete.
2. **Basic UI** — app window, navigation, chat composer, agent controls, and settings preview. In progress.
3. **Memo gateway** — starts or connects to the local gateway and sends chat requests. In progress.
4. **Bots** — agent and bot setup, selection, and conversations.

## Requirements

- Stable Rust with Cargo (edition 2024).
- The native build dependencies required by GPUI for your operating system.

GPUI is actively developed. This project pins matching released GPUI and
platform crates so dependency resolution does not silently follow a moving Git
branch. Review their release notes before upgrading them together.

## Run

From this directory:

```sh
cargo run
```

Agent creation is currently local to the session. Settings is a preview, and
the search field is not wired yet. Chat requests use the local Memo gateway;
the gateway must have a configured provider runtime before it can answer.
