// RoutePulse console client module — ES module, DOMContentLoaded bootstrap.
// Wires the four panels (route-panel, closure-panel, bench-panel,
// cold-start-banner) to the router API via the web console's own /api proxy.
//
// The map is rendered by the pure-SVG schematic renderer in ./svg-map. An
// earlier MapLibre GL path (./map) was imported here but never called, and it
// injected a CDN <script> — dead code with a runtime network dependency, so it
// was dropped rather than left for a future reader to trust.

import { renderSVGMap } from "./svg-map";

// API response shapes (must match services/router/src/server.ts).
interface RouteResponse {
  distance_mm: number;
  duration_ms: number;
  path: number[];
  algorithm: string;
}

interface Closure {
  edge: number;
  reason: string;
  perMille: number;
}

interface ClosuresResponse {
  closures: Closure[];
}

interface BenchmarkRow {
  staticMs: number;
  dynamicMs: number;
}

type Algorithm = "dijkstra" | "astar" | "bidirectional";

// --- Percentile (nearest-rank method) ---

/**
 * Nearest-rank percentile: for a sorted array of values, returns the value at
 * rank = ceil(p/100 * n), clamped to [1, n]. Returns undefined for empty input.
 * Percentile p must be in [0, 100].
 */
export function nearestRankPercentile(
  sortedValues: readonly number[],
  percentile: number,
): number | undefined {
  if (sortedValues.length === 0) return undefined;
  if (!Number.isFinite(percentile) || percentile < 0 || percentile > 100) {
    return undefined;
  }
  const n = sortedValues.length;
  const rank = Math.ceil((percentile / 100) * n);
  const clamped = Math.max(1, Math.min(n, rank));
  return sortedValues[clamped - 1];
}

// --- DOM element refs ---

let routePanel: HTMLElement | null = null;
let closurePanel: HTMLElement | null = null;
let benchPanel: HTMLElement | null = null;
let coldStartBanner: HTMLElement | null = null;
let refreshBannerLink: HTMLAnchorElement | null = null;

let sourceInput: HTMLInputElement | null = null;
let targetInput: HTMLInputElement | null = null;
let algorithmSelect: HTMLSelectElement | null = null;
let goButton: HTMLButtonElement | null = null;

let closureEdgeInput: HTMLInputElement | null = null;
let closureReasonInput: HTMLInputElement | null = null;
let closurePerMilleInput: HTMLInputElement | null = null;
let applyClosureButton: HTMLButtonElement | null = null;
let resetClosuresButton: HTMLButtonElement | null = null;

let benchSourceInput: HTMLInputElement | null = null;
let benchTargetInput: HTMLInputElement | null = null;
let benchRunButton: HTMLButtonElement | null = null;

let mapCanvas: HTMLElement | null = null;

// --- Helpers ---

function el(id: string): HTMLElement | null {
  return document.getElementById(id);
}

function $<T extends HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

function setText(el: HTMLElement | null, text: string): void {
  if (el) el.textContent = text;
}

/**
 * Surface a validation or request failure inline.
 *
 * These four paths used to call alert(), which steals focus and traps the
 * keyboard — an operator triing twenty routes would have to dismiss twenty
 * modals. An inline, announced region under the offending form keeps the
 * keyboard where the operator left it and states what to fix.
 */
function showFieldError(id: string, message: string): void {
  const node = el(id);
  if (!node) return;
  node.textContent = message;
  node.setAttribute("data-visible", "true");
  // Mark every field this region describes as invalid, so the danger border in
  // app.css (.field input[aria-invalid="true"]) actually activates. Resolved
  // through aria-describedby rather than a hardcoded id pair, so adding a
  // field to the form cannot leave one of the two out of step.
  for (const input of Array.from(document.querySelectorAll<HTMLInputElement>("input[aria-describedby]"))) {
    if (input.getAttribute("aria-describedby") === id) {
      input.setAttribute("aria-invalid", "true");
    }
  }
}

function clearFieldError(id: string): void {
  const node = el(id);
  if (!node) return;
  node.textContent = "";
  node.removeAttribute("data-visible");
  for (const input of Array.from(document.querySelectorAll<HTMLInputElement>("input[aria-describedby]"))) {
    if (input.getAttribute("aria-describedby") === id) {
      input.removeAttribute("aria-invalid");
    }
  }
}

function htmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

// --- Validation ---

