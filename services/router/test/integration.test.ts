// integration.test.ts — services/router HTTP API integration tests.
//
// Both servers bind port 0 and the assigned port is read back — never bind
// 8200 in a test. The bundled graph covers the happy paths; a tiny
// hand-built graph with an isolated node pins the deterministic 404
// no_path case without depending on bundled-graph reachability.

import { afterAll, describe, expect, it } from "bun:test";
import {
  addEdge,
  bundledGraph,
  createGraph,
  finalize,
  type RoadGraph,
} from "@route-pulse/core";
import { createRouter } from "../src/server";

type JsonObject = Record<string, unknown>;

/** 3 nodes, 0 <-> 1 connected, node 2 unreachable from everything. */
function tinyGraph(): RoadGraph {
  const builder = createGraph(3, ["Only Rd", "Only Rd", "Island Rd"]);
  addEdge(builder, 0, 1, 100);
  addEdge(builder, 1, 0, 100);
  return finalize(builder);
}

const graph = bundledGraph(20261205);
const router = createRouter({ port: 0, graph });
const tiny = createRouter({ port: 0, graph: tinyGraph() });

const base = `http://127.0.0.1:${router.port}`;
const tinyBase = `http://127.0.0.1:${tiny.port}`;

afterAll(() => {
  void router.server.stop(true);
  void tiny.server.stop(true);
});

async function postJson(
  serverBase: string,
  path: string,
  body: unknown
): Promise<Response> {
  return await fetch(`${serverBase}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function postRaw(
  serverBase: string,
  path: string,
  raw: string
): Promise<Response> {
  return await fetch(`${serverBase}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: raw,
  });
}

async function get(
  serverBase: string,
  path: string,
  method = "GET"
): Promise<Response> {
  return await fetch(`${serverBase}${path}`, { method });
}

async function bodyOf(res: Response): Promise<JsonObject> {
  return (await res.json()) as JsonObject;
}

async function resetClosures(): Promise<void> {
  const res = await postJson(base, "/v1/closures", { closures: [] });
  expect(res.status).toBe(200);
}

/** All outgoing main edge ids of a node, from the graph's CSR ranges. */
function outEdgeIdsOf(node: number): number[] {
  const start = graph.outEdgeStart[node];
  const end = graph.outEdgeEnd[node];
  if (start === undefined || end === undefined) {
    throw new Error(`CSR range missing for node ${node}`);
  }
  const ids: number[] = [];
  for (let ei = start; ei < end; ei++) ids.push(ei);
  return ids;
}

describe("GET /health", () => {
  it("returns the graph shape and a live uptime clock", async () => {
    const res = await get(base, "/health");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    const body = await bodyOf(res);
    expect(body["status"]).toBe("ok");
    const graphBody = body["graph"] as JsonObject;
    expect(graphBody["nodes"]).toBe(graph.nodeCount);
    expect(graphBody["edges"]).toBe(graph.edgeCount);

    const uptime1 = body["uptime_ms"];
    expect(typeof uptime1).toBe("number");
    expect(uptime1).toBeGreaterThanOrEqual(0);
    // Real clock read per request: uptime must advance between calls.
    await new Promise((resolve) => setTimeout(resolve, 15));
    const res2 = await get(base, "/health");
    expect(res2.status).toBe(200);
    const body2 = await bodyOf(res2);
    expect(body2["uptime_ms"]).toBeGreaterThan(uptime1 as number);
  });
});

