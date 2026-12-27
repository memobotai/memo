"use client";

import { TooltipIconButton } from "@/components/tooltip-icon-button";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { speechMeter } from "@/lib/native-speech-dictation";
import {
  GeminiLiveConnection,
  type GeminiLiveTranscriptUpdate,
} from "@/lib/gemini-live";
import {
  describeMicrophoneError,
  getSavedMicrophoneId,
  listAudioInputDevices,
  saveMicrophoneId,
  type AudioInputDevice,
} from "@/lib/audio-input";
import { useAgents } from "@/agents/agent-provider";
import {
  buildVoiceAgentConfig,
  buildVoiceToolDeclarations,
  describeVoiceTool,
  extractMessageText,
  formatChatHistory,
  messageRole,
} from "@/lib/voice-tools";
import {
  AuiIf,
  useAssistantRuntime,
  useAuiState,
  useComposer,
  useComposerRuntime,
  useVoiceControls,
  useVoiceState,
  useVoiceVolume,
} from "@assistant-ui/react";
import {
  MicIcon,
  MicOffIcon,
  PhoneIcon,
  PhoneOffIcon,
  ShieldAlertIcon,
  SquareIcon,
} from "lucide-react";
import {
  agentResultNotice,
  approvalPromptNotice,
  isInjectedVoiceNotice,
  parseApprovalPhrase,
} from "@/lib/voice-approval";
import {
  respondToPermission,
  usePermissionRequests,
} from "@/lib/permission-requests";
import {
  type FC,
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";

export type VoiceOrbState =
  "idle" | "connecting" | "listening" | "speaking" | "muted" | "error";

export type VoiceOrbVariant = "default" | "blue" | "violet" | "emerald";

const VARIANT_COLORS: Record<VoiceOrbVariant, [number, number, number][]> = {
  default: [
    [0.55, 0.55, 0.6],
    [0.7, 0.7, 0.75],
    [0.4, 0.4, 0.45],
  ],
  blue: [
    [0.2, 0.5, 1.0],
    [0.4, 0.7, 1.0],
    [0.1, 0.3, 0.8],
  ],
  violet: [
    [0.6, 0.3, 1.0],
    [0.8, 0.5, 1.0],
    [0.4, 0.15, 0.8],
  ],
  emerald: [
    [0.15, 0.75, 0.55],
    [0.3, 0.9, 0.7],
    [0.1, 0.55, 0.4],
  ],
};

type OrbParams = {
  speed: number;
  amplitude: number;
  glow: number;
  brightness: number;
  pulse: number;
  saturation: number;
};

const STATE_PARAMS: Record<VoiceOrbState, OrbParams> = {
  idle: {
    speed: 0.15,
    amplitude: 0.04,
    glow: 0.15,
    brightness: 0.55,
    pulse: 0.0,
    saturation: 0.7,
  },
  connecting: {
    speed: 0.5,
    amplitude: 0.1,
    glow: 0.45,
    brightness: 0.75,
    pulse: 1.0,
    saturation: 0.9,
  },
  listening: {
    speed: 0.4,
    amplitude: 0.14,
    glow: 0.5,
    brightness: 0.85,
    pulse: 0.0,
    saturation: 1.0,
  },
  speaking: {
    speed: 1.4,
    amplitude: 0.35,
    glow: 0.9,
    brightness: 1.0,
    pulse: 0.0,
    saturation: 1.0,
  },
  muted: {
    speed: 0.06,
    amplitude: 0.015,
    glow: 0.08,
    brightness: 0.35,
    pulse: 0.0,
    saturation: 0.2,
  },
  error: {
    speed: 0.3,
    amplitude: 0.05,
    glow: 0.2,
    brightness: 0.5,
    pulse: 0.5,
    saturation: 0.5,
  },
};

const VERT_SRC = `#version 300 es
in vec2 a_position;
out vec2 v_uv;
void main() {
  v_uv = a_position * 0.5 + 0.5;
  gl_Position = vec4(a_position, 0.0, 1.0);
}`;

const FRAG_SRC = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform float u_time;
uniform float u_speed;
uniform float u_amplitude;
uniform float u_glow;
uniform float u_brightness;
uniform float u_pulse;
uniform float u_saturation;
uniform vec3 u_color0;
uniform vec3 u_color1;
uniform vec3 u_color2;
uniform float u_dpr;

// Simplex-like noise (3D)
vec3 mod289(vec3 x) { return x - floor(x / 289.0) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x / 289.0) * 289.0; }
vec4 permute(vec4 x) { return mod289((x * 34.0 + 1.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  vec3 i = floor(v + dot(v, vec3(C.y)));
  vec3 x0 = v - i + dot(i, vec3(C.x));
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g, l.zxy);
  vec3 i2 = max(g, l.zxy);
  vec3 x1 = x0 - i1 + C.x;
  vec3 x2 = x0 - i2 + C.y;
  vec3 x3 = x0 - 0.5;
  i = mod289(i);
  vec4 p = permute(permute(permute(
    i.z + vec4(0.0, i1.z, i2.z, 1.0))
    + i.y + vec4(0.0, i1.y, i2.y, 1.0))
    + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  vec4 j = p - 49.0 * floor(p / 49.0);
  vec4 x_ = floor(j / 7.0);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = (x_ * 2.0 + 0.5) / 7.0 - 1.0;
  vec4 y = (y_ * 2.0 + 0.5) / 7.0 - 1.0;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 g0 = vec3(a0.xy, h.x);
  vec3 g1 = vec3(a0.zw, h.y);
  vec3 g2 = vec3(a1.xy, h.z);
  vec3 g3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(g0,g0), dot(g1,g1), dot(g2,g2), dot(g3,g3)));
  g0 *= norm.x; g1 *= norm.y; g2 *= norm.z; g3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0,x0), dot(x1,x1), dot(x2,x2), dot(x3,x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(g0,x0), dot(g1,x1), dot(g2,x2), dot(g3,x3)));
}

