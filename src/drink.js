export const ALLOWED_DRINK_CATEGORIES = new Set(["bottle", "cup"]);
export const MIN_OBJECT_SCORE = 0.4;
// Tuned from ~200ms to 60ms (~15 Hz) because EfficientDet-Lite0 misses tilted/horizontal
// translucent bottles during drinking and only scores >= 0.4 for ~267ms while lowering vertically.
export const OBJECT_DETECT_INTERVAL_MS = 60;
export const FACE_CACHE_MAX_MS = 2000;
export const DRINK_WINDOW_SIZE = 6;
export const DRINK_MIN_NEAR_HITS = 4;
export const INITIAL_READY_NO_NEAR_MS = 1000;
export const NEXT_DRINK_NO_NEAR_MS = 2000;
export const DRINK_COOLDOWN_MS = 30000;
export const MAX_PAUSE_DAMAGE_MS = 10000;

export const FACE_LANDMARK_INDEX = {
  NOSE_BRIDGE: 1,
  UPPER_LIP: 13,
  LOWER_LIP: 14,
  LEFT_CHEEK: 234,
  RIGHT_CHEEK: 454,
};

export function extractMouthAndFaceWidthPx(
  faceLandmarks,
  frameWidth,
  frameHeight,
) {
  if (!faceLandmarks || !frameWidth || !frameHeight) {
    return null;
  }

  const upperLip = faceLandmarks[FACE_LANDMARK_INDEX.UPPER_LIP];
  const lowerLip = faceLandmarks[FACE_LANDMARK_INDEX.LOWER_LIP];
  const leftCheek = faceLandmarks[FACE_LANDMARK_INDEX.LEFT_CHEEK];
  const rightCheek = faceLandmarks[FACE_LANDMARK_INDEX.RIGHT_CHEEK];
  if (!upperLip || !lowerLip || !leftCheek || !rightCheek) {
    return null;
  }

  const upperPx = {
    x: upperLip.x * frameWidth,
    y: upperLip.y * frameHeight,
  };
  const lowerPx = {
    x: lowerLip.x * frameWidth,
    y: lowerLip.y * frameHeight,
  };
  const mouthPx = {
    x: (upperPx.x + lowerPx.x) / 2,
    y: (upperPx.y + lowerPx.y) / 2,
  };

  const leftCheekPx = {
    x: leftCheek.x * frameWidth,
    y: leftCheek.y * frameHeight,
  };
  const rightCheekPx = {
    x: rightCheek.x * frameWidth,
    y: rightCheek.y * frameHeight,
  };
  const faceWidthPx = Math.hypot(
    rightCheekPx.x - leftCheekPx.x,
    rightCheekPx.y - leftCheekPx.y,
  );

  if (!Number.isFinite(faceWidthPx) || faceWidthPx <= 1e-6) {
    return null;
  }

  let isForward = true;
  const nose = faceLandmarks[FACE_LANDMARK_INDEX.NOSE_BRIDGE];
  if (nose) {
    const cheekMidX = (leftCheekPx.x + rightCheekPx.x) / 2;
    const noseX = nose.x * frameWidth;
    isForward = Math.abs(noseX - cheekMidX) / faceWidthPx <= 0.25;
  }

  return {
    mouthPx,
    upperLipPx: upperPx,
    lowerLipPx: lowerPx,
    faceWidthPx,
    isForward,
  };
}

export function selectLargestFace(faceLandmarksList, frameWidth, frameHeight) {
  if (!Array.isArray(faceLandmarksList) || faceLandmarksList.length === 0) {
    return undefined;
  }
  if (faceLandmarksList.length === 1) {
    return faceLandmarksList[0];
  }

  let bestFace = faceLandmarksList[0];
  let bestWidth = -1;

  for (const face of faceLandmarksList) {
    const extracted = extractMouthAndFaceWidthPx(face, frameWidth, frameHeight);
    const width = extracted ? extracted.faceWidthPx : 0;
    if (width > bestWidth) {
      bestWidth = width;
      bestFace = face;
    }
  }

  return bestFace;
}

export function boxToPointDistancePx(box, point) {
  const minX = box.originX;
  const maxX = box.originX + box.width;
  const minY = box.originY;
  const maxY = box.originY + box.height;

  const clampedX = Math.max(minX, Math.min(point.x, maxX));
  const clampedY = Math.max(minY, Math.min(point.y, maxY));
  return Math.hypot(point.x - clampedX, point.y - clampedY);
}

