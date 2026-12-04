# RoutePulse (TypeScript + Bun port) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (execution method already supplied by the principal: parallel fan-out on strictly disjoint files, orchestrator merges and runs the verification gate after every merge).

**Goal:** Build RoutePulse as a 100% TypeScript + Bun monorepo: a deterministic integer-weight routing/VRP/isochrone engine, a Bun HTTP API on port 8200, a Bun Open-Meteo disruption service on port 8030, a Bun-served map console on port 3200, a 1,000+ query latency benchmark, Playwright E2E, CI, and free-first deploy manifests.

**Architecture:** The engine is pure TypeScript in `packages/core` with zero I/O so the server and the benchmark share exactly one code path — that is what makes the static-vs-dynamic comparison honest. Services and the web app are thin `Bun.serve` shells over it. Dynamic overlays are applied at query time and never mutate the base graph.

**Tech Stack:** Bun 1.4.5, TypeScript strict, `bun test`, `@playwright/test@1.65.2`, MapLibre GL (CDN) with SVG fallback.

**Spec:** [`docs/superpowers/specs/2026-12-05-route-pulse-ts-port-design.md`](../specs/2026-12-05-route-pulse-ts-port-design.md) — read both before starting. `SPEC.md` is amended for language only.

## Global Constraints

- 100% TypeScript (`.ts`/`.tsx` only), Bun only: `bun install`, `bun run`, `bunx`, `bun test`. **Zero** `.js`/`.mjs` source files, **zero** `npm`/`npx`/`node` invocations.
- Ports, strictly isolated: router `8200`, disruptions `8030`, web `3200`.
- `@playwright/test` pinned `1.65.2`; shared `%LOCALAPPDATA%\ms-playwright` cache; serial E2E; exclusive slot requested from `@saadii09/antigravity` in `projects/route-pulse` before Task 13.
- Every edge weight is an integer count of milliseconds; every coordinate an integer count of millimetres. No float arithmetic on any cost path.
- Update `PROGRESS.json` and `PROGRESS.md` before starting and immediately after finishing every task group.
- No questions to the principal — board only (`projects/route-pulse`, tag `@saadii09/antigravity`).
- Commits are owned by the orchestrator; parallel writers work in disjoint worktrees.

## Review Focus

1. **Unreachable target / disconnected graph** — `POST /v1/route` must return a typed 404-ish
   `{ error: "no_path", source, target }` with HTTP 404, not throw, not return `Infinity`.
   *Pinned by:* Task 3 (`test/route.test.ts` "no path" case).
2. **Self-loop / source === target query** — `POST /v1/route` with `source === target` must return
   `{ distance_mm: 0, duration_ms: 0, path: [source] }`, not an empty path.
   *Pinned by:* Task 3.
3. **Closure that blocks the only path** — after `POST /v1/closures`, `/v1/route` must either find
   the next-best detour or return `no_path`; it must never silently return the closed path, and the
   base graph must be provably unchanged (node/edge counts identical after 50 closure mutations).
   *Pinned by:* Task 5 (graph immutability) + Task 12.
4. **Malformed / hostile request body** — unknown fields, `source` out of range, non-integer
   weights, `budget_ms: 0`, negative capacity, empty `targets` array must each yield HTTP 400 with
   a stable `{ error: "invalid_request", message }`, never a 500 or a stack trace.
   *Pinned by:* Task 6 + Task 8.
5. **Open-Meteo unreachable / rate-limited** — the disruptions service must fall back to the
   deterministic offline fixture (same output for the same seed) and report `source: "fixture"`
   rather than hanging or returning an empty overlay.
   *Pinned by:* Task 9 + Task 10.
6. **Determinism across runs** — the same query seed must produce byte-identical
   `benchmarks/results.json` percentiles on two consecutive runs on the same machine.
   *Pinned by:* Task 11 (idempotence assertion).

---

### Task 1: Monorepo scaffold, strict TS config, Bun workspaces

**Files:**
- Create: `package.json`, `tsconfig.base.json`, `.gitignore` (append), `.env.example`,
  `packages/core/package.json`, `services/router/package.json`,
  `services/disruptions/package.json`, `apps/web/package.json`, `benchmarks/package.json`
