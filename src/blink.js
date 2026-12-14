export const BLINK_CLOSE_THRESHOLD = 0.5;
export const BLINK_OPEN_THRESHOLD = 0.3;
export const BLINK_MAX_DURATION_MS = 500;
export const BLINK_MAX_DT_MS = 100;

export const MODE_BLINK_CONFIG = {
  demo: {
    windowMs: 20000,
    minBlinks: 3,
  },
  work: {
    windowMs: 60000,
    minBlinks: 8,
  },
};

export const BLINK_WINDOW_VISIBLE_MS = MODE_BLINK_CONFIG.work.windowMs;
export const BLINK_MIN_COUNT_PER_MIN = MODE_BLINK_CONFIG.work.minBlinks;

export function extractEyeBlinkScores(faceBlendshapes) {
  const categories = faceBlendshapes?.categories;
  if (!Array.isArray(categories) || categories.length === 0) {
    return null;
  }

  let leftScore = null;
  let rightScore = null;
  for (const cat of categories) {
    if (cat?.categoryName === "eyeBlinkLeft" && typeof cat.score === "number") {
      leftScore = cat.score;
    } else if (
      cat?.categoryName === "eyeBlinkRight" &&
      typeof cat.score === "number"
    ) {
      rightScore = cat.score;
    }
  }

  if (leftScore === null || rightScore === null) {
    return null;
  }

  return {
    left: leftScore,
    right: rightScore,
    average: (leftScore + rightScore) / 2,
  };
}

export class BlinkTracker {
  constructor(initialMode = "demo") {
    this.mode = initialMode === "work" ? "work" : "demo";
    this.lastTickMs = null;
    this.visibleMs = 0; // Face visible AND forward time during an active game
    this.eyesClosed = false;
    this.closedSinceMs = null;

    this.blinkVisibleTimesMs = [];
    this.totalBlinks = 0;

    this.lastScores = null;
    this.faceVisible = false;
    this.faceForward = false;
    this.gameActive = false;
  }

  getConfig() {
    return MODE_BLINK_CONFIG[this.mode] ?? MODE_BLINK_CONFIG.demo;
  }

  setMode(mode) {
    this.mode = mode === "work" ? "work" : "demo";
    return this.getSnapshot();
  }

  pauseForHiddenTab() {
    this.lastTickMs = null;
    this.eyesClosed = false;
    this.closedSinceMs = null;
  }

  reset() {
    this.lastTickMs = null;
    this.visibleMs = 0;
    this.eyesClosed = false;
    this.closedSinceMs = null;
    this.blinkVisibleTimesMs = [];
    this.totalBlinks = 0;
    this.lastScores = null;
    this.faceVisible = false;
    this.faceForward = false;
    this.gameActive = false;
    return this.getSnapshot();
  }

  #pruneWindow() {
    const { windowMs } = this.getConfig();
    while (
      this.blinkVisibleTimesMs.length > 0 &&
      this.visibleMs - this.blinkVisibleTimesMs[0] > windowMs
    ) {
      this.blinkVisibleTimesMs.shift();
    }
  }

  update(faceBlendshapes, nowMs, { isForward = true, isGameActive = true } = {}) {
    const dtMs =
      this.lastTickMs === null
        ? 0
        : Math.min(BLINK_MAX_DT_MS, Math.max(0, nowMs - this.lastTickMs));
    this.lastTickMs = nowMs;

    const scores = extractEyeBlinkScores(faceBlendshapes);
    this.lastScores = scores;
    this.faceVisible = Boolean(scores);
    this.faceForward = Boolean(scores && isForward);
    this.gameActive = Boolean(isGameActive);

    if (!this.gameActive || !scores || !this.faceForward) {
      this.eyesClosed = false;
      this.closedSinceMs = null;
      return this.getSnapshot();
    }

    this.visibleMs += dtMs;
    this.#pruneWindow();

    if (!this.eyesClosed && scores.average > BLINK_CLOSE_THRESHOLD) {
      this.eyesClosed = true;
      this.closedSinceMs = nowMs;
    } else if (this.eyesClosed && scores.average < BLINK_OPEN_THRESHOLD) {
      const closedDurationMs =
        this.closedSinceMs !== null ? nowMs - this.closedSinceMs : Infinity;
      this.eyesClosed = false;
      this.closedSinceMs = null;

      if (closedDurationMs < BLINK_MAX_DURATION_MS) {
        this.totalBlinks += 1;
        this.blinkVisibleTimesMs.push(this.visibleMs);
      }
    }

    return this.getSnapshot();
  }

  getSnapshot() {
    this.#pruneWindow();
    const { windowMs, minBlinks } = this.getConfig();
    const recentBlinks = this.blinkVisibleTimesMs.length;
    const warn =
      this.gameActive &&
      this.visibleMs >= windowMs &&
      recentBlinks < minBlinks;

    return {
      mode: this.mode,
      windowMs,
      minBlinks,
      gameActive: this.gameActive,
      faceVisible: this.faceVisible,
      faceForward: this.faceForward,
      scores: this.lastScores,
      eyesClosed: this.eyesClosed,
      visibleMs: this.visibleMs,
      recentBlinks,
      totalBlinks: this.totalBlinks,
      warn,
      warningText: warn ? "Rest your eyes" : null,
    };
  }
}
