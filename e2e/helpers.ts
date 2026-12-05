// helpers.ts — small typed, DOM-free helpers shared by the E2E specs.
//
// Scope rules for this module:
//   - HTTP and pure data only. Nothing here touches a Page or the DOM; the
//     specs own all rendering into the console panels.
//   - Every request below goes through the WEB CONSOLE (base URL 3200): the
//     console's own proxy surface (/api/* -> router 8200, /disruptions/* ->
//     disruptions 8030). The suite never talks to the backends directly, so
//     every assertion exercises the console's real code path.
//   - Dependency-light: the only import is @playwright/test.

import { expect, type APIRequestContext, type APIResponse } from "@playwright/test";

// ---------------------------------------------------------------------------
// Verified bundled-graph bounds (seed 20261205, verified live by the
// orchestrator: 1936 nodes / 7744 edges; node ids are 0..1935).
// ---------------------------------------------------------------------------

export const GRAPH_SEED = 20261205;
export const GRAPH_NODE_COUNT = 1936;
export const GRAPH_NODE_ID_MIN = 0;
export const GRAPH_NODE_ID_MAX = 1935; // inclusive
export const GRAPH_EDGE_COUNT = 7744;

// Dedicated, collision-free RoutePulse ports (AGENTS.md isolation table).
export const ROUTER_PORT = 8200;
export const DISRUPTIONS_PORT = 8030;
export const WEB_PORT = 3200;

// ---------------------------------------------------------------------------
// Response payload types (snake_case exactly as the router renders them).
// ---------------------------------------------------------------------------

export interface RouteOk {
  distance_mm: number;
  duration_ms: number;
  path: number[];
  algorithm: string;
}

export interface ApiErrorBody {
  error: string;
  message?: string;
}

export interface ClosurePayload {
  edge: number;
  reason: string;
  perMille: number;
}

export interface ClosuresOk {
  closures: ClosurePayload[];
}

// ---------------------------------------------------------------------------
// Narrowing guards + assertion wrappers (typed, never `any`).
// ---------------------------------------------------------------------------

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isRouteOk(value: unknown): value is RouteOk {
  if (!isRecord(value)) return false;
  return (
    typeof value["distance_mm"] === "number" &&
    typeof value["duration_ms"] === "number" &&
    Array.isArray(value["path"]) &&
    value["path"].every((id) => typeof id === "number") &&
    typeof value["algorithm"] === "string"
  );
}

export function isApiErrorBody(value: unknown): value is ApiErrorBody {
  return isRecord(value) && typeof value["error"] === "string";
}

export function isClosuresOk(value: unknown): value is ClosuresOk {
  if (!isRecord(value) || !Array.isArray(value["closures"])) return false;
  return (value["closures"] as unknown[]).every(
    (entry) =>
      isRecord(entry) &&
      typeof entry["edge"] === "number" &&
      typeof entry["reason"] === "string" &&
      typeof entry["perMille"] === "number"
  );
}

function failWith(label: string, value: unknown): never {
  throw new TypeError(`${label}: unexpected payload ${JSON.stringify(value).slice(0, 400)}`);
}

export function asRouteOk(value: unknown): RouteOk {
  if (!isRouteOk(value)) return failWith("route response", value);
  return value;
}

export function asApiErrorBody(value: unknown): ApiErrorBody {
  if (!isApiErrorBody(value)) return failWith("error response", value);
  return value;
}

export function asClosuresOk(value: unknown): ClosuresOk {
  if (!isClosuresOk(value)) return failWith("closures response", value);
  return value;
}

// ---------------------------------------------------------------------------
// HTTP helpers. `post`/`get` take the APIRequestContext explicitly (there is
// no global request object outside fixtures); specs pass `page.request`.
// ---------------------------------------------------------------------------

export async function post(
  request: APIRequestContext,
  url: string,
  body: unknown
): Promise<APIResponse> {
  return request.post(url, { data: body });
}

export async function get(request: APIRequestContext, url: string): Promise<APIResponse> {
  return request.get(url);
}

/** Assert the response carries JSON and return the parsed body as unknown. */
export async function expectJson(response: APIResponse): Promise<unknown> {
  const contentType = response.headers()["content-type"] ?? "";
  expect(contentType).toContain("application/json");
  return (await response.json()) as unknown;
}

// ---------------------------------------------------------------------------
// Console-proxy convenience wrappers (all relative to the console baseURL).
// ---------------------------------------------------------------------------

/** POST a route request through the console's /api proxy; 200 required. */
export async function fetchRouteOk(
  request: APIRequestContext,
  source: number,
  target: number,
  overlays?: readonly ClosurePayload[]
): Promise<RouteOk> {
  const body: Record<string, unknown> = { source, target };
  // The router treats a present `overlays` array as a request-level overlay
  // that replaces the stored map for this one request. NOTE the router
  // semantics: every closure edge is BLOCKED (removed from traversal), not
  // merely slowed (packages/core/src/overlays.ts).
  if (overlays !== undefined) {
    body["overlays"] = overlays;
  }
  const response = await post(request, "/api/v1/route", body);
  expect(response.status()).toBe(200);
  return asRouteOk(await expectJson(response));
}

/** Reset the router's stored closure map to empty (POST replaces, never merges). */
export async function resetClosures(request: APIRequestContext): Promise<void> {
  const response = await post(request, "/api/v1/closures", { closures: [] });
  expect(response.status()).toBe(200);
  expect(asClosuresOk(await expectJson(response)).closures).toHaveLength(0);
}

