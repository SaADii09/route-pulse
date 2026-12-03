# RoutePulse — Technical Specification (`SPEC.md`)

## 1. Architecture
- **`services/router-rs` (Rust `axum`):**
  - Loads road graphs (OSM JSON/GeoJSON or deterministic bundled city grid/extract for offline reproducibility) with integer-millimeter/integer-second edge weights (`u64`) for determinism.
  - Implements **A* / Bidirectional Dijkstra** + **2-opt/nearest-neighbor VRP** + **dynamic edge penalty/closure overlays** + **isochrone reachability** (`/health`, `/v1/route`, `/v1/vrp`, `/v1/isochrone`, `/v1/closures`).
- **`services/disruptions-py` (Python FastAPI):**
  - Fetches free **Open-Meteo** precipitation/wind data (with deterministic offline weather/closure fixture fallback) and emits edge-speed multipliers & blocked segments.
- **`apps/web` (Next.js TypeScript + MapLibre / SVG Canvas Fallback):**
  - Interactive route & dynamic reroute visualizer, closure injector, static-vs-dynamic latency chart, and free-tier cold-start banner.
- **Benchmark & Acceptance:** Reproducible benchmark (`1,000+` queries) comparing static vs. dynamic edge-override `p50`/`p95`/`p99` ms against published OSRM (`1–5 ms`) and Valhalla (`20–80 ms`) reference ranges.