export function filterDrinkDetections(detections) {
  if (!Array.isArray(detections)) {
    return [];
  }
  const results = [];
  for (const det of detections) {
    const box = det?.boundingBox;
    if (!box || box.width <= 0 || box.height <= 0) {
      continue;
    }
    const matchingCategory = det.categories?.find((c) => {
      const name = c?.categoryName?.toLowerCase();
      return (
        name &&
        ALLOWED_DRINK_CATEGORIES.has(name) &&
        typeof c.score === "number" &&
        c.score >= MIN_OBJECT_SCORE
      );
    });
    if (!matchingCategory) {
      continue;
    }
    results.push({
      categoryName: matchingCategory.categoryName.toLowerCase(),
      score: matchingCategory.score,
      boundingBox: box,
    });
  }
  return results;
}

export class DrinkDetector {
  constructor() {
    this.lastMouthPx = null;
    this.lastFaceWidthPx = null;
    this.lastFaceSeenMs = null;
    this.faceSource = "hidden"; // live | cached | hidden
    this.isFaceForward = false;

    this.recentNearHistory = [];
    this.objectNearMouth = false;

    // Readiness gating: 1s initial no-near, then 30s + 2s no-near between drinks
    this.ready = false;
    this.noNearSinceMs = null;
    this.requiredNoNearMs = INITIAL_READY_NO_NEAR_MS;
    this.movedAwayDone = false;
    this.lastDrinkMs = null;
    this.drinkCount = 0;

    // Damage pause: max 10s while near, locked until 2 continuous seconds with nothing near
    this.pauseStartMs = null;
    this.pauseLockedUntilLeave = false;
    this.pauseNoNearSinceMs = null;

    this.latestDetections = [];
    this.closestDistancePx = null;
    this.thresholdPx = null;
    this.lastObjectDetectMs = null;
  }

  reset() {
    this.recentNearHistory = [];
    this.objectNearMouth = false;
    this.ready = false;
    this.noNearSinceMs = null;
    this.requiredNoNearMs = INITIAL_READY_NO_NEAR_MS;
    this.movedAwayDone = false;
    this.lastDrinkMs = null;
    this.drinkCount = 0;
    this.pauseStartMs = null;
    this.pauseLockedUntilLeave = false;
    this.pauseNoNearSinceMs = null;
    this.latestDetections = [];
    this.closestDistancePx = null;
  }