/**
 * Inject `closures: [{edge, reason, perMille}]` for edges 0..count-1 through
 * the console proxy and return the echoed map. Edges 0..127 include node 0's
 * only two grid exits (edge 0: 0->1, edge 1: 0->44) in the deterministic
 * row-major grid (seed 20261205), so routes out of node 0 must change or
 * surface a clean 404 no_path.
 */
export async function injectClosureRange(
  request: APIRequestContext,
  count: number,
  perMille: number,
  reason: string
): Promise<ClosuresOk> {
  const closures: ClosurePayload[] = [];
  for (let edge = 0; edge < count; edge++) {
    closures.push({ edge, reason, perMille });
  }
  const response = await post(request, "/api/v1/closures", { closures });
  expect(response.status()).toBe(200);
  return asClosuresOk(await expectJson(response));
}

// ---------------------------------------------------------------------------
// Deterministic query generation + percentiles (integer arithmetic only).
// ---------------------------------------------------------------------------

/**
 * The same 32-bit LCG the core engine uses (packages/core/src/seed.ts):
 *   s = (s * 1664525 + 1013904223) >>> 0;  value = s / 2**32
 */
export function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return (): number => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export interface RouteQuery {
  source: number;
  target: number;
  /** Edge id used for this query's request-level dynamic overlay. */
  overlayEdge: number;
}

/**
 * Seeded (source, target) pairs within the bundled-graph node bounds, never
 * self-loops, each paired with a deterministic mid-grid overlay edge from the
 * 256..383 band (never node 0's exits 0/1, so the static sample stays valid).
 */
export function seededRouteQueries(count: number, seed: number): RouteQuery[] {
  const gen = lcg(seed);
  const queries: RouteQuery[] = [];
  while (queries.length < count) {
    const source = Math.floor(gen() * GRAPH_NODE_COUNT);
    const target = Math.floor(gen() * GRAPH_NODE_COUNT);
    if (source === target) continue;
    queries.push({
      source,
      target,
      overlayEdge: 256 + (queries.length % 128),
    });
  }
  return queries;
}

/**
 * Nearest-rank percentile on a copy (matches the repo's benchmarks
 * convention: sorted ascending, index = ceil(p/100 * n) - 1).
 */
export function nearestRankPercentile(values: readonly number[], p: number): number {
  if (values.length === 0) {
    throw new Error("nearestRankPercentile: empty sample");
  }
  if (!Number.isSafeInteger(p) || p <= 0 || p > 100) {
    throw new Error(`nearestRankPercentile: p must be an integer in [1, 100], got ${p}`);
  }
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.ceil((p / 100) * sorted.length) - 1;
  const clamped = Math.min(Math.max(index, 0), sorted.length - 1);
  const picked = sorted[clamped];
  if (picked === undefined) {
    throw new Error("nearestRankPercentile: index out of bounds");
  }
  return picked;
}

export interface BenchCardRow {
  label: "p50" | "p95" | "p99";
  staticMs: number;
  dynamicMs: number;
}

export function buildBenchCardRows(
  staticSamples: readonly number[],
  dynamicSamples: readonly number[]
): BenchCardRow[] {
  const rows: BenchCardRow[] = [];
  for (const p of [50, 95, 99] as const) {
    rows.push({
      label: p === 50 ? "p50" : p === 95 ? "p95" : "p99",
      staticMs: nearestRankPercentile(staticSamples, p),
      dynamicMs: nearestRankPercentile(dynamicSamples, p),
    });
  }
  return rows;
}

/**
 * Measure static-vs-dynamic engine durations (router-reported `duration_ms`,
 * integer ms) for the given queries through the console proxy. Static = the
 * stored (empty) overlay; dynamic = the same query carrying a request-level
 * overlay that blocks its `overlayEdge`.
 *
 * Router semantics note: a request-level overlay edge is BLOCKED, so a pair
 * whose only paths cross that edge returns 404 no_path. Such pairs are
 * skipped honestly (counted in `skipped`), never fabricated.
 */
export async function measureStaticVsDynamic(
  request: APIRequestContext,
  queries: readonly RouteQuery[]
): Promise<{ staticSamples: number[]; dynamicSamples: number[]; skipped: number }> {
  const staticSamples: number[] = [];
  const dynamicSamples: number[] = [];
  let skipped = 0;

  for (const query of queries) {
    const staticResponse = await post(request, "/api/v1/route", {
      source: query.source,
      target: query.target,
    });
    if (staticResponse.status() !== 200) {
      skipped += 1;
      continue;
    }
    const staticRoute = asRouteOk(await expectJson(staticResponse));

    const dynamicResponse = await post(request, "/api/v1/route", {
      source: query.source,
      target: query.target,
      overlays: [{ edge: query.overlayEdge, reason: "e2e-bench-overlay", perMille: 500 }],
    });
    if (dynamicResponse.status() !== 200) {
      skipped += 1;
      continue;
    }
    const dynamicRoute = asRouteOk(await expectJson(dynamicResponse));

    staticSamples.push(staticRoute.duration_ms);
    dynamicSamples.push(dynamicRoute.duration_ms);
  }

  return { staticSamples, dynamicSamples, skipped };
}
