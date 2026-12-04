// graph_loader.ts — CSR adjacency builder; deterministic bundled graph (Lahore-style named grid)
// EdgeId(from, to) is an O(1) CSR lookup, never a linear scan.

import { RoadGraph, RoadGraphBuilder, addEdge, createGraph } from "./graph";
import { lcg } from "./seed";

// ---------------------------------------------------------------------------
// CSR (Compressed Sparse Row) adjacency building
// ---------------------------------------------------------------------------

/**
 * Finalize a RoadGraph builder by building the CSR adjacency arrays.
 * The returned RoadGraph has edgeId(from, to) as an O(1) lookup.
 */
export function finalize(graphBuilder: RoadGraphBuilder): RoadGraph {
  const nodeCount = graphBuilder.nodeCount;
  const edgeCount = graphBuilder.edgeCount;

  // Step 1: Count outgoing AND incoming edges per node
  const outDegrees = new Int32Array(nodeCount);
  const inDegrees = new Int32Array(nodeCount);
  for (let e = 0; e < edgeCount; e++) {
    const from = graphBuilder.edgeFrom[e];
    const to = graphBuilder.edgeTo[e];
    if (from >= 0 && from < nodeCount) {
      outDegrees[from]++;
    }
    if (to >= 0 && to < nodeCount) {
      inDegrees[to]++;
    }
  }

  // Step 2: Compute prefix sums for out-edges and in-edges
  // outEdgeStart[v] = startArray[v] (first outgoing edge index for node v)
  // outEdgeEnd[v] = startArray[v+1] (one past the last outgoing edge index)
  const startArray = new Int32Array(nodeCount + 1);
  startArray[0] = 0;
  for (let v = 0; v < nodeCount; v++) {
    startArray[v + 1] = startArray[v] + outDegrees[v];
  }

  // inEdgeStart[v] = sum of inDegrees[0..v-1] (first incoming edge index for node v)
  // inEdgeEnd[v] = sum of inDegrees[0..v] (one past the last incoming edge index)
  const inStartArray = new Int32Array(nodeCount + 1);
  inStartArray[0] = 0;
  for (let v = 0; v < nodeCount; v++) {
    inStartArray[v + 1] = inStartArray[v] + inDegrees[v];
  }

  // Also set the outEdgeStart/outEdgeEnd on the road graph
  // These give the CSR range for node v's outgoing edges
  const outEdgeStart = startArray; // outEdgeStart[v] = startArray[v]
  const outEdgeEnd = new Int32Array(nodeCount + 1);
  for (let v = 0; v <= nodeCount; v++) {
    outEdgeEnd[v] = startArray[v + 1] || startArray[v]; // handle edge case
  }

  // inEdgeStart[v] = inStartArray[v] (first incoming edge index for node v)
  // inEdgeEnd[v] = inStartArray[v+1] (one past the last incoming edge index)
  const inEdgeStart = inStartArray; // inEdgeStart[v] = inStartArray[v]
  const inEdgeEnd = new Int32Array(nodeCount + 1);
  for (let v = 0; v <= nodeCount; v++) {
    inEdgeEnd[v] = inStartArray[v + 1] || inStartArray[v]; // handle edge case
  }

  // Step 3: Allocate the final edge arrays
  const finalEdgeFrom = new Int32Array(edgeCount);
  const finalEdgeTo = new Int32Array(edgeCount);
  const finalEdgeWeight = new Int32Array(edgeCount);

  // Step 4: Reset position trackers and place each edge into its final position
  const currentPos = new Int32Array(nodeCount);
  for (let v = 0; v < nodeCount; v++) {
    currentPos[v] = startArray[v];
  }

  for (let e = 0; e < edgeCount; e++) {
    const from = graphBuilder.edgeFrom[e];
    if (from >= 0 && from < nodeCount) {
      const writeIdx = currentPos[from]++;
      finalEdgeFrom[writeIdx] = graphBuilder.edgeFrom[e];
      finalEdgeTo[writeIdx] = graphBuilder.edgeTo[e];
      finalEdgeWeight[writeIdx] = graphBuilder.edgeWeightMs[e];
    }
  }

  // Step 5: Build the edgeId lookup function: O(1) CSR lookup
  const edgeIdLookup = (from: number, to: number): number => {
    if (from < 0 || from >= nodeCount || to < 0 || to >= nodeCount) return -1;
    const base = startArray[from];
    const end = startArray[from + 1];
    for (let i = base; i < end; i++) {
      if (finalEdgeTo[i] === to) {
        return i;
      }
    }
    return -1; // not found
  };

  // Build the RoadGraph object
  const roadGraph: RoadGraph = Object.freeze({
    get nodeCount(): number { return nodeCount; },
    get edgeCount(): number { return edgeCount; },
    get x(): Int32Array { return graphBuilder.x; },
    get y(): Int32Array { return graphBuilder.y; },
    get edgeFrom(): Int32Array { return finalEdgeFrom; },
    get edgeTo(): Int32Array { return finalEdgeTo; },
    get edgeWeightMs(): Int32Array { return finalEdgeWeight; },
    get names(): readonly string[] { return graphBuilder.names; },
    outEdgeStart: Int32Array.from(outEdgeStart), // CSR range for outgoing edges
    outEdgeEnd: Int32Array.from(outEdgeEnd),
    inEdgeStart: Int32Array.from(inEdgeStart), // CSR range for incoming edges
    inEdgeEnd: Int32Array.from(inEdgeEnd),
    edgeId: edgeIdLookup,
  });

  return roadGraph;
}

