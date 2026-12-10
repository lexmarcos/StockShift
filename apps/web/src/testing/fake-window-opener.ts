import type { WindowOpener } from "@/lib/window-opener"

/**
 * `window.open` for tests (jsdom opens nothing): records every URL, in order.
 *
 * @example const opener = new FakeWindowOpener(); …; expect(opener.opened).toEqual([url])
 */
export class FakeWindowOpener implements WindowOpener {
  readonly opened: string[] = []

  open(url: string): void {
    this.opened.push(url)
  }
}
