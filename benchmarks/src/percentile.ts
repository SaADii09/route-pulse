// percentile.ts — nearest-rank percentile over a sorted copy of inputs.
//
// Contract (pinned by the Task 8 plan step):
//   - The input array is NEVER mutated; statistics run over a sorted copy.
//   - Nearest-rank definition: rank = ceil(p / 100 * n) (1-based), clamped to
//     [1, n]; the returned value is sorted[rank - 1]. It is an index-based
//     pick, never an interpolation, so the returned value is always one of the
//     input samples verbatim: integer inputs yield integer outputs and
//     fractional inputs keep their fractional value.
//   - An empty input throws instead of silently returning 0.
//
// Used by bench.ts to reduce per-query latency samples (raw, full-resolution
// `performance.now()` differences) into the p50 / p95 / p99 / mean / min / max
// blocks of results.json.

/**
 * Reported precision for millisecond statistics: 3 decimal places
 * (microsecond resolution).
 *
 * The engine runs sub-millisecond on the bundled graph, so whole-millisecond
 * quantisation is not expressible: it collapsed p50 to 0 and every delta_ms
 * percentile to 0. Percentiles are rounded to this precision here, AFTER the
 * measurement, and the rounding never happens on the samples themselves.
 */
export const MS_DECIMALS = 3;

/**
 * Round `value` to `decimals` places. Throws on a nonsensical `decimals`
 * rather than silently doing the wrong thing.
 */
export function roundTo(value: number, decimals: number): number {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 15) {
    throw new Error(`roundTo: decimals must be an integer in [0, 15], got: ${decimals}`);
  }
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/** Six-number summary of one latency sample set, rounded to `MS_DECIMALS`. */
export interface SampleStats {
  p50: number;
  p95: number;
  p99: number;
  mean: number;
  min: number;
  max: number;
}

/** Nearest-rank pick over an ALREADY-sorted array. Shared by both exports. */
function nearestRankSorted(sorted: readonly number[], p: number): number {
  const n = sorted.length;
  if (n === 0) {
    throw new Error("percentile: empty input (refusing to return a silent 0)");
  }
  const rank = Math.min(Math.max(Math.ceil((p / 100) * n), 1), n);
  const picked = sorted[rank - 1];
  if (picked === undefined) {
    throw new Error(`percentile: rank ${rank} out of range for n=${n}`);
  }
  return picked;
}

function assertValidP(p: number): void {
  if (!Number.isFinite(p) || p <= 0 || p > 100) {
    throw new Error(`percentile: p must be in (0, 100], got: ${p}`);
  }
}

/**
 * Nearest-rank percentile of `values` at `p` (in (0, 100]).
 * Sorts a copy; the caller's array is left untouched. Throws on empty input
 * or an out-of-range `p` — never silently returns 0.
 */
export function percentile(values: readonly number[], p: number): number {
  assertValidP(p);
  const sorted = [...values].sort((a, b) => a - b);
  return nearestRankSorted(sorted, p);
}

/**
 * Full six-number summary of `samples`, sorting once. Throws on empty input.
 * Percentiles follow the nearest-rank rule above; every reported figure is
 * rounded to `MS_DECIMALS` (3) decimal places so a sub-millisecond engine is
 * reported at microsecond resolution instead of being flattened to 0.
 */
export function sampleStats(samples: readonly number[]): SampleStats {
  const n = samples.length;
  if (n === 0) {
    throw new Error("sampleStats: empty input (refusing to return a silent 0)");
  }
  const sorted = [...samples].sort((a, b) => a - b);
  let sum = 0;
  for (const v of samples) sum += v;
  const mean = roundTo(sum / n, MS_DECIMALS);
  const min = sorted[0];
  const max = sorted[n - 1];
  if (min === undefined || max === undefined) {
    throw new Error("sampleStats: sorted bounds missing");
  }
  return {
    p50: roundTo(nearestRankSorted(sorted, 50), MS_DECIMALS),
    p95: roundTo(nearestRankSorted(sorted, 95), MS_DECIMALS),
    p99: roundTo(nearestRankSorted(sorted, 99), MS_DECIMALS),
    mean,
    min: roundTo(min, MS_DECIMALS),
    max: roundTo(max, MS_DECIMALS),
  };
}
