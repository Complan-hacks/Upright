export const BUDDY_STATES = {
  HAPPY: "happy",
  WORRIED: "worried",
  SAD: "sad",
  DIZZY: "dizzy",
  POWERED_DOWN: "powered_down",
  NERVOUS: "nervous",
  DRINKING: "drinking",
  LEVEL_UP: "level_up",
  SLEEPY: "sleepy",
  CURIOUS: "curious",
};

export const BUDDY_CONDITION_LABELS = {
  [BUDDY_STATES.HAPPY]: "Happy",
  [BUDDY_STATES.WORRIED]: "Worried",
  [BUDDY_STATES.SAD]: "Sad",
  [BUDDY_STATES.DIZZY]: "Dizzy",
  [BUDDY_STATES.POWERED_DOWN]: "Powered Down",
  [BUDDY_STATES.NERVOUS]: "Nervous",
  [BUDDY_STATES.DRINKING]: "Hydrated",
  [BUDDY_STATES.LEVEL_UP]: "Leveled Up",
  [BUDDY_STATES.SLEEPY]: "Sleepy",
  [BUDDY_STATES.CURIOUS]: "Curious",
};

export const SPEECH_MIN_INTERVAL_MS = 3000;
export const SPEECH_LOSS_STEP = 10;

export const MOOD_SPEECH_LINES = {
  [BUDDY_STATES.HAPPY]: [
    "Spine aligned and feeling bright!",
    "Steady posture keeps my core glowing.",
    "You are making this look easy, friend.",
    "All systems cozy and right on track.",
  ],
  [BUDDY_STATES.WORRIED]: [
    "My armour took a few scuffs there.",
    "I'm getting a little uneasy—sit tall when you can.",
    "We can steady this together, deep breath.",
    "Easy now, lift those shoulders gently.",
  ],
  [BUDDY_STATES.SAD]: [
    "Hull is hurting a bit—could use an upright stretch.",
    "I feel a little droopy down here.",
    "Please sit tall so I can patch back up.",
    "Rough patch, but we can bounce right back.",
  ],
  [BUDDY_STATES.DIZZY]: [
    "Whoa, everything is spinning a little!",
    "Ouch! My armour! Hold steady for me!",
    "Sparks flying—just sit upright to calm my circuits.",
    "Hang in there with me, hull is super low!",
  ],
  [BUDDY_STATES.POWERED_DOWN]: [
    "Powering down to rest. You gave it a good run.",
    "Core offline. Grab some water and stretch out.",
    "Zero hull left—let's recharge before next round.",
    "Taking a quiet nap. Ready whenever you are.",
  ],
  [BUDDY_STATES.NERVOUS]: [
    "Uh oh, spine is tipping—straighten up!",
    "Careful! Feel that lean starting?",
    "Quick check: stack your ears above shoulders!",
    "Nervous beep—ease back upright before drain starts!",
  ],
  [BUDDY_STATES.DRINKING]: [
    "Ahh, that's refreshing!",
    "Coolant Flush! Shields feel brand new!",
    "Hydration boost tastes amazing—thank you!",
    "Gulp, spin, and back to full armour!",
  ],
  [BUDDY_STATES.LEVEL_UP]: [
    "Starlight upgrade! Check out the new gear!",
    "Level up! We make a great team!",
    "Woohoo! Growing stronger one habit at a time!",
    "New part locked in—look at that shine!",
  ],
  [BUDDY_STATES.SLEEPY]: [
    "Yawn… optics feel dry, blink a few times.",
    "Let's rest those eyes away from the screen.",
    "Soft blink break? My visor is getting sleepy too.",
    "Take a gentle gaze across the room for a second.",
  ],
  [BUDDY_STATES.CURIOUS]: [
    "Hello? Looking around until you are back.",
    "Standing by—where did my co-pilot go?",
    "Paused and keeping watch quietly.",
    "Sensors waiting whenever you want to resume.",
  ],
};

export function resolveHealthMood(hull = 100) {
  const h = Number(hull);
  if (!Number.isFinite(h) || h <= 0) {
    return BUDDY_STATES.POWERED_DOWN;
  }
  if (h < 20) {
    return BUDDY_STATES.DIZZY;
  }
  if (h < 50) {
    return BUDDY_STATES.SAD;
  }
  if (h < 80) {
    return BUDDY_STATES.WORRIED;
  }
  return BUDDY_STATES.HAPPY;
}

