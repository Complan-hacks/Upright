import test from "node:test";
import assert from "node:assert/strict";
import {
  LANDMARK_INDEX,
  PostureTracker,
  evaluateFrame,
  median,
  selectWidestShouldersPose,
  stdDev,
} from "../src/posture.js";

function makeLandmarks({
  nose = { x: 0.5, y: 0.25, visibility: 0.95 },
  earL = { x: 0.55, y: 0.25, visibility: 0.95 },
  earR = { x: 0.45, y: 0.25, visibility: 0.95 },
  shoulderL = { x: 0.65, y: 0.5, visibility: 0.95 },
  shoulderR = { x: 0.35, y: 0.5, visibility: 0.95 },
} = {}) {
  const arr = [];
  arr[LANDMARK_INDEX.NOSE] = nose;
  arr[LANDMARK_INDEX.LEFT_EAR] = earL;
  arr[LANDMARK_INDEX.RIGHT_EAR] = earR;
  arr[LANDMARK_INDEX.LEFT_SHOULDER] = shoulderL;
  arr[LANDMARK_INDEX.RIGHT_SHOULDER] = shoulderR;
  return arr;
}

function calibrateBaseline(tracker, startMs = 0, overrides = {}) {
  assert.equal(tracker.startCalibration(startMs), true);
  const lm = makeLandmarks(overrides);
  for (let i = 1; i <= 34; i++) {
    tracker.update(lm, 1000, 1000, startMs + i * 90);
  }
  const snap = tracker.getSnapshot();
  assert.equal(snap.state, "GOOD");
  assert.ok(snap.baseline);
  return startMs + 34 * 90;
}

test("median and stdDev compute exact statistics", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(stdDev([2, 2, 2]), 0);
  assert.ok(Math.abs(stdDev([2, 4, 4, 4, 5, 5, 7, 9]) - 2) < 1e-9);
});

test("selectWidestShouldersPose picks the person with the widest shoulders", () => {
  const narrow = makeLandmarks({
    shoulderL: { x: 0.55, y: 0.5, visibility: 0.95 },
    shoulderR: { x: 0.45, y: 0.5, visibility: 0.95 },
  });
  const wide = makeLandmarks({
    shoulderL: { x: 0.7, y: 0.5, visibility: 0.95 },
    shoulderR: { x: 0.3, y: 0.5, visibility: 0.95 },
  });
  const chosen = selectWidestShouldersPose([narrow, wide], 1280, 720);
  assert.equal(chosen, wide);
});

test("evaluateFrame converts to pixels, computes H, T, W, E, F, and checks frame bounds", () => {
  const lm = makeLandmarks({
    nose: { x: 0.5, y: 180 / 720, visibility: 0.9 },
    earL: { x: (640 + 64) / 1280, y: 180 / 720, visibility: 0.9 },
    earR: { x: (640 - 64) / 1280, y: 180 / 720, visibility: 0.9 },
    shoulderL: { x: (640 + 192) / 1280, y: 360 / 720, visibility: 0.9 },
    shoulderR: { x: (640 - 192) / 1280, y: 360 / 720, visibility: 0.9 },
  });

  const res = evaluateFrame(lm, 1280, 720, null);
  assert.equal(res.status, "OK");
  assert.ok(Math.abs(res.metrics.H - (360 - 180) / 384) < 1e-9);
  assert.ok(Math.abs(res.metrics.T - 0) < 1e-9);
  assert.ok(Math.abs(res.metrics.W - 384 / 1280) < 1e-9);
  assert.ok(Math.abs(res.metrics.E - 128 / 1280) < 1e-9);
  assert.ok(Math.abs(res.metrics.F - 128 / 384) < 1e-9);

  // Outside frame -> NO_SIGNAL
  const outOfBounds = makeLandmarks({
    nose: { x: 1.02, y: 0.25, visibility: 0.95 },
  });
  assert.equal(evaluateFrame(outOfBounds, 1280, 720, null).status, "NO_SIGNAL");
});

