// vrp.ts — single-vehicle routing over a RoadGraph.
// Heuristic tour construction: nearest-neighbour seed, then 2-opt
// improvement. Leg costs are real shortest-path travel times in integer
// milliseconds from the graph (one Dijkstra per stop), never Euclidean
// guesses, and never floats. Deterministic: nearest-neighbour ties resolve
// to the lower customer index and 2-opt accepts the first strict
// improvement in scan order.

import type { RoadGraph } from "./graph";
import { dijkstra } from "./dijkstra";

export interface VrpResult {
  /** Closed tour: order[0] === depot, every target exactly once, ends at depot. */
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
    // Exact ms per pair via early-exit Dijkstra — n is small (one vehicle).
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
 * Solve the single-vehicle routing problem: start at depot, visit every
 * target exactly once, return to depot, minimizing total travel time.
 *
 * Throws when targets is empty, when depot or any target is out of range,
 * or when a target is unreachable from the tour (no finite leg exists).
 * If the depot appears in targets it is not visited twice.
 */
export function vrp(
  g: RoadGraph,
  depot: number,
  targets: readonly number[]
): VrpResult {
  if (!Number.isInteger(depot) || depot < 0 || depot >= g.nodeCount) {
    throw new Error(`vrp: depot node id out of range [0, ${g.nodeCount}): ${depot}`);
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

  // --- Nearest-neighbour seed (ties: lower customer index) ---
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

  // --- 2-opt improvement (first strict improvement in scan order) ---
  const route = [...seed];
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

  // --- Materialize the closed tour with integer legs ---
  const order: number[] = [depot];
  const legs: number[] = [];
  let from = 0; // depot row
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

  let totalCostMs = 0;
  for (const leg of legs) totalCostMs += leg;

  return { order, legs, totalCostMs };
}
