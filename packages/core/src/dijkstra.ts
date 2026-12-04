// dijkstra.ts — Dijkstra, A*, and Bidirectional Dijkstra
// Pure integer arithmetic, no floating-point on cost paths.
// Tie-breaking for equal costs: always prefer the lower node id.
// This is what makes Dijkstra / A* / Bidirectional Dijkstra return
// identical durationMs in tests.

import { RoadGraph } from "./graph";
import { MinHeap } from "./heap";
import { lowerBoundMs, costWithPerMille } from "./costs";

// === RouteResult interface ===
export interface RouteResult {
  readonly source: number;
  readonly target: number;
  readonly distanceMm: number;
  readonly durationMs: number;
  readonly path: readonly number[];
  readonly algorithm: "dijkstra" | "astar" | "bidirectional";
}

// === Core Dijkstra implementation ===
// Internal Dijkstra step that uses outEdgeStart/outEdgeEnd for efficient iteration

function dijkstraCore(
  g: RoadGraph,
  source: number,
  target: number,
  overlay?: Readonly<{
    perMille: (edgeId: number) => number;
    blocked: (edgeId: number) => boolean;
    size: number;
  }>
): RouteResult | null {
  // Handle source === target case
  if (source === target) {
    return {
      source,
      target,
      distanceMm: 0,
      durationMs: 0,
      path: [source],
      algorithm: "dijkstra",
    };
  }

  // Validate inputs
  if (source < 0 || source >= g.nodeCount || target < 0 || target >= g.nodeCount) {
    return null;
  }

  // If no overlay provided, use empty overlay (static case)
  const overlayDefault: Readonly<{
    perMille: (edgeId: number) => number;
    blocked: (edgeId: number) => boolean;
    size: number;
  }> = {
    perMille: (edgeId: number): number => 1000,
    blocked: (edgeId: number): boolean => false,
    size: 0,
  };

  const ow = overlay || overlayDefault;

  // Initialize Dijkstra data structures
  const dist: number[] = new Array(g.nodeCount).fill(Infinity);
  const prev: (number | null)[] = new Array(g.nodeCount).fill(null);
  const settled: boolean[] = new Array(g.nodeCount).fill(false);

  dist[source] = 0;

  // Priority queue: (distance, node_id) — tie-break by lower node id
  const pq = new MinHeap<number>();
  pq.push(0, source);

  while (pq.size > 0) {
    const { key: d, value: u } = pq.pop()!;

    // Skip if we've already found a better path to u
    if (settled[u]) continue;
    settled[u] = true;

    // Early exit: if we've settled the target, we can stop
    if (u === target) break;

    // Iterate outgoing edges from u using CSR outEdgeStart/outEdgeEnd
    // Edges from u are at indices [outEdgeStart[u], outEdgeEnd[u]) in the
    // finalEdgeFrom/finalEdgeTo/finalEdgeWeight arrays.
    // Access them via g.edgeFrom/g.edgeTo/g.edgeWeightMs which are the full arrays,
    // and the range tells us which ones belong to node u.
    const edgeStart = g.outEdgeStart[u];
    const edgeEnd = g.outEdgeEnd[u];

    for (let ei = edgeStart; ei < edgeEnd; ei++) {
      const v = g.edgeTo[ei];
      const baseWeight = g.edgeWeightMs[ei];

      // Apply overlay if present
      let effectiveWeight: number;
      if (ow.blocked(ei)) {
        // Blocked edge: cannot traverse
        continue;
      }
      const perMille = ow.perMille(ei);
      // Cost = baseWeight * perMille / 1000 using integer arithmetic
      effectiveWeight = costWithPerMille(baseWeight, perMille);

      // Relaxation step
      const newDist = dist[u] + effectiveWeight;
      if (newDist < dist[v]) {
        // Tie-break: if newDist === dist[v], prefer lower node id predecessor
        // We only update when newDist < dist[v], so the tie-break is handled
        // by the heap's natural ordering (lower node id first) and the
        // following equal-cost check:
        dist[v] = newDist;
        prev[v] = u;
        pq.push(newDist, v);
      } else if (newDist === dist[v]) {
        // Tie-break: prefer the path through the lower node id predecessor
        const currentPred = prev[v];
        if (currentPred !== null && u < currentPred) {
          prev[v] = u;
        }
      }
    }
  }

  // If target is not reachable
  if (settled[target] === false && dist[target] === Infinity) {
    return null;
  }

  // Reconstruct path from source to target
  const path: number[] = [];
  let current: number | null = target;
  while (current !== null) {
    path.unshift(current);
    current = prev[current];
  }

  // Calculate distance in mm along the path (sum of Euclidean distances between consecutive nodes)
  let distanceMm = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const dx = g.x[path[i + 1]] - g.x[path[i]];
    const dy = g.y[path[i + 1]] - g.y[path[i]];
    distanceMm += Math.sqrt(dx * dx + dy * dy);
  }
  distanceMm = Math.round(distanceMm);

  return {
    source,
    target,
    distanceMm: distanceMm === Infinity ? 0 : distanceMm,
    durationMs: dist[target],
    path,
    algorithm: "dijkstra",
  };
}

