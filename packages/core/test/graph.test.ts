import { describe, it, expect } from "bun:test";
import { bundledGraph, loadGraphFromGeoJSON } from "../src/graph_loader";
import { lcg, addEdge, createGraph, type RoadGraph } from "../src";
import { MinHeap } from "../src/heap";

describe("Task 2: graph, heap, loader, deterministic bundled extract", () => {
  describe("lcg", () => {
    it("lcg(42) yields the same first ten values on two instances", () => {
      const gen1 = lcg(42);
      const gen2 = lcg(42);
      const first10: number[] = [];
      for (let i = 0; i < 10; i++) {
        first10.push(gen1());
      }
      const later10: number[] = [];
      for (let i = 0; i < 10; i++) {
        later10.push(gen2());
      }
      expect(later10).toEqual(first10);
    });
  });

  describe("bundledGraph", () => {
    it("bundledGraph(20261205) returns identical nodeCount/edgeCount across two calls", () => {
      const g1 = bundledGraph(20261205);
      const g2 = bundledGraph(20261205);
      expect(g1.nodeCount).toEqual(g2.nodeCount);
      expect(g1.edgeCount).toEqual(g2.edgeCount);
    });

    it("bundledGraph(20261205) differs from bundledGraph(7) (seed matters)", () => {
      const g1 = bundledGraph(20261205);
      const g2 = bundledGraph(7);
      // Seed must matter: graphs with different seeds should differ in node count or edge count
      expect(g1.nodeCount).not.toEqual(g2.nodeCount);
    });

    it("bundled graph counts are within range: 1500 <= nodeCount <= 3000, edgeCount >= 3 * nodeCount", () => {
      const g = bundledGraph(20261205);
      expect(g.nodeCount).toBeGreaterThanOrEqual(1500);
      expect(g.nodeCount).toBeLessThanOrEqual(3000);
      expect(g.edgeCount).toBeGreaterThanOrEqual(3 * g.nodeCount);
    });

    it("every node is reachable from node 0 (walk the CSR adjacency the loader builds)", () => {
      const g = bundledGraph(20261205);
      // BFS from node 0
      const visited = new Set<number>();
      const queue = [0];
      visited.add(0);
      while (queue.length > 0) {
        const node = queue.shift()!;
        for (let ei = 0; ei < g.edgeFrom.length; ei++) {
          if (g.edgeFrom[ei] === node) {
            const next = g.edgeTo[ei];
            if (next === undefined) continue;
            if (!visited.has(next)) {
              visited.add(next);
              queue.push(next);
            }
          }
        }
      }
      expect(visited.size).toEqual(g.nodeCount);
    });
  });

  describe("loadGraphFromGeoJSON", () => {
    it("throws on a missing features key", () => {
      const bad = { type: "FeatureCollection" };
      expect(() => loadGraphFromGeoJSON(bad)).toThrow("features");
    });
  });

  describe("addEdge", () => {
    it("throws on a non-integer weight", () => {
      const g = createGraph(5, ["a", "b", "c", "d", "e"]);
      expect(() => addEdge(g, 0, 1, 1.5)).toThrow();
      expect(() => addEdge(g, 0, 1, NaN)).toThrow();
    });

    it("throws on a negative weight", () => {
      const g = createGraph(5, ["a", "b", "c", "d", "e"]);
      expect(() => addEdge(g, 0, 1, -1)).toThrow();
    });

    it("throws on an out-of-range node id", () => {
      const g = createGraph(5, ["a", "b", "c", "d", "e"]);
      expect(() => addEdge(g, 0, 5, 10)).toThrow();
      expect(() => addEdge(g, 5, 0, 10)).toThrow();
      expect(() => addEdge(g, -1, 0, 10)).toThrow();
    });
  });
});