describe("POST /v1/route", () => {
  it("routes two bundled nodes: integer ms, endpoint path, known algorithm", async () => {
    await resetClosures();
    const res = await postJson(base, "/v1/route", { source: 1, target: 7 });
    expect(res.status).toBe(200);
    const body = await bodyOf(res);
    expect(Number.isSafeInteger(body["duration_ms"])).toBe(true);
    expect(body["duration_ms"]).toBeGreaterThan(0);
    const path = body["path"] as number[];
    expect(path[0]).toBe(1);
    expect(path[path.length - 1]).toBe(7);
    expect(["dijkstra", "astar", "bidirectional"]).toContain(
      body["algorithm"] as string
    );
  });

  it("path consecutive edge weights sum exactly to duration_ms", async () => {
    const res = await postJson(base, "/v1/route", { source: 1, target: 7 });
    expect(res.status).toBe(200);
    const body = await bodyOf(res);
    const path = body["path"] as number[];
    let sum = 0;
    for (let i = 0; i + 1 < path.length; i++) {
      const a = path[i] as number;
      const b = path[i + 1] as number;
      const edgeId = graph.edgeId(a, b);
      expect(edgeId).toBeGreaterThanOrEqual(0);
      const w = graph.edgeWeightMs[edgeId];
      if (w === undefined) throw new Error(`edge ${edgeId} missing weight`);
      sum += w;
    }
    expect(sum).toBe(body["duration_ms"] as number);
  });

  it("honours algorithm: astar", async () => {
    const res = await postJson(base, "/v1/route", {
      source: 1,
      target: 7,
      algorithm: "astar",
    });
    expect(res.status).toBe(200);
    const body = await bodyOf(res);
    expect(body["algorithm"]).toBe("astar");
  });

  it("source === target returns path [source] and zero cost (Review Focus #2)", async () => {
    const res = await postJson(base, "/v1/route", { source: 5, target: 5 });
    expect(res.status).toBe(200);
    const body = await bodyOf(res);
    expect(body["path"]).toEqual([5]);
    expect(body["duration_ms"] as number).toBe(0);
    expect(body["distance_mm"] as number).toBe(0);
  });

  it("rejects an out-of-range source with 400 invalid_request (Review Focus #4)", async () => {
    const res = await postJson(base, "/v1/route", { source: 1e9, target: 7 });
    expect(res.status).toBe(400);
    const body = await bodyOf(res);
    expect(body["error"]).toBe("invalid_request");
    expect(typeof body["message"]).toBe("string");
  });

  it("rejects non-integer node ids with 400", async () => {
    const res = await postJson(base, "/v1/route", { source: 1.5, target: 7 });
    expect(res.status).toBe(400);
    expect((await bodyOf(res))["error"]).toBe("invalid_request");
  });

  it("rejects malformed JSON with 400, never a 500", async () => {
    const res = await postRaw(base, "/v1/route", "{oops");
    expect(res.status).toBe(400);
    const body = await bodyOf(res);
    expect(body["error"]).toBe("invalid_request");
    expect(typeof body["message"]).toBe("string");
  });

  it("rejects an unknown algorithm with 400", async () => {
    const res = await postJson(base, "/v1/route", {
      source: 1,
      target: 7,
      algorithm: "bellman-ford",
    });
    expect(res.status).toBe(400);
    expect((await bodyOf(res))["error"]).toBe("invalid_request");
  });

  it("returns typed 404 no_path for an unreachable pair (Review Focus #1)", async () => {
    const res = await postJson(tinyBase, "/v1/route", { source: 0, target: 2 });
    expect(res.status).toBe(404);
    const body = await bodyOf(res);
    expect(body["error"]).toBe("no_path");
    expect(body["source"]).toBe(0);
    expect(body["target"]).toBe(2);
  });
});

