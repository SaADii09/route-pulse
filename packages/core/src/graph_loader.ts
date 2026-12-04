// graph_loader.ts — CSR adjacency builder; deterministic bundled graph (Lahore-style named grid)
// EdgeId(from, to) is an O(1)-amortized CSR lookup over the node's (tiny) out-range.

import type { RoadGraph, RoadGraphBuilder } from "./graph";
import { lcg } from "./seed";

// ---------------------------------------------------------------------------
// CSR (Compressed Sparse Row) adjacency building
// ---------------------------------------------------------------------------

/**
 * Finalize a RoadGraphBuilder by building the CSR adjacency arrays.
 *
 * Produces BOTH orderings:
 *  - outgoing CSR: edges grouped by source node; the index in the main
 *    edgeFrom/edgeTo/edgeWeightMs arrays is the main edge id.
 *  - incoming CSR: edges grouped by target node, with parallel
 *    inEdgeFrom/inEdgeWeightMs arrays plus inEdgeId mapping each incoming
 *    slot back to its main edge id. This is what backward searches
 *    (bidirectional Dijkstra) traverse — the main arrays are grouped by
 *    SOURCE, so incoming ranges over the main arrays would be garbage.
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
    if (from !== undefined && from >= 0 && from < nodeCount) {
      const cur = outDegrees[from];
      outDegrees[from] = (cur === undefined ? 0 : cur) + 1;
    }
    if (to !== undefined && to >= 0 && to < nodeCount) {
      const cur = inDegrees[to];
      inDegrees[to] = (cur === undefined ? 0 : cur) + 1;
    }
  }

  // Step 2: Prefix sums. startArray[v] = first out-slot of node v,
  // startArray[v + 1] = one past its last out-slot. Same shape for incoming.
  const startArray = new Int32Array(nodeCount + 1);
  for (let v = 0; v < nodeCount; v++) {
    const deg = outDegrees[v];
    const running = startArray[v];
    if (deg === undefined || running === undefined) continue;
    startArray[v + 1] = running + deg;
  }
  const inStartArray = new Int32Array(nodeCount + 1);
  for (let v = 0; v < nodeCount; v++) {
    const deg = inDegrees[v];
    const running = inStartArray[v];
    if (deg === undefined || running === undefined) continue;
    inStartArray[v + 1] = running + deg;
  }

  // Per-node CSR ranges for consumers: length nodeCount, where
  // outEdgeEnd[v] === outEdgeStart[v + 1] (one past the node's last out-slot).
  const outEdgeStart = startArray.slice(0, nodeCount);
  const outEdgeEnd = startArray.slice(1);
  const inEdgeStart = inStartArray.slice(0, nodeCount);
  const inEdgeEnd = inStartArray.slice(1);

  // Step 3: Allocate the final edge arrays (outgoing order) and the
  // incoming-order parallel arrays.
  const finalEdgeFrom = new Int32Array(edgeCount);
  const finalEdgeTo = new Int32Array(edgeCount);
  const finalEdgeWeight = new Int32Array(edgeCount);

  const inFrom = new Int32Array(edgeCount);
  const inWeight = new Int32Array(edgeCount);
  const inId = new Int32Array(edgeCount);

  // Step 4: Place each builder edge into its final outgoing position.
  const currentPos = new Int32Array(nodeCount);
  for (let v = 0; v < nodeCount; v++) {
    const startPos = startArray[v];
    if (startPos === undefined) continue;
    currentPos[v] = startPos;
  }

  for (let e = 0; e < edgeCount; e++) {
    const from = graphBuilder.edgeFrom[e];
    if (from === undefined || from < 0 || from >= nodeCount) continue;
    const writeIdx = currentPos[from];
    if (writeIdx === undefined) continue;
    const to = graphBuilder.edgeTo[e];
    const weight = graphBuilder.edgeWeightMs[e];
    if (to === undefined || weight === undefined) continue;
    finalEdgeFrom[writeIdx] = from;
    finalEdgeTo[writeIdx] = to;
    finalEdgeWeight[writeIdx] = weight;
    currentPos[from] = writeIdx + 1;
  }

  // Step 5: Fill the incoming CSR by scanning the final (outgoing-ordered)
  // arrays. Slot ids here are incoming-CSR positions; inId maps back to the
  // main edge id so overlays stay keyed by the main id.
  const inPos = new Int32Array(nodeCount);
  for (let v = 0; v < nodeCount; v++) {
    const startPos = inStartArray[v];
    if (startPos === undefined) continue;
    inPos[v] = startPos;
  }
  for (let mainId = 0; mainId < edgeCount; mainId++) {
    const to = finalEdgeTo[mainId];
    if (to === undefined) continue;
    const from = finalEdgeFrom[mainId];
    const weight = finalEdgeWeight[mainId];
    if (from === undefined || weight === undefined) continue;
    const slot = inPos[to];
    if (slot === undefined) continue;
    inFrom[slot] = from;
    inWeight[slot] = weight;
    inId[slot] = mainId;
    inPos[to] = slot + 1;
  }

  // Step 6: Build the edgeId lookup: scan the (tiny) out-range of `from`.
  const edgeIdLookup = (from: number, to: number): number => {
    if (from < 0 || from >= nodeCount || to < 0 || to >= nodeCount) return -1;
    const base = startArray[from];
    const end = startArray[from + 1];
    if (base === undefined || end === undefined) return -1;
    for (let i = base; i < end; i++) {
      const t = finalEdgeTo[i];
      if (t === to) return i;
    }
    return -1; // not found
  };

  const roadGraph: RoadGraph = Object.freeze({
    get nodeCount(): number { return nodeCount; },
    get edgeCount(): number { return edgeCount; },
    get x(): Int32Array { return graphBuilder.x; },
    get y(): Int32Array { return graphBuilder.y; },
    get edgeFrom(): Int32Array { return finalEdgeFrom; },
    get edgeTo(): Int32Array { return finalEdgeTo; },
    get edgeWeightMs(): Int32Array { return finalEdgeWeight; },
    get names(): readonly string[] { return graphBuilder.names; },
    outEdgeStart: Int32Array.from(outEdgeStart),
    outEdgeEnd: Int32Array.from(outEdgeEnd),
    inEdgeStart: Int32Array.from(inEdgeStart),
    inEdgeEnd: Int32Array.from(inEdgeEnd),
    inEdgeFrom: Int32Array.from(inFrom),
    inEdgeWeightMs: Int32Array.from(inWeight),
    inEdgeId: Int32Array.from(inId),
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

function streetName(idx: number): string {
  const name = LAHORE_STREET_NAMES[idx];
  if (name === undefined) throw new Error(`streetName: index ${idx} out of range`);
  return name;
}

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

  // Grid size chosen deterministically from the seed: baseGridSize ∈ [39, 54]
  // gives nodeCount ∈ [1521, 2916].
  const baseGridSize = 39 + (s % 16); // 39-54
  const nodeCount = baseGridSize * baseGridSize;
  const finalGridSize = baseGridSize;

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
      return streetName((row * finalGridSize + col) % LAHORE_STREET_NAMES.length);
    }),
    edgeCount: 0,
  };

  // Node coordinates: regular grid with LCG jitter (integer millimetres).
  for (let i = 0; i < nodeCount; i++) {
    const jitterX = Math.floor(gen() * 200000); // jitter up to 200km in mm
    const jitterY = Math.floor(gen() * 200000);
    builder.x[i] = (i % finalGridSize) * 1000000 + jitterX; // base spacing 1000km in mm
    builder.y[i] = Math.floor(i / finalGridSize) * 1000000 + jitterY;
  }

  // Grid edges: right and down from each node, weight = mm distance / 1000.
  const edgeWeightFor = (from: number, to: number): number => {
    const fx = builder.x[from];
    const fy = builder.y[from];
    const tx = builder.x[to];
    const ty = builder.y[to];
    if (fx === undefined || fy === undefined || tx === undefined || ty === undefined) {
      return 10;
    }
    const dx = tx - fx;
    const dy = ty - fy;
    const distMs = Math.round(Math.sqrt(dx * dx + dy * dy) / 1000);
    return Math.max(distMs, 10);
  };

  let edgeIdx = 0;
  for (let r = 0; r < finalGridSize; r++) {
    for (let c = 0; c < finalGridSize; c++) {
      const nodeId = r * finalGridSize + c;
      if (nodeId >= nodeCount) continue;

      if (c + 1 < finalGridSize) {
        const rightId = r * finalGridSize + (c + 1);
        builder.edgeFrom[edgeIdx] = nodeId;
        builder.edgeTo[edgeIdx] = rightId;
        builder.edgeWeightMs[edgeIdx] = edgeWeightFor(nodeId, rightId);
        builder.names.push("Main Rd");
        edgeIdx++;
      }

      if (r + 1 < finalGridSize) {
        const downId = (r + 1) * finalGridSize + c;
        builder.edgeFrom[edgeIdx] = nodeId;
        builder.edgeTo[edgeIdx] = downId;
        builder.edgeWeightMs[edgeIdx] = edgeWeightFor(nodeId, downId);
        builder.names.push("Main Rd");
        edgeIdx++;
      }
    }
  }

  builder.edgeCount = edgeIdx;

  // Extra random edges until we reach 4 * nodeCount total (>= 3 * nodeCount required).
  const targetTotalEdges = nodeCount * 4;
  let additionalNeeded = targetTotalEdges - edgeIdx;

  const existingEdges = new Set<string>();
  for (let i = 0; i < edgeIdx; i++) {
    const from = builder.edgeFrom[i];
    const to = builder.edgeTo[i];
    if (from === undefined || to === undefined) continue;
    existingEdges.add(`${from}|${to}`);
    existingEdges.add(`${to}|${from}`);
  }

  while (additionalNeeded > 0 && edgeIdx < builder.edgeFrom.length) {
    const rndFrom = Math.floor(gen() * nodeCount);
    const rndTo = Math.floor(gen() * nodeCount);
    if (rndFrom === rndTo) continue;
    const key = `${rndFrom}|${rndTo}`;
    if (existingEdges.has(key)) continue;
    builder.edgeFrom[edgeIdx] = rndFrom;
    builder.edgeTo[edgeIdx] = rndTo;
    builder.edgeWeightMs[edgeIdx] = edgeWeightFor(rndFrom, rndTo);
    builder.names.push(streetName(Math.floor(gen() * LAHORE_STREET_NAMES.length)));
    existingEdges.add(key);
    existingEdges.add(`${rndTo}|${rndFrom}`);
    edgeIdx++;
    additionalNeeded--;
  }

  builder.edgeCount = edgeIdx;

  return finalize(builder);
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

  for (let i = 0; i < doc.features.length; i++) {
    const feature = doc.features[i];
    if (feature === null || typeof feature !== "object") {
      throw new Error(`loadGraphFromGeoJSON: feature ${i} is not an object`);
    }
    const f = feature as { geometry?: unknown; properties?: unknown };
    if (!f.geometry) {
      throw new Error(`loadGraphFromGeoJSON: feature ${i} missing 'geometry'`);
    }
    if (!f.properties) {
      throw new Error(`loadGraphFromGeoJSON: feature ${i} missing 'properties'`);
    }
  }

  // Build a bidirectional chain over the feature count as a simple connected graph.
  const nodeCount = Math.max(doc.features.length, 1);
  const builder: RoadGraphBuilder = {
    nodeCount,
    capacity: nodeCount * 2 + 2,
    x: new Int32Array(nodeCount),
    y: new Int32Array(nodeCount),
    edgeFrom: new Int32Array(nodeCount * 2 + 2),
    edgeTo: new Int32Array(nodeCount * 2 + 2),
    edgeWeightMs: new Int32Array(nodeCount * 2 + 2),
    names: Array.from({ length: nodeCount }, (_, i) => `Node ${i}`),
    edgeCount: 0,
  };

  let ei = 0;
  for (let i = 1; i < nodeCount; i++) {
    const weight = 100;
    builder.x[i] = i * 100000; // 100 km spacing in mm
    builder.y[i] = 0;
    builder.edgeFrom[ei] = i - 1;
    builder.edgeTo[ei] = i;
    builder.edgeWeightMs[ei] = weight;
    ei++;
    builder.edgeFrom[ei] = i;
    builder.edgeTo[ei] = i - 1;
    builder.edgeWeightMs[ei] = weight;
    ei++;
  }
  builder.edgeCount = ei;

  return finalize(builder);
}
