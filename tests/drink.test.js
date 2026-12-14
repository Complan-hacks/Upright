import test from "node:test";
import assert from "node:assert/strict";
import {
  DrinkDetector,
  FACE_LANDMARK_INDEX,
  boxToPointDistancePx,
  extractMouthAndFaceWidthPx,
  filterDrinkDetections,
  selectLargestFace,
} from "../src/drink.js";
import { LANDMARK_INDEX, PostureTracker } from "../src/posture.js";

function makeFaceLandmarks({
  noseBridge = { x: 0.5, y: 0.45 },
  upperLip = { x: 0.5, y: 0.48 },
  lowerLip = { x: 0.5, y: 0.52 },
  leftCheek = { x: 0.4, y: 0.45 },
  rightCheek = { x: 0.6, y: 0.45 },
} = {}) {
  const arr = [];
  arr[FACE_LANDMARK_INDEX.NOSE_BRIDGE] = noseBridge;
  arr[FACE_LANDMARK_INDEX.UPPER_LIP] = upperLip;
  arr[FACE_LANDMARK_INDEX.LOWER_LIP] = lowerLip;
  arr[FACE_LANDMARK_INDEX.LEFT_CHEEK] = leftCheek;
  arr[FACE_LANDMARK_INDEX.RIGHT_CHEEK] = rightCheek;
  return arr;
}

function makePoseLandmarks({ earY = 0.25 } = {}) {
  const arr = [];
  arr[LANDMARK_INDEX.NOSE] = { x: 0.5, y: 0.25, visibility: 0.95 };
  arr[LANDMARK_INDEX.LEFT_EAR] = { x: 0.55, y: earY, visibility: 0.95 };
  arr[LANDMARK_INDEX.RIGHT_EAR] = { x: 0.45, y: earY, visibility: 0.95 };
  arr[LANDMARK_INDEX.LEFT_SHOULDER] = { x: 0.65, y: 0.5, visibility: 0.95 };
  arr[LANDMARK_INDEX.RIGHT_SHOULDER] = { x: 0.35, y: 0.5, visibility: 0.95 };
  return arr;
}

function makeDetection(categoryName, score, boundingBox) {
  return {
    categories: [{ categoryName, score }],
    boundingBox,
  };
}

test("selectLargestFace picks the face with largest 234-454 width and converts to pixels", () => {
  const smallFace = makeFaceLandmarks({
    leftCheek: { x: 0.45, y: 0.45 },
    rightCheek: { x: 0.55, y: 0.45 },
  });
  const bigFace = makeFaceLandmarks({
    leftCheek: { x: 0.35, y: 0.45 },
    rightCheek: { x: 0.65, y: 0.45 },
  });

  const chosen = selectLargestFace([smallFace, bigFace], 1000, 800);
  assert.equal(chosen, bigFace);

  const res = extractMouthAndFaceWidthPx(chosen, 1000, 800);
  assert.ok(res);
  assert.equal(res.mouthPx.x, 500);
  assert.equal(res.mouthPx.y, 400);
  assert.ok(Math.abs(res.faceWidthPx - 300) < 1e-9);
});

test("filterDrinkDetections keeps only bottle and cup with score >= 0.4", () => {
  const filtered = filterDrinkDetections([
    makeDetection("bottle", 0.4, { originX: 10, originY: 10, width: 50, height: 100 }),
    makeDetection("cup", 0.75, { originX: 20, originY: 20, width: 40, height: 60 }),
    makeDetection("cup", 0.39, { originX: 20, originY: 20, width: 40, height: 60 }),
    makeDetection("cell phone", 0.9, { originX: 20, originY: 20, width: 40, height: 60 }),
  ]);

  assert.equal(filtered.length, 2);
  assert.deepEqual(
    filtered.map((d) => d.categoryName),
    ["bottle", "cup"],
  );
});

test("boxToPointDistancePx computes 0 inside box and exact edge distance outside", () => {
  const box = { originX: 100, originY: 100, width: 50, height: 80 };
  assert.equal(boxToPointDistancePx(box, { x: 120, y: 140 }), 0);
  assert.equal(boxToPointDistancePx(box, { x: 180, y: 140 }), 30);
});

