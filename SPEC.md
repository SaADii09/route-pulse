# RoutePulse — Technical Specification (`SPEC.md`)

> **Stack amendment (2026-12-05, commit `51724e6`, principal-approved):** language only.
> `AGENTS.md` Rule 1 ("100% TypeScript + Bun-only, zero `.js`/`.mjs`, zero `npm`/`npx`/`node`") and
> the orchestrator launch directive supersede the Rust/Python/Next.js stack. Every functional
> requirement, endpoint, determinism rule, and acceptance criterion below is preserved. Full
> rationale: [`docs/superpowers/specs/2026-12-05-route-pulse-ts-port-design.md`](./docs/superpowers/specs/2026-12-05-route-pulse-ts-port-design.md).

## 1. Architecture
- **`services/router` (TypeScript + Bun, port `8200`):**
  - Loads road graphs (OSM JSON/GeoJSON or deterministic bundled city grid/extract for offline reproducibility) with integer-millimetre / integer-millisecond edge weights (JS `number`, safe-integer) for determinism.
  - Implements **A* / Bidirectional Dijkstra** + **2-opt/nearest-neighbour VRP** + **dynamic edge penalty/closure overlays** + **isochrone reachability** (`/health`, `/v1/route`, `/v1/vrp`, `/v1/isochrone`, `/v1/closures`).
  - Engine lives in `packages/core` (pure TypeScript, no I/O) so the benchmark and the server share one code path.
- **`services/disruptions` (TypeScript + Bun, port `8030`):**
  - Fetches free **Open-Meteo** precipitation/wind data (with deterministic offline weather/closure fixture fallback) and emits edge-speed multipliers & blocked segments.
- **`apps/web` (TypeScript + Bun, port `3200`):**
  - Interactive route & dynamic reroute visualizer, closure injector, static-vs-dynamic latency chart, and free-tier cold-start banner. MapLibre GL with an SVG canvas fallback when WebGL is unavailable.
- **Benchmark & Acceptance:** Reproducible benchmark (`1,000+` queries) comparing static vs. dynamic edge-override `p50`/`p95`/`p99` ms against published OSRM (`1–5 ms`) and Valhalla (`20–80 ms`) reference ranges.
