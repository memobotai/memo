import { useMemo, useRef, useState } from "react";
import { ChevronDownIcon, RefreshCwIcon, UploadIcon } from "lucide-react";
import { MascotAvatar, type MascotExpression } from "@/agents/mascot-body";
import {
  DEFAULT_MASCOT_BODY,
  MASCOT_BODIES,
  type MascotBodyId,
} from "@/agents/mascot-bodies";
import { DEFAULT_AGENT_COLOR } from "@/agents/agent-color";

const TABS = [
  ["bot", "Bot"],
  ["generate", "Generate"],
  ["upload", "Upload"],
] as const;

type TabId = (typeof TABS)[number][0];

/** Preset profile colors shown as swatches, plus the theme color and a custom picker. */
const PRESET_COLORS = [
  "#f38ba8",
  "#fab387",
  "#f9e2af",
  "#a6e3a1",
  "#94e2d5",
  "#89b4fa",
  "#cba6f7",
  "#eba0ac",
] as const;

const FACES: { id: MascotExpression; label: string }[] = [
  { id: "idle", label: "Idle" },
  { id: "loading", label: "Working" },
  { id: "done", label: "Happy" },
  { id: "error", label: "Worried" },
];

const GENERATE_BODIES: MascotBodyId[] = ["fuzzy", "plush"];

function seededShuffle(seed: number, values: readonly string[]): string[] {
  const next = [...values];
  let state = seed || 1;
  for (let i = next.length - 1; i > 0; i -= 1) {
    state = (state * 1664525 + 1013904223) >>> 0;
    const j = state % (i + 1);
    [next[i], next[j]] = [next[j], next[i]];
  }
  return next;
}

function BodyButton({
  body,
  color,
  selected,
  label,
  onSelect,
}: Readonly<{
  body: MascotBodyId;
  color: string;
  selected: boolean;
  label: string;
  onSelect: () => void;
}>) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={label}
      title={label}
      onClick={onSelect}
      className={`flex h-[58px] items-center justify-center rounded-xl transition-colors disabled:opacity-50 ${
        selected
          ? "bg-foreground/[0.08] ring-[1.5px] ring-inset ring-foreground/25"
          : "hover:bg-foreground/[0.05]"
      }`}
    >
      <MascotAvatar body={body} color={color} className="size-10" />
    </button>
  );
}

/** Downscale an uploaded picture to a small square data URL for storage. */
async function fileToAvatarDataUrl(file: File): Promise<string | null> {
  if (!file.type.startsWith("image/")) return null;
  const bitmap = await createImageBitmap(file);
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) return null;
  const scale = Math.max(size / bitmap.width, size / bitmap.height);
  const width = bitmap.width * scale;
  const height = bitmap.height * scale;
  context.drawImage(
    bitmap,
    (size - width) / 2,
    (size - height) / 2,
    width,
    height,
  );
  bitmap.close();
  return canvas.toDataURL("image/webp", 0.85);
}

