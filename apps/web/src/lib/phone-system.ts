// The one place that asks which system a device runs: `use-device-traits.ts`
// knows fingers and widths, which a tablet or a touch laptop has too, but
// InfinitePay's app only exists for Android and iPhone.

/**
 * Whether a browser's user agent is a phone's (Android or iPhone). An
 * iPad's says "Macintosh", so it counts as a computer.
 *
 * @example isPhoneSystem(navigator.userAgent)
 */
export function isPhoneSystem(userAgent: string): boolean {
  return /\b(?:Android|iPhone|iPod)\b/.test(userAgent)
}