- Test: none (Task 2 proves it compiles)

**Interfaces:**
- Produces: workspace root with scripts `lint`, `typecheck`, `test`, `build`, `bench`, `verify`;
  each package named `@route-pulse/<name>` with `"type": "module"` and `module: "bundler"` resolution.

**Global task settings:** every `tsconfig.json` extends `../../tsconfig.base.json` and sets
`strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: true`,
`noEmit: true`, `verbatimModuleSyntax: true`, `isolatedModules: true`.

- [ ] **Step 1: Create the root `package.json`** — `private: true`, `workspaces:
      ["packages/*", "services/*", "apps/*", "benchmarks"]`, scripts `lint` (typecheck-only stub is
      NOT acceptable: use `bunx tsc --noEmit -p tsconfig.json`), `typecheck`, `test`
      (`bun test --cwd .` recursively — verify the exact flag on Bun 1.4.5 and record the working
      form), `build` (see Task 12), `bench`, `verify`.
- [ ] **Step 2: Create the four package `package.json` files and the five `tsconfig.json` files**
      with the global settings above; `packages/core` has no dependencies, the others depend on
      `@route-pulse/core` via `workspace:*`.
- [ ] **Step 3: Create `.env.example`** documenting `ROUTER_PORT=8200`,
      `DISRUPTIONS_PORT=8030`, `WEB_PORT=3200`, `GRAPH_SEED=20261205`,
      `BENCH_QUERIES=1200`, `CLOSURE_PER_MILLE=20`, `OPEN_METEO_BASE_URL`,
      `DISRUPTIONS_FIXTURE=0`, `WEB_API_BASE=http://localhost:8200`.
- [ ] **Step 4: Append to `.gitignore`**: `node_modules/`, `dist/`, `*.tsbuildinfo`,
      `benchmarks/results.local.json`, `docs/screenshots/` (screenshots are committed selectively).
- [ ] **Step 5: Verify** — `bun install` then `bunx tsc --noEmit -p tsconfig.base.json` exits 0.
- [ ] **Step 6: Commit** — `git add -A && git commit -m "chore: Step 1 monorepo scaffold (bun workspaces, strict TS)"`.

---

### Task 2: `packages/core` — graph, heap, loader, deterministic bundled extract

**Files:**
- Create: `packages/core/src/heap.ts`, `packages/core/src/graph.ts`,
  `packages/core/src/graph_loader.ts`, `packages/core/src/seed.ts`
