import { useId, useMemo, type CSSProperties } from "react";
import {
  DEFAULT_MASCOT_BODY,
  MASCOT_BODIES,
  type MascotBodyId,
} from "@/agents/mascot-bodies";
import { agentColorHex } from "@/agents/agent-color";

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/** The face a mascot wears. Mirrors the agent activity states. */
export type MascotExpression = "idle" | "loading" | "done" | "error";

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

/** Blend a hex color toward black, the counterpart to tint(). */
function shade(hex: string, amount: number): string {
  const value = Number.parseInt(hex.slice(1), 16);
  const channels = [(value >> 16) & 255, (value >> 8) & 255, value & 255];
  return `#${channels
    .map((channel) =>
      Math.round(channel * (1 - amount))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/** Deterministic PRNG so a color always produces the same blob. */
function seededRandom(seed: string): () => number {
  let state = [...seed].reduce((sum, char) => sum + char.charCodeAt(0), 0) || 1;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

/**
 * The plush avatar: a cluster of heavily blurred circles in shades of the
 * agent's color, clipped to a disc — a soft fuzzy blob.
 */
function PlushAvatar({
  color,
  className,
}: Readonly<{ color?: string; className?: string }>) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const clipId = `plush-clip-${uid}`;
  const blurId = `plush-blur-${uid}`;
  const base = agentColorHex(color ?? "");
  const random = seededRandom(base);
  const palette = [
    tint(base, 0.55),
    tint(base, 0.3),
    base,
    tint(base, 0.12),
    shade(base, 0.14),
    shade(base, 0.3),
  ];
  const blobs = Array.from({ length: 7 }, (_, index) => {
    const angle = random() * Math.PI * 2;
    const distance = 18 + random() * 42;
    return {
      cx: 100 + Math.cos(angle) * distance * 1.15,
      cy: 102 + Math.sin(angle) * distance * 0.9,
      r: 42 + random() * 34,
      fill: palette[Math.floor(random() * palette.length)],
      opacity: 0.75 + random() * 0.25,
      key: index,
    };
  });
  return (
    <svg
      viewBox="0 0 200 200"
      className={`mascot-avatar ${className}`}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <clipPath id={clipId}>
          <circle cx="100" cy="100" r="94" />
        </clipPath>
        <filter id={blurId} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="16" />
        </filter>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        <g className="mascot-float">
          {blobs.map((blob) => (
            <circle
              key={blob.key}
              cx={blob.cx}
              cy={blob.cy}
              r={blob.r}
              fill={blob.fill}
              opacity={blob.opacity}
              filter={`url(#${blurId})`}
            />
          ))}
        </g>
      </g>
    </svg>
  );
}

/**
 * The fuzzy avatar: a carpet-pile texture in the agent's color. Hundreds of
 * tiny fibers in shades of the base color are scattered across a disc and
 * lightly blurred, so at avatar size they merge into a soft shaggy surface.
 * `color` may be a theme var; agentColorHex resolves it.
 */
