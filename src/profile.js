import { BEST_STREAK_STORAGE_KEY } from "./posture.js";
import { computeLevelForXp, PROGRESSION_STORAGE_KEY } from "./progression.js";
import { HISTORY_STORAGE_KEY } from "./session.js";

export const PROFILES_STORAGE_KEY = "upright_profiles_v1";
export const ACTIVE_PLAYER_STORAGE_KEY = "upright_active_player_v1";
export const MIN_PLAYER_NAME_LEN = 2;
export const MAX_PLAYER_NAME_LEN = 24;

function getDefaultStorage() {
  try {
    return typeof globalThis !== "undefined" && globalThis.localStorage
      ? globalThis.localStorage
      : null;
  } catch {
    return null;
  }
}

export function sanitizePlayerName(raw) {
  const cleaned = String(raw || "")
    .replace(/[\u0000-\u001F\u007F<>]/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned || cleaned.length < MIN_PLAYER_NAME_LEN) {
    return {
      ok: false,
      displayName: "",
      key: "",
      error: `Please enter at least ${MIN_PLAYER_NAME_LEN} characters.`,
    };
  }
  if (cleaned.length > MAX_PLAYER_NAME_LEN) {
    return {
      ok: false,
      displayName: "",
      key: "",
      error: `Keep your name within ${MAX_PLAYER_NAME_LEN} characters.`,
    };
  }
  return {
    ok: true,
    displayName: cleaned,
    key: cleaned.toLowerCase(),
    error: "",
  };
}

export function normalizePlayerKey(raw) {
  const parsed = sanitizePlayerName(raw);
  return parsed.ok ? parsed.key : "";
}

function summarizeSessions(sessions) {
  if (!Array.isArray(sessions)) {
    return { totalUprightMs: 0, totalDrinks: 0, sessionsCount: 0 };
  }
  let totalUprightMs = 0;
  let totalDrinks = 0;
  for (const s of sessions) {
    totalUprightMs += Math.max(0, Math.round(Number(s?.uprightMs) || 0));
    const inferredUpright =
      s?.uprightMs == null && s?.durationMs != null && s?.uprightPct != null
        ? Math.round((Number(s.durationMs) * Number(s.uprightPct)) / 100)
        : 0;
    if (s?.uprightMs == null) {
      totalUprightMs += Math.max(0, inferredUpright);
    }
    totalDrinks += Math.max(0, Math.round(Number(s?.drinks) || 0));
  }
  return {
    totalUprightMs,
    totalDrinks,
    sessionsCount: sessions.length,
  };
}

function createEmptyPlayer(displayName, key) {
  return {
    displayName,
    key,
    totalXp: 0,
    level: 1,
    bestStreak: 0,
    totalUprightMs: 0,
    totalDrinks: 0,
    sessionsCount: 0,
    sessions: [],
    updatedAtIso: new Date().toISOString(),
  };
}

export class PlayerProfileManager {
  constructor(storage = getDefaultStorage()) {
    this.backingStorage = storage;
    this.guestCache = new Map();
    this.data = this.#loadStore();
    this.activeKey = this.#loadActiveKey();
    this.scopedStorage = this.#createScopedStorage();
  }

