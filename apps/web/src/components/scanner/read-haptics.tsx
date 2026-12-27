import type { Ref } from "react"

import type { ReadVerdict } from "./read-verdict"

/** Milliseconds on, off, on: a refusal is two long buzzes, felt apart from one short. */
const VIBRATION: Record<ReadVerdict, number[]> = {
  accepted: [60],
  refused: [180, 90, 180],
}
const SECOND_TAP_MS = 150

/**
 * One short buzz for a read the screen took, two long ones for a refused
 * one. Android vibrates. iPhone browsers have no vibration, but a click on a
 * switch's label gives the system's tap (iOS 17.4 to 26.4; later versions
 * may keep still): one tap or two, on `switchLabel`, the one `HapticSwitch`
 * renders. Never the only sign of a read.
 *
 * @example buzz("refused", hapticSwitch.current)
 */
export function buzz(
  verdict: ReadVerdict,
  switchLabel: HTMLElement | null
): void {
  if (typeof navigator.vibrate === "function") {
    navigator.vibrate(VIBRATION[verdict])
    return
  }
  switchLabel?.click()
  if (verdict === "refused")
    setTimeout(() => switchLabel?.click(), SECOND_TAP_MS)
}

// Not in React's types: WebKit's `<input type="checkbox" switch>`.
function markAsSwitch(input: HTMLInputElement | null): void {
  input?.setAttribute("switch", "")
}

/**
 * The unseen switch `buzz` clicks on an iPhone. It sits inside the scanner's
 * dialog, so the click never counts as one outside it (which would close it).
 *
 * @example <HapticSwitch ref={hapticSwitch} />
 */
export function HapticSwitch({ ref }: { ref: Ref<HTMLLabelElement> }) {
  return (
    <label ref={ref} hidden aria-hidden>
      Vibrar ao ler
      <input ref={markAsSwitch} type="checkbox" tabIndex={-1} />
    </label>
  )
}
