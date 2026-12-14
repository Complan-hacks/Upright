export const PROGRESSION_STORAGE_KEY = "upright_mech_progression_v1";

export const UPRIGHT_XP_INTERVAL_MS = 10000; // +1 XP per 10 s upright
export const UPRIGHT_XP_AMOUNT = 1;
export const DRINK_XP_AMOUNT = 20;
export const EYE_CLEAR_XP_AMOUNT = 5;
export const EYE_CLEAR_COOLDOWN_MS = 300000; // Once per 5 min (300 s)
export const DEMO_XP_MULTIPLIER = 10;
export const WORK_XP_MULTIPLIER = 1;

export const MECH_LEVELS = [
  { level: 1, minXp: 0, part: "Core Chassis", desc: "Monovisor & titanium torso" },
  { level: 2, minXp: 60, part: "Shoulder Pauldrons", desc: "Reinforced ballistic shoulder plates" },
  { level: 3, minXp: 150, part: "Cooling Reactor", desc: "Twin dorsal heat-sink turbines" },
  { level: 4, minXp: 300, part: "Targeting Visor", desc: "Tactical HUD optic & comms fin" },
  { level: 5, minXp: 500, part: "Aegis Halo Wings", desc: "Full flight-grade stabilizer array" },
];

export function computeLevelForXp(totalXp) {
  const safeXp = Math.max(0, Math.floor(Number(totalXp) || 0));
  let matched = MECH_LEVELS[0];
  for (const tier of MECH_LEVELS) {
    if (safeXp >= tier.minXp) {
      matched = tier;
    }
  }
  return matched.level;
}

