import test from "node:test";
import assert from "node:assert/strict";
import {
  MISSION_GOALS,
  MissionGoalTracker,
  SessionHistoryStore,
  SessionStatsTracker,
  SettingsStore,
  computeHistoryTrend,
} from "../src/session.js";
import {
  BUDDY_STATES,
  BotReactionTracker,
  BuddySpeechController,
  MOOD_SPEECH_LINES,
  renderFallbackBotMarkup,
  resolveBuddyState,
  resolveHealthMood,
} from "../src/buddy.js";

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test("SessionStatsTracker tracks duration, % upright, slouch count, drinks, and longest upright stretch", () => {
  const stats = new SessionStatsTracker();
  stats.start();

  let t = 0;
  // 8s upright
  for (let i = 0; i < 80; i++) {
    t += 100;
    stats.update({
      nowMs: t,
      postureSnapshot: { state: "GOOD", signal: "OK", frozen: false, damagePaused: false, lookingAway: false, enteredBad: false, streak: 0 },
    });
  }

  // Enter BAD once, stay BAD 2s
  for (let i = 0; i < 20; i++) {
    t += 100;
    stats.update({
      nowMs: t,
      postureSnapshot: { state: "BAD", signal: "OK", frozen: false, damagePaused: false, lookingAway: false, enteredBad: i === 0, streak: 0 },
    });
  }

  // Recover upright for 12s + 1 drink
  for (let i = 0; i < 120; i++) {
    t += 100;
    stats.update({
      nowMs: t,
      postureSnapshot: { state: "GOOD", signal: "OK", frozen: false, damagePaused: false, lookingAway: false, enteredBad: false, streak: 1 },
    });
  }

  const snap = stats.getSnapshot();
  assert.equal(snap.durationMs, 21900); // first tick initializes baseline timestamp -> 219 * 100ms
  assert.equal(snap.slouchCount, 1);
  assert.equal(snap.drinks, 1);
  assert.equal(snap.longestUprightMs, 12000);
  assert.equal(snap.uprightPct, Math.round((19900 / 21900) * 100));
});

test("SessionHistoryStore persists sessions, computes trend, and clears data cleanly", () => {
  const storage = makeMemoryStorage();
  const store = new SessionHistoryStore(storage);

  assert.equal(store.getTrend().direction, "insufficient");

  store.recordSession({
    endedAtIso: "2026-12-14T10:00:00Z",
    durationMs: 60000,
    uprightPct: 60,
    slouchCount: 2,
    drinks: 1,
    longestUprightMs: 30000,
    xpEarned: 25,
    endLevel: 1,
    finalCondition: "happy",
  });
  store.recordSession({
    endedAtIso: "2026-12-14T11:00:00Z",
    durationMs: 60000,
    uprightPct: 90,
    slouchCount: 0,
    drinks: 2,
    longestUprightMs: 60000,
    xpEarned: 46,
    endLevel: 2,
    finalCondition: "happy",
  });

  const reloaded = new SessionHistoryStore(storage);
  assert.equal(reloaded.list().length, 2);
  assert.equal(reloaded.getTrend().direction, "up");
  assert.equal(reloaded.getTrend().deltaPct, 30);

  assert.equal(
    computeHistoryTrend([
      { endedAtIso: "2026-12-14T09:00:00Z", uprightPct: 92 },
      { endedAtIso: "2026-12-14T10:00:00Z", uprightPct: 55 },
    ]).direction,
    "down",
  );

  reloaded.clear();
  assert.equal(reloaded.list().length, 0);
  assert.equal(new SessionHistoryStore(storage).list().length, 0);
});

test("SettingsStore persists mode, sound, volume, eye reminders, and debug panel", () => {
  const storage = makeMemoryStorage();
  const settings = new SettingsStore(storage);
  settings.update({
    mode: "work",
    soundEnabled: false,
    volume: 0.35,
    eyeRemindersEnabled: false,
    debugPanelEnabled: true,
  });

  const reloaded = new SettingsStore(storage).get();
  assert.deepEqual(reloaded, {
    mode: "work",
    soundEnabled: false,
    volume: 0.35,
    eyeRemindersEnabled: false,
    debugPanelEnabled: true,
  });
});

