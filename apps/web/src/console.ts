// Console server-side data assembly
// DOM-free logic so it is unit-testable.
// Builds the payloads the web page renders:
// - route result (from the router API)
// - current closures (from the disruptions service)
// - benchmark card rows (p50/p95/p99)

import type { Node } from "./public/svg-map";

// Types matching the web page rendering needs

export interface RouteResult {
  source: number;
  target: number;
  distanceMm: number;
  durationMs: number;
  path: number[]; // node IDs in order
  algorithm: "dijkstra" | "astar" | "bidirectional";
}

export interface Closure {
  edge: number;
  reason: string;
  perMille: number;
}

export interface ClosuresPayload {
  source: "open-meteo" | "fixture";
  closures: Closure[];
  // Number of edges blocked per mille (2% of total by default)
  closurePct: number;
}

export interface BenchmarkCardRow {
  query: number;
  staticMs: number;
  dynamicMs: number;
  pct: number; // closure per mille applied
  deltaMs: number; // dynamic - static
}

/**
 * Build a route result from a RouteResult (engine output).
 */
export function formatRouteResult(result: RouteResult): {
  source: number;
  target: number;
  distanceMm: number;
  durationMs: number;
  path: number[];
  algorithm: string;
} {
  return {
    source: result.source,
    target: result.target,
    distanceMm: result.distanceMm,
    durationMs: result.durationMs,
    path: result.path,
    algorithm: result.algorithm,
  };
}

/**
 * Build the closures payload from the disruptions service response.
 */
export function formatClosuresPayload(
  source: "open-meteo" | "fixture",
  closures: Closure[]
): ClosuresPayload {
  return {
    source,
    closures,
    closurePct: closures.length > 0 ? Math.round(
      (closures.reduce((sum, c) => sum + c.perMille, 0) / closures.length)
    ) : 0
  };
}

/**
 * Build benchmark card rows from timing data.
 * Each row represents a single query's static and dynamic timing.
 */
export function formatBenchmarkRows(
  queries: Array<{ staticMs: number; dynamicMs: number }>
): BenchmarkCardRow[] {
  return queries.map((q, i) => ({
    query: i + 1,
    staticMs: q.staticMs,
    dynamicMs: q.dynamicMs,
    pct: Math.round((q.dynamicMs / q.staticMs) * 1000) / 10, // per mille approx
    deltaMs: q.dynamicMs - q.staticMs,
  }));
}

/**
 * Render the data into HTML strings that the page can inject.
 * Keeps DOM-free logic here so it is unit-testable.
 */
export function renderRoutePanel(
  result: ReturnType<typeof formatRouteResult>,
  closures: Closure[]
): string {
  const pathHtml = result.path
    .map((id, i) => {
      const separator = i < result.path.length - 1 ? " → " : "";
      return `Node ${id}${separator}`;
    })
    .join("");

  const closureHtml = closures
    .map(c => `<div class="closure-item">Edge ${c.edge}: <span class="per-mille">${c.perMille}‰</span> - ${c.reason}</div>`)
    .join("");

  return `
    <div class="route-summary">
      <strong>Route:</strong> ${pathHtml}
      <div class="route-metrics">
        Distance: ${result.distanceMm} mm | Duration: ${result.durationMs} ms
      </div>
    </div>
    ${closureHtml ? `<div class="closures-section"><strong>Closures:</strong>${closureHtml}` : ""}
  `;
}

export function renderBenchPanel(rows: BenchmarkCardRow[]): string {
  const rowsHtml = rows
    .map(row => {
      const pctHtml = `<span class="pct">${row.pct}%</span>`;
      return `
        <tr>
          <td class="query">Q${row.query}</td>
          <td class="static">${row.staticMs}ms</td>
          <td class="dynamic">${row.dynamicMs}ms</td>
          ${pctHtml}
          <td class="delta">${row.deltaMs}ms</td>
        </tr>`;
    })
    .join("");

  return `
    <table class="benchmark-card">
      <thead>
        <tr>
          <th>Query</th>
          <th>Static</th>
          <th>Dynamic</th>
          <th>Pct</th>
          <th>Delta</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  `;
}

export function renderColdStartBanner(): string {
  return `
    <div class="banner">
      Free tier: cold start may be slow. <a href="#" id="refresh-banner">Refresh</a>.
    </div>
  `;
}

/**
 * Main data assembly function - builds all payloads the page needs.
 * Consumes router API responses and disruptions service responses.
 */
export interface ConsoleData {
  route: ReturnType<typeof formatRouteResult> | null;
  closures: ClosuresPayload;
  benchmarkRows: BenchmarkCardRow[];
}

export function assembleConsoleData(
  routeResult: RouteResult | null,
  disruptionsSource: "open-meteo" | "fixture",
  disclosures: Closure[],
  benchmarkQueries: Array<{ staticMs: number; dynamicMs: number }>
): ConsoleData {
  const formattedRoute = routeResult ? formatRouteResult(routeResult) : null;
  const closuresPayload = formatClosuresPayload(disruptionsSource, disclosures);
  const benchmarkRows = formatBenchmarkRows(benchmarkQueries);

  return {
    route: formattedRoute,
    closures: closuresPayload,
    benchmarkRows,
  };
}