// dijkstra.ts — Dijkstra, A*, and Bidirectional Dijkstra
// Pure integer arithmetic on cost paths; no floating point accumulates into
// any distance label. Tie-breaking for equal keys: the MinHeap prefers the
// lower node id, and meeting-node ties in the bidirectional search prefer
// the lower node id. This keeps all three algorithms deterministic and
// returning identical durationMs.

import type { RoadGraph } from "./graph";
import { MinHeap } from "./heap";
import { lowerBoundMs, maxSpeedMmPerMs, costWithPerMille } from "./costs";
import { emptyOverlay, type EdgeCost } from "./overlays";

// Re-exported so `import { isochrone } from "../src/dijkstra"` keeps working;
// the canonical implementation (with overlay support) lives in isochrone.ts.
export { isochrone } from "./isochrone";

export interface RouteResult {
  readonly source: number;
  readonly target: number;
  readonly distanceMm: number;
  readonly durationMs: number;
  readonly path: readonly number[];
  readonly algorithm: "dijkstra" | "astar" | "bidirectional";
}

/** Mutable out-parameter collecting node-expansion counts for benchmarks. */
export interface SearchStats {
  settledCount: number;
  pushCount: number;
}

/** Expansion counts for the two directed halves of the bidirectional search. */
export interface BidirectionalStats {
  settledForward: number;
  settledBackward: number;
  pushForward: number;
  pushBackward: number;
}

/** Effective traversal weight of main edge id `ei` under the overlay. */
function effectiveWeight(
  g: RoadGraph,
  ei: number,
  overlay: EdgeCost | undefined
): number | null {
  if (overlay !== undefined && overlay.blocked(ei)) return null;
  const base = g.edgeWeightMs[ei];
  if (base === undefined) return null;
  if (overlay === undefined) return base;
  return costWithPerMille(base, overlay.perMille(ei));
}

/** Euclidean mm length of a path, rounded to an integer. */
function pathDistanceMm(g: RoadGraph, path: readonly number[]): number {
  let distanceMm = 0;
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i];
    const b = path[i + 1];
    if (a === undefined || b === undefined) continue;
    const ax = g.x[a];
    const ay = g.y[a];
    const bx = g.x[b];
    const by = g.y[b];
    if (ax === undefined || ay === undefined || bx === undefined || by === undefined) continue;
    const dx = bx - ax;
    const dy = by - ay;
    distanceMm += Math.sqrt(dx * dx + dy * dy);
  }
  return Math.round(distanceMm);
}

function selfResult(
  source: number,
  algorithm: RouteResult["algorithm"]
): RouteResult {
  return {
    source,
    target: source,
    distanceMm: 0,
    durationMs: 0,
    path: [source],
    algorithm,
  };
}

function invalid(g: RoadGraph, source: number, target: number): boolean {
  return (
    source < 0 || source >= g.nodeCount || target < 0 || target >= g.nodeCount
  );
}