test("Bot moods resolve health bands + event overrides cleanly and fallback face renders", () => {
  // Health bands
  assert.equal(resolveHealthMood(100), BUDDY_STATES.HAPPY);
  assert.equal(resolveHealthMood(80), BUDDY_STATES.HAPPY);
  assert.equal(resolveHealthMood(79), BUDDY_STATES.WORRIED);
  assert.equal(resolveHealthMood(50), BUDDY_STATES.WORRIED);
  assert.equal(resolveHealthMood(49), BUDDY_STATES.SAD);
  assert.equal(resolveHealthMood(20), BUDDY_STATES.SAD);
  assert.equal(resolveHealthMood(19), BUDDY_STATES.DIZZY);
  assert.equal(resolveHealthMood(1), BUDDY_STATES.DIZZY);
  assert.equal(resolveHealthMood(0), BUDDY_STATES.POWERED_DOWN);

  // Event & status overrides
  assert.equal(
    resolveBuddyState({ postureSnapshot: { state: "MISSION_FAILED", hull: 0 } }),
    BUDDY_STATES.POWERED_DOWN,
  );
  assert.equal(
    resolveBuddyState({ postureSnapshot: { state: "GOOD", hull: 90 }, levelUpActive: true }),
    BUDDY_STATES.LEVEL_UP,
  );
  assert.equal(
    resolveBuddyState({ postureSnapshot: { state: "BAD", hull: 60 }, drinkFlushActive: true }),
    BUDDY_STATES.DRINKING,
  );
  assert.equal(
    resolveBuddyState({ postureSnapshot: { state: "GOOD", hull: 90, damagePaused: true } }),
    BUDDY_STATES.CURIOUS,
  );
  assert.equal(
    resolveBuddyState({ postureSnapshot: { state: "GOOD", hull: 90, lookingAway: true } }),
    BUDDY_STATES.CURIOUS,
  );
  assert.equal(
    resolveBuddyState({ postureSnapshot: { state: "GOOD", hull: 90 }, manualPaused: true }),
    BUDDY_STATES.CURIOUS,
  );
  assert.equal(
    resolveBuddyState({ postureSnapshot: { state: "GOOD", hull: 90, straightenUp: true } }),
    BUDDY_STATES.NERVOUS,
  );
  assert.equal(
    resolveBuddyState({ postureSnapshot: { state: "GOOD", hull: 90 }, blinkWarn: true, eyeRemindersEnabled: true }),
    BUDDY_STATES.SLEEPY,
  );
  assert.equal(
    resolveBuddyState({ postureSnapshot: { state: "GOOD", hull: 90 }, blinkWarn: true, eyeRemindersEnabled: false }),
    BUDDY_STATES.HAPPY,
  );
  assert.equal(
    resolveBuddyState({ postureSnapshot: { state: "BAD", hull: 35 } }),
    BUDDY_STATES.SAD,
  );

  const fallback = renderFallbackBotMarkup({ state: BUDDY_STATES.DIZZY, level: 4, shield: 12, hull: 15 });
  assert.match(fallback, /fallback-bot/);
  assert.match(fallback, /LV 4/);
});

test("BotReactionTracker emits -1 flinches, +1 gains, and 10-point loss speech milestones", () => {
  const rx = new BotReactionTracker();
  rx.reset(100, 100);

  let ev = rx.update({ shield: 99, hull: 100 });
  assert.equal(ev.flinch, true);
  assert.equal(ev.reactions[0].label, "-1");
  assert.equal(ev.damageMilestoneCrossed, false);

  // Reach 10 total lost points -> crosses speech milestone
  for (let s = 98; s >= 90; s--) {
    ev = rx.update({ shield: s, hull: 100 });
  }
  assert.equal(ev.totalPointsLost, 10);
  assert.equal(ev.damageMilestoneCrossed, true);

  // Gain +1 hull
  ev = rx.update({ shield: 90, hull: 101 });
  assert.equal(ev.flinch, false);
  assert.equal(ev.reactions[0].label, "+1");
});

test("BuddySpeechController has >= 4 quoted lines per mood, >= 3s spacing, and never repeats consecutively", () => {
  for (const mood of Object.values(BUDDY_STATES)) {
    assert.ok(Array.isArray(MOOD_SPEECH_LINES[mood]));
    assert.ok(MOOD_SPEECH_LINES[mood].length >= 4, `${mood} needs >= 4 lines`);
  }

  const speech = new BuddySpeechController();
  const first = speech.update(BUDDY_STATES.HAPPY, { nowMs: 0 });
  assert.match(first, /^".+"$/);

  // Mood change at 1.5s (< 3s) does not interrupt before 3s cooldown
  const blocked = speech.update(BUDDY_STATES.NERVOUS, { nowMs: 1500 });
  assert.equal(blocked, first);

  // Mood change at 3.0s speaks new quoted line
  const second = speech.update(BUDDY_STATES.NERVOUS, { nowMs: 3000 });
  assert.match(second, /^".+"$/);
  assert.notEqual(second, first);

  // 10-point loss milestone at 6.5s speaks without repeating previous line
  const third = speech.update(BUDDY_STATES.WORRIED, { nowMs: 6500, damageMilestoneCrossed: true });
  assert.notEqual(third, second);

  // Repeating back into HAPPY cycles lines without repeating the exact last line
  const fourth = speech.update(BUDDY_STATES.HAPPY, { nowMs: 10000 });
  assert.notEqual(fourth, first);
  assert.notEqual(fourth, third);
});

test("MissionGoalTracker tracks upright + drink goal and detects victory for Demo and Work modes", () => {
  const goal = new MissionGoalTracker("work");
  goal.start("work");
  assert.equal(goal.getSnapshot().uprightTargetMs, MISSION_GOALS.work.uprightTargetMs);
  assert.match(goal.getSnapshot().label, /3 minutes and drink once/);

  // Upright 180s alone is not victory until drink >= 1
  let g = goal.update({ uprightMs: 180000, drinks: 0 });
  assert.equal(g.uprightDone, true);
  assert.equal(g.drinksDone, false);
  assert.equal(g.achieved, false);
  assert.equal(g.justAchieved, false);

  // Drink once -> triggers victory exactly once
  g = goal.update({ uprightMs: 180000, drinks: 1 });
  assert.equal(g.achieved, true);
  assert.equal(g.justAchieved, true);
  assert.equal(g.progressPct, 100);

  // Subsequent ticks do not re-trigger justAchieved
  g = goal.update({ uprightMs: 190000, drinks: 2 });
  assert.equal(g.achieved, true);
  assert.equal(g.justAchieved, false);
});
