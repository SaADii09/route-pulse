// isochrone.ts — time-budget reachability
// Consumes: RoadGraph, MinHeap, optional EdgeCost overlay
// Produces: isochrone(g, source, budgetMs, overlay?) →
//           { reachable, reachFraction, maxMs, nodesWithinBudget }

import type { RoadGraph } from "./graph";
import { MinHeap } from "./heap";
import { costWithPerMille } from "./costs";
import type { EdgeCost } from "./overlays";

export interface IsochroneResult {
  readonly reachable: readonly number[];
  readonly reachFraction: number;
  readonly maxMs: number;
  readonly nodesWithinBudget: number;
}

/**
 * Dijkstra from source truncated at budgetMs. Returns every node whose
 * shortest-path cost from source is <= budgetMs. When an overlay is given,
 * edge costs are scaled/blocked by it exactly as in dijkstra().
 */
export function isochrone(
  g: RoadGraph,
  source: number,
  budgetMs: number,
  overlay?: EdgeCost
): IsochroneResult {
  if (source < 0 || source >= g.nodeCount) {
    return { reachable: [], reachFraction: 0, maxMs: 0, nodesWithinBudget: 0 };
  }

  const nodeCount = g.nodeCount;
  const dist: number[] = new Array(nodeCount).fill(Infinity);
  const settled: boolean[] = new Array(nodeCount).fill(false);

  dist[source] = 0;
  const pq = new MinHeap();
  pq.push(0, source);

  while (pq.size > 0) {
    const top = pq.pop();
    if (top === undefined) break;
    const u = top.value;

    if (settled[u]) continue;
    settled[u] = true;

    const edgeStart = g.outEdgeStart[u];
    const edgeEnd = g.outEdgeEnd[u];
    if (edgeStart === undefined || edgeEnd === undefined) continue;

    for (let ei = edgeStart; ei < edgeEnd; ei++) {
      if (overlay !== undefined && overlay.blocked(ei)) continue;
      const baseWeight = g.edgeWeightMs[ei];
      if (baseWeight === undefined) continue;
      const weight = overlay === undefined ? baseWeight : costWithPerMille(baseWeight, overlay.perMille(ei));

      const v = g.edgeTo[ei];
      if (v === undefined) continue;
      if (settled[v]) continue;

      const du = dist[u];
      if (du === undefined) continue;
      const newDist = du + weight;
      const dv = dist[v];
      if (dv !== undefined && newDist < dv) {
        dist[v] = newDist;
        pq.push(newDist, v);
      }
    }
  }

  // Collect nodes within budget, deterministically ascending by node id.
  const reachable: number[] = [];
  let maxMs = 0;
  for (let v = 0; v < nodeCount; v++) {
    const dv = dist[v];
    if (settled[v] && dv !== undefined && dv <= budgetMs) {
      reachable.push(v);
      if (dv > maxMs) maxMs = dv;
    }
  }

  const nodesWithinBudget = reachable.length;
  const reachFraction = nodeCount > 0 ? nodesWithinBudget / nodeCount : 0;

  return { reachable, reachFraction, maxMs, nodesWithinBudget };
}
