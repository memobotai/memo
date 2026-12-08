# Repository guidance

- Preserve existing user changes. Inspect `git status` before editing and do not overwrite unrelated work.
- Keep changes focused on the requested app or service. Avoid broad formatting or generated-file updates.
- Follow the existing implementation and design conventions of the relevant app before introducing new ones.
- Give the user a concise progress update on every turn, stating what you are doing or what changed.
- For the desktop rewrite, treat `apps/desktop` as the behavioral and visual reference. We are switching `apps/desktop-rust` from GPUI to Tauri: keep that app as a Tauri shell (webview UI plus Rust commands) and do not add or keep GPUI there. Port in small, reviewable stages:
  1. Rust and Tauri project setup.
  2. Basic desktop UI and navigation.
  3. Memo gateway connection and lifecycle.
  4. Bot and agent workflows.
- Keep the Rust implementation in `apps/desktop-rust`; do not remove or modify the existing Electron app as part of the port.
- Do not claim a stage is complete until its implementation is in place and its available checks have been run. Note unavailable toolchains or checks explicitly.