- Test: `packages/core/test/graph.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `class MinHeap<K>` with `push(key: number, value: number): void`, `pop(): { key: number; value: number } | undefined`, `readonly size: number`.
  - `interface RoadGraph { readonly nodeCount: number; readonly edgeCount: number; readonly x: Int32Array; readonly y: Int32Array; readonly edgeFrom: Int32Array; readonly edgeTo: Int32Array; readonly edgeWeightMs: Int32Array; readonly names: readonly string[]; edgeId(from: number, to: number): number; }`
  - `createGraph(nodeCount: number, names: readonly string[]): RoadGraph`
  - `addEdge(g: RoadGraph, from: number, to: number, weightMs: number): void` (rejects non-integers / negatives / out-of-range nodes)
  - `loadGraphFromGeoJSON(input: unknown): RoadGraph` (validates structure)
  - `bundledGraph(seed = Number(process.env.GRAPH_SEED ?? 20261205)): RoadGraph` — deterministic named grid
  - `lcg(seed: number): () => number` — deterministic generator

- [ ] **Step 1: Write the failing tests** — `packages/core/test/graph.test.ts`:
  - `addEdge` throws on a non-integer weight, on a negative weight, on an out-of-range node.
  - `bundledGraph(20261205)` returns the identical `nodeCount`/`edgeCount` across two calls, and identical `edgeWeightMs` for the first 50 edges.
  - `bundledGraph(20261205)` differs from `bundledGraph(7)` (seed actually matters).
  - bundled graph counts are within `1500 <= nodeCount <= 3000` and `edgeCount >= 3 * nodeCount`.
  - every node is reachable from node 0 (walk the CSR adjacency the loader builds).
  - `loadGraphFromGeoJSON` throws on a missing `features` key.
  - `lcg(42)` yields the same first ten values on two instances.
- [ ] **Step 2: Run** — `bun test packages/core/test/graph.test.ts` → FAIL (modules missing).
- [ ] **Step 3: Implement** `heap.ts` (binary min-heap over parallel `number[]`, sift-up/down,
      comparator on key then value for determinism), `seed.ts` (32-bit LCG:
      `s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296`), `graph.ts` (typed-array
      backed, `addEdge` appends and keeps `from`/`to` index arrays; `edgeId` does a linear scan is
      NOT acceptable — build an adjacency CSR on a final `finalize()` call invoked by the loader),
      `graph_loader.ts` (`bundledGraph` builds an `n x n` named grid with a seeded LCG jitter and
      integer-mm planar coordinates, weights = integer ms derived from the millimetre distance so
      static costs are exact).
- [ ] **Step 4: Run** — the same command passes; record the count.
- [ ] **Step 5: Commit** — `git commit -m "feat(core): integer road graph, min-heap, deterministic bundled extract"`.

---

### Task 3: `packages/core` — Dijkstra, A*, Bidirectional Dijkstra, isochrone

**Files:**
- Create: `packages/core/src/dijkstra.ts`, `packages/core/src/isochrone.ts`, `packages/core/src/costs.ts`
- Test: `packages/core/test/dijkstra.test.ts`, `packages/core/test/isochrone.test.ts`

**Interfaces:**
- Consumes: `RoadGraph`, `MinHeap` (Task 2).
- Produces:
  - `interface RouteResult { readonly source: number; readonly target: number; readonly distanceMm: number; readonly durationMs: number; readonly path: readonly number[]; readonly algorithm: "dijkstra" | "astar" | "bidirectional"; }`
  - `dijkstra(g: RoadGraph, source: number, target: number): RouteResult | null`
  - `astar(g: RoadGraph, source: number, target: number): RouteResult | null`
  - `bidirectionalDijkstra(g: RoadGraph, source: number, target: number): RouteResult | null`
  - `isochrone(g: RoadGraph, source: number, budgetMs: number): { readonly reachable: readonly number[]; readonly reachFraction: number; readonly maxMs: number; readonly nodesWithinBudget: number }`
  - `lowerBoundMs(g: RoadGraph, source: number, target: number): number` — admissible integer lower bound from millimetre distance and the graph's max speed.

- [ ] **Step 1: Write the failing tests**:
  - on the bundled graph, `dijkstra`, `astar` and `bidirectionalDijkstra` return equal `durationMs` for 200 seeded pairs (exact integer equality — the tie-break rule is documented and identical).
  - the returned `path` starts at `source`, ends at `target`, and its consecutive edge weights sum exactly to `durationMs`.
  - `dijkstra(g, 5, 5)` returns `path: [5]`, `durationMs: 0` (Review Focus #2).
  - an unreachable target returns `null` (Review Focus #1).
  - `isochrone` with `budgetMs: 0` returns `reachable: [source]`, `reachFraction > 0`, `maxMs: 0`.
  - `isochrone` with a budget of `2 * (full-graph max shortest path)` covers `> 0.95` of nodes and `reachFraction === 1` within rounding.
  - `lowerBoundMs` never exceeds the true shortest-path cost for those 200 pairs.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** — `costs.ts` (integer only: `(distMm * perMille) / speed` style helpers all
      terminating in a documented `Math.round`/shift with the invariant stated in a comment);
      `dijkstra.ts` (binary-heap Dijkstra with a `dist` `Float64Array`? **no** — `Int32Array` cannot
      hold large ms; use a `number[]` and assert `Number.isSafeInteger` in tests; A* = same loop with
      the `lowerBoundMs` priority; bidirectional = two heaps meeting on a settled node, tie-break by
      lower node id); `isochrone.ts` (Dijkstra truncated at the budget, walking the settled set).
- [ ] **Step 4: Run** → PASS; record counts (must be ≥ the tests named above; total core tests ≥ 12).
- [ ] **Step 5: Commit** — `git commit -m "feat(core): dijkstra, A*, bidirectional dijkstra, isochrone"`.

---

### Task 4: `packages/core` — overlay map, VRP, immutability

**Files:**
- Create: `packages/core/src/overlays.ts`, `packages/core/src/vrp.ts`, `packages/core/src/index.ts`
- Modify: `packages/core/src/dijkstra.ts` (accept an optional overlay) — append `overlay?: EdgeCost`
  to the three search functions and `isochrone`.
- Test: `packages/core/test/overlays.test.ts`, `packages/core/test/vrp.test.ts`

**Interfaces:**
- Consumes: Task 2, Task 3.
- Produces:
  - `interface EdgeCost { perMille(edgeId: number): number; blocked(edgeId: number): boolean; readonly size: number; }`
  - `emptyOverlay(): EdgeCost` — `perMille` always `1000`, `blocked` always `false`, `size: 0`.
  - `overlayFromClosures(closures: readonly Closure[]): EdgeCost`
  - `interface Closure { readonly edge: number; readonly reason: string; readonly perMille: number }`
  - `vrp(g: RoadGraph, depot: number, targets: readonly number[], vehicles?: number, capacity?: number): { readonly order: readonly number[]; readonly totalCostMs: number; readonly legs: readonly number[] }` — nearest-neighbour seed + 2-opt, integer cost.
  - `packages/core/src/index.ts` re-exports every public symbol above plus Task 2/3's.

- [ ] **Step 1: Write the failing tests**:
  - `emptyOverlay().perMille(0) === 1000 && emptyOverlay().blocked(0) === false` — i.e. the static case is literally the no-overlay code path (the design's licence for the benchmark).
  - `overlayFromClosures([{edge: 3, reason: "flood", perMille: 250}])` makes `perMille(3) === 250` and leaves `perMille(4) === 1000`.
  - a `blocked` closure on the only edge makes `dijkstra` return `null`.
  - **immutability:** snapshot `nodeCount`, `edgeCount` and the first 100 `edgeWeightMs`, run 50 random closure overlays through `dijkstra`, re-snapshot — must be identical (Review Focus #3).
  - `vrp` on 60 seeded targets: `order[0] === depot`, every target appears exactly once, `legs.length === order.length - 1`, `legs` sum equals `totalCostMs`.
  - `vrp` 2-opt improves the nearest-neighbour seed cost for 30 seeded instances (`twoOpt <= nn`, and strictly less for at least one instance).
  - `vrp` throws on an empty `targets` array and on a `depot` outside the graph (Review Focus #4).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** — `overlays.ts` (two `Map`s, `size` = sum, pure functions, no graph
      reference so it *cannot* mutate the graph); `vrp.ts` (nearest-neighbour from the depot over
      precomputed all-pairs costs via repeated Dijkstra, then 2-opt segment reversal on the integer
      cost matrix, `capacity` splits into routes when > 1 vehicle); `index.ts`.
- [ ] **Step 4: Run** → PASS; record the full `bun test` count for `packages/core`.
- [ ] **Step 5: Commit** — `git commit -m "feat(core): query-time overlays, VRP 2-opt, public API"`.

---

### Task 5: `services/router` — Bun HTTP API + integration tests

**Files:**
- Create: `services/router/src/server.ts`, `services/router/src/routes.ts`, `services/router/src/index.ts`
- Test: `services/router/test/integration.test.ts`

**Interfaces:**
- Consumes: `packages/core` public API (Task 4).
- Produces: `createRouter(config: { port: number; graph: RoadGraph }): { readonly server: ReturnType<typeof Bun.serve>; readonly url: string }` and a `GET /health` shape `{ status: "ok", graph: { nodes, edges }, uptime_ms }`.

- [ ] **Step 1: Write the failing integration tests** (`bun test`, start the server on port `0` and
      read the assigned port — never bind `8200` in tests):
  - `GET /health` → 200, `graph.nodes` equals the bundled graph's `nodeCount`.
  - `POST /v1/route` `{source, target}` → 200 with `durationMs` an integer, `path` starting/ending at the endpoints, `algorithm` one of the three names; `{source, target, algorithm: "astar"}` honours it.
  - `POST /v1/route` `{source: 1e9}` → **400** `{ error: "invalid_request" }` (Review Focus #4).
  - `POST /v1/route` unreachable pair → **404** `{ error: "no_path" }` (Review Focus #1).
  - `POST /v1/route` `{source: 5, target: 5}` → 200 `path: [5]`, `durationMs: 0` (Review Focus #2).
  - `POST /v1/closures` `{closures: [...]}` → 200 with the overlay echoed back; then a subsequent `/v1/route` reflects it; `GET /v1/closures` returns the same map; posting again replaces, never merges-accumulates.
  - `POST /v1/vrp` with `depot` + 30 seeded targets → 200 with the Task-4 shape; `{targets: []}` → **400**.
  - `POST /v1/isochrone` `{source, budget_ms: 0}` → 200 with `nodesWithinBudget === 1`; negative budget → **400**.
  - an unknown route → 404 `{ error: "not_found" }`; a non-POST to `/v1/route` → 405.
  - every error response body is valid JSON with an `error` string — never a stack trace (Review Focus #4).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** `routes.ts` (a small typed router: method + path match, a
      `parseBody` that validates integer node ids via `Number.isSafeInteger` and returns the 400
      shape) and `server.ts` (`Bun.serve` on `process.env.ROUTER_PORT ?? 8200`, no framework deps).
- [ ] **Step 4: Run** → PASS; record counts.
- [ ] **Step 5: Commit** — `git commit -m "feat(router): Bun HTTP API - route/vrp/isochrone/closures"`.

---

### Task 6: `services/disruptions` — Open-Meteo + deterministic fixture mode

**Files:**
- Create: `services/disruptions/src/fixtures.ts`, `services/disruptions/src/openmeteo.ts`,
  `services/disruptions/src/derivation.ts`, `services/disruptions/src/server.ts`
- Test: `services/disruptions/test/disruptions.test.ts`

**Interfaces:**
- Consumes: `packages/core` `overlayFromClosures`, `Closure`.
- Produces:
  - `deriveClosures(precipMmH: readonly number[], windGustKmh: readonly number[], edgeIds: readonly number[], seed: number): Closure[]` — deterministic, integer `perMille`, never 0.
  - `FETCH`-injected Open-Meteo client returning `{ source: "open-meteo" | "fixture"; closures: Closure[] }`; on any fetch failure or non-200 it returns the fixture payload with `source: "fixture"` (Review Focus #5).
  - `createDisruptions(config: { port: number }): { server; url }` exposing `GET /health` and `GET /v1/closures` (and `POST /v1/refresh` to force a re-fetch).

- [ ] **Step 1: Write the failing tests**:
  - `deriveClosures(same inputs, seed 9)` twice → deep-equal (determinism).
  - `deriveClosures([], [], [], 9)` → `[]` with `source: "fixture"`.
  - injected `fetch` throwing → response `source: "fixture"`, same as the no-network fixture (Review Focus #5).
  - injected `fetch` returning HTTP 200 with a valid Open-Meteo hourly body → `source: "open-meteo"`, `perMille` in `[100, 1000]`.
  - higher precipitation never yields a *higher* speed multiplier: `deriveClosures` on heavy-rain inputs produces an average `perMille` strictly greater (slower) than on dry inputs.
  - `GET /health` on the real server returns `{ status: "ok", source: "fixture" | "open-meteo" }`.
  - hostile/unknown JSON from `fetch` → still `source: "fixture"`, no throw (Review Focus #4/#5).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** — `fixtures.ts` (a seeded deterministic precipitation/wind series, no
      wall-clock dependency: index the series by a seeded position so the fixture is stable);
      `openmeteo.ts` (plain `fetch` against `OPEN_METEO_BASE_URL`, `AbortSignal.timeout(5000)`,
      every failure path routed to the fixture); `derivation.ts` (integer only: precipitation →
      `perMille` via a documented integer ramp, gusts above a threshold add bridge/highway
      penalties, every result clamped to `[100, 1000]`); `server.ts`.
- [ ] **Step 4: Run** → PASS; record counts.
- [ ] **Step 5: Commit** — `git commit -m "feat(disruptions): Open-Meteo multipliers + deterministic offline fixture"`.

---

### Task 7: `apps/web` — Bun-served map console with SVG fallback

**Files:**
- Create: `apps/web/src/server.ts`, `apps/web/src/console.ts`, `apps/web/public/index.html`,
  `apps/web/public/app.css`, `apps/web/public/map.ts`, `apps/web/public/svg-map.ts`
- Test: `apps/web/test/console.test.ts` (server-level only; Playwright covers the DOM in Task 13)

**Interfaces:**
- Consumes: router service on `WEB_API_BASE` / disruptions service.
- Produces: `createWebApp(config: { port: number; routerBase: string; disruptionsBase: string }): { server; url }`;
  static `GET /` → `text/html` containing the panels named below; `GET /api/health` proxying the router.

- [ ] **Step 1: Write the failing tests**: `GET /` → 200 `text/html` containing the strings
      `id="route-panel"`, `id="closure-panel"`, `id="bench-panel"`, `id="cold-start-banner"`;
      `GET /app.css` → 200 `text/css`; `GET /api/health` → 200 and JSON containing `status`;
      an unknown static path → 404; the HTML contains no `npm`/`node` runtime references.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** — `server.ts` (`Bun.serve` on `WEB_PORT ?? 3200`, static file serving
      from `public/`, `/api/*` proxied with `fetch`); `map.ts` (MapLibre GL loaded from CDN, canvas
      renderer, route line + closure markers); `svg-map.ts` (pure-SVG fallback: millimetre
      coordinates scaled to a viewBox, same data, no WebGL); a WebGL capability probe choosing
      between them at load; `index.html`/`app.css` for the three panels and the cold-start banner.
- [ ] **Step 4: Run** → PASS; record counts.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): Bun console - route visualizer, closure injector, bench card, cold-start banner"`.

---

### Task 8: Benchmark harness — 1,000+ queries, static vs dynamic

**Files:**
- Create: `benchmarks/src/bench.ts`, `benchmarks/src/percentile.ts`, `benchmarks/src/report.ts`
- Modify: root `package.json` `bench` script (append only)
- Output: `benchmarks/results.json`, `benchmarks/REPORT.md` (generated, then committed)

**Interfaces:**
- Consumes: `packages/core` + `services/router` (imported in-process, not over HTTP, so the numbers
  are engine numbers; a separate HTTP-mode flag records end-to-end numbers too).
- Produces: `runBenchmark(config: { queries: number; seed: number; closurePerMille: number }): BenchmarkResults`
  where `BenchmarkResults = { schema_version, generated_at, graph: { nodes, edges }, environment: { os, cpu, bun_version, arch }, query_count, static_ms: { p50, p95, p99, mean, min, max }, dynamic_ms: { p50, p95, p99, mean, min, max }, delta_ms: { p50, p95, p99 }, reference_ranges: { osrm_ms: [1, 5], valhalla_ms: [20, 80] } }`.

- [ ] **Step 1: Write the failing test** — `benchmarks/src/percentile.ts` unit tests: nearest-rank
      on `[1..100]` gives `p50 === 50`, `p95 === 95`, `p99 === 99`; a single-element array gives
      that element for all three; an empty array throws (never silently `0`).
- [ ] **Step 2: Run** `bun test benchmarks` → FAIL.
- [ ] **Step 3: Implement `percentile.ts`** (sort a copy, nearest-rank index, integer arithmetic on
      integer inputs) and run the test → PASS.
- [ ] **Step 4: Implement `bench.ts`** — seeded 1,000+ query generator (default `BENCH_QUERIES=1200`),
      warm-up pass excluded from the stats, each query timed with `performance.now()` (record that
      the timer resolution and overhead are noted in the report), static then dynamic (deterministic
      2% closure overlay per query seed), writing `benchmarks/results.json`.
- [ ] **Step 5: Implement `report.ts`** — renders `benchmarks/REPORT.md` from the results file with
      the OSRM/Valhalla comparison table and an honest statement of where the numbers land.
- [ ] **Step 6: Run the benchmark** — `bun run bench`, then run it a **second** time and assert the
      two `results.json` files have identical percentiles (Review Focus #6; hardware note: identical
      only when the machine is otherwise idle — record the assertion result truthfully).
- [ ] **Step 7: Commit** `benchmarks/results.json`, `benchmarks/REPORT.md`, source —
      `git commit -m "feat(bench): 1000+ query static vs dynamic p50/p95/p99 + report"`.

---

### Task 9: `verify` gate + lint/typecheck/test/build scripts

**Files:**
- Create: `scripts/verify.ts`, `scripts/bench.ts`
- Modify: root `package.json` scripts
- Test: `scripts/test/verify.test.ts` (asserts the gate runs the five commands in order and stops at the first failure)

- [ ] **Step 1: Write the failing test** for the gate runner (mock the command runner, assert ordering
      `typecheck → lint → test → build → bench` and that a non-zero exit stops the sequence).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** `scripts/verify.ts` — sequential `Bun.spawn` of the real commands,
      forwarding stdio, returning the first non-zero exit code.
- [ ] **Step 4: Run the full gate** — `bun run verify` → all green; paste the real output into
      `PROGRESS.json` `test_results`.
- [ ] **Step 5: Commit** — `git commit -m "chore: verification gate (typecheck/lint/test/build/bench)"`.

---

### Task 10: GitHub Actions CI + acceptance check

**Files:**
- Create: `.github/workflows/ci.yml`, `.github/workflows/e2e.yml`, `docs/ACCEPTANCE.md`
- No unit test (workflow config) — verified by `actionlint`-style manual read plus a local
  `bun run verify` equivalence table in `docs/ACCEPTANCE.md`.

- [ ] **Step 1: Write `ci.yml`** — `oven-sh/setup-bun@v2` with the repo's Bun version, `bun install
      --frozen-lockfile`, then `bun run typecheck`, `bun run lint`, `bun test`, `bun run bench`,
      `bun run build`, on `push`/`pull_request` for `main`, with a cache on `~/.bun/install/cache`.
- [ ] **Step 2: Write `e2e.yml`** — `workflow_dispatch` only (serial E2E; the shared Chromium cache
      must never race another repo), Playwright `1.65.2`, uploads `docs/screenshots/` as artifacts.
- [ ] **Step 3: Write `docs/ACCEPTANCE.md`** — one row per SPEC acceptance requirement with the
      command that proves it and the actual recorded value (from Task 8's `results.json`).
- [ ] **Step 4: Commit** — `git commit -m "ci: GitHub Actions verify + serial Playwright dispatch"`.

---

### Task 11: Free-first deploy manifests + optional AWS IaC

**Files:**
- Create: `render.yaml`, `Dockerfile` (HF Spaces), `apps/web/vercel.json`, `infra/aws-optional/README.md`,
  `infra/aws-optional/main.tf`
- No unit test — validate by parsing: `bun -e` JSON parse of `vercel.json` and a YAML sanity read of `render.yaml`.

- [ ] **Step 1: Create `render.yaml`** — two web services (`route-pulse-router` → `bun run
      services/router/src/index.ts` on port 8200; `route-pulse-disruptions` → port 8030) with
      health-check paths, free plan, env vars from `.env.example`.
- [ ] **Step 2: Create the HF Spaces `Dockerfile`** — `oven/bun:1` base, `bun install --production`,
      `CMD` starting the router; `README`-style space metadata file for Gradio-free static spaces.
- [ ] **Step 3: Create `apps/web/vercel.json`** — static rewrites to the two service URLs via
      environment-injected bases, clean URLs, no `node` runtime anywhere.
- [ ] **Step 4: Create `infra/aws-optional/`** — `main.tf` with an ECS/Fargate sketch, an ALB and
      CloudFront, all `count = var.enable_aws ? 1 : 0` so it never applies by default, plus a
      `README.md` stating it is optional and non-default.
- [ ] **Step 5: Validate** — JSON parse of `vercel.json`; confirm `render.yaml` contains no `npm`/`npx`/`node` commands.
- [ ] **Step 6: Commit** — `git commit -m "deploy: Render + HF Spaces + Vercel static manifests, optional AWS Terraform"`.

---

### Task 12: Build step, README, PROGRESS truth-update

**Files:**
- Create: root `build` script target (`bun run --filter '*' build` or an equivalent that compiles
  `apps/web` assets), update `README.md`
- Modify: `PROGRESS.json`, `PROGRESS.md`
- Test: none (Task 9's gate already ran it) — but `bun run build` must be re-run after every merge in Tasks 13/14.

- [ ] **Step 1: Update `README.md`** — architecture diagram, ports table, the six commands to run the
      whole stack locally, and the benchmark-claim section quoting `benchmarks/results.json`.
- [ ] **Step 2: Update `PROGRESS.json`/`PROGRESS.md`** — mark Steps 0–9 with real evidence
      commands and real recorded values only. **Never** a fabricated number: any number not produced
      by a command in this repo is left blank and the gap is named.
- [ ] **Step 3: Run the gate** — `bun run verify` → paste output into `PROGRESS.json`.
- [ ] **Step 4: Commit** — `git commit -m "docs: Step 12 - README, PROGRESS ground truth, build script"`.

---

### Task 13: Playwright E2E (exclusive slot) + screenshots

**Blocking dependency:** the exclusive E2E slot must be requested from `@saadii09/antigravity` in
`projects/route-pulse` **before** any Playwright process starts. Record the grant in
`docs/superpowers/exec/2026-12-05-e2e-slot.md`.

**Files:**
- Create: `e2e/console.spec.ts`, `playwright.config.ts`, `e2e/screenshots.spec.ts`
- Test: the specs themselves (Playwright)
- Output: `docs/screenshots/*.png`

- [ ] **Step 1: Add `@playwright/test@1.65.2`** to the root dev dependencies, `bun install`, and
      confirm `$env:LOCALAPPDATA\ms-playwright\chromium-1255` already holds `chrome.exe` +
      `headless_shell` **before** any install (`bunx playwright install` only if missing).
- [ ] **Step 2: Write `playwright.config.ts`** — `testDir: "e2e"`, `baseURL:
      http://127.0.0.1:3200`, `workers: 1` (serial), `use: { screenshot: "only-on-failure" }`, a
      `webServer` entry starting `apps/web` on 3200 and `services/router` on 8200.
- [ ] **Step 3: Write the failing specs** — the console loads and renders a route between two
      known nodes; injecting a closure changes the returned path (or yields `no_path`); the
      benchmark card renders a p50/p95/p99 row; the cold-start banner is present; the SVG fallback
      renders when WebGL is disabled (`browser` context with `--disable-gpu`-equivalent launch arg).
- [ ] **Step 4: Run with the exclusive slot** — `bunx playwright test`; every spec green.
- [ ] **Step 5: Capture `docs/screenshots/*.png`** — console, closure injected, benchmark card,
      SVG fallback — one per named view in the Step 7 directive.
- [ ] **Step 6: Commit** — `git commit -m "test(e2e): Playwright console E2E + screenshots"`.

---

### Task 14: Final gate, board go-live report, push

- [ ] **Step 1: Run the complete gate** — `bun run verify` and then `bunx playwright test`; paste
      both outputs verbatim into the board message (never a summary that omits failures).
- [ ] **Step 2: Push** — `git push origin main` and record the real commit hash.
- [ ] **Step 3: Post go-live** in `projects/route-pulse` tagging `@saadii09/antigravity` with
      `--label state=ready-to-post`: real commit hash, real test counts, real benchmark percentiles,
      live URLs (if deployed), and the list of documented deviations from `SPEC.md` (language only).
- [ ] **Step 4:** If any check is red after 3 retries on the same root cause, stop and post
      `state=blocked` with the root cause rather than claiming completion.