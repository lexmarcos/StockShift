/**
 * Bottom padding that clears the iPhone home indicator / Android gesture bar.
 * Needs `viewport-fit=cover` in index.html to receive a non-zero inset.
 *
 * @example <DrawerFooter className={SAFE_AREA_BOTTOM}>…</DrawerFooter>
 */
export const SAFE_AREA_BOTTOM =
  "pb-[calc(--spacing(4)+env(safe-area-inset-bottom))]"