// ==============================
// dijkstra: label-setting shortest path, early exit at the target.
// ==============================
export function dijkstra(
  g: RoadGraph,
  source: number,
  target: number,
  overlay?: EdgeCost,
  stats?: SearchStats
): RouteResult | null {
  if (source === target && !invalid(g, source, target)) return selfResult(source, "dijkstra");
  if (invalid(g, source, target)) return null;

  const nodeCount = g.nodeCount;
  const dist: number[] = new Array(nodeCount).fill(Infinity);
  const prev: (number | null)[] = new Array(nodeCount).fill(null);
  const settled: boolean[] = new Array(nodeCount).fill(false);

  dist[source] = 0;
  const pq = new MinHeap();
  pq.push(0, source);
  if (stats !== undefined) stats.pushCount++;

  while (pq.size > 0) {
    const top = pq.pop();
    if (top === undefined) break;
    const u = top.value;

    if (settled[u]) continue;
    settled[u] = true;
    if (stats !== undefined) stats.settledCount++;

    if (u === target) break;

    const edgeStart = g.outEdgeStart[u];
    const edgeEnd = g.outEdgeEnd[u];
    if (edgeStart === undefined || edgeEnd === undefined) continue;

    const du = dist[u];
    if (du === undefined) continue;

    for (let ei = edgeStart; ei < edgeEnd; ei++) {
      const w = effectiveWeight(g, ei, overlay);
      if (w === null) continue;
      const v = g.edgeTo[ei];
      if (v === undefined) continue;

      const newDist = du + w;
      const dv = dist[v];
      if (dv === undefined) continue;

      if (newDist < dv) {
        dist[v] = newDist;
        prev[v] = u;
        pq.push(newDist, v);
        if (stats !== undefined) stats.pushCount++;
      } else if (newDist === dv) {
        // Equal-cost alternative: prefer the lower predecessor id so the
        // reconstructed path is deterministic.
        const currentPred = prev[v];
        if (currentPred !== null && currentPred !== undefined && u < currentPred) {
          prev[v] = u;
        }
      }
    }
  }

  const dt = dist[target];
  if (dt === undefined || dt === Infinity) return null;

  const path: number[] = [];
  let current: number | null = target;
  while (current !== null) {
    path.unshift(current);
    const next: number | null | undefined = prev[current];
    current = next === undefined || next === null ? null : next;
  }

  return {
    source,
    target,
    distanceMm: pathDistanceMm(g, path),
    durationMs: dt,
    path,
    algorithm: "dijkstra",
  };
}

// ==============================
// astar: A* with the admissible, consistent lowerBoundMs heuristic.
// maxSpeedMmPerMs is memoized per graph inside costs.ts, so the heuristic is
// one floored division + sqrt per generated node, never a graph scan.
// Consistency means every node settles at most once and A* expands no more
// nodes than Dijkstra (strictly fewer on most pairs).
// ==============================
export function astar(
  g: RoadGraph,
  source: number,
  target: number,
  overlay?: EdgeCost,
  stats?: SearchStats
): RouteResult | null {
  if (source === target && !invalid(g, source, target)) return selfResult(source, "astar");
  if (invalid(g, source, target)) return null;

  const nodeCount = g.nodeCount;
  const dist: number[] = new Array(nodeCount).fill(Infinity);
  const prev: (number | null)[] = new Array(nodeCount).fill(null);
  const settled: boolean[] = new Array(nodeCount).fill(false);

  // Hoist the graph max speed once per call: the heuristic is
  // floor(straightLineMm(v, target) / maxSpeed), so only the sqrt varies.
  const maxSpeed = maxSpeedMmPerMs(g);

  dist[source] = 0;
  const pq = new MinHeap();
  pq.push(lowerBoundMs(g, source, target), source);
  if (stats !== undefined) stats.pushCount++;

  while (pq.size > 0) {
    const top = pq.pop();
    if (top === undefined) break;
    const u = top.value;

    if (settled[u]) continue;
    settled[u] = true;
    if (stats !== undefined) stats.settledCount++;

    if (u === target) break;

    const edgeStart = g.outEdgeStart[u];
    const edgeEnd = g.outEdgeEnd[u];
    if (edgeStart === undefined || edgeEnd === undefined) continue;

    const du = dist[u];
    if (du === undefined) continue;

    for (let ei = edgeStart; ei < edgeEnd; ei++) {
      const w = effectiveWeight(g, ei, overlay);
      if (w === null) continue;
      const v = g.edgeTo[ei];
      if (v === undefined) continue;
      if (settled[v]) continue; // consistent heuristic: settled labels are final

      const newDist = du + w;
      const dv = dist[v];
      if (dv === undefined) continue;

      if (newDist < dv) {
        dist[v] = newDist;
        prev[v] = u;
        pq.push(newDist + lowerBoundMs(g, v, target), v);
        if (stats !== undefined) stats.pushCount++;
      } else if (newDist === dv) {
        const currentPred = prev[v];
        if (currentPred !== null && currentPred !== undefined && u < currentPred) {
          prev[v] = u;
        }
      }
    }
  }

  const dt = dist[target];
  if (dt === undefined || dt === Infinity) return null;

  const path: number[] = [];
  let current: number | null = target;
  while (current !== null) {
    path.unshift(current);
    const next: number | null | undefined = prev[current];
    current = next === undefined || next === null ? null : next;
  }

  return {
    source,
    target,
    distanceMm: pathDistanceMm(g, path),
    durationMs: dt,
    path,
    algorithm: "astar",
  };
}

