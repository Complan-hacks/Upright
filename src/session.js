export const HISTORY_STORAGE_KEY = "upright_session_history_v1";
export const SETTINGS_STORAGE_KEY = "upright_settings_v1";
export const MAX_HISTORY_ENTRIES = 50;
export const SESSION_MAX_DT_MS = 100;

export const DEFAULT_SETTINGS = {
  mode: "demo",
  soundEnabled: true,
  volume: 0.8,
  eyeRemindersEnabled: true,
  debugPanelEnabled: false,
};

function getDefaultStorage() {
  try {
    return typeof globalThis !== "undefined" && globalThis.localStorage
      ? globalThis.localStorage
      : null;
  } catch {
    return null;
  }
}

export class SessionStatsTracker {
  constructor() {
    this.reset();
  }

  reset() {
    this.lastTickMs = null;
    this.durationMs = 0;
    this.uprightMs = 0;
    this.badMs = 0;
    this.slouchCount = 0;
    this.drinks = 0;
    this.currentUprightStretchMs = 0;
    this.longestUprightMs = 0;
    this.eyeWarnings = 0;
    this.wasEyeWarn = false;
    this.active = false;
  }

  start() {
    this.reset();
    this.active = true;
  }

  pause() {
    this.lastTickMs = null;
  }

  update({
    nowMs,
    dtMsOverride = null,
    postureSnapshot,
    manualPaused = false,
    eyeWarn = false,
  }) {
    if (!this.active || !postureSnapshot) {
      return {
        dtMs: 0,
        snapshot: this.getSnapshot(),
      };
    }

    const state = postureSnapshot.state;
    const isPlayable = state === "GOOD" || state === "BAD";
    if (!isPlayable || manualPaused) {
      this.lastTickMs = null;
      this.drinks = Math.max(this.drinks, postureSnapshot.streak || 0);
      return {
        dtMs: 0,
        snapshot: this.getSnapshot(),
      };
    }

    let dtMs = 0;
    if (dtMsOverride !== null) {
      dtMs = Math.min(SESSION_MAX_DT_MS, Math.max(0, dtMsOverride));
    } else if (this.lastTickMs !== null) {
      dtMs = Math.min(SESSION_MAX_DT_MS, Math.max(0, nowMs - this.lastTickMs));
    }
    this.lastTickMs = nowMs;

    this.durationMs += dtMs;
    this.drinks = Math.max(this.drinks, postureSnapshot.streak || 0);

    const warnActive = Boolean(eyeWarn);
    if (warnActive && !this.wasEyeWarn) {
      this.eyeWarnings += 1;
    }
    this.wasEyeWarn = warnActive;

    if (postureSnapshot.enteredBad) {
      this.slouchCount += 1;
      this.currentUprightStretchMs = 0;
    }

    const isOkSignal = postureSnapshot.signal === "OK";
    if (isOkSignal && !postureSnapshot.frozen && !postureSnapshot.damagePaused) {
      if (state === "GOOD") {
        if (!postureSnapshot.lookingAway) {
          this.uprightMs += dtMs;
          this.currentUprightStretchMs += dtMs;
          if (this.currentUprightStretchMs > this.longestUprightMs) {
            this.longestUprightMs = this.currentUprightStretchMs;
          }
        }
      } else if (state === "BAD") {
        this.badMs += dtMs;
        this.currentUprightStretchMs = 0;
      }
    }

    return {
      dtMs,
      snapshot: this.getSnapshot(),
    };
  }

  getSnapshot() {
    const judgedMs = this.uprightMs + this.badMs;
    const uprightPct =
      judgedMs > 0 ? Math.round((this.uprightMs / judgedMs) * 100) : 0;

    return {
      durationMs: Math.round(this.durationMs),
      uprightMs: Math.round(this.uprightMs),
      badMs: Math.round(this.badMs),
      uprightPct,
      slouchCount: this.slouchCount,
      drinks: this.drinks,
      longestUprightMs: Math.round(this.longestUprightMs),
      eyeWarnings: this.eyeWarnings,
    };
  }
}

export function computeHistoryTrend(sessions) {
  if (!Array.isArray(sessions) || sessions.length < 2) {
    return {
      direction: "insufficient",
      deltaPct: 0,
      label: "Complete 2+ sessions to see trend",
    };
  }

  // Sessions are stored oldest -> newest or newest -> oldest; sort chronologically ascending first.
  const ordered = [...sessions].sort(
    (a, b) => Date.parse(a.endedAtIso || 0) - Date.parse(b.endedAtIso || 0),
  );
  const split = Math.floor(ordered.length / 2);
  const earlier = ordered.slice(0, split);
  const recent = ordered.slice(split);

  const avg = (arr) =>
    arr.reduce((sum, s) => sum + (Number(s?.uprightPct) || 0), 0) /
    (arr.length || 1);

  const deltaPct = Math.round(avg(recent) - avg(earlier));
  if (deltaPct >= 3) {
    return {
      direction: "up",
      deltaPct,
      label: `Improving (+${deltaPct}% upright vs earlier)`,
    };
  }
  if (deltaPct <= -3) {
    return {
      direction: "down",
      deltaPct,
      label: `Dipping (${deltaPct}% upright vs earlier)`,
    };
  }
  return {
    direction: "steady",
    deltaPct,
    label: `Steady (${deltaPct >= 0 ? "+" : ""}${deltaPct}% upright vs earlier)`,
  };
}

export const MISSION_GOALS = {
  demo: {
    uprightTargetMs: 30000,
    drinkTarget: 1,
    label: "Stay upright 30 seconds and drink once",
  },
  work: {
    uprightTargetMs: 180000,
    drinkTarget: 1,
    label: "Stay upright 3 minutes and drink once",
  },
};

