import {
  BlobNotFoundError,
  BlobPreconditionFailedError,
  get as blobGet,
  put as blobPut,
} from "@vercel/blob";

export const LEADERBOARD_BLOB_PATH = "leaderboard/v1/board.json";
export const MAX_LEADERBOARD_STORED = 500;
export const TOP_LEADERBOARD_RETURN = 50;
export const MAX_WRITE_RETRIES = 4;

const LEVEL_THRESHOLDS = [
  { level: 1, minXp: 0 },
  { level: 2, minXp: 60 },
  { level: 3, minXp: 150 },
  { level: 4, minXp: 300 },
  { level: 5, minXp: 500 },
];

export function computeLevelFromXp(totalXp) {
  const xp = Math.max(0, Math.floor(Number(totalXp) || 0));
  let level = 1;
  for (const tier of LEVEL_THRESHOLDS) {
    if (xp >= tier.minXp) level = tier.level;
  }
  return level;
}

export function normalizePlayerName(raw) {
  const displayName = String(raw || "")
    .replace(/[\u0000-\u001F\u007F<>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (displayName.length < 2 || displayName.length > 24) {
    return null;
  }
  return {
    displayName,
    key: displayName.toLowerCase(),
  };
}

function clampInt(val, min, max) {
  if (typeof val !== "number" || !Number.isFinite(val)) return null;
  if (val < min || val > max) return null;
  return Math.round(val);
}

export function validateLeaderboardPayload(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Payload must be a JSON object." };
  }

  const nameInfo = normalizePlayerName(body.name);
  if (!nameInfo) {
    return { ok: false, error: "Player name must be 2 to 24 characters." };
  }

  const totalXp = clampInt(body.totalXp, 0, 10_000_000);
  const bestStreak = clampInt(body.bestStreak ?? 0, 0, 10_000);
  const totalUprightSec = clampInt(body.totalUprightSec ?? 0, 0, 100_000_000);
  const totalDrinks = clampInt(body.totalDrinks ?? 0, 0, 100_000);
  const sessionsCount = clampInt(body.sessionsCount ?? 0, 0, 100_000);

  if (
    totalXp === null ||
    bestStreak === null ||
    totalUprightSec === null ||
    totalDrinks === null ||
    sessionsCount === null
  ) {
    return { ok: false, error: "Numeric player stats are invalid or out of range." };
  }

  return {
    ok: true,
    entry: {
      key: nameInfo.key,
      name: nameInfo.displayName,
      totalXp,
      level: computeLevelFromXp(totalXp),
      bestStreak,
      totalUprightSec,
      totalDrinks,
      sessionsCount,
    },
  };
}

export function sortAndRankEntries(entries) {
  const safe = Array.isArray(entries) ? [...entries] : [];
  safe.sort((a, b) => {
    if ((b.totalXp || 0) !== (a.totalXp || 0)) {
      return (b.totalXp || 0) - (a.totalXp || 0);
    }
    if ((b.bestStreak || 0) !== (a.bestStreak || 0)) {
      return (b.bestStreak || 0) - (a.bestStreak || 0);
    }
    if ((b.totalUprightSec || 0) !== (a.totalUprightSec || 0)) {
      return (b.totalUprightSec || 0) - (a.totalUprightSec || 0);
    }
    return Date.parse(a.updatedAtIso || 0) - Date.parse(b.updatedAtIso || 0);
  });

  return safe.map((entry, idx) => ({
    rank: idx + 1,
    key: String(entry.key || normalizePlayerName(entry.name)?.key || ""),
    name: String(entry.name || "Player"),
    totalXp: Math.max(0, Math.floor(Number(entry.totalXp) || 0)),
    level: computeLevelFromXp(entry.totalXp || 0),
    bestStreak: Math.max(0, Math.floor(Number(entry.bestStreak) || 0)),
    totalUprightSec: Math.max(0, Math.floor(Number(entry.totalUprightSec) || 0)),
    totalDrinks: Math.max(0, Math.floor(Number(entry.totalDrinks) || 0)),
    sessionsCount: Math.max(0, Math.floor(Number(entry.sessionsCount) || 0)),
    updatedAtIso: entry.updatedAtIso || "",
  }));
}

function mergePlayerEntry(existing, incoming) {
  const nowIso = new Date().toISOString();
  if (!existing) {
    return {
      ...incoming,
      updatedAtIso: nowIso,
    };
  }
  const mergedXp = Math.max(existing.totalXp || 0, incoming.totalXp || 0);
  return {
    key: incoming.key,
    name: incoming.name,
    totalXp: mergedXp,
    level: computeLevelFromXp(mergedXp),
    bestStreak: Math.max(existing.bestStreak || 0, incoming.bestStreak || 0),
    totalUprightSec: Math.max(
      existing.totalUprightSec || 0,
      incoming.totalUprightSec || 0,
    ),
    totalDrinks: Math.max(existing.totalDrinks || 0, incoming.totalDrinks || 0),
    sessionsCount: Math.max(
      existing.sessionsCount || 0,
      incoming.sessionsCount || 0,
    ),
    updatedAtIso: nowIso,
  };
}

function jsonResponse(payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

async function readBoardFromBlob({ getFn, token }) {
  try {
    const result = await getFn(LEADERBOARD_BLOB_PATH, {
      access: "private",
      ...(token ? { token } : {}),
    });
    if (!result || result.statusCode !== 200 || !result.stream) {
      return { entries: [], etag: null };
    }
    const text = await new Response(result.stream).text();
    const parsed = text ? JSON.parse(text) : {};
    return {
      entries: Array.isArray(parsed?.entries) ? parsed.entries : [],
      etag: result.blob?.etag || null,
    };
  } catch (err) {
    if (err instanceof BlobNotFoundError || err?.name === "BlobNotFoundError") {
      return { entries: [], etag: null };
    }
    throw err;
  }
}

export async function handleLeaderboardRequest(
  request,
  {
    env = process.env,
    blobApi = { get: blobGet, put: blobPut },
  } = {},
) {
  const token = String(env?.BLOB_READ_WRITE_TOKEN || "").trim();
  const hasCustomBlobApi = blobApi.get !== blobGet || blobApi.put !== blobPut;
  if (!token && !hasCustomBlobApi) {
    return jsonResponse(
      { error: "Leaderboard storage not configured." },
      503,
    );
  }

  const getFn = blobApi.get || blobGet;
  const putFn = blobApi.put || blobPut;

  if (request.method === "GET") {
    try {
      const url = new URL(request.url, "https://upright.local");
      const queryName = url.searchParams.get("name");
      const lookup = queryName ? normalizePlayerName(queryName) : null;

      const { entries } = await readBoardFromBlob({ getFn, token });
      const ranked = sortAndRankEntries(entries);
      const playerEntry = lookup
        ? ranked.find((item) => item.key === lookup.key) || null
        : null;

      return jsonResponse({
        source: "global",
        totalPlayers: ranked.length,
        entries: ranked.slice(0, TOP_LEADERBOARD_RETURN),
        playerEntry,
      });
    } catch {
      return jsonResponse(
        { error: "Unable to load global leaderboard." },
        502,
      );
    }
  }

  if (request.method === "POST") {
    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: "Invalid JSON body." }, 400);
    }

    const validated = validateLeaderboardPayload(body);
    if (!validated.ok) {
      return jsonResponse({ error: validated.error }, 400);
    }

    for (let attempt = 0; attempt < MAX_WRITE_RETRIES; attempt += 1) {
      try {
        const { entries, etag } = await readBoardFromBlob({ getFn, token });
        const byKey = new Map();
        for (const item of entries) {
          const itemName = normalizePlayerName(item?.name);
          const k = item?.key || itemName?.key;
          if (k) {
            byKey.set(k, item);
          }
        }

        const merged = mergePlayerEntry(byKey.get(validated.entry.key), validated.entry);
        byKey.set(validated.entry.key, merged);

        const ranked = sortAndRankEntries([...byKey.values()]).slice(
          0,
          MAX_LEADERBOARD_STORED,
        );

        await putFn(
          LEADERBOARD_BLOB_PATH,
          JSON.stringify({
            updatedAtIso: new Date().toISOString(),
            entries: ranked.map(({ rank: _rank, ...rest }) => rest),
          }),
          {
            access: "private",
            contentType: "application/json",
            allowOverwrite: true,
            ...(etag ? { ifMatch: etag } : {}),
            ...(token ? { token } : {}),
          },
        );

        const savedEntry =
          ranked.find((item) => item.key === validated.entry.key) || null;
        return jsonResponse({
          ok: true,
          source: "global",
          totalPlayers: ranked.length,
          entry: savedEntry,
          entries: ranked.slice(0, TOP_LEADERBOARD_RETURN),
        });
      } catch (err) {
        const isConflict =
          err instanceof BlobPreconditionFailedError ||
          err?.name === "BlobPreconditionFailedError";
        if (isConflict && attempt < MAX_WRITE_RETRIES - 1) {
          continue;
        }
        return jsonResponse(
          { error: "Unable to save score to global leaderboard." },
          502,
        );
      }
    }
  }

  return jsonResponse(
    { error: "Method not allowed." },
    405,
    { Allow: "GET, POST" },
  );
}

export default {
  async fetch(request) {
    return handleLeaderboardRequest(request);
  },
};
