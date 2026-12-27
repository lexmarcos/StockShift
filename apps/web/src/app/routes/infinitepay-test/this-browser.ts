type BrowserFacts = { userAgent: string; installed: boolean }

/**
 * Which phone this is, and whether the page is in the installed app or in a
 * browser (temporary, see test-start.tsx).
 *
 * @example whereWords({ userAgent: navigator.userAgent, installed: isInstalled() }) // "iPhone · navegador"
 */
export function whereWords({ userAgent, installed }: BrowserFacts): string {
  const phone = /\b(?:iPhone|iPod)\b/.test(userAgent)
    ? "iPhone"
    : /\bAndroid\b/.test(userAgent)
      ? "Android"
      : "outro aparelho"
  return `${phone} · ${installed ? "app instalado" : "navegador"}`
}

/** Opened by its icon: `display: standalone` in the manifest, or iOS's own flag. */
function isInstalled(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    ("standalone" in navigator && navigator.standalone === true)
  )
}

export function thisBrowser(): string {
  return whereWords({
    userAgent: navigator.userAgent,
    installed: isInstalled(),
  })
}
