// seed.ts — 32-bit LCG deterministic generator
// State: s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296
// Returns a float in [0, 1). Same seed → bit-identical sequence.

export function lcg(seed: number): () => number {
  // Ensure seed is a proper 32-bit integer
  let s = seed >>> 0;
  return function () {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}