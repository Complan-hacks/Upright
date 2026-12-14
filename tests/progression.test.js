import test from "node:test";
import assert from "node:assert/strict";
import {
  MECH_LEVELS,
  ProgressionTracker,
  computeLevelForXp,
  getLevelDetails,
} from "../src/progression.js";

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test("computeLevelForXp and getLevelDetails follow 60 / 150 / 300 / 500 XP thresholds and parts", () => {
  assert.equal(computeLevelForXp(0), 1);
  assert.equal(computeLevelForXp(59), 1);
  assert.equal(computeLevelForXp(60), 2);
  assert.equal(computeLevelForXp(149), 2);
  assert.equal(computeLevelForXp(150), 3);
  assert.equal(computeLevelForXp(299), 3);
  assert.equal(computeLevelForXp(300), 4);
  assert.equal(computeLevelForXp(499), 4);
  assert.equal(computeLevelForXp(500), 5);
  assert.equal(computeLevelForXp(900), 5);

  const lv3 = getLevelDetails(210);
  assert.equal(lv3.level, 3);
  assert.equal(lv3.nextLevel, 4);
  assert.equal(lv3.nextMinXp, 300);
  assert.deepEqual(lv3.unlockedParts, [
    MECH_LEVELS[0].part,
    MECH_LEVELS[1].part,
    MECH_LEVELS[2].part,
  ]);
});

test("grants +1 XP per 10s upright and blocks XP during paused, looking away, no signal, or BAD", () => {
  const storage = makeMemoryStorage();
  const prog = new ProgressionTracker(storage);
  prog.startMission();

  // 9.5s upright -> 0 XP
  for (let i = 1; i <= 95; i++) {
    const res = prog.update({ dtMs: 100, postureState: "GOOD", nowMs: i * 100 });
    assert.equal(res.xpEvents.length, 0);
  }

  // Next 0.5s completes 10s -> +1 XP
  let out;
  for (let i = 96; i <= 100; i++) {
    out = prog.update({ dtMs: 100, postureState: "GOOD", nowMs: i * 100 });
  }
  assert.equal(out.totalXp, 1);
  assert.equal(out.sessionXpEarned, 1);
  assert.equal(out.xpEvents.length, 1);
  assert.equal(out.xpEvents[0].amount, 1);

  // Paused, looking away, frozen (NO SIGNAL), BAD -> ZERO upright XP accumulated even over 25s
  for (const flags of [
    { damagePaused: true },
    { lookingAway: true },
    { frozen: true },
    { postureState: "BAD" },
  ]) {
    for (let i = 0; i < 100; i++) {
      const r = prog.update({
        dtMs: 100,
        postureState: flags.postureState || "GOOD",
        damagePaused: Boolean(flags.damagePaused),
        lookingAway: Boolean(flags.lookingAway),
        frozen: Boolean(flags.frozen),
        nowMs: 20000 + i * 100,
      });
      assert.equal(r.totalXp, 1);
    }
  }
});

test("drink awards +20 XP, eye warning clear awards +5 XP once per 5 min, levels persist in localStorage", () => {
  const storage = makeMemoryStorage();
  const prog = new ProgressionTracker(storage);
  prog.startMission();

  // 3 drinks -> +60 XP -> Level 2 unlocked ("Shoulder Pauldrons")
  let res = prog.update({ dtMs: 100, drinkTriggered: true, nowMs: 1000 });
  assert.equal(res.totalXp, 20);
  assert.equal(res.level, 1);

  res = prog.update({ dtMs: 100, drinkTriggered: true, nowMs: 32000 });
  assert.equal(res.totalXp, 40);
  assert.equal(res.level, 1);

  res = prog.update({ dtMs: 100, drinkTriggered: true, nowMs: 65000 });
  assert.equal(res.totalXp, 60);
  assert.equal(res.level, 2);
  assert.equal(res.leveledUp, true);
  assert.equal(res.unlockedPart, "Shoulder Pauldrons");

  // Eye warning clears at t=80s -> +5 XP (total 65)
  prog.update({ dtMs: 100, eyeWarn: true, nowMs: 79000 });
  res = prog.update({ dtMs: 100, eyeWarn: false, nowMs: 80000 });
  assert.equal(res.totalXp, 65);
  assert.equal(res.xpEvents[0].amount, 5);

  // Second eye warning clears at t=200s (< 5 min after 80s) -> blocked (still 65)
  prog.update({ dtMs: 100, eyeWarn: true, nowMs: 199000 });
  res = prog.update({ dtMs: 100, eyeWarn: false, nowMs: 200000 });
  assert.equal(res.totalXp, 65);
  assert.equal(res.xpEvents.length, 0);

  // Third eye warning clears at t=380s (>= 5 min = 300s after 80s) -> +5 XP (total 70)
  prog.update({ dtMs: 100, eyeWarn: true, nowMs: 379000 });
  res = prog.update({ dtMs: 100, eyeWarn: false, nowMs: 380000 });
  assert.equal(res.totalXp, 70);

  // Reload from localStorage
  const reloaded = new ProgressionTracker(storage);
  assert.equal(reloaded.getSnapshot().totalXp, 70);
  assert.equal(reloaded.getSnapshot().level, 2);
});

test("Demo mode gives 10x XP clearly tagged while Work mode gives 1x XP", () => {
  const demoProg = new ProgressionTracker(makeMemoryStorage(), "demo");
  demoProg.startMission({ mode: "demo" });
  assert.equal(demoProg.getSnapshot().xpMultiplier, 10);

  // 10s upright in Demo = +10 XP
  let res;
  for (let i = 1; i <= 100; i++) {
    res = demoProg.update({ dtMs: 100, postureState: "GOOD", nowMs: i * 100 });
  }
  assert.equal(res.totalXp, 10);
  assert.equal(res.xpEvents[0].multiplier, 10);

  // Drink in Demo = +200 XP -> jumps cleanly to Lv 3 (>= 150 XP)
  res = demoProg.update({ dtMs: 100, drinkTriggered: true, nowMs: 12000 });
  assert.equal(res.totalXp, 210);
  assert.equal(res.level, 3);
  assert.equal(res.xpEvents[0].amount, 200);

  // Eye clear in Demo = +50 XP
  demoProg.update({ dtMs: 100, eyeWarn: true, nowMs: 15000 });
  res = demoProg.update({ dtMs: 100, eyeWarn: false, nowMs: 16000 });
  assert.equal(res.totalXp, 260);
});
