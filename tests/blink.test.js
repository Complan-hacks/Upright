import test from "node:test";
import assert from "node:assert/strict";
import { BlinkTracker, extractEyeBlinkScores } from "../src/blink.js";

function makeBlendshapes(left, right) {
  return {
    categories: [
      { categoryName: "browDownLeft", score: 0.1 },
      { categoryName: "eyeBlinkLeft", score: left },
      { categoryName: "eyeBlinkRight", score: right },
    ],
  };
}

function triggerBlink(tracker, tStart, durationMs, options = { isForward: true }) {
  tracker.update(makeBlendshapes(0.1, 0.1), tStart, options);
  tracker.update(makeBlendshapes(0.6, 0.6), tStart + 10, options);
  tracker.update(
    makeBlendshapes(0.4, 0.4),
    tStart + 10 + Math.floor(durationMs / 2),
    options,
  );
  return tracker.update(
    makeBlendshapes(0.2, 0.2),
    tStart + 10 + durationMs,
    options,
  );
}

test("extractEyeBlinkScores reads eyeBlinkLeft and eyeBlinkRight and averages them", () => {
  const scores = extractEyeBlinkScores(makeBlendshapes(0.4, 0.8));
  assert.ok(scores);
  assert.equal(scores.left, 0.4);
  assert.equal(scores.right, 0.8);
  assert.ok(Math.abs(scores.average - 0.6) < 1e-9);
  assert.equal(extractEyeBlinkScores(undefined), null);
});

test("blink hysteresis (> 0.5 close, < 0.3 open) and closed-to-open under 500ms", () => {
  const tracker = new BlinkTracker();

  // Exactly 0.5 average -> does NOT close
  let snap = tracker.update(makeBlendshapes(0.5, 0.5), 0);
  assert.equal(snap.eyesClosed, false);

  // Fast blink (33ms < 500ms) -> counted
  snap = triggerBlink(tracker, 100, 33);
  assert.equal(snap.totalBlinks, 1);

  // 499ms (< 500ms) -> counted
  snap = triggerBlink(tracker, 500, 499);
  assert.equal(snap.totalBlinks, 2);

  // 500ms (not < 500ms) -> ignored
  snap = triggerBlink(tracker, 1500, 500);
  assert.equal(snap.totalBlinks, 2);
});

test("counts only face visible AND forward time; warns 'Rest your eyes' after 60s if < 8 blinks", () => {
  const tracker = new BlinkTracker("work");
  let t = 0;

  tracker.update(makeBlendshapes(0.1, 0.1), t, { isForward: true, isGameActive: true });

  // Advance 25s forward with 5 blinks between 5s and 21s visible time
  for (let i = 0; i < 250; i++) {
    t += 100;
    tracker.update(makeBlendshapes(0.1, 0.1), t, { isForward: true });
    if (i >= 50 && (i - 50) % 40 === 0 && i <= 210) {
      triggerBlink(tracker, t, 120, { isForward: true });
      t += 130;
    }
  }
  let snap = tracker.getSnapshot();
  assert.equal(snap.totalBlinks, 5);
  assert.ok(snap.visibleMs < 60000);
  assert.equal(snap.warn, false);

  // Turned away (isForward: false) for 50s -> visibleMs must NOT advance
  const visBeforeTurn = snap.visibleMs;
  for (let i = 0; i < 500; i++) {
    t += 100;
    tracker.update(makeBlendshapes(0.1, 0.1), t, { isForward: false });
  }
  snap = tracker.getSnapshot();
  assert.equal(snap.visibleMs, visBeforeTurn);
  assert.equal(snap.recentBlinks, 5);
  assert.equal(snap.warn, false);

  // Hidden face for 50s -> visibleMs must NOT advance
  for (let i = 0; i < 500; i++) {
    t += 100;
    tracker.update(undefined, t);
  }
  assert.equal(tracker.getSnapshot().visibleMs, visBeforeTurn);

  // Advance forward visible time past 60s -> warns 'Rest your eyes'
  while (tracker.getSnapshot().visibleMs < 60500) {
    t += 100;
    tracker.update(makeBlendshapes(0.1, 0.1), t, { isForward: true });
  }
  snap = tracker.getSnapshot();
  assert.ok(snap.visibleMs >= 60000);
  assert.equal(snap.recentBlinks, 5);
  assert.equal(snap.warn, true);
  assert.equal(snap.warningText, "Rest your eyes");

  // Add 4 blinks -> 8+ blinks in last 60s -> warning clears
  for (let i = 0; i < 4; i++) {
    t += 200;
    triggerBlink(tracker, t, 120, { isForward: true, isGameActive: true });
    t += 150;
  }
  snap = tracker.getSnapshot();
  assert.ok(snap.recentBlinks >= 8);
  assert.equal(snap.warn, false);
  assert.equal(snap.warningText, null);
});

test("Item 9: blinks count only during a game; Demo warns < 3 in 20s, Work warns < 8 in 60s", () => {
  const demoTracker = new BlinkTracker("demo");
  let t = 0;

  // Before game starts (isGameActive: false): blinks and time do NOT count
  for (let i = 0; i < 250; i++) {
    t += 100;
    demoTracker.update(makeBlendshapes(0.1, 0.1), t, {
      isForward: true,
      isGameActive: false,
    });
    if (i === 50 || i === 100) {
      triggerBlink(demoTracker, t, 120, { isForward: true, isGameActive: false });
      t += 130;
    }
  }
  let snap = demoTracker.getSnapshot();
  assert.equal(snap.visibleMs, 0);
  assert.equal(snap.totalBlinks, 0);
  assert.equal(snap.warn, false);

  // During active game in Demo mode: 2 blinks in 20s -> warns 'Rest your eyes'
  for (let i = 0; i < 205; i++) {
    t += 100;
    demoTracker.update(makeBlendshapes(0.1, 0.1), t, {
      isForward: true,
      isGameActive: true,
    });
    if (i === 50 || i === 100) {
      triggerBlink(demoTracker, t, 120, { isForward: true, isGameActive: true });
      t += 130;
    }
  }
  snap = demoTracker.getSnapshot();
  assert.equal(snap.mode, "demo");
  assert.ok(snap.visibleMs >= 20000);
  assert.equal(snap.recentBlinks, 2);
  assert.equal(snap.warn, true);
  assert.equal(snap.warningText, "Rest your eyes");

  // 3rd blink clears Demo warning
  triggerBlink(demoTracker, t + 100, 120, { isForward: true, isGameActive: true });
  snap = demoTracker.getSnapshot();
  assert.equal(snap.recentBlinks, 3);
  assert.equal(snap.warn, false);

  // Switching to Work mode requires 8 blinks in 60s (after 60s visible, 3 blinks warns)
  demoTracker.setMode("work");
  t += 300;
  while (demoTracker.getSnapshot().visibleMs < 60500) {
    t += 100;
    demoTracker.update(makeBlendshapes(0.1, 0.1), t, {
      isForward: true,
      isGameActive: true,
    });
  }
  snap = demoTracker.getSnapshot();
  assert.equal(snap.mode, "work");
  assert.equal(snap.warn, true);
});
