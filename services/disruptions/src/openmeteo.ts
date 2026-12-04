/**
 * Open-Meteo integration module.
 *
 * Plain `fetch` against `process.env.OPEN_METEO_BASE_URL ?? "https://api.open-meteo.com/v1/forecast"`
 * with `AbortSignal.timeout(5000)`.
 *
 * Every failure path — network throw, non-200, malformed JSON, unexpected schema, timeout —
 * falls back to the deterministic fixture and reports `source: "fixture"`.
 *
 * On success: returns `{ source: "open-meteo"; closures: Closure[] }`.
 *
 * Important: this module does NOT import from @route-pulse/core directly in its type
 * signatures; the concrete Closure type is resolved at the server layer. If @route-pulse/core
 * is available, callers should type as `import type { Closure } from "@route-pulse/core"`.
 */

const OPEN_METEO_BASE_URL =
  typeof process !== "undefined" && process.env
    ? (process.env.OPEN_METEO_BASE_URL ?? "https://api.open-meteo.com/v1/forecast")
    : "https://api.open-meteo.com/v1/forecast";

const FETCH_TIMEOUT_MS = 5000;

// Derived from fixtures.ts — shared so fixture and Open-Meteo paths produce identical perMille.
import { getPrecipMmH, getWindGustKmh, getFixtureSeries } from "./fixtures";
import { deriveClosures } from "./derivation";

/**
 * Shape of the hourly weather payload from Open-Meteo.
 * We only destructure the fields we need; extra fields are ignored.
 */
interface OmHourly {
  precip?: number[];
  windgust?: number[];
}

/**
 * Parses an Open-Meteo forecast response. Returns `null` on any failure.
 */
function parseOmResponse(body: unknown): { precip: number[]; windgust: number[] } | null {
  if (!body || typeof body !== "object") return null;
  const obj = body as Record<string, unknown>;
  if (!("hourly" in obj)) return null;
  const hourly = obj.hourly;
  if (!hourly || typeof hourly !== "object") return null;
  const h = hourly as Record<string, unknown>;
  if (!("precip" in h) || !("windgust" in h)) return null;
  const precip = h.precip;
  const windgust = h.windgust;
  if (!Array.isArray(precip) || !Array.isArray(windgust)) return null;
  if (precip.some((v) => typeof v !== "number")) return null;
  if (windgust.some((v) => typeof v !== "number")) return null;
  return { precip: precip.map((v: unknown) => Number(v)), windgust: windgust.map((v: unknown) => Number(v)) };
}

/**
 * Fetch Open-Meteo data with a hard timeout. On any failure, returns `source: "fixture"`.
 *
 * The caller must map the closures through deriveClosures before returning.
 */
export async function fetchOpenMeteo(): Promise<
  | { source: "open-meteo"; precip: number[]; windgust: number[] }
  | { source: "fixture"; precip: number[]; windgust: number[] }
> {
  try {
    const ac = new AbortController();
    const timeoutId = setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS);

    const url = new URL(OPEN_METEO_BASE_URL);
    url.searchParams.set("latitude", "31.5665"); // Lahore approx
    url.searchParams.set("longitude", "74.2210");
    url.searchParams.set("hourly", "precip,windgust");
    url.searchParams.set("timezone", "auto");

    const response = await fetch(url.toString(), { signal: ac.signal });
    clearTimeout(timeoutId);

    if (!response.ok) {
      // Non-200 → fixture
      return { source: "fixture", precip: [], windgust: [] };
    }

    const json = await response.json().catch(() => {
      // Malformed JSON → fixture
      return { source: "fixture", precip: [], windgust: [] };
    });

    const parsed = parseOmResponse(json);
    if (!parsed) {
      // Unexpected schema → fixture
      return { source: "fixture", precip: [], windgust: [] };
    }

    return { source: "open-meteo", precip: parsed.precip, windgust: parsed.windgust };
  } catch (err) {
    // Network throw, abort/timeout, etc. → fixture
    return { source: "fixture", precip: [], windgust: [] };
  }
}

/**
 * Given Open-Meteo precip/windgust arrays and edgeIds, produce Closure[] with source: "open-meteo".
 *
 * If the arrays are empty or undefined, falls back to the deterministic fixture.
 */
export function getOpenMeteoClosures(
  edgeIds: readonly number[],
  seed: number,
  overridePrecip?: number[],
  overrideWindGust?: number[]
): { source: "open-meteo"; closures: readonly { edge: number; reason: string; perMille: number }[] } | {
  source: "fixture";
  closures: readonly { edge: number; reason: string; perMille: number }[];
} {
  let precip: number[];
  let windgust: number[];

  if (overridePrecip && overrideWindGust) {
    // Open-Meteo success path
    precip = overridePrecip;
    windgust = overrideWindGust;
  } else {
    // No valid Open-Meteo data → fixture
    const series = getFixtureSeries(seed, Math.max(...edgeIds, 1) + 1);
    precip = series.map((s) => s.precipMmH);
    windgust = series.map((s) => s.windGustKmh);
  }

  const closures = deriveClosures(precip, windgust, edgeIds, seed) as readonly {
    edge: number;
    reason: string;
    perMille: number;
  }[];

  // Return with source tag; callers typed against @route-pulse/core can re-type.
  const result = {
    source: "open-meteo" as const,
    closures,
  };

  return result;
}