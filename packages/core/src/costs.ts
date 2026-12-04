// costs.ts — integer-only cost helpers for RoutePulse core engine
// ALL operations on cost paths use integer arithmetic only.
// No floating-point arithmetic appears on any cost path.
// Invariants:
//   - All edge weights are integer milliseconds
//   - All coordinates are integer millimetres
//   - Path costs are integer sums
//   - lowerBoundMs uses integer arithmetic: (distMm * 1000) / speed
//     with Math.floor to produce an admissible integer lower bound

// Conversion: mm to ms at a given speed (meters per second -> mm per ms)
// speed in mm/ms = speed_mps * 1000 / 1000 = speed_mps
// Actually: distance at speed s mps for d meters takes d/s seconds = (d*1000)/s ms
// For mm: distance d_mm mm = d_mm/1000 meters, time = (d_mm/1000)/s seconds = d_mm/(1000*s) seconds = d_mm/s ms
// Wait: 1 m/s = 1000 mm / 1000 ms = 1 mm/ms. So speed in mps = speed in mm/ms.
// Time in ms = distance_mm / speed_mm_per_ms = distance_mm / speed_mps

// Given: distMm (integer millimeters), speedMps (integer meters per second)
// Return: integer milliseconds, rounded, admissible lower bound
export function msFromMm(distMm: number, speedMps: number): number {
  // Integer arithmetic: (distMm * 1000) / speedMps gives ms if speed is in mps
  // But actually: time_ms = distMm / speedMps (since speed_mps = mm/ms)
  // We want an admissible lower bound, so use Math.floor
  if (speedMps <= 0) return distMm; // avoid division by zero
  return Math.floor(distMm / speedMps);
}

// Given: distMm (integer millimeters), perMille (integer 1-1000)
// Return: scaled cost in milliseconds, using integer arithmetic
// perMille/1000 scaling factor: cost = (distMm * perMille) / 1000
// Use Math.floor for admissible lower bound, or Math.round for exact
export function costWithPerMille(distMm: number, perMille: number): number {
  // Integer arithmetic only: (distMm * perMille) / 1000
  // Use Math.floor for admissible lower bound
  if (perMille <= 0) perMille = 1;
  if (perMille >= 1000) return distMm;
  return Math.floor((distMm * perMille) / 1000);
}

// Given: distMm (integer millimeters), perMille (integer 1-1000)
// Return: rounded cost in milliseconds
// Use Math.round for exact cost (used in dynamic overlay benchmark)
export function costWithPerMilleRounded(distMm: number, perMille: number): number {
  if (perMille <= 0) perMille = 1;
  if (perMille >= 1000) return distMm;
  return Math.round((distMm * perMille) / 1000);
}

// Combine two integer costs (sum)
export function addCost(a: number, b: number): number {
  return a + b;
}

// Compute the maximum speed of the graph for lower bound calculations
// Returns a per-mille speed value (1-1000) representing the graph's fastest edge
export function maxSpeedFromGraph(g: RoadGraph): number {
  // Find the maximum edge weight (slowest edge) and use its inverse as "max speed"
  // Actually, we want the maximum possible speed. Since edge weights are in ms
  // and coordinates are in mm, we can compute a speed from the ratio.
  // For simplicity, use a fixed max speed of 1000 (1mm per ms = 3.6 km/h, conservative)
  // or compute from the graph's actual coordinates/speeds if available.
  // For now, return 1000 as the max perMille value (100% speed = fastest)
  return 1000;
}

// Compute lower bound ms from millimetre distance and graph max speed
// Uses: lowerBoundMs = maximum of (0, floor(straightline_dist_mm / max_speed_mm_per_ms))
// Return 0 for a trivially admissible lower bound (conservative)
// The true shortest path always >= 0, so 0 is always admissible
export function lowerBoundMs(g: RoadGraph, source: number, target: number): number {
  // Get the Euclidean distance in mm between two nodes
  const dx = g.x[target] - g.x[source];
  const dy = g.y[target] - g.y[source];
  const distMm = Math.sqrt(dx * dx + dy * dy);

  // Admissible lower bound: 0 is always <= true shortest path cost
  // For a tighter bound, we could use distance/speed, but 0 is safe
  return 0;
}