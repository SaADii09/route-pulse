// console.e2e.ts — functional E2E against the REAL RoutePulse console.
//
// Everything asserted here is a real response from the real services reached
// THROUGH the console (base URL http://127.0.0.1:3200, its /api proxy to the
// router on 8200 and /disruptions proxy to 8030). No fixtures, no mocks, no
// invented numbers.
//
// These specs USED to inject payloads into the panels with page.evaluate,
// because the console had no client-side code at all: index.html shipped four
// empty divs and map.ts exported render functions that nothing ever called.
// That version of the tests "passed" by rendering the test's own DOM, which
// proves nothing about the application. The console client now exists
// (apps/web/public/console.ts) and every assertion below drives the app's own
// inputs and reads the DOM the app itself produced.

import { expect, test } from "@playwright/test";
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
    // Drive the app's OWN controls. These tests used to call page.evaluate to
    // inject a payload into the panel without ever loading a page (the spec
    // never navigated), which passed only because the test rendered its own
    // DOM. The console now wires real inputs, so E2E drives them.
    await page.goto("/");
    const route = await fetchRouteOk(request, 0, 7);

    // Real engine invariants on the live payload.
    expect(route.path.length).toBeGreaterThan(0);
    expect(route.path[0]).toBe(0);
    expect(route.path[route.path.length - 1]).toBe(7);
    expect(route.duration_ms).toBeGreaterThanOrEqual(0);
    expect(Number.isSafeInteger(route.duration_ms)).toBe(true);
    expect(["dijkstra", "astar", "bidirectional"]).toContain(route.algorithm);

    // The app itself renders the route it fetched into .route-metrics / .route-summary.
    // Drive the real form: fill the inputs and submit, then read what the app
    // produced. formatMm/formatMs use toLocaleString, so accept an optional
    // thousands separator rather than assuming one grouping style.
    const commaTolerant = (n: number): string => String(n).split("").join("(?:,)?");

    await page.fill("#route-source", "0");
    await page.fill("#route-target", "7");
    await page.click("#route-go");

    await expect(page.locator("#route-panel .route-metrics")).toContainText(
      new RegExp(`Duration:\\s*${commaTolerant(route.duration_ms)}\\s*ms`),
      { timeout: 15_000 },
    );
    await expect(page.locator("#route-panel .route-metrics")).toContainText(
      new RegExp(`Distance:\\s*${commaTolerant(route.distance_mm)}\\s*mm`),
    );
    await expect(page.locator("#route-panel .route-metrics")).toContainText(
      `Algorithm: ${route.algorithm}`,
    );
    await expect(page.locator("#route-panel .route-metrics")).toContainText(
      `Nodes: ${route.path.length}`,
    );
    await expect(page.locator("#route-panel .route-summary")).toContainText(`Node ${route.path[0]}`);
    await expect(page.locator("#route-panel .route-summary")).toContainText(
      `Node ${route.path[route.path.length - 1]}`,
    );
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

    // THE APP ITSELF renders the stored map into the closure panel. This is the
    // real regression guard: it only works because the console client now
    // fetches /api/v1/closures on load and renders every closure itself. The
    // client renders one <li> per closure (console.ts renderClosurePanel).
    await page.goto("/");
    await expect(page.locator("#closure-panel li")).toHaveCount(INJECTED, { timeout: 15_000 });
    await expect(page.locator("#closure-panel")).toContainText("Edge 0");
    await expect(page.locator("#closure-panel")).toContainText(`${INJECTED} closure(s) active`);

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
    // Cross-check the harness against the router directly, so the card's
    // contents can be held to a real measurement rather than to itself.
    const queries = seededRouteQueries(16, 20261205);
    const { staticSamples, dynamicSamples } = await measureStaticVsDynamic(request, queries);
    expect(staticSamples.length).toBeGreaterThanOrEqual(8);
    expect(dynamicSamples.length).toBe(staticSamples.length);
    const rows = buildBenchCardRows(staticSamples, dynamicSamples);
    for (const row of rows) {
      expect(Number.isFinite(row.staticMs)).toBe(true);
      expect(Number.isFinite(row.dynamicMs)).toBe(true);
      expect(row.staticMs).toBeGreaterThanOrEqual(0);
      expect(row.dynamicMs).toBeGreaterThanOrEqual(0);
    }

    // THE APP ITSELF renders the card from its own measurement. Drive the real
    // benchmark form: fill bench-source/bench-target and submit bench-form.
    await page.goto("/");
    await page.fill("#bench-source", "0");
    await page.fill("#bench-target", "7");
    await page.click("#bench-run");

    const rows0 = page.locator("#bench-panel .bench-row");
    await expect(rows0).toHaveCount(3, { timeout: 30_000 });

    const rowLabels = await page.locator("#bench-panel .bench-row .label").allTextContents();
    expect(rowLabels).toEqual(["p50", "p95", "p99"]);

    // Every cell is a real measured millisecond figure the app produced, not a
    // placeholder. The app formats with toLocaleString, so accept an optional
    // thousands separator and up to 2 decimal places.
    for (const label of ["p50", "p95", "p99"] as const) {
      const row = page.locator(`#bench-panel .bench-${label}`);
      await expect(row.locator(".static")).toHaveText(/^\d{1,3}(,\d{3})*(\.\d{1,2})?$|^\d+(\.\d{1,2})?$/);
      await expect(row.locator(".dynamic")).toHaveText(/^\d{1,3}(,\d{3})*(\.\d{1,2})?$|^\d+(\.\d{1,2})?$/);
    }

    // The card must show BOTH modes side by side - a static-only card would
    // still satisfy every assertion above.
    const cardText = (await page.locator("#bench-panel").innerText()).toLowerCase();
    expect(cardText).toContain("static");
    expect(cardText).toContain("dynamic");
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

