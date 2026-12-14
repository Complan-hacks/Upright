import assert from "node:assert/strict";
import test from "node:test";
import { BlobPreconditionFailedError } from "@vercel/blob";
import {
  BEST_STREAK_STORAGE_KEY,
  PostureTracker,
} from "../src/posture.js";
import {
  PROGRESSION_STORAGE_KEY,
  ProgressionTracker,
} from "../src/progression.js";
import {
  HISTORY_STORAGE_KEY,
  SessionHistoryStore,
} from "../src/session.js";
import {
  PlayerProfileManager,
  sanitizePlayerName,
} from "../src/profile.js";
import { GlobalLeaderboardClient } from "../src/leaderboard.js";
import {
  handleLeaderboardRequest,
  validateLeaderboardPayload,
} from "../api/leaderboard.js";

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
  };
}

test("sanitizePlayerName validates length and cleans whitespace/unsafe chars", () => {
  assert.equal(sanitizePlayerName(" A ").ok, false);
  assert.equal(sanitizePlayerName("A".repeat(25)).ok, false);
  const clean = sanitizePlayerName("  Alice   <Dev>  ");
  assert.equal(clean.ok, true);
  assert.equal(clean.displayName, "Alice Dev");
  assert.equal(clean.key, "alice dev");
});

test("PlayerProfileManager isolates XP, best streak, and history per name and migrates legacy once", () => {
  const rawStorage = createMemoryStorage({
    [PROGRESSION_STORAGE_KEY]: JSON.stringify({ totalXp: 85, level: 2 }),
    [BEST_STREAK_STORAGE_KEY]: "4",
    [HISTORY_STORAGE_KEY]: JSON.stringify([
      { id: "legacy-1", mode: "demo", durationMs: 45000, uprightPct: 92, drinks: 2, xpEarned: 85, endLevel: 2 },
    ]),
  });

  const profiles = new PlayerProfileManager(rawStorage);
  assert.equal(profiles.hasActivePlayer(), false);

  // First login inherits legacy single-user progress cleanly
  const aliceLogin = profiles.login("Alice");
  assert.equal(aliceLogin.ok, true);
  assert.equal(aliceLogin.player.totalXp, 85);
  assert.equal(aliceLogin.player.bestStreak, 4);

  const prog = new ProgressionTracker(profiles.scopedStorage, "demo");
  const hist = new SessionHistoryStore(profiles.scopedStorage);
  const posture = new PostureTracker(profiles.scopedStorage, "demo");
  assert.equal(prog.getSnapshot().totalXp, 85);
  assert.equal(hist.list().length, 1);
  assert.equal(posture.bestStreak, 4);

  // Switching to Bob gives clean slate without Alice/legacy progress
  profiles.login("Bob");
  prog.reloadFromStorage();
  hist.reloadFromStorage();
  posture.reloadFromStorage();
  assert.equal(prog.getSnapshot().totalXp, 0);
  assert.equal(hist.list().length, 0);
  assert.equal(posture.bestStreak, 0);

  // Earn progress as Bob and verify it stays saved separately when switching back to Alice and reloading
  prog.update({ dtMs: 0, postureState: "GOOD", drinkTriggered: true, nowMs: 1000 });
  assert.equal(prog.getSnapshot().totalXp, 200); // Demo 10x drink
  profiles.recordCompletedMissionStats({ uprightMs: 30000, drinks: 1 });

  profiles.login("Alice");
  prog.reloadFromStorage();
  hist.reloadFromStorage();
  posture.reloadFromStorage();
  assert.equal(prog.getSnapshot().totalXp, 85);
  assert.equal(posture.bestStreak, 4);

  // Fresh manager instance remembers active player + all profiles
  const profilesReloaded = new PlayerProfileManager(rawStorage);
  assert.equal(profilesReloaded.getActivePlayer().displayName, "Alice");
  assert.equal(profilesReloaded.listProfiles().length, 2);
});

