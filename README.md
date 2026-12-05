# RoutePulse

**Pure-TypeScript OSM-style road-graph routing & VRP engine + weather-disruption simulator + map console, running entirely on Bun**

RoutePulse solves fast point-to-point shortest paths (Dijkstra, A\*, bidirectional Dijkstra), multi-stop vehicle routing (VRP) and isochrones over a deterministic bundled city road graph — with dynamic edge-penalty overlays (closures, speed factors) applied at query time. A separate disruption service derives road closures from free **Open-Meteo** weather APIs (with an offline fixture fallback), and a Bun-served map console fronts both APIs with a MapLibre/SVG map renderer and route/closure/benchmark panels. The headline measurement is a static-vs-dynamic routing latency comparison (`benchmarks/results.json`) — every number in this repo is produced by a command you can run; none is invented.

## Architecture

| Component | Path | Port | What it is |
|---|---|---|---|
| Core engine | `packages/core` (`@route-pulse/core`) | — | Pure-TypeScript library: deterministic seeded graph (`bundledGraph(seed)`, default seed `20261205` → 1936 nodes / 7744 edges), GeoJSON loader (`loadGraphFromGeoJSON`), Dijkstra / A\* / bidirectional Dijkstra, VRP with optional fleet size & capacity, isochrones, binary heap, and query-time cost overlays. No I/O, no framework, no global state. |
| Router service | `services/router` | **8200** | Bun.serve HTTP API over the core engine. Env: `ROUTER_PORT` (default 8200), `GRAPH_SEED` (default 20261205). |
| Disruption service | `services/disruptions` | **8030** | Bun.serve HTTP API deriving closures from Open-Meteo, falling back to a deterministic fixture when the API is unavailable. Env: `DISRUPTIONS_PORT` (default 8030). |
| Map console | `apps/web` | **3200** | Bun-served static console (`apps/web/public`): MapLibre GL (CDN, keyless) with a WebGL capability probe and a pure-SVG fallback renderer, route/closure/benchmark panels, and a cold-start banner. Proxies `/api/*` → the router and `/disruptions/*` → the disruption service (`WEB_API_BASE`, `DISRUPTIONS_API_BASE`). Both proxies are implemented in the Bun server; the panel render/data-assembly functions exist (`src/console.ts`, `public/map.ts`), and wiring them into an automatic boot render is still outstanding — currently they are exercised by the unit tests rather than a live page load. |
| Benchmarks | `benchmarks` | — | In-process static-vs-dynamic latency benchmark writing `benchmarks/results.json`. |

Everything is strict TypeScript executed by Bun (`bun run`, `bun test`, `bunx`); there are no plain `.js`/`.mjs` source files and no `npm`/`npx`/`node` steps.

## Router API — the six endpoints

| Method & path | Purpose |
|---|---|
| `GET /health` | Liveness + graph size + real per-request uptime. |
| `POST /v1/route` | Point-to-point shortest path. Body: `{ source, target, algorithm?, overlays? }` (`algorithm`: `dijkstra` \| `astar` \| `bidirectional`, default dijkstra; `overlays`: a closure list applied to this query — with no `overlays` field, the stored closure set from `POST /v1/closures` applies). Returns `distance_mm`, `duration_ms`, `path`, `algorithm`; `404 {"error":"no_path"}` when unreachable. |
| `POST /v1/vrp` | Multi-stop vehicle routing from a depot. Body: `{ depot, targets[], vehicles?, capacity? }`. Returns the visiting `order`, `total_cost_ms`, per-leg detail. |
| `POST /v1/isochrone` | Reachability within a travel-time budget. Body: `{ source, budget_ms }`. Returns reachable nodes and reach fraction. |
| `GET /v1/closures` | Current closure overlay list. |
| `POST /v1/closures` | Replace (never merge) the closure set for subsequent queries. |

Every request body is validated; errors render as typed JSON (`{ "error": "invalid_request" | "no_path" | "not_found" | ... }`) — never a stack trace. The disruption service exposes `GET /health`, `GET /v1/closures` and `POST /v1/refresh`.

## Why the static-vs-dynamic comparison is honest

The dynamic "penalty" path is not a separate algorithm or a mutated graph. An `EdgeCost` overlay is a pure lookup keyed by edge id — per-mille speed factors plus blocked flags — applied **at query time** on top of the same immutable, finalized `RoadGraph`. The static baseline literally *is* the dynamic machinery: it runs with `emptyOverlay()`, the zero overlay (every edge at per-mille 1000, nothing blocked), whose existence with `size === 0` makes a static query bit-identical to a query with no overlay at all. So the benchmark compares one graph object and one code path against itself, differing only in the overlay handed in — and the dynamic workload deterministically closes ~2% of edges per query.

## Run the whole stack locally

```bash
bun install            # workspace install (bun.lock committed)

# Terminal 1 — router (8200)
bun run services/router/src/main.ts

# Terminal 2 — disruptions (8030)
bun run services/disruptions/src/server.ts

# Terminal 3 — map console (3200)
bun run apps/web/src/main.ts
# → http://127.0.0.1:3200
```

(The console also has a workspace script — `bun run --filter @route-pulse/web dev` starts it on 3200. The two services are started by running their entrypoints as above.)

Defaults line up out of the box: the console proxies to `http://localhost:8200` and `http://localhost:8030` unless `WEB_API_BASE` / `DISRUPTIONS_API_BASE` say otherwise. See `.env.example` for the full environment surface.

