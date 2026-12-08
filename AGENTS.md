# Repository guidance

- Preserve existing user changes. Inspect `git status` before editing and do not overwrite unrelated work.
- Keep changes focused on the requested app or service. Avoid broad formatting or generated-file updates.
- Follow the existing implementation and design conventions of the relevant app before introducing new ones.
- Give the user a concise progress update on every turn, stating what you are doing or what changed.
- `apps/desktop` is the Electron desktop app and the only desktop client. `apps/installer` is a separate Tauri-based installer; there is no `apps/desktop-rust`.
- Do not claim a stage is complete until its implementation is in place and its available checks have been run. Note unavailable toolchains or checks explicitly.
