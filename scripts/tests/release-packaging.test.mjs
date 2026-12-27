import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const readText = (path) =>
  readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const workflow = readText(".github/workflows/build-binaries.yml");
const windows = readText("scripts/install.ps1");
const posix = readText("scripts/install.sh");
const desktop = readText("scripts/launch-desktop.mjs");
const uninstaller = readText("scripts/uninstall.ps1");
const pyproject = readText("pyproject.toml");

test("binary workflow publishes platform archives to the selected release tag", () => {
  assert.match(workflow, /workflow_dispatch:[\s\S]*release_tag:[\s\S]*required: true/);
  assert.match(workflow, /actions\/upload-artifact@v4/);
  assert.match(workflow, /actions\/download-artifact@v4/);
  assert.match(workflow, /softprops\/action-gh-release@v2/);
  assert.match(workflow, /tag_name: \$\{\{ needs\.prepare\.outputs\.tag \}\}/);
  assert.match(workflow, /files: \|\n\s+dist\/\*\.tar\.gz\n\s+dist\/\*\.zip\n\s+dist\/\*\.apk\n\s+dist\/\*\.ipa/);
  assert.match(workflow, /expo prebuild --platform android --no-install/);
  assert.match(workflow, /\.\/gradlew assembleRelease --no-daemon/);
  assert.match(workflow, /dist\/memo-android-\$\{RELEASE_TAG\}\.apk/);
  assert.match(workflow, /expo prebuild --platform ios --no-install/);
  assert.match(workflow, /xcodebuild \\/);
  assert.match(workflow, /ditto -c -k --sequesterRsrc --keepParent Payload/);
  assert.match(workflow, /dist\/memo-ios-\$\{RELEASE_TAG\}\.ipa/);
  assert.match(workflow, /fail_on_unmatched_files: true/);
  assert.match(workflow, /contents: write/);
  assert.match(workflow, /bundle\/msi\/\*\.msi/);
  assert.match(workflow, /BUNDLE_DIR=.*Memo-\*/);
  assert.match(workflow, /tar -czf "dist\/memo-desktop-\$\{BUNDLE_NAME#Memo-\}\.tar\.gz"/);
  assert.ok(
    workflow.includes(
      "Compress-Archive -Path 'dist\\\\*' -DestinationPath 'memo-${PLATFORM}-${RELEASE_TAG}.zip' -Force",
    ),
  );
  assert.ok(
    workflow.includes(
      "Compress-Archive -Path 'apps\\\\desktop\\\\out\\\\${BUNDLE_NAME}' -DestinationPath 'dist\\\\memo-desktop-${BUNDLE_NAME#Memo-}.zip' -Force",
    ),
  );
  assert.match(workflow, /zip -qry "\.\.\/memo-\$\{PLATFORM\}-\$\{RELEASE_TAG\}\.zip"/);
  assert.match(workflow, /zip -qry "\.\.\/\.\.\/\.\.\/dist\/memo-desktop-\$\{BUNDLE_NAME#Memo-\}\.zip"/);
  assert.match(workflow, /tar -czf "\.\.\/memo-\$\{PLATFORM\}-\$\{RELEASE_TAG\}\.tar\.gz"/);
  assert.doesNotMatch(workflow, /make\/zip\/linux/);
  assert.match(workflow, /Release tag contains unsupported characters/);
});

test("binary workflow creates releases automatically from the main branch version", () => {
  assert.match(workflow, /push:[\s\S]*branches:\s*[\s\S]*- main/);
  assert.match(workflow, /version="\$\(node -p "require\('\.\/package\.json'\)\.version"\)"/);
  assert.match(workflow, /tag="v\$\{version\}"/);
  assert.match(workflow, /gh release view "\$\{tag\}" --repo "\$\{GITHUB_REPOSITORY\}" --json assets/);
  assert.match(workflow, /memo-linux-\$\{tag\}\.tar\.gz/);
  assert.match(workflow, /memo-windows-\$\{tag\}\.zip/);
  assert.match(workflow, /memo-macos-\$\{tag\}\.zip/);
  assert.match(workflow, /memo-desktop-\*\.tar\.gz/);
  assert.match(workflow, /memo-desktop-win32-\*\.zip/);
  assert.match(workflow, /memo-desktop-darwin-\*\.zip/);
  assert.match(workflow, /memo-android-\$\{tag\}\.apk/);
  assert.match(workflow, /memo-ios-\$\{tag\}\.ipa/);
  assert.match(workflow, /should_build=false/);
  assert.match(workflow, /if: needs\.prepare\.outputs\.should_build == 'true'/);
  assert.match(workflow, /needs: \[prepare, build\]/);
});

