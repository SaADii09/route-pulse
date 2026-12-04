import { describe, it, expect } from "bun:test";
import { createGraph, addEdge, finalize, bundledGraph } from "../src";
import { dijkstra } from "../src/dijkstra";
import { vrp } from "../src/vrp";

// Tiny complete-ish directed graph where nearest-neighbour is suboptimal:
//   0<->1: 100, 0<->2: 100, 0<->3: 140, 1<->2: 100, 1<->3: 100, 2<->3: 100
// NN from depot 0 picks 1 (tie -> lower id), then 2, then 3: 100+100+100+140 = 440.
// The tour 0 -> 1 -> 3 -> 2 -> 0 costs 100+100+100+100 = 400 (optimum).
function vrpGraph() {
  const b = createGraph(4, ["depot", "a", "b", "c"]);
  const bidir = (from: number, to: number, w: number): void => {
    addEdge(b, from, to, w);
    addEdge(b, to, from, w);
  };
  bidir(0, 1, 100);
  bidir(0, 2, 100);
  bidir(0, 3, 140);
  bidir(1, 2, 100);
  bidir(1, 3, 100);
  bidir(2, 3, 100);
  return finalize(b);
}

describe("Task 4: vrp", () => {
  it("starts at the depot, visits every target exactly once, and returns to the depot", () => {
    const g = bundledGraph(20261205);
    const depot = 0;
    const targets = [5, 17, 200, 900, 1200];
    const result = vrp(g, depot, targets);

    expect(result.order[0]).toEqual(depot);
    expect(result.order[result.order.length - 1]).toEqual(depot);
    // Every target exactly once in the intermediate stops.
    const middle = result.order.slice(1, result.order.length - 1);
    expect(middle.length).toEqual(new Set(targets).size);
    for (const t of targets) {
      const count = middle.filter((n) => n === t).length;
      expect(count).toEqual(1);
    }
    expect(result.order.length).toEqual(targets.length + 2);
  });

  it("legs has one entry per hop and legs sum to totalCostMs", () => {
    const g = bundledGraph(20261205);
    const targets = [3, 44, 765];
    const result = vrp(g, 0, targets);

    expect(result.legs.length).toEqual(result.order.length - 1);
    let sum = 0;
    for (const leg of result.legs) sum += leg;
    expect(sum).toEqual(result.totalCostMs);
    // Each leg is the exact integer-ms shortest path between its stops.
    for (let i = 0; i < result.legs.length; i++) {
      const from = result.order[i];
      const to = result.order[i + 1];
      if (from === undefined || to === undefined) continue;
      const leg = dijkstra(g, from, to);
      expect(leg).not.toBeNull();
      expect(result.legs[i]).toEqual(leg?.durationMs);
    }
  });

  it("2-opt improves on (or matches) the nearest-neighbour seed", () => {
    const g = vrpGraph();
    const targets = [1, 2, 3];
    const result = vrp(g, 0, targets);
    // Hand-computed optimum for this graph.
    expect(result.order).toEqual([0, 1, 3, 2, 0]);
    expect(result.totalCostMs).toEqual(400);

    // Independent nearest-neighbour seed cost (same tie-breaks as documented):
    // 0 -> 1 (100, tie at 100 resolved to lower id) -> 2 (100) -> 3 (100) -> 0 (140).
    const nnCost = 440;
    expect(result.totalCostMs).toBeLessThanOrEqual(nnCost);
  });

  it("is deterministic across repeated calls", () => {
    const g = bundledGraph(20261205);
    const targets = [12, 345, 678, 910];
    const r1 = vrp(g, 0, targets);
    const r2 = vrp(g, 0, targets);
    expect(r1.order).toEqual(r2.order);
    expect(r1.legs).toEqual(r2.legs);
    expect(r1.totalCostMs).toEqual(r2.totalCostMs);
  });

  it("handles a target list that includes the depot without double-visiting", () => {
    const g = vrpGraph();
    const result = vrp(g, 0, [0, 1, 2, 3]);
    const depotCount = result.order.filter((n) => n === 0).length;
    expect(depotCount).toEqual(2); // start and end only
    expect(result.order.length).toEqual(5);
  });

  it("throws on an empty targets array", () => {
    const g = vrpGraph();
    expect(() => vrp(g, 0, [])).toThrow(/empty/);
  });

  it("throws on an out-of-range depot", () => {
    const g = vrpGraph();
    expect(() => vrp(g, -1, [1])).toThrow(/depot/);
    expect(() => vrp(g, 4, [1])).toThrow(/depot/);
  });

  it("throws on an out-of-range target", () => {
    const g = vrpGraph();
    expect(() => vrp(g, 0, [1, 99])).toThrow(/target/);
    expect(() => vrp(g, 0, [-2])).toThrow(/target/);
  });

  it("throws when a target is unreachable from the depot", () => {
    const b = createGraph(3, ["n0", "n1", "n2"]);
    addEdge(b, 0, 1, 100); // node 2 has no incoming edge at all
    const g = finalize(b);
    expect(() => vrp(g, 0, [1, 2])).toThrow(/no path/);
  });
});
