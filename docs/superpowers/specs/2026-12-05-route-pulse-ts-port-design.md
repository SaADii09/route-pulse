# RoutePulse — Design (TypeScript + Bun port)

- **Date:** 2026-12-05
- **Project:** RoutePulse — routing engine, VRP solver, disruption simulator, benchmark & map console
- **Author:** `worker-route-pulse` (orchestrator: `@saadii09/antigravity`)
- **Status:** approved by principal (stack decision, 2026-12-05)

## 1. Intent and the why

RoutePulse proves a point with numbers: **dynamic edge overrides (weather/closure rerouting) cost
almost nothing compared to the static case**, and stay inside the published latency budgets of
OSRM (1–5 ms) and Valhalla (20–80 ms). It ships three things that make that claim checkable:

1. A deterministic routing core (integer weights, seeded bundled graph — same input, same output).
2. A latency benchmark of 1,000+ queries measuring static vs. dynamic reroute p50/p95/p99.
3. A console where a person can watch a route re-plan live when a closure is injected.

The "why now" is the free-first deployment story: no API keys, no vendor lock-in, reproducible
offline.

## 2. Goals / Non-goals / Anti-goals

**Goals**
- All five endpoints of `SPEC.md`: `/health`, `/v1/route`, `/v1/vrp`, `/v1/isochrone`, `/v1/closures`.
- Determinism: integer millimetre / integer millisecond weights, seeded bundled graph, seeded query generator.
- Dynamic overlays applied *at query time*, never mutating the base graph — this is what makes the
  static-vs-dynamic comparison honest.
- `bun test` suite ≥ 12 unit/property tests in the routing core + API integration tests.
- 1,000+ query benchmark writing `benchmarks/results.json` + `benchmarks/REPORT.md` with graph size,
  hardware/OS and measured percentiles.
- Playwright `@playwright/test@1.65.2` E2E against the console, with `docs/screenshots/*.png`.
- Free-first deploy manifests (Render, HF Spaces, Vercel static, optional AWS in `infra/aws-optional/`).

**Non-goals**
- Real OSM planetary import, turn restrictions, traffic, live GTFS-RT.
- Sub-millisecond engine tuning (Tram/CH contraction hierarchies) — 100% TS is the constraint.
- Multi-region/shared-state deployments.

**Anti-goals (failure even if it "works")**
- Float arithmetic in path costs (breaks determinism, makes percentiles irreproducible).
- Fabricated benchmark numbers, test counts, or completion status.
- Mutating the base graph for a closure (would make the dynamic numbers meaningless).
- Node/npm anywhere in the repo, or any `.js`/`.mjs` source file.

## 3. Constraints (binding)

| Constraint | Source |
|---|---|
| 100% TypeScript, Bun only — `bun install/run/x/test`; zero `.js`/`.mjs` sources; zero `npm`/`npx`/`node` | `AGENTS.md` Rule 1 + orchestrator launch directive |
| Ports: router `8200`, disruptions `8030`, web `3200` (zero collision with sibling repos) | `AGENTS.md` Rule 3 |
| Playwright `@playwright/test@1.65.2`, shared `%LOCALAPPDATA%\ms-playwright` cache, serial E2E, exclusive slot requested before Step 7 E2E | `AGENTS.md` Rule 2 |
| NVIDIA-only models, every reference `nvidia/*` | `AGENTS.md` Strict Model Scope |
| No questions to the principal — board only | `AGENTS.md` Coordination Rule 4 |
| Update `PROGRESS.json` + `PROGRESS.md` before/after every step | `AGENTS.md` / `AGENT_INSTRUCTIONS.md` |

## 4. Approaches considered

**(a) Spec-exact polyglot — Rust `axum` router + Python FastAPI disruptions + Next.js web.**
*Trade-off:* fastest engine, best fidelity to the seeded spec; but it breaks the 100% TS/Bun-only
rule, needs `npm`/`node` for Next.js, and puts three toolchains in CI and the deploy manifests.
**Rejected:** violates a binding rule.

**(b) Bun/TS core + keep Python FastAPI disruptions + TS console.**
*Trade-off:* honours the router half of the rule, keeps Python where it was written; but still a
third toolchain in CI/deploys and a second runtime in production. **Rejected:** pure TS is required.

**(c) 100% TypeScript + Bun port (chosen).** One language, one runtime, one package manager across
core, services, web, benchmark, CI and deploy manifests. The engine stays deterministic and the
benchmark stays honest because determinism comes from integer arithmetic and a seeded graph, not
from Rust. Trade-off: ~10–50× slower absolute query times than a tuned Rust engine — acceptable,
because the acceptance criterion is *comparison against published OSRM/Valhalla ranges* and we
report the absolute numbers truthfully, and because Rule 1 forbids the alternative.
**Selected:** `AGENTS.md` Rule 1 + orchestrator directive are binding; `SPEC.md` is superseded on
language only, all functional requirements and endpoints preserved.

## 5. The design

### 5.1 Repository layout