describe("/v1/closures", () => {
  it("POST replaces (never merges) and GET returns the current map", async () => {
    await resetClosures();
    const edgeA = graph.edgeId(0, 1);
    expect(edgeA).toBeGreaterThanOrEqual(0);
    const post1 = await postJson(base, "/v1/closures", {
      closures: [{ edge: edgeA, reason: "flood", perMille: 250 }],
    });
    expect(post1.status).toBe(200);
    expect(await bodyOf(post1)).toEqual({
      closures: [{ edge: edgeA, reason: "flood", perMille: 250 }],
    });

    const got1 = await get(base, "/v1/closures");
    expect(got1.status).toBe(200);
    expect(await bodyOf(got1)).toEqual({
      closures: [{ edge: edgeA, reason: "flood", perMille: 250 }],
    });

    const edgeB = graph.edgeId(1, 2);
    const post2 = await postJson(base, "/v1/closures", {
      closures: [{ edge: edgeB, reason: "crash", perMille: 100 }],
    });
    expect(post2.status).toBe(200);
    // Replaced, not accumulated: exactly one closure, the newest one.
    expect(await bodyOf(post2)).toEqual({
      closures: [{ edge: edgeB, reason: "crash", perMille: 100 }],
    });

    const got2 = await get(base, "/v1/closures");
    expect(await bodyOf(got2)).toEqual({
      closures: [{ edge: edgeB, reason: "crash", perMille: 100 }],
    });
  });

  it("a route after POST /v1/closures reflects the stored overlay", async () => {
    await resetClosures();
    const edgeIds = outEdgeIdsOf(1);
    expect(edgeIds.length).toBeGreaterThan(0);
    const blocked = await postJson(base, "/v1/closures", {
      closures: edgeIds.map((edge) => ({
        edge,
        reason: "gridlock",
        perMille: 1,
      })),
    });
    expect(blocked.status).toBe(200);

    // Every out-edge of node 1 is closed: no route can leave it.
    const stranded = await postJson(base, "/v1/route", { source: 1, target: 7 });
    expect(stranded.status).toBe(404);
    expect((await bodyOf(stranded))["error"]).toBe("no_path");

    await resetClosures();
    const recovered = await postJson(base, "/v1/route", { source: 1, target: 7 });
    expect(recovered.status).toBe(200);
  });

  it("isochrone reflects the stored overlay too", async () => {
    await resetClosures();
    const edgeIds = outEdgeIdsOf(2);
    const blocked = await postJson(base, "/v1/closures", {
      closures: edgeIds.map((edge) => ({
        edge,
        reason: "sinkhole",
        perMille: 1,
      })),
    });
    expect(blocked.status).toBe(200);

    const iso = await postJson(base, "/v1/isochrone", {
      source: 2,
      budget_ms: 1_000_000_000,
    });
    expect(iso.status).toBe(200);
    expect((await bodyOf(iso))["nodes_within_budget"] as number).toBe(1);

    await resetClosures();
  });

  it("request-level overlays on /v1/route override the stored map", async () => {
    await resetClosures();
    const edgeIds = outEdgeIdsOf(1);
    const res = await postJson(base, "/v1/route", {
      source: 1,
      target: 7,
      overlays: edgeIds.map((edge) => ({
        edge,
        reason: "per-request",
        perMille: 1,
      })),
    });
    expect(res.status).toBe(404);
    expect((await bodyOf(res))["error"]).toBe("no_path");
  });

  it("validates closure payloads with 400 invalid_request", async () => {
    await resetClosures();
    const cases: unknown[] = [
      { closures: "nope" },
      { closures: [{ edge: 1e9, reason: "x", perMille: 100 }] },
      { closures: [{ edge: -1, reason: "x", perMille: 100 }] },
      { closures: [{ edge: 0, reason: 42, perMille: 100 }] },
      { closures: [{ edge: 0, reason: "x", perMille: 0 }] },
      { closures: [{ edge: 0, reason: "x", perMille: 1001 }] },
      { closures: [{ edge: 0, reason: "x", perMille: 1.5 }] },
      { closures: [{ edge: 0, reason: "x" }] },
      {},
    ];
    for (const body of cases) {
      const res = await postJson(base, "/v1/closures", body);
      expect(res.status).toBe(400);
      expect((await bodyOf(res))["error"]).toBe("invalid_request");
    }
    const raw = await postRaw(base, "/v1/closures", "[");
    expect(raw.status).toBe(400);
    expect((await bodyOf(raw))["error"]).toBe("invalid_request");
    await resetClosures();
  });
});

describe("POST /v1/vrp", () => {
  it(
    "solves a 30-target closed tour with the Task-4 shape",
    async () => {
      const targets = Array.from({ length: 30 }, (_, i) => i + 1);
      const res = await postJson(base, "/v1/vrp", { depot: 0, targets });
      expect(res.status).toBe(200);
      const body = await bodyOf(res);
      const order = body["order"] as number[];
      const legs = body["legs"] as number[];

      expect(order[0]).toBe(0);
      expect(order[order.length - 1]).toBe(0); // closed tour
      const middle = [...order.slice(1, -1)].sort((a, b) => a - b);
      expect(middle).toEqual(targets); // every target exactly once
      expect(legs.length).toBe(order.length - 1);
      let sum = 0;
      for (const leg of legs) sum += leg;
      expect(sum).toBe(body["total_cost_ms"] as number);
      expect(Number.isSafeInteger(body["total_cost_ms"])).toBe(true);
    },
    30000 // 30 targets = ~930 Dijkstra runs on the bundled graph
  );

  it("rejects empty targets, bad depot/ids, bad capacity/vehicles with 400", async () => {
    const cases: unknown[] = [
      { depot: 0, targets: [] },
      { depot: 1e9, targets: [1] },
      { depot: 0, targets: [1.5] },
      { depot: 0, targets: [1], capacity: 0 },
      { depot: 0, targets: [1], capacity: -3 },
      { depot: 0, targets: [1], vehicles: 0 },
      { targets: [1] }, // missing depot
      { depot: 0 }, // missing targets
    ];
    for (const body of cases) {
      const res = await postJson(base, "/v1/vrp", body);
      expect(res.status).toBe(400);
      expect((await bodyOf(res))["error"]).toBe("invalid_request");
    }
  });
});

