/**
 * Named fake for `window.matchMedia`: tests decide which queries match and can
 * flip them at runtime to simulate rotating or resizing a device.
 *
 * @example
 * const media = FakeMediaQueries.install({ "(pointer: coarse)": true })
 * media.set("(pointer: coarse)", false)
 */
export class FakeMediaQueries {
  private readonly matching = new Map<string, boolean>()
  private readonly lists = new Map<string, FakeMediaQueryList>()

  static install(initial: Record<string, boolean>): FakeMediaQueries {
    const fake = new FakeMediaQueries()
    for (const [query, matches] of Object.entries(initial)) {
      fake.matching.set(query, matches)
    }
    window.matchMedia = (query: string) => fake.listFor(query)
    return fake
  }

  set(query: string, matches: boolean): void {
    this.matching.set(query, matches)
    this.lists.get(query)?.dispatchEvent(new Event("change"))
  }

  matches(query: string): boolean {
    return this.matching.get(query) ?? false
  }

  private listFor(query: string): FakeMediaQueryList {
    const list = this.lists.get(query) ?? new FakeMediaQueryList(query, this)
    this.lists.set(query, list)
    return list
  }
}

class FakeMediaQueryList extends EventTarget implements MediaQueryList {
  onchange = null
  readonly media: string
  private readonly source: FakeMediaQueries

  constructor(media: string, source: FakeMediaQueries) {
    super()
    this.media = media
    this.source = source
  }

  get matches(): boolean {
    return this.source.matches(this.media)
  }

  // Deprecated API; React and our hooks only use addEventListener.
  addListener(): void {}
  removeListener(): void {}
}
