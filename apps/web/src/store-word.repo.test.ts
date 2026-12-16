// A store is "loja" everywhere she reads (CLAUDE.md "Writing"): the word
// from before the product had stores must not come back on a screen.
import { globSync, readFileSync } from "node:fs"
import path from "node:path"

import { describe, expect, it } from "vitest"

const WEB = path.join(import.meta.dirname, "..")
const OLD_WORD = /dep[oó]sitos?\b/iu

/** "file:line" of every line of the app (tests aside) with the old word. */
function linesWithOldWord(files: readonly string[]): string[] {
  return files.flatMap((file) =>
    readFileSync(path.join(WEB, file), "utf8")
      .split("\n")
      .flatMap((line, index) =>
        OLD_WORD.test(line) ? [`${file}:${index + 1}`] : []
      )
  )
}

describe("the word for a store", () => {
  it("is never the old one in the app's source, page or manifest", () => {
    const sources = globSync("src/**/*.{ts,tsx}", { cwd: WEB }).filter(
      (file) => !/\.test\.tsx?$/.test(file)
    )
    // An empty glob would pass without reading anything.
    expect(sources.length).toBeGreaterThan(100)

    const files = [...sources, "index.html", "public/manifest.webmanifest"]
    expect(linesWithOldWord(files)).toEqual([])
  })

  it("is recognized with and without its accent", () => {
    expect(OLD_WORD.test("Depósito Centro")).toBe(true)
    expect(OLD_WORD.test("depositos")).toBe(true)
    expect(OLD_WORD.test("Loja Centro")).toBe(false)
  })
})