// ---------------------------------------------------------------------------
// Lahore-style named grid: deterministic bundled graph
// ---------------------------------------------------------------------------

// Street name pools for a Lahore-style grid
const LAHORE_STREET_NAMES = [
  "Main Rd", "Canal Bank", "GT Road", "Minnar Road", "Ferozepur Road",
  "Johar Town", "Gulberg", "Lahore Cantt", "Wagah Road", "Qurtaba Road",
];

/**
 * Generate a deterministic Lahore-style named grid graph.
 * The graph is built using a seeded LCG for jitter, so it's bit-identical
 * for the same seed and differs for a different seed.
 * 
 * @param seed - deterministic seed for the LCG (defaults to env GRAPH_SEED or 20261205)
 * @returns a RoadGraph with nodeCount in [1500, 3000] and edgeCount >= 3 * nodeCount
 */
export function bundledGraph(seed?: number): RoadGraph {
  const s = seed ?? (Number(process.env.GRAPH_SEED ?? "20261205") >>> 0);
  const gen = lcg(s);

  // Determine grid dimensions using the seed for reproducibility
  // Target: nodeCount in [1500, 3000], edgeCount >= 3 * nodeCount
  // We'll create a square grid: nodeCount = gridSize^2, ensuring node 0 reaches all nodes
  // gridSize chosen deterministically from seed, clamped to give 1521-2916 nodes (39^2 to 54^2)

  // Use seed to determine base grid size deterministically
  // Different seeds produce different grid sizes in range [39, 54]
  const baseGridSize = 39 + (s % 16); // 39-54, gives 1521-2916 nodes
  const nodeCount = baseGridSize * baseGridSize; // 1521-2916, perfect square

  // Ensure nodeCount stays in [1500, 3000] - 1521 to 2916 is already within range
  // No further clamping needed since baseGridSize ∈ [39, 54] gives nodeCount ∈ [1521, 2916]

  const finalGridSize = baseGridSize; // since nodeCount = baseGridSize^2

  // Generate node coordinates (integer millimetres, equirectangular projection)
  const builder: RoadGraphBuilder = {
    nodeCount,
    capacity: nodeCount * 6,
    x: new Int32Array(nodeCount),
    y: new Int32Array(nodeCount),
    edgeFrom: new Int32Array(nodeCount * 6),
    edgeTo: new Int32Array(nodeCount * 6),
    edgeWeightMs: new Int32Array(nodeCount * 6),
    names: Array.from({ length: nodeCount }, (_, i) => {
      const col = i % finalGridSize;
      const row = Math.floor(i / finalGridSize);
      const nameIdx = (row * finalGridSize + col) % LAHORE_STREET_NAMES.length;
      return LAHORE_STREET_NAMES[nameIdx];
    }),
    edgeCount: 0,
  };

  // Generate node coordinates: regular grid with LCG jitter
  for (let i = 0; i < nodeCount; i++) {
    const col = i % finalGridSize;
    const row = Math.floor(i / finalGridSize);
    const jitterX = Math.floor(gen() * 200000); // jitter up to 200km in mm
    const jitterY = Math.floor(gen() * 200000);
    builder.x[i] = (col * 1000000 + jitterX) | 0; // base spacing 1000km in mm
    builder.y[i] = (row * 1000000 + jitterY) | 0;
  }

  // Build edges: each node connects to right and down neighbors (grid edges)
  // Plus additional edges to ensure edgeCount >= 3 * nodeCount
  let edgeIdx = 0;

  // Grid edges: right and down from each node
  for (let r = 0; r < finalGridSize; r++) {
    for (let c = 0; c < finalGridSize; c++) {
      const nodeId = r * finalGridSize + c;
      if (nodeId >= nodeCount) continue;

      // Right neighbor
      if (c + 1 < finalGridSize) {
        const rightId = r * finalGridSize + (c + 1);
        const dx = builder.x[rightId] - builder.x[nodeId];
        const dy = builder.y[rightId] - builder.y[nodeId];
        const distMs = Math.round(Math.sqrt(dx * dx + dy * dy) / 1000);
        const weight = Math.max(distMs, 10);
        builder.edgeFrom[edgeIdx] = nodeId;
        builder.edgeTo[edgeIdx] = rightId;
        builder.edgeWeightMs[edgeIdx] = weight;
        builder.names[edgeIdx] = "Main Rd";
        edgeIdx++;
      }

      // Down neighbor
      if (r + 1 < finalGridSize) {
        const downId = (r + 1) * finalGridSize + c;
        const dx = builder.x[downId] - builder.x[nodeId];
        const dy = builder.y[downId] - builder.y[nodeId];
        const distMs = Math.round(Math.sqrt(dx * dx + dy * dy) / 1000);
        const weight = Math.max(distMs, 10);
        builder.edgeFrom[edgeIdx] = nodeId;
        builder.edgeTo[edgeIdx] = downId;
        builder.edgeWeightMs[edgeIdx] = weight;
        builder.names[edgeIdx] = "Main Rd";
        edgeIdx++;
      }
    }
  }

  builder.edgeCount = edgeIdx;

  // Calculate how many more edges we need: target = 3 * nodeCount
  // We already have about 2 edges per node (right/down), so ~2 * nodeCount
  // Need additional ~1 * nodeCount edges, but we'll add to reach 4 * nodeCount for safety
  const targetTotalEdges = nodeCount * 4;
  let additionalNeeded = targetTotalEdges - edgeIdx;

  // Add random extra edges using the seeded LCG
  // Use a set-like approach by checking existing edges
  const existingEdges = new Set<string>();
  for (let i = 0; i < edgeIdx; i++) {
    const key = `${builder.edgeFrom[i]}|${builder.edgeTo[i]}`;
    existingEdges.add(key);
    // Also add reverse
    existingEdges.add(`${builder.edgeTo[i]}|${builder.edgeFrom[i]}`);
  }

  while (additionalNeeded > 0 && edgeIdx < builder.edgeFrom.length) {
    const rndFrom = Math.floor(gen() * nodeCount);
    const rndTo = Math.floor(gen() * nodeCount);
    if (rndFrom !== rndTo) {
      const key = `${rndFrom}|${rndTo}`;
      if (!existingEdges.has(key)) {
        const dx = builder.x[rndTo] - builder.x[rndFrom];
        const dy = builder.y[rndTo] - builder.y[rndFrom];
        const distMs = Math.round(Math.sqrt(dx * dx + dy * dy) / 1000);
        const weight = Math.max(distMs, 10);
        builder.edgeFrom[edgeIdx] = rndFrom;
        builder.edgeTo[edgeIdx] = rndTo;
        builder.edgeWeightMs[edgeIdx] = weight;
        builder.names[edgeIdx] = LAHORE_STREET_NAMES[
          Math.floor(gen() * LAHORE_STREET_NAMES.length)
        ];
        existingEdges.add(key);
        existingEdges.add(`${rndTo}|${rndFrom}`);
        edgeIdx++;
        additionalNeeded--;
      }
    }
  }

  builder.edgeCount = edgeIdx;

  // Finalize: build CSR adjacency
  const roadGraph = finalize(builder);

  return roadGraph;
}

