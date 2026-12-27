// Text/background pairs of the theme must meet WCAG AA contrast (4.5:1 for
// body text) in light and dark mode. Reads the real tokens from index.css, so
// a palette change that hurts legibility fails here instead of on a phone in
// the sun.
import { readFileSync } from "node:fs"
import path from "node:path"

import { wcagContrast } from "culori"
import { describe, expect, it } from "vitest"

const MIN_TEXT_CONTRAST = 4.5
/** WCAG 1.4.11: the outline that tells a chosen button from the others. */
const MIN_OUTLINE_CONTRAST = 3

// Read from disk: vitest turns `?raw` CSS imports into "", and jsdom's URL
// class isn't accepted by node:fs.
// Comments are stripped first: a comment mentioning "--primary:" would
// otherwise parse as a declaration.
const css = readFileSync(
  path.join(import.meta.dirname, "index.css"),
  "utf8"
).replaceAll(/\/\*[\s\S]*?\*\//g, "")

/** `--name: value;` declarations inside the first block opened by `selector {`. */
function tokens(selector: string): Map<string, string> {
  const start = css.indexOf(`${selector} {`)
  if (start === -1) throw new Error(`index.css has no "${selector} {" block`)
  const body = css.slice(start, css.indexOf("}", start))
  const pairs = [...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(
    ([, name = "", value = ""]) => [name, value.trim()] as const
  )
  return new Map(pairs)
}

// [text token, background token]: what the components actually put together.
const TEXT_ON_BACKGROUND = [
  ["foreground", "background"],
  ["card-foreground", "card"],
  ["popover-foreground", "popover"],
  ["primary-foreground", "primary"],
  ["link", "background"], // link buttons, inline links
  ["link", "card"],
  ["secondary-foreground", "secondary"],
  ["muted-foreground", "background"],
  ["muted-foreground", "muted"],
  ["muted-foreground", "card"],
  ["muted-foreground", "popover"], // toast descriptions
  ["accent-foreground", "accent"],
  ["destructive", "background"], // destructive buttons and error text
  ["destructive", "card"],
  ["selected-foreground", "selected"], // pressed buttons, the current tab
  ["selected-foreground", "background"], // the current tab's label
  ["sidebar-foreground", "sidebar"],
  ["sidebar-primary-foreground", "sidebar-primary"],
  ["sidebar-accent-foreground", "sidebar-accent"],
] as const

describe.each([
  ["light", ":root"],
  ["dark", ".dark"],
])("%s theme", (_mode, selector) => {
  const theme = tokens(selector)
  const color = (name: string) => {
    const value = theme.get(name)
    if (value === undefined) throw new Error(`${selector} lacks --${name}`)
    return value
  }

  it.each(TEXT_ON_BACKGROUND)(
    "--%s on --%s is readable (WCAG AA)",
    (text, background) => {
      const ratio = wcagContrast(color(text), color(background))
      expect(
        ratio,
        `${text} on ${background}: ${ratio.toFixed(2)}:1`
      ).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST)
    }
  )

  it.each(["background", "card", "popover", "selected"])(
    "the outline of what is chosen stands out on --%s",
    (surface) => {
      expect(
        wcagContrast(color("selected-border"), color(surface))
      ).toBeGreaterThanOrEqual(MIN_OUTLINE_CONTRAST)
    }
  )
})
