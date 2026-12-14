export const LANDMARK_INDEX = {
  NOSE: 0,
  LEFT_EAR: 7,
  RIGHT_EAR: 8,
  LEFT_SHOULDER: 11,
  RIGHT_SHOULDER: 12,
  LEFT_ELBOW: 13,
  RIGHT_ELBOW: 14,
  LEFT_WRIST: 15,
  RIGHT_WRIST: 16,
};

export const MIN_VISIBILITY = 0.6;
export const MAX_NOSE_OFFSET_RATIO = 0.25;

export const CALIBRATION_DURATION_MS = 3000;
export const CALIBRATION_TIMEOUT_MS = 10000;
export const CALIBRATION_MIN_FRAMES = 30;
export const CALIBRATION_MAX_T_DEG = 10;
export const CALIBRATION_MAX_H_STD_RATIO = 0.05;

export const ROLLING_WINDOW_MS = 1000;
export const MODE_BAD_HOLD_MS = {
  demo: 3000,
  work: 15000,
};
export const BAD_POSTURE_HOLD_MS = MODE_BAD_HOLD_MS.demo;
export const GOOD_RECOVERY_HOLD_MS = 1000;

export const MOVING_WINDOW_MS = 500;
export const MOVING_THRESHOLD_SHOULDERS = 0.4;
export const MOVING_STILL_RESET_MS = 1000;

export const STRETCH_MAX_PAUSE_MS = 15000;
export const BEND_MAX_PAUSE_MS = 8000;
export const BEND_H_MIN_RATIO = 0.5;
export const PAUSE_RESET_ABSENCE_MS = 2000;

export const NO_SIGNAL_CLEAR_MS = 1000;
export const SETTLE_DURATION_MS = 2000;

export const MAX_DT_MS = 100; // Cap elapsed time at 0.1 s per update
export const MAX_SHIELD = 100;
export const MAX_HULL = 100;
export const BAD_DRAIN_PER_SEC = 5;
export const GOOD_HULL_RESTORE_PER_SEC = 1;
export const BEST_STREAK_STORAGE_KEY = "upright_best_drink_streak";

export const BAD_THRESHOLDS = {
  H_MIN_RATIO: 0.85,
  T_MAX_DIFF_DEG: 8,
  W_MAX_RATIO: 1.15,
  W_MIN_RATIO: 0.8,
  E_MAX_RATIO: 1.15,
  F_MAX_RATIO: 1.12,
};

export const RECOVERY_THRESHOLDS = {
  H_MIN_RATIO: 0.9,
  T_MAX_DIFF_DEG: 5,
  W_MIN_RATIO: 0.85,
  W_MAX_RATIO: 1.1,
  F_MAX_RATIO: 1.08,
};

export function median(values) {
  if (!values || values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid];
  }
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