test("evaluateFrame rule (b): shoulders missing is BAD if E > 115% of baseline, else NO_SIGNAL", () => {
  const baseline = { H: 0.8, T: 0, W: 0.3, E: 0.1, F: 0.33 };

  // Shoulders missing (visibility < 0.6), E = 0.12 (> 1.15 * 0.10 = 0.115) -> OK without shoulders
  const closeNoShoulders = makeLandmarks({
    earL: { x: 0.56, y: 0.25, visibility: 0.95 },
    earR: { x: 0.44, y: 0.25, visibility: 0.95 },
    shoulderL: { x: 0.65, y: 0.5, visibility: 0.3 },
    shoulderR: { x: 0.35, y: 0.5, visibility: 0.3 },
  });
  const badRes = evaluateFrame(closeNoShoulders, 1000, 1000, baseline);
  assert.equal(badRes.status, "OK");
  assert.equal(badRes.hasShoulders, false);

  // Shoulders missing, E = 0.10 (not > 115%) -> NO_SIGNAL
  const normalNoShoulders = makeLandmarks({
    shoulderL: { x: 0.65, y: 0.5, visibility: 0.3 },
    shoulderR: { x: 0.35, y: 0.5, visibility: 0.3 },
  });
  assert.equal(
    evaluateFrame(normalNoShoulders, 1000, 1000, baseline).status,
    "NO_SIGNAL",
  );
});

test("calibration requires |T| < 5, >= 30 frames, H stdDev < 5% of median, and locks during game", () => {
  const tracker = new PostureTracker(null);

  // Tilted shoulders (|T| > 5 deg) are not collected -> < 30 frames -> fail
  const tiltedLm = makeLandmarks({
    shoulderL: { x: 0.65, y: 0.55, visibility: 0.95 },
    shoulderR: { x: 0.35, y: 0.45, visibility: 0.95 },
  });
  tracker.startCalibration(0);
  for (let i = 1; i <= 35; i++) {
    tracker.update(tiltedLm, 1000, 1000, i * 90);
  }
  assert.equal(tracker.getSnapshot().state, "UNCALIBRATED");
  assert.match(tracker.getSnapshot().calibration.error, /at least 30/);

  // H std dev > 5% of median -> fail
  tracker.startCalibration(10000);
  for (let i = 1; i <= 35; i++) {
    const earY = i % 2 === 0 ? 0.22 : 0.28;
    tracker.update(
      makeLandmarks({
        earL: { x: 0.55, y: earY, visibility: 0.95 },
        earR: { x: 0.45, y: earY, visibility: 0.95 },
      }),
      1000,
      1000,
      10000 + i * 90,
    );
  }
  assert.equal(tracker.getSnapshot().state, "UNCALIBRATED");
  assert.match(tracker.getSnapshot().calibration.error, /std dev/);

  // Valid calibration succeeds and blocks recalibration during game
  calibrateBaseline(tracker, 20000);
  assert.equal(tracker.startCalibration(25000), false);
});

test("NO SIGNAL clears timers and median buffer; W < 80% triggers BAD; W 85%-110% required to recover", () => {
  const tracker = new PostureTracker(null);
  let t = calibrateBaseline(tracker, 0);
  const goodLm = makeLandmarks();

  // Feed 1s of narrow W (< 80% of 0.30 = 0.24 -> 0.21)
  const narrowLm = makeLandmarks({
    shoulderL: { x: 0.605, y: 0.5, visibility: 0.95 },
    shoulderR: { x: 0.395, y: 0.5, visibility: 0.95 },
    earL: { x: 0.535, y: 0.325, visibility: 0.95 },
    earR: { x: 0.465, y: 0.325, visibility: 0.95 },
  });

  // 2s of narrow shoulders
  for (let i = 1; i <= 20; i++) {
    t += 100;
    tracker.update(narrowLm, 1000, 1000, t);
  }
  assert.ok(tracker.getSnapshot().badHoldMs > 0);
  assert.ok(tracker.getSnapshot().rollingMetrics !== null);

  // NO SIGNAL clears timers and rolling median buffer
  t += 100;
  tracker.update(undefined, 1000, 1000, t);
  let snap = tracker.getSnapshot();
  assert.equal(snap.signal, "NO SIGNAL");
  assert.equal(snap.badHoldMs, 0);
  assert.equal(snap.rollingMetrics, null);

  // 4s continuous narrow W -> enters BAD with enteredBad=true once
  let enteredBadCount = 0;
  for (let i = 1; i <= 40; i++) {
    t += 100;
    const upd = tracker.update(narrowLm, 1000, 1000, t);
    if (upd.enteredBad) enteredBadCount += 1;
  }
  assert.equal(enteredBadCount, 1);
  assert.equal(tracker.getSnapshot().state, "BAD");
  assert.ok(
    tracker.getSnapshot().triggerReasons.some((r) => r.includes("W below 80%")),
  );

  // W = 82% (not in 85%-110%) -> stays BAD
  const slightlyNarrowLm = makeLandmarks({
    shoulderL: { x: 0.623, y: 0.5, visibility: 0.95 },
    shoulderR: { x: 0.377, y: 0.5, visibility: 0.95 },
  });
  for (let i = 1; i <= 25; i++) {
    t += 100;
    tracker.update(slightlyNarrowLm, 1000, 1000, t);
  }
  assert.equal(tracker.getSnapshot().state, "BAD");

  // Full good posture for >1s -> recovers to GOOD
  for (let i = 1; i <= 25; i++) {
    t += 100;
    tracker.update(goodLm, 1000, 1000, t);
  }
  assert.equal(tracker.getSnapshot().state, "GOOD");
});

