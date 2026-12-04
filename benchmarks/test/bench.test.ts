// bench.test.ts — runBenchmark determinism + documented result shape.
//
// Timing a real machine is inherently non-deterministic, so the harness
// takes an injectable monotonic clock. With a fixed synthetic clock the
// whole pipeline (query generation, overlays, sampling, statistics) is a
// pure function of the config — that is what "deterministic for a fixed
// seed" pins here. Live runs use performance.now() (see bench.ts).
import { describe, expect, test } from "bun:test";
import { runBenchmark, type BenchmarkResults } from "../src/bench";

// Deterministic synthetic clock: call n returns 0.01 * n^2 ms. Each timed
// sample reads the clock twice (t0 before the query, t1 after), so sample i
// measures 0.01 * ((2i+2)^2 - (2i)^2) = 0.08*i + 0.04 ms — strictly
// increasing, varied, and fully reproducible.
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
      for (const key of ["p50", "p95", "p99", "min", "max"] as const) {
        expect(Number.isInteger(block[key])).toBe(true);
      }
      expect(typeof block.mean).toBe("number");
    }
    expect(Object.keys(r.delta_ms).sort()).toEqual(["p50", "p95", "p99"]);
    expect(r.reference_ranges).toEqual({ osrm_ms: [1, 5], valhalla_ms: [20, 80] });
  });

  test("delta_ms equals dynamic minus static per percentile", () => {
    const r = runBenchmark({ ...BASE, clock: makeFakeClock() });
    expect(r.delta_ms.p50).toBe(r.dynamic_ms.p50 - r.static_ms.p50);
    expect(r.delta_ms.p95).toBe(r.dynamic_ms.p95 - r.static_ms.p95);
    expect(r.delta_ms.p99).toBe(r.dynamic_ms.p99 - r.static_ms.p99);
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
