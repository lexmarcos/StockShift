import { readFileSync } from "node:fs"
import { resolve } from "node:path"

import { expect, it } from "vitest"

// The first visit of a browser without our service worker brings the whole
// query to the web server: it must keep no access log.
it("the web server logs no address", () => {
  const caddyfile = readFileSync(
    resolve(import.meta.dirname, "../../../../../../deploy/web.Caddyfile"),
    "utf8"
  )
  const directives = caddyfile
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => !line.startsWith("#"))

  expect(directives.filter((line) => /^(log|debug)\b/.test(line))).toEqual([])
})