  #getActiveMouth(nowMs) {
    if (
      this.lastMouthPx &&
      this.lastFaceWidthPx &&
      this.lastFaceSeenMs !== null &&
      nowMs - this.lastFaceSeenMs <= FACE_CACHE_MAX_MS
    ) {
      return {
        mouthPx: this.lastMouthPx,
        faceWidthPx: this.lastFaceWidthPx,
      };
    }
    return null;
  }

  updateFace(faceLandmarks, frameWidth, frameHeight, nowMs) {
    const extracted = extractMouthAndFaceWidthPx(
      faceLandmarks,
      frameWidth,
      frameHeight,
    );
    if (extracted) {
      this.lastMouthPx = extracted.mouthPx;
      this.lastFaceWidthPx = extracted.faceWidthPx;
      this.lastFaceSeenMs = nowMs;
      this.faceSource = "live";
      this.isFaceForward = extracted.isForward;
    } else if (this.#getActiveMouth(nowMs)) {
      this.faceSource = "cached";
      this.isFaceForward = false;
    } else {
      this.faceSource = "hidden";
      this.isFaceForward = false;
    }
  }

  #updatePauseState(isNearNow, nowMs) {
    if (!isNearNow) {
      if (this.pauseStartMs === null && !this.pauseLockedUntilLeave) {
        this.pauseNoNearSinceMs = null;
        return false;
      }
      if (this.pauseNoNearSinceMs === null) {
        this.pauseNoNearSinceMs = nowMs;
      }
      if (nowMs - this.pauseNoNearSinceMs >= NEXT_DRINK_NO_NEAR_MS) {
        this.pauseStartMs = null;
        this.pauseLockedUntilLeave = false;
        this.pauseNoNearSinceMs = null;
      }
      return false;
    }

    this.pauseNoNearSinceMs = null;
    if (this.pauseLockedUntilLeave) {
      return false;
    }
    if (this.pauseStartMs === null) {
      this.pauseStartMs = nowMs;
    }
    if (nowMs - this.pauseStartMs <= MAX_PAUSE_DAMAGE_MS) {
      return true;
    }
    this.pauseLockedUntilLeave = true;
    return false;
  }

  isPauseDamageActive(nowMs) {
    if (!this.objectNearMouth) {
      return false;
    }
    if (this.pauseLockedUntilLeave || this.pauseStartMs === null) {
      return false;
    }
    if (nowMs - this.pauseStartMs <= MAX_PAUSE_DAMAGE_MS) {
      return true;
    }
    this.pauseLockedUntilLeave = true;
    return false;
  }

  updateDetections(detections, nowMs) {
    this.lastObjectDetectMs = nowMs;
    const filtered = filterDrinkDetections(detections);
    this.latestDetections = filtered;

    const active = this.#getActiveMouth(nowMs);
    if (!active && this.faceSource !== "hidden") {
      this.faceSource = "hidden";
      this.isFaceForward = false;
    }

    let closestDist = null;
    if (active && filtered.length > 0) {
      for (const det of filtered) {
        const d = boxToPointDistancePx(det.boundingBox, active.mouthPx);
        if (closestDist === null || d < closestDist) {
          closestDist = d;
        }
      }
    }

    this.closestDistancePx = closestDist;
    this.thresholdPx = active ? 0.5 * active.faceWidthPx : null;

    const isNearNow = Boolean(
      active &&
        this.thresholdPx !== null &&
        closestDist !== null &&
        closestDist <= this.thresholdPx,
    );
    this.objectNearMouth = isNearNow;
    this.#updatePauseState(isNearNow, nowMs);

    // Check if object is absent/far for no-near readiness (away or out of frame).
    const isConfirmedNoNear =
      filtered.length === 0 ||
      (active !== null &&
        this.thresholdPx !== null &&
        closestDist !== null &&
        closestDist > this.thresholdPx);

    if (!this.ready) {
      if (isConfirmedNoNear) {
        if (this.noNearSinceMs === null) {
          this.noNearSinceMs = nowMs;
        }
        if (nowMs - this.noNearSinceMs >= this.requiredNoNearMs) {
          this.movedAwayDone = true;
        }
      } else {
        this.noNearSinceMs = null;
        this.movedAwayDone = false;
      }

      const cooldownElapsed =
        this.lastDrinkMs === null || nowMs - this.lastDrinkMs >= DRINK_COOLDOWN_MS;
      this.ready = this.movedAwayDone && cooldownElapsed;
    }

    let drinkTriggered = false;
    if (this.ready) {
      this.recentNearHistory.push(isNearNow);
      if (this.recentNearHistory.length > DRINK_WINDOW_SIZE) {
        this.recentNearHistory.shift();
      }

      const nearHits = this.recentNearHistory.filter(Boolean).length;
      if (nearHits >= DRINK_MIN_NEAR_HITS) {
        drinkTriggered = true;
        this.drinkCount += 1;
        this.lastDrinkMs = nowMs;
        this.ready = false;
        this.movedAwayDone = false;
        this.requiredNoNearMs = NEXT_DRINK_NO_NEAR_MS;
        this.noNearSinceMs = null;
        this.recentNearHistory = [];
      }
    }

    return {
      ...this.getSnapshot(nowMs),
      drinkTriggered,
    };
  }

  getSnapshot(nowMs = this.lastObjectDetectMs ?? 0) {
    const active = this.#getActiveMouth(nowMs);
    const faceCacheAgeMs =
      this.lastFaceSeenMs !== null ? Math.max(0, nowMs - this.lastFaceSeenMs) : null;
    const cooldownRemainingMs =
      this.lastDrinkMs === null
        ? 0
        : Math.max(0, DRINK_COOLDOWN_MS - (nowMs - this.lastDrinkMs));
    const pauseActive = this.isPauseDamageActive(nowMs);
    const pauseElapsedMs =
      pauseActive && this.pauseStartMs !== null
        ? Math.max(0, nowMs - this.pauseStartMs)
        : 0;

    return {
      faceSource: active ? this.faceSource : "hidden",
      isFaceForward: this.isFaceForward,
      mouthPx: active ? active.mouthPx : null,
      faceWidthPx: active ? active.faceWidthPx : null,
      faceCacheAgeMs,
      thresholdPx: this.thresholdPx,
      closestDistancePx: this.closestDistancePx,
      detections: this.latestDetections,
      objectNearMouth: this.objectNearMouth,
      pauseActive,
      pauseElapsedMs,
      pauseLockedUntilLeave: this.pauseLockedUntilLeave,
      ready: this.ready,
      movedAwayDone: this.movedAwayDone,
      nearHits: this.recentNearHistory.filter(Boolean).length,
      windowCount: this.recentNearHistory.length,
      cooldownRemainingMs,
      drinkCount: this.drinkCount,
    };
  }
}