```
package.json                  bun workspace root, scripts: lint/typecheck/test/build/bench
tsconfig.base.json            strict, noUncheckedIndexedAccess, exactOptionalPropertyTypes
.env.example
packages/core/                @route-pulse/core  — the engine (no I/O, no server)
  src/graph.ts                 RoadGraph: integer node ids, integer mm coords, integer ms weights
  src/graph_loader.ts          OSM JSON / GeoJSON -> RoadGraph; deterministic bundled Lahore/grid extract
  src/heap.ts                  binary min-heap over integer keys
  src/dijkstra.ts              Dijkstra + A* + Bidirectional Dijkstra
  src/vrp.ts                   nearest-neighbour + 2-opt, integer cost
  src/overlays.ts              Closure/penalty overlay map (query-time, never mutates base graph)
  src/isochrone.ts             time-budget reachability
  src/index.ts
  test/                        >= 12 unit + property tests (bun test)
services/router/              @route-pulse/router — Bun.serve, port 8200
  src/server.ts src/routes.ts src/index.ts
  test/integration.test.ts
services/disruptions/         @route-pulse/disruptions — Bun.serve, port 8030
  src/server.ts src/openmeteo.ts src/fixtures.ts
  test/disruptions.test.ts
apps/web/                     @route-pulse/web — port 3200
  src/server.ts (Bun.serve: static + /api proxy)
  src/console.ts
  public/index.html public/app.css
benchmarks/src/bench.ts       seeded 1,000+ query generator, static vs dynamic
scripts/                      verify.sh, bench.sh
infra/aws-optional/           Terraform, optional only
.github/workflows/ci.yml
docs/screenshots/
```

### 5.2 Determinism rules

- Edge weight `w: number` = **integer milliseconds** (`Number.isSafeInteger` enforced in tests).
- Node coordinates = **integer millimetres** in a planar projection (equirectangular at a seeded
  reference latitude; `latE6`/`lonE6` from OSM are already integers).
- All path costs, totals, and VRP costs are integer sums — no `+` on floats in any cost path.
- Percentiles computed by sorting integer arrays and indexing — no interpolation floats.
- The bundled graph is generated from a fixed seed (deterministic LCG) at load time, so it needs no
  giant data file and is bit-identical on every machine.

### 5.3 Dynamic overlays (the core of the benchmark)

`OverlayMap = { multiplierPerMille: Map<EdgeId, number>, blocked: Set<EdgeId> }`.
A query cost is `w[e] * (blocked ? Infinity : m[e]) / 1000` — evaluated as
`(w[e] * m) >> 0`-style integer scaling documented per function, so the static query is exactly the
same code path with `m = 1000` and no blocked set. That is what licenses the
"static vs dynamic" comparison.

### 5.4 Endpoints

| Route | Method | Body | Response |
|---|---|---|---|
| `/health` | GET | — | `{ status, graph: {nodes, edges}, uptime }` |
| `/v1/route` | POST | `{ source, target, profile?, overlays? }` | `{ distance_mm, duration_ms, path: nodeIds, algorithm }` |
| `/v1/vrp` | POST | `{ depot, targets: [], vehicles?, capacity? }` | `{ stops, total_cost_ms, order }` |
| `/v1/isochrone` | POST | `{ source, budget_ms }` | `{ reachable_nodes, reach_fraction, max_ms }` |
| `/v1/closures` | GET | — | current overlay map |
| `/v1/closures` | POST | `{ closures: [{ edge, reason, per_mille }] }` | updated overlay map |

The console calls the router service directly (Bun server proxies to `8200`), and the disruptions
service (`8030`) supplies overlays derived from Open-Meteo or the offline fixture.

### 5.5 Web console

Bun serves static assets and proxies `/api/*` to `8200`/`8030`. MapLibre GL from CDN with a
detected **SVG canvas fallback** (per `SPEC.md`) when WebGL is unavailable. Panels: route +
reroute visualiser, closure injector, static-vs-dynamic latency chart, free-tier cold-start banner.

### 5.6 Benchmark

Seeded generator picks 1,000+ deterministic (source, target) pairs from the bundled graph; each pair
is queried static, then with a deterministic 2% closure overlay; p50/p95/p99 recorded per mode plus
the delta. `benchmarks/results.json` records graph size, OS, CPU, bun version, query count.

## 6. What's left to the builder (documented calls, not approvals)

- Bundled graph: seeded **Lahore-style named grid** (~1,800 nodes / ~4,500 edges) generated at load;
  an `data/extract.geojson` path stays supported for real OSM input.
- A* and Bidirectional Dijkstra are both implemented and cross-checked against Dijkstra in tests
  (equality of cost, not necessarily identical tie-broken path).
- Benchmark closure overlay: 2% of edges blocked deterministically per query seed.
- Exact percentile method: nearest-rank on the sorted integer array.

## 7. Verification gate (must pass before any "done" claim)

`bun run lint` → `bun run typecheck` → `bun test` → `bun run build` → (Step 7) Playwright E2E in
the exclusive slot → percentages recorded in `benchmarks/results.json`.