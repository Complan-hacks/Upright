import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_COACH_MODEL,
  handleCoachRequest,
  validateCoachPayload,
} from "../api/coach.js";
import {
  SessionCoachController,
  buildCoachMetrics,
  buildStandardCoachTip,
} from "../src/coach.js";
import { SessionStatsTracker } from "../src/session.js";

const VALID_NUMBERS = {
  durationSec: 185,
  uprightPct: 84,
  slouchCount: 2,
  drinks: 1,
  longestUprightSec: 95,
  eyeWarnings: 0,
};

test("api/coach rejects non-numeric fields, images, personal details, missing fields, and GET", async () => {
  const getRes = await handleCoachRequest(
    new Request("https://example.com/api/coach", { method: "GET" }),
  );
  assert.equal(getRes.status, 405);

  const rejectedPayloads = [
    { ...VALID_NUMBERS, image: "data:image/png;base64,abc" },
    { ...VALID_NUMBERS, video: "blob:xyz" },
    { ...VALID_NUMBERS, name: "Alex" },
    { ...VALID_NUMBERS, durationSec: "185" },
    { durationSec: 60, uprightPct: 80 },
    { ...VALID_NUMBERS, uprightPct: 140 },
    { ...VALID_NUMBERS, drinks: -1 },
    [1, 2, 3],
  ];

  for (const payload of rejectedPayloads) {
    assert.equal(validateCoachPayload(payload).ok, false);
    const res = await handleCoachRequest(
      new Request("https://example.com/api/coach", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }),
      { env: { GEMINI_API_KEY: "test-key" } },
    );
    assert.equal(res.status, 400);
  }
});

test("api/coach calls Gemini REST with x-goog-api-key, GEMINI_MODEL, and numbers only", async () => {
  let calledUrl = "";
  let calledHeaders = null;
  let calledBody = null;

  const mockFetch = async (url, init) => {
    calledUrl = url;
    calledHeaders = init.headers;
    calledBody = JSON.parse(init.body);
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: "Great focus keeping 84% upright posture today. Having a drink kept your armour fresh too. Next mission, aim to beat your 95s upright stretch.",
                },
              ],
            },
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  const res = await handleCoachRequest(
    new Request("https://example.com/api/coach", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(VALID_NUMBERS),
    }),
    {
      env: {
        GEMINI_API_KEY: "secret-demo-key",
        GEMINI_MODEL: DEFAULT_COACH_MODEL,
      },
      fetchFn: mockFetch,
    },
  );

  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.source, "ai");
  assert.equal(data.model, DEFAULT_COACH_MODEL);
  assert.ok(data.tip.includes("95s upright stretch"));
  assert.ok(calledUrl.includes(`/models/${DEFAULT_COACH_MODEL}:generateContent`));
  assert.equal(calledHeaders["x-goog-api-key"], "secret-demo-key");
  const sentPrompt = calledBody.contents[0].parts[0].text;
  assert.ok(sentPrompt.includes("upright=84%"));
  assert.ok(sentPrompt.includes("eyeWarnings=0"));
});

test("SessionCoachController caps at one call per session and falls back cleanly with standard label", async () => {
  const rawSummary = {
    id: "sess-1",
    mode: "demo",
    durationMs: 92000,
    uprightPct: 88,
    slouchCount: 1,
    drinks: 1,
    longestUprightMs: 48000,
    eyeWarnings: 1,
    finalCondition: "happy",
  };

  const metrics = buildCoachMetrics(rawSummary);
  assert.deepEqual(metrics, {
    durationSec: 92,
    uprightPct: 88,
    slouchCount: 1,
    drinks: 1,
    longestUprightSec: 48,
    eyeWarnings: 1,
  });

  // 1. Offline returns labelled standard tip without fetch
  let fetchCalls = 0;
  const offlineCoach = new SessionCoachController({
    isOnline: () => false,
    fetchFn: async () => {
      fetchCalls += 1;
      return new Response("{}");
    },
  });
  const offRes = await offlineCoach.requestTip(rawSummary);
  assert.equal(fetchCalls, 0);
  assert.equal(offRes.source, "standard");
  assert.match(offRes.label, /Standard/i);
  assert.ok(offRes.text.includes("Goal for next mission"));

  // 2. Timeout (> 8s) returns labelled standard tip
  const slowCoach = new SessionCoachController({
    timeoutMs: 15,
    fetchFn: (_url, { signal }) =>
      new Promise((_, reject) => {
        signal.addEventListener("abort", () => {
          const e = new Error("Aborted");
          e.name = "AbortError";
          reject(e);
        });
      }),
  });
  const timeoutRes = await slowCoach.requestTip({ ...rawSummary, id: "sess-timeout" });
  assert.equal(timeoutRes.source, "standard");
  assert.match(timeoutRes.label, /Standard/i);

  // 3. Successful AI call cached; second call on same session does not fetch again
  let aiFetchCount = 0;
  const onlineCoach = new SessionCoachController({
    fetchFn: async () => {
      aiFetchCount += 1;
      return new Response(
        JSON.stringify({
          source: "ai",
          model: DEFAULT_COACH_MODEL,
          tip: "Nice 88% upright session! Drinking water helped you stay charged. Next mission: aim for 0 eye warnings.",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
  });
  const firstAi = await onlineCoach.requestTip({ ...rawSummary, id: "sess-ai" });
  const secondAi = await onlineCoach.requestTip({ ...rawSummary, id: "sess-ai" });
  assert.equal(aiFetchCount, 1);
  assert.equal(firstAi.source, "ai");
  assert.equal(firstAi.label, "AI coach tip");
  assert.deepEqual(secondAi, firstAi);

  // Standard fallback tip helper check
  const fallback = buildStandardCoachTip({ ...metrics, drinks: 0 });
  assert.ok(fallback.includes("at least 1 sip of water"));
});

test("SessionStatsTracker counts eye warning transitions and sw.js excludes /api from caching", () => {
  const stats = new SessionStatsTracker();
  stats.start();
  const basePosture = {
    state: "GOOD",
    signal: "OK",
    frozen: false,
    damagePaused: false,
    lookingAway: false,
    enteredBad: false,
    streak: 0,
  };

  stats.update({ nowMs: 1000, postureSnapshot: basePosture, eyeWarn: false });
  stats.update({ nowMs: 1100, postureSnapshot: basePosture, eyeWarn: true });
  stats.update({ nowMs: 1200, postureSnapshot: basePosture, eyeWarn: true });
  stats.update({ nowMs: 1300, postureSnapshot: basePosture, eyeWarn: false });
  stats.update({ nowMs: 1400, postureSnapshot: basePosture, eyeWarn: true });
  assert.equal(stats.getSnapshot().eyeWarnings, 2);

  const swSrc = fs.readFileSync(path.resolve("public/sw.js"), "utf8");
  assert.ok(swSrc.includes('url.pathname.startsWith("/api/")'));
  assert.ok(swSrc.includes('url.pathname === "/api"'));
});
