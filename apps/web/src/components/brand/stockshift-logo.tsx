// The mark is two stacked boxes, the top one shifted: stock that moves.
// Drawn in currentColor so it follows the text token around it.

/** @example <StockShiftMark className="size-6" /> */
export function StockShiftMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <rect x="2" y="12.5" width="13" height="9" rx="2" fill="currentColor" />
      <rect
        x="8.75"
        y="3.25"
        width="12.5"
        height="8.5"
        rx="1.75"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      />
    </svg>
  )
}

/**
 * Mark + product name. The name is real text, so it is the accessible name.
 *
 * @example <StockShiftLogo />
 */
export function StockShiftLogo() {
  return (
    <span className="inline-flex items-center gap-2 text-base font-semibold">
      <StockShiftMark className="size-6" />
      StockShift
    </span>
  )
}
