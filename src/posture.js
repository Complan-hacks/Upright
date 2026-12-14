export const LANDMARK_INDEX = {
  NOSE: 0,
  LEFT_EAR: 7,
  RIGHT_EAR: 8,
  LEFT_SHOULDER: 11,
  RIGHT_SHOULDER: 12,
};

export const MIN_VISIBILITY = 0.6;
export const MAX_NOSE_OFFSET_RATIO = 0.25;

export const CALIBRATION_DURATION_MS = 3000;
export const CALIBRATION_MIN_FRAMES = 30;
export const CALIBRATION_MAX_T_DEG = 5;
export const CALIBRATION_MAX_H_STD_RATIO = 0.05;

export const ROLLING_WINDOW_MS = 1000;
export const BAD_POSTURE_HOLD_MS = 3000;
export const GOOD_RECOVERY_HOLD_MS = 1000;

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

export function evaluateFrame(landmarks, frameWidth, frameHeight, baseline) {
  if (!landmarks || !frameWidth || !frameHeight) {
    return {
      status: "NO_SIGNAL",
      noSignalReason: "No pose detected",
      hasShoulders: false,
      isForward: false,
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
      isForward: false,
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
      isForward: false,
      metrics: null,
    };
  }

  const noseOffsetRatio = Math.abs(nose.x - earMid.x) / earDist;
  const E = earDist / frameWidth;

  // (a) Nose more than 25% off ear midpoint -> NO SIGNAL
  if (noseOffsetRatio > MAX_NOSE_OFFSET_RATIO) {
    return {
      status: "NO_SIGNAL",
      noSignalReason: "Head turned (nose > 25% of ear distance)",
      hasShoulders: false,
      isForward: false,
      metrics: {
        H: null,
        T: null,
        W: null,
        E,
        F: null,
        earDistPx: earDist,
        shoulderWidthPx: null,
        noseOffsetRatio,
      },
    };
  }

  // (b) Shoulders not visible -> BAD if E > 115% of baseline, else NO SIGNAL
  const shouldersVisible =
    isLandmarkVisibleInFrame(lmShoulderL) &&
    isLandmarkVisibleInFrame(lmShoulderR);

  if (!shouldersVisible) {
    if (baseline && E > BAD_THRESHOLDS.E_MAX_RATIO * baseline.E) {
      return {
        status: "OK",
        noSignalReason: null,
        hasShoulders: false,
        isForward: true,
        metrics: {
          H: null,
          T: null,
          W: null,
          E,
          F: null,
          earDistPx: earDist,
          shoulderWidthPx: null,
          noseOffsetRatio,
        },
      };
    }
    return {
      status: "NO_SIGNAL",
      noSignalReason: "Shoulders not visible",
      hasShoulders: false,
      isForward: true,
      metrics: {
        H: null,
        T: null,
        W: null,
        E,
        F: null,
        earDistPx: earDist,
        shoulderWidthPx: null,
        noseOffsetRatio,
      },
    };
  }

  const shoulderL = toPixelPoint(lmShoulderL, frameWidth, frameHeight);
  const shoulderR = toPixelPoint(lmShoulderR, frameWidth, frameHeight);
  const shoulderMid = {
    x: (shoulderL.x + shoulderR.x) / 2,
    y: (shoulderL.y + shoulderR.y) / 2,
  };
  const shoulderWidth = Math.hypot(
    shoulderR.x - shoulderL.x,
    shoulderR.y - shoulderL.y,
  );

  if (shoulderWidth <= 1e-6) {
    return {
      status: "NO_SIGNAL",
      noSignalReason: "Invalid shoulder geometry",
      hasShoulders: false,
      isForward: true,
      metrics: null,
    };
  }

  const H = (shoulderMid.y - earMid.y) / shoulderWidth;
  const T = computeShoulderAngleDeg(shoulderL, shoulderR);
  const W = shoulderWidth / frameWidth;
  const F = earDist / shoulderWidth;

  return {
    status: "OK",
    noSignalReason: null,
    hasShoulders: true,
    isForward: true,
    metrics: {
      H,
      T,
      W,
      E,
      F,
      earDistPx: earDist,
      shoulderWidthPx: shoulderWidth,
      noseOffsetRatio,
    },
  };
}

