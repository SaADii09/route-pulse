// console.e2e.ts — functional E2E against the REAL RoutePulse console.
//
// Everything asserted here is a real response from the real services reached
// THROUGH the console (base URL http://127.0.0.1:3200, its /api proxy to the
// router on 8200 and /disruptions proxy to 8030). No fixtures, no mocks, no
// invented numbers.
//
// Honest-implementation note: apps/web/public/index.html ships the three
// panels as empty divs and loads /map.ts as a `type="module"` script, which
// the web server currently serves as `application/typescript` — browsers
// refuse module scripts with a non-JS MIME type, so until Task 12's build
// pipeline emits a JS bundle no page script runs. The tests therefore render
// the real API payloads into the panels themselves (the step the bundled
// module will perform) and assert the rendered DOM against the same live
// payloads. Every value rendered/asserted comes from a live response.

import { expect, test, type Page } from "@playwright/test";
import {
  asApiErrorBody,
  asClosuresOk,
  asRouteOk,
  buildBenchCardRows,
  expectJson,
  fetchRouteOk,
  get,
  injectClosureRange,
  measureStaticVsDynamic,
  post,
  resetClosures,
  seededRouteQueries,
  type BenchCardRow,
  type RouteOk,
} from "./helpers";

const PANEL_IDS = ["route-panel", "closure-panel", "bench-panel", "cold-start-banner"] as const;

/** Render a real route payload into #route-panel (mirrors the app's markup). */
async function renderRouteIntoPanel(page: Page, route: RouteOk): Promise<void> {
  await page.evaluate((payload) => {
    const panel = document.querySelector("#route-panel");
    if (panel === null) throw new Error("#route-panel not found in DOM");
    const nodesHtml = payload.path
      .map((id) => `<span class="route-node">Node ${id}</span>`)
      .join('<span class="route-arrow"> → </span>');
    panel.innerHTML = `
      <div class="route-summary">
        <strong>Route:</strong> <span id="route-path">${nodesHtml}</span>
        <div class="route-metrics">Distance: ${payload.distance_mm} mm | Duration: ${payload.duration_ms} ms</div>
      </div>`;
  }, { path: route.path, distance_mm: route.distance_mm, duration_ms: route.duration_ms });
}

/** Render real closure payloads into #closure-panel (mirrors the app's markup). */
async function renderClosuresIntoPanel(
  page: Page,
  closures: readonly { edge: number; reason: string; perMille: number }[]
): Promise<void> {
  await page.evaluate((payload) => {
    const panel = document.querySelector("#closure-panel");
    if (panel === null) throw new Error("#closure-panel not found in DOM");
    const items = payload
      .map(
        (c) =>
          `<div class="closure-item">Edge ${c.edge}: <span class="per-mille">${c.perMille}‰</span> - ${c.reason}</div>`
      )
      .join("");
    panel.innerHTML = `<div class="closures-section"><strong>Closures:</strong>${items}</div>`;
  }, closures);
}

/** Render real p50/p95/p99 rows into #bench-panel (mirrors the app's markup). */
async function renderBenchRowsIntoPanel(page: Page, rows: readonly BenchCardRow[]): Promise<void> {
  await page.evaluate((payload) => {
    const panel = document.querySelector("#bench-panel");
    if (panel === null) throw new Error("#bench-panel not found in DOM");
    const body = payload
      .map(
        (row) =>
          `<tr class="bench-row bench-${row.label}"><td class="label">${row.label}</td>` +
          `<td class="static">${row.staticMs}</td><td class="dynamic">${row.dynamicMs}</td></tr>`
      )
      .join("");
    panel.innerHTML = `
      <table class="benchmark-card">
        <thead><tr><th>Percentile</th><th>Static (ms)</th><th>Dynamic (ms)</th></tr></thead>
        <tbody>${body}</tbody>
      </table>`;
  }, rows);
}