  #loadStore() {
    const fallback = { migratedLegacy: false, players: {} };
    if (!this.backingStorage) return fallback;
    try {
      const raw = this.backingStorage.getItem(PROFILES_STORAGE_KEY);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return fallback;
      return {
        migratedLegacy: Boolean(parsed.migratedLegacy),
        players:
          parsed.players && typeof parsed.players === "object"
            ? parsed.players
            : {},
      };
    } catch {
      return fallback;
    }
  }

  #loadActiveKey() {
    if (!this.backingStorage) return null;
    try {
      const raw = this.backingStorage.getItem(ACTIVE_PLAYER_STORAGE_KEY);
      if (!raw) return null;
      const key = String(raw).trim().toLowerCase();
      return this.data.players[key] ? key : null;
    } catch {
      return null;
    }
  }

  #saveStore() {
    if (!this.backingStorage) return;
    try {
      this.backingStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(this.data));
      if (this.activeKey) {
        this.backingStorage.setItem(ACTIVE_PLAYER_STORAGE_KEY, this.activeKey);
      } else {
        this.backingStorage.removeItem(ACTIVE_PLAYER_STORAGE_KEY);
      }
    } catch {
      // Ignore quota / privacy mode failures.
    }
  }

  #readLegacyDataIfAvailable() {
    if (!this.backingStorage || this.data.migratedLegacy) return null;
    let totalXp = 0;
    let bestStreak = 0;
    let sessions = [];
    let hasAny = false;

    try {
      const progRaw = this.backingStorage.getItem(PROGRESSION_STORAGE_KEY);
      if (progRaw) {
        const parsed = JSON.parse(progRaw);
        const xp = Math.floor(Number(parsed?.totalXp) || 0);
        if (xp > 0) {
          totalXp = xp;
          hasAny = true;
        }
      }
    } catch {}

    try {
      const streakRaw = this.backingStorage.getItem(BEST_STREAK_STORAGE_KEY);
      const val = Math.floor(Number(streakRaw) || 0);
      if (val > 0) {
        bestStreak = val;
        hasAny = true;
      }
    } catch {}

    try {
      const histRaw = this.backingStorage.getItem(HISTORY_STORAGE_KEY);
      if (histRaw) {
        const parsed = JSON.parse(histRaw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          sessions = parsed;
          hasAny = true;
        }
      }
    } catch {}

    this.data.migratedLegacy = true;
    if (!hasAny) {
      return null;
    }
    const agg = summarizeSessions(sessions);
    return {
      totalXp,
      level: computeLevelForXp(totalXp),
      bestStreak,
      totalUprightMs: agg.totalUprightMs,
      totalDrinks: agg.totalDrinks,
      sessionsCount: agg.sessionsCount,
      sessions,
    };
  }

  #createScopedStorage() {
    return {
      getItem: (key) => {
        if (!this.activeKey || !this.data.players[this.activeKey]) {
          return this.guestCache.get(key) ?? null;
        }
        const player = this.data.players[this.activeKey];
        if (key === PROGRESSION_STORAGE_KEY) {
          return JSON.stringify({
            totalXp: player.totalXp || 0,
            level: computeLevelForXp(player.totalXp || 0),
          });
        }
        if (key === HISTORY_STORAGE_KEY) {
          return JSON.stringify(Array.isArray(player.sessions) ? player.sessions : []);
        }
        if (key === BEST_STREAK_STORAGE_KEY) {
          return String(player.bestStreak || 0);
        }
        return this.backingStorage ? this.backingStorage.getItem(key) : null;
      },
      setItem: (key, value) => {
        if (!this.activeKey || !this.data.players[this.activeKey]) {
          this.guestCache.set(key, String(value));
          return;
        }
        const player = this.data.players[this.activeKey];
        if (key === PROGRESSION_STORAGE_KEY) {
          try {
            const parsed = JSON.parse(value);
            const xp = Math.max(0, Math.floor(Number(parsed?.totalXp) || 0));
            player.totalXp = xp;
            player.level = computeLevelForXp(xp);
          } catch {}
        } else if (key === HISTORY_STORAGE_KEY) {
          try {
            const parsed = JSON.parse(value);
            if (Array.isArray(parsed)) {
              player.sessions = parsed;
            }
          } catch {}
        } else if (key === BEST_STREAK_STORAGE_KEY) {
          const val = Math.max(0, Math.floor(Number(value) || 0));
          player.bestStreak = Math.max(player.bestStreak || 0, val);
        } else if (this.backingStorage) {
          this.backingStorage.setItem(key, value);
          return;
        }
        player.updatedAtIso = new Date().toISOString();
        this.#saveStore();
      },
      removeItem: (key) => {
        if (!this.activeKey || !this.data.players[this.activeKey]) {
          this.guestCache.delete(key);
          return;
        }
        const player = this.data.players[this.activeKey];
        if (key === PROGRESSION_STORAGE_KEY) {
          player.totalXp = 0;
          player.level = 1;
        } else if (key === HISTORY_STORAGE_KEY) {
          player.sessions = [];
        } else if (key === BEST_STREAK_STORAGE_KEY) {
          player.bestStreak = 0;
        } else if (this.backingStorage) {
          this.backingStorage.removeItem(key);
          return;
        }
        player.updatedAtIso = new Date().toISOString();
        this.#saveStore();
      },
    };
  }

  hasActivePlayer() {
    return Boolean(this.activeKey && this.data.players[this.activeKey]);
  }

  getActivePlayer() {
    if (!this.hasActivePlayer()) return null;
    const p = this.data.players[this.activeKey];
    return {
      ...p,
      level: computeLevelForXp(p.totalXp || 0),
      sessions: Array.isArray(p.sessions) ? [...p.sessions] : [],
    };
  }

  listProfiles() {
    return Object.values(this.data.players)
      .filter((p) => p && typeof p.displayName === "string")
      .map((p) => ({
        displayName: p.displayName,
        key: p.key,
        totalXp: Math.max(0, Math.floor(Number(p.totalXp) || 0)),
        level: computeLevelForXp(p.totalXp || 0),
        bestStreak: Math.max(0, Math.floor(Number(p.bestStreak) || 0)),
        totalUprightMs: Math.max(0, Math.round(Number(p.totalUprightMs) || 0)),
        totalDrinks: Math.max(0, Math.floor(Number(p.totalDrinks) || 0)),
        sessionsCount: Math.max(0, Math.floor(Number(p.sessionsCount) || 0)),
        updatedAtIso: p.updatedAtIso || "",
      }))
      .sort((a, b) => Date.parse(b.updatedAtIso || 0) - Date.parse(a.updatedAtIso || 0));
  }

  login(rawName) {
    const parsed = sanitizePlayerName(rawName);
    if (!parsed.ok) {
      return { ok: false, error: parsed.error, player: null, isNew: false };
    }

    const { displayName, key } = parsed;
    const existing = this.data.players[key];
    let isNew = false;

    if (!existing) {
      isNew = true;
      const legacy = Object.keys(this.data.players).length === 0
        ? this.#readLegacyDataIfAvailable()
        : null;
      const next = createEmptyPlayer(displayName, key);
      if (legacy) {
        Object.assign(next, legacy);
      } else if (this.guestCache.size > 0) {
        try {
          const guestProgRaw = this.guestCache.get(PROGRESSION_STORAGE_KEY);
          if (guestProgRaw) {
            const parsed = JSON.parse(guestProgRaw);
            const xp = Math.max(0, Math.floor(Number(parsed?.totalXp) || 0));
            next.totalXp = xp;
            next.level = computeLevelForXp(xp);
          }
          const guestStreakRaw = this.guestCache.get(BEST_STREAK_STORAGE_KEY);
          if (guestStreakRaw) {
            next.bestStreak = Math.max(0, Math.floor(Number(guestStreakRaw) || 0));
          }
          const guestHistRaw = this.guestCache.get(HISTORY_STORAGE_KEY);
          if (guestHistRaw) {
            const sessions = JSON.parse(guestHistRaw);
            if (Array.isArray(sessions) && sessions.length > 0) {
              next.sessions = sessions;
              const agg = summarizeSessions(sessions);
              next.totalUprightMs = agg.totalUprightMs;
              next.totalDrinks = agg.totalDrinks;
              next.sessionsCount = agg.sessionsCount;
            }
          }
        } catch {}
      }
      this.data.players[key] = next;
    } else {
      existing.displayName = displayName;
      existing.updatedAtIso = new Date().toISOString();
    }

    this.activeKey = key;
    this.guestCache.clear();
    this.#saveStore();
    return {
      ok: true,
      error: "",
      player: this.getActivePlayer(),
      isNew,
    };
  }

  logout() {
    this.activeKey = null;
    this.guestCache.clear();
    this.#saveStore();
  }

  recordCompletedMissionStats({ uprightMs = 0, drinks = 0 } = {}) {
    if (!this.hasActivePlayer()) {
      return null;
    }
    const player = this.data.players[this.activeKey];
    player.totalUprightMs =
      (player.totalUprightMs || 0) + Math.max(0, Math.round(Number(uprightMs) || 0));
    player.totalDrinks =
      (player.totalDrinks || 0) + Math.max(0, Math.floor(Number(drinks) || 0));
    player.sessionsCount = (player.sessionsCount || 0) + 1;
    player.updatedAtIso = new Date().toISOString();
    this.#saveStore();
    return this.getActivePlayer();
  }

  mergeRemoteStats(remoteEntry) {
    if (!remoteEntry || !this.hasActivePlayer()) {
      return { updated: false, player: this.getActivePlayer() };
    }
    const player = this.data.players[this.activeKey];
    if (normalizePlayerKey(remoteEntry.name) !== player.key) {
      return { updated: false, player: this.getActivePlayer() };
    }

    let updated = false;
    const remoteXp = Math.max(0, Math.floor(Number(remoteEntry.totalXp) || 0));
    const remoteStreak = Math.max(0, Math.floor(Number(remoteEntry.bestStreak) || 0));
    const remoteUprightMs = Math.max(
      0,
      Math.round((Number(remoteEntry.totalUprightSec) || 0) * 1000),
    );
    const remoteDrinks = Math.max(0, Math.floor(Number(remoteEntry.totalDrinks) || 0));
    const remoteSessions = Math.max(0, Math.floor(Number(remoteEntry.sessionsCount) || 0));

    if (remoteXp > (player.totalXp || 0)) {
      player.totalXp = remoteXp;
      player.level = computeLevelForXp(remoteXp);
      updated = true;
    }
    if (remoteStreak > (player.bestStreak || 0)) {
      player.bestStreak = remoteStreak;
      updated = true;
    }
    if (remoteUprightMs > (player.totalUprightMs || 0)) {
      player.totalUprightMs = remoteUprightMs;
      updated = true;
    }
    if (remoteDrinks > (player.totalDrinks || 0)) {
      player.totalDrinks = remoteDrinks;
      updated = true;
    }
    if (remoteSessions > (player.sessionsCount || 0)) {
      player.sessionsCount = remoteSessions;
      updated = true;
    }

    if (updated) {
      player.updatedAtIso = new Date().toISOString();
      this.#saveStore();
    }
    return { updated, player: this.getActivePlayer() };
  }

  getLeaderboardSubmissionPayload() {
    const p = this.getActivePlayer();
    if (!p) return null;
    return {
      name: p.displayName,
      totalXp: Math.max(0, Math.floor(Number(p.totalXp) || 0)),
      level: computeLevelForXp(p.totalXp || 0),
      bestStreak: Math.max(0, Math.floor(Number(p.bestStreak) || 0)),
      totalUprightSec: Math.max(0, Math.round((Number(p.totalUprightMs) || 0) / 1000)),
      totalDrinks: Math.max(0, Math.floor(Number(p.totalDrinks) || 0)),
      sessionsCount: Math.max(0, Math.floor(Number(p.sessionsCount) || 0)),
    };
  }
}