export function AvatarEditor({
  body,
  color,
  avatarUrl,
  expression,
  onBody,
  onColor,
  onAvatarUrl,
  onExpression,
}: Readonly<{
  body: MascotBodyId;
  color: string;
  avatarUrl: string | null;
  /** null means follow the agent's activity. */
  expression: MascotExpression | null;
  onBody: (body: MascotBodyId) => void;
  onColor: (color: string) => void;
  onAvatarUrl: (avatarUrl: string | null) => void;
  onExpression: (expression: MascotExpression | null) => void;
}>) {
  const [tab, setTab] = useState<TabId>(avatarUrl ? "upload" : "bot");
  const [moreLooks, setMoreLooks] = useState(false);
  const [seed, setSeed] = useState(7);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const generated = useMemo(() => {
    const colors = seededShuffle(seed, PRESET_COLORS);
    return Array.from({ length: 15 }, (_, index) => ({
      body: GENERATE_BODIES[(index + seed) % GENERATE_BODIES.length],
      color: colors[index % colors.length],
    }));
  }, [seed]);

  const pickFile = (file: File | undefined) => {
    if (!file) return;
    void fileToAvatarDataUrl(file).then((dataUrl) => {
      if (dataUrl) onAvatarUrl(dataUrl);
    });
  };

  const reset = () => {
    onBody(DEFAULT_MASCOT_BODY);
    onColor(DEFAULT_AGENT_COLOR);
    onAvatarUrl(null);
    onExpression(null);
  };

  const customColor = /^#[0-9a-f]{6}$/i.test(color) ? color : "#6d8f82";

  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-popover text-popover-foreground shadow-xl">
      <div className="flex items-center gap-0.5 border-b border-border p-2">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`rounded-lg px-[11px] py-[5px] text-[13px] ${
              tab === id
                ? "bg-foreground/[0.08] font-medium text-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          onClick={reset}
          className="ml-auto rounded-lg px-[11px] py-[5px] text-[13px] text-muted-foreground hover:text-foreground"
        >
          Reset
        </button>
      </div>

      <div className="p-3">
        {tab === "bot" && (
          <div>
            <div className="grid grid-cols-5 gap-1.5">
              {Object.values(MASCOT_BODIES).map((mascotBody) => (
                <BodyButton
                  key={mascotBody.id}
                  body={mascotBody.id}
                  color={color}
                  selected={body === mascotBody.id}
                  label={mascotBody.name}
                  onSelect={() => onBody(mascotBody.id)}
                />
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 px-1 pb-1 pt-3.5">
              {PRESET_COLORS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  aria-pressed={color.toLowerCase() === preset}
                  aria-label={`Color ${preset}`}
                  title={preset}
                  onClick={() => onColor(preset)}
                  className={`size-6 rounded-full transition-transform ${
                    color.toLowerCase() === preset
                      ? "ring-2 ring-foreground/80 ring-offset-2 ring-offset-popover"
                      : "hover:scale-110"
                  }`}
                  style={{ backgroundColor: preset }}
                />
              ))}
              <button
                type="button"
                aria-pressed={color === "var(--primary)"}
                aria-label="Theme color"
                title="Theme color"
                onClick={() => onColor("var(--primary)")}
                className={`flex size-6 items-center justify-center rounded-full bg-[conic-gradient(from_0deg,#f38ba8,#fab387,#f9e2af,#a6e3a1,#94e2d5,#89b4fa,#cba6f7,#eba0ac,#f38ba8)] ${
                  color === "var(--primary)"
                    ? "ring-2 ring-foreground/80 ring-offset-2 ring-offset-popover"
                    : "hover:scale-110"
                }`}
              >
                <span className="size-3 rounded-full bg-popover" />
              </button>
              <label
                className="relative flex size-6 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-dashed border-border"
                title="Custom color"
                style={{ backgroundColor: customColor }}
              >
                <input
                  type="color"
                  value={customColor}
                  onChange={(event) => onColor(event.target.value)}
                  aria-label="Custom profile color"
                  className="absolute inset-0 cursor-pointer opacity-0"
                />
              </label>
            </div>
            <button
              type="button"
              aria-expanded={moreLooks}
              onClick={() => setMoreLooks((value) => !value)}
              className="mx-auto mt-2.5 flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground"
            >
              More looks
              <ChevronDownIcon
                className={`size-3 transition-transform ${moreLooks ? "rotate-180" : ""}`}
              />
            </button>
            {moreLooks && (
              <div>
                <div className="flex flex-wrap items-center justify-center gap-1.5 px-1 pb-1 pt-2.5">
                  <span className="mr-0.5 text-[12px] text-muted-foreground">
                    Face
                  </span>
                  <button
                    type="button"
                    aria-pressed={expression === null}
                    onClick={() => onExpression(null)}
                    className={`rounded-full px-2.5 py-1 text-[12px] ${
                      expression === null
                        ? "bg-foreground/15 text-foreground"
                        : "bg-foreground/[0.04] text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    Auto
                  </button>
                  {FACES.map((face) => (
                    <button
                      key={face.id}
                      type="button"
                      aria-pressed={expression === face.id}
                      onClick={() =>
                        onExpression(expression === face.id ? null : face.id)
                      }
                      className={`rounded-full px-2.5 py-1 text-[12px] ${
                        expression === face.id
                          ? "bg-foreground/15 text-foreground"
                          : "bg-foreground/[0.04] text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {face.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {tab === "generate" && (
          <div>
            <div className="grid grid-cols-5 gap-1.5">
              {generated.map((option, index) => (
                <BodyButton
                  key={`${option.body}-${option.color}-${index}`}
                  body={option.body}
                  color={option.color}
                  selected={body === option.body && color === option.color}
                  label={`${option.body} ${option.color}`}
                  onSelect={() => {
                    onBody(option.body);
                    onColor(option.color);
                  }}
                />
              ))}
            </div>
            <button
              type="button"
              onClick={() => setSeed((value) => value + 1)}
              className="mx-auto mt-2.5 flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground"
            >
              <RefreshCwIcon className="size-3" />
              Shuffle
            </button>
          </div>
        )}

        {tab === "upload" && (
          <div>
            {avatarUrl && (
              <div className="mb-3 flex items-center gap-3">
                <img
                  src={avatarUrl}
                  alt="Uploaded avatar"
                  className="size-12 rounded-full object-cover ring-1 ring-border"
                />
                <button
                  type="button"
                  onClick={() => onAvatarUrl(null)}
                  className="text-[12px] text-muted-foreground underline-offset-2 hover:underline"
                >
                  Remove picture
                </button>
              </div>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/gif,image/webp"
              className="sr-only"
              onChange={(event) => {
                pickFile(event.target.files?.[0]);
                event.target.value = "";
              }}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                pickFile(event.dataTransfer.files?.[0]);
              }}
              className={`flex w-full flex-col items-center gap-1.5 rounded-xl border-[1.5px] border-dashed px-3 py-6 text-center text-[13px] transition-colors ${
                dragging
                  ? "border-foreground/40 text-foreground"
                  : "border-foreground/15 text-muted-foreground hover:border-foreground/25 hover:text-foreground"
              }`}
            >
              <UploadIcon className="size-5" />
              <span>Drop a picture here, or choose one</span>
              <span className="text-[12px] text-muted-foreground/80">
                PNG, JPEG, GIF, or WebP · up to 10 MB
              </span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
