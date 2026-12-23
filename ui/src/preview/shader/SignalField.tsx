import { useEffect, useRef } from "react";

const VERT = `#version 300 es
precision highp float;
const vec2 V[3] = vec2[3](vec2(-1.0,-1.0), vec2(3.0,-1.0), vec2(-1.0,3.0));
void main(){ gl_Position = vec4(V[gl_VertexID], 0.0, 1.0); }
`;

const FRAG = `#version 300 es
precision highp float;
out vec4 o;
uniform vec2 uRes;
uniform float uTime;
uniform float uLive;
uniform float uTheme; // 0 dark, 1 light
uniform float uMode;  // 0 observatory, 1 paper, 2 instrument
uniform vec3 uBands;

float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
float noise(vec2 p){
  vec2 i = floor(p); vec2 f = fract(p);
  float a = hash(i);
  float b = hash(i + vec2(1.0,0.0));
  float c = hash(i + vec2(0.0,1.0));
  float d = hash(i + vec2(1.0,1.0));
  vec2 u = f*f*(3.0-2.0*f);
  return mix(a,b,u.x) + (c-a)*u.y*(1.0-u.x) + (d-b)*u.x*u.y;
}
float fbm(vec2 p){
  float v = 0.0; float a = 0.5;
  for (int i=0;i<5;i++){ v += a * noise(p); p *= 2.03; a *= 0.5; }
  return v;
}

void main(){
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / min(uRes.x, uRes.y);
  float t = uTime * 0.12;
  vec3 col;

  if (uMode > 1.5) {
    // Instrument: three waveforms fill this canvas (CSS clips it to a top strip)
    float y = uv.y;
    float bandY[3];
    bandY[0] = 0.78; bandY[1] = 0.50; bandY[2] = 0.22;
    vec3 amber = mix(vec3(1.0, 0.38, 0.16), vec3(0.71, 0.33, 0.04), uTheme);
    col = vec3(0.0);
    for (int i=0;i<3;i++){
      float amp = (i==0?uBands.x:i==1?uBands.y:uBands.z);
      float w = sin(uv.x * 18.0 + t * (2.2 + float(i)) + float(i)*1.7) * 0.12 * (0.35 + amp);
      w += sin(uv.x * 41.0 - t * 3.1) * 0.05 * amp;
      float d = abs(y - (bandY[i] + w));
      float line = smoothstep(0.08, 0.0, d) * (0.35 + amp);
      col += amber * line;
      col += amber * 0.28 * amp * exp(-d * 18.0);
    }
    o = vec4(col, mix(0.85, 0.55, uTheme));
    return;
  }

  if (uTheme < 0.5) {
    float n = fbm(p * 2.4 + vec2(t * 0.4, -t * 0.2));
    float filaments = smoothstep(0.42, 0.72, n);
    float rim = smoothstep(0.55, 0.15, length(p) - 0.15 * uLive);
    vec3 amber = vec3(1.0, 0.42, 0.14);
    col = vec3(0.0);
        col += amber * filaments * (0.08 + 0.35 * uLive);
    col += vec3(1.0, 0.85, 0.7) * pow(rim, 4.0) * 0.05;
    col += vec3(0.02) * (1.0 - smoothstep(0.2, 1.1, length(p)));
    float grain = hash(gl_FragCoord.xy) * 0.03;
    col += grain;
    o = vec4(col, 0.55);
  } else {
    float n = fbm(p * 3.2 + 8.0);
    vec3 paper = vec3(0.98, 0.976, 0.965);
    vec3 fiber = vec3(0.93, 0.90, 0.84);
    col = mix(paper, fiber, n * 0.35);
    float wash = smoothstep(1.1, 0.1, length(p - vec2(-0.2, 0.35)));
    col = mix(col, vec3(0.96, 0.93, 0.86), wash * 0.35);
    col += vec3(0.71, 0.33, 0.04) * 0.04 * uLive * (1.0 - length(p));
    o = vec4(col, 0.85);
  }
}
`;

export interface SignalFieldProps {
  theme: "dark" | "light";
  mode: "observatory" | "paper" | "instrument";
  live: number;
  bands?: [number, number, number];
  onGpu?: (state: "live" | "paused") => void;
}

export default function SignalField({ theme, mode, live, bands = [0.2, 0.2, 0.2], onGpu }: SignalFieldProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const liveRef = useRef(live);
  const themeRef = useRef(theme);
  const modeRef = useRef(mode);
  const bandsRef = useRef(bands);
  const gpuRef = useRef(onGpu);
  liveRef.current = live;
  themeRef.current = theme;
  modeRef.current = mode;
  bandsRef.current = bands;
  gpuRef.current = onGpu;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext("webgl2", {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "low-power",
      preserveDrawingBuffer: false,
    });
    if (!gl) {
      gpuRef.current?.("paused");
      return;
    }

    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      return sh;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    gl.useProgram(prog);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);

    const uRes = gl.getUniformLocation(prog, "uRes");
    const uTime = gl.getUniformLocation(prog, "uTime");
    const uLive = gl.getUniformLocation(prog, "uLive");
    const uTheme = gl.getUniformLocation(prog, "uTheme");
    const uMode = gl.getUniformLocation(prog, "uMode");
    const uBands = gl.getUniformLocation(prog, "uBands");

    let raf = 0;
    let running = false;
    const reduced =
      typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
      const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        gl.viewport(0, 0, w, h);
      }
    };

    const draw = (t: number) => {
      resize();
      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uTime, reduced ? 0 : t * 0.001);
      gl.uniform1f(uLive, liveRef.current);
      gl.uniform1f(uTheme, themeRef.current === "light" ? 1 : 0);
      gl.uniform1f(uMode, modeRef.current === "instrument" ? 2 : modeRef.current === "paper" ? 1 : 0);
      const b = bandsRef.current;
      gl.uniform3f(uBands, b[0], b[1], b[2]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    const loop = (t: number) => {
      if (!running) return;
      draw(t);
      raf = requestAnimationFrame(loop);
    };

    const pause = () => {
      if (!running) return;
      running = false;
      cancelAnimationFrame(raf);
      gpuRef.current?.("paused");
    };
    const resume = () => {
      if (running || reduced) return;
      if (document.hidden) return;
      running = true;
      gpuRef.current?.("live");
      raf = requestAnimationFrame(loop);
    };

    const onVis = () => (document.hidden ? pause() : resume());
    const onBlur = () => pause();
    const onFocus = () => resume();

    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);

    resize();
    draw(0);
    if (reduced) {
      gpuRef.current?.("paused");
    } else {
      resume();
    }

    return () => {
      pause();
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      gl.deleteProgram(prog);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    };
  }, []);

  return <canvas ref={canvasRef} className="px-shader" aria-hidden="true" />;
}
