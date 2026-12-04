// main.ts — router service entrypoint (Bun).
//
// Env:
//   ROUTER_PORT  — listening port, default 8200 (AGENTS.md port isolation).
//   GRAPH_SEED   — deterministic bundled-graph seed, default 20261205.
//
// Guarded by import.meta.main so tests and tools can import this module
// without side effects.

import { bundledGraph } from "@route-pulse/core";
import { createRouter } from "./server";

const DEFAULT_ROUTER_PORT = 8200;
const DEFAULT_GRAPH_SEED = 20261205;

function readRouterPort(): number {
  const raw = process.env.ROUTER_PORT;
  if (raw === undefined || raw === "") return DEFAULT_ROUTER_PORT;
  const port = Number(raw);
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) {
    throw new Error(`ROUTER_PORT must be an integer in [0, 65535], got: ${raw}`);
  }
  return port;
}

function readGraphSeed(): number {
  const raw = process.env.GRAPH_SEED ?? String(DEFAULT_GRAPH_SEED);
  const seed = Number(raw);
  if (!Number.isSafeInteger(seed) || seed < 0) {
    throw new Error(`GRAPH_SEED must be a non-negative safe integer, got: ${raw}`);
  }
  return seed;
}

export function startRouterServer(): ReturnType<typeof Bun.serve> {
  const seed = readGraphSeed();
  const graph = bundledGraph(seed);
  const handle = createRouter({ port: readRouterPort(), graph });
  console.log(
    `[router] listening on http://127.0.0.1:${handle.port} - graph ${graph.nodeCount} nodes / ${graph.edgeCount} edges (seed ${seed})`
  );
  return handle.server;
}

if (import.meta.main) {
  startRouterServer();
}
