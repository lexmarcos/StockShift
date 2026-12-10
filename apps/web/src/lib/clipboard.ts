/**
 * Copies `text`; false when the browser can't (no Clipboard API over plain
 * HTTP on a LAN address, or permission refused). Callers then show the text
 * selectable, to copy by hand.
 *
 * @example if (!(await copyText(password))) showManualHint()
 */
export async function copyText(text: string): Promise<boolean> {
  // A missing Clipboard API (plain HTTP) throws here too: lib.dom types it
  // as always present, so the catch is the check.
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}
