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

// ---------------------------------------------------------------------------
// Task 4b: multi-vehicle vrp(g, depot, targets, vehicles?, capacity?)
//
// Demand model: every target carries demand 1, so a route's demand is
// simply its number of targets and `capacity` caps how many targets one
// vehicle may serve. A call is feasible only when
// distinctTargets <= vehicles * capacity; each multi-vehicle test asserts
// that precondition explicitly before calling.
//
// Route layout in `order`: per-vehicle routes are concatenated so that
// consecutive routes share the depot node. Every route starts at the depot
// and returns to it, so `order` holds exactly `vehicles` route starts plus
// one final shared return (the depot appears vehicles + 1 times), and every
// leg — including each route's return leg — is a real shortest path.
// ---------------------------------------------------------------------------

/** Split a flat shared-depot order into its per-vehicle closed routes. */
function splitRoutes(order: readonly number[], depot: number): number[][] {
  const routes: number[][] = [];
  let current: number[] = [];
  for (const node of order) {
    if (current.length === 0) {
      current.push(node); // route start (the depot)
    } else if (node === depot) {
      current.push(node); // route end == next route start (shared depot)
      routes.push(current);
      current = [node];
    } else {
      current.push(node);
    }
  }
  if (current.length > 1) routes.push(current);
  return routes;
}

