# Build Progress — RoutePulse (`PROGRESS.md`)

> **Status:** `in_progress` · **Current Step:** `1` · **JSON:** [`PROGRESS.json`](./PROGRESS.json)

**Stack:** 100% TypeScript + Bun-only (principal-approved 2026-12-05). `SPEC.md` is amended for
language only — every endpoint, determinism rule and acceptance criterion is preserved.
Ports: router `8200`, disruptions `8030`, web `3200`.

| Step | Title | Status | Notes |
|---:|---|---|---|
| 0 | Environment & Toolchain Verification | `complete` | bun 1.4.5, git 2.56.1; cargo/python present but reference-only. Roles verified via `switch-model.mjs show`. |
| 1 | Monorepo Scaffold & Env Templates | `complete` | `2292105` + `2775fe4` (bun.lock committed, root tsconfig scopes lint). Verified `bun run --filter '*' typecheck` → all 5 packages exit 0. |
| 2 | TS Graph & VRP Core (A*/Bidirectional, overlays, isochrone) | `in_progress` | Plan Tasks 2–4, worktree `route-pulse-core` / `feat/core-engine`. |
| 3 | Bun HTTP API (`/health` `/v1/route` `/v1/vrp` `/v1/isochrone` `/v1/closures`) | `pending` | |
| 4 | Static vs Dynamic Latency Benchmark (1000+ queries) | `pending` | `benchmarks/results.json` + `REPORT.md` |
| 5 | Bun Open-Meteo Disruption Simulator + fixture mode | `pending` | |
| 6 | Bun Map Console + Cold-Start Banner | `pending` | |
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

**Known issues carried forward** (full list in `PROGRESS.json` `known_issues`):

1. **`@types/bun@1.4.5` on this machine is a stub** — its `index.d.ts` is one line, `/// <reference types="bun-types" />`, and `bun-types` is not resolvable from these worktrees' `node_modules`. So `describe`/`test`/`expect` are undeclared and *every* test file fails `tsc`. **Fix in use:** explicit `import { describe, expect, test } from "bun:test"` per test file — verified to type-check cleanly with no tsconfig or dependency change.
2. **`bun test` does not type-check.** Every merge must also pass `bunx tsc --noEmit -p <pkg>/tsconfig.json`.
3. `services/disruptions/src/derivation.ts` declares a local `Closure`; converge on core's `Closure` once core merges.