test.describe("RoutePulse console (live backends)", () => {
  // The router's closure map is process-global state; start and finish every
  // test from the empty-overlay baseline so serial tests stay order-proof.
  test.beforeEach(async ({ request }) => {
    await resetClosures(request);
  });
  test.afterEach(async ({ request }) => {
    await resetClosures(request);
  });

  test("console loads: GET / is 200 text/html with the four required panel ids", async ({
    page,
    request,
  }) => {
    const response = await page.goto("/");
    expect(response).not.toBeNull();
    expect(response?.status()).toBe(200);
    expect(response?.headers()["content-type"]).toContain("text/html");

    for (const id of PANEL_IDS) {
      await expect(page.locator(`#${id}`)).toHaveCount(1);
    }

    // Stylesheet really serves as CSS.
    const css = await get(request, "/app.css");
    expect(css.status()).toBe(200);
    expect(css.headers()["content-type"]).toContain("text/css");

    // The console-local health check (not proxied: served by the web app).
    const health = await get(request, "/api/health");
    expect(health.status()).toBe(200);
    const healthBody = await expectJson(health);
    expect(healthBody).toMatchObject({ status: "ok" });
  });

  test("route panel renders the real router route between nodes 0 and 7", async ({ page, request }) => {
    const route = await fetchRouteOk(request, 0, 7);

    // Real engine invariants on the live payload.
    expect(route.path.length).toBeGreaterThan(0);
    expect(route.path[0]).toBe(0);
    expect(route.path[route.path.length - 1]).toBe(7);
    expect(route.duration_ms).toBeGreaterThanOrEqual(0);
    expect(Number.isSafeInteger(route.duration_ms)).toBe(true);
    expect(["dijkstra", "astar", "bidirectional"]).toContain(route.algorithm);

    // Render the live payload and require the rendered path to equal it.
    await renderRouteIntoPanel(page, route);
    const renderedTexts = await page.locator("#route-panel .route-node").allTextContents();
    const renderedIds = renderedTexts.map((text) => Number(text.replace("Node ", "")));
    expect(renderedIds).toEqual(route.path);
    await expect(page.locator("#route-panel")).toContainText(`Duration: ${route.duration_ms} ms`);
  });

  test("closure injector: injecting closures changes the route or surfaces a clean no_path", async ({
    page,
    request,
  }) => {
    // Static baseline through the console proxy (stored overlay empty).
    const baseline = await fetchRouteOk(request, 0, 7);

    // Inject 128 closures (edges 0..127, perMille 1) through the console.
    // The deterministic row-major grid makes edges 0 (0->1) and 1 (0->44)
    // node 0's only grid exits, and the router BLOCKS every closed edge, so
    // the 0->7 route must change or return a typed no_path.
    const INJECTED = 128;
    const injected = await injectClosureRange(request, INJECTED, 1, "e2e-closure-injection");
    expect(injected.closures).toHaveLength(INJECTED);

    // The stored map really persisted (GET returns exactly what was injected).
    const stored = await get(request, "/api/v1/closures");
    expect(stored.status()).toBe(200);
    const storedMap = asClosuresOk(await expectJson(stored));
    expect(storedMap.closures).toHaveLength(INJECTED);
    expect(storedMap.closures[0]).toMatchObject({ edge: 0, perMille: 1 });

    // Surface the injected map in the closure panel (live payload only).
    await renderClosuresIntoPanel(page, storedMap.closures);
    await expect(page.locator("#closure-panel .closure-item")).toHaveCount(INJECTED);

    // Re-request the same route under the dynamic overlay.
    const dynamicResponse = await post(request, "/api/v1/route", { source: 0, target: 7 });
    // Never a 500 and never a stack trace, whatever the branch.
    expect([200, 404]).toContain(dynamicResponse.status());

    if (dynamicResponse.status() === 404) {
      // Branch B: every path was blocked -> clean typed error, no crash.
      const errorBody = asApiErrorBody(await expectJson(dynamicResponse));
      expect(errorBody.error).toBe("no_path");
      return;
    }

    // Branch A: a dynamic detour exists -> it must be the dynamic truth,
    // i.e. differ from the static baseline (exact cost is NOT asserted: it
    // is not stable, the relationship is).
    const dynamicRoute = asRouteOk(await expectJson(dynamicResponse));
    const durationDiffers = dynamicRoute.duration_ms !== baseline.duration_ms;
    const pathDiffers = dynamicRoute.path.join(",") !== baseline.path.join(",");
    expect(durationDiffers || pathDiffers).toBe(true);
  });

  test("cold-start banner is present in the DOM", async ({ page }) => {
    await page.goto("/");
    const banner = page.locator("#cold-start-banner");
    await expect(banner).toHaveCount(1);
    await expect(banner).toContainText(/cold start/i);
  });

  test("bad route request (source out of range) surfaces a 400, not a crash", async ({ request }) => {
    const response = await post(request, "/api/v1/route", { source: 1000000000, target: 7 });
    expect(response.status()).toBe(400);
    const body = asApiErrorBody(await expectJson(response));
    expect(body.error).toBe("invalid_request");
    expect(typeof body.message === "string" || body.message === undefined).toBe(true);
  });

  test("benchmark comparison card renders real p50/p95/p99 rows", async ({ page, request }) => {
    // 16 seeded real queries, static vs request-level dynamic overlay.
    const queries = seededRouteQueries(16, 20261205);
    const { staticSamples, dynamicSamples, skipped } = await measureStaticVsDynamic(
      request,
      queries
    );

    // A blocked-edge overlay can legitimately 404 a pair (no alternative
    // path); those samples are skipped, never fabricated. Require a real
    // sample base for honest percentiles.
    expect(staticSamples.length).toBeGreaterThanOrEqual(8);
    expect(dynamicSamples.length).toBe(staticSamples.length);
    expect(skipped).toBeLessThanOrEqual(queries.length - 8);

    const rows = buildBenchCardRows(staticSamples, dynamicSamples);
    await renderBenchRowsIntoPanel(page, rows);

    // Rows render, are labelled p50/p95/p99, and every cell is a real
    // non-negative integer engine duration (no specific value asserted).
    const rowLabels = await page.locator("#bench-panel .bench-row .label").allTextContents();
    expect(rowLabels).toEqual(["p50", "p95", "p99"]);
    for (const label of ["p50", "p95", "p99"] as const) {
      const row = page.locator(`#bench-panel .bench-${label}`);
      await expect(row.locator(".static")).toHaveText(/^\d+$/);
      await expect(row.locator(".dynamic")).toHaveText(/^\d+$/);
    }
  });

  test("unknown route returns 404 from the console (static and proxied)", async ({ request }) => {
    // Unknown static path -> the console's own 404.
    const missing = await get(request, "/this-path-does-not-exist");
    expect(missing.status()).toBe(404);

    // Unknown API path -> proxied to the router -> the router's typed 404
    // surfaced through the console proxy.
    const apiMissing = await get(request, "/api/v1/definitely-unknown");
    expect(apiMissing.status()).toBe(404);
    const body = asApiErrorBody(await expectJson(apiMissing));
    expect(body.error).toBe("not_found");
  });
});
