// vrp.ts — vehicle routing over a RoadGraph: a single closed tour by
// default, or a fleet of `vehicles` routes split by `capacity`. Heuristic
// construction: nearest-neighbour seed, then 2-opt improvement. Leg costs
// are real shortest-path travel times in integer milliseconds from the
// graph (one Dijkstra per stop), never Euclidean guesses, and never floats.
// Deterministic throughout: nearest-neighbour ties resolve to the lower
// customer index, 2-opt accepts the first strict improvement in scan order,
// and the fleet split is pure array arithmetic on that seed (no Map/Set
// iteration order, no Math.random, no Date.now).
//
// Demand model: every target carries demand 1, so a route's demand is the
// number of targets on it and `capacity` caps that count. A call is
// feasible only when the distinct target count is at most
// vehicles * capacity; otherwise vrp throws.

import type { RoadGraph } from "./graph";
import { dijkstra } from "./dijkstra";

export interface VrpResult {
  /**
   * The route(s): order[0] === depot, every target exactly once, and the
   * sequence ends at the depot. With one vehicle this is a single closed
   * tour. With several vehicles the per-vehicle routes are concatenated so
   * that consecutive routes share the depot node: every route starts at the
   * depot and returns to it, so `order` holds `vehicles` route starts plus
   * one final shared return (the depot appears vehicles + 1 times).
   */
  readonly order: readonly number[];
  /** legs[i] is the integer-ms cost of order[i] -> order[i+1]; legs.length === order.length - 1. */
  readonly legs: readonly number[];
  /** Sum of legs, integer milliseconds. */
  readonly totalCostMs: number;
}

/** All-pairs travel-time matrix between depot + targets, in integer ms. */
function costMatrix(
  g: RoadGraph,
  depot: number,
  customers: readonly number[]
): number[][] {
  // Row 0 is the depot; row i+1 is customers[i].
  const stops = [depot, ...customers];
  const n = stops.length;
  const matrix: number[][] = [];
  for (let i = 0; i < n; i++) {
    const from = stops[i];
    if (from === undefined) throw new Error(`vrp: stop ${i} missing`);
    const row = new Array<number>(n).fill(Infinity);
    row[i] = 0;
    // Exact ms per pair via early-exit Dijkstra — n is small.
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      const to = stops[j];
      if (to === undefined) throw new Error(`vrp: stop ${j} missing`);
      const leg = dijkstra(g, from, to);
      const cost = leg === null ? Infinity : leg.durationMs;
      row[j] = cost;
    }
    matrix.push(row);
  }
  return matrix;
}

/** Total closed-tour cost of an ordering over customers (matrix rows 1..n). */
function tourCost(matrix: readonly (readonly number[])[], perm: readonly number[]): number {
  // perm holds customer indices (1-based matrix rows) in visiting order.
  let total = 0;
  let from = 0; // depot row
  for (const c of perm) {
    const leg = matrix[from]?.[c];
    if (leg === undefined) return Infinity;
    total += leg;
    from = c;
  }
  const back = matrix[from]?.[0];
  if (back === undefined) return Infinity;
  return total + back;
}

/**
 * Nearest-neighbour seed over the customer rows, starting at the depot row.
 * Ties resolve to the lower customer row index. Returns customer rows in
 * visiting order.
 */
function nnSeed(matrix: readonly (readonly number[])[], n: number): number[] {
  const seed: number[] = [];
  const visited = new Array<boolean>(n).fill(false);
  let current = 0; // depot row
  for (let step = 0; step < n; step++) {
    let nearest = -1;
    let nearestCost = Infinity;
    for (let c = 1; c <= n; c++) {
      if (visited[c - 1]) continue;
      const cost = matrix[current]?.[c];
      if (cost !== undefined && cost < nearestCost) {
        nearestCost = cost;
        nearest = c;
      }
    }
    if (nearest < 0) break;
    visited[nearest - 1] = true;
    seed.push(nearest);
    current = nearest;
  }
  return seed;
}

/**
 * 2-opt improvement on a closed route (depot -> stops -> depot): accept the
 * first strict improvement in scan order and restart, until no segment
 * reversal helps. Returns a new array; the input is not modified.
 */
function twoOpt(matrix: readonly (readonly number[])[], stops: readonly number[]): number[] {
  const route = [...stops];
  const n = route.length;
  let improved = true;
  while (improved) {
    improved = false;
    for (let i = 0; i < n - 1 && !improved; i++) {
      for (let j = i + 1; j < n; j++) {
        // Reverse the segment route[i..j] and compare full tour costs.
        const candidate = [
          ...route.slice(0, i),
          ...route.slice(i, j + 1).reverse(),
          ...route.slice(j + 1),
        ];
        const before = tourCost(matrix, route);
        const after = tourCost(matrix, candidate);
        if (after < before) {
          route.length = 0;
          route.push(...candidate);
          improved = true;
          break;
        }
      }
    }
  }
  return route;
}

