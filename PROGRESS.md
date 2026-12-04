# Build Progress — RoutePulse (`PROGRESS.md`)

> **Status:** `in_progress` · **Current Step:** `4` · **JSON:** [`PROGRESS.json`](./PROGRESS.json)

**Stack:** 100% TypeScript + Bun-only (principal-approved 2026-12-05). `SPEC.md` is amended for
language only — every endpoint, determinism rule and acceptance criterion is preserved.
Ports: router `8200`, disruptions `8030`, web `3200`.

| Step | Title | Status | Notes |
|---:|---|---|---|
| 0 | Environment & Toolchain Verification | `complete` | bun 1.4.5, git 2.56.1; cargo/python present but reference-only. Roles verified via `switch-model.mjs show`. |
| 1 | Monorepo Scaffold & Env Templates | `complete` | `2292105` + `2775fe4` (bun.lock committed, root tsconfig scopes lint). Verified `bun run --filter '*' typecheck` → all 5 packages exit 0. |
| 2 | TS Graph & VRP Core (A*/Bidirectional, overlays, isochrone) | `complete` | `c8f0480` — **37 pass / 0 fail**, `tsc` exit 0. Bidirectional fixed to 100/100 (root cause: broken incoming-CSR in `finalize()`), A* 18.1% of Dijkstra's node expansions |
| 3 | Bun HTTP API (`/health` `/v1/route` `/v1/vrp` `/v1/isochrone` `/v1/closures`) | `complete` | `e590d43` — **26 pass / 0 fail**, both tsc programs exit 0, booted on 8200 (1936 nodes / 7744 edges), out-of-range → clean 400 |
| 4 | Static vs Dynamic Latency Benchmark (1000+ queries) | `in_progress` | `benchmarks/results.json` + `REPORT.md` |
| 5 | Bun Open-Meteo Disruption Simulator + fixture mode | `complete` | `c6436a5` — 10/10, boots on 8030, `TS2307` for core now resolved by the core merge |
| 6 | Bun Map Console + Cold-Start Banner | `complete` | `804ccba` + `0b23ff3` — 5/5 tests, both tsc programs exit 0, boots on 3200, both proxy paths verified live |
| 7 | Full Self-Test Suite & Playwright E2E | `pending` | Exclusive E2E slot required first. |
| 8 | GitHub Actions CI & Acceptance Check | `pending` | |
| 9 | Free-First Deploy Manifests & Optional AWS IaC | `pending` | |

**Documents:** design `docs/superpowers/specs/2026-12-05-route-pulse-ts-port-design.md` ·
plan `docs/superpowers/plans/2026-12-05-route-pulse-ts-port.md`

**Verified journal (updated every step):**

