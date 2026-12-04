// graph.ts — RoadGraph: integer-node, integer-mm, integer-ms road network.
// Invariants (documented, enforced by addEdge):
//   - node ids are Int32-safe: 0 <= id < 2^31
//   - coordinates x, y are Int32Array: -2^31 <= x,y < 2^31
//   - edge weights are positive integers in Int32Array: 0 < weight < 2^31
//   - names array is parallel to nodes: names[nodeId] gives the street name
//   - edgeCount = number of directed edges added
//   - CSR adjacency (outgoing and incoming) is built on finalize() by the loader
//
// All edge weights are integer milliseconds. No floating-point arithmetic
// appears on any cost path. Tie-breaking for equal costs: always prefer the
// lower node id. This is what makes Dijkstra / A* / Bidirectional Dijkstra
// return identical durationMs in tests.

export interface RoadGraph {
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly x: Int32Array;
  readonly y: Int32Array;
  readonly edgeFrom: Int32Array;
  readonly edgeTo: Int32Array;
  readonly edgeWeightMs: Int32Array;
  readonly names: readonly string[];
  // Outgoing CSR: for node v, its outgoing edges live at indices
  // [outEdgeStart[v], outEdgeEnd[v]) of edgeFrom/edgeTo/edgeWeightMs.
  // The edge index in that range IS the main edge id (what edgeId() returns
  // and what overlays are keyed by).
  readonly outEdgeStart: Int32Array;
  readonly outEdgeEnd: Int32Array;
  // Incoming CSR: for node v, its incoming edges live at indices
  // [inEdgeStart[v], inEdgeEnd[v]) of the parallel arrays below. Because the
  // incoming order differs from the main edge order, each incoming slot
  // carries its own source node, weight, and MAIN edge id (for overlay lookups).
  readonly inEdgeStart: Int32Array;
  readonly inEdgeEnd: Int32Array;
  readonly inEdgeFrom: Int32Array;
  readonly inEdgeWeightMs: Int32Array;
  readonly inEdgeId: Int32Array;
  edgeId(from: number, to: number): number;
}

// Internal mutable state used during graph construction.
export interface RoadGraphBuilder {
  nodeCount: number;
  capacity: number; // pre-allocated edge capacity
  x: Int32Array;
  y: Int32Array;
  edgeFrom: Int32Array;
  edgeTo: Int32Array;
  edgeWeightMs: Int32Array;
  names: string[];
  edgeCount: number;
}

/**
 * Create an empty RoadGraphBuilder for the given node count.
 * The builder is mutable; add edges with addEdge, then call finalize().
 */
export function createGraph(nodeCount: number, names: readonly string[]): RoadGraphBuilder {
  if (!Number.isInteger(nodeCount) || nodeCount < 0) {
    throw new Error(`createGraph: nodeCount must be a non-negative integer, got ${nodeCount}`);
  }
  if (names.length !== nodeCount) {
    throw new Error(`createGraph: names length (${names.length}) must equal nodeCount (${nodeCount})`);
  }

  const capacity = nodeCount * 6; // generous pre-allocation

  return {
    nodeCount,
    capacity,
    x: new Int32Array(nodeCount),
    y: new Int32Array(nodeCount),
    edgeFrom: new Int32Array(capacity),
    edgeTo: new Int32Array(capacity),
    edgeWeightMs: new Int32Array(capacity),
    names: Array.from(names),
    edgeCount: 0,
  };
}

/**
 * Add a directed edge to a RoadGraphBuilder.
 * Rejects: non-integer weight, non-positive weight, out-of-range node ids.
 * Weight is stored as integer milliseconds.
 */
export function addEdge(g: RoadGraphBuilder, from: number, to: number, weightMs: number): void {
  if (!Number.isInteger(from) || !Number.isInteger(to)) {
    throw new Error(`addEdge: node ids must be integers, got from=${from}, to=${to}`);
  }
  if (from < 0 || from >= g.nodeCount) {
    throw new Error(`addEdge: from node ${from} out of range [0, ${g.nodeCount})`);
  }
  if (to < 0 || to >= g.nodeCount) {
    throw new Error(`addEdge: to node ${to} out of range [0, ${g.nodeCount})`);
  }
  if (!Number.isInteger(weightMs)) {
    throw new Error(`addEdge: weight must be an integer, got ${weightMs}`);
  }
  if (weightMs <= 0) {
    throw new Error(`addEdge: weight must be positive, got ${weightMs}`);
  }
  if (!Number.isSafeInteger(weightMs) || weightMs >= 2 ** 31) {
    throw new Error(`addEdge: weight out of Int32 range, got ${weightMs}`);
  }
  if (g.edgeCount >= g.capacity) {
    throw new Error(`addEdge: edge capacity (${g.capacity}) exhausted`);
  }

  const idx = g.edgeCount;
  g.edgeFrom[idx] = from;
  g.edgeTo[idx] = to;
  g.edgeWeightMs[idx] = weightMs;
  g.edgeCount++;
}

// NOTE: The RoadGraph returned by finalize() is frozen; its Int32Array edge
// payloads are shared with the builder but the CSR ordering is final. The
// engine treats a finalized RoadGraph as immutable — overlays hold no
// reference to it and no code path writes into it after finalize.