export function getBadPostureReasons(rolling, baseline) {
  const reasons = [];

  if (!rolling.hasShoulders) {
    if (rolling.E > BAD_THRESHOLDS.E_MAX_RATIO * baseline.E) {
      const pct = (rolling.E / baseline.E) * 100;
      reasons.push(`Shoulders missing & E above 115% (${pct.toFixed(1)}%)`);
    }
    return reasons;
  }

  if (rolling.H < BAD_THRESHOLDS.H_MIN_RATIO * baseline.H) {
    const pct = (rolling.H / baseline.H) * 100;
    reasons.push(`H below 85% (${pct.toFixed(1)}%)`);
  }
  const tDiff = Math.abs(rolling.T - baseline.T);
  if (tDiff > BAD_THRESHOLDS.T_MAX_DIFF_DEG) {
    reasons.push(`T differs > 8° (${tDiff.toFixed(1)}°)`);
  }
  if (rolling.W > BAD_THRESHOLDS.W_MAX_RATIO * baseline.W) {
    const pct = (rolling.W / baseline.W) * 100;
    reasons.push(`W above 115% (${pct.toFixed(1)}%)`);
  } else if (rolling.W < BAD_THRESHOLDS.W_MIN_RATIO * baseline.W) {
    const pct = (rolling.W / baseline.W) * 100;
    reasons.push(`W below 80% (${pct.toFixed(1)}%)`);
  }
  if (rolling.F > BAD_THRESHOLDS.F_MAX_RATIO * baseline.F) {
    const pct = (rolling.F / baseline.F) * 100;
    reasons.push(`F above 112% (${pct.toFixed(1)}%)`);
  }

  return reasons;
}