| Date | Step | Evidence |
|---|---|---|
| 2026-12-05 | 0 | `bun --version` → 1.4.5; `git --version` → 2.56.1.windows.1; `bun .opencode/switch-model.mjs show` → roles listed above |
| 2026-12-05 | — | `51724e6` No-Questions Rule locked into `AGENTS.md` + `AGENT_INSTRUCTIONS.md` |
| 2026-12-05 | 1 | `2292105` scaffold (bun workspaces, 5 packages, strict TS); `bun run --filter '*' typecheck` → 5/5 packages exit 0; `bunx tsc --noEmit -p tsconfig.json` → exit 0 with sources, TS18003 only while zero `.ts` files exist |
| 2026-12-05 | 1 | `2775fe4` `bun.lock` committed + root `tsconfig.json` scoping the lint program (excludes `apps/web/public` DOM code and `e2e/` Playwright specs) |
| 2026-12-05 | 5 | `c6436a5` disruptions service merged to main. `bun test services/disruptions` → **10 pass / 0 fail**. `tsc` → exit 0 except the expected `TS2307` for `@route-pulse/core` (absent until core merges). Boot verified: `GET /health` → `200 {"status":"ok","source":"fixture"}`, `GET /v1/closures` → `200` closure list |
| 2026-12-05 | 2–4 | `c8f0480` core engine merged. `bun test packages/core` → **37 pass / 0 fail / 151 expect() calls**; `tsc` exit 0. Root cause of the bidirectional failure was a **broken incoming-CSR** (`finalize()` reordered edges into out-CSR order but `inEdgeStart/inEdgeEnd` were prefix sums over those same arrays — 757 of 761 sampled incoming slots held edges not pointing at `v`). A* settles 8,831 vs Dijkstra's 48,705 nodes over 100 pairs (18.1%), costs agree 100/100. `lowerBoundMs` is a real admissible bound (`maxSpeedMmPerMs` = 1000.6 mm/ms; 0 pairs inadmissible, 0 trivial). |
| 2026-12-05 | repo | `bun test` → **52 pass / 0 fail / 217 expect() calls across 7 files**; root `bunx tsc --noEmit -p tsconfig.json` → exit 0 |
| 2026-12-05 | 6 | `4752f9e` `apps/web/tsconfig.json` (lib `ESNext`+`DOM`) + root lint scoped to exclude `apps/web`; `coder` model rotated to `nvidia/glm-flash-256k` |
| 2026-12-05 | 6 | `804ccba` 9 `tsc` errors fixed in the apps/web DOM-lib program; `0b23ff3` two runtime bugs fixed that the type-checker had hidden: the MapLibre global was misspelled `maplibgl` vs the real `maplibregl` (so the map path was dead code and always silently fell back to SVG — confirmed by fetching the actual v3.6.2 CDN bundle whose UMD wrapper sets `global.maplibregl`), and there was no entrypoint (`server.ts` exported only `createServer`). Added `src/main.ts` + `dev`/`build` scripts; style switched to the keyless `demotiles.maplibre.org`. Boot verified on 3321: `GET /` → 200 html w/ all four ids true, `/app.css` → 200, `/nope` → 404; proxy verified live — `/disruptions/health` → 200 `{"status":"ok","source":"fixture"}`, `/api/route` with the router down → 502 `{"error":"upstream_unavailable"}` |
| 2026-12-05 | 3 | `e590d43` router API merged. `bun test services/router` → **26 pass / 0 fail / 210 expect() calls**; both tsc programs exit 0. Booted on 8200: graph **1936 nodes / 7744 edges** (seed 20261205); `GET /health` → 200 with a real per-request `uptime_ms`; `POST /v1/route` → 200 `{"distance_mm":6045246,"duration_ms":6046,"path":[1..7],"algorithm":"dijkstra"}`; `source: 1e9` → **400** `{"error":"invalid_request",...}` not a crash; `/v1/vrp` → 200 `{"order":[0,5,9,14,0],"total_cost_ms":54612,...}`; `/v1/isochrone` → 200. Confirmed `dijkstra`/`astar`/`bidirectionalDijkstra`/`isochrone` **all accept `overlay?: EdgeCost`**, satisfying the plan's overlay-benchmark dependency. |
| 2026-12-05 | repo | `bun test` → **78 pass / 0 fail / 427 expect() calls across 8 files** (core 37 + disruptions 10 + web 5 + router 26) |

**Known issues carried forward** (full list in `PROGRESS.json` `known_issues`):

1. **`@types/bun@1.4.5` on this machine is a stub** — its `index.d.ts` is one line, `/// <reference types="bun-types" />`, and `bun-types` is not resolvable from these worktrees' `node_modules`. So `describe`/`test`/`expect` are undeclared and *every* test file fails `tsc`. **Fix in use:** explicit `import { describe, expect, test } from "bun:test"` per test file — verified to type-check cleanly with no tsconfig or dependency change.
2. **`bun test` does not type-check.** Every merge must also pass `bunx tsc --noEmit -p <pkg>/tsconfig.json`.
3. `services/disruptions/src/derivation.ts` declares a local `Closure`; converge on core's `Closure` once core merges.