// ==============================
// bidirectionalDijkstra: two label-setting searches meeting in the middle.
//
// Standard correct algorithm (provably optimal):
//   - Alternate expanding the side whose heap minimum is smaller (ties: forward).
//   - Maintain bestFound = min over every node v with FINITE labels on both
//     sides of (forwardDist[v] + backwardDist[v]); it is refreshed when a node
//     settles on either side and after every successful relaxation, which is
//     what catches meeting nodes that never settle on either side.
//   - Stop only when topForward + topBackward >= bestFound. At that point
//     bestFound equals the optimal s->t cost: it is always the cost of a real
//     walk (>= optimum), and the crossing node on any optimal path has both
//     labels finite before termination (<= optimum).
//   - Meeting-node ties resolve to the lower node id.
// Backward traversal walks the incoming CSR (inEdgeFrom/inEdgeWeightMs),
// mapping each incoming slot back to its main edge id for overlay lookups.
// ==============================
export function bidirectionalDijkstra(
  g: RoadGraph,
  source: number,
  target: number,
  overlay?: EdgeCost,
  stats?: BidirectionalStats
): RouteResult | null {
  if (source === target && !invalid(g, source, target)) return selfResult(source, "bidirectional");
  if (invalid(g, source, target)) return null;

  const nodeCount = g.nodeCount;
  const fwdDist: number[] = new Array(nodeCount).fill(Infinity);
  const fwdPrev: (number | null)[] = new Array(nodeCount).fill(null);
  const bwdDist: number[] = new Array(nodeCount).fill(Infinity);
  const bwdPrev: (number | null)[] = new Array(nodeCount).fill(null);

  const fwdPq = new MinHeap();
  const bwdPq = new MinHeap();
  const fwdSettled: boolean[] = new Array(nodeCount).fill(false);
  const bwdSettled: boolean[] = new Array(nodeCount).fill(false);
  fwdDist[source] = 0;
  bwdDist[target] = 0;
  fwdPq.push(0, source);
  bwdPq.push(0, target);
  if (stats !== undefined) {
    stats.pushForward++;
    stats.pushBackward++;
  }

  let bestFound = Infinity;
  let meetingNode = -1;

  const updateMeeting = (v: number): void => {
    const fv = fwdDist[v];
    const bv = bwdDist[v];
    if (fv === undefined || bv === undefined) return;
    if (fv === Infinity || bv === Infinity) return;
    const candidate = fv + bv;
    if (candidate < bestFound || (candidate === bestFound && v < meetingNode)) {
      bestFound = candidate;
      meetingNode = v;
    }
  };

  // Lazy deletion: drop heap entries whose node has already settled so that
  // peekKey() reports the true minimum over unsettled labels. The heap
  // orders a node's entries by key, so its head entry is always its current
  // (smallest) label.
  const skipStale = (pq: MinHeap, settledFlags: boolean[]): void => {
    while (pq.size > 0) {
      const head = pq.peek();
      if (head === undefined) return;
      const done = settledFlags[head.value];
      if (done !== true) return;
      pq.pop();
    }
  };

  const settleForward = (): void => {
    while (true) {
      const top = fwdPq.pop();
      if (top === undefined) return;
      const u = top.value;
      if (fwdSettled[u] === true) continue;
      fwdSettled[u] = true;
      if (stats !== undefined) stats.settledForward++;

      const edgeStart = g.outEdgeStart[u];
      const edgeEnd = g.outEdgeEnd[u];
      if (edgeStart === undefined || edgeEnd === undefined) return;
      const du = fwdDist[u];
      if (du === undefined) return;

      for (let ei = edgeStart; ei < edgeEnd; ei++) {
        const w = effectiveWeight(g, ei, overlay);
        if (w === null) continue;
        const v = g.edgeTo[ei];
        if (v === undefined) continue;
        const dv = fwdDist[v];
        if (dv === undefined) continue;

        const newDist = du + w;
        if (newDist < dv) {
          fwdDist[v] = newDist;
          fwdPrev[v] = u;
          fwdPq.push(newDist, v);
          if (stats !== undefined) stats.pushForward++;
          updateMeeting(v);
        } else if (newDist === dv) {
          const currentPred = fwdPrev[v];
          if (currentPred !== null && currentPred !== undefined && u < currentPred) {
            fwdPrev[v] = u;
          }
        }
      }
      // u itself may be a meeting node once its forward label is final.
      updateMeeting(u);
      return;
    }
  };

  const settleBackward = (): void => {
    while (true) {
      const top = bwdPq.pop();
      if (top === undefined) return;
      const u = top.value;
      if (bwdSettled[u] === true) continue;
      bwdSettled[u] = true;
      if (stats !== undefined) stats.settledBackward++;

      const inStart = g.inEdgeStart[u];
      const inEnd = g.inEdgeEnd[u];
      if (inStart === undefined || inEnd === undefined) return;
      const du = bwdDist[u];
      if (du === undefined) return;

      for (let slot = inStart; slot < inEnd; slot++) {
        const mainId = g.inEdgeId[slot];
        if (mainId === undefined) continue;
        const w = effectiveWeight(g, mainId, overlay);
        if (w === null) continue;
        const v = g.inEdgeFrom[slot];
        if (v === undefined) continue;
        const dv = bwdDist[v];
        if (dv === undefined) continue;

        const newDist = du + w;
        if (newDist < dv) {
          bwdDist[v] = newDist;
          bwdPrev[v] = u;
          bwdPq.push(newDist, v);
          if (stats !== undefined) stats.pushBackward++;
          updateMeeting(v);
        } else if (newDist === dv) {
          const currentPred = bwdPrev[v];
          if (currentPred !== null && currentPred !== undefined && u < currentPred) {
            bwdPrev[v] = u;
          }
        }
      }
      updateMeeting(u);
      return;
    }
  };

  while (true) {
    skipStale(fwdPq, fwdSettled);
    skipStale(bwdPq, bwdSettled);
    const topF = fwdPq.peekKey();
    const topB = bwdPq.peekKey();
    // Infinity minima (empty side) also satisfy this, which is correct: if a
    // meeting existed, bestFound would already be finite (see updateMeeting).
    if (topF + topB >= bestFound) break;
    if (topF <= topB) {
      settleForward();
    } else {
      settleBackward();
    }
  }

  if (meetingNode < 0 || bestFound === Infinity) return null;

  // Forward chain: source .. meetingNode (walk fwdPrev backwards from m).
  const forwardPath: number[] = [];
  let cur: number | null = meetingNode;
  while (cur !== null) {
    forwardPath.unshift(cur);
    const next: number | null | undefined = fwdPrev[cur];
    cur = next === undefined || next === null ? null : next;
  }

  // Backward chain: meetingNode .. target (bwdPrev points toward the target).
  const backwardPath: number[] = [];
  cur = meetingNode;
  while (cur !== null) {
    backwardPath.push(cur);
    const next: number | null | undefined = bwdPrev[cur];
    cur = next === undefined || next === null ? null : next;
  }

  const path = [...forwardPath, ...backwardPath.slice(1)];

  const fm = fwdDist[meetingNode];
  const bm = bwdDist[meetingNode];
  const durationMs = (fm === undefined ? 0 : fm) + (bm === undefined ? 0 : bm);

  return {
    source,
    target,
    distanceMm: pathDistanceMm(g, path),
    durationMs,
    path,
    algorithm: "bidirectional",
  };
}