void main() {
  vec2 uv = v_uv * 2.0 - 1.0;
  float dist = length(uv);
  float t = u_time * u_speed;

  // Perfect circle — hard boundary, soft anti-aliased edge
  float radius = 0.44;
  float circle = 1.0 - smoothstep(radius - 0.008, radius + 0.008, dist);

  if (circle < 0.001) {
    // Outer glow only
    float glowDist = dist - radius;
    float glow = exp(-glowDist * 12.0) * u_glow * 0.4;
    vec3 glowColor = mix(u_color0, u_color1, 0.5);
    fragColor = vec4(glowColor * glow, glow);
    return;
  }

  float n1 = snoise(vec3(uv * 2.0, t * 0.6)) * 0.5 + 0.5;
  float n2 = snoise(vec3(uv * 3.5 + 7.0, t * 0.9)) * 0.5 + 0.5;
  float n3 = snoise(vec3(uv * 1.5 - 3.0, t * 0.4 + 10.0)) * 0.5 + 0.5;

  vec2 distort = vec2(
    snoise(vec3(uv * 2.0 + 5.0, t * 0.7)),
    snoise(vec3(uv * 2.0 + 15.0, t * 0.7))
  ) * u_amplitude * 2.0;
  float n4 = snoise(vec3((uv + distort) * 3.0, t * 0.5)) * 0.5 + 0.5;

  vec3 col = mix(u_color0, u_color1, n1);
  col = mix(col, u_color2, n2 * 0.5);
  col = mix(col, u_color1 * 1.3, n4 * 0.4);

  float vein = pow(n3, 3.0) * u_amplitude * 6.0;
  col += vein * mix(u_color1, vec3(1.0), 0.3);

  float centerDist = dist / radius;
  float depthShade = 1.0 - centerDist * centerDist * 0.4;
  col *= depthShade;

  float rim = pow(centerDist, 4.0) * 0.6;
  col += rim * mix(u_color0, vec3(1.0), 0.5);

  vec2 lightPos = vec2(-0.15, -0.18);
  float specDist = length(uv - lightPos);
  float spec = exp(-specDist * specDist * 30.0) * 0.7;
  col += spec * vec3(1.0);

  vec2 lightPos2 = vec2(0.2, 0.25);
  float spec2 = exp(-length(uv - lightPos2) * 8.0) * 0.15;
  col += spec2 * u_color1;

  float pulseFactor = 1.0 + u_pulse * sin(u_time * 3.5) * 0.35;

  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(vec3(lum), col, u_saturation);

  col *= u_brightness * pulseFactor;

  fragColor = vec4(col, circle);
}`;

function createShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function initWebGL(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    premultipliedAlpha: false,
    antialias: true,
  });
  if (!gl) return null;

  const vs = createShader(gl, gl.VERTEX_SHADER, VERT_SRC);
  const fs = createShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
  if (!vs || !fs) return null;

  const program = gl.createProgram()!;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
    gl.STATIC_DRAW,
  );
  const loc = gl.getAttribLocation(program, "a_position");
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

  const uniforms = {
    u_time: gl.getUniformLocation(program, "u_time"),
    u_speed: gl.getUniformLocation(program, "u_speed"),
    u_amplitude: gl.getUniformLocation(program, "u_amplitude"),
    u_glow: gl.getUniformLocation(program, "u_glow"),
    u_brightness: gl.getUniformLocation(program, "u_brightness"),
    u_pulse: gl.getUniformLocation(program, "u_pulse"),
    u_saturation: gl.getUniformLocation(program, "u_saturation"),
    u_color0: gl.getUniformLocation(program, "u_color0"),
    u_color1: gl.getUniformLocation(program, "u_color1"),
    u_color2: gl.getUniformLocation(program, "u_color2"),
    u_dpr: gl.getUniformLocation(program, "u_dpr"),
  };

  return { gl, uniforms };
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

export type VoiceOrbProps = {
  state?: VoiceOrbState;
  variant?: VoiceOrbVariant;
  className?: string;
  externalVolume?: number;
};

export function deriveVoiceOrbState(
  voiceState: ReturnType<typeof useVoiceState>,
): VoiceOrbState {
  if (!voiceState) return "idle";
  if (voiceState.status.type === "starting") return "connecting";
  if (voiceState.status.type === "ended") return "idle";
  if (voiceState.isMuted) return "muted";
  if (voiceState.mode === "speaking") return "speaking";
  return "listening";
}

export const VoiceOrb: FC<VoiceOrbProps> = memo(
  ({ state: stateProp, variant = "default", className, externalVolume }) => {
    const voiceState = useVoiceState();
    const state = stateProp ?? deriveVoiceOrbState(voiceState);
    const volume = useVoiceVolume();
    const volumeRef = useRef(0);
    volumeRef.current = externalVolume ?? volume;
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const glRef = useRef<ReturnType<typeof initWebGL>>(null);
    const animRef = useRef(0);
    const startTime = useRef(performance.now());

    const currentParams = useRef({ ...STATE_PARAMS.idle });
    const targetParams = useRef({ ...STATE_PARAMS.idle });

    useEffect(() => {
      targetParams.current = { ...STATE_PARAMS[state] };
    }, [state]);

    const colors = VARIANT_COLORS[variant];

    const [ready, setReady] = useState(false);
    useEffect(() => {
      const id = requestAnimationFrame(() => setReady(true));
      return () => {
        cancelAnimationFrame(id);
        setReady(false);
      };
    }, []);

    const render = useCallback(() => {
      const ctx = glRef.current;
      if (!ctx) return;
      const { gl, uniforms } = ctx;
      const canvas = canvasRef.current;
      if (!canvas) return;

      const p = currentParams.current;
      const tp = targetParams.current;
      const s = 0.045;
      p.speed = lerp(p.speed, tp.speed, s);
      p.amplitude = lerp(p.amplitude, tp.amplitude, s);
      p.glow = lerp(p.glow, tp.glow, s);
      p.brightness = lerp(p.brightness, tp.brightness, s);
      p.pulse = lerp(p.pulse, tp.pulse, s);
      p.saturation = lerp(p.saturation, tp.saturation, s);

      const elapsed = (performance.now() - startTime.current) / 1000;

      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      const w = Math.round(rect.width * dpr);
      const h = Math.round(rect.height * dpr);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);

      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      const vol = volumeRef.current;

      gl.uniform1f(uniforms.u_time, elapsed);
      gl.uniform1f(uniforms.u_speed, p.speed + vol * 0.4);
      gl.uniform1f(uniforms.u_amplitude, p.amplitude + vol * 0.12);
      gl.uniform1f(uniforms.u_glow, p.glow + vol * 0.2);
      gl.uniform1f(uniforms.u_brightness, p.brightness);
      gl.uniform1f(uniforms.u_pulse, p.pulse);
      gl.uniform1f(uniforms.u_saturation, p.saturation);
      gl.uniform3fv(uniforms.u_color0, colors[0]!);
      gl.uniform3fv(uniforms.u_color1, colors[1]!);
      gl.uniform3fv(uniforms.u_color2, colors[2]!);
      gl.uniform1f(uniforms.u_dpr, dpr);

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      animRef.current = requestAnimationFrame(render);
    }, [colors]);

    useEffect(() => {
      if (!ready) return;
      const canvas = canvasRef.current;
      if (!canvas) return;

      glRef.current = initWebGL(canvas);
      if (!glRef.current) return;

      animRef.current = requestAnimationFrame(render);

      return () => {
        cancelAnimationFrame(animRef.current);
        const ctx = glRef.current;
        if (ctx) {
          const ext = ctx.gl.getExtension("WEBGL_lose_context");
          ext?.loseContext();
        }
        glRef.current = null;
      };
    }, [ready, render]);

    return (
      <canvas
        ref={canvasRef}
        className={cn("aui-voice-orb size-16 shrink-0", className)}
        data-state={state}
      />
    );
  },
);

VoiceOrb.displayName = "VoiceOrb";

const VOICE_BAR_WEIGHTS = [0.5, 0.8, 1, 0.72, 0.45] as const;

export const ComposerVoiceButton: FC = () => {
  const dictation = useComposer((state) => state.dictation);
  const meter = useSyncExternalStore(
    speechMeter.subscribe,
    speechMeter.getSnapshot,
    speechMeter.getSnapshot,
  );
  const [isVoiceModeOpen, setIsVoiceModeOpen] = useState(false);
  const isActive = dictation != null;
  const hasError = meter.phase === "error";

  const openVoiceMode = () => {
    setIsVoiceModeOpen(true);
  };

  return (
    <>
      <TooltipIconButton
        tooltip={
          hasError ? `Retry voice input: ${meter.message}` : "Open voice mode"
        }
        side="bottom"
        type="button"
        variant={isActive ? "secondary" : "ghost"}
        size="icon"
        className="aui-composer-voice size-7 rounded-md"
        aria-label={hasError ? "Retry voice input" : "Open voice mode"}
        aria-pressed={isVoiceModeOpen}
        onClick={openVoiceMode}
      >
        {isActive ? (
          <span
            className="flex h-4 items-center justify-center gap-px"
            aria-hidden="true"
          >
            {VOICE_BAR_WEIGHTS.map((weight) => (
              <span
                key={weight}
                className="bg-primary block w-0.5 rounded-full transition-[height] duration-75"
                style={{
                  height: `${4 + Math.round(meter.volume * weight * 12)}px`,
                }}
              />
            ))}
          </span>
        ) : (
          <MicIcon className="size-4" />
        )}
      </TooltipIconButton>
      {isVoiceModeOpen ? (
        <VoiceModeOverlay onClose={() => setIsVoiceModeOpen(false)} />
      ) : null}
    </>
  );
};

type VoiceModeOverlayProps = {
  onClose: () => void;
};

type PendingAgentReply = {
  baseline: number;
  sawRunning: boolean;
  previousText: string;
  task: string;
  timeout: number;
};

const VoiceModeOverlay: FC<VoiceModeOverlayProps> = ({ onClose }) => {
  const [useGeminiLive, setUseGeminiLive] = useState(true);
  const [geminiState, setGeminiState] = useState<VoiceOrbState>("connecting");
  const [geminiError, setGeminiError] = useState<string | null>(null);
  const [geminiMuted, setGeminiMuted] = useState(false);
  const [geminiAttempt, setGeminiAttempt] = useState(0);
  const [geminiTool, setGeminiTool] = useState<string | null>(null);
  const [geminiLines, setGeminiLines] = useState<
    Array<{ role: "user" | "assistant"; text: string }>
  >([]);
  const geminiConnectionRef = useRef<GeminiLiveConnection | null>(null);
  const [microphones, setMicrophones] = useState<AudioInputDevice[]>([]);
  const [microphoneId, setMicrophoneId] = useState(() =>
    getSavedMicrophoneId(),
  );
  const microphoneIdRef = useRef(microphoneId);
  const permissionRequests = usePermissionRequests();
  const pendingPermission = permissionRequests[0] ?? null;
  const [agentTaskActive, setAgentTaskActive] = useState(false);

  const composer = useComposerRuntime();
  const assistant = useAssistantRuntime();
  const { activeAgent } = useAgents();
  const dictation = useComposer((state) => state.dictation);
  const composerText = useComposer((state) => state.text);
  const threadRunning = useAuiState((state) => state.thread.isRunning);
  const threadSpeech = useAuiState((state) => state.thread.speech);
  const messages = useAuiState((state) => state.thread.messages);
  const meter = useSyncExternalStore(
    speechMeter.subscribe,
    speechMeter.getSnapshot,
    speechMeter.getSnapshot,
  );
  const [muted, setMuted] = useState(false);
  const awaitingSendRef = useRef(false);
  const hadDictationRef = useRef(false);
  const sendTimerRef = useRef<number | undefined>(undefined);
  const heardSpeechRef = useRef(false);
  const silenceTimerRef = useRef<number | undefined>(undefined);
  const wasRunningRef = useRef(threadRunning);
  const previousSpeechRef = useRef(threadSpeech);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const activeAgentRef = useRef(activeAgent);
  activeAgentRef.current = activeAgent;
  const pendingAgentRef = useRef<PendingAgentReply | null>(null);
  const pendingPermissionRef = useRef<PermissionRequest | null>(
    pendingPermission,
  );
  pendingPermissionRef.current = pendingPermission;
  const approvalSpeechRef = useRef("");
  const notifiedPermissionRef = useRef<string | null>(null);
  const lastResolvedPermissionRef = useRef<{
    id: string;
    approved: boolean;
  } | null>(null);
  const useGeminiLiveRef = useRef(useGeminiLive);
  useGeminiLiveRef.current = useGeminiLive;
  const handleGeminiToolRef = useRef<
    (name: string, args: Record<string, unknown>) => Promise<string>
  >(async () => {
    throw new Error("Voice tools are not ready yet.");
  });

  const refreshMicrophones = useCallback(async () => {
    try {
      setMicrophones(await listAudioInputDevices());
    } catch {
      // Keep the previous device list if enumeration fails.
    }
  }, []);

  const selectMicrophone = (deviceId: string) => {
    setMicrophoneId(deviceId);
    microphoneIdRef.current = deviceId;
    saveMicrophoneId(deviceId);
    if (!useGeminiLive) return;
    const connection = geminiConnectionRef.current;
    if (!connection) return;
    if (connection.getState() === "error") {
      setGeminiError(null);
      setGeminiState("connecting");
      setGeminiAttempt((value) => value + 1);
      return;
    }
    setGeminiError(null);
    void connection.setAudioDevice(deviceId).catch((error: unknown) => {
      setGeminiError(describeMicrophoneError(error));
      setGeminiState("error");
    });
  };

  useEffect(() => {
    void refreshMicrophones();
    const mediaDevices = navigator.mediaDevices;
    if (!mediaDevices?.addEventListener) return;
    const onChange = () => {
      void refreshMicrophones();
    };
    mediaDevices.addEventListener("devicechange", onChange);
    return () => mediaDevices.removeEventListener("devicechange", onChange);
  }, [refreshMicrophones]);

  useEffect(() => {
    if (geminiState === "listening" || meter.phase === "listening") {
      void refreshMicrophones();
    }
  }, [geminiState, meter.phase, refreshMicrophones]);

  const startListening = useCallback(() => {
    if (useGeminiLive || muted || composer.getState().dictation) return;
    heardSpeechRef.current = false;
    silenceTimerRef.current = undefined;
    composer.startDictation();
  }, [composer, muted, useGeminiLive]);

  const finishTurn = useCallback(() => {
    if (!composer.getState().dictation || awaitingSendRef.current) return;
    awaitingSendRef.current = true;
    heardSpeechRef.current = false;
    window.clearTimeout(silenceTimerRef.current);
    silenceTimerRef.current = undefined;
    composer.stopDictation();
  }, [composer]);

  const cancelPendingAgent = useCallback(() => {
    const pending = pendingAgentRef.current;
    if (!pending) return;
    pendingAgentRef.current = null;
    window.clearTimeout(pending.timeout);
    setAgentTaskActive(false);
  }, []);

  const respondToVoicePermission = useCallback(
    (allowed: boolean) => {
      const pending = pendingPermissionRef.current;
      if (!pending) return;
      approvalSpeechRef.current = "";
      lastResolvedPermissionRef.current = { id: pending.id, approved: allowed };
      pendingPermissionRef.current = null;
      respondToPermission(pending.id, allowed);
      if (composer.getState().text.trim()) composer.setText("");
    },
    [composer],
  );

  const routeToAgent = useCallback(
    (task: string): string => {
      if (pendingAgentRef.current) {
        throw new Error("The Memo agent is already handling a task.");
      }
      if (assistant.thread.getState().isRunning) {
        throw new Error(
          "The Memo agent is busy with a task in this chat. Wait for it to finish.",
        );
      }
      const previousText = composer.getState().text ?? "";
      const notifyFailure = (message: string) => {
        if (previousText && !composer.getState().text.trim()) {
          composer.setText(previousText);
        }
        if (useGeminiLiveRef.current) {
          geminiConnectionRef.current?.sendText(
            `System notice: ${message} Tell the user briefly.`,
          );
        }
      };
      const timeout = window.setTimeout(() => {
        const pending = pendingAgentRef.current;
        if (!pending) return;
        pendingAgentRef.current = null;
        setAgentTaskActive(false);
        if (pending.previousText && !composer.getState().text.trim()) {
          composer.setText(pending.previousText);
        }
        if (useGeminiLiveRef.current) {
          geminiConnectionRef.current?.sendText(
            "System notice: The Memo agent did not finish in time. Tell the user briefly.",
          );
        }
      }, 300_000);
      const pending: PendingAgentReply = {
        baseline: messagesRef.current.length,
        sawRunning: false,
        previousText,
        task,
        timeout,
      };
      pendingAgentRef.current = pending;
      setAgentTaskActive(true);
      composer.setText(task);
      window.setTimeout(() => {
        const current = pendingAgentRef.current;
        if (!current) return;
        if (
          assistant.thread.getState().isRunning ||
          !composer.getState().canSend
        ) {
          pendingAgentRef.current = null;
          window.clearTimeout(current.timeout);
          setAgentTaskActive(false);
          notifyFailure("The Memo agent could not start the task.");
          return;
        }
        composer.send();
      }, 30);
      return "The Memo agent started the task in the chat thread. Tell the user it is working on it. The final result will be sent to you in a new notice when it finishes.";
    },
    [assistant.thread, composer],
  );

  const handleGeminiTool = useCallback(
    async (name: string, args: Record<string, unknown>): Promise<string> => {
      if (name === "get_chat_history") {
        const limit =
          typeof args.limit === "number" && Number.isFinite(args.limit)
            ? Math.max(1, Math.min(100, Math.floor(args.limit)))
            : 40;
        const history = formatChatHistory(messagesRef.current, {
          limit,
          maxChars: 12_000,
        });
        return history || "No earlier messages in this chat.";
      }
      if (name === "route_to_agent") {
        const task = typeof args.task === "string" ? args.task.trim() : "";
        if (!task) throw new Error("route_to_agent needs a task.");
        return routeToAgent(task);
      }
      if (name === "resolve_approval") {
        if (typeof args.approved !== "boolean") {
          throw new Error("resolve_approval needs approved true or false.");
        }
        const pending = pendingPermissionRef.current;
        if (!pending) {
          const last = lastResolvedPermissionRef.current;
          if (last) {
            return last.approved
              ? "The user already approved the request."
              : "The user already denied the request.";
          }
          return "There is no approval request waiting.";
        }
        respondToVoicePermission(args.approved);
        return args.approved
          ? "The user approved computer control. The Memo agent is continuing."
          : "The user denied computer control. The Memo agent will not control the computer.";
      }
      if (
        name === "browse_web" ||
        name === "composio_search_tools" ||
        name === "composio_execute"
      ) {
        const response = await window.desktopApi.callMemoTool({
          tool: name,
          arguments: args,
          agent: buildVoiceAgentConfig(activeAgentRef.current),
        });
        return typeof response.result === "string"
          ? response.result
          : JSON.stringify(response.result ?? null);
      }
      throw new Error(`Unknown Memo tool: ${name}`);
    },
    [respondToVoicePermission, routeToAgent],
  );
  handleGeminiToolRef.current = handleGeminiTool;

  const endVoiceMode = useCallback(() => {
    window.clearTimeout(silenceTimerRef.current);
    window.clearTimeout(sendTimerRef.current);
    awaitingSendRef.current = false;
    hadDictationRef.current = false;
    cancelPendingAgent();
    if (composer.getState().dictation) composer.stopDictation();
    if (assistant.thread.getState().speech) {
      assistant.thread.stopSpeaking();
    }
    geminiConnectionRef.current?.disconnect();
    onClose();
  }, [assistant.thread, cancelPendingAgent, composer, onClose]);

  useEffect(() => {
    if (!useGeminiLive) return;
    if (composer.getState().dictation) composer.stopDictation();
    if (assistant.thread.getState().speech) {
      assistant.thread.stopSpeaking();
    }
  }, [assistant.thread, composer, useGeminiLive]);

  // Gemini Live connection logic. Voice mode uses Gemini Live by default and
  // keeps the local STT/TTS path as a fallback.
  useEffect(() => {
    if (!useGeminiLive) return;
    let cancelled = false;
    let connection: GeminiLiveConnection | null = null;
    setGeminiError(null);
    setGeminiLines([]);
    setGeminiMuted(false);
    setGeminiTool(null);
    setAgentTaskActive(false);
    setGeminiState("connecting");

    const start = async () => {
      const status = await window.desktopApi.getGeminiKeyStatus();
      if (cancelled) return;
      if (!status.hasKey) {
        setGeminiError(
          "Add a Gemini API key in Settings → API keys, then try again.",
        );
        setGeminiState("error");
        return;
      }

      const agentConfig = buildVoiceAgentConfig(activeAgentRef.current);
      const chatHistory = formatChatHistory(messagesRef.current, {
        limit: 24,
        maxChars: 6_000,
      });
      connection = new GeminiLiveConnection({
        deviceId: microphoneIdRef.current,
        instructions: `The user's current Memo agent is ${activeAgentRef.current.name}. Always use route_to_agent for any computer-control or screen request, even a simple one, and for hard, complex, or tool-heavy tasks.`,
        chatHistory,
        tools: buildVoiceToolDeclarations(agentConfig),
        onToolCall: (name, args) =>
          handleGeminiToolRef.current(name, args),
      });
      geminiConnectionRef.current = connection;
      const active = connection;

      active.on("stateChange", () => {
        if (cancelled) return;
        const connectionState = active.getState();
        const mappedState: VoiceOrbState =
          connectionState === "idle"
            ? "idle"
            : connectionState === "connecting"
              ? "connecting"
              : connectionState === "connected"
                ? "connecting"
                : connectionState === "listening"
                  ? "listening"
                  : connectionState === "speaking"
                    ? "speaking"
                    : "error";
        setGeminiState(mappedState);
      });

      active.on("error", (payload) => {
        if (cancelled) return;
        setGeminiError(
          typeof payload === "string" && payload
            ? payload
            : "Connection failed",
        );
      });

      active.on("toolStatus", (payload) => {
        if (cancelled || !payload || typeof payload !== "object") return;
        const update = payload as { name?: unknown; status?: unknown };
        const toolName = typeof update.name === "string" ? update.name : "";
        if (update.status === "start") {
          setGeminiTool(describeVoiceTool(toolName));
        } else if (update.status === "done" || update.status === "error") {
          setGeminiTool(null);
        }
      });

      active.on("transcript", (payload) => {
        if (cancelled || !payload || typeof payload !== "object") return;
        const update = payload as Partial<GeminiLiveTranscriptUpdate>;
        if (
          (update.role !== "user" && update.role !== "assistant") ||
          typeof update.text !== "string" ||
          !update.text
        ) {
          return;
        }
        setGeminiLines((previous) => {
          const next = [...previous];
          const last = next[next.length - 1];
          if (last && last.role === update.role) {
            next[next.length - 1] = {
              role: update.role,
              text: last.text + update.text,
            };
          } else {
            next.push({ role: update.role, text: update.text });
          }
          return next.slice(-6);
        });
        if (
          update.role === "user" &&
          pendingPermissionRef.current &&
          !isInjectedVoiceNotice(update.text)
        ) {
          const decision = parseApprovalPhrase(update.text);
          if (decision !== null) respondToVoicePermission(decision);
        }
      });

      try {
        await active.connect();
        if (cancelled) return;
        await active.startAudioInput();
      } catch (error) {
        if (cancelled) return;
        setGeminiError(
          error instanceof Error ? error.message : "Connection failed",
        );
        setGeminiState("error");
      }
    };

    void start().catch((error: unknown) => {
      if (cancelled) return;
      setGeminiError(
        error instanceof Error ? error.message : "Connection failed",
      );
      setGeminiState("error");
    });

    return () => {
      cancelled = true;
      connection?.disconnect();
      if (geminiConnectionRef.current === connection) {
        geminiConnectionRef.current = null;
      }
      const pending = pendingAgentRef.current;
      if (pending) {
        pendingAgentRef.current = null;
        window.clearTimeout(pending.timeout);
        setAgentTaskActive(false);
      }
    };
  }, [geminiAttempt, useGeminiLive]);

  useEffect(() => {
    if (useGeminiLive) return;
    const timer = window.setTimeout(() => {
      if (!composer.getState().dictation) startListening();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [composer, startListening, useGeminiLive]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") endVoiceMode();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [endVoiceMode]);

  useEffect(() => {
    if (useGeminiLive) return;
    if (dictation != null) {
      hadDictationRef.current = true;
      return;
    }
    // The recorder can stop itself after a short silence, so send after any
    // dictation session ends with a transcript, not only after finishTurn.
    if (!awaitingSendRef.current && !hadDictationRef.current) return;
    awaitingSendRef.current = false;
    hadDictationRef.current = false;
    window.clearTimeout(sendTimerRef.current);
    sendTimerRef.current = window.setTimeout(() => {
      const state = composer.getState();
      if (pendingPermissionRef.current) {
        const decision = parseApprovalPhrase(state.text);
        if (decision !== null) {
          approvalSpeechRef.current = "";
          composer.setText("");
          respondToVoicePermission(decision);
        } else if (state.text.trim()) {
          composer.setText("");
        }
        if (!muted && speechMeter.getSnapshot().phase !== "error") {
          startListening();
        }
        return;
      }
      if (state.text.trim() && state.canSend) {
        composer.send();
      } else if (
        !muted &&
        speechMeter.getSnapshot().phase !== "error"
      ) {
        startListening();
      }
    }, 80);
  }, [
    composer,
    dictation,
    muted,
    pendingPermission,
    respondToVoicePermission,
    startListening,
    useGeminiLive,
  ]);

  useEffect(() => {
    if (
      useGeminiLive ||
      muted ||
      meter.phase !== "listening" ||
      dictation == null ||
      awaitingSendRef.current
    ) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = undefined;
      return;
    }

    if (meter.volume > 0.055) {
      heardSpeechRef.current = true;
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = undefined;
    } else if (heardSpeechRef.current && silenceTimerRef.current == null) {
      silenceTimerRef.current = window.setTimeout(finishTurn, 1_250);
    }
  }, [
    composerText,
    dictation,
    finishTurn,
    meter.phase,
    meter.volume,
    muted,
    useGeminiLive,
  ]);

  useEffect(
    () => () => {
      window.clearTimeout(silenceTimerRef.current);
      window.clearTimeout(sendTimerRef.current);
      const pending = pendingAgentRef.current;
      if (pending) {
        pendingAgentRef.current = null;
        window.clearTimeout(pending.timeout);
      }
    },
    [],
  );

  useEffect(() => {
    messagesRef.current = messages;
    const pending = pendingAgentRef.current;
    if (!pending) return;
    if (threadRunning) {
      pending.sawRunning = true;
      return;
    }
    const added = messages.slice(pending.baseline);
    const assistantMessage = [...added]
      .reverse()
      .find((message) => messageRole(message) === "assistant");
    if (!assistantMessage) return;
    const hasUser = added.some((message) => messageRole(message) === "user");
    if (!pending.sawRunning && !hasUser) return;
    pendingAgentRef.current = null;
    window.clearTimeout(pending.timeout);
    setAgentTaskActive(false);
    const reply =
      extractMessageText(assistantMessage) ||
      "The agent finished without a text reply.";
    if (pending.previousText && !composer.getState().text.trim()) {
      composer.setText(pending.previousText);
    }
    if (useGeminiLiveRef.current) {
      geminiConnectionRef.current?.sendText(agentResultNotice(pending.task, reply));
    }
  }, [composer, messages, threadRunning]);

  useEffect(() => {
    approvalSpeechRef.current = "";
  }, [pendingPermission?.id]);

  useEffect(() => {
    if (!pendingPermission) {
      notifiedPermissionRef.current = null;
      return;
    }
    if (!useGeminiLive) return;
    const connection = geminiConnectionRef.current;
    if (!connection) return;
    if (geminiState === "speaking") {
      if (notifiedPermissionRef.current !== pendingPermission.id) {
        connection.interrupt();
      }
      return;
    }
    if (geminiState !== "listening") return;
    if (notifiedPermissionRef.current === pendingPermission.id) return;
    notifiedPermissionRef.current = pendingPermission.id;
    connection.sendText(approvalPromptNotice());
  }, [geminiState, pendingPermission, useGeminiLive]);

  useEffect(() => {
    if (useGeminiLive) {
      wasRunningRef.current = threadRunning;
      return;
    }
    if (wasRunningRef.current && !threadRunning) {
      const lastIndex = messages.length - 1;
      const lastMessage = messages[lastIndex];
      if (lastMessage?.role === "assistant") {
        try {
          assistant.thread.getMessageByIndex(lastIndex).speak();
        } catch {
          startListening();
        }
      } else {
        startListening();
      }
    }
    wasRunningRef.current = threadRunning;
  }, [assistant.thread, messages, startListening, threadRunning, useGeminiLive]);

  useEffect(() => {
    if (useGeminiLive) {
      previousSpeechRef.current = threadSpeech;
      return;
    }
    if (previousSpeechRef.current && !threadSpeech && !muted) {
      startListening();
    }
    previousSpeechRef.current = threadSpeech;
  }, [muted, startListening, threadSpeech, useGeminiLive]);

  const toggleMute = () => {
    if (muted) {
      setMuted(false);
      window.setTimeout(() => {
        if (!composer.getState().dictation) composer.startDictation();
      }, 0);
      return;
    }
    setMuted(true);
    heardSpeechRef.current = false;
    window.clearTimeout(silenceTimerRef.current);
    if (composer.getState().dictation) composer.stopDictation();
  };

  const interruptGemini = () => {
    const connection = geminiConnectionRef.current;
    if (!connection) return;
    connection.interrupt();
  };

  const toggleGeminiMute = () => {
    const connection = geminiConnectionRef.current;
    if (!connection) return;
    if (geminiMuted) {
      setGeminiMuted(false);
      void connection.startAudioInput().catch((error: unknown) => {
        setGeminiMuted(true);
        setGeminiError(
          error instanceof Error
            ? error.message
            : "Could not open the microphone.",
        );
        setGeminiState("error");
      });
      return;
    }
    setGeminiMuted(true);
    connection.stopAudioInput();
  };

  const geminiDisplayState: VoiceOrbState =
    geminiError || geminiState === "error"
      ? "error"
      : (geminiTool || agentTaskActive) && geminiState !== "speaking"
        ? "connecting"
        : geminiMuted && geminiState !== "speaking"
          ? "muted"
          : geminiState;

  const geminiStatusLabel =
    geminiDisplayState === "error"
      ? (geminiError ?? "Voice input failed")
      : pendingPermission
        ? "Approval needed"
        : geminiTool
          ? "Working"
          : agentTaskActive
            ? "Agent working"
            : geminiDisplayState === "muted"
              ? "Microphone muted"
              : geminiDisplayState === "speaking"
                ? "Speaking"
                : geminiDisplayState === "listening"
                  ? "Listening"
                  : geminiDisplayState === "connecting"
                    ? "Connecting"
                    : "Ready";

  const geminiHint = pendingPermission
    ? 'Say "approve" or "deny".'
    : (geminiTool ??
      (agentTaskActive && geminiDisplayState !== "speaking"
        ? "Memo agent is working on the task…"
        : geminiDisplayState === "listening"
          ? "Speak now. Gemini replies out loud."
          : geminiDisplayState === "speaking"
            ? "Gemini is responding. Tap stop to interrupt."
            : geminiDisplayState === "connecting"
              ? "Connecting to Gemini Live…"
              : geminiDisplayState === "muted"
                ? "Unmute to talk with Gemini."
                : ""));

  const orbState: VoiceOrbState = meter.phase === "error"
    ? "error"
    : muted
    ? "muted"
    : threadSpeech
      ? "speaking"
      : threadRunning
        ? "connecting"
        : meter.phase === "loading" || meter.phase === "transcribing"
          ? "connecting"
          : meter.phase === "listening"
            ? "listening"
            : "idle";

  const statusLabel = pendingPermission
    ? "Approval needed"
    : meter.phase === "error"
      ? (meter.message ?? "Voice input failed")
      : muted
        ? "Microphone muted"
        : threadSpeech
          ? "Speaking"
          : threadRunning
            ? "Thinking"
            : meter.phase === "loading"
              ? "Connecting"
              : meter.phase === "transcribing"
                ? "Transcribing"
                : awaitingSendRef.current
                  ? "Finishing your thought"
                  : "Listening";

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex flex-col bg-background/96 text-foreground backdrop-blur-xl"
      role="dialog"
      aria-modal="true"
      aria-label="Voice mode"
    >
      <div className="drag flex h-12 shrink-0 items-center justify-between gap-3 px-4">
        <span className="shrink-0 text-sm font-medium">
          {useGeminiLive ? "Gemini Live" : "Voice mode"}
        </span>
        <div className="no-drag flex min-w-0 items-center gap-2">
          <label className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <MicIcon className="size-3.5 shrink-0" />
            <span className="sr-only">Microphone</span>
            <select
              aria-label="Microphone"
              className="h-8 max-w-44 min-w-0 rounded-md border border-border/60 bg-background px-2 text-xs text-foreground outline-none focus:border-primary"
              value={microphoneId}
              onChange={(event) => selectMicrophone(event.target.value)}
            >
              <option value="">System default</option>
              {microphones.map((device) => (
                <option key={device.id} value={device.id}>
                  {device.label}
                </option>
              ))}
              {microphoneId &&
                !microphones.some((device) => device.id === microphoneId) && (
                  <option value={microphoneId}>Saved microphone</option>
                )}
            </select>
          </label>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setUseGeminiLive(!useGeminiLive)}
          >
            {useGeminiLive ? "Use STT/TTS" : "Use Gemini Live"}
          </Button>
        </div>
      </div>

      {pendingPermission && (
        <div className="pointer-events-auto absolute left-1/2 top-16 z-10 w-[min(92vw,36rem)] -translate-x-1/2">
          <section
            role="alertdialog"
            aria-label="Computer control approval"
            className="grid gap-3 rounded-2xl border border-amber-500/35 bg-background/95 p-4 shadow-xl backdrop-blur"
          >
            <div className="flex items-start gap-3">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-amber-500/10 text-amber-600 dark:text-amber-400">
                <ShieldAlertIcon className="size-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">Allow this action?</p>
                <p className="text-xs text-muted-foreground">
                  Memo wants to run this on your computer for this task. Say
                  “approve” or “deny”, or use the buttons.
                </p>
              </div>
            </div>
            <p className="rounded-lg bg-muted/60 p-3 font-mono text-xs break-words">
              {pendingPermission.command}
            </p>
            <p className="rounded-lg bg-muted/60 p-3 text-xs text-muted-foreground">
              Memo may run commands, capture screen screenshots, click, type,
              and press keys. This permission lasts for this turn.
            </p>
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                onClick={() => respondToVoicePermission(false)}
              >
                Deny
              </Button>
              <Button onClick={() => respondToVoicePermission(true)}>
                Approve
              </Button>
            </div>
          </section>
        </div>
      )}

      {useGeminiLive ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 pb-12">
          {geminiError ? (
            <div className="text-center">
              <div className="mb-4 text-2xl font-semibold text-destructive">
                Voice unavailable
              </div>
              <div className="mb-8 max-w-xl text-center text-base text-muted-foreground">
                {geminiError}
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button
                  onClick={() => {
                    setGeminiError(null);
                    setGeminiState("connecting");
                    setGeminiAttempt((value) => value + 1);
                  }}
                  variant="default"
                >
                  Try again
                </Button>
                <Button
                  onClick={() => setUseGeminiLive(false)}
                  variant="secondary"
                >
                  Use STT/TTS
                </Button>
              </div>
            </div>
          ) : (
            <>
              <div className="relative flex size-64 items-center justify-center">
                <div
                  className={cn(
                    "absolute size-44 rounded-full bg-primary/20 blur-3xl transition-transform duration-100",
                    geminiDisplayState === "speaking" && "scale-125",
                    geminiDisplayState === "listening" && "scale-110",
                  )}
                />
                <VoiceOrb
                  state={geminiDisplayState}
                  variant="violet"
                  className="size-64"
                />
              </div>

              <p className="mt-2 min-h-6 text-sm font-medium">
                {geminiStatusLabel}
              </p>
              <p className="mt-2 min-h-6 max-w-xl text-center text-base text-muted-foreground">
                {geminiHint}
              </p>
              {geminiLines.length > 0 && (
                <div className="mt-3 flex max-h-28 w-full max-w-xl flex-col gap-1 overflow-y-auto text-left text-sm">
                  {geminiLines.map((line, index) => (
                    <p
                      key={`${line.role}-${index}`}
                      className={
                        line.role === "user"
                          ? "text-foreground"
                          : "text-muted-foreground"
                      }
                    >
                      <span className="mr-2 font-medium">
                        {line.role === "user" ? "You" : "Gemini"}
                      </span>
                      {line.text}
                    </p>
                  ))}
                </div>
              )}

              <div className="mt-10 flex items-center gap-4">
                {geminiDisplayState === "speaking" && (
                  <button
                    type="button"
                    className="flex size-12 items-center justify-center rounded-md bg-primary text-primary-foreground transition-transform hover:scale-105"
                    onClick={interruptGemini}
                    aria-label="Interrupt response"
                  >
                    <SquareIcon className="size-5" fill="currentColor" />
                  </button>
                )}
                <button
                  type="button"
                  className={cn(
                    "flex size-12 items-center justify-center rounded-md bg-muted text-foreground transition-transform hover:scale-105",
                    geminiMuted && "bg-destructive text-destructive-foreground",
                  )}
                  onClick={toggleGeminiMute}
                  aria-label={geminiMuted ? "Unmute microphone" : "Mute microphone"}
                >
                  {geminiMuted ? (
                    <MicOffIcon className="size-5" />
                  ) : (
                    <MicIcon className="size-5" />
                  )}
                </button>
                <button
                  type="button"
                  className="flex size-14 items-center justify-center rounded-md bg-destructive text-destructive-foreground transition-transform hover:scale-105"
                  onClick={endVoiceMode}
                  aria-label="End voice mode"
                >
                  <PhoneOffIcon className="size-6" />
                </button>
              </div>
              <p className="mt-5 text-xs text-muted-foreground">
                Speak naturally · Esc to close
              </p>
            </>
          )}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 pb-12">
        <div className="relative flex size-64 items-center justify-center">
          <div
            className={cn(
              "absolute size-44 rounded-full bg-primary/20 blur-3xl transition-transform duration-100",
              orbState === "speaking" && "scale-125",
              orbState === "listening" && "scale-110",
            )}
            style={{
              opacity: 0.35 + meter.volume * 0.55,
              transform: `scale(${1 + meter.volume * 0.35})`,
            }}
          />
          <VoiceOrb
            state={orbState}
            variant="violet"
            externalVolume={meter.volume}
            className="size-64"
          />
        </div>

        <p className="mt-2 min-h-6 text-sm font-medium">{statusLabel}</p>
        <p className="mt-2 min-h-12 max-w-xl text-center text-base text-muted-foreground">
          {pendingPermission
            ? 'Say "approve" or "deny".'
            : composerText.trim() ||
              (meter.phase === "error"
                ? "Check that a microphone is connected and allowed, then try again."
                : "Go ahead, I’m listening.")}
        </p>

        <div className="mt-10 flex items-center gap-4">
          {meter.phase === "error" && (
            <Button
              type="button"
              variant="default"
              size="sm"
              className="rounded-full"
              onClick={() => {
                setMuted(false);
                startListening();
              }}
            >
              Try again
            </Button>
          )}
          <button
            type="button"
            className={cn(
              "flex size-12 items-center justify-center rounded-md bg-muted text-foreground transition-transform hover:scale-105",
              muted && "bg-destructive text-destructive-foreground",
            )}
            onClick={toggleMute}
            aria-label={muted ? "Unmute microphone" : "Mute microphone"}
          >
            {muted ? (
              <MicOffIcon className="size-5" />
            ) : (
              <MicIcon className="size-5" />
            )}
          </button>
          <button
            type="button"
            className="flex size-14 items-center justify-center rounded-md bg-destructive text-destructive-foreground transition-transform hover:scale-105"
            onClick={endVoiceMode}
            aria-label="End voice mode"
          >
            <PhoneOffIcon className="size-6" />
          </button>
        </div>
        <p className="mt-5 text-xs text-muted-foreground">
          Pause briefly to send · Esc to close
        </p>
      </div>
      )}
    </div>,
    document.body,
  );
};

