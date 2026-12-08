export const DEFAULT_AGENT_COLOR = "#6d8f82";

export function moderatedAgentColor(color: string): string {
  const safe = /^#[0-9a-f]{6}$/i.test(color) ? color : DEFAULT_AGENT_COLOR;
  return `color-mix(in srgb, ${safe} 72%, var(--muted-foreground) 28%)`;
}

/** A hex an `<input type="color">` accepts, resolving theme colors like var(--primary). */
export function agentColorHex(color: string): string {
  if (/^#[0-9a-f]{6}$/i.test(color)) return color;
  if (typeof document === "undefined") return DEFAULT_AGENT_COLOR;
  const probe = document.createElement("span");
  probe.style.color = color || DEFAULT_AGENT_COLOR;
  probe.style.display = "none";
  document.body.append(probe);
  const resolved = getComputedStyle(probe).color;
  probe.remove();
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return DEFAULT_AGENT_COLOR;
  context.fillStyle = "#000000";
  context.fillStyle = resolved;
  context.fillRect(0, 0, 1, 1);
  const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b]
    .map((channel) => channel.toString(16).padStart(2, "0"))
    .join("")}`;
}