export function resolveBuddyState({
  postureSnapshot = null,
  drinkFlushActive = false,
  levelUpActive = false,
  blinkWarn = false,
  eyeRemindersEnabled = true,
  manualPaused = false,
} = {}) {
  if (!postureSnapshot) {
    return BUDDY_STATES.CURIOUS;
  }

  if (postureSnapshot.state === "MISSION_FAILED" || postureSnapshot.hull <= 0) {
    return BUDDY_STATES.POWERED_DOWN;
  }

  // Event moods briefly override the health mood, then return.
  if (levelUpActive) {
    return BUDDY_STATES.LEVEL_UP;
  }

  if (drinkFlushActive || postureSnapshot.pauseReason === "Drinking") {
    return BUDDY_STATES.DRINKING;
  }

  if (
    manualPaused ||
    postureSnapshot.state === "UNCALIBRATED" ||
    postureSnapshot.state === "CALIBRATING" ||
    postureSnapshot.frozen ||
    postureSnapshot.damagePaused ||
    postureSnapshot.lookingAway
  ) {
    return BUDDY_STATES.CURIOUS;
  }

  if (postureSnapshot.straightenUp) {
    return BUDDY_STATES.NERVOUS;
  }

  if (blinkWarn && eyeRemindersEnabled && postureSnapshot.state === "GOOD") {
    return BUDDY_STATES.SLEEPY;
  }

  return resolveHealthMood(postureSnapshot.hull);
}

export class BuddySpeechController {
  constructor() {
    this.currentMood = null;
    this.currentLineRaw = MOOD_SPEECH_LINES[BUDDY_STATES.CURIOUS][0];
    this.lastSpokenMs = -Infinity;
    this.moodCursors = new Map();
  }

  reset() {
    this.currentMood = null;
    this.currentLineRaw = MOOD_SPEECH_LINES[BUDDY_STATES.CURIOUS][0];
    this.lastSpokenMs = -Infinity;
  }

  #pickLineForMood(mood) {
    const pool = MOOD_SPEECH_LINES[mood] || MOOD_SPEECH_LINES[BUDDY_STATES.CURIOUS];
    let idx = this.moodCursors.get(mood) || 0;
    let candidate = pool[idx % pool.length];
    if (candidate === this.currentLineRaw && pool.length > 1) {
      idx += 1;
      candidate = pool[idx % pool.length];
    }
    this.moodCursors.set(mood, (idx + 1) % pool.length);
    return candidate;
  }

  update(mood, { nowMs = 0, damageMilestoneCrossed = false } = {}) {
    const validMood = MOOD_SPEECH_LINES[mood] ? mood : BUDDY_STATES.CURIOUS;
    const moodChanged = this.currentMood !== validMood;
    const cooldownElapsed = nowMs - this.lastSpokenMs >= SPEECH_MIN_INTERVAL_MS;

    if (this.currentMood === null) {
      this.currentMood = validMood;
      this.currentLineRaw = this.#pickLineForMood(validMood);
      this.lastSpokenMs = nowMs;
      return `"${this.currentLineRaw}"`;
    }

    if ((moodChanged || damageMilestoneCrossed) && cooldownElapsed) {
      this.currentMood = validMood;
      this.currentLineRaw = this.#pickLineForMood(validMood);
      this.lastSpokenMs = nowMs;
    }

    return `"${this.currentLineRaw}"`;
  }

  // Backwards-compatible alias
  getLine(mood, nowMs = Date.now(), opts = {}) {
    return this.update(mood, { nowMs, ...opts });
  }
}

export class BotReactionTracker {
  constructor() {
    this.reset();
  }

  reset(initialShield = 100, initialHull = 100) {
    this.lastShieldInt = Math.floor(Math.max(0, Number(initialShield) || 0));
    this.lastHullInt = Math.floor(Math.max(0, Number(initialHull) || 0));
    this.totalPointsLost = 0;
    this.lastDamageBucket = 0;
  }

