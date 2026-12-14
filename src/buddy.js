export const BUDDY_STATES = {
  HAPPY: "happy",
  WORRIED: "worried",
  HURT: "hurt",
  DRINKING: "drinking",
  SLEEPY: "sleepy",
  IDLE: "idle",
  POWERED_DOWN: "powered_down",
};

export const BUDDY_CONDITION_LABELS = {
  [BUDDY_STATES.HAPPY]: "Optimal (Happy)",
  [BUDDY_STATES.WORRIED]: "Caution (Worried)",
  [BUDDY_STATES.HURT]: "Damaged (Hurt)",
  [BUDDY_STATES.DRINKING]: "Refueling (Coolant Flush)",
  [BUDDY_STATES.SLEEPY]: "Fatigued (Rest Eyes)",
  [BUDDY_STATES.IDLE]: "Standby (Idle)",
  [BUDDY_STATES.POWERED_DOWN]: "Offline (Powered Down)",
};

const SPEECH_LINES = {
  [BUDDY_STATES.HAPPY]: [
    "Spine aligned. Thrusters nominal.",
    "Posture locked in green.",
    "Steady hull. Keep it up, pilot.",
  ],
  [BUDDY_STATES.WORRIED]: [
    "Alignment slipping. Straighten up.",
    "Warning: slouch detected ahead.",
    "Lift your chest before impact.",
  ],
  [BUDDY_STATES.HURT]: [
    "Hull taking posture damage!",
    "Armor cracking! Sit tall now!",
    "Sparks flying! Realign spine!",
  ],
  [BUDDY_STATES.DRINKING]: [
    "Coolant Flush! Shields restored!",
    "Hydration intake complete.",
    "Shields back to 100%!",
  ],
  [BUDDY_STATES.SLEEPY]: [
    "Optics dry. Blink or look away.",
    "Rest your eyes for a moment.",
    "Blink check low. Refresh vision.",
  ],
  [BUDDY_STATES.IDLE]: [
    "Sensors on standby.",
    "Awaiting pilot in frame.",
    "Hold steady when ready.",
  ],
  [BUDDY_STATES.POWERED_DOWN]: [
    "Core offline. Hull breached.",
    "Zero hull remaining. Reboot needed.",
    "Powering down. Rest and reset.",
  ],
};

export function resolveBuddyState({
  postureSnapshot = null,
  drinkFlushActive = false,
  blinkWarn = false,
  eyeRemindersEnabled = true,
  manualPaused = false,
} = {}) {
  if (!postureSnapshot) {
    return BUDDY_STATES.IDLE;
  }

  if (postureSnapshot.state === "MISSION_FAILED") {
    return BUDDY_STATES.POWERED_DOWN;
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
    return BUDDY_STATES.IDLE;
  }

  if (postureSnapshot.state === "BAD") {
    return BUDDY_STATES.HURT;
  }

  if (postureSnapshot.straightenUp) {
    return BUDDY_STATES.WORRIED;
  }

  if (blinkWarn && eyeRemindersEnabled) {
    return BUDDY_STATES.SLEEPY;
  }

  return BUDDY_STATES.HAPPY;
}

export class BuddySpeechController {
  constructor() {
    this.currentState = null;
    this.currentLine = SPEECH_LINES[BUDDY_STATES.IDLE][0];
    this.lastChangeMs = -Infinity;
    this.stateCursor = new Map();
  }

  reset() {
    this.currentState = null;
    this.currentLine = SPEECH_LINES[BUDDY_STATES.IDLE][0];
    this.lastChangeMs = -Infinity;
  }

  getLine(state, nowMs = Date.now(), { minHoldMs = 2200 } = {}) {
    const validState = SPEECH_LINES[state] ? state : BUDDY_STATES.IDLE;
    if (this.currentState === validState) {
      return this.currentLine;
    }

    // Wait briefly between minor non-critical state flaps so speech does not flicker constantly.
    const urgent =
      validState === BUDDY_STATES.HURT ||
      validState === BUDDY_STATES.DRINKING ||
      validState === BUDDY_STATES.POWERED_DOWN;
    if (
      !urgent &&
      this.currentState !== null &&
      nowMs - this.lastChangeMs < minHoldMs
    ) {
      return this.currentLine;
    }

    const pool = SPEECH_LINES[validState];
    const idx = this.stateCursor.get(validState) || 0;
    this.stateCursor.set(validState, (idx + 1) % pool.length);
    this.currentState = validState;
    this.currentLine = pool[idx];
    this.lastChangeMs = nowMs;
    return this.currentLine;
  }
}