/**
 * Solve the vehicle routing problem: start at the depot, visit every target
 * exactly once across `vehicles` routes (default 1), return to the depot on
 * every route, minimizing total travel time.
 *
 * Demand model: every target has demand 1, so `capacity` (when given) is
 * the maximum number of targets one route may serve. The fleet split cuts
 * the global nearest-neighbour seed into balanced contiguous chunks (each
 * at most `capacity` long) and 2-opt improves each route independently —
 * a deterministic function of the inputs.
 *
 * Throws when targets is empty, when depot or any target is out of range,
 * when a target is unreachable from the tour (no finite leg exists), when
 * vehicles or capacity is not a positive integer, or when the distinct
 * targets cannot fit the fleet at demand 1.
 * If the depot appears in targets it is not visited twice.
 */
export function vrp(
  g: RoadGraph,
  depot: number,
  targets: readonly number[],
  vehicles?: number,
  capacity?: number
): VrpResult {
  if (!Number.isInteger(depot) || depot < 0 || depot >= g.nodeCount) {
    throw new Error(`vrp: depot node id out of range [0, ${g.nodeCount}): ${depot}`);
  }
  if (vehicles !== undefined && (!Number.isInteger(vehicles) || vehicles < 1)) {
    throw new Error(`vrp: vehicles must be a positive integer, got ${vehicles}`);
  }
  if (capacity !== undefined && (!Number.isInteger(capacity) || capacity < 1)) {
    throw new Error(`vrp: capacity must be a positive integer, got ${capacity}`);
  }
  if (targets.length === 0) {
    throw new Error("vrp: targets array is empty");
  }
  for (const t of targets) {
    if (!Number.isInteger(t) || t < 0 || t >= g.nodeCount) {
      throw new Error(`vrp: target node id out of range [0, ${g.nodeCount}): ${t}`);
    }
  }

  // The depot is order[0] already; never visit it twice, and visit each
  // distinct target exactly once even if it was listed more than once.
  const customers = [...new Set<number>(targets)].filter((t) => t !== depot);
  if (customers.length === 0) {
    // Only the depot itself was listed: a degenerate closed tour.
    const self = dijkstra(g, depot, depot);
    const leg = self === null ? 0 : self.durationMs; // 0 for a valid depot
    return { order: [depot, depot], legs: [leg], totalCostMs: leg };
  }

  const matrix = costMatrix(g, depot, customers);
  const n = customers.length;

  // Verify every pair the tour needs is finite, with a clear error.
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= n; j++) {
      if (i === j) continue;
      const c = matrix[i]?.[j];
      if (c === undefined || c === Infinity) {
        const fromNode = i === 0 ? depot : customers[i - 1];
        const toNode = j === 0 ? depot : customers[j - 1];
        throw new Error(`vrp: no path from node ${fromNode} to node ${toNode}`);
      }
    }
  }

  // Demand model: demand 1 per target, so the fleet must fit n targets.
  const fleet = vehicles ?? 1;
  const cap = capacity ?? Infinity;
  if (n > fleet * cap) {
    throw new Error(
      `vrp: capacity too small: ${n} target(s) at demand 1 do not fit ${fleet} vehicle(s) x capacity ${capacity}`
    );
  }

  // --- Nearest-neighbour seed over all customers (ties: lower row index) ---
  const seed = nnSeed(matrix, n);

  // --- Fleet split: cut the seed into `fleet` balanced contiguous chunks.
  // Every chunk is at most ceil(n / fleet) long, and feasibility above
  // gives ceil(n / fleet) <= capacity, so the demand-1 capacity bound holds
  // per route. Pure index arithmetic — deterministic in the inputs,
  // independent of any Map/Set iteration order. Empty chunks (more vehicles
  // than targets) contribute no stops, so no empty route is ever emitted.
  const chunks: number[][] = [];
  const base = Math.floor(n / fleet);
  const rem = n % fleet;
  let cursor = 0;
  for (let k = 0; k < fleet; k++) {
    const size = k < rem ? base + 1 : base;
    if (size > 0) {
      chunks.push(seed.slice(cursor, cursor + size));
      cursor += size;
    }
  }

  // --- 2-opt each route, then materialize the shared-depot concatenation:
  // every route starts at the depot row and returns to it, so consecutive
  // routes share the depot node and every leg stays an exact integer-ms
  // path. With one vehicle this is exactly the legacy single tour.
  const order: number[] = [depot];
  const legs: number[] = [];
  for (const chunk of chunks) {
    const route = twoOpt(matrix, chunk);
    let from = 0; // depot row — each route starts (and returns) at the depot
    for (const c of route) {
      const node = customers[c - 1];
      if (node === undefined) throw new Error(`vrp: customer row ${c} missing`);
      const leg = matrix[from]?.[c];
      if (leg === undefined) throw new Error(`vrp: missing leg cost for row ${c}`);
      order.push(node);
      legs.push(leg);
      from = c;
    }
    const backToDepot = matrix[from]?.[0];
    if (backToDepot === undefined) throw new Error("vrp: missing return leg to depot");
    order.push(depot);
    legs.push(backToDepot);
  }

  let totalCostMs = 0;
  for (const leg of legs) totalCostMs += leg;

  return { order, legs, totalCostMs };
}
