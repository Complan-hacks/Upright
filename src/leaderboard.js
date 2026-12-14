import { computeLevelForXp } from "./progression.js";

export const LEADERBOARD_TIMEOUT_MS = 6000;

export function rankLocalProfiles(profiles) {
  const safe = Array.isArray(profiles) ? [...profiles] : [];
  safe.sort((a, b) => {
    if ((b.totalXp || 0) !== (a.totalXp || 0)) {
      return (b.totalXp || 0) - (a.totalXp || 0);
    }
    if ((b.bestStreak || 0) !== (a.bestStreak || 0)) {
      return (b.bestStreak || 0) - (a.bestStreak || 0);
    }
    const aSec = Math.round((a.totalUprightMs || 0) / 1000);
    const bSec = Math.round((b.totalUprightMs || 0) / 1000);
    if (bSec !== aSec) {
      return bSec - aSec;
    }
    return Date.parse(a.updatedAtIso || 0) - Date.parse(b.updatedAtIso || 0);
  });

  return safe.map((p, idx) => ({
    rank: idx + 1,
    key: p.key || String(p.displayName || "").toLowerCase(),
    name: p.displayName || p.name || "Player",
    totalXp: Math.max(0, Math.floor(Number(p.totalXp) || 0)),
    level: computeLevelForXp(p.totalXp || 0),
    bestStreak: Math.max(0, Math.floor(Number(p.bestStreak) || 0)),
    totalUprightSec: Math.max(0, Math.round((Number(p.totalUprightMs) || 0) / 1000)),
    totalDrinks: Math.max(0, Math.floor(Number(p.totalDrinks) || 0)),
    sessionsCount: Math.max(0, Math.floor(Number(p.sessionsCount) || 0)),
    updatedAtIso: p.updatedAtIso || "",
  }));
}

export class GlobalLeaderboardClient {
  constructor({ profileManager, fetchFn = null, endpoint = "./api/leaderboard" } = {}) {
    this.profileManager = profileManager;
    this.fetchFn =
      fetchFn ||
      (typeof globalThis.fetch === "function"
        ? globalThis.fetch.bind(globalThis)
        : null);
    this.endpoint = endpoint;
    this.lastResult = null;
  }

  #buildLocalFallback(reason = "Offline / local only") {
    const active = this.profileManager?.getActivePlayer();
    const ranked = rankLocalProfiles(this.profileManager?.listProfiles() || []);
    const playerEntry = active
      ? ranked.find((item) => item.key === active.key) || null
      : null;

    return {
      ok: false,
      source: "local",
      statusText: reason,
      totalPlayers: ranked.length,
      entries: ranked,
      playerEntry,
      mergedRemote: false,
    };
  }

  async #fetchWithTimeout(url, options = {}) {
    if (!this.fetchFn) {
      throw new Error("fetch unavailable");
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), LEADERBOARD_TIMEOUT_MS);
    try {
      return await this.fetchFn(url, {
        ...options,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  async fetchLeaderboard() {
    const active = this.profileManager?.getActivePlayer();
    const query = active
      ? `?name=${encodeURIComponent(active.displayName)}`
      : "";

    try {
      const res = await this.#fetchWithTimeout(`${this.endpoint}${query}`, {
        method: "GET",
      });
      if (!res.ok) {
        const fallback = this.#buildLocalFallback("Device-only ranking (global sync unavailable)");
        this.lastResult = fallback;
        return fallback;
      }

      const data = await res.json();
      let mergedRemote = false;
      if (data?.playerEntry && this.profileManager) {
        const merged = this.profileManager.mergeRemoteStats(data.playerEntry);
        mergedRemote = merged.updated;
      }

      const result = {
        ok: true,
        source: "global",
        statusText: "Synced with global leaderboard",
        totalPlayers: Number(data?.totalPlayers) || (data?.entries?.length || 0),
        entries: Array.isArray(data?.entries) ? data.entries : [],
        playerEntry: data?.playerEntry || null,
        mergedRemote,
      };
      this.lastResult = result;
      return result;
    } catch {
      const fallback = this.#buildLocalFallback("Device-only ranking (offline)");
      this.lastResult = fallback;
      return fallback;
    }
  }

  async syncCurrentPlayer() {
    const payload = this.profileManager?.getLeaderboardSubmissionPayload();
    if (!payload) {
      return this.fetchLeaderboard();
    }

    try {
      const res = await this.#fetchWithTimeout(this.endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const fallback = this.#buildLocalFallback("Saved on this device (global sync unavailable)");
        this.lastResult = fallback;
        return fallback;
      }

      const data = await res.json();
      let mergedRemote = false;
      if (data?.entry && this.profileManager) {
        const merged = this.profileManager.mergeRemoteStats(data.entry);
        mergedRemote = merged.updated;
      }

      const result = {
        ok: true,
        source: "global",
        statusText: "Saved globally",
        totalPlayers: Number(data?.totalPlayers) || (data?.entries?.length || 0),
        entries: Array.isArray(data?.entries) ? data.entries : [],
        playerEntry: data?.entry || null,
        mergedRemote,
      };
      this.lastResult = result;
      return result;
    } catch {
      const fallback = this.#buildLocalFallback("Saved on this device (offline)");
      this.lastResult = fallback;
      return fallback;
    }
  }
}