## The verification gate

```bash
bun run verify
```

runs, in order and fail-fast (exit code = first failing step's exit code):

| Step | Command |
|---|---|
| typecheck | `bun run --filter '*' typecheck` (strict `tsc --noEmit` per package) |
| lint | `bunx tsc --noEmit -p tsconfig.json` (whole-repo program) |
| test | `bun test packages services apps benchmarks scripts` |
| build | `bun run --filter '*' build` (see below) |
| bench | `bun run --cwd benchmarks bench` |

## Build

`bun run build` runs `bun run --filter '*' build`, which executes a real build in every workspace:

- **Deployable services & console** (`services/router`, `services/disruptions`, `apps/web`) are **bundled**: `bun build src/<entrypoint> --target=bun --outdir=dist`, producing a self-contained `dist/main.js` / `dist/server.js` artifact. Bun runs `.ts` directly, so "build" here means producing deployable artifacts, not transpiling for its own sake. The bundled router artifact has been smoke-tested locally: it boots and serves `GET /health` with the full graph.
- **Library & benchmark workspaces** (`packages/core`, `benchmarks`) have no bundle target: `core` is consumed as TypeScript source by the other workspaces via its `exports` field (no emitted artifact is ever imported), and `benchmarks` runs its engine in-process. For these, the build step is the honest, real check that exists — `bunx tsc --noEmit -p tsconfig.json` — a strict compile that fails the build on any type error. It is deliberately **not** an `echo` placeholder: it exits non-zero on a broken workspace.

`dist/` directories are git-ignored; nothing built is committed.

## Benchmark panel

Quoted verbatim from the committed [`benchmarks/results.json`](./benchmarks/results.json) — generated **2026-12-05T00:20:23.249Z** on `win32`, Intel(R) Core(TM) i7-7820HQ CPU @ 2.90GHz, Bun 1.4.5, x64. Workload: 1200 deterministic queries on the bundled graph (1936 nodes / 7744 edges, seed 20261205), dynamic mode deterministically closing 155 of 7744 edges (~2.0%) per query.

| metric | static (ms) | dynamic (ms) | delta (dynamic − static) |
|---|---:|---:|---:|
| p50 | 0.337 | 0.408 | 0.071 |
| p95 | 0.831 | 1.002 | 0.171 |
| p99 | 1.096 | 1.462 | 0.366 |
| mean | 0.383 | 0.447 | — |

That is **+16.7%** dynamic overhead on the mean — the overlay lookups plus detours around closed edges, over the identical query set.

**Run-variance caveat:** percentiles are **not** run-stable on this CPU-contended machine — across observed runs the reported percentiles moved by up to **0.207 ms** (documented in [`benchmarks/REPORT.md`](./benchmarks/REPORT.md)). What held in every observed run is the *direction*: dynamic is consistently the dearer path. Read the sign and order of magnitude of the delta as the finding, not the exact digits. Methodology, nearest-rank percentile rules and the honest comparison against published OSRM (1–5 ms) / Valhalla (20–80 ms) reference ranges — with the explicit note that this is a small synthetic extract routed in-process, not a like-for-like network-size comparison — are in [`benchmarks/REPORT.md`](./benchmarks/REPORT.md). Numbers are never hand-written: regenerate with `bun run bench`.

## Deployment (free-first)

Manifests exist; **no deployment has been performed and there is no live URL yet.**

| Target | Manifest | Notes |
|---|---|---|
| Render (router + disruptions) | `render.yaml` | Both services on the free plan, health-check paths wired to `GET /health`; every command is `bun`/`bunx`. |
| Hugging Face Spaces (router) | `Dockerfile` | Plain Docker Space (`oven/bun:1`), no Gradio/Streamlit. |
| Vercel (map console) | `apps/web/vercel.json` | Static console with edge-level `/api` and `/disruptions` proxies to the two service URLs. |
| AWS (optional, last) | `infra/aws-optional/` | Terraform sketch, every resource `count = var.enable_aws ? 1 : 0` — never applies by default. |

Free-tier cold starts are expected; the console shows a cold-start banner for exactly that reason.

## Status & honest limits

- Unit tests, typecheck, build and benchmark all run locally via `bun run verify`.
- **Playwright E2E has not run** — `@playwright/test` is not yet installed (`bun.lock` has no Playwright entry). E2E is pending [STEPS.md](./STEPS.md) Step 7 (plan Task 13): serial, exclusive-slot execution with screenshot capture into `docs/screenshots/`.
- **CI has not run on GitHub** — `.github/workflows/ci.yml` and `e2e.yml` exist, but no workflow has been executed by GitHub Actions yet; "green" cannot be claimed until a real run happens.
- `docs/ACCEPTANCE.md` maps each SPEC acceptance requirement to the command that proves it.

## Pointers

Start with [`AGENT_INSTRUCTIONS.md`](./AGENT_INSTRUCTIONS.md) and [`PROGRESS.json`](./PROGRESS.json) for live status, [`SPEC.md`](./SPEC.md) for the contract, the design doc at [`docs/superpowers/specs/2026-12-05-route-pulse-ts-port-design.md`](./docs/superpowers/specs/2026-12-05-route-pulse-ts-port-design.md) and the step plan at [`docs/superpowers/plans/2026-12-05-route-pulse-ts-port.md`](./docs/superpowers/plans/2026-12-05-route-pulse-ts-port.md).
