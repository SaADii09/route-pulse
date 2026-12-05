# RoutePulse — Static vs Dynamic Routing Latency Benchmark

- Schema version: `1`
- Generated: 2026-12-05T00:20:23.249Z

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
- `performance.now()` in Bun has sub-microsecond resolution and this benchmark keeps **all** of it: each per-query sample is stored as the raw `t1 - t0` difference. Nothing on the measurement path is rounded, clamped or quantised to whole milliseconds. Reported milliseconds are carried at 3 decimal places (microsecond resolution), rounded once in `sampleStats` after the measurement.
- Percentiles use the nearest-rank rule over the sorted samples (`benchmarks/src/percentile.ts`) - an index-based pick, never an interpolation - so each reported percentile is one measured sample, not an average of its neighbours; mean, min and max are rounded to the same 3 decimal places; `delta_ms` is dynamic minus static per percentile.
- A warm-up pass over all queries in both modes runs before any timed sample and is excluded from the statistics.
- Queries are generation-time validated: every reported query returns a path in BOTH modes (candidates without paths are re-drawn deterministically from the seeded LCG), so static and dynamic percentiles cover the identical query set.

## Results (ms)

| metric | static (ms) | dynamic (ms) | delta (dynamic − static) |
|---|---:|---:|---:|
| p50 | 0.337 | 0.408 | 0.071 |
| p95 | 0.831 | 1.002 | 0.171 |
| p99 | 1.096 | 1.462 | 0.366 |
| mean | 0.383 | 0.447 | 0.064 |
| min | 0.005 | 0.008 | — |
| max | 2.236 | 4.187 | — |

### Dynamic vs static, as measured

**Measured dynamic-vs-static delta: 0.071 ms at p50, 0.171 ms at p95, 0.366 ms at p99, 0.064 ms on the mean.**

That is **+16.7%** dynamic overhead on the mean (0.383 ms static vs 0.447 ms dynamic) - the overlay lookups plus the detours around closed edges, over the identical query set. This is the signal the benchmark exists to measure.

Each reported percentile is an independent nearest-rank pick of one measured sample, so the per-percentile deltas are not guaranteed to be monotone (p50, p95 and p99 pick three different samples, and a stall can land on one of them). The mean aggregates the whole sample and is the most stable figure in the block.

## Where the numbers land (published reference ranges)

Published references (SPEC.md): OSRM **1–5 ms**, Valhalla **20–80 ms** per route query.

### Static mode

| metric | measured (ms) | vs OSRM 1–5 ms | vs Valhalla 20–80 ms |
|---|---:|---|---|
| p50 | 0.337 | below the published 1–5 ms range (faster than published) | below the published 20–80 ms range (faster than published) |
| p95 | 0.831 | below the published 1–5 ms range (faster than published) | below the published 20–80 ms range (faster than published) |
| p99 | 1.096 | within the published 1–5 ms range | below the published 20–80 ms range (faster than published) |

### Dynamic mode

| metric | measured (ms) | vs OSRM 1–5 ms | vs Valhalla 20–80 ms |
|---|---:|---|---|
| p50 | 0.408 | below the published 1–5 ms range (faster than published) | below the published 20–80 ms range (faster than published) |
| p95 | 1.002 | within the published 1–5 ms range | below the published 20–80 ms range (faster than published) |
| p99 | 1.462 | within the published 1–5 ms range | below the published 20–80 ms range (faster than published) |

Sub-millisecond at the median: static p50 is 0.337 ms and dynamic p50 is 0.408 ms, both under OSRM's published 1 ms floor, with p95 at 0.831 / 1.002 ms (static / dynamic). The p99 figures (1.096 / 1.462 ms, static / dynamic) have crossed into OSRM's published 1–5 ms range. Read these as measured values at 3-decimal precision: there is no whole-millisecond quantisation anywhere in this pipeline, so nothing here is a rounded-away "0".

Honest caveat: OSRM and Valhalla publish numbers for real-world national/global road networks with production-grade preprocessing. This workload is a synthetic bundled extract (1936 nodes / 7744 edges) routed in-process with a binary-heap Dijkstra. The comparison therefore indicates per-query overhead scale on THIS workload only - it is not a like-for-like network-size or feature comparison, and it does not certify competitiveness with either system.

Honest caveat on the delta itself: the dynamic-vs-static difference is 0.064 ms on the mean, over a 1200-query sample. The **direction and rough size** of the overhead (dynamic is the more expensive path) is the takeaway; the exact digits are not. Run-over-run, the six reported percentiles moved by up to 0.207 ms on this machine, so the digits of any single figure are noise-affected; the delta's sign and order of magnitude are the findings.

## Precision note

Earlier runs of this benchmark quantised every per-query sample to a whole millisecond - `Math.round(t1 - t0)` before the statistics - so the nearest-rank percentiles could only ever return `0`, `1` or `2`. On a sub-millisecond engine that made p50 read `0` (which means "below 0.5 ms", not "free") and it made every `delta_ms` percentile read `0`, which erased the static-vs-dynamic signal this benchmark exists to measure.

That quantisation has been removed. Each sample is now the raw `t1 - t0` difference at full `performance.now()` resolution, and `sampleStats` rounds the reported figures once, to 3 decimal places. Percentile values are measured samples, so they can still move in the last decimal place between runs; what is no longer true is that the delta is invisible - the dynamic-vs-static difference is now reported as a real number instead of a rounded-away zero.

## Determinism across runs

Previous run: 2026-12-05T00:19:35.322Z (from benchmarks/results.local.json, git-ignored).

| stat | previous run (ms) | this run (ms) | identical? |
|---|---:|---:|---|
| static p50 | 0.375 | 0.337 | no |
| static p95 | 0.948 | 0.831 | no |
| static p99 | 1.303 | 1.096 | no |
| dynamic p50 | 0.479 | 0.408 | no |
| dynamic p95 | 1.160 | 1.002 | no |
| dynamic p99 | 1.625 | 1.462 | no |

Verdict: 6 of 6 reported percentile values differ from the previous run (max absolute movement 0.207 ms). The query set, overlays and engine arithmetic are identical; the movement is machine timing noise, and it is reported here exactly as measured.

Timing samples are wall-clock measurements: identical percentiles across runs are expected only when the machine is otherwise idle (plan Review Focus #6). Query generation, closure overlays and engine arithmetic are fully deterministic from the seed; run-to-run percentile movement comes from machine timing noise.



Because each reported percentile is ONE measured sample, it carries that noise directly; the mean aggregates the whole 1200-query sample and moves less. This run's movement went past the last decimal place (max 0.207 ms across the six percentiles), which is what a busy machine looks like on this harness - treat the reported percentile values as samples of a noisy distribution, not as reproducible constants.
