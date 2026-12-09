import { useMediaQuery } from "@/hooks/use-media-query"

// Mobile-first rules (CLAUDE.md "Mobile first"): controls follow the input
// device, overlays and layout follow the viewport width.

/** Primary pointer is a finger (phones, tablets). Drives native selects and action sheets. */
export const COARSE_POINTER_QUERY = "(pointer: coarse)"

/** Below Tailwind `md` (768px): overlays become bottom drawers. */
export const COMPACT_VIEWPORT_QUERY = "(max-width: 767px)"

/** Below Tailwind `lg` (1024px): navigation is a bottom tab bar instead of a sidebar. */
export const TAB_BAR_VIEWPORT_QUERY = "(max-width: 1023px)"

/**
 * True when the user is touching, not pointing.
 *
 * @example const native = useCoarsePointer() // render <select> when true
 */
export function useCoarsePointer(): boolean {
  return useMediaQuery(COARSE_POINTER_QUERY)
}

/**
 * True on phone-sized viewports.
 *
 * @example const asDrawer = useCompactViewport()
 */
export function useCompactViewport(): boolean {
  return useMediaQuery(COMPACT_VIEWPORT_QUERY)
}

/**
 * True below `lg`: navigation is the bottom tab bar, not the sidebar.
 *
 * @example const tabBar = useTabBarViewport()
 */
export function useTabBarViewport(): boolean {
  return useMediaQuery(TAB_BAR_VIEWPORT_QUERY)
}
