// report.ts — renders benchmarks/REPORT.md from a BenchmarkResults object.
//
// Honesty rules for this file:
//   - Every number printed comes from the results object handed in (or the
//     optional previous-run object). Nothing is invented, averaged away, or
//     rounded in the engine's favour.
//   - Landing statements vs the published OSRM (1–5 ms) and Valhalla
//     (20–80 ms) ranges are computed mechanically, including the unflattering
//     "ABOVE range - slower than published" case.
//
// Type-only import from bench.ts (erased at runtime, so there is no cycle:
// bench.ts imports renderReport/readers from here as values).

import { join } from "node:path";
import type { BenchmarkResults } from "./bench";

export const RESULTS_JSON_PATH = join(import.meta.dir, "..", "results.json");
export const PREVIOUS_RESULTS_PATH = join(import.meta.dir, "..", "results.local.json");
export const REPORT_MD_PATH = join(import.meta.dir, "..", "REPORT.md");

const STAT_KEYS = ["p50", "p95", "p99", "mean", "min", "max"] as const;

/** Optional workload facts the results.json shape does not carry. */
export interface WorkloadInfo {
  readonly seed: number;
  readonly closurePerMille: number;
}

function allNumbers(value: unknown, keys: readonly string[]): boolean {
  if (typeof value !== "object" || value === null) return false;
  const rec = value as Record<string, unknown>;
  return keys.every((k) => typeof rec[k] === "number");
}

function allStrings(value: unknown, keys: readonly string[]): boolean {
  if (typeof value !== "object" || value === null) return false;
  const rec = value as Record<string, unknown>;
  return keys.every((k) => typeof rec[k] === "string");
}

function isRangePair(value: unknown): boolean {
  if (!Array.isArray(value) || value.length !== 2) return false;
  return typeof value[0] === "number" && typeof value[1] === "number";
}

/** Structural guard for (possibly stale / hand-edited) results files. */
export function isBenchmarkResultsLike(value: unknown): value is BenchmarkResults {
  if (typeof value !== "object" || value === null) return false;
  const rec = value as Record<string, unknown>;
  const rr = rec["reference_ranges"];
  return (
    typeof rec["schema_version"] === "string" &&
    typeof rec["generated_at"] === "string" &&
    typeof rec["query_count"] === "number" &&
    allNumbers(rec["graph"], ["nodes", "edges"]) &&
    allStrings(rec["environment"], ["os", "cpu", "bun_version", "arch"]) &&
    allNumbers(rec["static_ms"], STAT_KEYS) &&
    allNumbers(rec["dynamic_ms"], STAT_KEYS) &&
    allNumbers(rec["delta_ms"], ["p50", "p95", "p99"]) &&
    typeof rr === "object" &&
    rr !== null &&
    isRangePair((rr as Record<string, unknown>)["osrm_ms"]) &&
    isRangePair((rr as Record<string, unknown>)["valhalla_ms"])
  );
}

/** Read a results document; throws when missing or malformed. */
export async function readResultsFile(path: string): Promise<BenchmarkResults> {
  const file = Bun.file(path);
  if (!(await file.exists())) {
    throw new Error(`report: results file not found at ${path} - run the benchmark first`);
  }
  const parsed: unknown = await file.json();
  if (!isBenchmarkResultsLike(parsed)) {
    throw new Error(`report: file at ${path} is not a recognizable BenchmarkResults document`);
  }
  return parsed;
}

/** Read a results document; null when missing or malformed (previous run). */
export async function tryReadResultsFile(path: string): Promise<BenchmarkResults | null> {
  try {
    return await readResultsFile(path);
  } catch {
    return null;
  }
}

function classify(value: number, range: readonly [number, number]): string {
  const lo = range[0];
  const hi = range[1];
  if (lo === undefined || hi === undefined) throw new Error("classify: malformed range");
  if (value < lo) return `below the published ${lo}–${hi} ms range (faster than published)`;
  if (value > hi) {
    return `ABOVE the published ${lo}–${hi} ms range - slower than published (measured ${value} ms)`;
  }
  return `within the published ${lo}–${hi} ms range`;
}

function statsTable(results: BenchmarkResults): string {
  const s = results.static_ms;
  const d = results.dynamic_ms;
  const delta = results.delta_ms;
  return [
    "| metric | static (ms) | dynamic (ms) | delta (dynamic − static) |",
    "|---|---:|---:|---:|",
    `| p50 | ${s.p50} | ${d.p50} | ${delta.p50} |`,
    `| p95 | ${s.p95} | ${d.p95} | ${delta.p95} |`,
    `| p99 | ${s.p99} | ${d.p99} | ${delta.p99} |`,
    `| mean | ${s.mean} | ${d.mean} | — |`,
    `| min | ${s.min} | ${d.min} | — |`,
    `| max | ${s.max} | ${d.max} | — |`,
  ].join("\n");
}

