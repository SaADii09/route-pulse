// queries.ts — deterministic benchmark query + closure-overlay generator.
//
// Everything here is a pure function of (graph, count, seed, per-mille):
// no Math.random, no Date.now, no wall-clock input. The pair stream and
// every per-query closure overlay come from the same 32-bit LCG convention
// as packages/core/src/seed.ts, so the same seed reproduces the exact same
// queries and overlays across runs and processes.
//
// Each query is generation-time validated against the real engine: a
// candidate is accepted only when `dijkstra` returns a path in BOTH the
// static (emptyOverlay) and dynamic (per-query closure) modes. Candidates
// that fail are re-drawn deterministically. This guarantees the static and
// dynamic timed passes measure the same query set.

import {
  dijkstra,
  emptyOverlay,
  lcg,
  overlayFromClosures,
  type Closure,
  type EdgeCost,
  type RoadGraph,
} from "@route-pulse/core";

export interface BenchQuery {
  /** Accepted-query ordinal (0-based); seeds this query's closure overlay. */
  readonly index: number;
  readonly source: number;
  readonly target: number;
  /** Deterministic per-query dynamic overlay (~closurePerMille of edges closed). */
  readonly overlay: EdgeCost;
  /** Number of edges closed by this query's overlay. */
  readonly closureCount: number;
}

export interface GenerateQueriesOptions {
  readonly graph: RoadGraph;
  readonly count: number;
  readonly seed: number;
  /** Per-mille share of edges closed per query (20 = ~2%). 0 disables closures. */
  readonly closurePerMille: number;
}

/** Guard against pathological configs (e.g. 100% closures) looping forever. */
const MAX_TOTAL_CANDIDATES_FACTOR = 200;

/**
 * Build the deterministic closure overlay for accepted-query `index`.
 * The overlay closes exactly `closureTarget` distinct edges drawn from the
 * query-seeded LCG. Each Closure's perMille records a seeded remaining-
 * capacity value in [100, 899]; the core API treats every closed edge as
 * impassable regardless of that value (see packages/core/src/overlays.ts).
 */
function buildQueryOverlay(
  graph: RoadGraph,
  index: number,
  seed: number,
  closureTarget: number
): EdgeCost {
  if (closureTarget <= 0) return emptyOverlay();
  const querySeed = (seed ^ Math.imul(index + 1, 0x9e3779b9)) >>> 0;
  const gen = lcg(querySeed);
  const chosen = new Set<number>();
  while (chosen.size < closureTarget) {
    const eid = Math.floor(gen() * graph.edgeCount);
    if (eid >= 0 && eid < graph.edgeCount) chosen.add(eid);
  }
  const closures: Closure[] = [];
  for (const edge of chosen) {
    const perMille = 100 + Math.floor(gen() * 800);
    closures.push({ edge, reason: "bench-seeded-closure", perMille });
  }
  return overlayFromClosures(closures);
}

/**
 * Generate `count` deterministic benchmark queries over `graph`.
 * Throws on invalid arguments (non-integer / out-of-range count, seed or
 * closurePerMille) and if too few path-valid candidates can be generated.
 */
export function generateQueries(options: GenerateQueriesOptions): readonly BenchQuery[] {
  const { graph, count, seed, closurePerMille } = options;
  if (!Number.isSafeInteger(count) || count <= 0) {
    throw new Error(`generateQueries: count must be a positive integer, got: ${count}`);
  }
  if (!Number.isSafeInteger(seed) || seed < 0) {
    throw new Error(`generateQueries: seed must be a non-negative safe integer, got: ${seed}`);
  }
  if (!Number.isSafeInteger(closurePerMille) || closurePerMille < 0 || closurePerMille > 1000) {
    throw new Error(
      `generateQueries: closurePerMille must be an integer in [0, 1000], got: ${closurePerMille}`
    );
  }

  const closureTarget = Math.round((graph.edgeCount * closurePerMille) / 1000);
  const staticOverlay = emptyOverlay();
  const pairGen = lcg(seed >>> 0);

  const queries: BenchQuery[] = [];
  let accepted = 0;
  let candidates = 0;
  const maxCandidates = count * MAX_TOTAL_CANDIDATES_FACTOR;

  while (accepted < count) {
    if (candidates >= maxCandidates) {
      throw new Error(
        `generateQueries: only ${accepted}/${count} path-valid candidates after ${candidates} draws - ` +
          "the graph or closure rate is too hostile for this workload"
      );
    }
    candidates++;

    let source = Math.floor(pairGen() * graph.nodeCount);
    let target = Math.floor(pairGen() * graph.nodeCount);
    if (source === target) {
      // Deterministic re-draw of the target only.
      target = Math.floor(pairGen() * graph.nodeCount);
      if (source === target) continue;
    }
    if (source < 0 || source >= graph.nodeCount || target < 0 || target >= graph.nodeCount) {
      continue;
    }

    const overlay = buildQueryOverlay(graph, accepted, seed, closureTarget);
    // Pre-validate against the real engine so both timed modes cover the
    // identical query set (no silent sample mix later).
    if (dijkstra(graph, source, target, staticOverlay) === null) continue;
    if (dijkstra(graph, source, target, overlay) === null) continue;

    queries.push({ index: accepted, source, target, overlay, closureCount: closureTarget });
    accepted++;
  }

  return queries;
}