export function parseNodeIdInput(
  value: string,
  label: string,
): { ok: true; id: number } | { ok: false; message: string } {
  const trimmed = value.trim();
  if (trimmed === "") return { ok: false, message: `${label} is required` };
  const n = Number(trimmed);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0 || n > 1935) {
    return { ok: false, message: `${label} must be an integer in [0, 1935]` };
  }
  return { ok: true, id: n };
}

export function parsePerMilleInput(
  value: string,
): { ok: true; perMille: number } | { ok: false; message: string } {
  const trimmed = value.trim();
  if (trimmed === "") return { ok: false, message: "Per-mille factor is required" };
  const n = Number(trimmed);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1 || n > 1000) {
    return { ok: false, message: "Per-mille factor must be an integer in [1, 1000]" };
  }
  return { ok: true, perMille: n };
}

// --- Formatting ---

export function formatMs(ms: number): string {
  return ms.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

export function formatMm(mm: number): string {
  return mm.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}

export function formatPerMille(pm: number): string {
  return `${pm}‰`;
}

/**
 * The JSON body the router's POST /v1/route expects. (This replaces an earlier
 * `buildRouteUrl` helper that produced a GET query string — the router is
 * POST-only, so every request built that way came back 405 and the route panel
 * silently stayed empty.)
 */
export function buildRouteBody(
  source: number,
  target: number,
  algorithm?: Algorithm,
): string {
  const body: { source: number; target: number; algorithm?: Algorithm } = {
    source,
    target,
  };
  if (algorithm !== undefined) body.algorithm = algorithm;
  return JSON.stringify(body);
}

function buildClosuresBody(closures: Closure[]): string {
  return JSON.stringify({ closures });
}

// --- API calls ---

async function fetchRoute(
  source: number,
  target: number,
  algorithm?: Algorithm,
): Promise<RouteResponse | null> {
  // The router's /v1/route is POST-only (it parses a JSON body); a GET returns
  // 405, which is exactly what this client used to produce — the route panel
  // stayed empty and the request looked "not found" rather than a contract
  // mismatch.
  const res = await fetch("/api/v1/route", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: buildRouteBody(source, target, algorithm),
  });
  if (!res.ok) {
    if (res.status === 404) return null;
    throw new Error(`Route request failed: ${res.status}`);
  }
  return (await res.json()) as RouteResponse;
}

async function fetchClosures(): Promise<Closure[]> {
  const res = await fetch("/api/v1/closures", { method: "GET" });
  if (!res.ok) throw new Error(`Closures fetch failed: ${res.status}`);
  const body = (await res.json()) as ClosuresResponse;
  return Array.isArray(body.closures) ? body.closures : [];
}

async function postClosures(closures: Closure[]): Promise<Closure[]> {
  const res = await fetch("/api/v1/closures", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: buildClosuresBody(closures),
  });
  if (!res.ok) throw new Error(`Closures update failed: ${res.status}`);
  const body = (await res.json()) as ClosuresResponse;
  return Array.isArray(body.closures) ? body.closures : [];
}

async function resetClosures(): Promise<void> {
  await postClosures([]);
}

// --- Benchmark (static vs dynamic) ---

/**
 * Measure static vs dynamic ROUTING LATENCY (wall-clock), not route duration.
 *
 * The previous implementation read `result.duration_ms` — that is the engine's
 * path COST in milliseconds (how long the route takes to drive), identical for
 * the static and dynamic sample of the same query, so the "static" and "dynamic"
 * columns were the same number twice. It also skipped the dynamic pass entirely
 * whenever no closures were stored, which is the state `beforeEach` leaves the
 * router in — so the card could never show a dynamic measurement at all.
 *
 * Now: for each seeded query, time the request itself around `fetch`, once with
 * the stored overlay empty (static) and once with a deterministic closure
 * injected (dynamic). One row per query; percentiles are computed by the caller.
 */
async function runBenchmark(
  source: number,
  target: number,
): Promise<BenchmarkRow[]> {
  const QUERIES = 12;
  // A middle edge of the queried path is the closure site. Deriving it from the
  // path itself (rather than a hardcoded id) keeps the overlay meaningful for
  // any source/target pair.
  const probe = await fetchRoute(source, target, "dijkstra");
  if (probe === null) return [];
  const mid = probe.path[Math.floor(probe.path.length / 2)] ?? source;

  const rows: BenchmarkRow[] = [];
  for (let i = 0; i < QUERIES; i++) {
    // Static: stored overlay empty.
    await resetClosures();
    const s0 = performance.now();
    const sRes = await fetchRoute(source, target, "dijkstra");
    const sElapsed = performance.now() - s0;
    if (sRes === null) continue;

    // Dynamic: block the derived edge, then time the same query again.
    await postClosures([{ edge: mid, reason: "bench closure", perMille: 100 }]);
    const d0 = performance.now();
    await fetchRoute(source, target, "dijkstra");
    const dElapsed = performance.now() - d0;

    rows.push({ staticMs: sElapsed, dynamicMs: dElapsed });
  }

  // Leave the router in the clean baseline the E2E suite expects.
  await resetClosures();
  return rows;
}

