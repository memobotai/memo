import type { CLIBackendId } from "@/agents/cli-options";
import { cn } from "@/lib/utils";

const RUNTIME_ICON_PATHS: Record<CLIBackendId | "provider", string> = {
  provider: "/runtime-icons/provider.svg",
  codex: "/runtime-icons/codex.svg",
  claude: "/runtime-icons/claude.svg",
  antigravity: "/runtime-icons/antigravity.svg",
  opencode: "/runtime-icons/opencode.svg",
  ollama: "/runtime-icons/ollama.svg",
  lmstudio: "/runtime-icons/lmstudio.svg",
  "grok-build": "/runtime-icons/grok-build.svg",
  cursor: "/runtime-icons/cursor.svg",
  hermes: "/runtime-icons/hermes.svg",
  pi: "/runtime-icons/pi.svg",
  devin: "/runtime-icons/devin.svg",
  copilot: "/runtime-icons/copilot.svg",
  cline: "/runtime-icons/cline.svg",
  qwen: "/runtime-icons/qwen.svg",
  kimi: "/runtime-icons/kimi.svg",
  droid: "/runtime-icons/droid.svg",
  "command-code": "/runtime-icons/command-code.svg",
  kiro: "/runtime-icons/kiro.svg",
  qoder: "/runtime-icons/qoder.svg",
  omp: "/runtime-icons/omp.svg",
  "minimax-code": "/runtime-icons/minimax-code.svg",
  "mistral-vibe": "/runtime-icons/mistral-vibe.svg",
  gemini: "/runtime-icons/gemini.svg",
  deepseek: "/runtime-icons/deepseek.svg",
};

// Brand accent per runtime, used for subtle tints in the engine cards and
// runtime rail.
const RUNTIME_ACCENTS: Record<CLIBackendId | "provider", string> = {
  provider: "#64748B",
  codex: "#10A37F",
  claude: "#D97757",
  antigravity: "#4285F4",
  opencode: "#64748B",
  ollama: "#334155",
  lmstudio: "#7C3AED",
  "grok-build": "#475569",
  cursor: "#2563EB",
  hermes: "#D97706",
  pi: "#0EA5E9",
  devin: "#10B981",
  copilot: "#24292F",
  cline: "#1C1C24",
  qwen: "#6F69F7",
  kimi: "#1783FF",
  droid: "#F97316",
  "command-code": "#8C4EDD",
  kiro: "#7B3FE4",
  qoder: "#22C55E",
  omp: "#EC4899",
  "minimax-code": "#E11D48",
  "mistral-vibe": "#FA520F",
  gemini: "#8E75B2",
  deepseek: "#5786FE",
};

export function runtimeAccent(runtime: CLIBackendId | "provider"): string {
  return RUNTIME_ACCENTS[runtime];
}

// Logos that already ship as a filled tile or with built-in padding fill the
// icon box.
const PLATED_RUNTIMES = new Set<CLIBackendId | "provider">([
  "lmstudio",
  "kiro",
  "qoder",
  "omp",
  "command-code",
  "grok-build",
  "gemini",
  "minimax-code",
]);

export function RuntimeIcon({
  runtime,
  className = "size-8",
}: Readonly<{ runtime: CLIBackendId | "provider"; className?: string }>) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center overflow-hidden border border-slate-900/10 bg-slate-100 dark:border-white/15",
        className,
        PLATED_RUNTIMES.has(runtime) ? "p-0" : "p-1.5",
      )}
    >
      <img
        src={RUNTIME_ICON_PATHS[runtime]}
        alt=""
        className="size-full object-contain"
        draggable={false}
      />
    </span>
  );
}

// Provider prefixes (as used by the model catalog's `provider/model` ids)
// mapped onto the runtime icon that best represents them.
const PROVIDER_RUNTIME: Record<string, CLIBackendId> = {
  anthropic: "claude",
  claude: "claude",
  google: "gemini",
  gemini: "gemini",
  openai: "codex",
  chatgpt: "codex",
  codex: "codex",
  xai: "grok-build",
  grok: "grok-build",
  "grok-build": "grok-build",
  ollama: "ollama",
  lmstudio: "lmstudio",
  opencode: "opencode",
  "opencode-go": "opencode",
  qwen: "qwen",
  dashscope: "qwen",
  kimi: "kimi",
  moonshot: "kimi",
  moonshotai: "kimi",
  deepseek: "deepseek",
  mistral: "mistral-vibe",
  mistralai: "mistral-vibe",
  codestral: "mistral-vibe",
  copilot: "copilot",
  github: "copilot",
  cline: "cline",
  droid: "droid",
  factory: "droid",
  kiro: "kiro",
  qoder: "qoder",
  omp: "omp",
  minimax: "minimax-code",
  "minimax-code": "minimax-code",
  "command-code": "command-code",
  commandcode: "command-code",
};

export function modelProviderRuntime(
  model: string,
  fallback: CLIBackendId,
): CLIBackendId | "provider" {
  const normalized = model.toLowerCase().replace(/^openrouter:/, "");
  const prefix = normalized.split(/[/:]/, 1)[0];
  const byPrefix = PROVIDER_RUNTIME[prefix];
  if (byPrefix) return byPrefix;
  // A `provider/model` id whose provider has no dedicated icon gets the
  // generic provider glyph instead of the selected runtime's icon.
  if (normalized.includes("/")) return "provider";
  if (/claude|anthropic/.test(normalized)) return "claude";
  if (/gemini|google/.test(normalized)) return "gemini";
  if (/grok|xai/.test(normalized)) return "grok-build";
  if (/openai|(^|[/:-])gpt[-/]|(^|[/:-])o[134](?:[-./:]|$)/.test(normalized)) {
    return "codex";
  }
  if (/qwen/.test(normalized)) return "qwen";
  if (/kimi|moonshot/.test(normalized)) return "kimi";
  if (/deepseek/.test(normalized)) return "deepseek";
  if (/mistral|codestral|vibe/.test(normalized)) return "mistral-vibe";
  if (/copilot|github/.test(normalized)) return "copilot";
  if (/cline/.test(normalized)) return "cline";
  if (/droid|factory/.test(normalized)) return "droid";
  if (/kiro/.test(normalized)) return "kiro";
  if (/qoder/.test(normalized)) return "qoder";
  if (/minimax/.test(normalized)) return "minimax-code";
  if (/command[- ]?code/.test(normalized)) return "command-code";
  if (/omp|oh-my-pi/.test(normalized)) return "omp";
  if (/ollama|llama/.test(normalized)) return "ollama";
  return fallback;
}
