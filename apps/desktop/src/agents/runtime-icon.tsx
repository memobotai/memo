import type { CLIBackendId } from "@/agents/cli-options";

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
};

export function RuntimeIcon({
  runtime,
  className = "size-8",
}: Readonly<{ runtime: CLIBackendId | "provider"; className?: string }>) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white p-1.5 shadow-sm ring-1 ring-black/10 ${className}`}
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
  google: "antigravity",
  gemini: "antigravity",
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
  if (/gemini|google/.test(normalized)) return "antigravity";
  if (/grok|xai/.test(normalized)) return "grok-build";
  if (/openai|(^|[/:-])gpt[-/]|(^|[/:-])o[134](?:[-./:]|$)/.test(normalized)) {
    return "codex";
  }
  if (/ollama|llama|qwen|mistral|deepseek/.test(normalized)) return "ollama";
  return fallback;
}