export function stdDev(values) {
  if (!values || values.length === 0) {
    return null;
  }
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  const variance =
    values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

export function isLandmarkVisibleInFrame(lm) {
  return Boolean(
    lm &&
      typeof lm.visibility === "number" &&
      lm.visibility >= MIN_VISIBILITY &&
      lm.x >= 0 &&
      lm.x <= 1 &&
      lm.y >= 0 &&
      lm.y <= 1,
  );
}

export function toPixelPoint(landmark, frameWidth, frameHeight) {
  return {
    x: landmark.x * frameWidth,
    y: landmark.y * frameHeight,
    visibility: landmark.visibility,
  };
}

export function selectWidestShouldersPose(poses, frameWidth, frameHeight) {
  if (!Array.isArray(poses) || poses.length === 0) {
    return undefined;
  }
  if (poses.length === 1) {
    return poses[0];
  }

  let bestPose = poses[0];
  let bestWidth = -1;

  for (const pose of poses) {
    const sL = pose?.[LANDMARK_INDEX.LEFT_SHOULDER];
    const sR = pose?.[LANDMARK_INDEX.RIGHT_SHOULDER];
    if (!sL || !sR) {
      continue;
    }
    const width = Math.hypot(
      (sL.x - sR.x) * (frameWidth || 1),
      (sL.y - sR.y) * (frameHeight || 1),
    );
    if (width > bestWidth) {
      bestWidth = width;
      bestPose = pose;
    }
  }

  return bestPose;
}

export function computeShoulderAngleDeg(leftShoulderPx, rightShoulderPx) {
  const dx = leftShoulderPx.x - rightShoulderPx.x;
  const dy = leftShoulderPx.y - rightShoulderPx.y;
  if (dx === 0 && dy === 0) {
    return 0;
  }
  return Math.atan2(dy, Math.abs(dx)) * (180 / Math.PI);
}

export function isStretchingPose(landmarks, frameWidth, frameHeight) {
  if (!landmarks || !frameWidth || !frameHeight) {
    return false;
  }

  const lmShoulderL = landmarks[LANDMARK_INDEX.LEFT_SHOULDER];
  const lmShoulderR = landmarks[LANDMARK_INDEX.RIGHT_SHOULDER];
  const lmElbowL = landmarks[LANDMARK_INDEX.LEFT_ELBOW];
  const lmElbowR = landmarks[LANDMARK_INDEX.RIGHT_ELBOW];
  const lmWristL = landmarks[LANDMARK_INDEX.LEFT_WRIST];
  const lmWristR = landmarks[LANDMARK_INDEX.RIGHT_WRIST];
  const lmEarL = landmarks[LANDMARK_INDEX.LEFT_EAR];
  const lmEarR = landmarks[LANDMARK_INDEX.RIGHT_EAR];

  // Elbow above its shoulder (smaller y = higher in image coordinates)
  if (
    isLandmarkVisibleInFrame(lmElbowL) &&
    isLandmarkVisibleInFrame(lmShoulderL) &&
    lmElbowL.y * frameHeight < lmShoulderL.y * frameHeight
  ) {
    return true;
  }
  if (
    isLandmarkVisibleInFrame(lmElbowR) &&
    isLandmarkVisibleInFrame(lmShoulderR) &&
    lmElbowR.y * frameHeight < lmShoulderR.y * frameHeight
  ) {
    return true;
  }

  // Wrist above the ears
  if (isLandmarkVisibleInFrame(lmEarL) && isLandmarkVisibleInFrame(lmEarR)) {
    const earTopPxY = Math.min(lmEarL.y * frameHeight, lmEarR.y * frameHeight);
    if (
      isLandmarkVisibleInFrame(lmWristL) &&
      lmWristL.y * frameHeight < earTopPxY
    ) {
      return true;
    }
    if (
      isLandmarkVisibleInFrame(lmWristR) &&
      lmWristR.y * frameHeight < earTopPxY
    ) {
      return true;
    }
  }

  return false;
}

export function evaluateFrame(landmarks, frameWidth, frameHeight, baseline) {
  if (!landmarks || !frameWidth || !frameHeight) {
    return {
      status: "NO_SIGNAL",
      noSignalReason: "No pose detected",
      hasShoulders: false,
      lookingAway: false,
      isForward: false,
      isStretching: false,
      nosePx: null,
      shoulderMidPx: null,
      metrics: null,
    };
  }

  const lmNose = landmarks[LANDMARK_INDEX.NOSE];
  const lmEarL = landmarks[LANDMARK_INDEX.LEFT_EAR];
  const lmEarR = landmarks[LANDMARK_INDEX.RIGHT_EAR];
  const lmShoulderL = landmarks[LANDMARK_INDEX.LEFT_SHOULDER];
  const lmShoulderR = landmarks[LANDMARK_INDEX.RIGHT_SHOULDER];

  // (a) Nose or ears not visible -> NO SIGNAL
  if (
    !isLandmarkVisibleInFrame(lmNose) ||
    !isLandmarkVisibleInFrame(lmEarL) ||
    !isLandmarkVisibleInFrame(lmEarR)
  ) {
    return {
      status: "NO_SIGNAL",
      noSignalReason: "Nose or ears not visible (vis >= 0.6 and in frame)",
      hasShoulders: false,
      lookingAway: false,
      isForward: false,
      isStretching: false,
      nosePx: null,
      shoulderMidPx: null,
      metrics: null,
    };
  }

  const nose = toPixelPoint(lmNose, frameWidth, frameHeight);
  const earL = toPixelPoint(lmEarL, frameWidth, frameHeight);
  const earR = toPixelPoint(lmEarR, frameWidth, frameHeight);

  const earMid = {
    x: (earL.x + earR.x) / 2,
    y: (earL.y + earR.y) / 2,
  };
  const earDist = Math.hypot(earR.x - earL.x, earR.y - earL.y);
  if (earDist <= 1e-6) {
    return {
      status: "NO_SIGNAL",
      noSignalReason: "Invalid ear geometry",
      hasShoulders: false,
      lookingAway: false,
      isForward: false,
      isStretching: false,
      nosePx: null,
      shoulderMidPx: null,
      metrics: null,
    };
  }

  const noseOffsetRatio = Math.abs(nose.x - earMid.x) / earDist;
  const E = earDist / frameWidth;
  const isStretching = isStretchingPose(landmarks, frameWidth, frameHeight);

  const shouldersVisible =
    isLandmarkVisibleInFrame(lmShoulderL) &&
    isLandmarkVisibleInFrame(lmShoulderR);

  let shoulderMid = null;
  let shoulderWidth = null;
  let T = null;
  let W = null;
  let H = null;
  let F = null;

  if (shouldersVisible) {
    const shoulderL = toPixelPoint(lmShoulderL, frameWidth, frameHeight);
    const shoulderR = toPixelPoint(lmShoulderR, frameWidth, frameHeight);
    shoulderMid = {
      x: (shoulderL.x + shoulderR.x) / 2,
      y: (shoulderL.y + shoulderR.y) / 2,
    };
    shoulderWidth = Math.hypot(
      shoulderR.x - shoulderL.x,
      shoulderR.y - shoulderL.y,
    );
    if (shoulderWidth <= 1e-6) {
      return {
        status: "NO_SIGNAL",
        noSignalReason: "Invalid shoulder geometry",
        hasShoulders: false,
        lookingAway: false,
        isForward: noseOffsetRatio <= MAX_NOSE_OFFSET_RATIO,
        isStretching,
        nosePx: nose,
        shoulderMidPx: null,
        metrics: null,
      };
    }
    H = (shoulderMid.y - earMid.y) / shoulderWidth;
    T = computeShoulderAngleDeg(shoulderL, shoulderR);
    W = shoulderWidth / frameWidth;
    F = earDist / shoulderWidth;
  }

  // Head turned (> 25% of ear distance): "Looking away" instead of NO SIGNAL.
  // If shoulders are visible, still judge T and W.
  if (noseOffsetRatio > MAX_NOSE_OFFSET_RATIO) {
    return {
      status: "OK",
      noSignalReason: null,
      hasShoulders: shouldersVisible,
      lookingAway: true,
      isForward: false,
      isStretching,
      nosePx: nose,
      shoulderMidPx: shoulderMid,
      metrics: {
        H: null,
        T: shouldersVisible ? T : null,
        W: shouldersVisible ? W : null,
        E,
        F: null,
        earDistPx: earDist,
        shoulderWidthPx: shoulderWidth,
        shoulderMidYNorm: shoulderMid ? shoulderMid.y / frameHeight : null,
        noseYNorm: nose.y / frameHeight,
        noseOffsetRatio,
      },
    };
  }

  // Shoulders not visible -> OK (BAD) if E > 115% of baseline, else NO SIGNAL
  if (!shouldersVisible) {
    if (baseline && E > BAD_THRESHOLDS.E_MAX_RATIO * baseline.E) {
      return {
        status: "OK",
        noSignalReason: null,
        hasShoulders: false,
        lookingAway: false,
        isForward: true,
        isStretching,
        nosePx: nose,
        shoulderMidPx: null,
        metrics: {
          H: null,
          T: null,
          W: null,
          E,
          F: null,
          earDistPx: earDist,
          shoulderWidthPx: null,
          shoulderMidYNorm: null,
          noseYNorm: nose.y / frameHeight,
          noseOffsetRatio,
        },
      };
    }
    return {
      status: "NO_SIGNAL",
      noSignalReason: "Shoulders not visible",
      hasShoulders: false,
      lookingAway: false,
      isForward: true,
      isStretching,
      nosePx: nose,
      shoulderMidPx: null,
      metrics: {
        H: null,
        T: null,
        W: null,
        E,
        F: null,
        earDistPx: earDist,
        shoulderWidthPx: null,
        shoulderMidYNorm: null,
        noseYNorm: nose.y / frameHeight,
        noseOffsetRatio,
      },
    };
  }

  return {
    status: "OK",
    noSignalReason: null,
    hasShoulders: true,
    lookingAway: false,
    isForward: true,
    isStretching,
    nosePx: nose,
    shoulderMidPx: shoulderMid,
    metrics: {
      H,
      T,
      W,
      E,
      F,
      earDistPx: earDist,
      shoulderWidthPx: shoulderWidth,
      shoulderMidYNorm: shoulderMid.y / frameHeight,
      noseYNorm: nose.y / frameHeight,
      noseOffsetRatio,
    },
  };
}

export function getBadPostureReasons(rolling, baseline, { lookingAway = false } = {}) {
  const reasons = [];

  if (!rolling.hasShoulders) {
    if (!lookingAway && rolling.E > BAD_THRESHOLDS.E_MAX_RATIO * baseline.E) {
      const pct = (rolling.E / baseline.E) * 100;
      reasons.push(`Shoulders missing & E above 115% (${pct.toFixed(1)}%)`);
    }
    return reasons;
  }

  if (rolling.H !== null && rolling.H < BAD_THRESHOLDS.H_MIN_RATIO * baseline.H) {
    const pct = (rolling.H / baseline.H) * 100;
    reasons.push(`H below 85% (${pct.toFixed(1)}%)`);
  }
  if (rolling.T !== null) {
    const tDiff = Math.abs(rolling.T - baseline.T);
    if (tDiff > BAD_THRESHOLDS.T_MAX_DIFF_DEG) {
      reasons.push(`T differs > 8° (${tDiff.toFixed(1)}°)`);
    }
  }
  if (rolling.W !== null) {
    if (rolling.W > BAD_THRESHOLDS.W_MAX_RATIO * baseline.W) {
      const pct = (rolling.W / baseline.W) * 100;
      reasons.push(`W above 115% (${pct.toFixed(1)}%)`);
    } else if (rolling.W < BAD_THRESHOLDS.W_MIN_RATIO * baseline.W) {
      const pct = (rolling.W / baseline.W) * 100;
      reasons.push(`W below 80% (${pct.toFixed(1)}%)`);
    }
  }
  if (rolling.F !== null && rolling.F > BAD_THRESHOLDS.F_MAX_RATIO * baseline.F) {
    const pct = (rolling.F / baseline.F) * 100;
    reasons.push(`F above 112% (${pct.toFixed(1)}%)`);
  }

  return reasons;
}

export function isRecoveredToGood(rolling, baseline, { lookingAway = false } = {}) {
  if (
    lookingAway ||
    !rolling.hasShoulders ||
    rolling.H === null ||
    rolling.T === null ||
    rolling.W === null ||
    rolling.F === null
  ) {
    return false;
  }
  const wRatio = rolling.W / baseline.W;
  return (
    rolling.H > RECOVERY_THRESHOLDS.H_MIN_RATIO * baseline.H &&
    Math.abs(rolling.T - baseline.T) <= RECOVERY_THRESHOLDS.T_MAX_DIFF_DEG &&
    wRatio >= RECOVERY_THRESHOLDS.W_MIN_RATIO &&
    wRatio <= RECOVERY_THRESHOLDS.W_MAX_RATIO &&
    rolling.F < RECOVERY_THRESHOLDS.F_MAX_RATIO * baseline.F
  );
}

export class TimedPauseLimiter {
  constructor(maxPauseMs, resetAbsenceMs = PAUSE_RESET_ABSENCE_MS) {
    this.maxPauseMs = maxPauseMs;
    this.resetAbsenceMs = resetAbsenceMs;
    this.startMs = null;
    this.locked = false;
    this.absentSinceMs = null;
  }

  reset() {
    this.startMs = null;
    this.locked = false;
    this.absentSinceMs = null;
  }

  update(conditionActive, nowMs) {
    if (conditionActive) {
      this.absentSinceMs = null;
      if (this.locked) {
        return { paused: false, locked: true, elapsedMs: this.maxPauseMs };
      }
      if (this.startMs === null) {
        this.startMs = nowMs;
      }
      const elapsedMs = Math.max(0, nowMs - this.startMs);
      if (elapsedMs <= this.maxPauseMs) {
        return { paused: true, locked: false, elapsedMs };
      }
      this.locked = true;
      return { paused: false, locked: true, elapsedMs: this.maxPauseMs };
    }

    if (this.startMs === null && !this.locked) {
      this.absentSinceMs = null;
      return { paused: false, locked: false, elapsedMs: 0 };
    }

    if (this.absentSinceMs === null) {
      this.absentSinceMs = nowMs;
    }
    if (nowMs - this.absentSinceMs >= this.resetAbsenceMs) {
      this.reset();
      return { paused: false, locked: false, elapsedMs: 0 };
    }

    const elapsedMs = this.startMs !== null ? Math.max(0, nowMs - this.startMs) : 0;
    return { paused: false, locked: this.locked, elapsedMs };
  }
}

function getDefaultStorage() {
  try {
    return typeof globalThis !== "undefined" && globalThis.localStorage
      ? globalThis.localStorage
      : null;
  } catch {
    return null;
  }
}

export class PostureTracker {
  constructor(storage = getDefaultStorage(), initialMode = "demo") {
    this.storage = storage;
    this.mode = initialMode === "work" ? "work" : "demo";

    this.state = "UNCALIBRATED"; // UNCALIBRATED | CALIBRATING | GOOD | BAD | MISSION_FAILED
    this.baseline = null;
    this.signal = "NO SIGNAL"; // OK | NO SIGNAL
    this.noSignalReason = "Waiting for pose";

    this.shield = MAX_SHIELD;
    this.hull = MAX_HULL;
    this.streak = 0; // Drinks this game
    this.bestStreak = this.#loadBestStreak();
    this.lastTickMs = null;

    this.rawMetrics = null;
    this.rollingMetrics = null;
    this.rollingSamples = [];

    this.calibrationStartMs = null;
    this.calibrationSamples = [];
    this.calibrationError = null;
    this.calibrationElapsedMs = 0;
    this.calibrationRejectionCounts = this.#emptyCalibrationRejections();

    this.badConditionSinceMs = null;
    this.goodConditionSinceMs = null;
    this.badHoldMs = 0;
    this.goodHoldMs = 0;
    this.activeReasons = [];
    this.triggerReasons = [];

    // Ergonomic states & pauses
    this.lookingAway = false;
    this.lookingAwayWithoutShoulders = false;
    this.straightenUp = false;
    this.pauseReason = null;

    this.motionHistory = [];
    this.movingActive = false;
    this.stillSinceMs = null;

    this.stretchLimiter = new TimedPauseLimiter(STRETCH_MAX_PAUSE_MS);
    this.bendLimiter = new TimedPauseLimiter(BEND_MAX_PAUSE_MS);
    this.stretchPaused = false;
    this.bendPaused = false;
    this.bendLocked = false;
    this.drinkPaused = false;

    this.noSignalSinceMs = null;
    this.needsSettleAfterNoSignal = false;
    this.settleUntilMs = null;
    this.settling = false;
  }

  getBadHoldLimitMs() {
    return MODE_BAD_HOLD_MS[this.mode] ?? MODE_BAD_HOLD_MS.demo;
  }

  setMode(mode) {
    this.mode = mode === "work" ? "work" : "demo";
    return this.getSnapshot();
  }

  #loadBestStreak() {
    if (!this.storage) {
      return 0;
    }
    try {
      const raw = this.storage.getItem(BEST_STREAK_STORAGE_KEY);
      const parsed = raw === null ? 0 : Number.parseInt(raw, 10);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    } catch {
      return 0;
    }
  }

  #saveBestStreak() {
    if (!this.storage) {
      return;
    }
    try {
      this.storage.setItem(BEST_STREAK_STORAGE_KEY, String(this.bestStreak));
    } catch {
      // Ignore storage quota / privacy mode errors.
    }
  }

  reloadFromStorage() {
    this.bestStreak = this.#loadBestStreak();
    return this.bestStreak;
  }

  #clearTimersAndRolling() {
    this.rollingSamples = [];
    this.rollingMetrics = null;
    this.badConditionSinceMs = null;
    this.goodConditionSinceMs = null;
    this.badHoldMs = 0;
    this.goodHoldMs = 0;
    this.straightenUp = false;
  }

  #clearMotionAndPauses() {
    this.motionHistory = [];
    this.movingActive = false;
    this.stillSinceMs = null;
    this.stretchLimiter.reset();
    this.bendLimiter.reset();
    this.stretchPaused = false;
    this.bendPaused = false;
    this.bendLocked = false;
    this.drinkPaused = false;
    this.pauseReason = null;
    this.settling = false;
    this.settleUntilMs = null;
    this.needsSettleAfterNoSignal = false;
    this.noSignalSinceMs = null;
  }

  pauseForHiddenTab() {
    this.lastTickMs = null;
    this.#clearTimersAndRolling();
    this.#clearMotionAndPauses();
  }

  restart() {
    this.state = "UNCALIBRATED";
    this.baseline = null;
    this.shield = MAX_SHIELD;
    this.hull = MAX_HULL;
    this.streak = 0;
    this.lastTickMs = null;
    this.calibrationStartMs = null;
    this.calibrationSamples = [];
    this.calibrationElapsedMs = 0;
    this.calibrationError = null;
    this.calibrationRejectionCounts = this.#emptyCalibrationRejections();
    this.activeReasons = [];
    this.triggerReasons = [];
    this.lookingAway = false;
    this.lookingAwayWithoutShoulders = false;
    this.#clearTimersAndRolling();
    this.#clearMotionAndPauses();
    return this.getSnapshot();
  }

  resetRunKeepingBaseline() {
    this.shield = MAX_SHIELD;
    this.hull = MAX_HULL;
    this.streak = 0;
    this.lastTickMs = null;
    this.activeReasons = [];
    this.triggerReasons = [];
    this.lookingAway = false;
    this.lookingAwayWithoutShoulders = false;
    this.state = this.baseline ? "GOOD" : "UNCALIBRATED";
    this.#clearTimersAndRolling();
    this.#clearMotionAndPauses();
    return this.getSnapshot();
  }

  startCalibration(nowMs) {
    // No recalibration during an active game.
    if (this.baseline !== null || this.state === "MISSION_FAILED") {
      return false;
    }

    this.state = "CALIBRATING";
    this.calibrationStartMs = nowMs;
    this.calibrationSamples = [];
    this.calibrationError = null;
    this.calibrationElapsedMs = 0;
    this.calibrationRejectionCounts = this.#emptyCalibrationRejections();
    this.activeReasons = [];
    this.triggerReasons = [];
    this.lookingAway = false;
    this.lookingAwayWithoutShoulders = false;
    this.#clearTimersAndRolling();
    this.#clearMotionAndPauses();
    return true;
  }

  #pruneRolling(nowMs) {
    while (
      this.rollingSamples.length > 0 &&
      nowMs - this.rollingSamples[0].t > ROLLING_WINDOW_MS
    ) {
      this.rollingSamples.shift();
    }
  }

  #computeRollingMetrics() {
    if (this.rollingSamples.length === 0) {
      return null;
    }

    const rollE = median(this.rollingSamples.map((s) => s.E));
    const noseYVals = this.rollingSamples
      .map((s) => s.noseYNorm)
      .filter((v) => v !== null && v !== undefined);
    const rollNoseY = noseYVals.length > 0 ? median(noseYVals) : null;
    const shoulderSamples = this.rollingSamples.filter((s) => s.hasShoulders);
    const hasShoulders =
      shoulderSamples.length > 0 &&
      shoulderSamples.length * 2 >= this.rollingSamples.length;

    if (!hasShoulders) {
      return {
        hasShoulders: false,
        H: null,
        T: null,
        W: null,
        E: rollE,
        F: null,
        noseYNorm: rollNoseY,
        shoulderMidYNorm: null,
        count: this.rollingSamples.length,
      };
    }

    const hVals = shoulderSamples.map((s) => s.H).filter((v) => v !== null);
    const tVals = shoulderSamples.map((s) => s.T).filter((v) => v !== null);
    const wVals = shoulderSamples.map((s) => s.W).filter((v) => v !== null);
    const fVals = shoulderSamples.map((s) => s.F).filter((v) => v !== null);
    const shoulderYVals = shoulderSamples
      .map((s) => s.shoulderMidYNorm)
      .filter((v) => v !== null && v !== undefined);

    return {
      hasShoulders: true,
      H: hVals.length > 0 ? median(hVals) : null,
      T: tVals.length > 0 ? median(tVals) : null,
      W: wVals.length > 0 ? median(wVals) : null,
      E: rollE,
      F: fVals.length > 0 ? median(fVals) : null,
      noseYNorm: rollNoseY,
      shoulderMidYNorm:
        shoulderYVals.length > 0 ? median(shoulderYVals) : null,
      count: this.rollingSamples.length,
    };
  }

  #emptyCalibrationRejections() {
    return {
      shouldersHidden: 0,
      earsHidden: 0,
      headTurned: 0,
      shouldersTilted: 0,
      noPose: 0,
    };
  }

  #getTopCalibrationRejection() {
    const entries = [
      ["shoulders hidden", this.calibrationRejectionCounts.shouldersHidden],
      ["ears hidden", this.calibrationRejectionCounts.earsHidden],
      ["head turned", this.calibrationRejectionCounts.headTurned],
      ["shoulders tilted", this.calibrationRejectionCounts.shouldersTilted],
      ["no pose detected", this.calibrationRejectionCounts.noPose],
    ];
    let topReason = null;
    let topCount = 0;
    for (const [label, count] of entries) {
      if (count > topCount) {
        topReason = label;
        topCount = count;
      }
    }
    return { topReason, topCount };
  }

  #classifyCalibrationFrame(landmarks, evaluation) {
    if (!landmarks) {
      return { valid: false, reasonKey: "noPose" };
    }

    const lmNose = landmarks[LANDMARK_INDEX.NOSE];
    const lmEarL = landmarks[LANDMARK_INDEX.LEFT_EAR];
    const lmEarR = landmarks[LANDMARK_INDEX.RIGHT_EAR];

    if (
      !isLandmarkVisibleInFrame(lmEarL) ||
      !isLandmarkVisibleInFrame(lmEarR) ||
      evaluation.noSignalReason === "Invalid ear geometry"
    ) {
      return { valid: false, reasonKey: "earsHidden" };
    }

    if (!isLandmarkVisibleInFrame(lmNose) || evaluation.lookingAway) {
      return { valid: false, reasonKey: "headTurned" };
    }

    if (!evaluation.hasShoulders) {
      return { valid: false, reasonKey: "shouldersHidden" };
    }

    if (Math.abs(evaluation.metrics.T) > CALIBRATION_MAX_T_DEG) {
      return { valid: false, reasonKey: "shouldersTilted" };
    }

    return { valid: true, reasonKey: null };
  }

  #finishCalibration() {
    const count = this.calibrationSamples.length;
    const { topReason } = this.#getTopCalibrationRejection();
    if (count < CALIBRATION_MIN_FRAMES) {
      const elapsedSec = (this.calibrationElapsedMs / 1000).toFixed(1);
      this.calibrationError = `Calibration failed after ${elapsedSec}s: collected ${count}/${CALIBRATION_MIN_FRAMES} valid frames (need at least ${CALIBRATION_MIN_FRAMES} within ${(CALIBRATION_TIMEOUT_MS / 1000).toFixed(0)}s).`;
      this.state = "UNCALIBRATED";
      return;
    }

    const hs = this.calibrationSamples.map((s) => s.H);
    const ts = this.calibrationSamples.map((s) => s.T);
    const ws = this.calibrationSamples.map((s) => s.W);
    const es = this.calibrationSamples.map((s) => s.E);
    const fs = this.calibrationSamples.map((s) => s.F);
    const shoulderYs = this.calibrationSamples.map((s) => s.shoulderMidYNorm);

    const medH = median(hs);
    const hStd = stdDev(hs);
    const hStdRatio = medH > 0 ? hStd / medH : Infinity;

    if (hStdRatio >= CALIBRATION_MAX_H_STD_RATIO) {
      this.calibrationError = `Calibration failed: H std dev was ${(hStdRatio * 100).toFixed(1)}% of median (must be < 5%). Sit still and retry.`;
      this.state = "UNCALIBRATED";
      return;
    }

    this.baseline = {
      H: medH,
      T: median(ts),
      W: median(ws),
      E: median(es),
      F: median(fs),
      shoulderMidYNorm: median(shoulderYs),
      frameCount: count,
      hStdRatio,
    };
    this.calibrationError = null;
    this.shield = MAX_SHIELD;
    this.hull = MAX_HULL;
    this.streak = 0;
    this.state = "GOOD";
    this.activeReasons = [];
    this.triggerReasons = [];
    this.lookingAway = false;
    this.lookingAwayWithoutShoulders = false;
    this.#clearTimersAndRolling();
    this.#clearMotionAndPauses();
  }

  applyDrinkBonus() {
    if (this.state !== "GOOD" && this.state !== "BAD") {
      return this.getSnapshot();
    }
    this.shield = MAX_SHIELD;
    this.streak += 1;
    if (this.streak > this.bestStreak) {
      this.bestStreak = this.streak;
      this.#saveBestStreak();
    }
    return this.getSnapshot();
  }

  #updateMotionPause(evaluation, frameWidth, nowMs) {
    while (
      this.motionHistory.length > 0 &&
      nowMs - this.motionHistory[0].t > MOVING_WINDOW_MS
    ) {
      this.motionHistory.shift();
    }

    const curWidth = evaluation.metrics?.shoulderWidthPx;
    const baseWidth = this.baseline ? this.baseline.W * frameWidth : null;
    const refWidth =
      curWidth && baseWidth
        ? Math.max(curWidth, baseWidth)
        : (curWidth ?? baseWidth);

    let isMovingNow = false;
    if (refWidth && refWidth > 0) {
      let maxDisp = 0;
      for (const prev of this.motionHistory) {
        if (evaluation.nosePx && prev.nosePx) {
          maxDisp = Math.max(
            maxDisp,
            Math.hypot(
              evaluation.nosePx.x - prev.nosePx.x,
              evaluation.nosePx.y - prev.nosePx.y,
            ),
          );
        }
        if (evaluation.shoulderMidPx && prev.shoulderMidPx) {
          maxDisp = Math.max(
            maxDisp,
            Math.hypot(
              evaluation.shoulderMidPx.x - prev.shoulderMidPx.x,
              evaluation.shoulderMidPx.y - prev.shoulderMidPx.y,
            ),
          );
        }
      }
      if (maxDisp > MOVING_THRESHOLD_SHOULDERS * refWidth) {
        isMovingNow = true;
      }
    }

    this.motionHistory.push({
      t: nowMs,
      nosePx: evaluation.nosePx,
      shoulderMidPx: evaluation.shoulderMidPx,
    });

    if (isMovingNow) {
      this.movingActive = true;
      this.stillSinceMs = null;
    } else if (this.movingActive) {
      if (this.stillSinceMs === null) {
        this.stillSinceMs = nowMs;
      }
      if (nowMs - this.stillSinceMs >= MOVING_STILL_RESET_MS) {
        this.movingActive = false;
        this.stillSinceMs = null;
      }
    }

    return this.movingActive;
  }

  #applyElapsedTelemetry(dtMs, { pauseDamage = false, noHullRestore = false } = {}) {
    if (dtMs <= 0) {
      return;
    }
    const dtSec = dtMs / 1000;

    if (this.state === "BAD") {
      if (pauseDamage) {
        return;
      }
      const drain = BAD_DRAIN_PER_SEC * dtSec;
      const shieldDrain = Math.min(this.shield, drain);
      this.shield -= shieldDrain;
      const hullDrain = drain - shieldDrain;
      this.hull = Math.max(0, this.hull - hullDrain);

      if (this.hull <= 0) {
        this.hull = 0;
        this.state = "MISSION_FAILED";
      }
    } else if (this.state === "GOOD" && !noHullRestore) {
      this.hull = Math.min(
        MAX_HULL,
        this.hull + GOOD_HULL_RESTORE_PER_SEC * dtSec,
      );
    }
  }

  #getStatusText(pauseActive) {
    if (this.state === "MISSION_FAILED") {
      return "Mission Failed";
    }
    if (this.state === "UNCALIBRATED") {
      return "Standby (Uncalibrated)";
    }
    if (this.state === "CALIBRATING") {
      return "Calibrating…";
    }
    if (this.signal === "NO SIGNAL") {
      return "Frozen (NO SIGNAL)";
    }
    if (this.settling) {
      return "Settling…";
    }
    if (pauseActive) {
      return `Paused (${this.pauseReason || "Active"})`;
    }
    if (this.lookingAway) {
      return this.state === "BAD" ? "Looking away (Draining)" : "Looking away";
    }
    if (this.straightenUp) {
      return "Straighten up";
    }
    if (this.state === "BAD") {
      return "Slouching (Draining)";
    }
    if (this.hull < MAX_HULL) {
      return "Upright (Restoring Hull)";
    }
    return "Upright";
  }

  update(landmarks, frameWidth, frameHeight, nowMs, options = {}) {
    if (this.state === "MISSION_FAILED") {
      return {
        ...this.getSnapshot(),
        enteredBad: false,
      };
    }

    const drinkPause = Boolean(options?.pausePostureDamage);
    const dtMs =
      this.lastTickMs === null
        ? 0
        : Math.min(MAX_DT_MS, Math.max(0, nowMs - this.lastTickMs));
    this.lastTickMs = nowMs;

    const evalBaseline = this.state === "CALIBRATING" ? null : this.baseline;
    const evaluation = evaluateFrame(
      landmarks,
      frameWidth,
      frameHeight,
      evalBaseline,
    );
    this.rawMetrics = evaluation.metrics;

    if (this.state === "CALIBRATING") {
      this.calibrationElapsedMs = Math.max(0, nowMs - this.calibrationStartMs);
      const check = this.#classifyCalibrationFrame(landmarks, evaluation);

      if (evaluation.status === "OK") {
        this.signal = "OK";
        this.noSignalReason = null;
      } else {
        this.signal = "NO SIGNAL";
        this.noSignalReason = evaluation.noSignalReason;
      }

      if (check.valid) {
        this.calibrationSamples.push(evaluation.metrics);
      } else if (check.reasonKey) {
        this.calibrationRejectionCounts[check.reasonKey] += 1;
      }

      const reachedMinRequirements =
        this.calibrationElapsedMs >= CALIBRATION_DURATION_MS &&
        this.calibrationSamples.length >= CALIBRATION_MIN_FRAMES;
      const reachedTimeout = this.calibrationElapsedMs >= CALIBRATION_TIMEOUT_MS;

      if (reachedMinRequirements || reachedTimeout) {
        this.#finishCalibration();
      }
      return {
        ...this.getSnapshot(),
        enteredBad: false,
      };
    }

    if (evaluation.status === "NO_SIGNAL") {
      this.signal = "NO SIGNAL";
      this.noSignalReason = evaluation.noSignalReason;
      this.lookingAway = false;
      this.lookingAwayWithoutShoulders = false;

      if (this.noSignalSinceMs === null) {
        this.noSignalSinceMs = nowMs;
      }

      const outageMs = nowMs - this.noSignalSinceMs;
      if (outageMs <= NO_SIGNAL_CLEAR_MS) {
        // Under 1 s: keep timers frozen at their accumulated hold progress.
        if (this.badConditionSinceMs !== null) {
          this.badConditionSinceMs = nowMs - this.badHoldMs;
        }
        if (this.goodConditionSinceMs !== null) {
          this.goodConditionSinceMs = nowMs - this.goodHoldMs;
        }
      } else {
        // Longer than 1 s: clear timers and median buffer, arm 2 s settle on return.
        this.#clearTimersAndRolling();
        this.motionHistory = [];
        this.movingActive = false;
        this.stillSinceMs = null;
        this.needsSettleAfterNoSignal = true;
      }

      return {
        ...this.getSnapshot(),
        enteredBad: false,
      };
    }

    // Signal returned OK
    this.noSignalSinceMs = null;
    if (this.needsSettleAfterNoSignal) {
      this.needsSettleAfterNoSignal = false;
      this.settleUntilMs = nowMs + SETTLE_DURATION_MS;
    }

    this.signal = "OK";
    this.noSignalReason = null;
    this.lookingAway = evaluation.lookingAway;
    this.lookingAwayWithoutShoulders =
      evaluation.lookingAway && !evaluation.hasShoulders;

    this.rollingSamples.push({
      t: nowMs,
      hasShoulders: evaluation.hasShoulders,
      ...evaluation.metrics,
    });
    this.#pruneRolling(nowMs);
    this.rollingMetrics = this.#computeRollingMetrics();

    if (!this.baseline || !this.rollingMetrics) {
      return {
        ...this.getSnapshot(),
        enteredBad: false,
      };
    }

    this.settling =
      this.settleUntilMs !== null && nowMs < this.settleUntilMs;
    if (!this.settling) {
      this.settleUntilMs = null;
    }

    const movingPause = this.#updateMotionPause(evaluation, frameWidth, nowMs);
    const stretchState = this.stretchLimiter.update(evaluation.isStretching, nowMs);
    this.stretchPaused = stretchState.paused;

    const effectiveShoulderYNorm =
      this.rollingMetrics.shoulderMidYNorm !== null &&
      this.rollingMetrics.shoulderMidYNorm !== undefined
        ? Math.max(
            this.baseline.shoulderMidYNorm,
            this.rollingMetrics.shoulderMidYNorm,
          )
        : this.baseline.shoulderMidYNorm;

    const isBendingNow =
      (this.rollingMetrics.H !== null &&
        this.rollingMetrics.H !== undefined &&
        this.rollingMetrics.H < BEND_H_MIN_RATIO * this.baseline.H) ||
      (this.rollingMetrics.noseYNorm !== null &&
        this.rollingMetrics.noseYNorm !== undefined &&
        this.rollingMetrics.noseYNorm > effectiveShoulderYNorm);

    const bendState = this.bendLimiter.update(isBendingNow, nowMs);
    this.bendPaused = bendState.paused;
    this.bendLocked = Boolean(isBendingNow && bendState.locked);
    this.drinkPaused = drinkPause;

    let pauseReason = null;
    if (this.settling) pauseReason = "Settling";
    else if (this.drinkPaused) pauseReason = "Drinking";
    else if (movingPause) pauseReason = "Moving";
    else if (this.stretchPaused) pauseReason = "Stretching";
    else if (this.bendPaused) pauseReason = "Bending";

    this.pauseReason = pauseReason;
    const isPaused = pauseReason !== null || this.lookingAwayWithoutShoulders;

    const badReasons = getBadPostureReasons(this.rollingMetrics, this.baseline, {
      lookingAway: this.lookingAway,
    });
    if (this.bendLocked) {
      badReasons.push("Bending (> 8s limit)");
    }
    this.activeReasons = badReasons;

    const badHoldLimitMs = this.getBadHoldLimitMs();
    let enteredBad = false;

    if (isPaused) {
      // Freeze bad/good hold timers while paused (neither gain nor lose hold progress).
      if (this.badConditionSinceMs !== null) {
        this.badConditionSinceMs = nowMs - this.badHoldMs;
      }
      if (this.goodConditionSinceMs !== null) {
        this.goodConditionSinceMs = nowMs - this.goodHoldMs;
      }
      this.straightenUp = false;
    } else if (this.state === "GOOD") {
      if (badReasons.length > 0) {
        if (this.badConditionSinceMs === null) {
          this.badConditionSinceMs = nowMs;
        }
        this.badHoldMs = nowMs - this.badConditionSinceMs;
        this.straightenUp =
          this.badHoldMs >= badHoldLimitMs * 0.5 &&
          this.badHoldMs < badHoldLimitMs;

        if (this.badHoldMs >= badHoldLimitMs) {
          this.state = "BAD";
          enteredBad = true;
          this.straightenUp = false;
          this.triggerReasons = [...badReasons];
          this.goodConditionSinceMs = null;
          this.goodHoldMs = 0;
        }
      } else {
        this.badConditionSinceMs = null;
        this.badHoldMs = 0;
        this.straightenUp = false;
      }
    } else if (this.state === "BAD") {
      this.straightenUp = false;
      if (badReasons.length > 0) {
        this.triggerReasons = [...badReasons];
      }

      if (
        isRecoveredToGood(this.rollingMetrics, this.baseline, {
          lookingAway: this.lookingAway,
        })
      ) {
        if (this.goodConditionSinceMs === null) {
          this.goodConditionSinceMs = nowMs;
        }
        this.goodHoldMs = nowMs - this.goodConditionSinceMs;
        if (this.goodHoldMs >= GOOD_RECOVERY_HOLD_MS) {
          this.state = "GOOD";
          this.triggerReasons = [];
          this.badConditionSinceMs = null;
          this.goodConditionSinceMs = null;
          this.badHoldMs = 0;
          this.goodHoldMs = 0;
        }
      } else {
        this.goodConditionSinceMs = null;
        this.goodHoldMs = 0;
      }
    }

    this.#applyElapsedTelemetry(dtMs, {
      pauseDamage: isPaused,
      noHullRestore: this.lookingAway || isPaused,
    });

    return {
      ...this.getSnapshot(),
      enteredBad,
    };
  }

  getSnapshot() {
    const frozen =
      this.state === "UNCALIBRATED" ||
      this.state === "CALIBRATING" ||
      this.state === "MISSION_FAILED" ||
      this.signal === "NO SIGNAL";
    const pauseActive =
      !frozen &&
      (this.pauseReason !== null || this.lookingAwayWithoutShoulders);

    return {
      mode: this.mode,
      badHoldLimitMs: this.getBadHoldLimitMs(),
      state: this.state,
      signal: this.signal,
      status: this.#getStatusText(pauseActive),
      frozen,
      damagePaused: pauseActive,
      pauseReason: this.pauseReason,
      settling: this.settling,
      lookingAway: this.lookingAway,
      straightenUp: this.straightenUp,
      shield: this.shield,
      hull: this.hull,
      streak: this.streak,
      bestStreak: this.bestStreak,
      noSignalReason: this.noSignalReason,
      rawMetrics: this.rawMetrics,
      rollingMetrics: this.rollingMetrics,
      baseline: this.baseline,
      calibration: {
        elapsedMs: this.calibrationElapsedMs,
        minDurationMs: CALIBRATION_DURATION_MS,
        timeoutMs: CALIBRATION_TIMEOUT_MS,
        frameCount: this.calibrationSamples.length,
        minFrames: CALIBRATION_MIN_FRAMES,
        rejectedFrames:
          this.calibrationRejectionCounts.shouldersHidden +
          this.calibrationRejectionCounts.earsHidden +
          this.calibrationRejectionCounts.headTurned +
          this.calibrationRejectionCounts.shouldersTilted +
          this.calibrationRejectionCounts.noPose,
        rejectionCounts: { ...this.calibrationRejectionCounts },
        topRejectionReason: this.#getTopCalibrationRejection().topReason,
        topRejectionCount: this.#getTopCalibrationRejection().topCount,
        error: this.calibrationError,
      },
      badHoldMs: this.badHoldMs,
      goodHoldMs: this.goodHoldMs,
      activeReasons: this.activeReasons,
      triggerReasons: this.triggerReasons,
    };
  }
}