test("repository keeps source bootstrap installers", () => {
  const installerWorkflow = readText(".github/workflows/release.yml");
  assert.match(installerWorkflow, /scripts\/install\.ps1/);
  assert.match(installerWorkflow, /scripts\/install\.sh/);
  assert.doesNotMatch(installerWorkflow, /cargo|tauri/i);
});

test("installer app bundles install scripts at the resource root", () => {
  const config = JSON.parse(
    readText("apps/installer/src-tauri/tauri.conf.json"),
  );
  assert.deepEqual(config.bundle.resources, {
    "../../../install.ps1": "install.ps1",
    "../../../install.sh": "install.sh",
  });
});

test("installer app fetches the install script online with a bundled fallback", () => {
  const installer = readText("apps/installer/src-tauri/src/lib.rs");
  assert.match(
    installer,
    /https:\/\/raw\.githubusercontent\.com\/memobotai\/memo\/main/,
  );
  assert.match(installer, /download_install_script/);
  assert.match(installer, /_up_/);
});

test("installers clone Memo into the managed app directory", () => {
  assert.match(windows, /\.memo/);
  assert.match(windows, /git clone/);
  assert.match(windows, /uv sync --locked/);
  assert.match(windows, /pnpm install --frozen-lockfile/);
  assert.match(windows, /memo\.cmd/);
  assert.match(windows, /SetEnvironmentVariable\("Path"/);
  assert.match(windows, /install-start-menu\.ps1/);
  assert.match(windows, /-Arguments "desktop"/);
  assert.match(windows, /"uninstall"/);
  assert.match(windows, /-UninstallScript/);
  assert.doesNotMatch(windows, /build_windows_sandbox/);
  assert.match(posix, /\.memo/);
  assert.match(posix, /git clone/);
  assert.match(posix, /uv sync --locked/);
  assert.match(posix, /pnpm install --frozen-lockfile/);
  assert.match(posix, /portaudio/);
  assert.match(posix, /releases\/latest\/download/);
  assert.match(posix, /memo-desktop-\$\{MEMO_PLATFORM\}-\$\{MEMO_ARCH\}\.zip/);
  assert.match(posix, /memo-desktop-\$\{MEMO_PLATFORM\}-\$\{MEMO_ARCH\}\.tar\.gz/);
  assert.match(posix, /unzip -o -q/);
  assert.match(posix, /MEMO_DESKTOP_BUNDLE/);
  assert.match(posix, /tar -xzf/);
  assert.match(posix, /MEMO_BIN}\/memo/);
  assert.match(posix, /\.memo\/bin/);
  assert.match(posix, /https:\/\/github\.com\/memobotai\/memo\.git/);
  assert.match(posix, /https:\/\/github\.com\/memobotai\/memo\/releases\/latest\/download/);
  assert.match(windows, /https:\/\/github\.com\/memobotai\/memo\.git/);
  assert.match(windows, /https:\/\/github\.com\/memobotai\/memo\/releases\/latest\/download/);
  assert.match(windows, /releases\/latest\/download/);
  assert.match(windows, /memo-desktop-win32-\$MemoArch\.zip/);
  assert.match(windows, /Memo-win32-\$MemoArch/);
  assert.match(windows, /Expand-Archive/);
  assert.doesNotMatch(windows, /\.tar\.gz/);
  assert.match(pyproject, /^memo = "utils\.cli:main"$/m);
  assert.doesNotMatch(`${windows}\n${posix}\n${pyproject}`, /memo-legacy/);
});

test("Windows registers Memo as an installed app with safe removal", () => {
  const registration = readText("scripts/install-start-menu.ps1");
  assert.match(registration, /CurrentVersion\\Uninstall\\Memo/);
  assert.match(registration, /QuietUninstallString/);
  assert.match(uninstaller, /Join-Path.*Memo\.lnk/);
  assert.match(uninstaller, /Remove-Item -LiteralPath \$Shortcut/);
  assert.match(uninstaller, /SetEnvironmentVariable\("Path"/);
  assert.match(uninstaller, /memo-uninstall-/);
});

test("memo desktop uses the compiled release app in ~/.memo/bin and installs an application launcher", () => {
  assert.doesNotMatch(desktop, /@memo\/desktop.*package/s);
  assert.match(desktop, /releases\/latest\/download/);
  assert.match(desktop, /memo-desktop-/);
  assert.match(desktop, /archiveExtension = platformDir === "linux" \? "tar\.gz" : "zip"/);
  assert.match(desktop, /run\("unzip"/);
  assert.match(desktop, /Expand-Archive/);
  assert.match(desktop, /\.memo-desktop-release/);
  assert.match(desktop, /install-start-menu\.ps1/);
  assert.match(desktop, /memo\.desktop/);
  assert.match(desktop, /Memo\.app/);
  assert.match(desktop, /--build-only/);
  assert.match(desktop, /--wait-for-pid/);
  assert.match(desktop, /--update/);
});
