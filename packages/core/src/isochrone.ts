// isochrone.ts — time-budget reachability
// Consumes: RoadGraph, MinHeap
// Produces: isochrone(g, source, budgetMs) → { reachable, reachFraction, maxMs, nodesWithinBudget }

// Re-export RouteResult type for convenience
export type { RouteResult } from "./dijkstra";

// isochrone: Dijkstra truncated at the budget budgetMs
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