export const VoiceControl: FC<{ className?: string }> = ({ className }) => {
  return (
    <div
      className={cn(
        "aui-voice-control flex items-center gap-2 border-b px-4 py-2",
        className,
      )}
    >
      <VoiceStatusDot />

      <AuiIf
        condition={(s) =>
          s.thread.voice == null || s.thread.voice.status.type === "ended"
        }
      >
        <VoiceConnectButton />
      </AuiIf>

      <AuiIf condition={(s) => s.thread.voice?.status.type === "starting"}>
        <span className="aui-voice-status text-muted-foreground text-sm">
          Connecting...
        </span>
      </AuiIf>

      <AuiIf condition={(s) => s.thread.voice?.status.type === "running"}>
        <VoiceMuteButton />
        <VoiceDisconnectButton />
      </AuiIf>
    </div>
  );
};

export const VoiceStatusDot: FC = () => {
  const voiceState = useVoiceState();
  const state = deriveVoiceOrbState(voiceState);

  return (
    <span
      className={cn(
        "aui-voice-status-dot size-2.5 shrink-0 rounded-full transition-all duration-300",
        state === "idle" && "bg-muted-foreground",
        state === "connecting" && "animate-pulse bg-amber-500",
        state === "listening" && "bg-green-500",
        state === "speaking" && "bg-green-500",
        state === "muted" && "bg-destructive",
      )}
    />
  );
};

export const VoiceConnectButton: FC = () => {
  const { connect } = useVoiceControls();
  return (
    <Button
      variant="default"
      size="sm"
      className="aui-voice-connect gap-1.5 rounded-lg"
      onClick={() => connect()}
    >
      <PhoneIcon className="size-4" />
      Connect
    </Button>
  );
};

export const VoiceMuteButton: FC = () => {
  const voiceState = useVoiceState();
  const { mute, unmute } = useVoiceControls();
  const isMuted = voiceState?.isMuted ?? false;

  return (
    <TooltipIconButton
      tooltip={isMuted ? "Unmute" : "Mute"}
      className="aui-voice-mute"
      onClick={() => (isMuted ? unmute() : mute())}
    >
      {isMuted ? <MicOffIcon /> : <MicIcon />}
    </TooltipIconButton>
  );
};

export const VoiceDisconnectButton: FC = () => {
  const { disconnect } = useVoiceControls();
  return (
    <TooltipIconButton
      tooltip="Disconnect"
      className="aui-voice-disconnect text-destructive hover:text-destructive"
      onClick={() => disconnect()}
    >
      <PhoneOffIcon />
    </TooltipIconButton>
  );
};
