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
    "Sitting tall! My health is topping up!",
    "Nice and upright—we are doing great together.",
    "Steady posture keeps us both feeling bright.",
    "You are making this look easy, friend!",
  ],
  [BUDDY_STATES.WORRIED]: [
    "My health dipped a little—sit tall when you can!",
    "I'm getting a bit worried, let's lift up gently.",
    "Take a deep breath and stack your head upright.",
    "We can steady this together—shoulders relaxed!",
  ],
  [BUDDY_STATES.SAD]: [
    "My health is getting low—could we sit tall?",
    "Feeling a bit droopy down here.",
    "Please straighten up so I can recover my health!",
    "Tough moment, but sitting tall heals me right up.",
  ],
  [BUDDY_STATES.DIZZY]: [
    "Whoa, everything is spinning a little!",
    "Ouch! My armour!",
    "Sit upright right now so I can steady myself!",
    "Hang in there with me—my health is almost out!",
  ],
  [BUDDY_STATES.POWERED_DOWN]: [
    "Powering down to rest. You gave it a solid try!",
    "Zero health left—grab some water and stretch out.",
    "Taking a quick nap. Ready whenever you want to restart!",
    "Let's recharge together before our next mission.",
  ],
  [BUDDY_STATES.NERVOUS]: [
    "Careful! You're starting to slouch—straighten up!",
    "Heads up! Lift your chest before my armour drops!",
    "Easy check: ears over shoulders keeps me safe!",
    "Getting nervous—sit upright before damage starts!",
  ],
  [BUDDY_STATES.DRINKING]: [
    "Ahh, that's refreshing!",
    "Yum! Drinking water brought my armour back to full!",
    "Thanks for hydrating—that felt amazing!",
    "Refresh boost! My armour is shiny and new!",
  ],
  [BUDDY_STATES.LEVEL_UP]: [
    "Woohoo! Goal and level boost—check out my new gear!",
    "Level up! Look how strong we are getting!",
    "Starlight upgrade! You earned that!",
    "New part unlocked—we make an awesome team!",
  ],
  [BUDDY_STATES.SLEEPY]: [
    "Yawn… please blink and rest your eyes a moment.",
    "My eyes feel dry—look away from the screen briefly!",
    "Quick blink break? It helps both of us!",
    "Let's gaze across the room to refresh your eyes.",
  ],
  [BUDDY_STATES.CURIOUS]: [
    "Hello? Looking around until you are back.",
    "Paused and keeping watch right here for you.",
    "Waiting gently—step into frame when you're ready.",
    "Sensors resting until we start moving again.",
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

  announce(rawLine, mood = this.currentMood || BUDDY_STATES.CURIOUS, nowMs = Date.now()) {
    this.currentMood = mood;
    this.currentLineRaw = rawLine;
    this.lastSpokenMs = nowMs;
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
