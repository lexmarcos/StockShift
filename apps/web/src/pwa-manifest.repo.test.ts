// The installable app (CLAUDE.md "PWA"): the manifest says what Android and
// desktop Chrome need to install it, the icons it names exist at the sizes
// it claims, iPhone gets its own icon and tags, and the colors follow the
// theme tokens in index.css.
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"

import { formatHex } from "culori"
import { describe, expect, it } from "vitest"
import { z } from "zod"

const WEB = path.join(import.meta.dirname, "..")
const PUBLIC = path.join(WEB, "public")

// Parsed, not cast: a typo in the JSON fails here naming the field.
const manifestSchema = z.looseObject({
  background_color: z.string(),
  icons: z.array(
    z.object({
      src: z.string(),
      sizes: z.string(),
      type: z.string(),
      purpose: z.string(),
    })
  ),
})

function readManifest() {
  return manifestSchema.parse(
    JSON.parse(readFileSync(path.join(PUBLIC, "manifest.webmanifest"), "utf8"))
  )
}

const manifest = readManifest()
const indexHtml = readFileSync(path.join(WEB, "index.html"), "utf8")
const css = readFileSync(path.join(WEB, "src/index.css"), "utf8")

/** Width, height and color type from a PNG's IHDR chunk. */
function pngHeader(publicPath: string) {
  const file = path.join(PUBLIC, publicPath)
  if (!existsSync(file))
    throw new Error(`missing icon file public${publicPath}`)
  const bytes = readFileSync(file)
  if (bytes.toString("ascii", 12, 16) !== "IHDR") {
    throw new Error(`public${publicPath} is not a PNG`)
  }
  return {
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
    // 2 = RGB (opaque), 6 = RGBA
    hasAlpha: bytes[25] === 6 || bytes[25] === 4,
  }
}

/** `--background` of the light (`:root`) or dark (`.dark`) theme, as hex. */
function backgroundToken(selector: ":root" | ".dark"): string {
  const block = css.slice(css.indexOf(`${selector} {`))
  const value = /--background:\s*([^;]+);/.exec(block)?.[1]
  const hex = value === undefined ? undefined : formatHex(value)
  if (!hex) throw new Error(`index.css: no --background in ${selector}`)
  return hex
}

function metaContent(name: string, media?: string): string | undefined {
  const mediaPart = media ? `\\s+media="${media.replace(/[()]/g, "\\$&")}"` : ""
  const pattern = new RegExp(
    `<meta\\s+name="${name}"\\s+content="([^"]+)"${mediaPart}`
  )
  return pattern.exec(indexHtml.replaceAll(/\s+/g, " "))?.[1]
}

describe("web app manifest", () => {
  it("installs as a standalone pt-BR app named StockShift", () => {
    expect(manifest).toMatchObject({
      name: "StockShift",
      short_name: "StockShift",
      lang: "pt-BR",
      start_url: "/",
      scope: "/",
      display: "standalone",
    })
  })

  it("is linked from index.html", () => {
    expect(indexHtml).toContain(
      '<link rel="manifest" href="/manifest.webmanifest" />'
    )
  })

  it("uses the light theme's background for the splash", () => {
    expect(manifest.background_color).toBe(backgroundToken(":root"))
  })

  // Chrome paints Android's navigation bar with it, in dark mode too: a white
  // strip under the dark app. Without it the bar follows the phone's theme.
  it("has no theme_color, a single color for light and dark", () => {
    expect(manifest).not.toHaveProperty("theme_color")
  })

  it("has 192 and 512 px icons, plain and maskable", () => {
    const have = manifest.icons.map((icon) => `${icon.sizes} ${icon.purpose}`)

    expect(have.toSorted()).toEqual([
      "192x192 any",
      "192x192 maskable",
      "512x512 any",
      "512x512 maskable",
    ])
  })

  it.each(manifest.icons)("$src is a PNG of $sizes", (icon) => {
    const { width, height, hasAlpha } = pngHeader(icon.src)

    expect(icon.type).toBe("image/png")
    expect(`${width}x${height}`).toBe(icon.sizes)
    // Maskable icons fill the whole square: transparency would show as a hole.
    if (icon.purpose === "maskable") expect(hasAlpha).toBe(false)
  })
})

describe("iPhone home screen", () => {
  it("has an opaque 180 px apple-touch-icon (iOS paints transparency black)", () => {
    const href = /<link rel="apple-touch-icon" href="([^"]+)"/.exec(
      indexHtml
    )?.[1]
    expect(href).toBeDefined()

    expect(pngHeader(href ?? "")).toEqual({
      width: 180,
      height: 180,
      hasAlpha: false,
    })
  })

  it("names the app and keeps the status bar readable", () => {
    expect(metaContent("apple-mobile-web-app-title")).toBe("StockShift")
    expect(metaContent("apple-mobile-web-app-status-bar-style")).toBe("default")
  })
})

describe("browser theme color", () => {
  it("follows the light and dark backgrounds", () => {
    expect(metaContent("theme-color", "(prefers-color-scheme: light)")).toBe(
      backgroundToken(":root")
    )
    expect(metaContent("theme-color", "(prefers-color-scheme: dark)")).toBe(
      backgroundToken(".dark")
    )
  })
})
