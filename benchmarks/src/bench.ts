// bench.ts — static vs dynamic routing latency benchmark (Task 8).
//
// Measures the RoutePulse engine (packages/core `dijkstra`) in-process over
// a seeded, path-validated query workload:
//   - static  mode: emptyOverlay()          — the no-op overlay code path
//   - dynamic mode: per-query seeded closure overlays (~CLOSURE_PER_MILLE of
//     edges closed, deterministic from the seed)
// with a warm-up pass excluded from the statistics, per-sample
// performance.now() timing kept at FULL resolution (no rounding anywhere on
// the measurement path; reported figures are rounded to 3 decimal places
// after the fact in percentile.ts), and the published OSRM (1–5 ms) /
// Valhalla (20–80 ms) reference ranges recorded alongside.
//
// Entry point (import.meta.main) writes benchmarks/results.json,
// benchmarks/REPORT.md, and archives the run to benchmarks/results.local.json
// (git-ignored) so the next run can compare percentiles run-over-run.
//
// The `clock` config field is an injectable monotonic ms clock (defaults to
// performance.now). It exists so tests can pin full determinism; live runs
// never set it.

import os from "node:os";
import { bundledGraph, dijkstra, emptyOverlay } from "@route-pulse/core";
import { generateQueries } from "./queries";
import { MS_DECIMALS, roundTo, sampleStats, type SampleStats } from "./percentile";
import {
  PREVIOUS_RESULTS_PATH,
  REPORT_MD_PATH,
  RESULTS_JSON_PATH,
  renderReport,
  tryReadResultsFile,
} from "./report";

export interface BenchConfig {
  /** Number of path-validated (source, target) pairs to measure. */
  queries: number;
  /** Bundled-graph / query seed (default GRAPH_SEED, i.e. 20261205). */
  seed: number;
  /** Per-mille share of edges closed per dynamic query (20 = ~2%). */
  closurePerMille: number;
  /** Injectable monotonic millisecond clock; defaults to performance.now. */
  clock?: () => number;
}

export interface BenchmarkResults {
  schema_version: string;
  generated_at: string;
  graph: { nodes: number; edges: number };
  environment: { os: string; cpu: string; bun_version: string; arch: string };
  query_count: number;
  static_ms: SampleStats;
  dynamic_ms: SampleStats;
  delta_ms: { p50: number; p95: number; p99: number };
  reference_ranges: { osrm_ms: [number, number]; valhalla_ms: [number, number] };
}

const SCHEMA_VERSION = "1";
const OSRM_MS: [number, number] = [1, 5];
const VALHALLA_MS: [number, number] = [20, 80];

/** Real machine environment, read at run time (never invented). */
function readEnvironment(): BenchmarkResults["environment"] {
  const cpu0 = os.cpus()[0];
  return {
    os: process.platform,
    cpu: cpu0 === undefined ? "unknown" : cpu0.model,
    bun_version: Bun.version,
    arch: process.arch,
  };
}

function validateConfig(config: BenchConfig): void {
  if (!Number.isSafeInteger(config.queries) || config.queries <= 0) {
    throw new Error(`bench: queries must be a positive integer, got: ${config.queries}`);
  }
  if (!Number.isSafeInteger(config.seed) || config.seed < 0) {
    throw new Error(`bench: seed must be a non-negative safe integer, got: ${config.seed}`);
  }
  if (
    !Number.isSafeInteger(config.closurePerMille) ||
    config.closurePerMille < 0 ||
    config.closurePerMille > 1000
  ) {
    throw new Error(
      `bench: closurePerMille must be an integer in [0, 1000], got: ${config.closurePerMille}`
    );
  }
}

/**
 * Run the full static-vs-dynamic benchmark.
 *
 * Determinism contract: with a fixed `clock`, the returned numbers other
 * than `generated_at` are a pure function of the config. With the live
 * clock they are wall-clock measurements (see REPORT.md determinism section).
 */
