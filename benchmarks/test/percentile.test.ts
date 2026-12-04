// percentile.test.ts — nearest-rank percentile contract (Task 8, Step 1).
//
// Pinned by the plan: nearest-rank on [1..100] gives p50 === 50, p95 === 95,
// p99 === 99; a single-element array returns that element for all three; an
// empty array THROWS (never a silent 0).
import { describe, expect, test } from "bun:test";
import { percentile, sampleStats } from "../src/percentile";

describe("percentile (nearest-rank)", () => {
  test("[1..100] gives p50=50, p95=95, p99=99", () => {
    const values = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(percentile(values, 50)).toBe(50);
    expect(percentile(values, 95)).toBe(95);
    expect(percentile(values, 99)).toBe(99);
  });

  test("single-element array returns that element for all three", () => {
    expect(percentile([42], 50)).toBe(42);
    expect(percentile([42], 95)).toBe(42);
    expect(percentile([42], 99)).toBe(42);
  });

  test("empty array throws (never a silent 0)", () => {
    expect(() => percentile([], 50)).toThrow();
    expect(() => percentile([], 95)).toThrow();
    expect(() => percentile([], 99)).toThrow();
  });

  test("sorts a copy: input order is irrelevant and the input is not mutated", () => {
    const input = [100, 1, 50, 3];
    // sorted [1,3,50,100]: nearest-rank p50 = ceil(0.5*4)=2 -> value 3
    // (nearest-rank never interpolates, so 50.5-style midpoints never appear)
    expect(percentile(input, 50)).toBe(3);
    expect(percentile(input, 95)).toBe(100);
    expect(input).toEqual([100, 1, 50, 3]);
  });

  test("nearest rank on odd-sized input: [1,2,3] p50=2, p95=3, p99=3", () => {
    expect(percentile([1, 2, 3], 50)).toBe(2);
    expect(percentile([1, 2, 3], 95)).toBe(3);
    expect(percentile([1, 2, 3], 99)).toBe(3);
  });

  test("integer inputs yield integer outputs", () => {
    const values = [7, 3, 11, 5, 2, 8];
    expect(Number.isInteger(percentile(values, 50))).toBe(true);
    expect(Number.isInteger(percentile(values, 95))).toBe(true);
    expect(Number.isInteger(percentile(values, 99))).toBe(true);
  });

  test("rejects invalid p", () => {
    expect(() => percentile([1, 2, 3], 0)).toThrow();
    expect(() => percentile([1, 2, 3], 101)).toThrow();
    expect(() => percentile([1, 2, 3], -5)).toThrow();
    expect(() => percentile([1, 2, 3], Number.NaN)).toThrow();
  });
});

describe("sampleStats", () => {
  test("matches percentile + min/max/mean on [1..100]", () => {
    const values = Array.from({ length: 100 }, (_, i) => i + 1);
    const s = sampleStats(values);
    expect(s.p50).toBe(50);
    expect(s.p95).toBe(95);
    expect(s.p99).toBe(99);
    expect(s.min).toBe(1);
    expect(s.max).toBe(100);
    expect(s.mean).toBe(50.5);
  });

  test("empty input throws", () => {
    expect(() => sampleStats([])).toThrow();
  });
});