// ==============================
// dijkstra: single-source single-target Dijkstra
// ==============================
export function dijkstra(g: RoadGraph, source: number, target: number): RouteResult | null {
  return dijkstraCore(g, source, target);
}

// ==============================
// astar: A* search using lowerBoundMs as the heuristic
// ==============================
export function astar(g: RoadGraph, source: number, target: number): RouteResult | null {
  // A* = Dijkstra with heuristic priority = lowerBoundMs(g, source, target)
  // The heuristic must be admissible (never overestimates true cost)
  // lowerBoundMs uses straight-line distance at conservative speed, so it's admissible

  if (source === target) {
    return {
      source,
      target,
      distanceMm: 0,
      durationMs: 0,
      path: [source],
      algorithm: "astar",
    };
  }

  // Validate inputs
  if (source < 0 || source >= g.nodeCount || target < 0 || target >= g.nodeCount) {
    return null;
  }

  // Use Dijkstra-like search with heuristic
  const dist: number[] = new Array(g.nodeCount).fill(Infinity);
  const prev: (number | null)[] = new Array(g.nodeCount).fill(null);
  const settled: boolean[] = new Array(g.nodeCount).fill(false);

  const heuristic = lowerBoundMs(g, source, target);

  // Priority queue: (distance + heuristic, node_id) with tie-break by lower node id
  const pq = new MinHeap<number>();
  dist[source] = 0;
  // Initial f-score = g-score + heuristic = 0 + heuristic
  pq.push(heuristic, source);

  while (pq.size > 0) {
    const { key: f, value: u } = pq.pop()!;

    if (settled[u]) continue;
    settled[u] = true;

    if (u === target) break;

    // Iterate outgoing edges from u using CSR
    const edgeStart = g.outEdgeStart[u];
    const edgeEnd = g.outEdgeEnd[u];

    for (let ei = edgeStart; ei < edgeEnd; ei++) {
      const v = g.edgeTo[ei];
      const baseWeight = g.edgeWeightMs[ei];

      // A* edge cost = base weight
      const newDist = dist[u] + baseWeight;

      if (settled[v]) continue;
      if (newDist < dist[v]) {
        dist[v] = newDist;
        prev[v] = u;
        // A* f-score = g-score + heuristic
        const h = lowerBoundMs(g, v, target);
        pq.push(newDist + h, v);
      } else if (newDist === dist[v]) {
        // Tie-break: prefer lower node id predecessor
        const currentPred = prev[v];
        if (currentPred !== null && u < currentPred) {
          prev[v] = u;
        }
      }
    }
  }

  // Reconstruct path
  if (settled[target] === false && dist[target] === Infinity) {
    return null;
  }

  const path: number[] = [];
  let current: number | null = target;
  while (current !== null) {
    path.unshift(current);
    current = prev[current];
  }

  // Calculate distance_mm along path
  let distanceMm = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const dx = g.x[path[i + 1]] - g.x[path[i]];
    const dy = g.y[path[i + 1]] - g.y[path[i]];
    distanceMm += Math.sqrt(dx * dx + dy * dy);
  }
  distanceMm = Math.round(distanceMm);

  return {
    source,
    target,
    distanceMm: distanceMm === Infinity ? 0 : distanceMm,
    durationMs: dist[target],
    path,
    algorithm: "astar",
  };
}

