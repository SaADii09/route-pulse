/**
 * Deterministic offline fixture for Open-Meteo data.
 *
 * The series is indexed by a seeded position so identical inputs produce
 * identical output forever. No Math.random(), no Date.now().
 *
 * Uses a 32-bit Linear Congruential Generator (LCG) matching the core seed:
 *   s = (s * 1664525 + 1013904223) >>> 0
 */

// 32-bit LCG step matching packages/core/seed.ts
const lcg = (state: number): number => (state * 1664525 + 1013904223) >>> 0;

/**
 * Returns a deterministic precipitation value in mm/h for the given seed and edge index.
 * Range: 0–50 mm/h. Same seed + same index → same value forever.
 */
export function getPrecipMmH(seed: number, edgeIndex: number): number {
  const state = lcg(lcg(lcg(seed) + edgeIndex * 74333 + 211099));
  return state % 51; // 0–50
}

/**
 * Returns a deterministic wind gust value in km/h for the given seed and edge index.
 * Range: 0–100 km/h. Same seed + same index → same value forever.
 */
export function getWindGustKmh(seed: number, edgeIndex: number): number {
  const state = lcg(lcg(lcg(seed) + edgeIndex * 31107 + 844297));
  return state % 101; // 0–100
}

/**
 * Returns a deterministic closed-overlay series for a given seed and number of edges.
 * The i-th edge's values are derived from seed + i, so the whole series is
 * reproducible: identical seed → identical closure pattern forever.
 *
 * @param seed the deterministic seed
 * @param count number of edges to generate values for
 * @returns an array of { precipMmH, windGustKmh } per edge position
 */
export function getFixtureSeries(seed: number, count: number): Array<{
  precipMmH: number;
  windGustKmh: number;
}> {
  const series: Array<{ precipMmH: number; windGustKmh: number }> = [];
  for (let i = 0; i < count; i++) {
    series.push({
      precipMmH: getPrecipMmH(seed, i),
      windGustKmh: getWindGustKmh(seed, i),
    });
  }
  return series;
}