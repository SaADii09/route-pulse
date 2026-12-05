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
import { MS_DECIMALS, roundTo } from "./percentile";

export const RESULTS_JSON_PATH = join(import.meta.dir, "..", "results.json");
export const PREVIOUS_RESULTS_PATH = join(import.meta.dir, "..", "results.local.json");
export const REPORT_MD_PATH = join(import.meta.dir, "..", "REPORT.md");

const STAT_KEYS = ["p50", "p95", "p99", "mean", "min", "max"] as const;

/** Render one millisecond figure at the reported precision (3 decimals). */
function ms(value: number): string {
  return value.toFixed(MS_DECIMALS);
}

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
    `| p50 | ${ms(s.p50)} | ${ms(d.p50)} | ${ms(delta.p50)} |`,
    `| p95 | ${ms(s.p95)} | ${ms(d.p95)} | ${ms(delta.p95)} |`,
    `| p99 | ${ms(s.p99)} | ${ms(d.p99)} | ${ms(delta.p99)} |`,
    `| mean | ${ms(s.mean)} | ${ms(d.mean)} | ${ms(roundTo(d.mean - s.mean, MS_DECIMALS))} |`,
    `| min | ${ms(s.min)} | ${ms(d.min)} | — |`,
    `| max | ${ms(s.max)} | ${ms(d.max)} | — |`,
  ].join("\n");
}

/**
 * The measured dynamic-vs-static delta, stated as measured: per percentile
 * and on the mean. Every figure comes from the results object handed in.
 */
function deltaSummary(results: BenchmarkResults): string {
  const s = results.static_ms;
  const d = results.dynamic_ms;
  const delta = results.delta_ms;
  const meanDelta = roundTo(d.mean - s.mean, MS_DECIMALS);
  const lines = [
    `**Measured dynamic-vs-static delta: ${ms(delta.p50)} ms at p50, ${ms(delta.p95)} ms at p95, ${ms(delta.p99)} ms at p99, ${ms(meanDelta)} ms on the mean.**`,
  ];
  if (s.mean > 0) {
    const meanPct = ((d.mean - s.mean) / s.mean) * 100;
    if (meanPct > 0) {
      lines.push(
        `That is **+${meanPct.toFixed(1)}%** dynamic overhead on the mean (${ms(s.mean)} ms static vs ${ms(d.mean)} ms dynamic) - the overlay lookups plus the detours around closed edges, over the identical query set. This is the signal the benchmark exists to measure.`
      );
    } else {
      lines.push(
        `On the mean this run measured dynamic as ${Math.abs(meanPct).toFixed(1)}% LOWER than static (${ms(s.mean)} ms static vs ${ms(d.mean)} ms dynamic), which contradicts the per-percentile order above. Both means are sub-millisecond averages of ${results.query_count} samples that contain at least one scheduling stall (see the outlier disclosure below), so the mean is not a reliable discriminator at this scale - the per-percentile deltas, each of which is a single nearest-rank pick, are the comparison to read. The direction of the overhead is not established by this run alone.`
      );
    }
  } else {
    lines.push("The static mean is 0 in this run, so a mean percentage cannot be stated.");
  }
  lines.push(
    "Each reported percentile is an independent nearest-rank pick of one measured sample, so the per-percentile deltas are not guaranteed to be monotone (p50, p95 and p99 pick three different samples, and a stall can land on one of them). The mean aggregates the whole sample and is the most stable figure in the block."
  );
  return lines.join("\n\n");
}

function landingTable(label: string, stats: BenchmarkResults["static_ms"], results: BenchmarkResults): string {
  const rows = (["p50", "p95", "p99"] as const).map((k) => {
    const v = stats[k];
    return `| ${k} | ${ms(v)} | ${classify(v, results.reference_ranges.osrm_ms)} | ${classify(v, results.reference_ranges.valhalla_ms)} |`;
  });
  return [
    `### ${label}`,
    "",
    "| metric | measured (ms) | vs OSRM 1–5 ms | vs Valhalla 20–80 ms |",
    "|---|---:|---|---|",
    ...rows,
  ].join("\n");
}

/** How far the six reported percentiles moved against the previous run. */
function percentileMovement(
  results: BenchmarkResults,
  previous: BenchmarkResults | null
): { differing: number; maxAbsDiff: number } | null {
  if (previous === null) return null;
  const pairs: Array<[number, number]> = [
    [results.static_ms.p50, previous.static_ms.p50],
    [results.static_ms.p95, previous.static_ms.p95],
    [results.static_ms.p99, previous.static_ms.p99],
    [results.dynamic_ms.p50, previous.dynamic_ms.p50],
    [results.dynamic_ms.p95, previous.dynamic_ms.p95],
    [results.dynamic_ms.p99, previous.dynamic_ms.p99],
  ];
  let differing = 0;
  let maxAbsDiff = 0;
  for (const [now, before] of pairs) {
    if (now !== before) {
      differing++;
      maxAbsDiff = Math.max(maxAbsDiff, Math.abs(now - before));
    }
  }
  return { differing, maxAbsDiff };
}

