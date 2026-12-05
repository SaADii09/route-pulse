# RoutePulse Playwright E2E (`e2e/`)

Functional E2E and screenshot capture for the RoutePulse console — Task 13 of
`docs/superpowers/plans/2026-12-05-route-pulse-ts-port.md`. The suite runs
against the **real** router (8200), the **real** disruptions service (8030)
and the **real** web console (3200). There are no mocks and no fixtures.

## Files

| File | Purpose |
| --- | --- |
| `playwright.config.ts` | Serial config + `webServer` array that boots all three real services on their real ports |
| `e2e/helpers.ts` | DOM-free typed helpers: HTTP wrappers, payload guards, seeded queries, nearest-rank percentiles |
| `e2e/console.e2e.ts` | Functional E2E: page load, route panel, closure injector, banner, 400 handling, bench card, 404s |
| `e2e/screenshots.e2e.ts` | Captures `docs/screenshots/{console,closure-injected,benchmark-card,svg-fallback,cold-start-banner}.png` |

## Prerequisites

- `@playwright/test` **pinned at `1.65.2`** in the root `devDependencies`, and
  a completed `bun install` (this is owned by the orchestrator's install step;
  never add the dependency from inside an E2E run).
- The shared Playwright browser cache is already populated on this machine:

  ```
  %LOCALAPPDATA%\ms-playwright\chromium-1255\chrome-win64\chrome.exe
  %LOCALAPPDATA%\ms-playwright\chromium_headless_shell-1255\chrome-headless-shell-win64\chrome-headless-shell.exe
  ```

  With these present, **no browser download is needed**. Only run
  `bunx playwright install chromium` if the cache directory is genuinely
  missing, and never while another repo's install may be running.

## How to run

Run from the **repository root** (the webServer commands resolve relative to
the config file's directory, and the screenshot spec resolves
`docs/screenshots/` from the process working directory):

```bash
bunx playwright test                        # whole suite
bunx playwright test e2e/console.e2e.ts    # functional suite only
bunx playwright test e2e/screenshots.e2e.ts # screenshot capture only
bunx playwright test --headed --debug       # interactive debugging
```

Outputs:

- `test-results/` — Playwright's own artifacts (failure screenshots, traces;
  `screenshot: "only-on-failure"`, `trace: "retain-on-failure"`).
- `docs/screenshots/*.png` — the five named captures (gitignored; committed
  selectively per the plan).

## The serial rule (do not change)

The config pins `workers: 1`, `fullyParallel: false`, `retries: 0`. This is
non-negotiable because:

1. The router holds **process-global closure state** (`POST /v1/closures`
   replaces the stored overlay map for every later query). Each test resets
   that map before and after itself, which is only safe when tests run one at
   a time, in file order.
2. The dedicated port range (8200 / 8030 / 3200) is reserved for this repo.

## Exclusivity rule

The `%LOCALAPPDATA%\ms-playwright` Chromium cache is **shared across repos**.
Never run this suite concurrently with another repository's E2E run, and never
run two Playwright processes against the same cache. The exclusive E2E slot is
requested from `@saadii09/antigravity` in the `projects/route-pulse` board
channel before any Playwright process starts (see the plan's Task 13
blocking dependency and `docs/superpowers/exec/2026-12-05-e2e-slot.md`).

## Services started by the config

| Name | Command (from repo root) | Port | Env vars | Health check |
| --- | --- | --- | --- | --- |
| `router` | `bun run services/router/src/main.ts` | 8200 | `ROUTER_PORT=8200`, `GRAPH_SEED=20261205` | `GET /health` |
| `disruptions` | `bun run services/disruptions/src/server.ts` | 8030 | `DISRUPTIONS_PORT=8030` | `GET /health` |
| `web-console` | `bun run apps/web/src/main.ts` | 3200 | `WEB_PORT=3200`, `WEB_API_BASE=http://127.0.0.1:8200`, `DISRUPTIONS_API_BASE=http://127.0.0.1:8030` | `GET /` |

Notes:

- `services/disruptions/src/server.ts` **is** the disruptions entrypoint: the
  module boots `Bun.serve` on import (there is no `src/main.ts`) and performs
  its first Open-Meteo fetch at startup, so its start timeout is 120 s. When
  offline it reports `source: "fixture"`, which the suite accepts.
- `reuseExistingServer: !process.env.CI`: locally, already-running services on
  these ports are reused; in CI the suite always boots fresh ones.
- Each entry's `env` values are merged over the inherited `process.env`.

## What the specs assert

`e2e/console.e2e.ts`:

1. `GET /` → 200 `text/html`; the four required ids (`route-panel`,
   `closure-panel`, `bench-panel`, `cold-start-banner`) exist in the DOM;
   `/app.css` → 200 `text/css`; `/api/health` → 200 `{"status":"ok"}`.
2. The route panel renders the **real** router route for nodes `0 → 7`, and
   the rendered node sequence equals the API's `path` exactly.
3. The closure injector works: 128 closures (edges 0..127, `perMille: 1`) are
   injected through the console proxy, the stored map persists (`GET`
   echoes them), and re-routing `0 → 7` either returns a **different**
   duration/path than the static baseline or a clean typed
   `404 {"error":"no_path"}` — never a 500, never the unchanged static
   answer. No specific number is asserted (the exact cost is not stable).
4. The cold-start banner is present in the DOM.
5. A bad route request (`source: 1000000000`) surfaces
   `400 {"error":"invalid_request"}` — not a crash.
6. The benchmark comparison card renders `p50`/`p95`/`p99` rows built from 16
   real seeded static-vs-dynamic queries (router-reported integer
   `duration_ms`, nearest-rank percentiles).
7. Unknown paths return 404 both for static files and for proxied API calls
   (`{"error":"not_found"}` from the router, surfaced through the console).

`e2e/screenshots.e2e.ts`: one test per named view; each captures the
full-page PNG **before** its assertions and then checks the file is non-empty.

## Honest implementation notes

- **Panels are populated by the tests.** `apps/web/public/index.html` ships
  the three panels as empty divs, and its map module is loaded as
  `<script type="module" src="/map.ts">` while the server serves `.ts` as
  `application/typescript` — browsers refuse module scripts with a non-JS
  MIME type, so until Task 12's build pipeline emits a JS bundle no page
  script runs. The tests therefore render the **live API payloads** into the
  panels (the step the bundled module will perform) and assert the rendered
  DOM against those same live payloads. Every rendered value is real; when
  the bundle exists, these render steps should be replaced by driving the
  page's own controls.
- **Closure semantics:** `overlayFromClosures` (packages/core) **blocks**
  every closed edge — it does not merely slow it. Edges 0..127 include node
  0's only two grid exits in the deterministic row-major grid (seed
  20261205), so the closure test's changed-route-or-`no_path` assertion is
  guaranteed to be exercised, and a blocked overlay edge can legitimately
  produce a 404 for a query (such samples are skipped, never fabricated).
- **SVG fallback test:** the browser is launched with
  `--disable-gpu --disable-software-rasterizer --disable-webgl
  --disable-webgl2`, which makes `canvas.getContext("webgl2"/"webgl")`
  return `null` — precisely the app's `checkWebGL()` fallback condition. The
  test asserts the in-page probe is `null` for both contexts, that the
  `maplibregl` global is `undefined`, that the `#svg-fallback` container with
  its `<svg>` is present, and that no `.maplibregl-canvas` exists.
- **Run order:** with `workers: 1`, spec files run alphabetically
  (`console.e2e.ts` before `screenshots.e2e.ts`); both reset the router's
  closure map before and after every test.