describe("POST /v1/isochrone", () => {
  it("budget_ms 0 reaches only the source node", async () => {
    await resetClosures();
    const res = await postJson(base, "/v1/isochrone", {
      source: 0,
      budget_ms: 0,
    });
    expect(res.status).toBe(200);
    const body = await bodyOf(res);
    expect(body["reachable"]).toEqual([0]);
    expect(body["nodes_within_budget"]).toBe(1);
    expect(body["max_ms"]).toBe(0);
    expect(body["reach_fraction"]).toBeGreaterThan(0);
    expect(body["reach_fraction"]).toBeLessThanOrEqual(1);
  });

  it("rejects negative and non-integer budgets with 400", async () => {
    for (const budget of [-1, -100, 0.5]) {
      const res = await postJson(base, "/v1/isochrone", {
        source: 0,
        budget_ms: budget,
      });
      expect(res.status).toBe(400);
      expect((await bodyOf(res))["error"]).toBe("invalid_request");
    }
  });

  it("rejects an out-of-range source with 400", async () => {
    const res = await postJson(base, "/v1/isochrone", {
      source: 1e9,
      budget_ms: 10,
    });
    expect(res.status).toBe(400);
    expect((await bodyOf(res))["error"]).toBe("invalid_request");
  });
});

describe("HTTP protocol errors", () => {
  it("unknown route → 404 not_found", async () => {
    const res = await get(base, "/nope");
    expect(res.status).toBe(404);
    expect((await bodyOf(res))["error"]).toBe("not_found");
  });

  it("GET /v1/route → 405 method_not_allowed", async () => {
    const res = await get(base, "/v1/route");
    expect(res.status).toBe(405);
    expect((await bodyOf(res))["error"]).toBe("method_not_allowed");
  });

  it("PUT /health → 405", async () => {
    const res = await get(base, "/health", "PUT");
    expect(res.status).toBe(405);
    expect((await bodyOf(res))["error"]).toBe("method_not_allowed");
  });

  it("DELETE /v1/closures → 405", async () => {
    const res = await get(base, "/v1/closures", "DELETE");
    expect(res.status).toBe(405);
    expect((await bodyOf(res))["error"]).toBe("method_not_allowed");
  });

  it("every error body is JSON with a non-empty error string, no stack", async () => {
    const probes: Response[] = [
      await get(base, "/nope"),
      await get(base, "/v1/route"),
      await postJson(base, "/v1/route", { source: 1e9, target: 0 }),
      await postRaw(base, "/v1/route", "not json"),
      await postJson(tinyBase, "/v1/route", { source: 0, target: 2 }),
    ];
    for (const res of probes) {
      expect(res.headers.get("content-type")).toContain("application/json");
      const text = await res.text();
      const body = JSON.parse(text) as JsonObject; // valid JSON only
      expect(typeof body["error"]).toBe("string");
      expect(body["error"] as string).toBeTruthy();
      expect(text).not.toContain("    at "); // no stack frames in any body
    }
  });
});

describe("graph immutability across closure mutations", () => {
  it("node/edge counts unchanged after 50 closure mutations (Review Focus #3)", async () => {
    await resetClosures();
    const nodesBefore = graph.nodeCount;
    const edgesBefore = graph.edgeCount;
    for (let i = 0; i < 50; i++) {
      const edge = i % graph.edgeCount;
      const res = await postJson(base, "/v1/closures", {
        closures: [{ edge, reason: `m-${i}`, perMille: 500 }],
      });
      expect(res.status).toBe(200);
    }
    expect(graph.nodeCount).toBe(nodesBefore);
    expect(graph.edgeCount).toBe(edgesBefore);
    await resetClosures();
  });
});
