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
    // Optional fleet parameters. Both are validated here (absent, or a
    // positive integer); anything else is a 400 before the engine runs.
    const vehicles = parseOptionalPositiveInt(body, "vehicles");
    const capacity = parseOptionalPositiveInt(body, "capacity");

    let result: VrpResult;
    try {
      // Forward the fleet parameters only when the request carries them.
      // The three-argument call must stay bit-identical to the legacy
      // single-vehicle path, so an absent value is omitted rather than
      // passed as undefined; core itself defaults vehicles to 1 and
      // capacity to unbounded. `capacity` is positional and cannot travel
      // without a vehicle count, so a capacity-only request passes core's
      // default fleet of 1 explicitly — identical to omitting it.
      if (capacity === undefined) {
        result =
          vehicles === undefined
            ? vrp(graph, depot, targets)
            : vrp(graph, depot, targets, vehicles);
      } else if (vehicles === undefined) {
        result = vrp(graph, depot, targets, 1, capacity);
      } else {
        result = vrp(graph, depot, targets, vehicles, capacity);
      }
    } catch (error) {
      // Core failures here are request-shaped, never server faults: surface
      // the engine's own message with a typed status, no 500 and no stack.
      const message = error instanceof Error ? error.message : String(error);
      // An infeasible fleet (distinct targets exceed vehicles * capacity)
      // is a bad request, not a missing path: the caller asked for a split
      // the capacity cannot serve, so 400 invalid_request and the engine's
      // real message, distinct from the 404 no_path an unreachable leg
      // earns below.
      if (message.includes("capacity too small")) {
        return Response.json(
          { error: "invalid_request", message },
          { status: 400 }
        );
      }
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
