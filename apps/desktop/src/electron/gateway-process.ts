import { app, ipcMain } from "electron";
import { config as loadEnv } from "dotenv";
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import os from "node:os";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  copyFileSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

// Load .env for API keys if present
try {
  loadEnv({ path: path.join(findMemoRoot(), ".env") });
} catch {
  // .env not found — ignore
}
import {
  getComposioKey,
  getComposioUserId,
  getComputerSettings,
  getGeminiKey,
  getPhotonAllowed,
  getPhotonBotId,
  getPhotonId,
  getPhotonKey,
  getTelegramAllowed,
  getTelegramBotId,
  getTelegramToken,
  getResourceMode,
  getWorkspacePath,
} from "./settings-store";

export const DESKTOP_GATEWAY_PORT = process.env.MEMO_DESKTOP_GATEWAY_PORT ?? "4010";
export const GATEWAY_BASE_URL = `http://127.0.0.1:${DESKTOP_GATEWAY_PORT}`;

function isPrivateIPv4(address: string) {
  const octets = address.split(".").map(Number);
  if (octets.length !== 4 || octets.some((octet) => !Number.isInteger(octet))) {
    return false;
  }
  const [first, second] = octets;
  return (
    first === 10 ||
    (first === 192 && second === 168) ||
    (first === 172 && second >= 16 && second <= 31)
  );
}

/** The gateway address on the local network, which a phone can reach. */
export function getLanGatewayOrigin() {
  const candidates: Array<{ address: string; priority: number }> = [];
  for (const [name, entries] of Object.entries(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family !== "IPv4" || entry.internal) continue;
      if (entry.address.startsWith("169.254.")) continue;
      if (/^(docker|podman|veth|br-|virbr|tun|tap|utun|wg)/i.test(name)) continue;
      const privatePriority = isPrivateIPv4(entry.address) ? 0 : 2;
      const interfacePriority = /^(wl|en|eth)/i.test(name) ? 0 : 1;
      candidates.push({
        address: entry.address,
        priority: privatePriority + interfacePriority,
      });
    }
  }
  candidates.sort((left, right) => left.priority - right.priority);
  const address = candidates[0]?.address;
  return address
    ? `http://${address}:${DESKTOP_GATEWAY_PORT}`
    : GATEWAY_BASE_URL;
}

const GATEWAY_TOKEN_FILE = path.join(os.homedir(), ".memo", "gateway-token");

// Shared secret authenticating every gateway call. MEMO_GATEWAY_TOKEN wins
// (useful for gateways started outside the desktop app); otherwise the token
// lives in ~/.memo/gateway-token, which the gateway reads when it runs without
// the env var (auto-start service, manual `memo gateway`).
export function getGatewayToken() {
  const env = process.env.MEMO_GATEWAY_TOKEN?.trim();
  if (env) return env;
  try {
    const existing = readFileSync(GATEWAY_TOKEN_FILE, "utf8").trim();
    if (existing) return existing;
  } catch {
    // Missing or unreadable file — generate a fresh token below.
  }
  const token = randomBytes(32).toString("hex");
  try {
    mkdirSync(path.dirname(GATEWAY_TOKEN_FILE), { recursive: true });
    writeFileSync(GATEWAY_TOKEN_FILE, `${token}\n`, { mode: 0o600 });
  } catch {
    // Without a persisted token the spawned gateway still gets it via env.
  }
  return token;
}

function sharedAgentStorePath() {
  return path.join(app.getPath("home"), ".memo", "agents.json");
}

function migrateAgentStore() {
  const shared = sharedAgentStorePath();
  if (existsSync(shared)) return shared;
  const legacy = path.join(app.getPath("userData"), "agents.json");
  if (!existsSync(legacy)) return shared;
  try {
    mkdirSync(path.dirname(shared), { recursive: true });
    copyFileSync(legacy, shared);
  } catch {
    // A failed migration only means the shared store starts empty.
  }
  return shared;
}
const GATEWAY_URL = `${GATEWAY_BASE_URL}/health/liveliness`;
const STARTUP_TIMEOUT_MS = 90_000;
const RESTART_BACKOFF_MS = 5_000;
const ONLINE_PROBE_CACHE_MS = 5_000;
const OFFLINE_PROBE_CACHE_MS = 250;

export type GatewayStatus = {
  state: "connecting" | "online" | "offline" | "error";
  running: boolean;
  latencyMs: number | null;
  message?: string;
};