export function getLevelDetails(totalXp) {
  const safeXp = Math.max(0, Math.floor(Number(totalXp) || 0));
  const level = computeLevelForXp(safeXp);
  const currentTier = MECH_LEVELS.find((t) => t.level === level) || MECH_LEVELS[0];
  const nextTier = MECH_LEVELS.find((t) => t.level === level + 1) || null;

  const unlockedParts = MECH_LEVELS.filter((t) => t.level <= level).map(
    (t) => t.part,
  );

  let progressRatio = 1;
  let xpIntoLevel = safeXp - currentTier.minXp;
  let xpNeededForNext = 0;

  if (nextTier) {
    const span = nextTier.minXp - currentTier.minXp;
    xpNeededForNext = Math.max(0, nextTier.minXp - safeXp);
    progressRatio = span > 0 ? Math.min(1, Math.max(0, xpIntoLevel / span)) : 1;
  }

  return {
    totalXp: safeXp,
    level,
    currentPart: currentTier.part,
    unlockedParts,
    nextLevel: nextTier ? nextTier.level : null,
    nextPart: nextTier ? nextTier.part : null,
    nextMinXp: nextTier ? nextTier.minXp : null,
    currentMinXp: currentTier.minXp,
    xpIntoLevel,
    xpNeededForNext,
    progressRatio,
  };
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

export class ProgressionTracker {
  constructor(storage = getDefaultStorage(), initialMode = "work") {
    this.storage = storage;
    this.mode = initialMode === "demo" ? "demo" : "work";
    this.totalXp = 0;
    this.level = 1;
    this.#load();

    this.sessionXpEarned = 0;
    this.sessionStartLevel = this.level;
    this.uprightAccumMs = 0;
    this.lastEyeClearXpMs = null;
    this.wasEyeWarnActive = false;
  }

  setMode(mode) {
    this.mode = mode === "demo" ? "demo" : "work";
    return this.getSnapshot();
  }

  getXpMultiplier() {
    return this.mode === "demo" ? DEMO_XP_MULTIPLIER : WORK_XP_MULTIPLIER;
  }

  #load() {
    if (!this.storage) {
      return;
    }
    try {
      const raw = this.storage.getItem(PROGRESSION_STORAGE_KEY);
      if (!raw) {
        return;
      }
      const parsed = JSON.parse(raw);
      const xp = Number(parsed?.totalXp);
      if (Number.isFinite(xp) && xp >= 0) {
        this.totalXp = Math.floor(xp);
        this.level = computeLevelForXp(this.totalXp);
      }
    } catch {
      // Ignore corrupt localStorage data.
    }
  }

  #save() {
    if (!this.storage) {
      return;
    }
    try {
      this.storage.setItem(
        PROGRESSION_STORAGE_KEY,
        JSON.stringify({
          totalXp: this.totalXp,
          level: this.level,
        }),
      );
    } catch {
      // Ignore quota / privacy mode failures.
    }
  }

  startMission({ mode } = {}) {
    if (mode === "demo" || mode === "work") {
      this.mode = mode;
    }
    this.sessionXpEarned = 0;
    this.sessionStartLevel = this.level;
    this.uprightAccumMs = 0;
    this.lastEyeClearXpMs = null;
    this.wasEyeWarnActive = false;
    return this.getSnapshot();
  }

  pauseForHiddenTab() {
    // Keep accumulated upright ms and eye cooldown; prevent phantom clear transitions.
    this.wasEyeWarnActive = false;
  }

  #grantXp(baseAmount, reason, events) {
    if (baseAmount <= 0) {
      return;
    }
    const mult = this.getXpMultiplier();
    const amount = baseAmount * mult;
    const prevLevel = this.level;
    this.totalXp += amount;
    this.sessionXpEarned += amount;
    this.level = computeLevelForXp(this.totalXp);
    events.push({
      amount,
      baseAmount,
      multiplier: mult,
      reason,
      leveledUp: this.level > prevLevel,
      newLevel: this.level,
    });
  }

  update({
    dtMs = 0,
    postureState = "GOOD",
    frozen = false,
    damagePaused = false,
    lookingAway = false,
    drinkTriggered = false,
    eyeWarn = false,
    nowMs = 0,
  } = {}) {
    const events = [];
    const startLevel = this.level;
    const gameActive = postureState === "GOOD" || postureState === "BAD";

    if (!gameActive) {
      this.wasEyeWarnActive = false;
      return {
        ...this.getSnapshot(),
        xpEvents: events,
        leveledUp: false,
        unlockedPart: null,
      };
    }

    const canEarnUpright =
      postureState === "GOOD" &&
      !frozen &&
      !damagePaused &&
      !lookingAway &&
      dtMs > 0;

    if (canEarnUpright) {
      this.uprightAccumMs += dtMs;
      while (this.uprightAccumMs >= UPRIGHT_XP_INTERVAL_MS) {
        this.uprightAccumMs -= UPRIGHT_XP_INTERVAL_MS;
        this.#grantXp(UPRIGHT_XP_AMOUNT, "Stayed upright", events);
      }
    }

    if (drinkTriggered) {
      this.#grantXp(DRINK_XP_AMOUNT, "Drank water", events);
    }

    // +5 base XP when an active eye warning clears, max once per 5 min.
    if (eyeWarn) {
      this.wasEyeWarnActive = true;
    } else if (this.wasEyeWarnActive && !frozen) {
      this.wasEyeWarnActive = false;
      const cooldownOk =
        this.lastEyeClearXpMs === null ||
        nowMs - this.lastEyeClearXpMs >= EYE_CLEAR_COOLDOWN_MS;
      if (cooldownOk) {
        this.lastEyeClearXpMs = nowMs;
        this.#grantXp(EYE_CLEAR_XP_AMOUNT, "Rested eyes", events);
      }
    }

    if (events.length > 0) {
      this.#save();
    }

    const leveledUp = this.level > startLevel;
    const unlockedTier = leveledUp
      ? MECH_LEVELS.find((t) => t.level === this.level) || null
      : null;

    return {
      ...this.getSnapshot(),
      xpEvents: events,
      leveledUp,
      unlockedPart: unlockedTier ? unlockedTier.part : null,
    };
  }

  clearData() {
    this.totalXp = 0;
    this.level = 1;
    this.sessionXpEarned = 0;
    this.sessionStartLevel = 1;
    this.uprightAccumMs = 0;
    this.lastEyeClearXpMs = null;
    this.wasEyeWarnActive = false;
    if (this.storage) {
      try {
        this.storage.removeItem(PROGRESSION_STORAGE_KEY);
      } catch {}
    }
    return this.getSnapshot();
  }

  reloadFromStorage({ preserveSession = false } = {}) {
    this.totalXp = 0;
    this.level = 1;
    this.#load();
    if (!preserveSession) {
      this.sessionXpEarned = 0;
      this.sessionStartLevel = this.level;
    }
    return this.getSnapshot();
  }

  getSnapshot() {
    const multiplier = this.getXpMultiplier();
    return {
      ...getLevelDetails(this.totalXp),
      mode: this.mode,
      xpMultiplier: multiplier,
      sessionXpEarned: this.sessionXpEarned,
      sessionStartLevel: this.sessionStartLevel,
      uprightProgressRatio: Math.min(
        1,
        Math.max(0, this.uprightAccumMs / UPRIGHT_XP_INTERVAL_MS),
      ),
    };
  }
}