// --- Rendering ---

function renderRoutePanel(result: RouteResponse | null, closures: Closure[]): void {
  if (!routePanel) return;
  routePanel.innerHTML = "";

  if (!result) {
    const empty = document.createElement("p");
    empty.className = "panel-empty";
    empty.textContent = "No route found between those nodes. Try a different pair, or reset the closure overlay.";
    routePanel.appendChild(empty);
    return;
  }

  // KPI rail. Each metric keeps its own label and value contiguous in the
  // textContent so the strip reads as one figure at a glance, and the rail is
  // a 4-up grid on desktop that collapses to 2-up at 375 (see app.css).
  const rail = document.createElement("div");
  rail.className = "kpi-rail";

  const metrics = document.createElement("div");
  metrics.className = "route-metrics";

  const kpi = (label: string, value: string, modifier = ""): HTMLElement => {
    const cell = document.createElement("div");
    cell.className = `kpi${modifier ? ` ${modifier}` : ""}`;
    const strong = document.createElement("strong");
    // The space belongs to the LABEL's textContent, not a stray text node:
    // appending strong and val adjacently concatenates their text with no
    // separator, which produced "Algorithm:dijkstra" and broke the spec that
    // reads this strip. Trailing whitespace inside a flex item is collapsed
    // visually, so the layout is unaffected either way.
    strong.textContent = `${label}: `;
    const val = document.createElement("span");
    val.className = "kpi-value";
    val.textContent = value;
    cell.append(strong, val);
    return cell;
  };

  metrics.append(
    kpi("Distance", `${formatMm(result.distance_mm)} mm`),
    kpi("Duration", `${formatMs(result.duration_ms)} ms`),
    kpi("Algorithm", htmlEscape(result.algorithm)),
    kpi("Nodes", String(result.path.length)),
  );
  rail.appendChild(metrics);
  routePanel.appendChild(rail);

  const pathHtml = document.createElement("div");
  pathHtml.className = "route-summary";
  pathHtml.innerHTML = `<strong>Path:</strong> ${result.path.map((id) => `Node ${id}`).join(" → ")}`;
  routePanel.appendChild(pathHtml);

  if (closures.length > 0) {
    const closuresSection = document.createElement("div");
    closuresSection.className = "closures-section";
    closuresSection.innerHTML = `<strong>Active Closures:</strong> ` +
      closures.map((c) => `Edge ${c.edge} (${formatPerMille(c.perMille)} - ${htmlEscape(c.reason)})`).join(", ");
    routePanel.appendChild(closuresSection);
  }

  // Map canvas: render route polyline via SVG fallback using pseudo-coordinates
  // derived from path order (real x/y live server-side in the bundled graph).
  mapCanvas = el("map-canvas");
  if (mapCanvas) {
    const pseudoNodes = result.path.map((id, i) => ({
      id,
      x: i * 100,
      y: 50,
    }));
    renderSVGMap(pseudoNodes, result.path, closures, mapCanvas);
  }
}

function renderClosurePanel(closures: Closure[]): void {
  if (!closurePanel) return;
  closurePanel.innerHTML = "";

  const intro = document.createElement("p");
  intro.className = "panel-note";
  intro.textContent = `Currently ${closures.length} closure(s) active.`;
  closurePanel.appendChild(intro);

  if (closures.length === 0) {
    const empty = document.createElement("p");
    empty.className = "panel-empty";
    empty.textContent = "No closures active. The overlay is empty — every route below is the static truth.";
    closurePanel.appendChild(empty);
    return;
  }

  // A wall of 128 identical rows is unreadable. Severity is carried by
  // data-permille (full closures are tinted and ruled) so the eye can sort.
  const list = document.createElement("ul");
  list.className = "closure-list";
  closures.forEach((c) => {
    const li = document.createElement("li");
    li.dataset.permille = String(c.perMille);
    const edge = document.createElement("span");
    edge.className = "closure-meta";
    edge.textContent = `Edge ${c.edge}:`;
    const reason = document.createElement("span");
    reason.className = "closure-reason";
    reason.textContent = htmlEscape(c.reason);
    const factor = document.createElement("span");
    factor.className = "closure-meta";
    factor.textContent = formatPerMille(c.perMille);
    li.append(edge, reason, factor);
    list.appendChild(li);
  });
  closurePanel.appendChild(list);
}

