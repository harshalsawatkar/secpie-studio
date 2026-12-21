import { useEffect, useRef, useState } from "preact/hooks";

interface ShieldCanvasProps {
  paused?: boolean;
  inferenceActive?: boolean;
  label?: string;
}

const VERTEX_SHADER = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform vec2 uResolution;
uniform float uTime;
uniform float uPaused;

float sdShield(vec2 p) {
  p.y -= 0.04;
  p.x = abs(p.x);
  float top = p.y - 0.42;
  float side = p.x - (0.37 - smoothstep(0.08, -0.45, p.y) * 0.12);
  float diag = (p.x * 1.12 - p.y - 0.52) * 0.66;
  float bottom = -0.52 - p.y;
  return max(max(top, side), max(diag, bottom));
}

void main() {
  vec2 uv = (vUv * 2.0 - 1.0);
  uv.x *= uResolution.x / max(uResolution.y, 1.0);

  float t = uTime * (1.0 - uPaused * 0.92);
  float r = length(uv);
  float angle = atan(uv.y, uv.x);

  // Subtle rotating holographic sweep
  float sweep = smoothstep(0.0, 1.0, sin(angle * 3.0 - t * 1.45) * 0.5 + 0.5);
  float ring1 = smoothstep(0.022, 0.002, abs(r - 0.80));
  float ring2 = smoothstep(0.014, 0.001, abs(r - (0.62 + sin(t * 1.6) * 0.015)));
  float dash = step(0.25, fract((angle + t * 0.4) * 3.8197));

  // Expanding zero-egress pulse waves
  float waveA = fract(t * 0.28);
  float pulseA = smoothstep(0.032, 0.0, abs(r - (0.24 + waveA * 0.64))) * (1.0 - waveA);
  float waveB = fract(t * 0.28 + 0.5);
  float pulseB = smoothstep(0.028, 0.0, abs(r - (0.24 + waveB * 0.64))) * (1.0 - waveB);

  // Rotating shield silhouette with slight 3D foreshortening
  float spin = cos(t * 0.65) * 0.22 + 0.78;
  vec2 sp = vec2(uv.x / max(spin, 0.55), uv.y);
  float d = sdShield(sp * 1.18);
  float shieldEdge = smoothstep(0.034, 0.003, abs(d));
  float shieldFill = smoothstep(0.01, -0.18, d);
  float shieldCore = smoothstep(0.24, 0.0, length(sp - vec2(0.0, 0.04)));

  // Pie-chart emblem inside shield echoing SecPie logo
  float pieR = length(sp - vec2(0.0, 0.05));
  float pieAng = atan(sp.y - 0.05, sp.x);
  float pieSlice = smoothstep(0.21, 0.195, pieR) * step(0.0, pieAng) * step(pieAng, 1.5708);
  float pieBase = smoothstep(0.21, 0.195, pieR) * (1.0 - pieSlice) * 0.42;

  vec3 emerald = vec3(0.063, 0.725, 0.506);
  vec3 cyan = vec3(0.133, 0.827, 0.933);
  vec3 deepBg = vec3(0.035, 0.055, 0.095);

  vec3 col = deepBg * smoothstep(1.02, 0.18, r);
  col += emerald * (pulseA * 0.65 + pulseB * 0.52);
  col += cyan * (ring1 * (0.28 + sweep * 0.35) + ring2 * dash * 0.48);
  col += mix(emerald, cyan, clamp(vUv.y + sin(t) * 0.15, 0.0, 1.0)) * shieldEdge * 1.15;
  col += emerald * shieldFill * 0.20;
  col += cyan * (pieSlice * 0.92 + pieBase * 0.75 + shieldCore * 0.28);

  float alpha = clamp(
    smoothstep(0.98, 0.86, r) * 0.90 +
    shieldEdge +
    ring1 * 0.5 +
    pulseA * 0.6 +
    pulseB * 0.4,
    0.0,
    1.0
  );
  fragColor = vec4(col, alpha);
}`;

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) {
    return null;
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function createProgram(gl: WebGL2RenderingContext): WebGLProgram | null {
  const vert = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const frag = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
  if (!vert || !frag) {
    if (vert) gl.deleteShader(vert);
    if (frag) gl.deleteShader(frag);
    return null;
  }
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vert);
    gl.deleteShader(frag);
    return null;
  }
  gl.attachShader(program, vert);
  gl.attachShader(program, frag);
  gl.linkProgram(program);
  gl.deleteShader(vert);
  gl.deleteShader(frag);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  return program;
}

function FallbackEmblem({ isPaused }: { isPaused: boolean }) {
  return (
    <div className={`shield-fallback ${isPaused ? "is-paused" : ""}`} role="img" aria-label="SecPie Zero-Egress Shield">
      <div className="shield-fallback-ring" />
      <svg viewBox="0 0 128 128" width="160" height="160" aria-hidden="true">
        <defs>
          <linearGradient id="sp-grad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#10b981" />
            <stop offset="100%" stop-color="#22d3ee" />
          </linearGradient>
        </defs>
        <path
          d="M64 16 L100 30 L100 62 C100 84 83 101 64 110 C45 101 28 84 28 62 L28 30 Z"
          fill="rgba(16, 185, 129, 0.12)"
          stroke="url(#sp-grad)"
          stroke-width="4"
          stroke-linejoin="round"
        />
        <path d="M64 42 A20 20 0 0 1 84 62 L64 62 Z" fill="#22d3ee" />
        <path d="M64 62 L84 62 A20 20 0 1 1 64 42 Z" fill="#10b981" opacity="0.48" />
      </svg>
    </div>
  );
}

export function ShieldCanvas({
  paused = false,
  inferenceActive = false,
  label = "0 Bytes Egress",
}: ShieldCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [fallbackMode, setFallbackMode] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  const effectivelyPaused = paused || inferenceActive || reducedMotion;

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(media.matches);
    const onMotionChange = (ev: MediaQueryListEvent) => setReducedMotion(ev.matches);
    media.addEventListener("change", onMotionChange);
    return () => media.removeEventListener("change", onMotionChange);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || fallbackMode) {
      return;
    }

    const gl = canvas.getContext("webgl2", {
      alpha: true,
      antialias: true,
      powerPreference: "low-power",
      preserveDrawingBuffer: false,
    });
    if (!gl) {
      setFallbackMode(true);
      return;
    }

    const program = createProgram(gl);
    if (!program) {
      setFallbackMode(true);
      return;
    }

    const buffer = gl.createBuffer();
    const vao = gl.createVertexArray();
    if (!buffer || !vao) {
      if (buffer) gl.deleteBuffer(buffer);
      if (vao) gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
      setFallbackMode(true);
      return;
    }

    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    );
    const posLoc = gl.getAttribLocation(program, "aPos");
    if (posLoc >= 0) {
      gl.enableVertexAttribArray(posLoc);
      gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
    }

    const resLoc = gl.getUniformLocation(program, "uResolution");
    const timeLoc = gl.getUniformLocation(program, "uTime");
    const pausedLoc = gl.getUniformLocation(program, "uPaused");

    let rafId: number | null = null;
    let startTs = performance.now();
    let disposed = false;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(1, Math.floor(canvas.clientWidth * dpr));
      const height = Math.max(1, Math.floor(canvas.clientHeight * dpr));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      gl.viewport(0, 0, width, height);
    };

    const drawFrame = (now: number) => {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(program);
      gl.bindVertexArray(vao);
      if (resLoc) gl.uniform2f(resLoc, canvas.width, canvas.height);
      if (timeLoc) gl.uniform1f(timeLoc, (now - startTs) * 0.001);
      if (pausedLoc) gl.uniform1f(pausedLoc, effectivelyPaused ? 1.0 : 0.0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    };

    const stopLoop = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const tick = (now: number) => {
      if (disposed || document.hidden || effectivelyPaused) {
        rafId = null;
        return;
      }
      drawFrame(now);
      rafId = requestAnimationFrame(tick);
    };

    const syncPlayback = () => {
      resize();
      drawFrame(performance.now());
      stopLoop();
      if (!document.hidden && !effectivelyPaused) {
        startTs = performance.now();
        rafId = requestAnimationFrame(tick);
      }
    };

    const handleContextLost = (ev: Event) => {
      ev.preventDefault();
      stopLoop();
      setFallbackMode(true);
    };

    const observer = new ResizeObserver(() => {
      resize();
      drawFrame(performance.now());
    });
    observer.observe(canvas);
    document.addEventListener("visibilitychange", syncPlayback);
    canvas.addEventListener("webglcontextlost", handleContextLost);
    syncPlayback();

    return () => {
      disposed = true;
      stopLoop();
      observer.disconnect();
      document.removeEventListener("visibilitychange", syncPlayback);
      canvas.removeEventListener("webglcontextlost", handleContextLost);
      gl.deleteBuffer(buffer);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
    };
  }, [effectivelyPaused, fallbackMode]);

  const badgeText = inferenceActive
    ? "GPU Yielded (Inference)"
    : paused
      ? "Shader Paused"
      : reducedMotion
        ? "Reduced Motion"
        : label;

  return (
    <div className="shield-stage" data-testid="shield-canvas">
      {fallbackMode ? (
        <FallbackEmblem isPaused={effectivelyPaused} />
      ) : (
        <canvas
          ref={canvasRef}
          className="shield-canvas"
          role="img"
          aria-label="Holographic SecPie zero-egress shield"
        />
      )}
      <span className={`pill shield-caption ${effectivelyPaused ? "pill-amber" : "pill-emerald"}`}>
        <span className={`pulse-dot ${effectivelyPaused ? "pulse-dot-amber" : ""}`} />
        {badgeText}
      </span>
    </div>
  );
}
