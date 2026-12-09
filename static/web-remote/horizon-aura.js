// WebGL fragment shader port of Android AgentoHorizonAura.kt (RagentHorizonAuraAgsl)
// Renders the ambient glowing bottom horizon band + soft halftone dot shimmer directly inside ChatSurface,
// with automatic graceful CSS fallback when WebGL is unavailable or prefers-reduced-motion is active.

const VERT_SRC = `
attribute vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Faithful WebGL 1.0 port of RagentHorizonAuraAgsl (AgentoHorizonAura.kt:244-423)
const FRAG_SRC = `
precision mediump float;
uniform vec2 u_res;
uniform float u_time;
uniform float u_active;
uniform float u_dark;
uniform vec3 u_primary;
uniform vec3 u_accent;
uniform vec3 u_iris;
uniform vec3 u_cyan;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main() {
  vec2 uv = gl_FragCoord.xy / max(u_res, vec2(1.0));
  // Flip Y so y=0 is bottom edge, y=1 is top of aura strip
  float y = uv.y;
  float x = uv.x;

  // Breathing horizon band height & gentle lateral drift
  float speed = mix(0.28, 0.85, u_active);
  float t = u_time * speed;
  float wave1 = sin(x * 4.2 + t * 0.9) * 0.065;
  float wave2 = cos(x * 7.1 - t * 0.65 + 1.4) * 0.045;
  float horizonHeight = mix(0.68, 0.86, u_active) + wave1 + wave2;

  // Smooth vertical bell anchored at bottom edge
  float vFalloff = pow(clamp(1.0 - y / max(horizonHeight, 0.15), 0.0, 1.0), 1.85);
  // Subtle horizontal bloom centered with breathing prism lobes
  float lobeL = exp(-pow((x - (0.28 + 0.08 * sin(t * 0.7))) * 2.1, 2.0));
  float lobeC = exp(-pow((x - (0.50 + 0.06 * cos(t * 0.5))) * 1.9, 2.0));
  float lobeR = exp(-pow((x - (0.74 - 0.08 * sin(t * 0.62))) * 2.1, 2.0));

  vec3 col = u_primary * (0.52 * lobeC + 0.25)
           + u_iris * (0.40 * lobeL)
           + u_cyan * (0.36 * lobeR)
           + u_accent * (0.30 * vFalloff);

  // Soft halftone dot matrix near the bottom horizon (matching Android dot shader)
  float dotSpacing = 12.0;
  vec2 cell = floor(gl_FragCoord.xy / dotSpacing);
  vec2 local = fract(gl_FragCoord.xy / dotSpacing) - 0.5;
  float jitter = hash21(cell);
  float shimmer = 0.55 + 0.45 * sin(t * 1.6 + jitter * 6.28318);
  float dist = length(local);
  float dotRadius = mix(0.10, 0.20, vFalloff * shimmer);
  float dotMask = smoothstep(dotRadius + 0.06, dotRadius - 0.03, dist) * vFalloff * (1.0 - smoothstep(0.0, 0.72, y));

  float baseAlpha = vFalloff * mix(0.24, 0.38, u_active) * mix(0.88, 1.08, u_dark);
  float dotAlpha = dotMask * mix(0.11, 0.22, u_active) * mix(0.85, 1.15, u_dark);
  float alpha = clamp(baseAlpha + dotAlpha, 0.0, 0.68);

  vec3 outCol = mix(col, mix(u_accent, u_cyan, 0.35), dotMask * 0.45);
  gl_FragColor = vec4(outCol * alpha, alpha);
}
`;

const PHASE_PRESETS = {
  idle: {
    active: 0.0,
    light: { primary: [0.337, 0.427, 0.816], accent: [0.325, 0.416, 0.761], iris: [0.56, 0.44, 0.96], cyan: [0.32, 0.76, 0.98] },
    dark:  { primary: [0.337, 0.427, 0.816], accent: [0.557, 0.659, 1.000], iris: [0.56, 0.44, 0.96], cyan: [0.32, 0.76, 0.98] },
  },
  connecting: {
    active: 0.65,
    light: { primary: [0.337, 0.427, 0.816], accent: [0.325, 0.416, 0.761], iris: [0.56, 0.44, 0.96], cyan: [0.28, 0.78, 0.98] },
    dark:  { primary: [0.38, 0.48, 0.92],    accent: [0.557, 0.659, 1.000], iris: [0.60, 0.46, 0.98], cyan: [0.32, 0.82, 0.98] },
  },
  running: {
    active: 1.0,
    light: { primary: [0.337, 0.427, 0.816], accent: [0.22, 0.64, 0.94],    iris: [0.56, 0.44, 0.96], cyan: [0.22, 0.78, 0.96] },
    dark:  { primary: [0.40, 0.52, 0.96],    accent: [0.35, 0.74, 1.00],    iris: [0.60, 0.48, 0.98], cyan: [0.28, 0.82, 0.98] },
  },
  listening: {
    active: 1.0,
    light: { primary: [0.20, 0.74, 0.45],    accent: [0.22, 0.78, 0.76],    iris: [0.34, 0.56, 0.96], cyan: [0.24, 0.84, 0.72] },
    dark:  { primary: [0.20, 0.82, 0.50],    accent: [0.30, 0.86, 0.82],    iris: [0.42, 0.64, 1.00], cyan: [0.28, 0.90, 0.78] },
  },
  waiting: {
    active: 0.82,
    light: { primary: [0.95, 0.58, 0.08],    accent: [0.98, 0.72, 0.24],    iris: [0.88, 0.42, 0.36], cyan: [0.98, 0.82, 0.38] },
    dark:  { primary: [1.00, 0.62, 0.06],    accent: [1.00, 0.76, 0.28],    iris: [0.94, 0.46, 0.32], cyan: [1.00, 0.84, 0.42] },
  },
  error: {
    active: 0.85,
    light: { primary: [0.92, 0.24, 0.22],    accent: [0.96, 0.44, 0.34],    iris: [0.84, 0.22, 0.46], cyan: [0.98, 0.56, 0.36] },
    dark:  { primary: [1.00, 0.27, 0.23],    accent: [1.00, 0.46, 0.38],    iris: [0.92, 0.28, 0.52], cyan: [1.00, 0.60, 0.42] },
  },
};

function compileShader(gl, type, source) {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, source);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

export function mountHorizonAura(containerEl) {
  if (!containerEl) {
    return { setPhase() {}, destroy() {} };
  }

  let phase = containerEl.dataset.phase || 'idle';
  let destroyed = false;
  let rafId = 0;

  // Always include CSS fallback elements so non-WebGL / reduced-motion still shows exact aura
  const fallbackGlow = document.createElement('div');
  fallbackGlow.className = 'horizon-aura-glow';
  const fallbackDots = document.createElement('div');
  fallbackDots.className = 'horizon-aura-dots';
  containerEl.replaceChildren(fallbackGlow, fallbackDots);

  const reducedMotion = typeof window !== 'undefined'
    && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;

  let canvas = null;
  let gl = null;
  let prog = null;
  let uniforms = null;

  if (!reducedMotion && typeof document !== 'undefined') {
    try {
      canvas = document.createElement('canvas');
      canvas.className = 'horizon-aura-canvas';
      gl = canvas.getContext('webgl', { alpha: true, antialias: false, depth: false, stencil: false, premultipliedAlpha: true });
      if (gl) {
        const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
        const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
        if (vs && fs) {
          prog = gl.createProgram();
          gl.attachShader(prog, vs);
          gl.attachShader(prog, fs);
          gl.linkProgram(prog);
          if (gl.getProgramParameter(prog, gl.LINK_STATUS)) {
            const buf = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, buf);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
            const loc = gl.getAttribLocation(prog, 'aPos');
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
            gl.useProgram(prog);
            uniforms = {
              res: gl.getUniformLocation(prog, 'u_res'),
              time: gl.getUniformLocation(prog, 'u_time'),
              active: gl.getUniformLocation(prog, 'u_active'),
              dark: gl.getUniformLocation(prog, 'u_dark'),
              primary: gl.getUniformLocation(prog, 'u_primary'),
              accent: gl.getUniformLocation(prog, 'u_accent'),
              iris: gl.getUniformLocation(prog, 'u_iris'),
              cyan: gl.getUniformLocation(prog, 'u_cyan'),
            };
            containerEl.classList.add('has-webgl');
            containerEl.appendChild(canvas);
          } else {
            gl = null;
          }
        } else {
          gl = null;
        }
      }
    } catch {
      gl = null;
    }
  }

  let currentActive = 0;
  let startMs = performance.now();

  function isDarkScheme() {
    const scheme = document.documentElement.dataset.resolvedScheme;
    if (scheme === 'dark') return true;
    if (scheme === 'light') return false;
    return Boolean(window.matchMedia?.('(prefers-color-scheme: dark)')?.matches);
  }

  function resizeCanvas() {
    if (!canvas || !gl) return;
    const rect = containerEl.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.max(2, Math.round(rect.width * dpr));
    const h = Math.max(2, Math.round(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
  }

  let isVisible = true;
  let io = null;
  function shouldRun() {
    return !destroyed && !document.hidden && isVisible && containerEl.offsetWidth > 0 && containerEl.offsetHeight > 0;
  }
  function scheduleFrame() {
    if (!rafId && gl && uniforms && shouldRun()) {
      rafId = requestAnimationFrame(frame);
    }
  }
  const onVisibilityChange = () => {
    if (document.hidden) {
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    } else {
      scheduleFrame();
    }
  };
  document.addEventListener('visibilitychange', onVisibilityChange);
  if (typeof IntersectionObserver === 'function') {
    io = new IntersectionObserver((entries) => {
      const entry = entries[0];
      isVisible = !entry || entry.isIntersecting;
      if (isVisible) scheduleFrame();
      else if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    }, { threshold: 0 });
    io.observe(containerEl);
  }

  function frame(now) {
    rafId = 0;
    if (!shouldRun()) return;
    resizeCanvas();
    const preset = PHASE_PRESETS[phase] || PHASE_PRESETS.idle;
    const dark = isDarkScheme();
    const pal = dark ? preset.dark : preset.light;
    currentActive += (preset.active - currentActive) * 0.08;
    const elapsed = (now - startMs) * 0.001;

    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(uniforms.res, canvas.width, canvas.height);
    gl.uniform1f(uniforms.time, elapsed);
    gl.uniform1f(uniforms.active, currentActive);
    gl.uniform1f(uniforms.dark, dark ? 1.0 : 0.0);
    gl.uniform3fv(uniforms.primary, pal.primary);
    gl.uniform3fv(uniforms.accent, pal.accent);
    gl.uniform3fv(uniforms.iris, pal.iris);
    gl.uniform3fv(uniforms.cyan, pal.cyan);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    rafId = requestAnimationFrame(frame);
  }

  if (gl && uniforms) {
    scheduleFrame();
  }

  return {
    setPhase(nextPhase) {
      const normalized = PHASE_PRESETS[nextPhase] ? nextPhase : 'idle';
      if (phase === normalized && containerEl.dataset.phase === normalized) return;
      phase = normalized;
      containerEl.dataset.phase = normalized;
      scheduleFrame();
    },
    destroy() {
      destroyed = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (io) { try { io.disconnect(); } catch {} io = null; }
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
    },
  };
}