let status: GatewayStatus = {
  state: "offline",
  running: false,
  latencyMs: null,
};
let managedGateway: ChildProcess | null = null;
let startup: Promise<void> | null = null;
let lastStartAttempt = 0;
let quitting = false;
let lastGatewayError = "";
let lastProbeAt = 0;
let lastProbe: GatewayStatus | null = null;
let probeInFlight: Promise<GatewayStatus> | null = null;

function managedGatewayIsAlive() {
  return managedGateway !== null && managedGateway.exitCode === null;
}

function rememberGatewayError(chunk: Buffer | string) {
  lastGatewayError = `${lastGatewayError}${String(chunk)}`.slice(-4_000).trim();
}

function isMemoRoot(candidate: string) {
  const projectFile = path.join(candidate, "pyproject.toml");
  if (!existsSync(projectFile)) return false;

  try {
    return /\bname\s*=\s*["']memo["']/.test(readFileSync(projectFile, "utf8"));
  } catch {
    return false;
  }
}

function walkToMemoRoot(start: string) {
  let candidate = path.resolve(start);
  let parent = path.dirname(candidate);

  while (parent !== candidate) {
    if (isMemoRoot(candidate)) return candidate;
    candidate = parent;
    parent = path.dirname(candidate);
  }
  return isMemoRoot(candidate) ? candidate : null;
}

function findMemoRoot() {
  const candidates = [
    process.env.MEMO_GATEWAY_ROOT,
    process.cwd(),
    app.getAppPath(),
    path.join(app.getPath("home"), ".memo", "app"),
  ].filter((candidate): candidate is string => Boolean(candidate));

  for (const candidate of candidates) {
    const root = walkToMemoRoot(candidate);
    if (root) return root;
  }

  throw new Error(
    "Could not locate the Memo gateway. Set MEMO_GATEWAY_ROOT to the repository path.",
  );
}

function gatewayCommand(root: string) {
  const configuredPython = process.env.MEMO_GATEWAY_PYTHON;
  const pythonCandidates = [
    configuredPython,
    process.platform === "win32"
      ? path.join(root, ".venv", "Scripts", "python.exe")
      : path.join(root, ".venv", "bin", "python"),
  ].filter((candidate): candidate is string => Boolean(candidate));

  const python = pythonCandidates.find(existsSync);
  if (python) {
    return {
      command: python,
      args: [path.join(root, "main.py"), "gateway"],
    };
  }

  return {
    command: process.platform === "win32" ? "uv.exe" : "uv",
    args: ["run", "memo", "gateway"],
  };
}

function resourceEnvironment() {
  const mode = getResourceMode();
  const threads = mode === "low" ? "2" : mode === "performance" ? "8" : "4";
  return {
    MEMO_RESOURCE_MODE: mode,
    MEMO_SPEECH_CPU_THREADS: threads,
    OMP_NUM_THREADS: threads,
    OPENBLAS_NUM_THREADS: threads,
    MKL_NUM_THREADS: threads,
    MEMO_SPEECH_IDLE_TIMEOUT_SECONDS:
      mode === "low" ? "10" : mode === "performance" ? "90" : "30",
  };
}

async function runGatewayProbe(timeout: number): Promise<GatewayStatus> {
  const startedAt = performance.now();
  try {
    const response = await fetch(GATEWAY_URL, {
      signal: AbortSignal.timeout(timeout),
    });
    if (!response.ok) {
      return {
        state: "offline",
        running: false,
        latencyMs: null,
        message: `Gateway health check returned ${response.status}.`,
      };
    }
    const payload = (await response.json()) as {
      memo_api_version?: unknown;
      desktop_control?: unknown;
    };
    if (payload.memo_api_version !== 2) {
      return {
        state: "error",
        running: false,
        latencyMs: null,
        message:
          "A gateway is running on the desktop port, but it is not a compatible Memo gateway.",
      };
    }
    const desktopControl = payload.desktop_control === true;
    return {
      state: "online",
      running: true,
      latencyMs: Math.round(performance.now() - startedAt),
      message: desktopControl
        ? undefined
        : "Using the running gateway without desktop computer control.",
    };
  } catch {
    return { state: "offline", running: false, latencyMs: null };
  }
}

async function probeGateway(
  timeout = 1_000,
  { force = false }: { force?: boolean } = {},
): Promise<GatewayStatus> {
  const cacheLifetime = lastProbe?.running
    ? ONLINE_PROBE_CACHE_MS
    : OFFLINE_PROBE_CACHE_MS;
  if (!force && lastProbe && Date.now() - lastProbeAt < cacheLifetime) {
    return lastProbe;
  }
  if (probeInFlight) return probeInFlight;

  probeInFlight = runGatewayProbe(timeout)
    .then((result) => {
      lastProbe = result;
      lastProbeAt = Date.now();
      return result;
    })
    .finally(() => {
      probeInFlight = null;
    });
  return probeInFlight;
}

function invalidateProbeCache() {
  lastProbe = null;
  lastProbeAt = 0;
}

const wait = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

async function startGateway() {
  const existing = await probeGateway();
  if (existing.running) {
    status = existing;
    return;
  }

  status = { state: "connecting", running: false, latencyMs: null };
  lastStartAttempt = Date.now();

  let launch: { command: string; args: string[]; cwd: string };
  try {
    const root = findMemoRoot();
    launch = { ...gatewayCommand(root), cwd: root };
  } catch (error) {
    status = {
      state: "error",
      running: false,
      latencyMs: null,
      message: error instanceof Error ? error.message : String(error),
    };
    return;
  }

  const child = spawn(launch.command, launch.args, {
    cwd: launch.cwd,
    env: {
      ...process.env,
      ...resourceEnvironment(),
      // Bind on the LAN so a paired phone can reach the gateway.
      GATEWAY_HOST: "0.0.0.0",
      GATEWAY_PORT: DESKTOP_GATEWAY_PORT,
      MEMO_GATEWAY_TOKEN: getGatewayToken(),
      MEMO_SANDBOX_ROOT:
        getWorkspacePath() || path.join(app.getPath("userData"), "workspace"),
      MEMO_COMPUTER_ENABLED: "1",
      MEMO_BROWSER_AUTO_INSTALL: "1",
      ...(process.platform === "win32"
        ? {
            MEMO_WINDOWS_PROCESS_SANDBOX: "required",
            MEMO_WINDOWS_SANDBOX_RUNNER: path.join(
              findMemoRoot(),
              ".sandbox-build",
              "MemoSandbox.exe",
            ),
          }
        : {}),
      // Loading both local speech models can monopolize startup long enough
      // for the desktop health check to treat the gateway as unavailable.
      // The speech endpoints already initialize their models on first use.
      MEMO_SPEECH_PRELOAD: process.env.MEMO_SPEECH_PRELOAD ?? "0",
      MEMO_STT_PRELOAD: process.env.MEMO_STT_PRELOAD ?? "0",
      MEMO_AGENT_STORE: migrateAgentStore(),
      COMPOSIO_API_KEY: getComposioKey() || process.env.COMPOSIO_API_KEY,
      MEMO_COMPOSIO_USER_ID: getComposioUserId(),
      MEMO_CUA_ENDPOINT: getComputerSettings("local_vm").endpoint,
      MEMO_CUA_TOKEN: getComputerSettings("local_vm").token,
      MEMO_VPS_CUA_ENDPOINT: getComputerSettings("vps").endpoint,
      MEMO_VPS_CUA_TOKEN: getComputerSettings("vps").token,
      GOOGLE_API_KEY:
        getGeminiKey() ||
        process.env.GOOGLE_API_KEY ||
        process.env.GEMINI_API_KEY,
      GEMINI_API_KEY:
        getGeminiKey() ||
        process.env.GEMINI_API_KEY ||
        process.env.GOOGLE_API_KEY,
      PHOTON_PROJECT_ID: getPhotonId() || process.env.PHOTON_PROJECT_ID,
      PHOTON_API_KEY: getPhotonKey() || process.env.PHOTON_API_KEY,
      MEMO_PHOTON_AGENT_ID:
        getPhotonBotId() || process.env.MEMO_PHOTON_AGENT_ID,
      MEMO_PHOTON_ALLOWED: JSON.stringify(getPhotonAllowed()),
      TELEGRAM_BOT_TOKEN:
        getTelegramToken() || process.env.TELEGRAM_BOT_TOKEN,
      MEMO_TELEGRAM_AGENT_ID:
        getTelegramBotId() || process.env.MEMO_TELEGRAM_AGENT_ID,
      MEMO_TELEGRAM_ALLOWED: JSON.stringify(getTelegramAllowed()),
      ...(process.env.GEMINI_LIVE_MODEL
        ? { GEMINI_LIVE_MODEL: process.env.GEMINI_LIVE_MODEL }
        : {}),
    },
    windowsHide: true,
    stdio: ["ignore", "ignore", "pipe"],
  });
  managedGateway = child;
  lastGatewayError = "";
  child.stderr?.on("data", rememberGatewayError);

  child.once("error", (error) => {
    invalidateProbeCache();
    if (managedGateway === child) managedGateway = null;
    status = {
      state: "error",
      running: false,
      latencyMs: null,
      message: `Gateway failed to start: ${error.message}`,
    };
  });
  child.once("exit", (code, signal) => {
    invalidateProbeCache();
    if (managedGateway === child) managedGateway = null;
    if (quitting) return;
    void probeGateway(2_000)
      .then((replacement) => {
        if (replacement.running) {
          status = replacement;
          return;
        }
        const detail = lastGatewayError
          ? ` ${lastGatewayError.split(/\r?\n/).at(-1)}`
          : "";
        status = {
          state: code === 0 ? "offline" : "error",
          running: false,
          latencyMs: null,
          message:
            code === 0
              ? "Gateway stopped."
              : `Gateway exited (${signal ?? code ?? "unknown"}).${detail}`,
        };
      })
      .catch(() => {
        status = {
          state: "error",
          running: false,
          latencyMs: null,
          message: `Gateway exited (${signal ?? code ?? "unknown"}).`,
        };
      });
  });

  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  while (Date.now() < deadline && managedGateway === child) {
    const current = await probeGateway();
    if (current.running) {
      status = current;
      return;
    }
    await wait(250);
  }

  if (managedGateway === child) {
    child.kill();
    managedGateway = null;
    status = {
      state: "error",
      running: false,
      latencyMs: null,
      message: "Gateway did not become ready within 90 seconds.",
    };
  }
}

export async function ensureGatewayRunning() {
  // A model load can temporarily prevent the Python event loop from serving
  // health checks. Do not spawn a competing gateway while our child is alive
  // and has already reached the online state.
  if (managedGatewayIsAlive() && status.state === "online") {
    return;
  }

  if (!startup) {
    if (
      status.state === "error" &&
      Date.now() - lastStartAttempt < RESTART_BACKOFF_MS
    ) {
      throw new Error(status.message ?? "Gateway startup failed.");
    }

    startup = startGateway().finally(() => {
      startup = null;
    });
  }

  await startup;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const current = await probeGateway(2_000);
    if (current.running) {
      status = current;
      return;
    }
    await wait(250);
  }
  throw new Error(status.message ?? "Memo gateway is not available.");
}