export class MissionGoalTracker {
  constructor(mode = "demo") {
    this.mode = mode === "work" ? "work" : "demo";
    this.achieved = false;
    this.uprightMs = 0;
    this.drinks = 0;
  }

  start(mode = this.mode) {
    this.mode = mode === "work" ? "work" : "demo";
    this.achieved = false;
    this.uprightMs = 0;
    this.drinks = 0;
    return this.getSnapshot();
  }

  setMode(mode) {
    this.mode = mode === "work" ? "work" : "demo";
    return this.getSnapshot();
  }

  update({ uprightMs = 0, drinks = 0 } = {}) {
    this.uprightMs = Math.max(0, Number(uprightMs) || 0);
    this.drinks = Math.max(0, Number(drinks) || 0);
    const goal = MISSION_GOALS[this.mode] || MISSION_GOALS.demo;
    const uprightDone = this.uprightMs >= goal.uprightTargetMs;
    const drinksDone = this.drinks >= goal.drinkTarget;
    let justAchieved = false;
    if (!this.achieved && uprightDone && drinksDone) {
      this.achieved = true;
      justAchieved = true;
    }
    return {
      ...this.getSnapshot(),
      justAchieved,
    };
  }

  getSnapshot() {
    const goal = MISSION_GOALS[this.mode] || MISSION_GOALS.demo;
    const uprightRatio = Math.min(1, this.uprightMs / goal.uprightTargetMs);
    const drinkRatio = Math.min(1, this.drinks / goal.drinkTarget);
    const progressPct = Math.round(((uprightRatio + drinkRatio) / 2) * 100);
    return {
      mode: this.mode,
      label: goal.label,
      uprightTargetMs: goal.uprightTargetMs,
      drinkTarget: goal.drinkTarget,
      uprightMs: this.uprightMs,
      drinks: this.drinks,
      uprightDone: this.uprightMs >= goal.uprightTargetMs,
      drinksDone: this.drinks >= goal.drinkTarget,
      achieved: this.achieved,
      progressPct,
    };
  }
}

export class SessionHistoryStore {
  constructor(storage = getDefaultStorage()) {
    this.storage = storage;
    this.sessions = this.#load();
  }

  #load() {
    if (!this.storage) {
      return [];
    }
    try {
      const raw = this.storage.getItem(HISTORY_STORAGE_KEY);
      if (!raw) {
        return [];
      }
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  #save() {
    if (!this.storage) {
      return;
    }
    try {
      this.storage.setItem(
        HISTORY_STORAGE_KEY,
        JSON.stringify(this.sessions),
      );
    } catch {
      // Ignore storage errors.
    }
  }

  recordSession(summary) {
    const entry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      endedAtIso: summary.endedAtIso || new Date().toISOString(),
      mode: summary.mode === "work" ? "work" : "demo",
      durationMs: Math.max(0, Math.round(summary.durationMs || 0)),
      uprightPct: Math.max(0, Math.min(100, Math.round(summary.uprightPct || 0))),
      slouchCount: Math.max(0, Math.round(summary.slouchCount || 0)),
      drinks: Math.max(0, Math.round(summary.drinks || 0)),
      longestUprightMs: Math.max(0, Math.round(summary.longestUprightMs || 0)),
      eyeWarnings: Math.max(0, Math.round(summary.eyeWarnings || 0)),
      xpEarned: Math.max(0, Math.round(summary.xpEarned || 0)),
      endLevel: Math.max(1, Math.round(summary.endLevel || 1)),
      finalCondition: summary.finalCondition || "happy",
      endReason:
        summary.endReason === "hull_zero"
          ? "hull_zero"
          : summary.endReason === "victory"
            ? "victory"
            : "ended",
    };

    this.sessions.unshift(entry);
    if (this.sessions.length > MAX_HISTORY_ENTRIES) {
      this.sessions.length = MAX_HISTORY_ENTRIES;
    }
    this.#save();
    return entry;
  }

  list() {
    return [...this.sessions];
  }

  getLatest() {
    return this.sessions[0] || null;
  }

  getTrend() {
    return computeHistoryTrend(this.sessions);
  }

  clear() {
    this.sessions = [];
    if (this.storage) {
      try {
        this.storage.removeItem(HISTORY_STORAGE_KEY);
      } catch {}
    }
  }

  reloadFromStorage() {
    this.sessions = this.#load();
    return this.list();
  }
}

export class SettingsStore {
  constructor(storage = getDefaultStorage()) {
    this.storage = storage;
    this.settings = { ...DEFAULT_SETTINGS, ...this.#load() };
  }

  #load() {
    if (!this.storage) {
      return {};
    }
    try {
      const raw = this.storage.getItem(SETTINGS_STORAGE_KEY);
      if (!raw) {
        return {};
      }
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  #save() {
    if (!this.storage) {
      return;
    }
    try {
      this.storage.setItem(
        SETTINGS_STORAGE_KEY,
        JSON.stringify(this.settings),
      );
    } catch {}
  }

  get() {
    return { ...this.settings };
  }

  update(patch) {
    const next = { ...this.settings, ...patch };
    next.mode = next.mode === "work" ? "work" : "demo";
    next.soundEnabled = Boolean(next.soundEnabled);
    next.volume = Math.max(0, Math.min(1, Number(next.volume ?? 0.8)));
    next.eyeRemindersEnabled = Boolean(next.eyeRemindersEnabled);
    next.debugPanelEnabled = Boolean(next.debugPanelEnabled);
    this.settings = next;
    this.#save();
    return this.get();
  }
}
