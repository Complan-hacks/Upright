const TARGET_FPS = 30;
export const ANIMATION_FRAME_INTERVAL_MS = 1000 / TARGET_FPS;
const REF_FRAME_MS = 1000 / 60;
const MAX_STEP_DT_MS = 100;

export const SPHERE_CHARS = "░▒▓█▀▄▌▐│─┤├┴┬╭╮╰╯";
export const WAVE_CHARS = "·∘○◯◌●◉";
export const TETRA_CHARS = "░▒▓█▀▄▌▐│─┤├┴┬╭╮╰╯";

const TETRA_VERTICES = [
  { x: 0, y: 1, z: 0 },
  { x: -0.943, y: -0.333, z: -0.5 },
  { x: 0.943, y: -0.333, z: -0.5 },
  { x: 0, y: -0.333, z: 1 },
];

const TETRA_EDGES = [
  [0, 1],
  [0, 2],
  [0, 3],
  [1, 2],
  [2, 3],
  [3, 1],
];

const TETRA_FACES = [
  [0, 1, 2],
  [0, 2, 3],
  [0, 3, 1],
  [1, 3, 2],
];

function rotateY(point, angle) {
  return {
    x: point.x * Math.cos(angle) - point.z * Math.sin(angle),
    y: point.y,
    z: point.x * Math.sin(angle) + point.z * Math.cos(angle),
  };
}

function rotateX(point, angle) {
  return {
    x: point.x,
    y: point.y * Math.cos(angle) - point.z * Math.sin(angle),
    z: point.y * Math.sin(angle) + point.z * Math.cos(angle),
  };
}

function rotateZ(point, angle) {
  return {
    x: point.x * Math.cos(angle) - point.y * Math.sin(angle),
    y: point.x * Math.sin(angle) + point.y * Math.cos(angle),
    z: point.z,
  };
}

/**
 * Advances simulation time so a 30 FPS render cadence matches the reference 60 FPS step speed.
 */
export function advanceAnimationTime(currentTime, stepPer60HzFrame, dtMs) {
  const safeDt = Math.max(0, Math.min(MAX_STEP_DT_MS, Number(dtMs) || 0));
  return currentTime + stepPer60HzFrame * (safeDt / REF_FRAME_MS);
}

/**
 * Draws a single frame of the ASCII sphere (exact maths/chars from animated-sphere.tsx).
 */
export function drawSphereFrame(ctx, width, height, time) {
  ctx.clearRect(0, 0, width, height);
  if (width <= 0 || height <= 0) return;

  const centerX = width / 2;
  const centerY = height / 2;
  const radius = Math.min(width, height) * 0.525;

  ctx.font = "12px monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const points = [];

  for (let phi = 0; phi < Math.PI * 2; phi += 0.15) {
    for (let theta = 0; theta < Math.PI; theta += 0.15) {
      const x = Math.sin(theta) * Math.cos(phi + time * 0.5);
      const y = Math.sin(theta) * Math.sin(phi + time * 0.5);
      const z = Math.cos(theta);

      const rotY = time * 0.3;
      const newX = x * Math.cos(rotY) - z * Math.sin(rotY);
      const newZ = x * Math.sin(rotY) + z * Math.cos(rotY);

      const rotX = time * 0.2;
      const newY = y * Math.cos(rotX) - newZ * Math.sin(rotX);
      const finalZ = y * Math.sin(rotX) + newZ * Math.cos(rotX);

      const depth = (finalZ + 1) / 2;
      const charIndex = Math.floor(depth * (SPHERE_CHARS.length - 1));

      points.push({
        x: centerX + newX * radius,
        y: centerY + newY * radius,
        z: finalZ,
        char: SPHERE_CHARS[charIndex],
      });
    }
  }

  points.sort((a, b) => a.z - b.z);

  for (const point of points) {
    const alpha = 0.2 + (point.z + 1) * 0.4;
    ctx.fillStyle = `rgba(0, 0, 0, ${alpha})`;
    ctx.fillText(point.char, point.x, point.y);
  }
}

/**
 * Draws a single frame of the ASCII wave (exact maths/chars from animated-wave.tsx).
 */
export function drawWaveFrame(ctx, width, height, time) {
  ctx.clearRect(0, 0, width, height);
  if (width <= 0 || height <= 0) return;

  ctx.font = "14px monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const cols = Math.floor(width / 20);
  const rows = Math.floor(height / 20);
  if (cols <= 0 || rows <= 0) return;

  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const px = (x + 0.5) * (width / cols);
      const py = (y + 0.5) * (height / rows);

      const wave1 = Math.sin(x * 0.2 + time * 2) * Math.cos(y * 0.15 + time);
      const wave2 = Math.sin((x + y) * 0.1 + time * 1.5);
      const wave3 = Math.cos(x * 0.1 - y * 0.1 + time * 0.8);

      const combined = (wave1 + wave2 + wave3) / 3;
      const normalized = (combined + 1) / 2;

      const charIndex = Math.floor(normalized * (WAVE_CHARS.length - 1));
      const alpha = 0.15 + normalized * 0.5;

      ctx.fillStyle = `rgba(0, 0, 0, ${alpha})`;
      ctx.fillText(WAVE_CHARS[charIndex], px, py);
    }
  }
}

