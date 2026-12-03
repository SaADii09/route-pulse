# RoutePulse

**Rust Spatial OSM Road-Graph & VRP Solver + Python Open-Meteo Disruption Simulator + Next.js MapLibre UI**

RoutePulse ingests OpenStreetMap road networks (plus deterministic bundled city graph fixtures), solves fast point-to-point shortest paths and multi-stop vehicle routing (VRP) with dynamic edge-penalty overrides in Rust, simulates live weather/flood road disruptions in Python via free **Open-Meteo** APIs (with offline fixture fallback), and visualizes routes/isochrones in Next.js + MapLibre GL.

## Published Internet Benchmark Reference (Benchmark Target)
- **OSRM (Contraction Hierarchies):** **1–5 ms** median point-to-point latency (static graph; slow dynamic edge overrides).
- **Valhalla (Hierarchical Tiled Graph):** **20–80 ms** point-to-point latency (supports dynamic road closures/multi-modal & isochrones).
- **RoutePulse Goal:** Measure and publish real static vs. dynamic-override routing latency (`p50`/`p95`/`p99` ms) on a bundled city graph (`benchmarks/results.json`) — never fabricate numbers.

## 100% Free Deployment Stack (Zero Credit Card)
- **Rust Routing Engine (`services/router-rs`):** **Render** Free Web Service (Docker)
- **Python Disruption Simulator (`services/disruptions-py`):** **Hugging Face Spaces** (Docker CPU) or **Render**
- **Frontend Map Console (`apps/web`):** **Vercel Hobby** or **Cloudflare Pages** (MapLibre GL + free OSM/Carto tiles)
- **Optional AWS Last:** `infra/aws-optional/` Terraform only

Start with [`AGENT_INSTRUCTIONS.md`](./AGENT_INSTRUCTIONS.md) and [`PROGRESS.json`](./PROGRESS.json).