function CarpetAvatar({
  color,
  className,
}: Readonly<{ color?: string; className?: string }>) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const clipId = `carpet-clip-${uid}`;
  const blurId = `carpet-blur-${uid}`;
  const base = agentColorHex(color ?? "");
  const fibers = useMemo(() => {
    const random = seededRandom(base);
    const palette = [
      tint(base, 0.55),
      tint(base, 0.3),
      base,
      tint(base, 0.12),
      shade(base, 0.14),
      shade(base, 0.3),
    ];
    return Array.from({ length: 900 }, (_, index) => {
      let x = 0;
      let y = 0;
      do {
        x = 12 + random() * 176;
        y = 12 + random() * 176;
      } while ((x - 100) ** 2 + (y - 100) ** 2 > 86 ** 2);
      const width = 2 + random() * 2.5;
      return {
        key: index,
        x,
        y,
        width,
        height: 7 + random() * 8,
        angle: random() * 180,
        fill: palette[Math.floor(random() * palette.length)],
        opacity: 0.45 + random() * 0.45,
      };
    });
  }, [base]);
  return (
    <svg
      viewBox="0 0 200 200"
      className={`mascot-avatar ${className}`}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <clipPath id={clipId}>
          <circle cx="100" cy="100" r="92" />
        </clipPath>
        <filter
          id={blurId}
          x="-20%"
          y="-20%"
          width="140%"
          height="140%"
        >
          <feGaussianBlur stdDeviation="0.7" />
        </filter>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        <g className="mascot-float" filter={`url(#${blurId})`}>
          <circle cx="100" cy="100" r="92" fill={shade(base, 0.3)} />
          {fibers.map((fiber) => (
            <rect
              key={fiber.key}
              x={fiber.x}
              y={fiber.y}
              width={fiber.width}
              height={fiber.height}
              rx={fiber.width / 2}
              fill={fiber.fill}
              opacity={fiber.opacity}
              transform={`rotate(${fiber.angle} ${fiber.x} ${fiber.y})`}
            />
          ))}
        </g>
      </g>
    </svg>
  );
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
  expression = "idle",
}: Readonly<{
  body: MascotBodyId;
  color?: string;
  className?: string;
  expression?: MascotExpression;
}>) {
  if (body === "fuzzy") {
    return <CarpetAvatar color={color} className={className} />;
  }
  if (body === "plush") {
    return <PlushAvatar color={color} className={className} />;
  }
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
        ) : expression === "done" ? (
          <g transform={`translate(${x} ${y}) scale(${scale})`}>
            {definition.facePlate ? (
              <circle cx="0" cy="0" r={definition.facePlate} fill={to} />
            ) : null}
            <path
              d="M -28 -2 Q -19 -15 -10 -2"
              fill="none"
              stroke={ink}
              strokeWidth="5"
              strokeLinecap="round"
            />
            <path
              d="M 10 -2 Q 19 -15 28 -2"
              fill="none"
              stroke={ink}
              strokeWidth="5"
              strokeLinecap="round"
            />
            <path
              d="M -17 6 Q 0 27 17 6"
              fill="none"
              stroke={ink}
              strokeWidth="6"
              strokeLinecap="round"
            />
          </g>
        ) : expression === "error" ? (
          <g transform={`translate(${x} ${y}) scale(${scale})`}>
            {definition.facePlate ? (
              <circle cx="0" cy="0" r={definition.facePlate} fill={to} />
            ) : null}
            <path
              d="M -31 -24 L -11 -17"
              fill="none"
              stroke={ink}
              strokeWidth="4"
              strokeLinecap="round"
            />
            <path
              d="M 31 -24 L 11 -17"
              fill="none"
              stroke={ink}
              strokeWidth="4"
              strokeLinecap="round"
            />
            <ellipse className="mascot-eye" cx="-19" cy="-4" rx="8" ry="10" fill={ink} />
            <ellipse className="mascot-eye" cx="19" cy="-4" rx="8" ry="10" fill={ink} />
            <path
              d="M -15 13 Q 0 3 15 13"
              fill="none"
              stroke={ink}
              strokeWidth="6"
              strokeLinecap="round"
            />
          </g>
        ) : expression === "loading" ? (
          <g transform={`translate(${x} ${y}) scale(${scale})`}>
            {definition.facePlate ? (
              <circle cx="0" cy="0" r={definition.facePlate} fill={to} />
            ) : null}
            <ellipse className="mascot-eye" cx="-19" cy="-4" rx="8" ry="10" fill={ink} />
            <ellipse className="mascot-eye" cx="19" cy="-4" rx="8" ry="10" fill={ink} />
            <path
              d="M -11 17 L 11 17"
              fill="none"
              stroke={ink}
              strokeWidth="6"
              strokeLinecap="round"
            />
          </g>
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