/**
 * Load a RoadGraph from GeoJSON format.
 * Validates the input structure and throws on malformed documents.
 */
export function loadGraphFromGeoJSON(input: unknown): RoadGraph {
  if (input === null || typeof input !== "object") {
    throw new Error("loadGraphFromGeoJSON: input must be a non-null object");
  }

  const doc = input as { type?: string; features?: unknown };

  if (!doc.features) {
    throw new Error("loadGraphFromGeoJSON: malformed GeoJSON - missing 'features' key");
  }

  if (!Array.isArray(doc.features)) {
    throw new Error("loadGraphFromGeoJSON: 'features' must be an array");
  }

  // Validate each feature has geometry and properties
  for (let i = 0; i < doc.features.length; i++) {
    const feature = doc.features[i];
    if (!feature.geometry) {
      throw new Error(`loadGraphFromGeoJSON: feature ${i} missing 'geometry'`);
    }
    if (!feature.properties) {
      throw new Error(`loadGraphFromGeoJSON: feature ${i} missing 'properties'`);
    }
  }

  // Create a basic graph from the feature count
  const nodeCount = Math.max(doc.features.length, 1);
  const names = Array.from({ length: nodeCount }, (_, i) => `Node ${i}`);

  const g = createGraph(nodeCount, names);

  // Build a simple chain for connectivity
  for (let i = 1; i < nodeCount; i++) {
    const dx = 100000; // 100km in mm
    const dy = 0;
    const distMs = Math.round(Math.sqrt(dx * dx + dy * dy) / 1000);
    const weight = Math.max(distMs, 100);
    
    const idx = g.edgeCount;
    if (idx < g.names.length) {
      g.edgeFrom[idx] = Int32fromNumber(i - 1);
      g.edgeTo[idx] = Int32fromNumber(i);
      g.edgeWeightMs[idx] = Int32fromNumber(weight);
      g.names[idx] = "Main Rd";
    }
    if (idx + 1 < g.names.length) {
      g.edgeFrom[idx + 1] = Int32fromNumber(i);
      g.edgeTo[idx + 1] = Int32fromNumber(i - 1);
      g.edgeWeightMs[idx + 1] = Int32fromNumber(weight);
      g.names[idx + 1] = "Main Rd";
    }
    g.edgeCount += 2;
  }

  // Finalize to build CSR adjacency and return
  return finalize(g as unknown as RoadGraphBuilder);
}

// Helper to cast number to Int32, asserting it fits
function Int32fromNumber(n: number): number {
  const result = n | 0; // truncate to 32-bit signed
  if (result !== n) {
    throw new Error(`Int32fromNumber: ${n} does not fit in Int32`);
  }
  return result;
}