describe("Task 4b: vrp multi-vehicle", () => {
  it("3-arg calls keep the exact legacy single-vehicle result (backward compat)", () => {
    const g = bundledGraph(20261205);
    // Values captured from the pre-change implementation; a mismatch here
    // means the multi-vehicle refactor altered the single-vehicle path.
    expect(vrp(g, 0, [5, 17, 200, 900, 1200])).toEqual({
      order: [0, 5, 17, 200, 900, 1200, 0],
      legs: [4936, 12143, 10598, 17096, 22135, 38632],
      totalCostMs: 105540,
    });
    expect(vrp(g, 0, [3, 44, 765])).toEqual({
      order: [0, 44, 3, 765, 0],
      legs: [927, 9726, 23690, 40648],
      totalCostMs: 74991,
    });
    expect(vrp(g, 0, [12, 345, 678, 910])).toEqual({
      order: [0, 12, 678, 910, 345, 0],
      legs: [11984, 17833, 15300, 27320, 51705],
      totalCostMs: 124142,
    });
  });

  it("vrp(g, depot, targets, 1) is identical to the 3-arg call", () => {
    const g = bundledGraph(20261205);
    for (const targets of [[5, 17, 200, 900, 1200], [3, 44, 765], [12, 345, 678, 910]]) {
      expect(vrp(g, 0, targets, 1)).toEqual(vrp(g, 0, targets));
    }
    // Hand-computed case on the small graph, one vehicle: 2-opt optimum.
    expect(vrp(vrpGraph(), 0, [1, 2, 3], 1)).toEqual({
      order: [0, 1, 3, 2, 0],
      legs: [100, 100, 100, 100],
      totalCostMs: 400,
    });
  });

  it("vrp(g, depot, targets, 3, 10) emits one closed route per vehicle", () => {
    const g = bundledGraph(20261205);
    const depot = 0;
    const vehicles = 3;
    const capacity = 10;
    const targets = [5, 17, 200, 900, 1200, 44];
    // Demand-1 precondition: 6 targets fit 3 vehicles x capacity 10.
    expect(targets.length).toBeLessThanOrEqual(vehicles * capacity);

    const result = vrp(g, depot, targets, vehicles, capacity);

    expect(Number.isSafeInteger(result.totalCostMs)).toBe(true);
    expect(result.order[0]).toEqual(depot);
    expect(result.order[result.order.length - 1]).toEqual(depot);

    const routes = splitRoutes(result.order, depot);
    expect(routes.length).toEqual(vehicles); // one route per vehicle
    for (const route of routes) {
      expect(route[0]).toEqual(depot); // each route starts at the depot...
      expect(route[route.length - 1]).toEqual(depot); // ...and returns to it
      expect(route.length).toBeGreaterThanOrEqual(3); // never an empty route
      // Demand model: demand 1 per target, route demand = stop count.
      expect(route.length - 2).toBeLessThanOrEqual(capacity);
    }

    // Every target exactly once across all routes.
    const served = routes.flatMap((r) => r.slice(1, -1));
    expect(served.length).toEqual(targets.length);
    for (const t of targets) {
      expect(served.filter((n) => n === t).length).toEqual(1);
    }

    // legs: one per hop, each the exact integer-ms shortest path, summing
    // exactly to totalCostMs.
    expect(result.legs.length).toEqual(result.order.length - 1);
    let sum = 0;
    for (const leg of result.legs) {
      expect(Number.isSafeInteger(leg)).toBe(true);
      sum += leg;
    }
    expect(sum).toEqual(result.totalCostMs);
    for (let i = 0; i < result.legs.length; i++) {
      const from = result.order[i];
      const to = result.order[i + 1];
      if (from === undefined || to === undefined) continue;
      const leg = dijkstra(g, from, to);
      expect(leg).not.toBeNull();
      expect(result.legs[i]).toEqual(leg?.durationMs);
    }
  });

  it("splits a tiny 3-target / 3-vehicle case into three single-stop tours (hand-computed)", () => {
    const g = vrpGraph();
    // Demand-1 precondition: 3 targets fit 3 vehicles x capacity 1.
    const result = vrp(g, 0, [1, 2, 3], 3, 1);
    // NN seed [1, 2, 3] cut into [1], [2], [3]; each route is 0 -> x -> 0.
    // Route legs: 0->1->0 = 200, 0->2->0 = 200, 0->3->0 = 140+140 = 280.
    expect(result.order).toEqual([0, 1, 0, 2, 0, 3, 0]);
    expect(result.legs).toEqual([100, 100, 100, 100, 140, 140]);
    expect(result.totalCostMs).toEqual(680);
    // 3 route starts (indices 0, 2, 4) plus the final shared return.
    expect(result.order.filter((n) => n === 0).length).toEqual(4);
    expect(splitRoutes(result.order, 0).length).toEqual(3);
  });

  it("more vehicles than targets does not crash and emits no empty route segments", () => {
    const g = bundledGraph(20261205);
    const depot = 0;
    const targets = [5, 17, 200];
    // Demand-1 precondition: 3 targets fit 6 vehicles x capacity 10.
    expect(targets.length).toBeLessThanOrEqual(6 * 10);

    const result = vrp(g, depot, targets, 6, 10);

    expect(result.order[0]).toEqual(depot);
    expect(result.order[result.order.length - 1]).toEqual(depot);
    // No empty route segment is ever emitted: the depot never appears twice
    // in a row, and every split route carries at least one target — so the
    // first route is non-empty and only target-carrying routes exist.
    for (let i = 1; i < result.order.length; i++) {
      const prev = result.order[i - 1];
      const cur = result.order[i];
      expect(!(prev === depot && cur === depot)).toBe(true);
    }
    const routes = splitRoutes(result.order, depot);
    expect(routes.length).toEqual(targets.length); // min(vehicles, targets)
    for (const route of routes) {
      expect(route.length).toBeGreaterThanOrEqual(3);
    }
    const served = routes.flatMap((r) => r.slice(1, -1));
    expect([...served].sort((a, b) => a - b)).toEqual([...targets].sort((a, b) => a - b));

    expect(result.legs.length).toEqual(result.order.length - 1);
    let sum = 0;
    for (const leg of result.legs) sum += leg;
    expect(sum).toEqual(result.totalCostMs);
  });

  it("is deterministic for multi-vehicle inputs", () => {
    const g = bundledGraph(20261205);
    const targets = [5, 17, 200, 900, 1200, 44];
    const r1 = vrp(g, 0, targets, 3, 10);
    const r2 = vrp(g, 0, targets, 3, 10);
    expect(r1.order).toEqual(r2.order);
    expect(r1.legs).toEqual(r2.legs);
    expect(r1.totalCostMs).toEqual(r2.totalCostMs);
  });

  it("throws on vehicles of 0, negative, or non-integer", () => {
    const g = vrpGraph();
    expect(() => vrp(g, 0, [1], 0, 5)).toThrow(/vehicles/);
    expect(() => vrp(g, 0, [1], -2)).toThrow(/vehicles/);
    expect(() => vrp(g, 0, [1], 1.5)).toThrow(/vehicles/);
  });

  it("throws on capacity of 0 or negative", () => {
    const g = vrpGraph();
    expect(() => vrp(g, 0, [1], 2, 0)).toThrow(/capacity/);
    expect(() => vrp(g, 0, [1], 2, -1)).toThrow(/capacity/);
    expect(() => vrp(g, 0, [1], 1, 0)).toThrow(/capacity/);
  });

  it("throws when demand-1 targets cannot fit the fleet capacity", () => {
    const g = vrpGraph();
    // 3 targets at demand 1 do not fit 2 vehicles x capacity 1.
    expect(() => vrp(g, 0, [1, 2, 3], 2, 1)).toThrow(/capacity/);
  });
});