/** Trailing determinism blurb, identical in both branches. */
function timingNoiseBlurb(results: BenchmarkResults, previous: BenchmarkResults | null): string {
  const movement = percentileMovement(results, previous);
  if (movement === null) {
    return [
      "Timing samples are wall-clock measurements: identical percentiles across runs are expected only when the machine is otherwise idle (plan Review Focus #6). Query generation, closure overlays and engine arithmetic are fully deterministic from the seed; run-to-run percentile movement comes from machine timing noise.",
      "",
      "Because each reported percentile is ONE measured sample, it carries that noise directly; the mean aggregates the whole sample and moves less. No previous run is archived next to this one, so the size of that movement is not quantified here yet - run the benchmark again and this section reports it.",
    ].join("\n\n");
  }
  const shape =
    movement.differing === 0
      ? "This run's percentiles did not move at all."
      : movement.maxAbsDiff < 10 ** -MS_DECIMALS
        ? `This run's movement is confined to the last reported decimal place (max ${ms(movement.maxAbsDiff)} ms) - the level at which a wall-clock harness can no longer distinguish two runs.`
        : `This run's movement went past the last decimal place (max ${ms(movement.maxAbsDiff)} ms across the six percentiles), which is what a busy machine looks like on this harness - treat the reported percentile values as samples of a noisy distribution, not as reproducible constants.`;
  return [
    "Timing samples are wall-clock measurements: identical percentiles across runs are expected only when the machine is otherwise idle (plan Review Focus #6). Query generation, closure overlays and engine arithmetic are fully deterministic from the seed; run-to-run percentile movement comes from machine timing noise.",
    "",
    `Because each reported percentile is ONE measured sample, it carries that noise directly; the mean aggregates the whole ${results.query_count}-query sample and moves less. ${shape}`,
  ].join("\n\n");
}

/**
 * Outlier disclosure, computed from min/max/p99 in the results object.
 *
 * A nearest-rank percentile is ONE measured sample, so a single scheduling
 * stall or GC pause cannot bend p50/p95/p99 - but it does bend the mean. When
 * a max sits far above the p99, this says so plainly instead of letting the
 * mean speak for a mode that was actually fast.
 */
function outlierDisclosure(results: BenchmarkResults): string | null {
  const notes: string[] = [];
  for (const [label, stats] of [
    ["static", results.static_ms],
    ["dynamic", results.dynamic_ms],
  ] as const) {
    if (stats.p99 > 0 && stats.max > Math.max(20 * stats.p99, 5)) {
      notes.push(
        `${label} max is ${ms(stats.max)} ms against a ${label} p99 of ${ms(stats.p99)} ms - at least one sample in that set is a scheduling stall or GC pause, not engine work. Nearest-rank percentiles are immune to it; the ${label} mean is dragged upwards by it.`
      );
    }
  }
  if (notes.length === 0) return null;
  return [
    `Outlier disclosure: ${notes.join(" ")} This is why the percentiles are the primary figures in this report and the mean is secondary; the run-over-run table below shows how much a single stall can move a reported number.`,
  ].join("");
}