test("handleLeaderboardRequest validates inputs, computes levels server-side, ranks globally, and retries ETag conflict", async () => {
  assert.equal(validateLeaderboardPayload({ name: "X", totalXp: 10 }).ok, false);
  assert.equal(validateLeaderboardPayload({ name: "Alice", totalXp: -5 }).ok, false);

  let storedJson = null;
  let etagCounter = 0;
  let injectConflictOnce = true;

  const mockBlobApi = {
    async get() {
      if (!storedJson) return null;
      return {
        statusCode: 200,
        stream: new Response(storedJson).body,
        blob: { etag: `etag-${etagCounter}` },
      };
    },
    async put(_pathname, content) {
      if (injectConflictOnce && storedJson !== null) {
        injectConflictOnce = false;
        throw new BlobPreconditionFailedError();
      }
      storedJson = String(content);
      etagCounter += 1;
      return { pathname: _pathname, etag: `etag-${etagCounter}` };
    },
  };

  // Bob submits 160 XP (client tries forging level: 5, server corrects to Lv 3)
  const postBob = await handleLeaderboardRequest(
    new Request("https://upright.app/api/leaderboard", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Bob",
        totalXp: 160,
        level: 5,
        bestStreak: 2,
        totalUprightSec: 90,
        totalDrinks: 2,
        sessionsCount: 1,
      }),
    }),
    { env: { BLOB_READ_WRITE_TOKEN: "test-token" }, blobApi: mockBlobApi },
  );
  assert.equal(postBob.status, 200);
  const bobRes = await postBob.json();
  assert.equal(bobRes.entry.level, 3);
  assert.equal(bobRes.entry.rank, 1);

  // Alice submits 320 XP -> first put triggers BlobPreconditionFailedError retry, second succeeds as #1
  const postAlice = await handleLeaderboardRequest(
    new Request("https://upright.app/api/leaderboard", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Alice",
        totalXp: 320,
        bestStreak: 5,
        totalUprightSec: 210,
        totalDrinks: 5,
        sessionsCount: 3,
      }),
    }),
    { env: { BLOB_READ_WRITE_TOKEN: "test-token" }, blobApi: mockBlobApi },
  );
  assert.equal(postAlice.status, 200);
  const aliceRes = await postAlice.json();
  assert.equal(aliceRes.entry.rank, 1);
  assert.equal(aliceRes.totalPlayers, 2);

  // GET lookup by name finds Bob at #2
  const getRes = await handleLeaderboardRequest(
    new Request("https://upright.app/api/leaderboard?name=bob", { method: "GET" }),
    { env: { BLOB_READ_WRITE_TOKEN: "test-token" }, blobApi: mockBlobApi },
  );
  assert.equal(getRes.status, 200);
  const board = await getRes.json();
  assert.equal(board.entries[0].name, "Alice");
  assert.equal(board.playerEntry.name, "Bob");
  assert.equal(board.playerEntry.rank, 2);

  // Method check returns 405
  const delRes = await handleLeaderboardRequest(
    new Request("https://upright.app/api/leaderboard", { method: "DELETE" }),
    { env: { BLOB_READ_WRITE_TOKEN: "test-token" }, blobApi: mockBlobApi },
  );
  assert.equal(delRes.status, 405);
});

test("GlobalLeaderboardClient syncs remote progress onto fresh device and degrades gracefully offline", async () => {
  const storage = createMemoryStorage();
  const pm = new PlayerProfileManager(storage);
  pm.login("Alex");

  const clientOnline = new GlobalLeaderboardClient({
    profileManager: pm,
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          ok: true,
          source: "global",
          totalPlayers: 3,
          entry: {
            rank: 1,
            key: "alex",
            name: "Alex",
            totalXp: 340,
            level: 4,
            bestStreak: 6,
            totalUprightSec: 400,
            totalDrinks: 7,
            sessionsCount: 4,
          },
          entries: [
            { rank: 1, key: "alex", name: "Alex", totalXp: 340, level: 4, bestStreak: 6, totalUprightSec: 400 },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
  });

  const syncRes = await clientOnline.syncCurrentPlayer();
  assert.equal(syncRes.ok, true);
  assert.equal(syncRes.mergedRemote, true);
  assert.equal(pm.getActivePlayer().totalXp, 340);
  assert.equal(pm.getActivePlayer().bestStreak, 6);

  // Offline / failed network degrades to local device rankings without throwing
  const clientOffline = new GlobalLeaderboardClient({
    profileManager: pm,
    fetchFn: async () => {
      throw new Error("Network down");
    },
  });
  const offRes = await clientOffline.fetchLeaderboard();
  assert.equal(offRes.ok, false);
  assert.equal(offRes.source, "local");
  assert.equal(offRes.entries[0].name, "Alex");
  assert.equal(offRes.entries[0].totalXp, 340);
});

test("PlayerProfileManager carries over XP earned while browsing as guest into first named login", () => {
  const storage = createMemoryStorage();
  const pm = new PlayerProfileManager(storage);
  const prog = new ProgressionTracker(pm.scopedStorage, "demo");
  prog.update({ dtMs: 0, postureState: "GOOD", drinkTriggered: true, nowMs: 1000 });
  assert.equal(prog.getSnapshot().totalXp, 200);

  const loginRes = pm.login("Sura");
  assert.equal(loginRes.ok, true);
  assert.equal(loginRes.player.totalXp, 200);
  assert.equal(loginRes.player.level, 3);
  assert.equal(pm.getLeaderboardSubmissionPayload().totalXp, 200);
});
