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

test("calibration requires |T| <= 10, >= 3s and 30 frames (10s timeout), H stdDev < 5% of median, and locks during game", () => {
  const tracker = new PostureTracker(null);

  // Tilted shoulders (|T| ~ 18.4 > 10 deg) are rejected -> hits 10s timeout with 0/30 frames -> fail
  const tiltedLm = makeLandmarks({
    shoulderL: { x: 0.65, y: 0.55, visibility: 0.95 },
    shoulderR: { x: 0.35, y: 0.45, visibility: 0.95 },
  });
  tracker.startCalibration(0);
  for (let i = 1; i <= 100; i++) {
    tracker.update(tiltedLm, 1000, 1000, i * 100);
  }
  assert.equal(tracker.getSnapshot().state, "UNCALIBRATED");
  assert.match(tracker.getSnapshot().calibration.error, /collected 0\/30 valid frames/);
  assert.equal(tracker.getSnapshot().calibration.topRejectionReason, "shoulders tilted");

  // H std dev > 5% of median -> fail once >= 3s & 30 frames are reached
  tracker.startCalibration(15000);
  for (let i = 1; i <= 35; i++) {
    const earY = i % 2 === 0 ? 0.22 : 0.28;
    tracker.update(
      makeLandmarks({
        earL: { x: 0.55, y: earY, visibility: 0.95 },
        earR: { x: 0.45, y: earY, visibility: 0.95 },
      }),
      1000,
      1000,
      15000 + i * 90,
    );
  }
  assert.equal(tracker.getSnapshot().state, "UNCALIBRATED");
  assert.match(tracker.getSnapshot().calibration.error, /std dev/);

  // Valid calibration succeeds and blocks recalibration during game
  calibrateBaseline(tracker, 25000);
  assert.equal(tracker.startCalibration(30000), false);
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

  // NO SIGNAL under 1s keeps timers; > 1s clears timers and rolling median buffer
  t += 100;
  tracker.update(undefined, 1000, 1000, t); // outage starts
  t += 500;
  tracker.update(undefined, 1000, 1000, t); // 500ms <= 1000ms
  let snap = tracker.getSnapshot();
  assert.equal(snap.signal, "NO SIGNAL");
  assert.ok(snap.badHoldMs > 0);

  t += 600;
  tracker.update(undefined, 1000, 1000, t); // 1100ms > 1000ms
  snap = tracker.getSnapshot();
  assert.equal(snap.signal, "NO SIGNAL");
  assert.equal(snap.badHoldMs, 0);
  assert.equal(snap.rollingMetrics, null);

  // Return OK -> 2s settle window before bad hold begins
  for (let i = 1; i <= 20; i++) {
    t += 100;
    tracker.update(narrowLm, 1000, 1000, t);
  }
  assert.equal(tracker.getSnapshot().state, "GOOD");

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

test("Items 1 & 2: halfway 'Straighten up' warning with no damage until full hold; Demo (3s) vs Work (15s)", () => {
  const tracker = new PostureTracker(null, "demo");
  let t = calibrateBaseline(tracker, 0);
  const slouchLm = makeLandmarks({
    earL: { x: 0.55, y: 0.32, visibility: 0.95 },
    earR: { x: 0.45, y: 0.32, visibility: 0.95 },
  });

  // 1.4s bad hold (< 1.5s halfway in Demo) -> no warning yet
  for (let i = 1; i <= 15; i++) {
    t += 100;
    tracker.update(slouchLm, 1000, 1000, t);
  }
  let snap = tracker.getSnapshot();
  assert.equal(snap.badHoldMs, 1400);
  assert.equal(snap.straightenUp, false);
  assert.equal(snap.state, "GOOD");
  assert.equal(snap.shield, 100);

  // 1.5s..2.8s bad hold -> Straighten up warning, STILL zero damage
  for (let i = 1; i <= 14; i++) {
    t += 100;
    tracker.update(slouchLm, 1000, 1000, t);
  }
  snap = tracker.getSnapshot();
  assert.equal(snap.straightenUp, true);
  assert.equal(snap.state, "GOOD");
  assert.equal(snap.shield, 100);

  // Switch to Work mode (15s bad hold, halfway at 7.5s) -> warning clears until 7.5s
  tracker.setMode("work");
  t += 100;
  snap = tracker.update(slouchLm, 1000, 1000, t);
  assert.equal(snap.badHoldLimitMs, 15000);
  assert.equal(snap.straightenUp, false);
  assert.equal(snap.state, "GOOD");
  assert.equal(snap.shield, 100);

  // Reach 7.5s bad hold (currently at 2.9s -> +4.7s) -> Straighten up in Work mode, zero damage
  for (let i = 1; i <= 47; i++) {
    t += 100;
    tracker.update(slouchLm, 1000, 1000, t);
  }
  snap = tracker.getSnapshot();
  assert.equal(snap.straightenUp, true);
  assert.equal(snap.state, "GOOD");
  assert.equal(snap.shield, 100);

  // Reach full 15s (currently at 7.6s -> +7.5s) -> enters BAD and starts draining
  for (let i = 1; i <= 75; i++) {
    t += 100;
    tracker.update(slouchLm, 1000, 1000, t);
  }
  snap = tracker.getSnapshot();
  assert.equal(snap.state, "BAD");
  assert.ok(snap.shield < 100);
});

test("Item 3: head turned shows 'Looking away', blocks hull restore, and still judges T and W", () => {
  const tracker = new PostureTracker(null, "demo");
  let t = calibrateBaseline(tracker, 0);
  const slouchLm = makeLandmarks({
    earL: { x: 0.55, y: 0.32, visibility: 0.95 },
    earR: { x: 0.45, y: 0.32, visibility: 0.95 },
  });
  const goodLm = makeLandmarks();

  // Drain a tiny bit of hull first (put into BAD, drain past 100 shield -> ~99 hull, then recover)
  for (let i = 1; i <= 240; i++) {
    t += 100;
    tracker.update(slouchLm, 1000, 1000, t);
  }
  for (let i = 1; i <= 20; i++) {
    t += 100;
    tracker.update(goodLm, 1000, 1000, t);
  }
  assert.equal(tracker.getSnapshot().state, "GOOD");
  const hullBeforeLookAway = tracker.getSnapshot().hull;
  assert.ok(hullBeforeLookAway < 100);

  // Head turned (> 25% nose offset), shoulders level and normal W -> "Looking away", NO SIGNAL false, NO hull restore
  const lookingAwayGoodShoulders = makeLandmarks({
    nose: { x: 0.54, y: 0.25, visibility: 0.95 }, // 40% offset
  });
  for (let i = 1; i <= 20; i++) {
    t += 100;
    tracker.update(lookingAwayGoodShoulders, 1000, 1000, t);
  }
  let snap = tracker.getSnapshot();
  assert.equal(snap.signal, "OK");
  assert.equal(snap.lookingAway, true);
  assert.equal(snap.state, "GOOD");
  assert.equal(snap.hull, hullBeforeLookAway);

  // Head turned + tilted shoulders (|T| > 8°) -> still judges T and enters BAD!
  const lookingAwayTilted = makeLandmarks({
    nose: { x: 0.54, y: 0.25, visibility: 0.95 },
    shoulderL: { x: 0.65, y: 0.56, visibility: 0.95 },
    shoulderR: { x: 0.35, y: 0.44, visibility: 0.95 },
  });
  for (let i = 1; i <= 40; i++) {
    t += 100;
    tracker.update(lookingAwayTilted, 1000, 1000, t);
  }
  snap = tracker.getSnapshot();
  assert.equal(snap.lookingAway, true);
  assert.equal(snap.state, "BAD");
  assert.ok(snap.triggerReasons.some((r) => r.includes("T differs > 8°")));
});

test("Item 4: moving > 0.4 shoulder widths within 0.5s pauses judging until still for 1s", () => {
  const tracker = new PostureTracker(null, "demo");
  let t = calibrateBaseline(tracker, 0);
  const goodLm = makeLandmarks();

  // Seed motion history with current position
  t += 100;
  tracker.update(goodLm, 1000, 1000, t);

  // Baseline shoulder width = 0.30 (300px in 1000x1000). Move nose/shoulders by 150px (> 0.4 * 300 = 120px) in 100ms
  const movedSlouch = makeLandmarks({
    nose: { x: 0.65, y: 0.25, visibility: 0.95 },
    earL: { x: 0.70, y: 0.32, visibility: 0.95 },
    earR: { x: 0.60, y: 0.32, visibility: 0.95 },
    shoulderL: { x: 0.80, y: 0.5, visibility: 0.95 },
    shoulderR: { x: 0.50, y: 0.5, visibility: 0.95 },
  });

  t += 100;
  let snap = tracker.update(movedSlouch, 1000, 1000, t);
  assert.equal(snap.pauseReason, "Moving");
  assert.equal(snap.damagePaused, true);

  // Still for 1.2s (0.5s window clears old pos + 0.7s < 1s still) -> still paused
  for (let i = 1; i <= 12; i++) {
    t += 100;
    snap = tracker.update(movedSlouch, 1000, 1000, t);
  }
  assert.equal(snap.pauseReason, "Moving");
  assert.equal(snap.badHoldMs, 0);

  // Finish 1s still -> pause clears and judging resumes
  for (let i = 1; i <= 5; i++) {
    t += 100;
    snap = tracker.update(movedSlouch, 1000, 1000, t);
  }
  assert.equal(snap.pauseReason, null);
  assert.equal(snap.damagePaused, false);
});

test("Items 5 & 7: stretching (elbow above shoulder / wrist above ears) pauses max 15s, resets only after 2s gone", () => {
  const tracker = new PostureTracker(null, "demo");
  let t = calibrateBaseline(tracker, 0);

  // Slouching + left elbow (13) above left shoulder (11)
  const stretchSlouch = makeLandmarks({
    earL: { x: 0.55, y: 0.32, visibility: 0.95 },
    earR: { x: 0.45, y: 0.32, visibility: 0.95 },
  });
  stretchSlouch[LANDMARK_INDEX.LEFT_ELBOW] = { x: 0.7, y: 0.4, visibility: 0.95 }; // shoulder y is 0.5

  t += 100;
  let snap = tracker.update(stretchSlouch, 1000, 1000, t);
  assert.equal(snap.pauseReason, "Stretching");

  // Keep stretching for 14.9s -> still paused
  for (let i = 1; i <= 149; i++) {
    t += 100;
    snap = tracker.update(stretchSlouch, 1000, 1000, t);
  }
  assert.equal(snap.pauseReason, "Stretching");

  // Past 15s -> pause limit locks; resumes judging
  for (let i = 1; i <= 3; i++) {
    t += 100;
    snap = tracker.update(stretchSlouch, 1000, 1000, t);
  }
  assert.equal(snap.pauseReason, null);

  // Stop stretching for only 1s (< 2s), then stretch again (wrist above ears) -> still locked!
  const normalSlouch = makeLandmarks({
    earL: { x: 0.55, y: 0.32, visibility: 0.95 },
    earR: { x: 0.45, y: 0.32, visibility: 0.95 },
  });
  for (let i = 1; i <= 10; i++) {
    t += 100;
    tracker.update(normalSlouch, 1000, 1000, t);
  }
  const wristStretch = makeLandmarks({
    earL: { x: 0.55, y: 0.32, visibility: 0.95 },
    earR: { x: 0.45, y: 0.32, visibility: 0.95 },
  });
  wristStretch[LANDMARK_INDEX.RIGHT_WRIST] = { x: 0.35, y: 0.2, visibility: 0.95 }; // above ear y=0.32
  t += 100;
  snap = tracker.update(wristStretch, 1000, 1000, t);
  assert.equal(snap.pauseReason, null);

  // Stop stretching for 2 continuous seconds -> lock resets so stretching pauses again
  for (let i = 1; i <= 21; i++) {
    t += 100;
    tracker.update(normalSlouch, 1000, 1000, t);
  }
  t += 100;
  snap = tracker.update(wristStretch, 1000, 1000, t);
  assert.equal(snap.pauseReason, "Stretching");
});

test("Items 6 & 7: bending (H < 50% or nose below calibrated shoulder) pauses max 8s, then treats as bad; resets after 2s gone", () => {
  const tracker = new PostureTracker(null, "demo");
  let t = calibrateBaseline(tracker, 0);

  // Nose drops below calibrated shoulder y (0.50 -> 0.56)
  const bendLm = makeLandmarks({
    nose: { x: 0.5, y: 0.56, visibility: 0.95 },
    earL: { x: 0.55, y: 0.56, visibility: 0.95 },
    earR: { x: 0.45, y: 0.56, visibility: 0.95 },
  });

  t += 100;
  let snap = tracker.update(bendLm, 1000, 1000, t);
  assert.equal(snap.pauseReason, "Bending");

  // Paused for up to 8s
  for (let i = 1; i <= 79; i++) {
    t += 100;
    snap = tracker.update(bendLm, 1000, 1000, t);
  }
  assert.equal(snap.pauseReason, "Bending");
  assert.equal(snap.state, "GOOD");

  // After 8s, treated as bad -> completes 3s bad hold and enters BAD
  for (let i = 1; i <= 35; i++) {
    t += 100;
    snap = tracker.update(bendLm, 1000, 1000, t);
  }
  assert.equal(snap.pauseReason, null);
  assert.equal(snap.state, "BAD");
  assert.ok(snap.triggerReasons.some((r) => r.includes("Bending")));

  // Good upright for 2.2s -> recovers and resets bend pause lock; gradual bend (0.04/step) avoids triggering Moving
  const goodLm = makeLandmarks();
  for (let i = 1; i <= 22; i++) {
    t += 100;
    tracker.update(goodLm, 1000, 1000, t);
  }
  // Slowly lower head (0.03 per 200ms -> <= 0.09 in 400ms < 0.12 threshold) below shoulder height (0.50)
  for (const y of [0.28, 0.31, 0.34, 0.37, 0.4, 0.43, 0.46, 0.49, 0.52]) {
    t += 200;
    snap = tracker.update(
      makeLandmarks({
        nose: { x: 0.5, y, visibility: 0.95 },
        earL: { x: 0.55, y, visibility: 0.95 },
        earR: { x: 0.45, y, visibility: 0.95 },
      }),
      1000,
      1000,
      t,
    );
  }
  assert.equal(snap.pauseReason, "Bending");
});

test("Item 8: NO SIGNAL < 1s keeps timers; > 1s clears timers and gives 2s settle on return", () => {
  const tracker = new PostureTracker(null, "demo");
  let t = calibrateBaseline(tracker, 0);
  const slouchLm = makeLandmarks({
    earL: { x: 0.55, y: 0.32, visibility: 0.95 },
    earR: { x: 0.45, y: 0.32, visibility: 0.95 },
  });

  // Build 2.0s of badHold
  for (let i = 1; i <= 26; i++) {
    t += 100;
    tracker.update(slouchLm, 1000, 1000, t);
  }
  const holdBefore = tracker.getSnapshot().badHoldMs;
  assert.ok(holdBefore >= 1800 && holdBefore < 3000);

  // 800ms NO SIGNAL (< 1s): keeps timers
  for (let i = 1; i <= 8; i++) {
    t += 100;
    tracker.update(undefined, 1000, 1000, t);
  }
  assert.equal(tracker.getSnapshot().badHoldMs, holdBefore);

  // Resume OK -> finishes remaining hold (~1.0s) and enters BAD
  for (let i = 1; i <= 15; i++) {
    t += 100;
    tracker.update(slouchLm, 1000, 1000, t);
  }
  assert.equal(tracker.getSnapshot().state, "BAD");

  // Recover to GOOD
  const goodLm = makeLandmarks();
  for (let i = 1; i <= 20; i++) {
    t += 100;
    tracker.update(goodLm, 1000, 1000, t);
  }
  assert.equal(tracker.getSnapshot().state, "GOOD");

  // Build 1.5s badHold, then NO SIGNAL for 1.2s (> 1s) -> clears timers and enters 2s settle on return
  for (let i = 1; i <= 20; i++) {
    t += 100;
    tracker.update(slouchLm, 1000, 1000, t);
  }
  assert.ok(tracker.getSnapshot().badHoldMs > 0);
  for (let i = 1; i <= 12; i++) {
    t += 100;
    tracker.update(undefined, 1000, 1000, t);
  }
  assert.equal(tracker.getSnapshot().badHoldMs, 0);

  // First 1.8s back -> settling (no badHold accumulation!)
  for (let i = 1; i <= 18; i++) {
    t += 100;
    const snap = tracker.update(slouchLm, 1000, 1000, t);
    assert.equal(snap.settling, true);
    assert.equal(snap.badHoldMs, 0);
  }

  // After 2s settle -> judging resumes
  for (let i = 1; i <= 5; i++) {
    t += 100;
    tracker.update(slouchLm, 1000, 1000, t);
  }
  assert.equal(tracker.getSnapshot().settling, false);
  assert.ok(tracker.getSnapshot().badHoldMs > 0);
});

test("Regression: slouching lower in frame (nose above current shoulders, rolling H >= 50%) is judged as slouch, not Bending", () => {
  const tracker = new PostureTracker(null, "demo");
  // Upright calibration: nose 0.35, ear 0.35, shoulderMidY 0.76, W=0.40 -> H = (0.76 - 0.35) / 0.40 = 1.025
  let t = calibrateBaseline(tracker, 0, {
    nose: { x: 0.5, y: 0.35, visibility: 0.95 },
    earL: { x: 0.55, y: 0.35, visibility: 0.95 },
    earR: { x: 0.45, y: 0.35, visibility: 0.95 },
    shoulderL: { x: 0.7, y: 0.76, visibility: 0.95 },
    shoulderR: { x: 0.3, y: 0.76, visibility: 0.95 },
  });

  // Slouch lower in chair: shoulders shift down to 0.87, nose drops to 0.78 (below calibrated 0.76,
  // still above current 0.87), ear to 0.64 -> H = (0.87 - 0.64) / 0.40 = 0.575 (~56% of 1.025 baseline)
  const lowSlouchLm = makeLandmarks({
    nose: { x: 0.5, y: 0.78, visibility: 0.95 },
    earL: { x: 0.55, y: 0.64, visibility: 0.95 },
    earR: { x: 0.45, y: 0.64, visibility: 0.95 },
    shoulderL: { x: 0.7, y: 0.87, visibility: 0.95 },
    shoulderR: { x: 0.3, y: 0.87, visibility: 0.95 },
  });

  let snap;
  for (let i = 1; i <= 35; i++) {
    t += 100;
    snap = tracker.update(lowSlouchLm, 1000, 1000, t);
    assert.notEqual(snap.pauseReason, "Bending");
  }
  assert.equal(snap.state, "BAD");
});

test("Regression: compressed shoulder width uses baseline width for Moving threshold", () => {
  const tracker = new PostureTracker(null, "demo");
  // Baseline shoulder width = 0.40 -> 400px (0.4 * 400 = 160px threshold)
  let t = calibrateBaseline(tracker, 0, {
    shoulderL: { x: 0.7, y: 0.5, visibility: 0.95 },
    shoulderR: { x: 0.3, y: 0.5, visibility: 0.95 },
  });

  t += 100;
  tracker.update(
    makeLandmarks({
      nose: { x: 0.5, y: 0.25, visibility: 0.95 },
      shoulderL: { x: 0.7, y: 0.5, visibility: 0.95 },
      shoulderR: { x: 0.3, y: 0.5, visibility: 0.95 },
    }),
    1000,
    1000,
    t,
  );

  // Compressed apparent shoulder width (0.20 = 200px) with 120px nose shift (< 160px baseline threshold,
  // though > 0.4 * 200 = 80px) must NOT falsely trigger Moving.
  t += 100;
  const snap = tracker.update(
    makeLandmarks({
      nose: { x: 0.5, y: 0.37, visibility: 0.95 },
      shoulderL: { x: 0.6, y: 0.5, visibility: 0.95 },
      shoulderR: { x: 0.4, y: 0.5, visibility: 0.95 },
    }),
    1000,
    1000,
    t,
  );
  assert.equal(snap.pauseReason, null);
});

test("Calibration extends past 3s until 30 valid frames are collected and times out at 10s", () => {
  const tracker = new PostureTracker(null);
  const validLm = makeLandmarks();

  // At 5 fps (200ms per frame), 3.0s only has 15 frames -> keep collecting past 3s until 30th frame at 6.0s
  tracker.startCalibration(0);
  for (let i = 1; i <= 29; i++) {
    const snap = tracker.update(validLm, 1000, 1000, i * 200);
    assert.equal(snap.state, "CALIBRATING");
    assert.equal(snap.calibration.frameCount, i);
  }
  const doneSnap = tracker.update(validLm, 1000, 1000, 6000);
  assert.equal(doneSnap.state, "GOOD");
  assert.equal(doneSnap.baseline.frameCount, 30);

  // If < 30 valid frames arrive before 10s timeout -> fail at >= 10s
  const trackerTimeout = new PostureTracker(null);
  trackerTimeout.startCalibration(0);
  for (let i = 1; i <= 19; i++) {
    const snap = trackerTimeout.update(validLm, 1000, 1000, i * 500);
    assert.equal(snap.state, "CALIBRATING");
  }
  const failSnap = trackerTimeout.update(validLm, 1000, 1000, 10000);
  assert.equal(failSnap.state, "UNCALIBRATED");
  assert.match(failSnap.calibration.error, /collected 20\/30 valid frames/);
});

test("Calibration allows |T| <= 10 deg and still judges posture against user's own baseline T", () => {
  const tracker = new PostureTracker(null, "demo");
  // dx = 0.30, dy = 0.042 => T = atan(0.042 / 0.30) = +7.97 deg (<= 10 deg)
  const slightlyTiltedLm = makeLandmarks({
    shoulderL: { x: 0.65, y: 0.521, visibility: 0.95 },
    shoulderR: { x: 0.35, y: 0.479, visibility: 0.95 },
  });

  tracker.startCalibration(0);
  for (let i = 1; i <= 34; i++) {
    tracker.update(slightlyTiltedLm, 1000, 1000, i * 90);
  }
  let snap = tracker.getSnapshot();
  assert.equal(snap.state, "GOOD");
  assert.ok(snap.baseline.T > 7.5 && snap.baseline.T < 8.5);

  // Staying at ~8 deg stays GOOD (judged against own baseline, not 0 deg)
  let t = 34 * 90;
  for (let i = 1; i <= 40; i++) {
    t += 100;
    snap = tracker.update(slightlyTiltedLm, 1000, 1000, t);
  }
  assert.equal(snap.state, "GOOD");

  // Tilting to -2 deg (| -2 - 8 | = 10 deg > 8 deg threshold from own baseline) enters BAD!
  const flatLm = makeLandmarks({
    shoulderL: { x: 0.65, y: 0.495, visibility: 0.95 },
    shoulderR: { x: 0.35, y: 0.505, visibility: 0.95 },
  });
  for (let i = 1; i <= 45; i++) {
    t += 100;
    snap = tracker.update(flatLm, 1000, 1000, t);
  }
  assert.equal(snap.state, "BAD");
  assert.ok(snap.triggerReasons.some((r) => r.includes("T differs > 8°")));
});

test("Calibration counts rejection reasons (shoulders hidden, ears hidden, head turned, shoulders tilted) and reports top reason", () => {
  const tracker = new PostureTracker(null);
  tracker.startCalibration(0);

  const shouldersHiddenLm = makeLandmarks({
    shoulderL: { x: 0.65, y: 0.5, visibility: 0.2 },
    shoulderR: { x: 0.35, y: 0.5, visibility: 0.2 },
  });
  const earsHiddenLm = makeLandmarks({
    earL: { x: 0.55, y: 0.25, visibility: 0.2 },
  });
  const headTurnedLm = makeLandmarks({
    nose: { x: 0.54, y: 0.25, visibility: 0.95 }, // 40% offset > 25%
  });
  const tiltedLm = makeLandmarks({
    shoulderL: { x: 0.65, y: 0.55, visibility: 0.95 },
    shoulderR: { x: 0.35, y: 0.45, visibility: 0.95 }, // 18.4 deg > 10 deg
  });

  // 4 shoulders hidden, 2 ears hidden, 1 head turned, 1 shoulders tilted during calibration
  let t = 0;
  for (let i = 0; i < 4; i++) tracker.update(shouldersHiddenLm, 1000, 1000, (t += 100));
  for (let i = 0; i < 2; i++) tracker.update(earsHiddenLm, 1000, 1000, (t += 100));
  tracker.update(headTurnedLm, 1000, 1000, (t += 100));
  tracker.update(tiltedLm, 1000, 1000, (t += 100));

  let snap = tracker.getSnapshot();
  assert.equal(snap.state, "CALIBRATING");
  assert.deepEqual(snap.calibration.rejectionCounts, {
    shouldersHidden: 4,
    earsHidden: 2,
    headTurned: 1,
    shouldersTilted: 1,
    noPose: 0,
  });
  assert.equal(snap.calibration.topRejectionReason, "shoulders hidden");
  assert.equal(snap.calibration.topRejectionCount, 4);

  // Reach 10s timeout -> failure retains counts & top reason
  snap = tracker.update(shouldersHiddenLm, 1000, 1000, 10000);
  assert.equal(snap.state, "UNCALIBRATED");
  assert.equal(snap.calibration.topRejectionReason, "shoulders hidden");
  assert.equal(snap.calibration.topRejectionCount, 5);
});
