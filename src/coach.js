export const COACH_TIMEOUT_MS = 8000;

/**
 * Extracts strictly the 6 numeric metrics sent to /api/coach (no images, video, or personal data).
 */
export function buildCoachMetrics(summary) {
  if (!summary || typeof summary !== "object") {
    return null;
  }
  return {
    durationSec: Math.max(0, Math.round((Number(summary.durationMs) || 0) / 1000)),
    uprightPct: Math.max(0, Math.min(100, Math.round(Number(summary.uprightPct) || 0))),
    slouchCount: Math.max(0, Math.round(Number(summary.slouchCount) || 0)),
    drinks: Math.max(0, Math.round(Number(summary.drinks) || 0)),
    longestUprightSec: Math.max(
      0,
      Math.round((Number(summary.longestUprightMs) || 0) / 1000),
    ),
    eyeWarnings: Math.max(0, Math.round(Number(summary.eyeWarnings) || 0)),
  };
}

/**
 * Deterministic standard (non-AI) coaching fallback: 2 encouraging sentences + 1 concrete next goal.
 */
export function buildStandardCoachTip(metrics) {
  const m = metrics || {
    durationSec: 0,
    uprightPct: 0,
    slouchCount: 0,
    drinks: 0,
    longestUprightSec: 0,
    eyeWarnings: 0,
  };

  const s1 =
    m.uprightPct >= 75
      ? `Nice work staying upright for ${m.uprightPct}% of your session!`
      : `Good effort wrapping up a ${m.durationSec}s session and checking in on your posture!`;

  const s2 =
    m.drinks > 0
      ? `You kept me watered with ${m.drinks} drink${m.drinks === 1 ? "" : "s"} and held a ${m.longestUprightSec}s tall stretch.`
      : `Your longest tall stretch reached ${m.longestUprightSec}s, giving you a solid foundation to build on.`;

  let goal;
  if (m.drinks === 0) {
    goal = "Goal for next mission: keep a cup nearby and log at least 1 sip of water.";
  } else if (m.eyeWarnings > 0) {
    goal = "Goal for next mission: blink gently every few breaths to finish with 0 eye warnings.";
  } else if (m.slouchCount > 0) {
    goal = `Goal for next mission: beat your ${m.longestUprightSec}s tall stretch with fewer slouches.`;
  } else {
    goal = `Goal for next mission: hold tall for ${Math.max(30, m.longestUprightSec + 15)}s and drink once again.`;
  }

  return `${s1} ${s2} ${goal}`;
}

/**
 * Tracks one-call-per-session AI Coach state cleanly on Summary.
 */
export class SessionCoachController {
  constructor({
    fetchFn = typeof fetch !== "undefined" ? (...args) => fetch(...args) : null,
    isOnline = () =>
      typeof navigator !== "undefined" ? navigator.onLine !== false : true,
    timeoutMs = COACH_TIMEOUT_MS,
  } = {}) {
    this.fetchFn = fetchFn;
    this.isOnline = isOnline;
    this.timeoutMs = timeoutMs;
    this.cacheBySessionId = new Map();
    this.inFlightSessionId = null;
  }

  getCached(sessionId) {
    if (!sessionId) return null;
    return this.cacheBySessionId.get(sessionId) || null;
  }

  hasUsedSession(sessionId) {
    if (!sessionId) return false;
    return (
      this.inFlightSessionId === sessionId ||
      this.cacheBySessionId.has(sessionId)
    );
  }

  async requestTip(summary) {
    const sessionId = summary?.id;
    if (!sessionId) {
      return null;
    }

    const cached = this.cacheBySessionId.get(sessionId);
    if (cached) {
      return cached;
    }
    if (this.inFlightSessionId === sessionId) {
      return null;
    }

    const metrics = buildCoachMetrics(summary);
    const standardFallback = (reasonLabel) => {
      const entry = {
        source: "standard",
        label: reasonLabel,
        text: buildStandardCoachTip(metrics),
      };
      this.cacheBySessionId.set(sessionId, entry);
      return entry;
    };

    if (!this.isOnline() || !this.fetchFn) {
      return standardFallback("Standard tip (offline)");
    }

    this.inFlightSessionId = sessionId;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const res = await this.fetchFn("./api/coach", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(metrics),
        signal: controller.signal,
      });

      if (!res.ok) {
        return standardFallback("Standard tip (service unavailable)");
      }

      let data;
      try {
        data = await res.json();
      } catch {
        return standardFallback("Standard tip");
      }

      if (data?.source === "ai" && typeof data?.tip === "string" && data.tip.trim()) {
        const entry = {
          source: "ai",
          label: "AI coach tip",
          text: data.tip.trim(),
        };
        this.cacheBySessionId.set(sessionId, entry);
        return entry;
      }

      return standardFallback("Standard tip");
    } catch (err) {
      if (err?.name === "AbortError") {
        return standardFallback("Standard tip (timed out)");
      }
      return standardFallback("Standard tip (offline or unreachable)");
    } finally {
      clearTimeout(timer);
      if (this.inFlightSessionId === sessionId) {
        this.inFlightSessionId = null;
      }
    }
  }
}
