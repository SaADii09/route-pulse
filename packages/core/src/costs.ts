// costs.ts — integer-only cost helpers for the RoutePulse core engine.
//
// Invariants:
//   - All edge weights are integer milliseconds.
//   - All coordinates are integer millimetres.
//   - Path costs are integer sums; no floating point accumulates on any
//     cost path. The only float inputs are geometric (straight-line mm
//     distances), and every heuristic value is floored to an integer
//     before it is returned, so heuristic values are integers too.
//
// Units note: 1 m/s == 1000 mm / 1000 ms == 1 mm/ms, so a speed expressed
// in mm-per-ms is numerically identical to the same speed in m/s.

import type { RoadGraph } from "./graph";

/**
 * Scale an integer millisecond cost by perMille/1000, flooring to an integer.
 * perMille 1000 (no congestion) returns the weight unchanged.
 * Used by the overlay-aware search loops; perMille <= 0 clamps to 1.
 */
export function costWithPerMille(baseWeightMs: number, perMille: number): number {
  if (perMille <= 0) perMille = 1;
  if (perMille >= 1000) return baseWeightMs;
  return Math.floor((baseWeightMs * perMille) / 1000);
}

// Max straight-line speed of a graph, cached per graph instance. A* needs
// this constant once per query, never per node expansion, so it is memoized
// in a WeakMap keyed by the (frozen) RoadGraph object.
const maxSpeedCache = new WeakMap<RoadGraph, number>();

/**
 * Maximum travel speed implied by the graph's own edges, in mm per ms:
 * for each edge, edgeSpeed = lengthMm(from, to) / weightMs; the graph max
 * is the maximum over all edges. Returns 0 for a graph with no edges
 * (no movement is possible, so any lower bound is 0).
 *
 * Since weight >= length / speed by definition, an edge traversed at its
 * own weight costs weight >= lengthMm / maxSpeed; summing along any path
 * and applying the triangle inequality to the mm lengths shows that
 * straightLine(source, target) / maxSpeed is a strict lower bound on the
 * true shortest-path cost. Floored to an integer, it stays admissible.
 */
export function maxSpeedMmPerMs(g: RoadGraph): number {
  const cached = maxSpeedCache.get(g);
  if (cached !== undefined) return cached;

  let maxSpeed = 0;
  for (let e = 0; e < g.edgeCount; e++) {
    const from = g.edgeFrom[e];
    const to = g.edgeTo[e];
    const weightMs = g.edgeWeightMs[e];
    if (from === undefined || to === undefined || weightMs === undefined) continue;
    if (weightMs <= 0) continue;
    const fx = g.x[from];
    const fy = g.y[from];
    const tx = g.x[to];
    const ty = g.y[to];
    if (fx === undefined || fy === undefined || tx === undefined || ty === undefined) continue;
    const dx = tx - fx;
    const dy = ty - fy;
    const lengthMm = Math.sqrt(dx * dx + dy * dy);
    const edgeSpeed = lengthMm / weightMs;
    if (edgeSpeed > maxSpeed) maxSpeed = edgeSpeed;
  }

  maxSpeedCache.set(g, maxSpeed);
  return maxSpeed;
}

/**
 * Admissible integer lower bound (in ms) on the cost of any path from
 * source to target: floor(straightLineMm(source, target) / maxSpeedMmPerMs),
 * clamped to >= 0. Computed with a single floored division — the returned
 * value is always an integer, never a float.
 *
 * Admissible: never overestimates the true shortest-path cost (see
 * maxSpeedMmPerMs). Consistent: h(u) <= w(u,v) + h(v) holds exactly for
 * integer h values because the straight-line mm distance satisfies the
 * triangle inequality and each edge weight is >= its own length / maxSpeed.
 */
export function lowerBoundMs(g: RoadGraph, source: number, target: number): number {
  if (source === target) return 0;
  if (source < 0 || source >= g.nodeCount || target < 0 || target >= g.nodeCount) return 0;

  const maxSpeed = maxSpeedMmPerMs(g);
  if (maxSpeed <= 0) return 0;

  const sx = g.x[source];
  const sy = g.y[source];
  const tx = g.x[target];
  const ty = g.y[target];
  if (sx === undefined || sy === undefined || tx === undefined || ty === undefined) return 0;

  const dx = tx - sx;
  const dy = ty - sy;
  const distMm = Math.sqrt(dx * dx + dy * dy);
  const bound = Math.floor(distMm / maxSpeed);
  return bound > 0 ? bound : 0;
}
