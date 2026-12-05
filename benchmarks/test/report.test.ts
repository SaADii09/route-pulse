// report.test.ts — REPORT.md rendering contract.
//
// The fixture below is a synthetic BenchmarkResults used ONLY to pin the
// report's structure: every number the report prints must come from the
// results object it is handed (or the previous-run object), never from
// thin air. Committed results.json / REPORT.md are produced by real runs.
import { describe, expect, test } from "bun:test";
import type { BenchmarkResults } from "../src/bench";
import { renderReport } from "../src/report";

function fixture(): BenchmarkResults {
  return {
    schema_version: "1",
    generated_at: "2026-12-05T00:00:00.000Z",
    graph: { nodes: 1936, edges: 7744 },
    environment: {
      os: "win32",
      cpu: "Test CPU @ 1.00GHz",
      bun_version: "1.4.5",
      arch: "x64",
    },
    query_count: 1200,
    static_ms: { p50: 1, p95: 2, p99: 3, mean: 1.2, min: 0, max: 5 },
    dynamic_ms: { p50: 2, p95: 3, p99: 4, mean: 2.1, min: 0, max: 7 },
    delta_ms: { p50: 1, p95: 1, p99: 1 },
    reference_ranges: { osrm_ms: [1, 5], valhalla_ms: [20, 80] },
  };
}

describe("renderReport", () => {
  test("prints every measured number from the results object", () => {
    const r = fixture();
    const md = renderReport(r);
    expect(md).toContain("1936");
    expect(md).toContain("7744");
    expect(md).toContain("1200");
    expect(md).toContain("Test CPU @ 1.00GHz");
    expect(md).toContain("win32");
    expect(md).toContain("1.4.5");
    expect(md).toContain("x64");
    // static / dynamic / delta percentiles all appear as printed cells, at
    // the reported 3-decimal precision.
    expect(md).toContain("| 1.000 | 2.000 | 1.000 |"); // p50 row
    expect(md).toContain("| 2.000 | 3.000 | 1.000 |"); // p95 row
    expect(md).toContain("| 3.000 | 4.000 | 1.000 |"); // p99 row
    expect(md).toContain("| 1.200 | 2.100 | 0.900 |"); // mean row
  });

  test("states the measured dynamic-vs-static delta, per percentile and on the mean", () => {
    const md = renderReport(fixture());
    // Per-percentile delta comes from delta_ms; the mean delta and the
    // percentage are computed from static_ms/dynamic_ms means, not invented.
    expect(md).toContain("1.000 ms at p50");
    expect(md).toContain("1.000 ms at p95");
    expect(md).toContain("1.000 ms at p99");
    expect(md).toContain("0.900 ms on the mean");
    expect(md).toContain("+75.0%");
    expect(md).toContain("1.200 ms static vs 2.100 ms dynamic");
  });

  test("covers methodology: timer overhead, full-resolution timing, warm-up, nearest-rank", () => {
    const md = renderReport(fixture());
    expect(md).toContain("performance.now");
    expect(md).toContain("overhead");
    expect(md).toContain("millisecond");
    expect(md).toContain("warm-up");
    expect(md).toContain("nearest-rank");
    expect(md).toContain("in-process");
    expect(md).toContain("emptyOverlay");
    expect(md).toContain("overlayFromClosures");
    // Precision policy is documented and the removed quantisation is named.
    expect(md).toContain("3 decimal places");
    expect(md).toContain("Math.round");
    expect(md).toContain("Precision note");
  });

  test("compares against both published reference ranges", () => {
    const md = renderReport(fixture());
    expect(md).toContain("OSRM");
    expect(md).toContain("Valhalla");
    // static p50 = 1 sits at the OSRM floor (1 is within [1,5]);
    // dynamic p99 = 4 is within OSRM, below Valhalla.
    expect(md).toContain("within");
    expect(md).toContain("20–80");
    expect(md).toContain("1–5");
  });

  test("states plainly when a value is ABOVE a published range", () => {
    const r = fixture();
    const slow: BenchmarkResults = {
      ...r,
      dynamic_ms: { p50: 90, p95: 120, p99: 150, mean: 100, min: 80, max: 200 },
      static_ms: { p50: 85, p95: 110, p99: 140, mean: 95, min: 75, max: 190 },
      delta_ms: { p50: 5, p95: 10, p99: 10 },
    };
    const md = renderReport(slow);
    expect(md).toContain("ABOVE");
    expect(md).toContain("150");
    expect(md).toContain("slower than published");
  });

  test("includes a determinism section only when a previous run is supplied", () => {
    const r = fixture();
    expect(renderReport(r)).toContain("No previous run");
    const withPrev = renderReport(r, {
      ...r,
      generated_at: "2026-12-05T00:01:00.000Z",
      static_ms: { p50: 1, p95: 2, p99: 4, mean: 1.2, min: 0, max: 5 },
    });
    expect(withPrev).toContain("Determinism");
    expect(withPrev).toContain("2026-12-05T00:01:00.000Z");
    expect(withPrev).toContain("differ"); // p99 3 -> 4 differs; stated honestly
  });

  test("reports identical percentiles as identical", () => {
    const r = fixture();
    const md = renderReport(r, r);
    expect(md).toContain("All six reported percentile values are identical");
  });
});