/**
 * Draws a single frame of the ASCII tetrahedron (exact maths/chars from animated-tetrahedron.tsx).
 */
export function drawTetrahedronFrame(ctx, width, height, time) {
  ctx.clearRect(0, 0, width, height);
  if (width <= 0 || height <= 0) return;

  const centerX = width / 2;
  const centerY = height / 2;
  const scale = Math.min(width, height) * 0.7;

  ctx.font = "18px monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const points = [];

  for (const [i, j] of TETRA_EDGES) {
    const v1 = TETRA_VERTICES[i];
    const v2 = TETRA_VERTICES[j];

    for (let t = 0; t <= 1; t += 0.05) {
      let point = {
        x: v1.x + (v2.x - v1.x) * t,
        y: v1.y + (v2.y - v1.y) * t,
        z: v1.z + (v2.z - v1.z) * t,
      };

      point = rotateY(point, time * 0.4);
      point = rotateX(point, time * 0.3);
      point = rotateZ(point, time * 0.2);

      const depth = (point.z + 1.5) / 3;
      const charIndex = Math.floor(depth * (TETRA_CHARS.length - 1));

      points.push({
        x: centerX + point.x * scale,
        y: centerY - point.y * scale,
        z: point.z,
        char: TETRA_CHARS[Math.min(Math.max(charIndex, 0), TETRA_CHARS.length - 1)],
      });
    }
  }

  for (const [i, j, k] of TETRA_FACES) {
    const v1 = TETRA_VERTICES[i];
    const v2 = TETRA_VERTICES[j];
    const v3 = TETRA_VERTICES[k];

    for (let u = 0; u <= 1; u += 0.12) {
      for (let v = 0; v <= 1 - u; v += 0.12) {
        const w = 1 - u - v;
        let point = {
          x: v1.x * u + v2.x * v + v3.x * w,
          y: v1.y * u + v2.y * v + v3.y * w,
          z: v1.z * u + v2.z * v + v3.z * w,
        };

        point = rotateY(point, time * 0.4);
        point = rotateX(point, time * 0.3);
        point = rotateZ(point, time * 0.2);

        const depth = (point.z + 1.5) / 3;
        const charIndex = Math.floor(depth * (TETRA_CHARS.length - 1));

        points.push({
          x: centerX + point.x * scale,
          y: centerY - point.y * scale,
          z: point.z,
          char: TETRA_CHARS[Math.min(Math.max(charIndex, 0), TETRA_CHARS.length - 1)],
        });
      }
    }
  }

  points.sort((a, b) => a.z - b.z);

  for (const point of points) {
    const alpha = 0.15 + (point.z + 1.5) * 0.25;
    ctx.fillStyle = `rgba(0, 0, 0, ${Math.min(alpha, 0.9)})`;
    ctx.fillText(point.char, point.x, point.y);
  }
}

/**
 * Manages a single 2D canvas animation with 30 FPS cap, route awareness,
 * viewport intersection pausing, hidden-tab pausing, and reduced-motion still frames.
 */
