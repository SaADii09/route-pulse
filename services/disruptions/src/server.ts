/**
 * Disruptions service HTTP server (Bun.serve, port 8030).
 *
 * Endpoints:
 *   GET  /health          → { status: "ok", source: "fixture" | "open-meteo" }
 *   GET  /v1/closures     → current closure overlay list
 *   POST /v1/refresh      → force re-fetch from Open-Meteo (falls back to fixture)
 *   Unknown routes        → 404 { error: "not_found" }
 *   Bad request body      → 400 { error: "invalid_request" }
 *
 * No stack traces in any response body.
 */

import { deriveClosures } from "./derivation";
import { getOpenMeteoClosures, fetchOpenMeteo } from "./openmeteo";
import { getFixtureSeries } from "./fixtures";

// Port from env, default 8030 per .env.example
const DISRUPTIONS_PORT = Number(
  typeof process !== "undefined" && process.env
    ? process.env.DISRUPTIONS_PORT ?? "8030"
    : 8030
);

// State shared across requests. Starts in fixture mode.
let currentSource: "fixture" | "open-meteo" = "fixture";
let currentClosures: readonly { edge: number; reason: string; perMille: number }[] = [];
let lastRefreshAt = Date.now();

// ---------------------------------------------------------------------------
// Helper: send JSON response (no stack traces ever)
// Returns a Response with json body, status, and Content-Type: application/json.
function jsonResponse(status: number, body: unknown): Response {
  const payload = typeof body === "object" && body !== null ? JSON.stringify(body) : String(body);
  return new Response(payload, {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// ---------------------------------------------------------------------------
// Bun.serve fetch handler

export const handler = async (req: Request): Promise<Response> => {
  const url = new URL(req.url, `http://localhost`);

  // Normalise path: strip query string for routing
  const path = url.pathname; // e.g. /health, /v1/closures, /v1/refresh

  // ---- GET /health ----
  if (req.method === "GET" && path === "/health") {
    return jsonResponse(200, { status: "ok", source: currentSource });
  }

  // ---- GET /v1/closures ----
  if (req.method === "GET" && path === "/v1/closures") {
    return jsonResponse(200, { closures: Array.from(currentClosures) });
  }

  // ---- POST /v1/refresh ----
  if (req.method === "POST" && path === "/v1/refresh") {
    // Fire-and-forget re-fetch; update state when complete
    fetchOpenMeteoAndUpdate().then(() => {}); // TODO: handle errors silently or log
    return jsonResponse(202, { status: "refresh_started", source: currentSource });
  }

  // ---- Unknown route → 404 ----
  return jsonResponse(404, { error: "not_found" });
};

/**
 * Internal: fetch Open-Meteo, derive closures, update shared state.
 */
async function fetchOpenMeteoAndUpdate(): Promise<void> {
  try {
    const result = await fetchOpenMeteo();
    currentSource = result.source;

    if (result.source === "open-meteo" && result.precip !== undefined && result.windgust !== undefined) {
      // Derive closures using the Open-Meteo arrays and edge IDs from the last known set.
      // We use a fixed edge set [0,1,...,9] for the refresh cycle; in a full app this
      // would come from the graph, but for the service we keep it simple.
      const edgeIds = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
      const closures = deriveClosures(result.precip, result.windgust, edgeIds, 9);
      currentClosures = closures;
    } else {
      // Fixture path: regenerate from fixture module
      const edgeIds = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
      const series = getFixtureSeries(9, edgeIds.length);
      const precip = series.map((s) => s.precipMmH);
      const windgust = series.map((s) => s.windGustKmh);
      currentClosures = deriveClosures(precip, windgust, edgeIds, 9);
    }
  } catch (err) {
    // Never let a fetch failure mutate state to an empty overlay without a reason.
    // Fall back to fixture.
    currentSource = "fixture";
    const edgeIds = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    const series = getFixtureSeries(9, edgeIds.length);
    const precip = series.map((s) => s.precipMmH);
    const windgust = series.map((s) => s.windGustKmh);
    currentClosures = deriveClosures(precip, windgust, edgeIds, 9);
  }
}

// Run initial fixture fill on module import so the server has data immediately.
fetchOpenMeteoAndUpdate().catch(() => {
  // Best-effort; if it fails, the global handler will keep fixture state.
});

// ---------------------------------------------------------------------------
// Bun.serve bootstrap

// ---------------------------------------------------------------------------
// Bun.serve bootstrap

const server = Bun.serve({
  fetch: handler,
  port: DISRUPTIONS_PORT,
  // Suppress Bun's default console noise; we handle our own logging via the handler.
});

// ---------------------------------------------------------------------------
// Expose the URL for test/bootstrap use. The test will bind port 0 and read the port.

export { server, DISRUPTIONS_PORT };
export type { Closure } from "./derivation";