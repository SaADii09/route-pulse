// routes.ts — minimal typed HTTP router + request-body validation helpers.
//
// Design notes:
//  - Exact method + path matching (the router API is a fixed, small surface).
//    A path registered with at least one method but hit with another returns
//    405; a completely unknown path returns 404 not_found.
//  - Every error is carried as an HttpError with a stable machine code so the
//    server can render `{ error: code, message? }` — never a stack trace.
//  - Validation uses Number.isSafeInteger for every id/cost field, per the
//    plan's hostile-body requirements (Review Focus #4).

import type { Closure, RoadGraph } from "@route-pulse/core";

export interface RequestContext {
  readonly request: Request;
  readonly url: URL;
}

export type HttpHandler = (ctx: RequestContext) => Response | Promise<Response>;

/**
 * An error with an HTTP status and a stable machine code. The server renders
 * it as `{ error: code, message }` JSON — the message is a validation string
 * produced by this module, never an exception stack.
 */
export class HttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
  }
}

/** A 400 invalid_request error with a human-readable validation message. */
export function invalidRequest(message: string): HttpError {
  return new HttpError(400, "invalid_request", message);
}

/** Render an HttpError as a typed JSON response (no stack traces). */
export function errorResponse(err: HttpError): Response {
  const body: { error: string; message?: string } = { error: err.code };
  if (err.message.length > 0) {
    body.message = err.message;
  }
  return Response.json(body, { status: err.status });
}

/**
 * Route table with exact method + path matching. `handle` never throws for
 * routing misses: it returns typed 404/405 responses instead.
 */
export class HttpRouter {
  private readonly handlers = new Map<string, HttpHandler>();
  private readonly methodsByPath = new Map<string, Set<string>>();

  get(path: string, handler: HttpHandler): void {
    this.register("GET", path, handler);
  }

  post(path: string, handler: HttpHandler): void {
    this.register("POST", path, handler);
  }

  private register(method: string, path: string, handler: HttpHandler): void {
    this.handlers.set(`${method} ${path}`, handler);
    const known = this.methodsByPath.get(path);
    if (known !== undefined) {
      known.add(method);
    } else {
      this.methodsByPath.set(path, new Set<string>([method]));
    }
  }

  async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();

    const handler = this.handlers.get(`${method} ${path}`);
    if (handler !== undefined) {
      return await handler({ request, url });
    }

    const known = this.methodsByPath.get(path);
    if (known !== undefined && known.size > 0) {
      return errorResponse(new HttpError(405, "method_not_allowed", ""));
    }
    return errorResponse(new HttpError(404, "not_found", ""));
  }
}

/**
 * Parse the request body as a JSON object. Malformed JSON, arrays, and
 * non-object bodies all raise a 400 invalid_request HttpError.
 */
export async function parseJsonObject(
  request: Request
): Promise<Record<string, unknown>> {
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    throw invalidRequest("request body is not valid JSON");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw invalidRequest("request body must be a JSON object");
  }
  return parsed as Record<string, unknown>;
}

function requiredField(body: Record<string, unknown>, key: string): unknown {
  const value = body[key];
  if (value === undefined) {
    throw invalidRequest(`missing required field "${key}"`);
  }
  return value;
}

/** Validate a required safe-integer node id in [0, nodeCount). */
export function parseNodeId(
  body: Record<string, unknown>,
  key: string,
  nodeCount: number
): number {
  const value = requiredField(body, key);
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw invalidRequest(`field "${key}" must be a safe integer node id`);
  }
  if (value < 0 || value >= nodeCount) {
    throw invalidRequest(
      `field "${key}" node id ${value} out of range [0, ${nodeCount})`
    );
  }
  return value;
}

