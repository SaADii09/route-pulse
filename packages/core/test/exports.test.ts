// Cross-service export contract: another service imports these exact names
// and shapes from the package index (packages/core/src/index.ts). This test
// fails to COMPILE if a name or shape drifts, and asserts the runtime
// behaviour of the value exports.
import { describe, it, expect } from "bun:test";
import {
  type Closure,
  type EdgeCost,
  emptyOverlay,
  overlayFromClosures,
  vrp,
  bundledGraph,
  type VrpResult,
} from "../src";

describe("Task 4: public export contract (consumed by another service)", () => {
  it("exports emptyOverlay with the agreed EdgeCost shape", () => {
    const ov: EdgeCost = emptyOverlay();
    expect(ov.perMille(0)).toEqual(1000);
    expect(ov.blocked(0)).toEqual(false);
    expect(ov.size).toEqual(0);
  });

  it("exports a Closure type and overlayFromClosures with the agreed mapping", () => {
    const closures: Closure[] = [{ edge: 7, reason: "protest", perMille: 250 }];
    const ov: EdgeCost = overlayFromClosures(closures);
    expect(ov.perMille(7)).toEqual(250);
    expect(ov.blocked(7)).toEqual(true);
    expect(ov.perMille(8)).toEqual(1000);
    expect(ov.blocked(8)).toEqual(false);
    expect(ov.size).toEqual(1);
  });

  it("exports vrp returning the agreed { order, legs, totalCostMs } shape", () => {
    const g = bundledGraph(20261205);
    const result: VrpResult = vrp(g, 0, [5, 17]);
    expect(result.order[0]).toEqual(0);
    expect(result.legs.length).toEqual(result.order.length - 1);
    let sum = 0;
    for (const leg of result.legs) sum += leg;
    expect(sum).toEqual(result.totalCostMs);
  });
});