export function renderMechBuddySvg({
  state = BUDDY_STATES.HAPPY,
  level = 1,
  shield = 100,
  hull = 100,
  compact = false,
} = {}) {
  const safeLevel = Math.max(1, Math.min(5, Math.round(level || 1)));
  const safeShield = Math.max(0, Math.min(100, Number(shield) || 0));
  const safeHull = Math.max(0, Math.min(100, Number(hull) || 0));

  const ringRadius = 114;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const shieldArc = (safeShield / 100) * ringCircumference;
  const coreOpacity = 0.25 + (safeHull / 100) * 0.75;
  const hullWidth = Math.max(0, Math.min(48, (safeHull / 100) * 48));

  return `
    <svg
      class="mech-svg mech-${state}${compact ? " is-compact" : ""}"
      viewBox="0 0 260 260"
      role="img"
      aria-label="Mech buddy in ${state} condition at level ${safeLevel}"
    >
      <defs>
        <linearGradient id="mechMetal" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#223047" />
          <stop offset="100%" stop-color="#111926" />
        </linearGradient>
        <linearGradient id="mechArmor" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#2b3d59" />
          <stop offset="100%" stop-color="#182334" />
        </linearGradient>
      </defs>

      <!-- Shield Ring (Armour = Shield) -->
      <circle
        class="mech-shield-track"
        cx="130"
        cy="132"
        r="${ringRadius}"
        fill="none"
        stroke="rgba(56, 189, 248, 0.12)"
        stroke-width="6"
      />
      <circle
        class="mech-shield-arc"
        cx="130"
        cy="132"
        r="${ringRadius}"
        fill="none"
        stroke-width="6"
        stroke-linecap="round"
        stroke-dasharray="${shieldArc.toFixed(1)} ${ringCircumference.toFixed(1)}"
        transform="rotate(-90 130 132)"
      />

      <!-- Coolant Power-Up Aura (Drinking) -->
      <g class="mech-coolant-aura" aria-hidden="true">
        <circle cx="130" cy="134" r="90" fill="none" stroke="#38bdf8" stroke-width="2" stroke-dasharray="10 8" />
        <path d="M52 170 L66 146 L76 164 M208 170 L194 146 L184 164" fill="none" stroke="#38bdf8" stroke-width="3" stroke-linecap="round" />
      </g>

      <!-- Main Chassis Group -->
      <g class="mech-body-group">
        <!-- Level 5: Aegis Halo Wings -->
        ${
          safeLevel >= 5
            ? `<g class="mech-part-wings" data-part="Aegis Halo Wings">
                <polygon points="74,98 28,68 42,118 76,124" fill="url(#mechArmor)" stroke="#38bdf8" stroke-width="2" />
                <polygon points="186,98 232,68 218,118 184,124" fill="url(#mechArmor)" stroke="#38bdf8" stroke-width="2" />
                <line x1="36" y1="84" x2="68" y2="108" stroke="#38bdf8" stroke-width="2" />
                <line x1="224" y1="84" x2="192" y2="108" stroke="#38bdf8" stroke-width="2" />
              </g>`
            : ""
        }

        <!-- Level 3: Dorsal Cooling Reactor Pods -->
        ${
          safeLevel >= 3
            ? `<g class="mech-part-reactor" data-part="Cooling Reactor">
                <rect x="74" y="92" width="16" height="44" rx="4" fill="#172334" stroke="#475569" stroke-width="2" />
                <rect x="170" y="92" width="16" height="44" rx="4" fill="#172334" stroke="#475569" stroke-width="2" />
                <line x1="77" y1="104" x2="87" y2="104" stroke="#38bdf8" stroke-width="2" />
                <line x1="77" y1="114" x2="87" y2="114" stroke="#38bdf8" stroke-width="2" />
                <line x1="173" y1="104" x2="183" y2="104" stroke="#38bdf8" stroke-width="2" />
                <line x1="173" y1="114" x2="183" y2="114" stroke="#38bdf8" stroke-width="2" />
              </g>`
            : ""
        }

        <!-- Lower Waist & Thruster Base -->
        <polygon points="104,174 156,174 148,198 112,198" fill="#162030" stroke="#334155" stroke-width="2" />
        <rect class="mech-thruster" x="114" y="198" width="12" height="10" rx="2" fill="#38bdf8" />
        <rect class="mech-thruster" x="134" y="198" width="12" height="10" rx="2" fill="#38bdf8" />

        <!-- Level 1: Core Torso Chassis -->
        <polygon points="86,104 174,104 162,174 98,174" fill="url(#mechMetal)" stroke="#475569" stroke-width="2.5" />
        <rect x="98" y="114" width="64" height="46" rx="8" fill="#0d1522" stroke="#2c3e58" stroke-width="1.5" />

        <!-- Chest Core Reactor (Health = Hull) -->
        <circle class="mech-core" cx="130" cy="134" r="14" opacity="${coreOpacity.toFixed(2)}" />
        <rect x="106" y="153" width="48" height="5" rx="2.5" fill="#1e293b" />
        <rect class="mech-hull-strip" x="106" y="153" width="${hullWidth.toFixed(1)}" height="5" rx="2.5" />

        <!-- Arms -->
        <rect x="70" y="122" width="16" height="44" rx="6" fill="url(#mechArmor)" stroke="#3b4d68" stroke-width="2" />
        <rect x="174" y="122" width="16" height="44" rx="6" fill="url(#mechArmor)" stroke="#3b4d68" stroke-width="2" />

        <!-- Level 2: Shoulder Pauldrons -->
        ${
          safeLevel >= 2
            ? `<g class="mech-part-pauldrons" data-part="Shoulder Pauldrons">
                <polygon points="56,120 90,100 94,128 60,134" fill="url(#mechArmor)" stroke="#64748b" stroke-width="2" />
                <polygon points="204,120 170,100 166,128 200,134" fill="url(#mechArmor)" stroke="#64748b" stroke-width="2" />
              </g>`
            : `<g>
                <circle cx="78" cy="118" r="10" fill="#1e2b3e" stroke="#475569" stroke-width="2" />
                <circle cx="182" cy="118" r="10" fill="#1e2b3e" stroke="#475569" stroke-width="2" />
              </g>`
        }

        <!-- Head Unit -->
        <g class="mech-head-group">
          <rect x="100" y="54" width="60" height="44" rx="12" fill="url(#mechArmor)" stroke="#475569" stroke-width="2.5" />
          <rect x="108" y="64" width="44" height="20" rx="6" fill="#09101a" stroke="#1e293b" stroke-width="1.5" />

          <!-- Visor Eyes (state dependent via CSS) -->
          <rect class="mech-eye mech-eye-left" x="115" y="69" width="11" height="10" rx="3" />
          <rect class="mech-eye mech-eye-right" x="134" y="69" width="11" height="10" rx="3" />
          <!-- Sleepy eyelids -->
          <rect class="mech-eyelid" x="114" y="68" width="13" height="6" rx="2" fill="#09101a" />
          <rect class="mech-eyelid" x="133" y="68" width="13" height="6" rx="2" fill="#09101a" />

          <!-- Level 4: Targeting Visor & Antenna Array -->
          ${
            safeLevel >= 4
              ? `<g class="mech-part-visor" data-part="Targeting Visor">
                  <rect x="156" y="42" width="4" height="22" rx="2" fill="#38bdf8" />
                  <circle cx="158" cy="40" r="4" fill="#38bdf8" />
                  <path d="M104 60 L156 60" stroke="#38bdf8" stroke-width="2" stroke-dasharray="4 3" />
                </g>`
              : `<rect x="128" y="46" width="4" height="10" rx="2" fill="#475569" />`
          }
        </g>

        <!-- Hurt Electric Sparks -->
        <g class="mech-sparks" aria-hidden="true">
          <polyline points="68,84 80,74 74,64 90,56" fill="none" stroke="#ef4444" stroke-width="2.5" stroke-linecap="round" />
          <polyline points="192,150 180,142 186,132 172,124" fill="none" stroke="#f59e0b" stroke-width="2.5" stroke-linecap="round" />
          <polyline points="194,76 178,66 184,56" fill="none" stroke="#ef4444" stroke-width="2.5" stroke-linecap="round" />
        </g>
      </g>
    </svg>
  `;
}
