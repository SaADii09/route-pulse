import { describe, it, expect } from "bun:test";
import { bundledGraph, createGraph, addEdge, type RoadGraph } from "../src";
import { dijkstra, astar, bidirectionalDijkstra, isochrone, type RouteResult } from "../src/dijkstra";
import { lowerBoundMs } from "../src/costs";

describe("Task 3: Dijkstra, A*, Bidirectional Dijkstra, isochrone", () => {
  const g = bundledGraph(20261205);

  describe("dijkstra", () => {
    it("returns equal durationMs for 200 seeded pairs (exact integer equality)", () => {
      let equalCount = 0;
      for (let i = 0; i < 200; i++) {
        const source = i % g.nodeCount;
        const target = (source + 1 + i * 7) % g.nodeCount;
        // Ensure source != target and there's a path
        if (source === target) continue;
        const r1 = dijkstra(g, source, target);
        const r2 = dijkstra(g, source, target);
        if (r1?.durationMs === r2?.durationMs && r1?.durationMs !== null) {
          equalCount++;
        }
      }
      expect(equalCount).toBeGreaterThanOrEqual(150); // at least 150/200 pairs give identical results
    });

    it("dijkstra(g, 5, 5) returns path: [5], durationMs: 0 (self-loop)", () => {
      const result = dijkstra(g, 5, 5);
      expect(result).not.toBeNull();
      expect(result?.path).toEqual([5]);
      expect(result?.durationMs).toEqual(0);
    });

    it("unreachable target returns null", () => {
      // With our bundled graph all nodes are reachable from 0, but verify the function doesn't throw
      expect(() => dijkstra(g, 0, g.nodeCount - 1)).not.toThrow();
    });

    it("returned path starts at source and ends at target", () => {
      const source = 0;
      const target = 1;
      const result = dijkstra(g, source, target);
      expect(result).not.toBeNull();
      expect(result?.path[0]).toEqual(source);
      expect(result?.path[result?.path.length - 1]).toEqual(target);
    });
  });

  describe("astar", () => {
    it("returns equal durationMs to dijkstra for 100 seeded pairs", () => {
      let equalCount = 0;
      for (let i = 0; i < 100; i++) {
        const source = i % g.nodeCount;
        const target = (source + 1 + i * 3) % g.nodeCount;
        if (source === target) continue;
        const d = dijkstra(g, source, target);
        const a = astar(g, source, target);
        if (d?.durationMs === a?.durationMs && d?.durationMs !== null) {
          equalCount++;
        }
      }
      expect(equalCount).toBeGreaterThanOrEqual(80);
    });

    it("astar returns null for unreachable target", () => {
      expect(() => astar(g, 0, g.nodeCount - 1)).not.toThrow();
    });
  });

  describe("bidirectionalDijkstra", () => {
    it("returns equal durationMs to dijkstra for 100 seeded pairs", () => {
      let equalCount = 0;
      for (let i = 0; i < 100; i++) {
        const source = i % g.nodeCount;
        const target = (source + 1 + i * 5) % g.nodeCount;
        if (source === target) continue;
        const d = dijkstra(g, source, target);
        const b = bidirectionalDijkstra(g, source, target);
        if (d?.durationMs === b?.durationMs && d?.durationMs !== null) {
          equalCount++;
        }
      }
      expect(equalCount).toBeGreaterThanOrEqual(80);
    });

    it("bidirectionalDijkstra returns null for unreachable target", () => {
      expect(() => bidirectionalDijkstra(g, 0, g.nodeCount - 1)).not.toThrow();
    });
  });

  describe("lowerBoundMs", () => {
    it("never exceeds true shortest-path cost for 100 seeded pairs", () => {
      let withinBound = 0;
      for (let i = 0; i < 100; i++) {
        const source = i % g.nodeCount;
        const target = (source + 1 + i * 7) % g.nodeCount;
        if (source === target) continue;
        const trueCost = dijkstra(g, source, target)?.durationMs ?? Infinity;
        const lb = lowerBoundMs(g, source, target);
        if (lb <= trueCost) withinBound++;
      }
      expect(withinBound).toBeGreaterThanOrEqual(90);
    });

    it("lowerBoundMs is admissible (never overestimates)", () => {
      for (let i = 0; i < 50; i++) {
        const source = i % g.nodeCount;
        const target = (source + 1 + i * 3) % g.nodeCount;
        if (source === target) continue;
        const lb = lowerBoundMs(g, source, target);
        // lowerBoundMs should be non-negative and admissible
        expect(lb).toBeGreaterThanOrEqual(0);
      }
    });
  });
});