export function isRecoveredToGood(rolling, baseline) {
  if (!rolling.hasShoulders) {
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
  constructor(storage = getDefaultStorage()) {
    this.storage = storage;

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

    this.badConditionSinceMs = null;
    this.goodConditionSinceMs = null;
    this.badHoldMs = 0;
    this.goodHoldMs = 0;
    this.activeReasons = [];
    this.triggerReasons = [];
    this.lastPausePostureDamage = false;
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

  pauseForHiddenTab() {
    this.lastTickMs = null;
    this.badConditionSinceMs = null;
    this.goodConditionSinceMs = null;
    this.badHoldMs = 0;
    this.goodHoldMs = 0;
    this.rollingSamples = [];
    this.rollingMetrics = null;
  }

  restart() {
    this.state = "UNCALIBRATED";
    this.baseline = null;
    this.shield = MAX_SHIELD;
    this.hull = MAX_HULL;
    this.streak = 0;
    this.lastTickMs = null;
    this.rollingSamples = [];
    this.rollingMetrics = null;
    this.calibrationStartMs = null;
    this.calibrationSamples = [];
    this.calibrationElapsedMs = 0;
    this.calibrationError = null;
    this.badConditionSinceMs = null;
    this.goodConditionSinceMs = null;
    this.badHoldMs = 0;
    this.goodHoldMs = 0;
    this.activeReasons = [];
    this.triggerReasons = [];
    this.lastPausePostureDamage = false;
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
    this.rollingSamples = [];
    this.rollingMetrics = null;
    this.badConditionSinceMs = null;
    this.goodConditionSinceMs = null;
    this.badHoldMs = 0;
    this.goodHoldMs = 0;
    this.activeReasons = [];
    this.triggerReasons = [];
    this.lastPausePostureDamage = false;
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
        count: this.rollingSamples.length,
      };
    }

    return {
      hasShoulders: true,
      H: median(shoulderSamples.map((s) => s.H)),
      T: median(shoulderSamples.map((s) => s.T)),
      W: median(shoulderSamples.map((s) => s.W)),
      E: rollE,
      F: median(shoulderSamples.map((s) => s.F)),
      count: this.rollingSamples.length,
    };
  }

  #finishCalibration() {
    const count = this.calibrationSamples.length;
    if (count < CALIBRATION_MIN_FRAMES) {
      this.calibrationError = `Calibration failed: collected ${count} valid frames (need at least ${CALIBRATION_MIN_FRAMES}). Sit upright with |T| < 5° and retry.`;
      this.state = "UNCALIBRATED";
      return;
    }

    const hs = this.calibrationSamples.map((s) => s.H);
    const ts = this.calibrationSamples.map((s) => s.T);
    const ws = this.calibrationSamples.map((s) => s.W);
    const es = this.calibrationSamples.map((s) => s.E);
    const fs = this.calibrationSamples.map((s) => s.F);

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
      frameCount: count,
      hStdRatio,
    };
    this.calibrationError = null;
    this.shield = MAX_SHIELD;
    this.hull = MAX_HULL;
    this.streak = 0;
    this.state = "GOOD";
    this.rollingSamples = [];
    this.rollingMetrics = null;
    this.badConditionSinceMs = null;
    this.goodConditionSinceMs = null;
    this.badHoldMs = 0;
    this.goodHoldMs = 0;
    this.activeReasons = [];
    this.triggerReasons = [];
    this.lastPausePostureDamage = false;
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

  #applyElapsedTelemetry(dtMs, pausePostureDamage = false) {
    if (dtMs <= 0) {
      return;
    }
    const dtSec = dtMs / 1000;

    if (this.state === "BAD") {
      if (pausePostureDamage) {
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
    } else if (this.state === "GOOD") {
      this.hull = Math.min(
        MAX_HULL,
        this.hull + GOOD_HULL_RESTORE_PER_SEC * dtSec,
      );
    }
  }

  #getStatusText(pausePostureDamage = false) {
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
    if (pausePostureDamage) {
      return "Damage Paused";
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

    const pausePostureDamage = Boolean(options?.pausePostureDamage);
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
      const validCalibrationFrame =
        evaluation.status === "OK" &&
        evaluation.hasShoulders &&
        Math.abs(evaluation.metrics.T) < CALIBRATION_MAX_T_DEG;

      if (evaluation.status === "OK") {
        this.signal = "OK";
        this.noSignalReason = null;
        if (validCalibrationFrame) {
          this.calibrationSamples.push(evaluation.metrics);
        }
      } else {
        this.signal = "NO SIGNAL";
        this.noSignalReason = evaluation.noSignalReason;
      }

      if (this.calibrationElapsedMs >= CALIBRATION_DURATION_MS) {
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
      // NO SIGNAL clears timers and the median buffer, and freezes shield/hull.
      this.rollingSamples = [];
      this.rollingMetrics = null;
      this.badConditionSinceMs = null;
      this.goodConditionSinceMs = null;
      this.badHoldMs = 0;
      this.goodHoldMs = 0;
      this.lastPausePostureDamage = false;
      return {
        ...this.getSnapshot(),
        enteredBad: false,
      };
    }

    this.signal = "OK";
    this.noSignalReason = null;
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

    this.lastPausePostureDamage = pausePostureDamage;
    const badReasons = getBadPostureReasons(this.rollingMetrics, this.baseline);
    this.activeReasons = badReasons;

    let enteredBad = false;

    if (this.state === "GOOD") {
      if (pausePostureDamage) {
        this.badConditionSinceMs = null;
        this.badHoldMs = 0;
      } else if (badReasons.length > 0) {
        if (this.badConditionSinceMs === null) {
          this.badConditionSinceMs = nowMs;
        }
        this.badHoldMs = nowMs - this.badConditionSinceMs;
        if (this.badHoldMs >= BAD_POSTURE_HOLD_MS) {
          this.state = "BAD";
          enteredBad = true;
          this.triggerReasons = [...badReasons];
          this.goodConditionSinceMs = null;
          this.goodHoldMs = 0;
        }
      } else {
        this.badConditionSinceMs = null;
        this.badHoldMs = 0;
      }
    } else if (this.state === "BAD") {
      if (badReasons.length > 0) {
        this.triggerReasons = [...badReasons];
      }

      if (isRecoveredToGood(this.rollingMetrics, this.baseline)) {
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

    this.#applyElapsedTelemetry(dtMs, pausePostureDamage);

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
    const damagePaused = Boolean(this.lastPausePostureDamage) && !frozen;

    return {
      state: this.state,
      signal: this.signal,
      status: this.#getStatusText(damagePaused),
      frozen,
      damagePaused,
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
        frameCount: this.calibrationSamples.length,
        error: this.calibrationError,
      },
      badHoldMs: this.badHoldMs,
      goodHoldMs: this.goodHoldMs,
      activeReasons: this.activeReasons,
      triggerReasons: this.triggerReasons,
    };
  }
}