/** Validate a required array of node ids, each in [0, nodeCount). */
export function parseNodeIdArray(
  body: Record<string, unknown>,
  key: string,
  nodeCount: number,
  minLength: number
): number[] {
  const value = requiredField(body, key);
  if (!Array.isArray(value)) {
    throw invalidRequest(`field "${key}" must be an array of node ids`);
  }
  if (value.length < minLength) {
    throw invalidRequest(
      `field "${key}" must contain at least ${minLength} node id(s)`
    );
  }
  const out: number[] = [];
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    if (typeof item !== "number" || !Number.isSafeInteger(item)) {
      throw invalidRequest(`field "${key}"[${i}] must be a safe integer node id`);
    }
    if (item < 0 || item >= nodeCount) {
      throw invalidRequest(
        `field "${key}"[${i}] node id ${item} out of range [0, ${nodeCount})`
      );
    }
    out.push(item);
  }
  return out;
}

/**
 * An optional positive integer field (>= 1). Absent is fine; present but
 * zero, negative, fractional or non-numeric is a 400.
 */
export function parseOptionalPositiveInt(
  body: Record<string, unknown>,
  key: string
): number | undefined {
  const value = body[key];
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw invalidRequest(
      `field "${key}" must be a positive integer when present`
    );
  }
  return value;
}

export type Algorithm = "dijkstra" | "astar" | "bidirectional";

/** Optional algorithm name; anything other than the three known names is a 400. */
export function parseOptionalAlgorithm(
  body: Record<string, unknown>
): Algorithm | undefined {
  const value = body["algorithm"];
  if (value === undefined) return undefined;
  if (value === "dijkstra" || value === "astar" || value === "bidirectional") {
    return value;
  }
  throw invalidRequest(
    'field "algorithm" must be one of "dijkstra", "astar", "bidirectional"'
  );
}

/** Validate a required budget_ms: safe integer >= 0 (0 is valid). */
export function parseBudgetMs(body: Record<string, unknown>): number {
  const value = requiredField(body, "budget_ms");
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw invalidRequest('field "budget_ms" must be a safe integer');
  }
  if (value < 0) {
    throw invalidRequest('field "budget_ms" must be >= 0');
  }
  return value;
}

/**
 * Validate an array of closures (the core `Closure` shape). Accepts the
 * per-mille factor under either `perMille` (core spelling) or `per_mille`
 * (API-doc spelling); echoes the core spelling. Every closure edge must be a
 * safe integer in [0, edgeCount) and perMille an integer in [1, 1000].
 */
export function parseClosures(value: unknown, graph: RoadGraph): Closure[] {
  if (value === undefined) {
    throw invalidRequest('missing required field "closures"');
  }
  if (!Array.isArray(value)) {
    throw invalidRequest('field "closures" must be an array');
  }
  const out: Closure[] = [];
  for (let i = 0; i < value.length; i++) {
    const raw = value[i];
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      throw invalidRequest(`closures[${i}] must be an object`);
    }
    const entry = raw as Record<string, unknown>;

    const edge = entry["edge"];
    if (typeof edge !== "number" || !Number.isSafeInteger(edge)) {
      throw invalidRequest(`closures[${i}].edge must be a safe integer edge id`);
    }
    if (edge < 0 || edge >= graph.edgeCount) {
      throw invalidRequest(
        `closures[${i}].edge ${edge} out of range [0, ${graph.edgeCount})`
      );
    }

    const reason = entry["reason"];
    if (typeof reason !== "string") {
      throw invalidRequest(`closures[${i}].reason must be a string`);
    }

    const perMille =
      entry["perMille"] === undefined ? entry["per_mille"] : entry["perMille"];
    if (typeof perMille !== "number" || !Number.isSafeInteger(perMille)) {
      throw invalidRequest(
        `closures[${i}].perMille must be a safe integer per-mille factor`
      );
    }
    if (perMille < 1 || perMille > 1000) {
      throw invalidRequest(`closures[${i}].perMille must be in [1, 1000]`);
    }

    out.push({ edge, reason, perMille });
  }
  return out;
}
