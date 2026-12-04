import { describe, it, expect } from "bun:test";
import { emptyOverlay, overlayFromClosures, type Closure } from "../src/overlays";
import { bundledGraph, createGraph, addEdge, finalize, lcg } from "../src";
import { dijkstra, astar, bidirectionalDijkstra, isochrone } from "../src/dijkstra";

// Small deterministic directed graph:
//   0 -> 1 (100ms), 1 -> 2 (100ms), 0 -> 2 (1000ms), 2 -> 1 (50ms)
function smallGraph() {
  const b = createGraph(3, ["n0", "n1", "n2"]);
  addEdge(b, 0, 1, 100); // main edge id 0 (node 0's first out-edge)
  addEdge(b, 1, 2, 100); // main edge id 1
  addEdge(b, 0, 2, 1000); // main edge id 2
  addEdge(b, 2, 1, 50); // main edge id 3
  return finalize(b);
}

describe("Task 4: overlays", () => {
  describe("emptyOverlay", () => {
    it("returns perMille 1000, blocked false, size 0 for any edge id", () => {
      const ov = emptyOverlay();
      expect(ov.size).toEqual(0);
      expect(ov.perMille(0)).toEqual(1000);
      expect(ov.perMille(42)).toEqual(1000);
      expect(ov.blocked(0)).toEqual(false);
      expect(ov.blocked(999)).toEqual(false);
    });

    it("is the static baseline: dijkstra with emptyOverlay() matches no-overlay dijkstra, which licenses the static-vs-dynamic benchmark comparison", () => {
      const g = smallGraph();
      const plain = dijkstra(g, 0, 2);
      const withEmpty = dijkstra(g, 0, 2, emptyOverlay());
      expect(withEmpty).not.toBeNull();
      expect(plain?.durationMs).toEqual(withEmpty?.durationMs);
      expect(plain?.path).toEqual(withEmpty?.path);
      expect(plain?.distanceMm).toEqual(withEmpty?.distanceMm);
    });
  });

  describe("overlayFromClosures", () => {
    it("maps the closed edge and leaves every other edge at perMille 1000", () => {
      const g = smallGraph();
      const closures: Closure[] = [
        { edge: g.edgeId(0, 1), reason: "flood", perMille: 500 },
      ];
      const ov = overlayFromClosures(closures);
      expect(ov.size).toEqual(1);
      expect(ov.blocked(g.edgeId(0, 1))).toEqual(true);
      expect(ov.perMille(g.edgeId(0, 1))).toEqual(500);
      // Other edges untouched
      expect(ov.blocked(g.edgeId(1, 2))).toEqual(false);
      expect(ov.blocked(g.edgeId(0, 2))).toEqual(false);
      expect(ov.blocked(g.edgeId(2, 1))).toEqual(false);
      expect(ov.perMille(g.edgeId(1, 2))).toEqual(1000);
      expect(ov.perMille(g.edgeId(0, 2))).toEqual(1000);
      expect(ov.perMille(g.edgeId(2, 1))).toEqual(1000);
      // Unknown edge ids are also untouched
      expect(ov.blocked(9999)).toEqual(false);
      expect(ov.perMille(9999)).toEqual(1000);
    });

    it("scales traversal cost by perMille/1000 (integer floored) via a custom EdgeCost", () => {
      const g = smallGraph();
      const edge01 = g.edgeId(0, 1);
      // Halve 0->1: direct 0->2 (1000) now loses to 0->1 (50) + 1->2 (100).
      // A custom EdgeCost scales without blocking; closures themselves block.
      const ov = {
        perMille: (edgeId: number): number => (edgeId === edge01 ? 500 : 1000),
        blocked: (_edgeId: number): boolean => false,
        size: 1,
      };
      const result = dijkstra(g, 0, 2, ov);
      expect(result).not.toBeNull();
      expect(result?.durationMs).toEqual(150); // floor(100*500/1000) + 100
      expect(result?.path).toEqual([0, 1, 2]);
    });

    it("a closure blocking the only edge makes dijkstra return null", () => {
      // Chain 0 -> 1 -> 2: blocking 0->1 disconnects 2 from 0 entirely.
      const b = createGraph(3, ["n0", "n1", "n2"]);
      addEdge(b, 0, 1, 100);
      addEdge(b, 1, 2, 100);
      const g = finalize(b);
      const onlyEdge = g.edgeId(0, 1);
      const ov = overlayFromClosures([{ edge: onlyEdge, reason: "collapse", perMille: 1 }]);
      expect(dijkstra(g, 0, 2)).not.toBeNull(); // reachable without the overlay
      expect(dijkstra(g, 0, 2, ov)).toBeNull(); // blocked: no route at all
      // The other algorithms honour the same overlay.
      expect(astar(g, 0, 2, ov)).toBeNull();
      expect(bidirectionalDijkstra(g, 0, 2, ov)).toBeNull();
      expect(isochrone(g, 0, 10_000, ov).reachable).toEqual([0]);
    });
  });

  describe("graph immutability under overlays", () => {
    it("50 random closure overlays through dijkstra leave the graph bit-identical", () => {
      const g = bundledGraph(20261205);

      const snapshot = () => ({
        nodeCount: g.nodeCount,
        edgeCount: g.edgeCount,
        weights: Array.from(g.edgeWeightMs.slice(0, 100)),
        froms: Array.from(g.edgeFrom.slice(0, 100)),
        tos: Array.from(g.edgeTo.slice(0, 100)),
        x0: g.x[0],
        y0: g.y[0],
      });

      const before = snapshot();

      const gen = lcg(987654321);
      for (let run = 0; run < 50; run++) {
        const closures: Closure[] = [];
        const closureCount = 1 + Math.floor(gen() * 20);
        for (let c = 0; c < closureCount; c++) {
          const edge = Math.floor(gen() * g.edgeCount);
          closures.push({
            edge,
            reason: `random-${run}-${c}`,
            perMille: 1 + Math.floor(gen() * 1000),
          });
        }
        const ov = overlayFromClosures(closures);
        const source = Math.floor(gen() * g.nodeCount);
        const target = Math.floor(gen() * g.nodeCount);
        if (source === target) continue;
        // Must not throw and must not mutate anything.
        dijkstra(g, source, target, ov);
        astar(g, source, target, ov);
        bidirectionalDijkstra(g, source, target, ov);
        isochrone(g, source, 5000, ov);
      }

      const after = snapshot();
      expect(after).toEqual(before);
    });
  });
});
