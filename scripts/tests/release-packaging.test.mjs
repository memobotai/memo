import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  assert.match(workflow, /needs: \[prepare, build, build-android, build-ios\]/);
});

test("phone app declares microphone permissions and uses the Memo icons", () => {
  const phoneConfig = JSON.parse(readText("apps/phone/app.json"));
  const expo = phoneConfig.expo;
  assert.ok(expo.ios.infoPlist.NSMicrophoneUsageDescription);
  assert.equal(typeof expo.ios.buildNumber, "string");
  assert.ok(expo.android.permissions.includes("android.permission.RECORD_AUDIO"));
  const cameraPlugin = expo.plugins.find(
    (plugin) => Array.isArray(plugin) && plugin[0] === "expo-camera",
  );
  assert.notEqual(cameraPlugin[1].microphonePermission, false);
  const audioPlugin = expo.plugins.find(
    (plugin) => Array.isArray(plugin) && plugin[0] === "expo-audio",
  );
  assert.equal(audioPlugin[1].recordAudioAndroid, true);
  assert.equal(expo.icon, "./assets/icon.png");
  for (const asset of [
    "icon.png",
    "splash-icon.png",
    "android-icon-foreground.png",
    "android-icon-background.png",
    "android-icon-monochrome.png",
    "favicon.png",
  ]) {
    const header = readFileSync(`apps/phone/assets/${asset}`);
    assert.equal(header.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", asset);
  }
});

test("release publishes an AltStore source for the iOS IPA", () => {
  assert.match(workflow, /node scripts\/altstore-source\.mjs/);
  assert.match(workflow, /altstore-source\.json/);
  assert.match(workflow, /altstore-source\.json\) has_altstore=true/);
  const temp = mkdtempSync(join(tmpdir(), "memo-altstore-"));
  try {
    const ipa = join(temp, "fake.ipa");
    writeFileSync(ipa, Buffer.alloc(1234, 1));
    const output = join(temp, "source.json");
    const result = spawnSync(process.execPath, ["scripts/altstore-source.mjs"], {
      encoding: "utf8",
      env: {
        ...process.env,
        ALTSTORE_IPA_PATH: ipa,
        ALTSTORE_OUTPUT: output,
        ALTSTORE_DATE: "2026-12-27",
      },
    });
    assert.equal(result.status, 0, result.stderr);
    const source = JSON.parse(readFileSync(output, "utf8"));
    const pkg = JSON.parse(readText("package.json"));
    const phone = JSON.parse(readText("apps/phone/app.json")).expo;
    assert.equal(source.identifier, "com.memo.phone.source");
    assert.equal(source.apps.length, 1);
    const app = source.apps[0];
    assert.equal(app.bundleIdentifier, "com.memo.phone");
    assert.equal(
      app.iconURL,
      "https://raw.githubusercontent.com/memobotai/memo/main/apps/phone/assets/icon.png",
    );
    assert.equal(
      app.appPermissions.privacy.NSMicrophoneUsageDescription,
      phone.ios.infoPlist.NSMicrophoneUsageDescription,
    );
    assert.ok(app.appPermissions.privacy.NSCameraUsageDescription);
    assert.ok(app.appPermissions.privacy.NSLocalNetworkUsageDescription);
    const version = app.versions[0];
    assert.equal(version.version, pkg.version);
    assert.equal(version.buildVersion, phone.ios.buildNumber);
    assert.equal(version.date, "2026-12-27");
    assert.equal(version.size, 1234);
    assert.equal(version.minOSVersion, phone.ios.deploymentTarget);
    assert.equal(
      version.downloadURL,
      `https://github.com/memobotai/memo/releases/download/v${pkg.version}/memo-ios-v${pkg.version}.ipa`,
    );
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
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
