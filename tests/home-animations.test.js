import test from "node:test";
import assert from "node:assert/strict";
import {
  ANIMATION_FRAME_INTERVAL_MS,
  ManagedCanvasAnimation,
  SPHERE_CHARS,
  TETRA_CHARS,
  WAVE_CHARS,
  advanceAnimationTime,
  drawSphereFrame,
  drawTetrahedronFrame,
  drawWaveFrame,
} from "../src/home-animations.js";

function createFakeCanvas(width = 400, height = 300) {
  const calls = [];
  const ctx = {
    font: "",
    textAlign: "",
    textBaseline: "",
    fillStyle: "",
    clearRect: (...args) => calls.push(["clearRect", ...args]),
    fillText: (char, x, y) => calls.push(["fillText", char, x, y, ctx.fillStyle]),
    setTransform: () => {},
  };
  return {
    width: 0,
    height: 0,
    calls,
    ctx,
    getContext: () => ctx,
    getBoundingClientRect: () => ({ width, height }),
  };
}

test("drawSphereFrame, drawWaveFrame, and drawTetrahedronFrame draw expected character sets", () => {
  const sphereCanvas = createFakeCanvas(400, 400);
  drawSphereFrame(sphereCanvas.ctx, 400, 400, 0.5);
  const sphereTexts = sphereCanvas.calls.filter((c) => c[0] === "fillText");
  assert.ok(sphereTexts.length > 100);
  assert.ok(sphereTexts.every(([, ch]) => SPHERE_CHARS.includes(ch)));

  const waveCanvas = createFakeCanvas(400, 200);
  drawWaveFrame(waveCanvas.ctx, 400, 200, 0.5);
  const waveTexts = waveCanvas.calls.filter((c) => c[0] === "fillText");
  assert.equal(waveTexts.length, Math.floor(400 / 20) * Math.floor(200 / 20));
  assert.ok(waveTexts.every(([, ch]) => WAVE_CHARS.includes(ch)));

  const tetraCanvas = createFakeCanvas(500, 500);
  drawTetrahedronFrame(tetraCanvas.ctx, 500, 500, 0.5);
  const tetraTexts = tetraCanvas.calls.filter((c) => c[0] === "fillText");
  assert.ok(tetraTexts.length > 50);
  assert.ok(tetraTexts.every(([, ch]) => TETRA_CHARS.includes(ch)));
});

test("ManagedCanvasAnimation caps rendering at 30 FPS and preserves reference step speed", () => {
  const canvas = createFakeCanvas(300, 300);
  let clockMs = 1000;
  let hidden = false;
  let reduced = false;
  let rafQueue = [];

  const anim = new ManagedCanvasAnimation({
    canvas,
    drawFrame: drawSphereFrame,
    stepPer60HzFrame: 0.02,
    stillTime: 0.8,
    isHidden: () => hidden,
    isReducedMotion: () => reduced,
    now: () => clockMs,
    requestFrame: (cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    },
    cancelFrame: () => {},
  });

  anim.resize();
  anim.setRouteActive(true);
  assert.equal(anim.isRunning(), true);
  canvas.calls.length = 0;

  // First tick at 1034ms (>33.3ms interval) renders
  clockMs = 1034;
  rafQueue.shift()(clockMs);
  assert.equal(canvas.calls.filter((c) => c[0] === "clearRect").length, 1);

  // Next tick 16ms later (60Hz tick) is skipped due to 30 FPS cap
  clockMs = 1050;
  rafQueue.shift()(clockMs);
  assert.equal(canvas.calls.filter((c) => c[0] === "clearRect").length, 1);

  // Next tick at +34ms renders again
  clockMs = 1068;
  rafQueue.shift()(clockMs);
  assert.equal(canvas.calls.filter((c) => c[0] === "clearRect").length, 2);

  // Speed equivalence: 100ms elapsed -> 6 reference 60Hz frames -> +0.12
  assert.ok(Math.abs(advanceAnimationTime(1, 0.02, 100) - 1.12) < 1e-9);
  assert.equal(Math.round(ANIMATION_FRAME_INTERVAL_MS * 100), 3333);

  // Stop when off-screen, hidden, or away from Home
  anim.setInViewport(false);
  assert.equal(anim.isRunning(), false);
  anim.setInViewport(true);
  assert.equal(anim.isRunning(), true);

  hidden = true;
  anim.syncVisibility();
  assert.equal(anim.isRunning(), false);
  hidden = false;
  anim.syncVisibility();
  assert.equal(anim.isRunning(), true);

  anim.setRouteActive(false);
  assert.equal(anim.isRunning(), false);
});

test("ManagedCanvasAnimation renders one still frame and stops loop under reduced motion", () => {
  const canvas = createFakeCanvas(300, 300);
  let rafCalls = 0;

  const anim = new ManagedCanvasAnimation({
    canvas,
    drawFrame: drawWaveFrame,
    stepPer60HzFrame: 0.03,
    stillTime: 1.2,
    isReducedMotion: () => true,
    isHidden: () => false,
    requestFrame: () => {
      rafCalls += 1;
      return rafCalls;
    },
    cancelFrame: () => {},
  });

  anim.resize();
  canvas.calls.length = 0;
  anim.setRouteActive(true);

  assert.equal(rafCalls, 0);
  assert.equal(anim.isRunning(), false);
  assert.equal(canvas.calls.filter((c) => c[0] === "clearRect").length, 1);
  assert.ok(canvas.calls.some((c) => c[0] === "fillText"));
});
