import { execFileSync, spawn } from "node:child_process";
import {
  createWriteStream,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const desktopRoot = path.join(root, "apps", "desktop");
const binRoot = path.join(os.homedir(), ".memo", "bin");
const platformDir =
  process.platform === "win32"
    ? "win32"
    : process.platform === "darwin"
      ? "darwin"
      : "linux";
const archDir =
  process.arch === "x64"
    ? "x64"
    : process.arch === "arm64"
      ? "arm64"
      : process.arch;
const bundleName = `Memo-${platformDir}-${archDir}`;
const bundleRoot = path.join(binRoot, bundleName);
const executable =
  process.platform === "win32"
    ? path.join(bundleRoot, "Memo.exe")
    : process.platform === "darwin"
      ? path.join(bundleRoot, "Memo.app", "Contents", "MacOS", "Memo")
      : path.join(bundleRoot, "Memo");
const archiveExtension = platformDir === "linux" ? "tar.gz" : "zip";
const assetName = `memo-desktop-${platformDir}-${archDir}.${archiveExtension}`;
const releaseUrl =
  process.env.MEMO_DESKTOP_RELEASE_URL ||
  `https://github.com/memobotai/memo/releases/latest/download/${assetName}`;
const marker = path.join(binRoot, ".memo-desktop-release");
const buildOnly = process.argv.includes("--build-only");
const ifInstalled = process.argv.includes("--if-installed");
const update = process.argv.includes("--update");
const waitArgument = process.argv.indexOf("--wait-for-pid");
const waitForPid =
  waitArgument >= 0 ? Number(process.argv[waitArgument + 1]) : 0;

const delay = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

async function waitForProcessExit(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return;
  for (;;) {
    try {
      process.kill(pid, 0);
      await delay(250);
    } catch {
      return;
    }
  }
}

function run(command, args, options = {}) {
  execFileSync(command, args, { cwd: root, stdio: "inherit", ...options });
}

async function downloadDesktop() {
  console.log(`Downloading Memo desktop from ${releaseUrl}...`);
  const response = await fetch(releaseUrl);
  if (!response.ok || !response.body) {
    throw new Error(
      `Could not download Memo desktop (${response.status} ${response.statusText}).`,
    );
  }
  const archive = path.join(
    os.tmpdir(),
    `memo-desktop-${process.pid}.${archiveExtension}`,
  );
  await pipeline(Readable.fromWeb(response.body), createWriteStream(archive));
  try {
    rmSync(bundleRoot, { recursive: true, force: true });
    mkdirSync(binRoot, { recursive: true });
    if (platformDir === "linux") {
      run("tar", ["-xzf", archive, "-C", binRoot]);
    } else if (platformDir === "win32") {
      const quote = (value) => `'${value.replace(/'/g, "''")}'`;
      run("powershell.exe", [
        "-NoProfile",
        "-Command",
        `Expand-Archive -LiteralPath ${quote(archive)} -DestinationPath ${quote(binRoot)} -Force`,
      ]);
    } else {
      run("unzip", ["-o", "-q", archive, "-d", binRoot]);
    }
  } finally {
    rmSync(archive, { force: true });
  }
  if (!existsSync(executable)) {
    throw new Error(`Memo desktop download did not create ${executable}`);
  }
  writeFileSync(marker, `${releaseUrl}\n`);
}

function installApplicationLauncher() {
  if (process.platform === "win32") {
    const version = JSON.parse(
      readFileSync(path.join(desktopRoot, "package.json"), "utf8"),
    ).version;
    run("powershell.exe", [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      path.join(root, "scripts", "install-start-menu.ps1"),
      "-Executable",
      executable,
      "-WorkingDirectory",
      root,
      "-UninstallScript",
      path.join(root, "scripts", "uninstall.ps1"),
      "-DisplayVersion",
      version,
    ]);
    return;
  }

  if (process.platform === "linux") {
    const applications = path.join(
      os.homedir(),
      ".local",
      "share",
      "applications",
    );
    mkdirSync(applications, { recursive: true });
    writeFileSync(
      path.join(applications, "memo.desktop"),
      `[Desktop Entry]\nName=Memo\nComment=Local AI assistant\nExec="${executable}"\nPath=${root}\nIcon=${path.join(desktopRoot, "assets", "memo-icon.png")}\nTerminal=false\nType=Application\nCategories=Utility;\n`,
    );
    return;
  }

  if (process.platform === "darwin") {
    const applications = path.join(os.homedir(), "Applications");
    const link = path.join(applications, "Memo.app");
    mkdirSync(applications, { recursive: true });
    try {
      if (lstatSync(link).isSymbolicLink()) unlinkSync(link);
      else return;
    } catch {}
    symlinkSync(path.join(bundleRoot, "Memo.app"), link, "junction");
  }
}

await waitForProcessExit(waitForPid);
if (ifInstalled && !existsSync(executable) && !existsSync(marker)) {
  console.log("Memo desktop is not installed; skipping its update.");
  process.exit(0);
}

if (!existsSync(executable) || update || buildOnly) await downloadDesktop();
installApplicationLauncher();

if (buildOnly) {
  console.log("Memo desktop is updated.");
  process.exit(0);
}

const child = spawn(executable, [], {
  cwd: root,
  detached: true,
  env: { ...process.env, MEMO_GATEWAY_ROOT: root },
  stdio: "ignore",
});
child.unref();
console.log(
  "Memo desktop is running and is available from the application menu.",
);