test("drink requires 1s initial no-near, >= 4 of 6 detections, 2s cached mouth, and 30s + 2s no-near between drinks", () => {
  const detector = new DrinkDetector();
  const face = makeFaceLandmarks(); // mouth (500, 500), faceWidth = 200 -> half = 100
  const nearCup = [
    makeDetection("cup", 0.8, { originX: 480, originY: 540, width: 60, height: 100 }), // dist = 40 <= 100
  ];
  const farBottle = [
    makeDetection("bottle", 0.8, { originX: 700, originY: 500, width: 60, height: 120 }), // dist = 200 > 100
  ];

  // Initially not ready until 1s with no near object
  detector.updateFace(face, 1000, 1000, 0);
  assert.equal(detector.updateDetections([], 0).ready, false);
  assert.equal(detector.updateDetections([], 800).ready, false);
  assert.equal(detector.updateDetections([], 1000).ready, true);

  // 3 near hits + 2 far hits -> no trigger yet
  assert.equal(detector.updateDetections(nearCup, 1200).drinkTriggered, false);
  assert.equal(detector.updateDetections(farBottle, 1400).drinkTriggered, false);
  assert.equal(detector.updateDetections(nearCup, 1600).drinkTriggered, false);
  assert.equal(detector.updateDetections(farBottle, 1800).drinkTriggered, false);
  assert.equal(detector.updateDetections(nearCup, 2000).drinkTriggered, false);

  // Face hidden on 6th detection, but still within 2s of last face (0ms -> 2000ms? refresh at 1000ms so 2200ms is 1.2s) -> triggers!
  detector.updateFace(face, 1000, 1000, 1000);
  detector.updateFace(undefined, 1000, 1000, 2200);
  const triggered = detector.updateDetections(nearCup, 2200);
  assert.equal(triggered.faceSource, "cached");
  assert.equal(triggered.drinkTriggered, true);
  assert.equal(triggered.drinkCount, 1);

  // After 30s passes, if bottle NEVER moved away for 2s, next drink cannot become ready
  for (let t = 32000; t <= 34000; t += 200) {
    detector.updateFace(face, 1000, 1000, t);
    const snap = detector.updateDetections(nearCup, t);
    assert.equal(snap.ready, false);
    assert.equal(snap.drinkTriggered, false);
  }

  // Move away for only 1s (< 2s) -> still not ready
  detector.updateFace(face, 1000, 1000, 34200);
  assert.equal(detector.updateDetections(farBottle, 34200).ready, false);
  detector.updateFace(face, 1000, 1000, 35200);
  assert.equal(detector.updateDetections(farBottle, 35200).ready, false);
  // Reach 2s with no near object at 36200 -> now ready!
  detector.updateFace(face, 1000, 1000, 36200);
  assert.equal(detector.updateDetections(farBottle, 36200).ready, true);

  // 4 near hits trigger drink #2
  for (const t of [36400, 36600, 36800]) {
    detector.updateFace(face, 1000, 1000, t);
    assert.equal(detector.updateDetections(nearCup, t).drinkTriggered, false);
  }
  detector.updateFace(face, 1000, 1000, 37000);
  assert.equal(detector.updateDetections(nearCup, 37000).drinkTriggered, true);
  assert.equal(detector.getSnapshot(37000).drinkCount, 2);
});

test("posture damage pause caps at 10s while near mouth and cannot pause again until object leaves", () => {
  const detector = new DrinkDetector();
  const face = makeFaceLandmarks();
  const nearCup = [
    makeDetection("cup", 0.8, { originX: 480, originY: 540, width: 60, height: 100 }),
  ];

  detector.updateFace(face, 1000, 1000, 0);
  detector.updateDetections([], 0);
  detector.updateDetections([], 1000);

  // Object arrives near mouth at t=2000
  let snap = detector.updateDetections(nearCup, 2000);
  assert.equal(snap.pauseActive, true);

  // At t=12000 (10s elapsed), pause is still active
  detector.updateFace(face, 1000, 1000, 12000);
  assert.equal(detector.isPauseDamageActive(12000), true);

  // At t=12001 (> 10s), pause stops and locks until object leaves
  assert.equal(detector.isPauseDamageActive(12001), false);
  snap = detector.updateDetections(nearCup, 12200);
  assert.equal(snap.pauseActive, false);
  assert.equal(snap.pauseLockedUntilLeave, true);

  // Object leaves at t=13000 -> lock remains until 2 continuous seconds with nothing near
  snap = detector.updateDetections([], 13000);
  assert.equal(snap.pauseLockedUntilLeave, true);
  snap = detector.updateDetections([], 14800);
  assert.equal(snap.pauseLockedUntilLeave, true);
  snap = detector.updateDetections([], 15000);
  assert.equal(snap.pauseLockedUntilLeave, false);

  // Object returns at t=15200 -> can pause again
  detector.updateFace(face, 1000, 1000, 15200);
  snap = detector.updateDetections(nearCup, 15200);
  assert.equal(snap.pauseActive, true);
});