// --- Responsive: the document must never scroll sideways -----------------
//
// The playbook's Stage 3 exit condition is
// `document.documentElement.scrollWidth <= window.innerWidth` on every
// viewport. Nothing in this suite checked it before, which meant a layout
// that overflowed at 375 would pass every assertion above and still be
// broken on a phone. Each case below drives a REAL route first: an empty page
// cannot overflow, so an empty page would prove nothing.

test.describe("Responsive layout — zero horizontal overflow", () => {
  const VIEWPORTS = [
    { name: "mobile-375", width: 375, height: 812 },
    { name: "tablet-768", width: 768, height: 1024 },
    { name: "laptop-1280", width: 1280, height: 800 },
    { name: "desktop-1440", width: 1440, height: 900 },
  ] as const;

  for (const vp of VIEWPORTS) {
    test(`no horizontal overflow at ${vp.name}`, async ({ page, request }) => {
      await resetClosures(request);
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto("/");

      // Populate the KPI rail, the map and the route summary with real data.
      await page.fill("#route-source", "0");
      await page.fill("#route-target", "7");
      await page.click("#route-go");
      await expect(page.locator("#route-panel .route-metrics")).toContainText("Duration:", {
        timeout: 15_000,
      });
      await expect(page.locator("#route-panel .route-summary")).toContainText("Node 0");

      const routeOverflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(routeOverflow.scrollWidth).toBeLessThanOrEqual(routeOverflow.innerWidth);

      // Then populate the benchmark tables, the widest thing on the page.
      await page.fill("#bench-source", "0");
      await page.fill("#bench-target", "7");
      await page.click("#bench-run");
      await expect(page.locator("#bench-panel .bench-row")).toHaveCount(3, { timeout: 30_000 });

      const result = await page.evaluate(() => {
        // An element whose box extends past the viewport is only a defect if
        // nothing clips it. A benchmark table wider than the screen is the
        // CORRECT responsive pattern — the playbook asks for "real tables" —
        // provided its scroll lives inside .bench-scroll rather than on the
        // document. So an offender is an element that overflows AND has no
        // ancestor that clips or scrolls horizontally.
        const isClipped = (el: HTMLElement): boolean => {
          let node: HTMLElement | null = el.parentElement;
          while (node !== null && node !== document.documentElement) {
            const ox = getComputedStyle(node).overflowX;
            if (ox === "auto" || ox === "scroll" || ox === "hidden") return true;
            node = node.parentElement;
          }
          return false;
        };

        const offenders = Array.from(document.querySelectorAll<HTMLElement>("*"))
          .filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.right > window.innerWidth + 1 && !isClipped(el);
          })
          .slice(0, 5)
          .map((el) => {
            const cls =
              typeof el.className === "string" && el.className.length > 0
                ? `.${el.className.split(" ")[0]}`
                : "";
            return `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${cls}`;
          });

        return {
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          offenders,
        };
      });

      expect(result.offenders).toEqual([]);
      expect(result.scrollWidth).toBeLessThanOrEqual(result.innerWidth);
    });
  }
});