  update({ shield = 100, hull = 100 } = {}) {
    const shieldInt = Math.floor(Math.max(0, Number(shield) || 0));
    const hullInt = Math.floor(Math.max(0, Number(hull) || 0));

    const shieldDelta = shieldInt - this.lastShieldInt;
    const hullDelta = hullInt - this.lastHullInt;
    this.lastShieldInt = shieldInt;
    this.lastHullInt = hullInt;

    const totalDelta = shieldDelta + hullDelta;
    let flinch = false;
    let pointsLostThisTick = 0;
    let pointsGainedThisTick = 0;

    if (shieldDelta < 0) pointsLostThisTick += Math.abs(shieldDelta);
    if (hullDelta < 0) pointsLostThisTick += Math.abs(hullDelta);
    if (shieldDelta > 0) pointsGainedThisTick += shieldDelta;
    if (hullDelta > 0) pointsGainedThisTick += hullDelta;

    if (pointsLostThisTick > 0) {
      flinch = true;
      this.totalPointsLost += pointsLostThisTick;
    }

    const nextBucket = Math.floor(this.totalPointsLost / SPEECH_LOSS_STEP);
    const damageMilestoneCrossed = nextBucket > this.lastDamageBucket;
    if (damageMilestoneCrossed) {
      this.lastDamageBucket = nextBucket;
    }

    const reactions = [];
    if (pointsLostThisTick > 0) {
      reactions.push({
        kind: "loss",
        amount: -pointsLostThisTick,
        label: `-${pointsLostThisTick}`,
      });
    }
    if (pointsGainedThisTick > 0) {
      reactions.push({
        kind: "gain",
        amount: pointsGainedThisTick,
        label: `+${pointsGainedThisTick}`,
      });
    }

    return {
      flinch,
      totalDelta,
      pointsLostThisTick,
      pointsGainedThisTick,
      totalPointsLost: this.totalPointsLost,
      damageMilestoneCrossed,
      reactions,
    };
  }
}

export function renderFallbackBotMarkup({
  state = BUDDY_STATES.HAPPY,
  level = 1,
  shield = 100,
  hull = 100,
} = {}) {
  const safeLevel = Math.max(1, Math.min(5, Math.round(level || 1)));
  const faceGlyphs = {
    [BUDDY_STATES.HAPPY]: { eyes: "●   ●", mouth: "╰───╯", cls: "is-good" },
    [BUDDY_STATES.WORRIED]: { eyes: "•   •", mouth: "﹏﹏", cls: "is-warn" },
    [BUDDY_STATES.SAD]: { eyes: "╥   ╥", mouth: "╭───╮", cls: "is-warn" },
    [BUDDY_STATES.DIZZY]: { eyes: "@   @", mouth: "〰", cls: "is-bad" },
    [BUDDY_STATES.POWERED_DOWN]: { eyes: "×   ×", mouth: "───", cls: "is-off" },
    [BUDDY_STATES.NERVOUS]: { eyes: "◉   ◉", mouth: "﹏", cls: "is-warn" },
    [BUDDY_STATES.DRINKING]: { eyes: "◠   ◠", mouth: "○", cls: "is-good" },
    [BUDDY_STATES.LEVEL_UP]: { eyes: "★   ★", mouth: "╰━━╯", cls: "is-good" },
    [BUDDY_STATES.SLEEPY]: { eyes: "—   —", mouth: "o", cls: "is-warn" },
    [BUDDY_STATES.CURIOUS]: { eyes: "○   ●", mouth: "─", cls: "is-neutral" },
  };
  const cfg = faceGlyphs[state] || faceGlyphs[BUDDY_STATES.CURIOUS];

  return `
    <div class="fallback-bot ${cfg.cls}" role="img" aria-label="Fallback mech face (${state}, level ${safeLevel})">
      <div class="fallback-antenna"></div>
      <div class="fallback-visor">
        <div class="fallback-eyes">${cfg.eyes}</div>
        <div class="fallback-mouth">${cfg.mouth}</div>
      </div>
      <div class="fallback-meta">LV ${safeLevel} • S ${Math.round(shield)} • H ${Math.round(hull)}</div>
    </div>
  `;
}