function landingTable(label: string, stats: BenchmarkResults["static_ms"], results: BenchmarkResults): string {
  const rows = (["p50", "p95", "p99"] as const).map((k) => {
    const v = stats[k];
    return `| ${k} | ${v} | ${classify(v, results.reference_ranges.osrm_ms)} | ${classify(v, results.reference_ranges.valhalla_ms)} |`;
  });
  return [
    `### ${label}`,
    "",
    "| metric | measured (ms) | vs OSRM 1–5 ms | vs Valhalla 20–80 ms |",
    "|---|---:|---|---|",
    ...rows,
  ].join("\n");
}

function honestSummary(results: BenchmarkResults): string {
  const osrm = results.reference_ranges.osrm_ms;
  const valhalla = results.reference_ranges.valhalla_ms;
  const osrmHi = osrm[1];
  const valhallaHi = valhalla[1];
  if (osrmHi === undefined || valhallaHi === undefined) {
    throw new Error("honestSummary: malformed reference ranges");
  }
  const d = results.dynamic_ms;
  const s = results.static_ms;
  const lines: string[] = [];
  if (d.p99 > valhallaHi) {
    lines.push(
      `**The engine is slower than Valhalla's published range at p99: measured dynamic p99 is ${d.p99} ms against a published ${valhalla[0]}–${valhallaHi} ms range.** That is the plain reading of this measurement and it is stated here without softening.`
    );
  } else if (d.p99 > osrmHi) {
    lines.push(
      `Dynamic p99 (${d.p99} ms) sits above OSRM's published ${osrm[0]}–${osrmHi} ms ceiling but within Valhalla's ${valhalla[0]}–${valhallaHi} ms range.`
    );
  } else if (s.p50 < osrm[0]) {
    lines.push(
      `Every reported percentile sits at or below OSRM's published ${osrm[0]} ms floor. Read sub-1 ms values with the millisecond quantization in mind: "0" means "below 0.5 ms", not "free".`
    );
  } else {
    lines.push(
      `The reported percentiles land inside the published reference ranges; see the per-percentile tables above for the exact placement.`
    );
  }
  lines.push(
    "Honest caveat: OSRM and Valhalla publish numbers for real-world national/global road networks with production-grade preprocessing. This workload is a synthetic bundled extract " +
      `(${results.graph.nodes} nodes / ${results.graph.edges} edges) routed in-process with a binary-heap Dijkstra. The comparison therefore indicates per-query overhead scale on THIS workload only - it is not a like-for-like network-size or feature comparison, and it does not certify competitiveness with either system.`
  );
  return lines.join("\n\n");
}

function determinismSection(results: BenchmarkResults, previous: BenchmarkResults | null): string {
  if (previous === null || previous === undefined) {
    return [
      "## Determinism across runs",
      "",
      "No previous run is recorded next to this one (`benchmarks/results.local.json` is absent).",
      "Run the benchmark twice in a row - each run archives the previous one there (git-ignored) and this section then compares the reported percentiles run-over-run.",
      "",
      "Timing samples are wall-clock measurements: identical percentiles across runs are expected only when the machine is otherwise idle (plan Review Focus #6). Query generation, closure overlays and engine arithmetic are fully deterministic from the seed; run-to-run percentile movement comes from machine timing noise.",
    ].join("\n");
  }

  const pairs: Array<[string, number, number]> = [
    ["static p50", results.static_ms.p50, previous.static_ms.p50],
    ["static p95", results.static_ms.p95, previous.static_ms.p95],
    ["static p99", results.static_ms.p99, previous.static_ms.p99],
    ["dynamic p50", results.dynamic_ms.p50, previous.dynamic_ms.p50],
    ["dynamic p95", results.dynamic_ms.p95, previous.dynamic_ms.p95],
    ["dynamic p99", results.dynamic_ms.p99, previous.dynamic_ms.p99],
  ];
  let differing = 0;
  let maxAbsDiff = 0;
  const rows = pairs.map(([name, now, before]) => {
    const same = now === before;
    if (!same) {
      differing++;
      maxAbsDiff = Math.max(maxAbsDiff, Math.abs(now - before));
    }
    return `| ${name} | ${before} | ${now} | ${same ? "yes" : "no"} |`;
  });
  const verdict =
    differing === 0
      ? "All six reported percentile values are identical to the previous run."
      : `${differing} of 6 reported percentile values differ from the previous run (max absolute movement ${maxAbsDiff} ms). The query set, overlays and engine arithmetic are identical; the movement is machine timing noise, and it is reported here exactly as measured.`;
  return [
    "## Determinism across runs",
    "",
    `Previous run: ${previous.generated_at} (from benchmarks/results.local.json, git-ignored).`,
    "",
    "| stat | previous run (ms) | this run (ms) | identical? |",
    "|---|---:|---:|---|",
    ...rows,
    "",
    `Verdict: ${verdict}`,
    "",
    "Timing samples are wall-clock measurements: identical percentiles across runs are expected only when the machine is otherwise idle (plan Review Focus #6). Query generation, closure overlays and engine arithmetic are fully deterministic from the seed; run-to-run percentile movement comes from machine timing noise.",
  ].join("\n");
}