export function runBenchmark(config: BenchConfig): BenchmarkResults {
  validateConfig(config);
  const clock = config.clock ?? ((): number => performance.now());

  const graph = bundledGraph(config.seed);
  const queries = generateQueries({
    graph,
    count: config.queries,
    seed: config.seed,
    closurePerMille: config.closurePerMille,
  });
  if (queries.length !== config.queries) {
    throw new Error(
      `bench: generator returned ${queries.length}/${config.queries} queries - refusing to report a partial workload`
    );
  }

  const staticOverlay = emptyOverlay();

  // Warm-up: one full pass per mode, untimed, excluded from all statistics.
  for (const q of queries) {
    dijkstra(graph, q.source, q.target, staticOverlay);
    dijkstra(graph, q.source, q.target, q.overlay);
  }

  // Timed passes. static first, then dynamic (plan order); each sample is
  // one query between two clock reads, stored as the raw `t1 - t0`
  // difference. Quantising to whole milliseconds collapsed every percentile
  // to 0/1/2 and every delta_ms to 0 — the engine is sub-millisecond on this
  // graph. Rounding happens once, after the measurement, in sampleStats.
  const staticSamples: number[] = [];
  const dynamicSamples: number[] = [];
  let staticNoPath = 0;
  let dynamicNoPath = 0;

  for (const q of queries) {
    const t0 = clock();
    const result = dijkstra(graph, q.source, q.target, staticOverlay);
    const t1 = clock();
    staticSamples.push(t1 - t0);
    if (result === null) staticNoPath++;
  }
  for (const q of queries) {
    const t0 = clock();
    const result = dijkstra(graph, q.source, q.target, q.overlay);
    const t1 = clock();
    dynamicSamples.push(t1 - t0);
    if (result === null) dynamicNoPath++;
  }

  // Generation validated both modes for every query; a no_path here would
  // mean an engine or harness invariant broke. Loud failure over silent mix.
  if (staticNoPath !== 0 || dynamicNoPath !== 0) {
    throw new Error(
      `bench: timed pass hit no_path despite generation-time validation (static=${staticNoPath}, dynamic=${dynamicNoPath})`
    );
  }

  const staticStats = sampleStats(staticSamples);
  const dynamicStats = sampleStats(dynamicSamples);

  // delta_ms is dynamic minus static per percentile. Both operands are
  // already rounded to MS_DECIMALS, so re-round the difference to keep the
  // reported value free of binary-float artefacts (0.392 - 0.288 prints as
  // 0.10400000000000001 otherwise).
  const delta = (a: number, b: number): number => roundTo(a - b, MS_DECIMALS);

  return {
    schema_version: SCHEMA_VERSION,
    generated_at: new Date().toISOString(),
    graph: { nodes: graph.nodeCount, edges: graph.edgeCount },
    environment: readEnvironment(),
    query_count: queries.length,
    static_ms: staticStats,
    dynamic_ms: dynamicStats,
    delta_ms: {
      p50: delta(dynamicStats.p50, staticStats.p50),
      p95: delta(dynamicStats.p95, staticStats.p95),
      p99: delta(dynamicStats.p99, staticStats.p99),
    },
    reference_ranges: { osrm_ms: OSRM_MS, valhalla_ms: VALHALLA_MS },
  };
}

// ---------------------------------------------------------------------------
// Env-driven entry point (follows services/router/src/main.ts conventions).
// ---------------------------------------------------------------------------

function readPositiveIntEnv(name: string, fallback: number, min: number, max?: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || (max !== undefined && value > max)) {
    const bound = max === undefined ? `>= ${min}` : `in [${min}, ${max}]`;
    throw new Error(`bench: ${name} must be an integer ${bound}, got: ${raw}`);
  }
  return value;
}

function readConfigFromEnv(): BenchConfig & { workload: { seed: number; closurePerMille: number } } {
  const queries = readPositiveIntEnv("BENCH_QUERIES", 1200, 1);
  const seed = readPositiveIntEnv("GRAPH_SEED", 20261205, 0);
  const closurePerMille = readPositiveIntEnv("CLOSURE_PER_MILLE", 20, 0, 1000);
  return {
    queries,
    seed,
    closurePerMille,
    workload: { seed, closurePerMille },
  };
}

function serialize(results: BenchmarkResults): string {
  return JSON.stringify(results, null, 2) + "\n";
}

/** Millisecond figures for the log line, at the reported precision. */
function ms(value: number): string {
  return value.toFixed(MS_DECIMALS);
}

/**
 * Run the benchmark and write results.json, REPORT.md, and the
 * results.local.json archive the next run compares against.
 */
export async function main(): Promise<void> {
  const { workload, ...config } = readConfigFromEnv();
  console.log(
    `[bench] running ${config.queries} queries (seed ${config.seed}, CLOSURE_PER_MILLE ${config.closurePerMille})...`
  );
  const results = runBenchmark(config);
  await Bun.write(RESULTS_JSON_PATH, serialize(results));

  const previous = await tryReadResultsFile(PREVIOUS_RESULTS_PATH);
  await Bun.write(REPORT_MD_PATH, renderReport(results, previous, workload));
  await Bun.write(PREVIOUS_RESULTS_PATH, serialize(results));

  const s = results.static_ms;
  const d = results.dynamic_ms;
  console.log(
    `[bench] static  p50/p95/p99 = ${ms(s.p50)}/${ms(s.p95)}/${ms(s.p99)} ms (mean ${ms(s.mean)}, min ${ms(s.min)}, max ${ms(s.max)})`
  );
  console.log(
    `[bench] dynamic p50/p95/p99 = ${ms(d.p50)}/${ms(d.p95)}/${ms(d.p99)} ms (mean ${ms(d.mean)}, min ${ms(d.min)}, max ${ms(d.max)})`
  );
  console.log(
    `[bench] delta p50/p95/p99 = ${ms(results.delta_ms.p50)}/${ms(results.delta_ms.p95)}/${ms(results.delta_ms.p99)} ms`
  );
  console.log(`[bench] wrote ${RESULTS_JSON_PATH} and ${REPORT_MD_PATH}`);
  if (previous !== null) {
    console.log(`[bench] compared against previous run ${previous.generated_at} (results.local.json)`);
  }
}

if (import.meta.main) {
  await main();
}