test("Bug 1: missed/flickered detections keep pauseStartMs & lock; 10s limit holds until 2s continuous leave", () => {
  const detector = new DrinkDetector();
  const face = makeFaceLandmarks();
  const nearCup = [
    makeDetection("cup", 0.8, { originX: 480, originY: 540, width: 60, height: 100 }),
  ];

  detector.updateFace(face, 1000, 1000, 0);
  detector.updateDetections([], 0);
  detector.updateDetections([], 1000);

  // Near at t=2000 -> pauseStartMs = 2000
  let snap = detector.updateDetections(nearCup, 2000);
  assert.equal(snap.pauseActive, true);

  // Single missed detection at t=5000 (< 2s) and back near at t=5200:
  // pauseStartMs must NOT reset, so at t=12200 (> 10s from t=2000) pause locks!
  detector.updateFace(face, 1000, 1000, 5000);
  detector.updateDetections([], 5000);
  detector.updateFace(face, 1000, 1000, 5200);
  snap = detector.updateDetections(nearCup, 5200);
  assert.equal(snap.pauseActive, true);

  // Flicker again at t=9000..9400
  detector.updateFace(face, 1000, 1000, 9000);
  detector.updateDetections([], 9000);
  detector.updateFace(face, 1000, 1000, 9400);
  detector.updateDetections(nearCup, 9400);

  // At t=12200 (> 10s since original t=2000), pause stops and locks
  detector.updateFace(face, 1000, 1000, 12200);
  snap = detector.updateDetections(nearCup, 12200);
  assert.equal(snap.pauseActive, false);
  assert.equal(snap.pauseLockedUntilLeave, true);

  // Missed detection for 1.8s does NOT unlock; returning near stays locked
  detector.updateDetections([], 13000);
  detector.updateDetections([], 14800);
  assert.equal(detector.getSnapshot(14800).pauseLockedUntilLeave, true);
  detector.updateFace(face, 1000, 1000, 14900);
  snap = detector.updateDetections(nearCup, 14900);
  assert.equal(snap.pauseActive, false);
  assert.equal(snap.pauseLockedUntilLeave, true);

  // 2 continuous seconds with nothing near (15000..17000) unlocks
  detector.updateDetections([], 15000);
  snap = detector.updateDetections([], 17000);
  assert.equal(snap.pauseLockedUntilLeave, false);
});

test("Bug 3: object coming near during cooldown resets the 2s no-near requirement", () => {
  const detector = new DrinkDetector();
  const face = makeFaceLandmarks();
  const nearCup = [
    makeDetection("cup", 0.8, { originX: 480, originY: 540, width: 60, height: 100 }),
  ];

  // Trigger drink #1 at t=2000
  detector.updateFace(face, 1000, 1000, 0);
  detector.updateDetections([], 0);
  detector.updateDetections([], 1000);
  for (const t of [1200, 1400, 1600, 1800]) {
    detector.updateFace(face, 1000, 1000, t);
    detector.updateDetections(nearCup, t);
  }
  assert.equal(detector.getSnapshot(1800).drinkCount, 1);

  // Move away for 2.2s during cooldown (t=3000..5200) -> movedAwayDone becomes true
  detector.updateFace(face, 1000, 1000, 3000);
  detector.updateDetections([], 3000);
  detector.updateDetections([], 5200);
  assert.equal(detector.getSnapshot(5200).movedAwayDone, true);
  assert.equal(detector.getSnapshot(5200).ready, false);

  // Come near again during cooldown at t=15000 -> must reset 2s no-near requirement
  detector.updateFace(face, 1000, 1000, 15000);
  let snap = detector.updateDetections(nearCup, 15000);
  assert.equal(snap.movedAwayDone, false);

  // Leave briefly for 1.5s at t=31800..33300 (even past 30s cooldown at 31800!) -> NOT ready yet
  detector.updateFace(face, 1000, 1000, 31800);
  detector.updateDetections([], 31800);
  snap = detector.updateDetections([], 33300);
  assert.equal(snap.ready, false);

  // Reach 2s continuous no-near at t=33800 -> now ready!
  snap = detector.updateDetections([], 33800);
  assert.equal(snap.ready, true);
});

test("drinking refills shield, increments streak, and pauses posture damage in PostureTracker", () => {
  const tracker = new PostureTracker(null);
  const goodPose = makePoseLandmarks({ earY: 0.25 });
  const badPose = makePoseLandmarks({ earY: 0.32 });

  tracker.startCalibration(0);
  for (let i = 1; i <= 34; i++) {
    tracker.update(goodPose, 1000, 1000, i * 90);
  }
  let t = 34 * 90;

  // Enter BAD posture and drain some shield
  for (let i = 1; i <= 50; i++) {
    t += 100;
    tracker.update(badPose, 1000, 1000, t);
  }
  let snap = tracker.getSnapshot();
  assert.equal(snap.state, "BAD");
  assert.ok(snap.shield < 100);

  // Pause posture damage while near mouth
  const shieldBefore = snap.shield;
  for (let i = 1; i <= 10; i++) {
    t += 100;
    tracker.update(badPose, 1000, 1000, t, { pausePostureDamage: true });
  }
  snap = tracker.getSnapshot();
  assert.equal(snap.damagePaused, true);
  assert.equal(snap.shield, shieldBefore);

  // Drink refills shield to 100 and increments streak by 1
  snap = tracker.applyDrinkBonus();
  assert.equal(snap.shield, 100);
  assert.equal(snap.streak, 1);
});
