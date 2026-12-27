import { GLView, type ExpoWebGLRenderingContext } from "expo-gl";
import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import type { Palette } from "@/src/theme";

export type OrbState =
  | "idle"
  | "connecting"
  | "listening"
  | "speaking"
  | "muted"
  | "error";

type OrbParams = {
  speed: number;
  amplitude: number;
  glow: number;
  brightness: number;
  pulse: number;
  saturation: number;
};

const STATE_PARAMS: Record<OrbState, OrbParams> = {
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

type Rgb = readonly [number, number, number];

function parseColor(hex: string, fallback: Rgb): Rgb {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match) return fallback;
  const value = Number.parseInt(match[1], 16);
  return [
    ((value >> 16) & 255) / 255,
    ((value >> 8) & 255) / 255,
    (value & 255) / 255,
  ];
}

function mixColor(a: Rgb, b: Rgb, amount: number): Rgb {
  return [
    a[0] + (b[0] - a[0]) * amount,
    a[1] + (b[1] - a[1]) * amount,
    a[2] + (b[2] - a[2]) * amount,
  ];
}

function orbColors(state: OrbState, palette: Palette): [Rgb, Rgb, Rgb] {
  const hex =
    state === "error"
      ? palette.destructive
      : state === "muted"
        ? palette.mutedForeground
        : palette.brand;
  const base = parseColor(hex, [0.4, 0.5, 0.8]);
  return [
    base,
    mixColor(base, [1, 1, 1], 0.3),
    mixColor(base, [0, 0, 0], 0.35),
  ];
}

function createShader(
  gl: ExpoWebGLRenderingContext,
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

type OrbUniforms = {
  u_time: WebGLUniformLocation | null;
  u_speed: WebGLUniformLocation | null;
  u_amplitude: WebGLUniformLocation | null;
  u_glow: WebGLUniformLocation | null;
  u_brightness: WebGLUniformLocation | null;
  u_pulse: WebGLUniformLocation | null;
  u_saturation: WebGLUniformLocation | null;
  u_color0: WebGLUniformLocation | null;
  u_color1: WebGLUniformLocation | null;
  u_color2: WebGLUniformLocation | null;
  u_dpr: WebGLUniformLocation | null;
};

function createProgram(
  gl: ExpoWebGLRenderingContext,
): { program: WebGLProgram; uniforms: OrbUniforms } | null {
  const vs = createShader(gl, gl.VERTEX_SHADER, VERT_SRC);
  const fs = createShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
  if (!vs || !fs) return null;

  const program = gl.createProgram();
  if (!program) return null;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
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

  return {
    program,
    uniforms: {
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
    },
  };
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

export function VoiceOrb({
  state,
  volume,
  palette,
}: Readonly<{ state: OrbState; volume: number; palette: Palette }>) {
  const [failed, setFailed] = useState(false);
  const frameRef = useRef<number | null>(null);
  const runningRef = useRef(false);
  const stateRef = useRef(state);
  const volumeRef = useRef(volume);
  const paletteRef = useRef(palette);
  const currentRef = useRef<OrbParams>({ ...STATE_PARAMS[state] });
  const targetRef = useRef<OrbParams>({ ...STATE_PARAMS[state] });
  const startRef = useRef(0);

  useEffect(() => {
    stateRef.current = state;
    targetRef.current = { ...STATE_PARAMS[state] };
  }, [state]);

  useEffect(() => {
    volumeRef.current = volume;
  }, [volume]);

  useEffect(() => {
    paletteRef.current = palette;
  }, [palette]);

  useEffect(
    () => () => {
      runningRef.current = false;
      if (frameRef.current != null) cancelAnimationFrame(frameRef.current);
    },
    [],
  );

  const onContextCreate = useCallback((gl: ExpoWebGLRenderingContext) => {
    if (runningRef.current) return;
    const setup = createProgram(gl);
    if (!setup) {
      setFailed(true);
      return;
    }
    const { program, uniforms } = setup;

    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(
      gl.SRC_ALPHA,
      gl.ONE_MINUS_SRC_ALPHA,
      gl.ONE,
      gl.ONE_MINUS_SRC_ALPHA,
    );
    startRef.current = Date.now();
    runningRef.current = true;

    const draw = () => {
      if (!runningRef.current) return;

      const p = currentRef.current;
      const tp = targetRef.current;
      const s = 0.045;
      p.speed = lerp(p.speed, tp.speed, s);
      p.amplitude = lerp(p.amplitude, tp.amplitude, s);
      p.glow = lerp(p.glow, tp.glow, s);
      p.brightness = lerp(p.brightness, tp.brightness, s);
      p.pulse = lerp(p.pulse, tp.pulse, s);
      p.saturation = lerp(p.saturation, tp.saturation, s);

      const elapsed = (Date.now() - startRef.current) / 1000;
      const width = Math.max(1, gl.drawingBufferWidth);
      const height = Math.max(1, gl.drawingBufferHeight);
      gl.viewport(0, 0, width, height);

      const currentPalette = paletteRef.current;
      const background = parseColor(currentPalette.background, [0, 0, 0]);
      gl.clearColor(background[0], background[1], background[2], 1);
      gl.clear(gl.COLOR_BUFFER_BIT);

      const vol = volumeRef.current;
      const colors = orbColors(stateRef.current, currentPalette);

      gl.useProgram(program);
      gl.uniform1f(uniforms.u_time, elapsed);
      gl.uniform1f(uniforms.u_speed, p.speed + vol * 0.4);
      gl.uniform1f(uniforms.u_amplitude, p.amplitude + vol * 0.12);
      gl.uniform1f(uniforms.u_glow, p.glow + vol * 0.2);
      gl.uniform1f(uniforms.u_brightness, p.brightness);
      gl.uniform1f(uniforms.u_pulse, p.pulse);
      gl.uniform1f(uniforms.u_saturation, p.saturation);
      gl.uniform3f(uniforms.u_color0, colors[0][0], colors[0][1], colors[0][2]);
      gl.uniform3f(uniforms.u_color1, colors[1][0], colors[1][1], colors[1][2]);
      gl.uniform3f(uniforms.u_color2, colors[2][0], colors[2][1], colors[2][2]);
      gl.uniform1f(uniforms.u_dpr, 1);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.endFrameEXP();

      if (runningRef.current) frameRef.current = requestAnimationFrame(draw);
    };

    frameRef.current = requestAnimationFrame(draw);
  }, []);

  if (failed) {
    return (
      <View
        style={[styles.orbWrap, { backgroundColor: palette.background }]}
        accessible={false}
      >
        <View
          style={[
            styles.fallback,
            {
              backgroundColor:
                state === "error"
                  ? palette.destructive
                  : state === "muted"
                    ? palette.mutedForeground
                    : palette.brand,
              opacity: state === "muted" ? 0.4 : 1,
            },
          ]}
        />
      </View>
    );
  }

  return (
    <View
      style={[styles.orbWrap, { backgroundColor: palette.background }]}
      accessible={false}
    >
      <GLView
        style={styles.canvas}
        msaaSamples={4}
        onContextCreate={onContextCreate}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  orbWrap: {
    width: 224,
    height: 224,
    alignItems: "center",
    justifyContent: "center",
  },
  canvas: {
    width: 224,
    height: 224,
  },
  fallback: {
    width: 170,
    height: 170,
    borderRadius: 85,
  },
});