function renderBenchPanel(rows: BenchmarkRow[]): void {
  if (!benchPanel) return;
  benchPanel.innerHTML = "";

  if (rows.length === 0) {
    const empty = document.createElement("p");
    empty.className = "panel-empty";
    empty.textContent = "Run a benchmark to compare static vs dynamic routing latency.";
    benchPanel.appendChild(empty);
    return;
  }

  const scroll = document.createElement("div");
  scroll.className = "bench-scroll";

  const table = document.createElement("table");
  table.className = "benchmark-card";

  const thead = document.createElement("thead");
  const headRow = document.createElement("tr");
  for (const h of ["Query", "Static (ms)", "Dynamic (ms)", "Pct", "Delta (ms)"]) {
    const th = document.createElement("th");
    th.textContent = h;
    headRow.appendChild(th);
  }
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  rows.forEach((row, i) => {
    const tr = document.createElement("tr");
    const pct = row.staticMs > 0 ? Math.round((row.dynamicMs / row.staticMs) * 1000) / 10 : 0;
    tr.innerHTML = `
      <td class="query">Q${i + 1}</td>
      <td class="static">${row.staticMs}</td>
      <td class="dynamic">${row.dynamicMs}</td>
      <td class="pct">${pct}%</td>
      <td class="delta">${(row.dynamicMs - row.staticMs).toFixed(2)}</td>
    `;
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  scroll.appendChild(table);

  // Percentile summary. The per-query rows above are honest but useless as a
  // headline: a run of 100 queries cannot be read at a glance, and "is the
  // dynamic path actually dearer?" is the question this card exists to answer.
  // nearest-rank over the SAME measured samples, so no second measurement is
  // taken and no number can drift between the table and the summary.
  const statics = rows.map((r) => r.staticMs).sort((a, b) => a - b);
  const dynamics = rows.map((r) => r.dynamicMs).sort((a, b) => a - b);

  const percentileTable = document.createElement("table");
  percentileTable.className = "benchmark-card benchmark-percentiles";

  const pctHead = document.createElement("thead");
  const pctHeadRow = document.createElement("tr");
  for (const h of ["Percentile", "Static (ms)", "Dynamic (ms)"]) {
    const th = document.createElement("th");
    th.textContent = h;
    pctHeadRow.appendChild(th);
  }
  pctHead.appendChild(pctHeadRow);
  percentileTable.appendChild(pctHead);

  const pctBody = document.createElement("tbody");
  for (const pct of [50, 95, 99]) {
    const tr = document.createElement("tr");
    tr.className = `bench-row bench-p${pct}`;
    const s = nearestRankPercentile(statics, pct);
    const d = nearestRankPercentile(dynamics, pct);
    // undefined only when rows is empty, which is guarded above.
    const label = document.createElement("td");
    label.className = "label";
    label.textContent = `p${pct}`;
    const staticCell = document.createElement("td");
    staticCell.className = "static";
    staticCell.textContent = formatMs(s ?? 0);
    const dynamicCell = document.createElement("td");
    dynamicCell.className = "dynamic";
    dynamicCell.textContent = formatMs(d ?? 0);
    tr.append(label, staticCell, dynamicCell);
    pctBody.appendChild(tr);
  }
  percentileTable.appendChild(pctBody);
  scroll.appendChild(percentileTable);
  benchPanel.appendChild(scroll);
}

function renderColdStartBanner(visible: boolean): void {
  if (!coldStartBanner) return;
  if (visible) {
    coldStartBanner.classList.remove("hidden");
    coldStartBanner.style.display = "";
  } else {
    coldStartBanner.classList.add("hidden");
    coldStartBanner.style.display = "none";
  }
}

// --- Main bootstrap ---

async function init(): Promise<void> {
  routePanel = el("route-panel");
  closurePanel = el("closure-panel");
  benchPanel = el("bench-panel");
  coldStartBanner = el("cold-start-banner");
  refreshBannerLink = $<HTMLAnchorElement>("refresh-banner");

  sourceInput = $<HTMLInputElement>("route-source");
  targetInput = $<HTMLInputElement>("route-target");
  algorithmSelect = $<HTMLSelectElement>("route-algorithm");
  goButton = $<HTMLButtonElement>("route-go");

  closureEdgeInput = $<HTMLInputElement>("closure-edge");
  closureReasonInput = $<HTMLInputElement>("closure-reason");
  closurePerMilleInput = $<HTMLInputElement>("closure-permille");
  applyClosureButton = $<HTMLButtonElement>("closure-apply");
  resetClosuresButton = $<HTMLButtonElement>("closure-reset");

  benchSourceInput = $<HTMLInputElement>("bench-source");
  benchTargetInput = $<HTMLInputElement>("bench-target");
  benchRunButton = $<HTMLButtonElement>("bench-run");

  renderColdStartBanner(false);

  if (refreshBannerLink) {
    refreshBannerLink.onclick = (ev) => {
      ev.preventDefault();
      void handleRouteGo();
    };
  }

  // The banner's explicit retry affordance. The inline <a id="refresh-banner">
  // stays for the same action so both controls prove the same path.
  const retryButton = $<HTMLButtonElement>("banner-retry");
  if (retryButton) {
    retryButton.onclick = () => {
      void handleRouteGo();
    };
  }

  const routeForm = el("route-form");
  if (routeForm && goButton) {
    routeForm.onsubmit = (ev) => {
      ev.preventDefault();
      void handleRouteGo();
    };
  }

  const benchForm = el("bench-form");
  if (benchForm && benchRunButton) {
    benchForm.onsubmit = (ev) => {
      ev.preventDefault();
      void handleBenchRun();
    };
  }

  if (applyClosureButton) {
    applyClosureButton.onclick = async () => {
      if (!closureEdgeInput || !closureReasonInput || !closurePerMilleInput) return;
      const edgeV = parseNodeIdInput(closureEdgeInput.value, "Edge ID");
      if (!edgeV.ok) { showFieldError("closure-error", edgeV.message); return; }
      const reason = closureReasonInput.value.trim() || "unspecified";
      const pmV = parsePerMilleInput(closurePerMilleInput.value);
      if (!pmV.ok) { showFieldError("closure-error", pmV.message); return; }

      try {
        const updated = await postClosures([{ edge: edgeV.id, reason, perMille: pmV.perMille }]);
        clearFieldError("closure-error");
        renderClosurePanel(updated);
      } catch (err) {
        showFieldError("closure-error", `Failed to apply closure: ${err}`);
      }
    };
  }

  if (resetClosuresButton) {
    resetClosuresButton.onclick = async () => {
      try {
        await resetClosures();
        clearFieldError("closure-error");
        renderClosurePanel([]);
      } catch (err) {
        showFieldError("closure-error", `Failed to reset closures: ${err}`);
      }
    };
  }

  // Initial load: render empty panels and fetch closures.
  try {
    const closures = await fetchClosures();
    renderClosurePanel(closures);
  } catch {
    renderColdStartBanner(true);
    renderClosurePanel([]);
  }
}

async function handleRouteGo(): Promise<void> {
  if (!sourceInput || !targetInput) return;
  const sourceV = parseNodeIdInput(sourceInput.value, "Source node");
  if (!sourceV.ok) { showFieldError("route-error", sourceV.message); return; }
  const targetV = parseNodeIdInput(targetInput.value, "Target node");
  if (!targetV.ok) { showFieldError("route-error", targetV.message); return; }

  const algorithm = (algorithmSelect?.value as Algorithm) ?? "dijkstra";

  try {
    clearFieldError("route-error");
    renderColdStartBanner(false);
    const result = await fetchRoute(sourceV.id, targetV.id, algorithm);
    const closures = await fetchClosures();
    renderRoutePanel(result, closures);
  } catch (err) {
    console.error("[console] renderRouteGo failed:", err);
    showFieldError("route-error", "Route request failed. The router may be cold — see the notice below.");
    renderColdStartBanner(true);
    renderRoutePanel(null, []);
  }
}

async function handleBenchRun(): Promise<void> {
  if (!benchSourceInput || !benchTargetInput) return;
  const sourceV = parseNodeIdInput(benchSourceInput.value, "Source node");
  if (!sourceV.ok) { showFieldError("bench-error", sourceV.message); return; }
  const targetV = parseNodeIdInput(benchTargetInput.value, "Target node");
  if (!targetV.ok) { showFieldError("bench-error", targetV.message); return; }

  try {
    clearFieldError("bench-error");
    renderColdStartBanner(false);
    const rows = await runBenchmark(sourceV.id, targetV.id);
    renderBenchPanel(rows);
  } catch (err) {
    console.error("[console] handleBenchRun failed:", err);
    showFieldError("bench-error", "Benchmark run failed. The router may be cold — see the notice below.");
    renderColdStartBanner(true);
    renderBenchPanel([]);
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", () => {
    void init();
  });
}