// ==============================
// bidirectionalDijkstra: two-heap Dijkstra meeting in the middle
// ==============================
export function bidirectionalDijkstra(
  g: RoadGraph,
  source: number,
  target: number
): RouteResult | null {
  // Bidirectional Dijkstra: run Dijkstra forward from source and backward from target
  // Stop when a node is settled by both searches
  // Tie-break by lower node id when costs are equal

  if (source === target) {
    return {
      source,
      target,
      distanceMm: 0,
      durationMs: 0,
      path: [source],
      algorithm: "bidirectional",
    };
  }

  // Validate inputs
  if (source < 0 || source >= g.nodeCount || target < 0 || target >= g.nodeCount) {
    return null;
  }

  // Forward search from source
  const forwardDist: number[] = new Array(g.nodeCount).fill(Infinity);
  const forwardPrev: (number | null)[] = new Array(g.nodeCount).fill(null);
  const forwardSettled: boolean[] = new Array(g.nodeCount).fill(false);

  // Backward search from target
  const backwardDist: number[] = new Array(g.nodeCount).fill(Infinity);
  const backwardPrev: (number | null)[] = new Array(g.nodeCount).fill(null);
  const backwardSettled: boolean[] = new Array(g.nodeCount).fill(false);

  // Forward initialization
  const forwardPq = new MinHeap<number>();
  forwardDist[source] = 0;
  forwardPq.push(0, source);

  // Forward phase
  while (forwardPq.size > 0) {
    const { key: d, value: u } = forwardPq.pop()!;

    if (forwardSettled[u]) continue;
    forwardSettled[u] = true;

    // Forward expansion: outgoing edges from u
    const edgeStart = g.outEdgeStart[u];
    const edgeEnd = g.outEdgeEnd[u];

    for (let ei = edgeStart; ei < edgeEnd; ei++) {
      const v = g.edgeTo[ei];
      const weight = g.edgeWeightMs[ei];

      if (forwardSettled[v]) continue;

      const newDist = forwardDist[u] + weight;
      if (newDist < forwardDist[v]) {
        forwardDist[v] = newDist;
        forwardPrev[v] = u;
        forwardPq.push(newDist, v);
      } else if (newDist === forwardDist[v]) {
        // Tie-break: prefer lower node id predecessor
        const currentPred = forwardPrev[v];
        if (currentPred !== null && u < currentPred) {
          forwardPrev[v] = u;
        }
      }
    }
  }

  // Backward initialization
  const backwardPq = new MinHeap<number>();
  backwardDist[target] = 0;
  backwardPq.push(0, target);

  // Backward phase: incoming edges to u (edges where edgeTo[ei] === u)
  // In the reverse direction, we traverse edges from target's perspective
  while (backwardPq.size > 0) {
    const { key: d, value: u } = backwardPq.pop()!;

    if (backwardSettled[u]) continue;
    backwardSettled[u] = true;

    // Backward expansion: incoming edges to u using inEdgeStart/inEdgeEnd CSR
    for (let ei = g.inEdgeStart[u]; ei < g.inEdgeEnd[u]; ei++) {
      const v = g.edgeFrom[ei]; // source of the edge (target in reverse)
      const weight = g.edgeWeightMs[ei];

      if (backwardSettled[v]) continue;

      const newDist = backwardDist[u] + weight;
      if (newDist < backwardDist[v]) {
        backwardDist[v] = newDist;
        backwardPrev[v] = u;
        backwardPq.push(newDist, v);
      } else if (newDist === backwardDist[v]) {
        // Tie-break: prefer lower node id predecessor
        const currentPred = backwardPrev[v];
        if (currentPred !== null && u < currentPred) {
          backwardPrev[v] = u;
        }
      }
    }
  }

  // Find the meeting point: a node u where both forwardSettled[u] && backwardSettled[u]
  // Choose the one with minimum forwardDist[u] + backwardDist[u]
  let meetingNode = -1;
  let meetingDist = Infinity;

  for (let v = 0; v < g.nodeCount; v++) {
    if (forwardSettled[v] && backwardSettled[v]) {
      const totalDist = forwardDist[v] + backwardDist[v];
      if (totalDist < meetingDist || (totalDist === meetingDist && v < meetingNode)) {
        meetingDist = totalDist;
        meetingNode = v;
      }
    }
  }

  // If no meeting point found, target is unreachable from source
  if (meetingNode === -1) {
    return null;
  }

  // Reconstruct forward path from source to meetingNode
  const forwardPath: number[] = [];
  let current: number | null = meetingNode;
  while (current !== null) {
    forwardPath.unshift(current);
    current = forwardPrev[current];
  }

  // Reconstruct backward path from meetingNode to target
  const backwardPath: number[] = [];
  current = meetingNode;
  while (current !== null) {
    backwardPath.unshift(current);
    current = backwardPrev[current];
  }

  // Combine: forward path + backward path without duplicating meeting node
  const path: number[] = [...forwardPath, ...backwardPath.slice(1)];

  // Calculate durationMs
  const durationMs = forwardDist[meetingNode] + backwardDist[meetingNode];

  // Calculate distance_mm along path
  let distanceMm = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const dx = g.x[path[i + 1]] - g.x[path[i]];
    const dy = g.y[path[i + 1]] - g.y[path[i]];
    distanceMm += Math.sqrt(dx * dx + dy * dy);
  }
  distanceMm = Math.round(distanceMm);

  return {
    source,
    target,
    distanceMm: distanceMm === Infinity ? 0 : distanceMm,
    durationMs,
    path,
    algorithm: "bidirectional",
  };
}// isochrone: Dijkstra truncated at the budget budgetMs
// Returns the set of nodes reachable within budgetMs, along with statistics.
export function isochrone(
  g: RoadGraph,
  source: number,
  budgetMs: number
): { readonly reachable: readonly number[]; readonly reachFraction: number; readonly maxMs: number; readonly nodesWithinBudget: number } {
  // Run Dijkstra from source to find all reachable nodes and their distances
  const dist: number[] = new Array(g.nodeCount).fill(Infinity);
  const prev: (number | null)[] = new Array(g.nodeCount).fill(null);
  const settled: boolean[] = new Array(g.nodeCount).fill(false);

  dist[source] = 0;
  const pq = new MinHeap<number>();
  pq.push(0, source);

  while (pq.size > 0) {
    const { key: d, value: u } = pq.pop()!;

    if (settled[u]) continue;
    settled[u] = true;

    const edgeStart = g.outEdgeStart[u];
    const edgeEnd = g.outEdgeEnd[u];

    for (let ei = edgeStart; ei < edgeEnd; ei++) {
      const v = g.edgeTo[ei];
      const weight = g.edgeWeightMs[ei];

      if (settled[v]) continue;

      const newDist = dist[u] + weight;
      if (newDist < dist[v]) {
        dist[v] = newDist;
        prev[v] = u;
        pq.push(newDist, v);
      }
    }
  }

  // Collect nodes within budget
  const reachable: number[] = [];
  let maxMs = 0;

  for (let v = 0; v < g.nodeCount; v++) {
    if (settled[v] && dist[v] <= budgetMs) {
      reachable.push(v);
      if (dist[v] > maxMs) maxMs = dist[v];
    }
  }

  const nodesWithinBudget = reachable.length;
  const reachFraction = nodesWithinBudget > 0 ? nodesWithinBudget / g.nodeCount : 0;

  // Ensure source is always included
  if (!reachable.includes(source)) {
    reachable.unshift(source);
  }

  return { reachable, reachFraction, maxMs, nodesWithinBudget };
}
