/** Seeded PRNG (mulberry32) so samples are reproducible. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Percent agreement and Cohen's kappa for two binary raters. */
export function agreement(a: boolean[], b: boolean[]): { percent: number; kappa: number } {
  if (a.length !== b.length || a.length === 0) throw new Error('need two equal, non-empty label lists');
  const n = a.length;
  const po = a.filter((x, i) => x === b[i]).length / n;
  const pa = a.filter(Boolean).length / n;
  const pb = b.filter(Boolean).length / n;
  const pe = pa * pb + (1 - pa) * (1 - pb);
  // pe === 1 means both raters gave one constant label: kappa is undefined.
  return { percent: po * 100, kappa: pe === 1 ? NaN : (po - pe) / (1 - pe) };
}