test("dt capped at 0.1s, drinks increment streak, Hull 0 triggers Mission Failed, Restart resets & allows recalibration", () => {
  const map = new Map();
  const storage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
  };
  const tracker = new PostureTracker(storage);
  let t = calibrateBaseline(tracker, 0);
  const slouchLm = makeLandmarks({
    earL: { x: 0.55, y: 0.32, visibility: 0.95 },
    earR: { x: 0.45, y: 0.32, visibility: 0.95 },
  });

  // Drink adds 1 to streak and refills shield
  tracker.applyDrinkBonus();
  tracker.applyDrinkBonus();
  assert.equal(tracker.getSnapshot().streak, 2);
  assert.equal(tracker.getSnapshot().bestStreak, 2);

  // Enter BAD posture
  for (let i = 1; i <= 40; i++) {
    t += 100;
    tracker.update(slouchLm, 1000, 1000, t);
  }
  assert.equal(tracker.getSnapshot().state, "BAD");

  // Large elapsed jump (e.g. 5000ms) is capped at 0.1s (100ms -> 0.5 drain)
  const shieldBeforeJump = tracker.getSnapshot().shield;
  t += 5000;
  tracker.update(slouchLm, 1000, 1000, t);
  assert.ok(Math.abs(tracker.getSnapshot().shield - (shieldBeforeJump - 0.5)) < 1e-6);

  // Drain all shield and hull at 100ms steps -> Mission Failed at hull 0
  for (let i = 1; i <= 450; i++) {
    t += 100;
    tracker.update(slouchLm, 1000, 1000, t);
    if (tracker.getSnapshot().state === "MISSION_FAILED") break;
  }
  let snap = tracker.getSnapshot();
  assert.equal(snap.state, "MISSION_FAILED");
  assert.equal(snap.hull, 0);
  assert.equal(snap.shield, 0);

  // Restart resets bars and streak, preserves bestStreak, allows recalibration
  snap = tracker.restart();
  assert.equal(snap.state, "UNCALIBRATED");
  assert.equal(snap.shield, 100);
  assert.equal(snap.hull, 100);
  assert.equal(snap.streak, 0);
  assert.equal(snap.bestStreak, 2);

  const reloaded = new PostureTracker(storage);
  assert.equal(reloaded.getSnapshot().bestStreak, 2);
});

test("Bug 2: pauseForHiddenTab clears hold timers, condition timestamps, and rolling samples", () => {
  const tracker = new PostureTracker(null);
  let t = calibrateBaseline(tracker, 0);
  const slouchLm = makeLandmarks({
    earL: { x: 0.55, y: 0.32, visibility: 0.95 },
    earR: { x: 0.45, y: 0.32, visibility: 0.95 },
  });

  // Build up bad hold timer and rolling samples
  for (let i = 1; i <= 20; i++) {
    t += 100;
    tracker.update(slouchLm, 1000, 1000, t);
  }
  assert.ok(tracker.badConditionSinceMs !== null);
  assert.ok(tracker.badHoldMs > 0);
  assert.ok(tracker.rollingSamples.length > 0);

  // Enter BAD and start building good hold timer too
  for (let i = 1; i <= 20; i++) {
    t += 100;
    tracker.update(slouchLm, 1000, 1000, t);
  }
  assert.equal(tracker.getSnapshot().state, "BAD");
  const goodLm = makeLandmarks();
  for (let i = 1; i <= 8; i++) {
    t += 100;
    tracker.update(goodLm, 1000, 1000, t);
  }
  assert.ok(tracker.goodConditionSinceMs !== null);
  assert.ok(tracker.goodHoldMs > 0);

  tracker.pauseForHiddenTab();
  assert.equal(tracker.lastTickMs, null);
  assert.equal(tracker.badConditionSinceMs, null);
  assert.equal(tracker.goodConditionSinceMs, null);
  assert.equal(tracker.badHoldMs, 0);
  assert.equal(tracker.goodHoldMs, 0);
  assert.equal(tracker.rollingSamples.length, 0);
  assert.equal(tracker.rollingMetrics, null);
});
