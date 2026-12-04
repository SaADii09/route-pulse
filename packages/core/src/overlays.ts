// overlays.ts — query-time cost overlays for the RoutePulse core engine.
//
// An EdgeCost overlays per-edge speed factors (per-mille) and closures on
// top of the base graph WITHOUT holding any reference to the graph: it is
// keyed purely by edge id, so it cannot read or mutate graph state. This
// is what keeps a finalized RoadGraph immutable across queries and is what
// licenses the static-vs-dynamic benchmark comparison (same graph object,
// different overlays).

export interface EdgeCost {
  /** Effective cost factor in per-mille (1000 = unchanged) for an edge id. */
  perMille(edgeId: number): number;
  /** Whether the edge id is fully closed (must not be traversed). */
  blocked(edgeId: number): boolean;
  /** Number of overlays/closures represented. 0 for the empty overlay. */
  readonly size: number;
}

/**
 * The zero overlay: every edge at per-mille 1000 (no scaling) and nothing
 * blocked. The searches treat it as the static baseline case; its existence
 * with size === 0 is what licenses the static-vs-dynamic benchmark
 * comparison, because running with emptyOverlay() is bit-identical to
 * running with no overlay at all.
 */
export function emptyOverlay(): EdgeCost {
  return {
    perMille: (_edgeId: number): number => 1000,
    blocked: (_edgeId: number): boolean => false,
    size: 0,
  };
}

/**
 * A closure applied to one edge: the edge id, a human-readable reason, and
 * the remaining capacity as a per-mille factor (1..1000).
 */
export interface Closure {
  readonly edge: number;
  readonly reason: string;
  readonly perMille: number;
}

/**
 * Build an overlay from closures. Edges named by a closure get that
 * closure's perMille; every other edge stays at 1000 (no scaling). Only
 * closed edges report blocked() === true. When several closures name the
 * same edge, the last one in the array wins.
 */
export function overlayFromClosures(closures: readonly Closure[]): EdgeCost {
  const blockedSet = new Set<number>();
  const perMilleMap = new Map<number, number>();

  for (const c of closures) {
    blockedSet.add(c.edge);
    perMilleMap.set(c.edge, c.perMille);
  }

  return {
    perMille: (edgeId: number): number => {
      const pm = perMilleMap.get(edgeId);
      return pm === undefined ? 1000 : pm;
    },
    blocked: (edgeId: number): boolean => blockedSet.has(edgeId),
    size: closures.length,
  };
}
