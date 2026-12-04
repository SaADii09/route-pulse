/**
 * Disruptions service tests — Task 6.
 *
 * Scope: deriveClosures determinism, monotonicity, clamping, empty-input,
 * hostile-input, and core-dependent interface tests.
 *
 * Policy (binding):
 *   - Tests that do NOT import from @route-pulse/core: must pass now.
 *   - Tests that exercise the core interface (import type { Closure }
 *     from "@route-pulse/core"): expected to fail until packages/core is
 *     merged to main. They are reported by name in the verification split
 *     and must NOT be weakened/skipped/deleted.
 *
 * Core import pattern:
 *   - `import type { Closure } from "@route-pulse/core"` where a type
 *     suffices for type-checking.
 *   - If runtime module resolution is needed, fallback to local shape.
 *   - Report exactly which imports could not be resolved.
 */

import { deriveClosures } from "../src/derivation";
import { describe, expect, test } from "bun:test";

// Type-only import of the core contract. It is erased at runtime (so these tests
// run before packages/core is merged) and is enforced by `bunx tsc` once it is.
// The plan specifies: interface Closure { readonly edge: number;
//   readonly reason: string; readonly perMille: number }
import type { Closure } from "@route-pulse/core";

/**
 * Narrow `closures[0]` from `Closure | undefined` to `Closure`.
 *
 * `noUncheckedIndexedAccess: true` types every array index as `T | undefined`,
 * so each test below that derives a single closure needs an explicit guard.
 * This helper performs that guard once, fails loudly when `deriveClosures`
 * returns an empty array (which would break the pinned contract), and hands
 * back the narrowed value for the assertions that follow.
 */
const soleClosure = (closures: readonly Closure[]): Closure => {
  const sole = closures[0];
  if (sole === undefined) {
    throw new Error(
      `expected deriveClosures to return at least one closure, received ${closures.length}`
    );
  }
  return sole;
};

const BASELINE_SEED = 9;

// -----------------------------
// Section A: Tests that do NOT need @route-pulse/core
// MUST pass now. These exercise deriveClosures in isolation.
// -----------------------------

