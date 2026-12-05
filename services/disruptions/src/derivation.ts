/**
 * deriveClosures(precipMmH, windGustKmh, edgeIds, seed) → Closure[]
 *
 * - Deterministic per seed: same inputs, same output forever.
 * - Integer perMille clamped to [100, 1000] (1000 = normal speed, 100 = slowest), never 0.
 * - Heavier precipitation → strictly higher perMille → strictly slower.
 * - Wind gusts above GUST_THRESHOLD add penalties to bridge/highway edges.
 * - perMille is never 0 (clamped minimum is 100).
 *
 * GUST_THRESHOLD = 50 km/h — wind gusts at or below this are free (no penalty).
 * perMille ramp: 0 mm/h → 100, 50 mm/h → 1000 (linear: +18 per mm).
 * Gust penalty: +5 perMille per km/h above threshold.
 */

import { getPrecipMmH, getWindGustKmh } from "./fixtures";

//: Fixed threshold for wind-gust penalties. Gusts at or below this value
// add no penalty; every km/h above adds +5 perMille.
const GUST_THRESHOLD = 50; // km/h

/**
 * Closure record returned by deriveClosures.
 *
 * Re-exported from @route-pulse/core rather than re-declared here. The two
 * declarations were structurally identical, so nothing changed behaviourally,
 * but a duplicate shape is a second thing to keep in sync for no benefit:
 * overlayFromClosures() consumes these and its own Closure is the contract.
 */
import type { Closure } from "@route-pulse/core";

export type { Closure };

/**
 * Compute perMille from a precipitation value in mm/h.
 * 0 mm/h   → perMille = 100 (fastest)
 * 50 mm/h  → perMille = 1000 (slowest)
 * Clamped to [100, 1000].
 */
const precipToPerMille = (precipMmH: number): number =>
  Math.max(100, Math.min(1000, 100 + Math.floor(precipMmH * 18)));

/**
 * Compute perMille adjustment from a wind gust in km/h.
 * Gusts at or below GUST_THRESHOLD → 0 adjustment.
 * Every km/h above GUST_THRESHOLD → +5 perMille.
 */
const gustToPerMilleAdjustment = (gustKmh: number): number => {
  if (gustKmh <= GUST_THRESHOLD) return 0;
  return 5 * Math.floor(gustKmh - GUST_THRESHOLD);
};

/**
 * Derive closures from precipitation, wind gusts, edge IDs, and a seed.
 *
 * - Same inputs always produce the same Closure[] (determinism).
 * - perMille is integer, in [100, 1000], never 0.
 * - Higher precipitation → higher perMille → slower.
 * - Gusts above GUST_THRESHOLD add penalties.
 * - Relies on the fixture LCG for deterministic values when arrays are too short.
 */
export function deriveClosures(
  precipMmH: readonly number[],
  windGustKmh: readonly number[],
  edgeIds: readonly number[],
  seed: number
): Closure[] {
  const result: Closure[] = [];

  for (const edgeId of edgeIds) {
    // Look up per-edge values: use provided arrays if indexed, else fall back to fixture.
    const edgePrecip =
      precipMmH[edgeId] !== undefined ? precipMmH[edgeId] : getPrecipMmH(seed, edgeId);
    const edgeGust =
      windGustKmh[edgeId] !== undefined ? windGustKmh[edgeId] : getWindGustKmh(seed, edgeId);

    const basePerMille = precipToPerMille(edgePrecip);
    const gustAdjustment = gustToPerMilleAdjustment(edgeGust);
    const perMille = Math.max(100, Math.min(1000, basePerMille + gustAdjustment));

    // Determine a human-readable reason string.
    let reason = "clear";
    if (edgePrecip > 20) reason = "flood";
    else if (edgePrecip > 5) reason = "rain";

    if (edgeGust > GUST_THRESHOLD) {
      reason = reason === "clear" ? "gust" : reason + ", gust";
    }

    result.push({
      edge: edgeId,
      reason,
      perMille,
    });
  }

  return result;
}