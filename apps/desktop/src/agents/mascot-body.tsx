import { useId, type CSSProperties } from "react";
import {
  DEFAULT_MASCOT_BODY,
  MASCOT_BODIES,
  type MascotBodyId,
} from "@/agents/mascot-bodies";

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/** Blend a hex color toward white, so the shape keeps a soft top-left light. */
function tint(hex: string, amount: number): string {
  const value = Number.parseInt(hex.slice(1), 16);
  const channels = [(value >> 16) & 255, (value >> 8) & 255, value & 255];
  return `#${channels
    .map((channel) =>
      Math.round(channel + (255 - channel) * amount)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

function isDark(hex: string): boolean {
  const value = Number.parseInt(hex.slice(1), 16);
  const [r, g, b] = [(value >> 16) & 255, (value >> 8) & 255, value & 255].map(
    (channel) => {
      const value = channel / 255;
      return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    },
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.28;
}

/**
 * Renders a bot's mascot as an inline SVG: the generated body outline plus a
 * simple face placed where the body data says it fits, unless the body brings
 * its own face markup.
 *
 * The generated body markup is a bare `<path>`, so it has to live inside an
 * `<svg>` element. Injected into a `<div>` the browser parses it in the HTML
 * namespace and paints nothing. Each instance owns its gradient id so several
 * avatars can share a page without clashing.
 */
export function MascotAvatar({
  body,
  color,
  className = "size-8",
}: Readonly<{ body: MascotBodyId; color?: string; className?: string }>) {
  const gradientId = `mascot-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const definition = MASCOT_BODIES[body] ?? MASCOT_BODIES[DEFAULT_MASCOT_BODY];
  const hex = color && HEX_COLOR.test(color) ? color : null;
  const from = hex ? tint(hex, 0.42) : "var(--primary)";
  const to = hex ? tint(hex, 0.04) : "var(--brand)";
  const ink = hex ? (isDark(hex) ? "#f8fafc" : "#101623") : "var(--background)";
  const { x, y, scale } = definition.anchor;
  const seed = [...gradientId].reduce((sum, char) => sum + char.charCodeAt(0), 0);
  const motionStyle = {
    "--mascot-blink-delay": `${-(seed % 4700)}ms`,
    "--mascot-smile-delay": `${-((seed * 7) % 5300)}ms`,
  } as CSSProperties;

  return (
    <svg
      viewBox="0 0 200 200"
      className={`mascot-avatar ${className}`}
      style={motionStyle}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor={from} />
          <stop offset="100%" stopColor={to} />
        </linearGradient>
      </defs>
      <g className="mascot-float">
        <g
          dangerouslySetInnerHTML={{
            __html: definition.body.replace("{{GRADIENT}}", `url(#${gradientId})`),
          }}
        />
        {definition.face ? (
          <g
            dangerouslySetInnerHTML={{
              __html: definition.face.replaceAll("{{INK}}", ink),
            }}
          />
        ) : (
          <g transform={`translate(${x} ${y}) scale(${scale})`}>
            {definition.facePlate ? (
              <circle cx="0" cy="0" r={definition.facePlate} fill={to} />
            ) : null}
            <ellipse className="mascot-eye" cx="-19" cy="-4" rx="8" ry="10" fill={ink} />
            <ellipse className="mascot-eye" cx="19" cy="-4" rx="8" ry="10" fill={ink} />
            <path
              className="mascot-smile"
              d="M -15 12 Q 0 24 15 12"
              fill="none"
              stroke={ink}
              strokeWidth="6"
              strokeLinecap="round"
            />
          </g>
        )}
      </g>
    </svg>
  );
}
