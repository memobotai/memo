# Repository guidance

- Preserve existing user changes. Inspect `git status` before editing and do not overwrite unrelated work.
- Keep changes focused on the requested app or service. Avoid broad formatting or generated-file updates.
- Follow the existing implementation and design conventions of the relevant app before introducing new ones.
- Give the user a concise progress update on every turn, stating what you are doing or what changed.
- `apps/desktop` is the Electron desktop app and the only desktop client. `apps/installer` is a separate Tauri-based installer; there is no `apps/desktop-rust`.
- Always test CI-equivalent builds locally on this machine before committing. For packaging/release changes, run the same commands the workflows run (e.g. `pnpm --filter @memo/desktop make` for binaries) and fix failures locally first. If a required tool is missing on the host (e.g. `rpmbuild`), reproduce inside a container — `localhost/memo-rpm-builder` (node:24-trixie + rpm/dpkg/fakeroot/pnpm) is already built for this: `podman run --rm --userns=keep-id -e HOME=/tmp -v /home/joseph/Documents/memo:/home/joseph/Documents/memo -w /home/joseph/Documents/memo/apps/desktop localhost/memo-rpm-builder bash -c "../../node_modules/.bin/electron-forge make"`.
- Do not claim a stage is complete until its implementation is in place and its available checks have been run. Note unavailable toolchains or checks explicitly.
