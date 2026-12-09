// Deterministic pseudo-random input for property-style tests: the same seed
// gives the same cases on every run (tests stay repeatable, F.I.R.S.T.).

/**
 * mulberry32: a tiny, well-mixed 32-bit generator. Returns numbers in [0, 1).
 *
 * @example const next = seededRandom(42); next() // 0.6011…
 */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * `count` random digit strings of `length`, from `seed`.
 *
 * @example seededDigits(12, 3, 1) // ["604…", …]
 */
export function seededDigits(
  length: number,
  count: number,
  seed: number
): string[] {
  const next = seededRandom(seed)
  return Array.from({ length: count }, () =>
    Array.from({ length }, () => Math.floor(next() * 10)).join("")
  )
}

/**
 * `count` random integers in [0, max], from `seed`.
 *
 * @example seededIntegers(100, 5, 7)
 */
export function seededIntegers(
  max: number,
  count: number,
  seed: number
): number[] {
  const next = seededRandom(seed)
  return Array.from({ length: count }, () => Math.floor(next() * (max + 1)))
}
