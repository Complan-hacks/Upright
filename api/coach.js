export const DEFAULT_COACH_MODEL = "gemini-3.5-flash-lite";
export const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
export const UPSTREAM_TIMEOUT_MS = 7500;

export const ALLOWED_METRIC_KEYS = [
  "durationSec",
  "uprightPct",
  "slouchCount",
  "drinks",
  "longestUprightSec",
  "eyeWarnings",
];

const METRIC_BOUNDS = {
  durationSec: { min: 0, max: 86400 },
  uprightPct: { min: 0, max: 100 },
  slouchCount: { min: 0, max: 10000 },
  drinks: { min: 0, max: 1000 },
  longestUprightSec: { min: 0, max: 86400 },
  eyeWarnings: { min: 0, max: 1000 },
};

const COACH_SYSTEM_PROMPT =
  "You are a friendly 3D desk buddy giving a quick posture-and-hydration recap. " +
  "Use only the provided session numbers. " +
  "Write plain text only (no markdown, no bullet points, no hashtags, no quotation marks): " +
  "exactly 2 short encouraging sentences, followed by 1 short sentence with one specific goal for the next mission. " +
  "Keep the entire reply under 55 words. Never give medical advice, diagnoses, or health claims.";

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

/**
 * Strictly validates that the request body contains ONLY the 6 finite numeric session fields.
 */
export function validateCoachPayload(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Payload must be a JSON object." };
  }

  const keys = Object.keys(body);
  for (const key of keys) {
    if (!ALLOWED_METRIC_KEYS.includes(key)) {
      return { ok: false, error: `Unexpected field: ${key}` };
    }
  }

  const sanitized = {};
  for (const key of ALLOWED_METRIC_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(body, key)) {
      return { ok: false, error: `Missing field: ${key}` };
    }
    const val = body[key];
    if (typeof val !== "number" || !Number.isFinite(val)) {
      return { ok: false, error: `Invalid number for ${key}` };
    }
    const { min, max } = METRIC_BOUNDS[key];
    if (val < min || val > max) {
      return { ok: false, error: `Out-of-range value for ${key}` };
    }
    sanitized[key] = Math.round(val);
  }

  return { ok: true, metrics: sanitized };
}

export function buildCoachPromptText(metrics) {
  return (
    `Session numbers only: ` +
    `duration=${metrics.durationSec} seconds, ` +
    `upright=${metrics.uprightPct}%, ` +
    `slouches=${metrics.slouchCount}, ` +
    `drinks=${metrics.drinks}, ` +
    `longestUprightStretch=${metrics.longestUprightSec} seconds, ` +
    `eyeWarnings=${metrics.eyeWarnings}.`
  );
}

function sanitizeCoachText(raw) {
  return String(raw || "")
    .replace(/[*_`#>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function resolveModelName(envModel) {
  const candidate = String(envModel || "").trim();
  if (!candidate || !/^[a-zA-Z0-9._-]+$/.test(candidate)) {
    return DEFAULT_COACH_MODEL;
  }
  return candidate;
}

/**
 * Calls the Gemini generateContent REST endpoint with strict numeric metrics.
 */
export async function generateGeminiCoachTip({
  metrics,
  apiKey,
  model = DEFAULT_COACH_MODEL,
  fetchFn = fetch,
  timeoutMs = UPSTREAM_TIMEOUT_MS,
}) {
  const resolvedModel = resolveModelName(model);
  const url = `${GEMINI_API_BASE}/${encodeURIComponent(resolvedModel)}:generateContent`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const upstream = await fetchFn(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: COACH_SYSTEM_PROMPT }],
        },
        contents: [
          {
            role: "user",
            parts: [{ text: buildCoachPromptText(metrics) }],
          },
        ],
        generationConfig: {
          temperature: 0.6,
          maxOutputTokens: 160,
        },
      }),
      signal: controller.signal,
    });

    if (!upstream.ok) {
      return { ok: false, status: upstream.status };
    }

    const data = await upstream.json();
    const parts = data?.candidates?.[0]?.content?.parts || [];
    const text = sanitizeCoachText(parts.map((p) => p?.text || "").join(" "));
    if (!text) {
      return { ok: false, status: 502 };
    }

    return { ok: true, model: resolvedModel, tip: text };
  } catch (err) {
    if (err?.name === "AbortError") {
      return { ok: false, status: 504 };
    }
    return { ok: false, status: 502 };
  } finally {
    clearTimeout(timer);
  }
}

export async function handleCoachRequest(
  request,
  { env = process.env, fetchFn = fetch, timeoutMs = UPSTREAM_TIMEOUT_MS } = {},
) {
  if (request.method !== "POST") {
    return jsonResponse(
      { error: "Method not allowed" },
      405,
      { Allow: "POST" },
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const validation = validateCoachPayload(body);
  if (!validation.ok) {
    return jsonResponse({ error: validation.error }, 400);
  }

  const apiKey = String(env?.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    return jsonResponse({ error: "Coach API key not configured" }, 503);
  }

  const model = resolveModelName(env?.GEMINI_MODEL);
  const result = await generateGeminiCoachTip({
    metrics: validation.metrics,
    apiKey,
    model,
    fetchFn,
    timeoutMs,
  });

  if (!result.ok) {
    return jsonResponse(
      { error: "Coach tip temporarily unavailable" },
      result.status === 504 ? 504 : 502,
    );
  }

  return jsonResponse({
    source: "ai",
    model: result.model,
    tip: result.tip,
  });
}

export default {
  async fetch(request) {
    return handleCoachRequest(request);
  },
};
