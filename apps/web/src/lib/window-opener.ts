// Thin interface over `window.open` (CLAUDE.md "Dependencies"): receipts
// open WhatsApp's link in a new tab, or the WhatsApp app on phones. Tests
// inject `FakeWindowOpener` (jsdom doesn't open windows).

/** Opens a URL outside the app. */
export interface WindowOpener {
  /** Must run inside the tap's handler, before any await: browsers block pop-ups opened later. */
  open(url: string): void
}

/** The real thing: a new tab that can't reach back into the app. */
export const browserWindowOpener: WindowOpener = {
  open(url) {
    window.open(url, "_blank", "noopener,noreferrer")
  },
}