export function registerGatewayLifecycle() {
  ipcMain.handle("gateway:restart", () => restartManagedGateway());
  ipcMain.handle("gateway:realtime-url", () => {
    const wsBase = GATEWAY_BASE_URL.replace(/^http/, "ws");
    return `${wsBase}/v1/realtime?token=${encodeURIComponent(getGatewayToken())}`;
  });
  ipcMain.handle("gateway:status", async () => {
    const current = await probeGateway();
    if (current.running) {
      status = current;
    } else if (managedGatewayIsAlive() && status.state === "online") {
      status = {
        state: "online",
        running: true,
        latencyMs: null,
        message: "Gateway is busy loading or running a local model.",
      };
      return status;
    } else if (status.state === "online") {
      status = current;
    }

    if (
      !current.running &&
      status.state !== "connecting" &&
      Date.now() - lastStartAttempt >= RESTART_BACKOFF_MS
    ) {
      void ensureGatewayRunning().catch((error: unknown) => {
        status = {
          state: "error",
          running: false,
          latencyMs: null,
          message: error instanceof Error ? error.message : String(error),
        };
      });
      status = { state: "connecting", running: false, latencyMs: null };
    }

    return status;
  });
}

export function stopManagedGateway() {
  quitting = true;
  invalidateProbeCache();
  managedGateway?.kill();
  managedGateway = null;
}

export async function restartManagedGateway() {
  quitting = false;
  invalidateProbeCache();
  const child = managedGateway;
  if (child) {
    child.kill();
    managedGateway = null;
    await wait(300);
  }
  status = { state: "offline", running: false, latencyMs: null };
  lastStartAttempt = 0;
  await ensureGatewayRunning();
}
