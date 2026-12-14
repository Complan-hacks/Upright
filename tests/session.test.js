import test from "node:test";
import assert from "node:assert/strict";
import {
  SessionHistoryStore,
  SessionStatsTracker,
  SettingsStore,
  computeHistoryTrend,
} from "../src/session.js";
import {
  BUDDY_STATES,
  BuddySpeechController,
  renderMechBuddySvg,
  resolveBuddyState,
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

test("Mech buddy resolves all 7 states, renders level parts, and avoids consecutive duplicate speech lines", () => {
  assert.equal(
    resolveBuddyState({ postureSnapshot: { state: "MISSION_FAILED" } }),
    BUDDY_STATES.POWERED_DOWN,
  );
  assert.equal(
    resolveBuddyState({ postureSnapshot: { state: "BAD" }, drinkFlushActive: true }),
    BUDDY_STATES.DRINKING,
  );
  assert.equal(
    resolveBuddyState({ postureSnapshot: { state: "GOOD", damagePaused: true } }),
    BUDDY_STATES.IDLE,
  );
  assert.equal(
    resolveBuddyState({ postureSnapshot: { state: "GOOD", lookingAway: true } }),
    BUDDY_STATES.IDLE,
  );
  assert.equal(
    resolveBuddyState({ postureSnapshot: { state: "BAD" } }),
    BUDDY_STATES.HURT,
  );
  assert.equal(
    resolveBuddyState({ postureSnapshot: { state: "GOOD", straightenUp: true } }),
    BUDDY_STATES.WORRIED,
  );
  assert.equal(
    resolveBuddyState({ postureSnapshot: { state: "GOOD" }, blinkWarn: true, eyeRemindersEnabled: true }),
    BUDDY_STATES.SLEEPY,
  );
  assert.equal(
    resolveBuddyState({ postureSnapshot: { state: "GOOD" }, blinkWarn: true, eyeRemindersEnabled: false }),
    BUDDY_STATES.HAPPY,
  );

  const svgLv5 = renderMechBuddySvg({ state: BUDDY_STATES.HURT, level: 5 });
  assert.match(svgLv5, /mech-hurt/);
  assert.match(svgLv5, /Aegis Halo Wings/);

  const speech = new BuddySpeechController();
  const first = speech.getLine(BUDDY_STATES.HAPPY, 0, { minHoldMs: 0 });
  assert.equal(speech.getLine(BUDDY_STATES.HAPPY, 1000, { minHoldMs: 0 }), first);
  speech.getLine(BUDDY_STATES.WORRIED, 3000, { minHoldMs: 0 });
  const third = speech.getLine(BUDDY_STATES.HAPPY, 6000, { minHoldMs: 0 });
  assert.notEqual(third, first);
});
