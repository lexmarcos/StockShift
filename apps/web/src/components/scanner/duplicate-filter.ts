/**
 * Lets a code through once while it stays in view. The camera reads the same
 * barcode several times a second; each sighting renews its window, so the
 * code counts again only after being out of view for `windowMs`.
 *
 * @example
 * const filter = new DuplicateFilter(2000)
 * filter.isNew("ean_13:7891234567895", 0)    // true
 * filter.isNew("ean_13:7891234567895", 500)  // false (still in view)
 * filter.isNew("ean_13:7891234567895", 3000) // true (gone for 2.5 s)
 */
export class DuplicateFilter {
  private readonly lastSeen = new Map<string, number>()
  private readonly windowMs: number

  constructor(windowMs: number) {
    this.windowMs = windowMs
  }

  isNew(key: string, now: number): boolean {
    const previous = this.lastSeen.get(key)
    this.lastSeen.set(key, now)
    return previous === undefined || now - previous >= this.windowMs
  }
}
