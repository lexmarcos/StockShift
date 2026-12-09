/**
 * Loads the label generator's lazy chunks (overlay, QR encoder, PDF writer)
 * ahead of the tests that open it: cold, they could outlast the first
 * `findBy*` on a busy machine (like `preloadCatalogRoutes`).
 *
 * @example beforeAll(preloadLabelChunks)
 */
export async function preloadLabelChunks(): Promise<void> {
  await Promise.all([
    import("@/components/labels/print-labels-overlay"),
    import("@/lib/qr-code"),
    import("@/lib/label-pdf"),
  ])
}
