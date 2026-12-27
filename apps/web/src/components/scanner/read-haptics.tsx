import type { Ref } from "react"

const READ_VIBRATION_MS = 60

/**
 * A short buzz for a read. Android vibrates. iPhone browsers have no
 * vibration, but a click on a switch's label gives the system's tap
 * (iOS 17.4 to 26.4; later versions may keep still), so `switchLabel` is
 * the one `HapticSwitch` renders. Never the only sign of a read.
 *
 * @example buzz(hapticSwitch.current)
 */
export function buzz(switchLabel: HTMLElement | null): void {
  if (typeof navigator.vibrate === "function") {
    navigator.vibrate(READ_VIBRATION_MS)
    return
  }
  switchLabel?.click()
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