function honestSummary(results: BenchmarkResults, previous: BenchmarkResults | null): string {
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
      `**The engine is slower than Valhalla's published range at p99: measured dynamic p99 is ${ms(d.p99)} ms against a published ${valhalla[0]}–${valhallaHi} ms range.** That is the plain reading of this measurement and it is stated here without softening.`
    );
  } else if (d.p99 > osrmHi) {
    lines.push(
      `Dynamic p99 (${ms(d.p99)} ms) sits above OSRM's published ${osrm[0]}–${osrmHi} ms ceiling but within Valhalla's ${valhalla[0]}–${valhallaHi} ms range.`
    );
  } else if (s.p50 < osrm[0]) {
    const p99Note =
      Math.max(s.p99, d.p99) >= osrm[0]
        ? `The p99 figures (${ms(s.p99)} / ${ms(d.p99)} ms, static / dynamic) have crossed into OSRM's published ${osrm[0]}–${osrmHi} ms range.`
        : `The p99 figures (${ms(s.p99)} / ${ms(d.p99)} ms, static / dynamic) also sit below the ${osrm[0]} ms floor.`;
    lines.push(
      `Sub-millisecond at the median: static p50 is ${ms(s.p50)} ms and dynamic p50 is ${ms(d.p50)} ms, both under OSRM's published ${osrm[0]} ms floor, with p95 at ${ms(s.p95)} / ${ms(d.p95)} ms (static / dynamic). ${p99Note} Read these as measured values at 3-decimal precision: there is no whole-millisecond quantisation anywhere in this pipeline, so nothing here is a rounded-away "0".`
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
  const movement = percentileMovement(results, previous);
  const movementSuffix =
    movement === null || movement.differing === 0
      ? ""
      : ` Run-over-run, the six reported percentiles moved by up to ${ms(movement.maxAbsDiff)} ms on this machine, so the digits of any single figure are noise-affected; the delta's sign and order of magnitude are the findings.`;
  const outliers = outlierDisclosure(results);
  if (outliers !== null) {
    lines.push(outliers);
  }
  lines.push(
    `Honest caveat on the delta itself: the dynamic-vs-static difference is ${ms(roundTo(results.dynamic_ms.mean - results.static_ms.mean, MS_DECIMALS))} ms on the mean, over a ${results.query_count}-query sample. The **direction and rough size** of the overhead (dynamic is the more expensive path) is the takeaway; the exact digits are not.${movementSuffix}`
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
      timingNoiseBlurb(results, null),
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
    return `| ${name} | ${ms(before)} | ${ms(now)} | ${same ? "yes" : "no"} |`;
  });
  const verdict =
    differing === 0
      ? "All six reported percentile values are identical to the previous run (at 3-decimal precision)."
      : `${differing} of 6 reported percentile values differ from the previous run (max absolute movement ${ms(maxAbsDiff)} ms). The query set, overlays and engine arithmetic are identical; the movement is machine timing noise, and it is reported here exactly as measured.`;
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
    timingNoiseBlurb(results, previous),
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
 * The precision change note. Explains what the earlier whole-millisecond
 * quantisation did to the numbers and what replaced it, without claiming
 * more determinism than a wall-clock harness can deliver.
 */
function precisionNote(): string {
  return [
    "## Precision note",
    "",
    "Earlier runs of this benchmark quantised every per-query sample to a whole millisecond - `Math.round(t1 - t0)` before the statistics - so the nearest-rank percentiles could only ever return `0`, `1` or `2`. On a sub-millisecond engine that made p50 read `0` (which means \"below 0.5 ms\", not \"free\") and it made every `delta_ms` percentile read `0`, which erased the static-vs-dynamic signal this benchmark exists to measure.",
    "",
    "That quantisation has been removed. Each sample is now the raw `t1 - t0` difference at full `performance.now()` resolution, and `sampleStats` rounds the reported figures once, to 3 decimal places. Percentile values are measured samples, so they can still move in the last decimal place between runs; what is no longer true is that the delta is invisible - the dynamic-vs-static difference is now reported as a real number instead of a rounded-away zero.",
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
    "- `performance.now()` in Bun has sub-microsecond resolution and this benchmark keeps **all** of it: each per-query sample is stored as the raw `t1 - t0` difference. Nothing on the measurement path is rounded, clamped or quantised to whole milliseconds. Reported milliseconds are carried at 3 decimal places (microsecond resolution), rounded once in `sampleStats` after the measurement.",
    "- Percentiles use the nearest-rank rule over the sorted samples (`benchmarks/src/percentile.ts`) - an index-based pick, never an interpolation - so each reported percentile is one measured sample, not an average of its neighbours; mean, min and max are rounded to the same 3 decimal places; `delta_ms` is dynamic minus static per percentile.",
    "- A warm-up pass over all queries in both modes runs before any timed sample and is excluded from the statistics.",
    "- Queries are generation-time validated: every reported query returns a path in BOTH modes (candidates without paths are re-drawn deterministically from the seeded LCG), so static and dynamic percentiles cover the identical query set.",
    "",
    "## Results (ms)",
    "",
    statsTable(results),
    "",
    "### Dynamic vs static, as measured",
    "",
    deltaSummary(results),
    "",
    "## Where the numbers land (published reference ranges)",
    "",
    "Published references (SPEC.md): OSRM **1–5 ms**, Valhalla **20–80 ms** per route query.",
    "",
    landingTable("Static mode", results.static_ms, results),
    "",
    landingTable("Dynamic mode", results.dynamic_ms, results),
    "",
    honestSummary(results, previous ?? null),
    "",
    precisionNote(),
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
