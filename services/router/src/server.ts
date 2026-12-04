// server.ts — RoutePulse Bun HTTP API over the @route-pulse/core engine.
//
// Endpoints (see the plan, Task "services/router"):
//   GET  /health        → { status, graph: { nodes, edges }, uptime_ms }
//   POST /v1/route      → { distance_mm, duration_ms, path, algorithm } | 404 no_path
//   POST /v1/vrp        → { order, total_cost_ms, legs }
//   POST /v1/isochrone  → { reachable, reach_fraction, max_ms, nodes_within_budget }
//   GET  /v1/closures   → { closures: [...] }   (current overlay map)
//   POST /v1/closures   → { closures: [...] }   (REPLACES the map, never merges)
//
// Overlay semantics: POST /v1/closures sets server state used by every query
// that does not carry its own request-level `overlays` array. Closures are
// applied at query time via the core EdgeCost overlay — the base graph is
// never mutated. Every response is JSON with the proper Content-Type, and no
// error body ever contains a stack trace.

import {
  astar,
  bidirectionalDijkstra,
  dijkstra,
  isochrone,
  overlayFromClosures,
  vrp,
  type Closure,
  type EdgeCost,
  type RoadGraph,
  type VrpResult,
} from "@route-pulse/core";
import {
  HttpError,
  HttpRouter,
  errorResponse,
  invalidRequest,
  parseBudgetMs,
  parseClosures,
  parseJsonObject,
  parseNodeId,
  parseNodeIdArray,
  parseOptionalAlgorithm,
  parseOptionalPositiveInt,
  type Algorithm,
} from "./routes";

export interface RouterConfig {
  /** Requested port; 0 lets the OS assign an ephemeral port (use in tests). */
  readonly port: number;
  readonly graph: RoadGraph;
}

export interface RouterHandle {
  readonly server: ReturnType<typeof Bun.serve>;
  /** The port the server actually bound (resolved after serve). */
  readonly port: number;
}

export function createRouter(config: RouterConfig): RouterHandle {
  const graph = config.graph;
  const startedAtMs = Date.now();

  // Current server-side closure map. Replaced wholesale by POST /v1/closures.
  let currentClosures: Closure[] = [];

  const storedOverlay = (): EdgeCost => overlayFromClosures(currentClosures);

  /**
   * The overlay a query runs under: a request-level `overlays` array (even an
   * empty one) replaces the stored map for that request; when the field is
   * absent the stored map applies.
   */
  const resolveOverlay = (body: Record<string, unknown>): EdgeCost => {
    const raw = body["overlays"];
    if (raw === undefined) {
      return storedOverlay();
    }
    return overlayFromClosures(parseClosures(raw, graph));
  };

  const runRoute = (
    algorithm: Algorithm,
    source: number,
    target: number,
    overlay: EdgeCost
  ) => {
    switch (algorithm) {
      case "dijkstra":
        return dijkstra(graph, source, target, overlay);
      case "astar":
        return astar(graph, source, target, overlay);
      case "bidirectional":
        return bidirectionalDijkstra(graph, source, target, overlay);
    }
  };

  const router = new HttpRouter();

  router.get("/health", () => {
    // Real clock read at request time — never a frozen value.
    return Response.json(
      {
        status: "ok",
        graph: { nodes: graph.nodeCount, edges: graph.edgeCount },
        uptime_ms: Date.now() - startedAtMs,
      },
      { status: 200 }
    );
  });

  router.post("/v1/route", async (ctx) => {
    const body = await parseJsonObject(ctx.request);
    const source = parseNodeId(body, "source", graph.nodeCount);
    const target = parseNodeId(body, "target", graph.nodeCount);
    const algorithm = parseOptionalAlgorithm(body) ?? "dijkstra";
    const overlay = resolveOverlay(body);

    const result = runRoute(algorithm, source, target, overlay);
    if (result === null) {
      return Response.json({ error: "no_path", source, target }, { status: 404 });
    }
    return Response.json(
      {
        distance_mm: result.distanceMm,
        duration_ms: result.durationMs,
        path: result.path,
        algorithm: result.algorithm,
      },
      { status: 200 }
    );
  });

  router.post("/v1/vrp", async (ctx) => {
    const body = await parseJsonObject(ctx.request);
    const depot = parseNodeId(body, "depot", graph.nodeCount);
    const targets = parseNodeIdArray(body, "targets", graph.nodeCount, 1);
    // Accepted and validated per the API contract; the current core vrp
    // engine solves the single-vehicle tour and does not take these yet.
    parseOptionalPositiveInt(body, "vehicles");
    parseOptionalPositiveInt(body, "capacity");

    let result: VrpResult;
    try {
      result = vrp(graph, depot, targets);
    } catch (error) {
      // After the validation above the only core throw left is an
      // unreachable leg — surface it as a typed 404, not a 500.
      const message = error instanceof Error ? error.message : String(error);
      return Response.json(
        { error: "no_path", message },
        { status: 404 }
      );
    }
    return Response.json(
      {
        order: result.order,
        total_cost_ms: result.totalCostMs,
        legs: result.legs,
      },
      { status: 200 }
    );
  });

  router.post("/v1/isochrone", async (ctx) => {
    const body = await parseJsonObject(ctx.request);
    const source = parseNodeId(body, "source", graph.nodeCount);
    const budgetMs = parseBudgetMs(body);
    const result = isochrone(graph, source, budgetMs, storedOverlay());
    return Response.json(
      {
        reachable: result.reachable,
        reach_fraction: result.reachFraction,
        max_ms: result.maxMs,
        nodes_within_budget: result.nodesWithinBudget,
      },
      { status: 200 }
    );
  });

  router.get("/v1/closures", () => {
    return Response.json({ closures: currentClosures }, { status: 200 });
  });

  router.post("/v1/closures", async (ctx) => {
    const body = await parseJsonObject(ctx.request);
    const next = parseClosures(body["closures"], graph);
    // Replace, never merge-accumulate.
    currentClosures = next;
    return Response.json({ closures: currentClosures }, { status: 200 });
  });

  const server = Bun.serve({
    port: config.port,
    fetch: async (request: Request): Promise<Response> => {
      try {
        return await router.handle(request);
      } catch (error) {
        if (error instanceof HttpError) {
          return errorResponse(error);
        }
        // Unexpected engine failure: typed 500, never a stack trace.
        return Response.json({ error: "internal_error" }, { status: 500 });
      }
    },
  });

  const assignedPort = server.port;
  if (assignedPort === undefined) {
    void server.stop(true);
    throw new Error(
      `createRouter: Bun.serve did not report an assigned port (requested ${config.port})`
    );
  }
  return { server, port: assignedPort };
}
