# RoutePulse — Static vs Dynamic Routing Latency Benchmark

- Schema version: `1`
- Generated: 2026-12-04T23:52:49.942Z

## Workload

- 1200 deterministic (source, target) pairs on the bundled graph (1936 nodes / 7744 edges), seed 20261205.
- Dynamic workload: CLOSURE_PER_MILLE=20 - 155 of 7744 edges (~2.0%) closed per query, seeded per query.

## Environment (recorded from this machine at run time)

| field | value |
|---|---|
| OS | win32 |
| CPU | Intel(R) Core(TM) i7-7820HQ CPU @ 2.90GHz |
| Bun version | 1.4.5 |
| Arch | x64 |

## Methodology

- Engine under test: `dijkstra` from `@route-pulse/core`, called **in-process** (no HTTP hop) — the same code path the router service executes, minus the network.
- **Static mode** runs with `emptyOverlay()`: the no-op overlay code path (per-mille 1000 on every edge, nothing blocked, results bit-identical to no overlay at all).
- **Dynamic mode** runs with a deterministic per-query closure overlay built via `overlayFromClosures`: a per-mille share of all edges is closed, seeded per query so the same seed reproduces the same overlays. Closed edges are impassable; a closure's `perMille` records remaining capacity only.
- Every sample is one full query timed between two `performance.now()` calls. The timer overhead is real and is included in every sample; it is small relative to the engine work per query, and it is present equally in both modes.
- `performance.now()` in Bun has sub-microsecond resolution, but each sample is quantized to a whole millisecond (`Math.round`) so that all percentiles are integers. Sub-0.5 ms costs therefore read as `0` ms — read `0` as "below 0.5 ms", not as "free".
- A warm-up pass over all queries in both modes runs before any timed sample and is excluded from the statistics.
- Queries are generation-time validated: every reported query returns a path in BOTH modes (candidates without paths are re-drawn deterministically from the seeded LCG), so static and dynamic percentiles cover the identical query set.
- Percentiles use the nearest-rank rule over the sorted integer samples (`benchmarks/src/percentile.ts`); mean is the arithmetic mean rounded to 2 decimals; `delta_ms` is dynamic minus static per percentile.

## Results (ms)

| metric | static (ms) | dynamic (ms) | delta (dynamic − static) |
|---|---:|---:|---:|
| p50 | 0 | 0 | 0 |
| p95 | 1 | 1 | 0 |
| p99 | 1 | 1 | 0 |
| mean | 0.29 | 0.39 | — |
| min | 0 | 0 | — |
| max | 2 | 2 | — |

## Where the numbers land (published reference ranges)

Published references (SPEC.md): OSRM **1–5 ms**, Valhalla **20–80 ms** per route query.

### Static mode

| metric | measured (ms) | vs OSRM 1–5 ms | vs Valhalla 20–80 ms |
|---|---:|---|---|
| p50 | 0 | below the published 1–5 ms range (faster than published) | below the published 20–80 ms range (faster than published) |
| p95 | 1 | within the published 1–5 ms range | below the published 20–80 ms range (faster than published) |
| p99 | 1 | within the published 1–5 ms range | below the published 20–80 ms range (faster than published) |

### Dynamic mode

| metric | measured (ms) | vs OSRM 1–5 ms | vs Valhalla 20–80 ms |
|---|---:|---|---|
| p50 | 0 | below the published 1–5 ms range (faster than published) | below the published 20–80 ms range (faster than published) |
| p95 | 1 | within the published 1–5 ms range | below the published 20–80 ms range (faster than published) |
| p99 | 1 | within the published 1–5 ms range | below the published 20–80 ms range (faster than published) |

Every reported percentile sits at or below OSRM's published 1 ms floor. Read sub-1 ms values with the millisecond quantization in mind: "0" means "below 0.5 ms", not "free".

Honest caveat: OSRM and Valhalla publish numbers for real-world national/global road networks with production-grade preprocessing. This workload is a synthetic bundled extract (1936 nodes / 7744 edges) routed in-process with a binary-heap Dijkstra. The comparison therefore indicates per-query overhead scale on THIS workload only - it is not a like-for-like network-size or feature comparison, and it does not certify competitiveness with either system.

## Determinism across runs

Previous run: 2026-12-04T23:52:12.988Z (from benchmarks/results.local.json, git-ignored).

| stat | previous run (ms) | this run (ms) | identical? |
|---|---:|---:|---|
| static p50 | 0 | 0 | yes |
| static p95 | 1 | 1 | yes |
| static p99 | 1 | 1 | yes |
| dynamic p50 | 0 | 0 | yes |
| dynamic p95 | 1 | 1 | yes |
| dynamic p99 | 1 | 1 | yes |

Verdict: All six reported percentile values are identical to the previous run.

Timing samples are wall-clock measurements: identical percentiles across runs are expected only when the machine is otherwise idle (plan Review Focus #6). Query generation, closure overlays and engine arithmetic are fully deterministic from the seed; run-to-run percentile movement comes from machine timing noise.
