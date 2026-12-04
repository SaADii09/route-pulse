// queries.test.ts — determinism contract of the benchmark query generator.
import { describe, expect, test } from "bun:test";
import { bundledGraph } from "@route-pulse/core";
import { generateQueries } from "../src/queries";

const GRAPH = bundledGraph(20261205);

describe("generateQueries", () => {
  test("is deterministic: same seed reproduces identical pairs and overlays", () => {
    const a = generateQueries({ graph: GRAPH, count: 50, seed: 20261205, closurePerMille: 20 });
    const b = generateQueries({ graph: GRAPH, count: 50, seed: 20261205, closurePerMille: 20 });
    expect(a.length).toBe(50);
    expect(b.length).toBe(50);
    expect(a.map((q) => [q.source, q.target])).toEqual(b.map((q) => [q.source, q.target]));
    // Overlay behavior must be reproducible too: probe a fixed set of edge ids.
    const probeEdges = [0, 1, 100, 1234, 5555, GRAPH.edgeCount - 1];
    for (let i = 0; i < a.length; i++) {
      const qa = a[i];
      const qb = b[i];
      if (qa === undefined || qb === undefined) continue;
      for (const eid of probeEdges) {
        expect(qa.overlay.blocked(eid)).toBe(qb.overlay.blocked(eid));
        expect(qa.overlay.perMille(eid)).toBe(qb.overlay.perMille(eid));
      }
    }
  });

  test("a different seed produces different pairs", () => {
    const a = generateQueries({ graph: GRAPH, count: 50, seed: 20261205, closurePerMille: 20 });
    const c = generateQueries({ graph: GRAPH, count: 50, seed: 7, closurePerMille: 20 });
    expect(c.map((q) => [q.source, q.target])).not.toEqual(a.map((q) => [q.source, q.target]));
  });

  test("pairs are in range and source !== target", () => {
    const queries = generateQueries({ graph: GRAPH, count: 120, seed: 20261205, closurePerMille: 20 });
    expect(queries.length).toBe(120);
    for (const q of queries) {
      expect(q.source >= 0 && q.source < GRAPH.nodeCount).toBe(true);
      expect(q.target >= 0 && q.target < GRAPH.nodeCount).toBe(true);
      expect(q.source).not.toBe(q.target);
    }
  });

  test("default 20 per-mille closes ~2% of edges per query (155 of 7744)", () => {
    const expected = Math.round((GRAPH.edgeCount * 20) / 1000);
    expect(expected).toBe(155);
    const queries = generateQueries({ graph: GRAPH, count: 25, seed: 20261205, closurePerMille: 20 });
    for (const q of queries) {
      expect(q.closureCount).toBe(155);
      // The overlay must actually block exactly that many distinct edges.
      let blocked = 0;
      for (let eid = 0; eid < GRAPH.edgeCount; eid++) {
        if (q.overlay.blocked(eid)) blocked++;
      }
      expect(blocked).toBe(155);
    }
  });

  test("closurePerMille 0 produces a no-op overlay (dynamic equals static path)", () => {
    const queries = generateQueries({ graph: GRAPH, count: 20, seed: 20261205, closurePerMille: 0 });
    for (const q of queries) {
      expect(q.closureCount).toBe(0);
      for (let eid = 0; eid < 200; eid++) {
        expect(q.overlay.blocked(eid)).toBe(false);
        expect(q.overlay.perMille(eid)).toBe(1000);
      }
    }
  });

  test("rejects invalid configuration", () => {
    expect(() => generateQueries({ graph: GRAPH, count: 0, seed: 20261205, closurePerMille: 20 })).toThrow();
    expect(() => generateQueries({ graph: GRAPH, count: 10.5, seed: 20261205, closurePerMille: 20 })).toThrow();
    expect(() => generateQueries({ graph: GRAPH, count: 10, seed: -1, closurePerMille: 20 })).toThrow();
    expect(() => generateQueries({ graph: GRAPH, count: 10, seed: 20261205, closurePerMille: -1 })).toThrow();
    expect(() => generateQueries({ graph: GRAPH, count: 10, seed: 20261205, closurePerMille: 1001 })).toThrow();
  });
});