export class ManagedCanvasAnimation {
  constructor({
    canvas,
    drawFrame,
    stepPer60HzFrame,
    stillTime = 0,
    isReducedMotion = () =>
      typeof window !== "undefined" &&
      Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches),
    isHidden = () => (typeof document !== "undefined" ? Boolean(document.hidden) : false),
    requestFrame = (cb) => requestAnimationFrame(cb),
    cancelFrame = (id) => cancelAnimationFrame(id),
    now = () => performance.now(),
  }) {
    this.canvas = canvas;
    this.ctx = canvas?.getContext?.("2d") || null;
    this.drawFrame = drawFrame;
    this.stepPer60HzFrame = stepPer60HzFrame;
    this.stillTime = stillTime;
    this.isReducedMotion = isReducedMotion;
    this.isHidden = isHidden;
    this.requestFrame = requestFrame;
    this.cancelFrame = cancelFrame;
    this.now = now;

    this.time = stillTime;
    this.width = 0;
    this.height = 0;
    this.inViewport = true;
    this.routeActive = false;
    this.rafId = null;
    this.lastRenderMs = -Infinity;
    this.lastStepMs = null;
    this.observer = null;
    this.disposed = false;
  }

  init() {
    if (!this.canvas || !this.ctx || this.disposed) return;

    this.resize();

    if (typeof IntersectionObserver !== "undefined") {
      this.observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          this.setInViewport(Boolean(entry && entry.isIntersecting));
        },
        { threshold: 0.01 },
      );
      this.observer.observe(this.canvas);
    }

    this.drawStill();
    this.#syncLoop();
  }

  resize() {
    if (!this.canvas || !this.ctx) return;
    const rect = this.canvas.getBoundingClientRect();
    const width = Math.max(0, rect.width);
    const height = Math.max(0, rect.height);
    this.width = width;
    this.height = height;
    if (width <= 0 || height <= 0) return;

    const dpr = (typeof window !== "undefined" && window.devicePixelRatio) || 1;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.drawStill();
  }

  setRouteActive(active) {
    this.routeActive = Boolean(active);
    this.#syncLoop();
  }

  setInViewport(inViewport) {
    this.inViewport = Boolean(inViewport);
    this.#syncLoop();
  }

  syncVisibility() {
    this.#syncLoop();
  }

  drawStill() {
    if (!this.ctx || this.width <= 0 || this.height <= 0) return;
    const t = this.isReducedMotion() ? this.stillTime : this.time;
    this.drawFrame(this.ctx, this.width, this.height, t);
  }

  shouldAnimate() {
    return (
      !this.disposed &&
      Boolean(this.ctx) &&
      this.routeActive &&
      this.inViewport &&
      !this.isHidden() &&
      !this.isReducedMotion()
    );
  }

  isRunning() {
    return this.rafId !== null;
  }

  tick(ts = this.now()) {
    this.rafId = null;
    if (!this.shouldAnimate()) {
      return;
    }

    if (this.width <= 0 || this.height <= 0) {
      this.resize();
    }

    const sinceLastRender = ts - this.lastRenderMs;
    if (sinceLastRender >= ANIMATION_FRAME_INTERVAL_MS) {
      const dtMs = this.lastStepMs === null ? REF_FRAME_MS : ts - this.lastStepMs;
      this.lastStepMs = ts;
      this.lastRenderMs = ts;
      this.time = advanceAnimationTime(this.time, this.stepPer60HzFrame, dtMs);
      if (this.width > 0 && this.height > 0) {
        this.drawFrame(this.ctx, this.width, this.height, this.time);
      }
    }

    this.rafId = this.requestFrame((nextTs) => this.tick(nextTs));
  }

  #syncLoop() {
    if (this.shouldAnimate()) {
      this.resize();
      if (this.rafId === null) {
        this.lastStepMs = this.now();
        this.rafId = this.requestFrame((ts) => this.tick(ts));
      }
    } else {
      if (this.rafId !== null) {
        this.cancelFrame(this.rafId);
        this.rafId = null;
      }
      this.lastStepMs = null;
      if (this.routeActive && this.isReducedMotion()) {
        this.drawStill();
      }
    }
  }

  dispose() {
    this.disposed = true;
    if (this.rafId !== null) {
      this.cancelFrame(this.rafId);
      this.rafId = null;
    }
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
  }
}

export function createHomeAnimations({
  sphereCanvas,
  waveCanvas,
  tetraCanvas,
} = {}) {
  const controllers = [
    sphereCanvas
      ? new ManagedCanvasAnimation({
          canvas: sphereCanvas,
          drawFrame: drawSphereFrame,
          stepPer60HzFrame: 0.02,
          stillTime: 0.8,
        })
      : null,
    waveCanvas
      ? new ManagedCanvasAnimation({
          canvas: waveCanvas,
          drawFrame: drawWaveFrame,
          stepPer60HzFrame: 0.03,
          stillTime: 1.2,
        })
      : null,
    tetraCanvas
      ? new ManagedCanvasAnimation({
          canvas: tetraCanvas,
          drawFrame: drawTetrahedronFrame,
          stepPer60HzFrame: 0.015,
          stillTime: 0.6,
        })
      : null,
  ].filter(Boolean);

  for (const ctrl of controllers) {
    ctrl.init();
  }

  const onResize = () => {
    for (const ctrl of controllers) ctrl.resize();
  };
  const onVisibility = () => {
    for (const ctrl of controllers) ctrl.syncVisibility();
  };
  const motionQuery =
    typeof window !== "undefined"
      ? window.matchMedia?.("(prefers-reduced-motion: reduce)")
      : null;
  const onMotionChange = () => {
    for (const ctrl of controllers) ctrl.syncVisibility();
  };

  if (typeof window !== "undefined") {
    window.addEventListener("resize", onResize);
  }
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibility);
  }
  motionQuery?.addEventListener?.("change", onMotionChange);

  return {
    setRouteActive(active) {
      for (const ctrl of controllers) ctrl.setRouteActive(active);
    },
    resize() {
      onResize();
    },
    dispose() {
      if (typeof window !== "undefined") {
        window.removeEventListener("resize", onResize);
      }
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility);
      }
      motionQuery?.removeEventListener?.("change", onMotionChange);
      for (const ctrl of controllers) ctrl.dispose();
    },
  };
}
