/**
 * The rows of every page loaded so far, as if they were one page: the
 * cursor is the last page's, so `null` still means "that's all".
 *
 * @example loadedPages(report.data.pages).items
 */
export function loadedPages<Row>(
  pages: ReadonlyArray<{ items: readonly Row[]; next_cursor?: string | null }>
): { items: Row[]; next_cursor: string | null } {
  return {
    items: pages.flatMap((page) => page.items),
    next_cursor: pages.at(-1)?.next_cursor ?? null,
  }
}
