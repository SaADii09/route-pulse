# Build Progress — RoutePulse (`PROGRESS.md`)

> **Status:** `complete` · **Steps:** `9 / 9` · **JSON:** [`PROGRESS.json`](./PROGRESS.json)
> **Repo:** <https://github.com/SaADii09/route-pulse> · **HEAD:** `12bcf26` (pushed, in sync with `origin/main`)

**Stack:** 100% TypeScript + Bun-only (principal-approved 2026-12-05). `SPEC.md` is amended for
language only — every endpoint, determinism rule and acceptance criterion is preserved.
Ports: router `8200`, disruptions `8030`, web `3200`.

## Steps

| Step | Title | Status | Evidence |
|---:|---|---|---|
| 0 | Environment & Toolchain Verification | `complete` | `bun --version` → 1.4.5; `git --version` → 2.56.1; `opencode.json` valid; role chains verified |
| 1 | Monorepo Scaffold & Env Templates | `complete` | `2292105` + `2775fe4` — bun workspaces ×5, strict TS, `bun.lock` committed, root lint program scoped |
| 2 | TS Graph & VRP Core | `complete` | `c8f0480` — **46 pass / 0 fail**; bidirectional 100/100 (root cause: broken incoming-CSR); A* 18.1% of Dijkstra's node expansions |
| 3 | Bun HTTP API | `complete` | `e590d43` — **31 pass / 0 fail**; booted on 8200 (1,936 nodes / 7,744 edges); out-of-range → clean 400 |
| 4 | Latency Benchmark (1,000+ queries) | `complete` ⚠️ | `c5a9ca9` — **32 pass / 0 fail**; static p50 0.337 ms vs dynamic 0.408 ms. **Known gap:** percentiles are not run-stable (Review Focus #6 unsatisfied) |
| 5 | Open-Meteo Disruption Simulator | `complete` | `c6436a6` — **10 pass / 0 fail**; boots on 8030; every failure path falls back to the deterministic fixture |
| 6 | Bun Map Console | `complete` | `54eef90` + `0b23ff3` + `3c5ebb9` — **25 pass / 0 fail**; boots on 3200; both proxy paths verified live |
| 7 | Full Self-Test & Playwright E2E | `complete` | `3c5ebb9` — **12 pass / 0 fail**; 5 screenshots captured **and visually verified**; exclusive slot held then released |
| 8 | GitHub Actions CI | `complete` | run `47550372227` **green** on `281bced`; log confirms 157 pass / 0 fail |
| 9 | Free-First Deploy Manifests | `complete` | `b1c3d93` — Render ×2, HF Spaces, Vercel static, AWS count-gated off; zero secret-shaped strings |

## Verification gates (all real output)

| Gate | Result |
|---|---|
| `bun test` | **157 pass / 0 fail / 9,987 expect() calls** across 13 files |
| `bunx tsc --noEmit -p tsconfig.json` | exit 0 |
| `bunx tsc --noEmit -p apps/web/tsconfig.json` | exit 0 |
| `bun run verify` | all 5 steps exit 0 (typecheck → lint → test → build → bench) |
| `bun run build` | real artifacts — `console.js` 9.50 KB |
| `bunx playwright test --workers=1` | 12 pass / 0 fail |
| GitHub Actions | run `47550372227` green |

Per-suite: core 46 · router 31 · disruptions 10 · web 25 · benchmarks 32 · scripts 13.

## Screenshots captured and visually verified

All five were decoded in a browser and measured, not merely asserted non-empty:

| File | Dimensions | Non-white | Distinct colours |
|---|---|---|---|
| `docs/screenshots/console.png` | 1282×893 | 3.9% | 272 |
| `docs/screenshots/closure-injected.png` | 1282×3505 | 4.5% | 267 |
| `docs/screenshots/benchmark-card.png` | 1282×1012 | 4.0% | 267 |
| `docs/screenshots/cold-start-banner.png` | 1282×964 | 3.6% | 299 |
| `docs/screenshots/svg-fallback.png` | 1282×1255 | 3.0% | 672 |

`svg-fallback.png` has the most colours, consistent with the SVG polyline and markers actually
drawing. `closure-injected.png` at 3,505px tall is the 128 `<li>` entries the **app itself**
rendered — not DOM a test injected.

## Bugs the browser found that `tsc` and `bun test` could not

1. **`.ts` served with a JavaScript MIME type.** Browsers accept the module (they check only the
   MIME type), then throw `Unexpected token` on the first type annotation — the entire client
   silently never ran. Fixed by bundling to `dist/client/console.js`.
2. **The client GET `/v1/route`; the router is POST-only and answers 405.** The route panel always
   showed "No route found" while every unit test stayed green.
3. **`svg-map.ts` called `removeChild` on an element it never appended** — `NotFoundError` aborted
   the whole route render.
4. **`runBenchmark` compared `duration_ms`** (the route *cost*, identical in both modes) and skipped
   the dynamic pass whenever no closures were stored.
5. **The static resolver double-suffixed extensions** (`/map.ts` → `map.ts.ts`), so only `/` and a
   hardcoded `/app.css` ever resolved.
6. **The MapLibre global was misspelled `maplibgl`** where the library defines `maplibregl`, so the
   map engine was unreachable and every render silently fell back to SVG.
7. **The E2E specs asserted DOM the test itself injected** via `page.evaluate`.

## Known gaps, reported rather than hidden

- **Review Focus #6 is unsatisfied.** Benchmark percentiles are not run-stable on this
  CPU-contended machine (verified: up to ~0.207 ms movement between runs). The *direction* is
  stable — dynamic is the dearer path in all 11 observed runs — but the digits are not reproducible.
- **Synthetic workload.** The numbers come from a 1,936-node extract and sit far below OSRM's
  published 1–5 ms range, so they say nothing about world-scale performance.
- **Not deployed.** The Render/HF/Vercel manifests exist, but no deployment has been performed.
- **`render.yaml` carries `runtime: node`** as a config value (Render has no Bun runtime; Bun is
  provisioned via `BUN_VERSION` plus a root `bun.lock`). Flagged to the orchestrator, awaiting a
  ruling — every executed command is `bun`/`bunx`.

## Model rotations (per `AGENTS.md` health handling)

| Role | From | To | Reason |
|---|---|---|---|
| `coder` | `nvidia/lightning-256k` | `nvidia/glm-flash-256k` | Off-script output: a fabricated commit hash, three strictness flags deleted from the shared root `tsconfig.base.json` to silence its own errors, and claimed fixes that were never applied |
| `coder` | `nvidia/glm-flash-256k` | `nvidia/vl-super-128k` | Two agents failed with `ENOTFOUND integrate.api.nvidia.com` — a provider outage, not a code failure; both had already committed their work |

## Documents

- Design: `docs/superpowers/specs/2026-12-05-route-pulse-ts-port-design.md`
- Plan: `docs/superpowers/plans/2026-12-05-route-pulse-ts-port.md`
- Acceptance: `docs/ACCEPTANCE.md`
- E2E: `docs/e2e-README.md`