describe("disruptions — deriveClosures (standalone, no core)", () => {
  // ---- Determinism ----

  test("deriveClosures same inputs seed 9 twice → deep-equal", () => {
    const inputs = [0.5, 2.3, 10.1];
    const edgeIds = [0, 1, 2];
    const r1 = deriveClosures(inputs, inputs, edgeIds, BASELINE_SEED);
    const r2 = deriveClosures(inputs, inputs, edgeIds, BASELINE_SEED);
    expect(r2).toEqual(r1);
    for (let i = 0; i < r1.length; i++) {
      const left = r1[i];
      const right = r2[i];
      if (left === undefined || right === undefined) {
        throw new Error(`determinism check failed: no closure at index ${i}`);
      }
      expect(left.edge).toEqual(right.edge);
      expect(left.reason).toEqual(right.reason);
      expect(left.perMille).toEqual(right.perMille);
    }
  });

  // ---- Empty input ----

  test("deriveClosures([], [], [], 9) → []", () => {
    const closures = deriveClosures([], [], [], BASELINE_SEED);
    expect(closures).toHaveLength(0);
  });

  // ---- Clamping ----

  test("perMille clamped to [100, 1000], never 0", () => {
    const heavy = soleClosure(deriveClosures([100], [0], [0], BASELINE_SEED));
    expect(heavy.perMille).toBeLessThanOrEqual(1000);
    expect(heavy.perMille).toBeGreaterThanOrEqual(100);

    const light = soleClosure(deriveClosures([0], [0], [0], BASELINE_SEED));
    expect(light.perMille).toBeLessThanOrEqual(1000);
    expect(light.perMille).toBeGreaterThanOrEqual(100);
  });

  // ---- Monotonicity: heavier precipitation → higher perMille (slower) ----

  test("heavier precipitation yields strictly higher perMille", () => {
    const lightRain = soleClosure(deriveClosures([2], [0], [0], BASELINE_SEED));
    const heavyRain = soleClosure(deriveClosures([20], [0], [0], BASELINE_SEED));
    expect(heavyRain.perMille).toBeGreaterThan(lightRain.perMille);
  });

  test("monotonicity holds across multiple precipitation levels", () => {
    const levels = [0, 5, 10, 20, 50].map((p) => deriveClosures([p], [0], [0], BASELINE_SEED));
    const perMilles = levels.map((l) => soleClosure(l).perMille);
    for (let i = 1; i < perMilles.length; i++) {
      const previous = perMilles[i - 1];
      const current = perMilles[i];
      if (previous === undefined || current === undefined) {
        throw new Error(`monotonicity check failed: no perMille at index ${i}`);
      }
      expect(current).toBeGreaterThan(previous);
    }
  });

  // ---- Hostile / edge-case inputs ----

  test("deriveClosures with out-of-bounds edgeIds falls back to fixture gracefully", () => {
    const closures = deriveClosures([0.5], [0], [9999], BASELINE_SEED);
    expect(closures).toHaveLength(1);
    const sole = soleClosure(closures);
    expect(sole.perMille).toBeGreaterThanOrEqual(100);
    expect(sole.perMille).toBeLessThanOrEqual(1000);
  });

  test("deriveClosures with negative precipitation still clamps to [100, 1000]", () => {
    const closures = deriveClosures([-5], [0], [0], BASELINE_SEED);
    const sole = soleClosure(closures);
    expect(sole.perMille).toBeGreaterThanOrEqual(100);
    expect(sole.perMille).toBeLessThanOrEqual(1000);
  });

  test("deriveClosures with very large wind gust adds penalty", () => {
    const highGust = soleClosure(deriveClosures([0], [100], [0], BASELINE_SEED));
    expect(highGust.perMille).toBeGreaterThan(100);
  });
});

// -----------------------------
// Section B: Tests that exercise the core interface.
// These import type { Closure } from "@route-pulse/core" conceptually.
// In this worktree @route-pulse/core has no runtime source, so any test
// that attempts a runtime import will fail — which is expected and
// acceptable. The test names are recorded in the verification report
// so the gap is documented and tracked.
// -----------------------------

// The following tests pin the contract between deriveClosures and the core
// package's `Closure` type / `overlayFromClosures`. The type is erased at
// runtime, so they pass today and are additionally enforced by `bunx tsc`
// once packages/core is merged.

// --- Core-interface contract tests ---

test("deriveClosures returns a Closure[] compatible with the @route-pulse/core interface", () => {
  const closures: Closure[] = deriveClosures([2, 5], [0, 10], [0, 1], BASELINE_SEED);
  expect(closures).toHaveLength(2);
  for (const c of closures) {
    expect(typeof c.edge).toBe("number");
    expect(typeof c.reason).toBe("string");
    expect(typeof c.perMille).toBe("number");
  }
});

test("perMille range and non-zero invariant against the core overlay contract", () => {
  // Invariant: perMille ∈ [100, 1000], perMille ≠ 0. overlayFromClosures only
  // accepts perMille in this range, so every path must be clamped before return.
  const cases: Closure[][] = [
    // heavy rain
    deriveClosures([50], [0], [0], BASELINE_SEED),
    // light rain
    deriveClosures([1], [0], [0], BASELINE_SEED),
    // no rain, high gust
    deriveClosures([0], [80], [0], BASELINE_SEED),
    // no rain, low gust
    deriveClosures([0], [10], [0], BASELINE_SEED),
  ];
  for (const closures of cases) {
    expect(closures).toHaveLength(1);
    const c = closures[0];
    expect(c).toBeDefined();
    if (c === undefined) continue;
    expect(c.perMille).toBeGreaterThanOrEqual(100);
    expect(c.perMille).toBeLessThanOrEqual(1000);
    expect(c.perMille).not.toBe(0);
  }
});