function workloadSection(results: BenchmarkResults, workload: WorkloadInfo | undefined): string {
  if (workload === undefined) {
    return `- ${results.query_count} deterministic (source, target) pairs on the bundled graph (${results.graph.nodes} nodes / ${results.graph.edges} edges), generated and validated from the configured seed by \`benchmarks/src/queries.ts\`.`;
  }
  const closureTarget = Math.round((results.graph.edges * workload.closurePerMille) / 1000);
  const share = ((workload.closurePerMille / 1000) * 100).toFixed(1);
  return [
    `- ${results.query_count} deterministic (source, target) pairs on the bundled graph (${results.graph.nodes} nodes / ${results.graph.edges} edges), seed ${workload.seed}.`,
    `- Dynamic workload: CLOSURE_PER_MILLE=${workload.closurePerMille} - ${closureTarget} of ${results.graph.edges} edges (~${share}%) closed per query, seeded per query.`,
  ].join("\n");
}

/**
 * Render the full REPORT.md content.
 * @param results   the run being reported
 * @param previous  optional previous run for the cross-run determinism section
 * @param workload  optional seed / closure config the results shape omits
 */
export function renderReport(
  results: BenchmarkResults,
  previous?: BenchmarkResults | null,
  workload?: WorkloadInfo
): string {
  const env = results.environment;
  return [
    "# RoutePulse — Static vs Dynamic Routing Latency Benchmark",
    "",
    `- Schema version: \`${results.schema_version}\``,
    `- Generated: ${results.generated_at}`,
    "",
    "## Workload",
    "",
    workloadSection(results, workload),
    "",
    "## Environment (recorded from this machine at run time)",
    "",
    "| field | value |",
    "|---|---|",
    `| OS | ${env.os} |`,
    `| CPU | ${env.cpu} |`,
    `| Bun version | ${env.bun_version} |`,
    `| Arch | ${env.arch} |`,
    "",
    "## Methodology",
    "",
    "- Engine under test: `dijkstra` from `@route-pulse/core`, called **in-process** (no HTTP hop) — the same code path the router service executes, minus the network.",
    "- **Static mode** runs with `emptyOverlay()`: the no-op overlay code path (per-mille 1000 on every edge, nothing blocked, results bit-identical to no overlay at all).",
    "- **Dynamic mode** runs with a deterministic per-query closure overlay built via `overlayFromClosures`: a per-mille share of all edges is closed, seeded per query so the same seed reproduces the same overlays. Closed edges are impassable; a closure's `perMille` records remaining capacity only.",
    "- Every sample is one full query timed between two `performance.now()` calls. The timer overhead is real and is included in every sample; it is small relative to the engine work per query, and it is present equally in both modes.",
    "- `performance.now()` in Bun has sub-microsecond resolution, but each sample is quantized to a whole millisecond (`Math.round`) so that all percentiles are integers. Sub-0.5 ms costs therefore read as `0` ms — read `0` as \"below 0.5 ms\", not as \"free\".",
    "- A warm-up pass over all queries in both modes runs before any timed sample and is excluded from the statistics.",
    "- Queries are generation-time validated: every reported query returns a path in BOTH modes (candidates without paths are re-drawn deterministically from the seeded LCG), so static and dynamic percentiles cover the identical query set.",
    "- Percentiles use the nearest-rank rule over the sorted integer samples (`benchmarks/src/percentile.ts`); mean is the arithmetic mean rounded to 2 decimals; `delta_ms` is dynamic minus static per percentile.",
    "",
    "## Results (ms)",
    "",
    statsTable(results),
    "",
    "## Where the numbers land (published reference ranges)",
    "",
    "Published references (SPEC.md): OSRM **1–5 ms**, Valhalla **20–80 ms** per route query.",
    "",
    landingTable("Static mode", results.static_ms, results),
    "",
    landingTable("Dynamic mode", results.dynamic_ms, results),
    "",
    honestSummary(results),
    "",
    determinismSection(results, previous ?? null),
    "",
  ].join("\n");
}

/** Regenerate REPORT.md from the existing results.json (and previous run, if archived). */
export async function main(): Promise<void> {
  const results = await readResultsFile(RESULTS_JSON_PATH);
  const previous = await tryReadResultsFile(PREVIOUS_RESULTS_PATH);
  await Bun.write(REPORT_MD_PATH, renderReport(results, previous));
  console.log(`[report] wrote ${REPORT_MD_PATH}`);
}

if (import.meta.main) {
  await main();
}
