// bench.test.ts — runBenchmark determinism + documented result shape.
//
// Timing a real machine is inherently non-deterministic, so the harness
// takes an injectable monotonic clock. With a fixed synthetic clock the
// whole pipeline (query generation, overlays, sampling, statistics) is a
// pure function of the config — that is what "deterministic for a fixed
// seed" pins here. Live runs use performance.now() (see bench.ts).
//
// The synthetic clock below returns FRACTIONAL milliseconds
// (0.01 * n^2 with n the call index). That is deliberate: it is how the
// harness pins that per-query samples keep their full performance.now()
// resolution and are never quantised to whole milliseconds on their way
// into the statistics.
import { describe, expect, test } from "bun:test";
import { runBenchmark, type BenchmarkResults } from "../src/bench";
import { MS_DECIMALS } from "../src/percentile";

// Deterministic synthetic clock: call n returns 0.01 * n^2 ms. Each timed
// sample reads the clock twice (t0 before the query at call 2i, t1 after at
// call 2i+1), so static sample i measures 0.01 * ((2i+1)^2 - (2i)^2)
// = 0.04*i + 0.01 ms — strictly increasing, varied, fractional, and fully
// reproducible. The dynamic pass re-runs after the static pass, so its
// samples start at call 80 and run 1.61 + 0.04*i ms.
function makeFakeClock(): () => number {
  let calls = 0;
  return () => {
    const n = calls++;
    return 0.01 * n * n;
  };
}

const BASE = { queries: 40, seed: 20261205, closurePerMille: 20 } as const;

function withoutTimestamp(r: BenchmarkResults): unknown {
  const { generated_at: _timestamp, ...rest } = r;
  return rest;
}

describe("runBenchmark", () => {
  test("is deterministic for a fixed seed with a fixed clock", () => {
    const a = runBenchmark({ ...BASE, clock: makeFakeClock() });
    const b = runBenchmark({ ...BASE, clock: makeFakeClock() });
    // generated_at is a real wall-clock read and may differ; every measured
    // number must not.
    expect(withoutTimestamp(a)).toEqual(withoutTimestamp(b));
  });

  test("returns the documented BenchmarkResults shape", () => {
    const r = runBenchmark({ ...BASE, clock: makeFakeClock() });
    expect(Object.keys(r).sort()).toEqual([
      "delta_ms",
      "dynamic_ms",
      "environment",
      "generated_at",
      "graph",
      "query_count",
      "reference_ranges",
      "schema_version",
      "static_ms",
    ]);
    expect(typeof r.schema_version).toBe("string");
    expect(typeof r.generated_at).toBe("string");
    expect(Number.isNaN(Date.parse(r.generated_at))).toBe(false);
    expect(r.graph.nodes).toBeGreaterThan(0);
    expect(r.graph.edges).toBeGreaterThanOrEqual(3 * r.graph.nodes);
    expect(r.query_count).toBe(40);
    for (const value of Object.values(r.environment)) {
      expect(typeof value).toBe("string");
      expect((value as string).length).toBeGreaterThan(0);
    }
    for (const block of [r.static_ms, r.dynamic_ms]) {
      expect(Object.keys(block).sort()).toEqual(["max", "mean", "min", "p50", "p95", "p99"]);
      for (const key of ["p50", "p95", "p99", "mean", "min", "max"] as const) {
        expect(typeof block[key]).toBe("number");
        expect(Number.isFinite(block[key])).toBe(true);
        expect(block[key]).toBeGreaterThan(0);
        // Reported precision is 3 decimal places - never whole-millisecond
        // integers, never extra float noise either.
        expect(block[key]).toBe(Math.round(block[key] * 10 ** MS_DECIMALS) / 10 ** MS_DECIMALS);
      }
    }
    expect(Object.keys(r.delta_ms).sort()).toEqual(["p50", "p95", "p99"]);
    expect(r.reference_ranges).toEqual({ osrm_ms: [1, 5], valhalla_ms: [20, 80] });
  });

  test("keeps sub-millisecond fractional precision (no whole-ms quantisation)", () => {
    const r = runBenchmark({ ...BASE, clock: makeFakeClock() });
    for (const block of [r.static_ms, r.dynamic_ms]) {
      for (const key of ["p50", "p95", "p99", "min", "max", "mean"] as const) {
        // The engine is sub-millisecond on this graph: if any of these ever
        // came back as integer "1", the harness had flattened the samples.
        expect(Number.isInteger(block[key])).toBe(false);
      }
    }
    // The exact figures the fractional synthetic clock produces, pinned.
    expect(r.static_ms).toEqual({ p50: 0.77, p95: 1.49, p99: 1.57, mean: 0.79, min: 0.01, max: 1.57 });
    expect(r.dynamic_ms).toEqual({ p50: 2.37, p95: 3.09, p99: 3.17, mean: 2.39, min: 1.61, max: 3.17 });
    // Dynamic is measured over the same queries with the closures applied:
    // the delta is a real, visible number, not a rounded-away 0.
    expect(r.delta_ms).toEqual({ p50: 1.6, p95: 1.6, p99: 1.6 });
  });

  test("delta_ms equals dynamic minus static per percentile", () => {
    const r = runBenchmark({ ...BASE, clock: makeFakeClock() });
    for (const k of ["p50", "p95", "p99"] as const) {
      // Both operands are already rounded to 3 decimals, so the reported
      // delta is that difference re-rounded (0.392 - 0.288 is
      // 0.10400000000000001 in binary floating point).
      const exact = r.dynamic_ms[k] - r.static_ms[k];
      expect(Math.abs(r.delta_ms[k] - exact)).toBeLessThan(1e-9);
    }
  });

  test("percentiles are monotone and inside [min, max]", () => {
    const r = runBenchmark({ ...BASE, clock: makeFakeClock() });
    for (const block of [r.static_ms, r.dynamic_ms]) {
      expect(block.p50 <= block.p95).toBe(true);
      expect(block.p95 <= block.p99).toBe(true);
      expect(block.min <= block.p50).toBe(true);
      expect(block.p99 <= block.max).toBe(true);
    }
  });

  test("rejects invalid configuration", () => {
    expect(() => runBenchmark({ ...BASE, queries: 0, clock: makeFakeClock() })).toThrow();
    expect(() => runBenchmark({ ...BASE, queries: 12.5, clock: makeFakeClock() })).toThrow();
    expect(() => runBenchmark({ ...BASE, seed: -1, clock: makeFakeClock() })).toThrow();
    expect(() => runBenchmark({ ...BASE, closurePerMille: -1, clock: makeFakeClock() })).toThrow();
    expect(() => runBenchmark({ ...BASE, closurePerMille: 1001, clock: makeFakeClock() })).toThrow();
  });
});
