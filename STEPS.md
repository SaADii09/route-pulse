# Sequential Build Steps — RoutePulse (`STEPS.md`)

Update `PROGRESS.json` and `PROGRESS.md` before and after every step.

- **Step 0 — Environment Check:** Verify `rustc`, `cargo`, `python`, `node`, `npm`, `git`.
- **Step 1 — Monorepo Scaffold:** Create `services/router-rs`, `services/disruptions-py`, `apps/web`, `benchmarks`, `scripts`, `infra/aws-optional`, `.env.example`.
- **Step 2 — Rust Graph & VRP Core:** Implement road graph loader (with deterministic bundled Lahore/grid extract), Bidirectional Dijkstra / A*, dynamic closure overlay, VRP solver, and `>=12` unit/property tests (`cargo test`).
- **Step 3 — Axum HTTP API:** Expose `/health`, `/v1/route`, `/v1/vrp`, `/v1/isochrone`, `/v1/closures` + integration tests.
- **Step 4 — Routing Latency Benchmark:** Run 1,000+ static vs. dynamic reroute queries measuring `p50`/`p95`/`p99` ms; write `benchmarks/results.json` + `REPORT.md`.
- **Step 5 — Python FastAPI Disruption Simulator:** Integrate Open-Meteo API + deterministic offline fixture mode + `pytest`.
- **Step 6 — Next.js Map Console:** Interactive route/closure UI, benchmark comparison card, cold-start banner; verify `npm run build`.
- **Step 7 — Full Self-Test & Playwright E2E:** Run `cargo test`, `pytest`, `npm run build`, and headless Playwright E2E.
- **Step 8 — GitHub Actions CI:** `.github/workflows/ci.yml`.
- **Step 9 — Free-First Deploy + Optional AWS:** `render.yaml`, HF Spaces `Dockerfile`, `apps/web/vercel.json`, and optional `infra/aws-optional/`.
