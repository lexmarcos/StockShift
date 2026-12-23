// Guard test: the label generator (QR encoder, PDF writer, the roll
// printer's raster and Bluetooth library) never joins the login's JS; it
// loads when "Imprimir etiquetas" is first pressed.
import { describe, expect, it } from "vitest"

import {
  budgetProblems,
  initialJsOf,
  type BuiltChunk,
} from "./login-bundle-budget.ts"

const ROOT = "/repo/apps/web"
const LOGIN = "src/app/routes/auth/login.tsx"

function chunk(
  fileName: string,
  moduleIds: string[],
  extra: Partial<BuiltChunk> = {}
): BuiltChunk {
  return {
    fileName,
    isEntry: false,
    facadeModuleId: null,
    imports: [],
    code: `/* ${fileName} */`,
    modules: Object.fromEntries(
      moduleIds.map((id) => [`${ROOT}/${id}`, { renderedLength: 10 }])
    ),
    ...extra,
  }
}

function loginWith(entryModules: string[]): BuiltChunk[] {
  return [
    chunk("index.js", ["src/main.tsx", ...entryModules], { isEntry: true }),
    chunk("login.js", [LOGIN], { facadeModuleId: `${ROOT}/${LOGIN}` }),
    chunk("label-pdf.js", [
      "src/lib/label-pdf.ts",
      "node_modules/jspdf/dist/jspdf.es.min.js",
    ]),
    chunk("niimbot-printer.js", [
      "src/components/labels/niimbot-printer.ts",
      "node_modules/@mmote/niimbluelib/dist/cjs/index.js",
    ]),
  ]
}

describe("label generator on the login", () => {
  it("passes while the generator stays in its own lazy chunks", () => {
    const js = initialJsOf(loginWith([]), "/entrar", LOGIN)

    expect(js.labelModules).toEqual([])
    expect(budgetProblems(js, Number.MAX_SAFE_INTEGER)).toEqual([])
  })

  it.each([
    "src/components/labels/print-labels.tsx",
    "src/components/labels/label-layouts.ts",
    "src/lib/qr-code.ts",
    "src/lib/label-pdf.ts",
    "src/lib/page-drawing.ts",
    "src/lib/standard-font-metrics.ts",
    "node_modules/lean-qr/index.mjs",
    "node_modules/jspdf/dist/jspdf.es.min.js",
    "node_modules/fflate/esm/browser.js",
    "src/components/labels/niimbot-printer.ts",
    "src/components/labels/roll-raster.ts",
    "src/components/labels/bitmap-png.ts",
    "node_modules/@mmote/niimbluelib/dist/cjs/index.js",
    "node_modules/@mmote/niimbluelib/dist/cjs/client/bluetooth_impl.js",
    "node_modules/async-mutex/index.mjs",
    "node_modules/crc-32/crc32.js",
    "node_modules/eventemitter3/index.mjs",
  ])("fails when %s is bundled into the entry", (module) => {
    const js = initialJsOf(loginWith([module]), "/entrar", LOGIN)

    const [problem] = budgetProblems(js, Number.MAX_SAFE_INTEGER)

    expect(problem).toMatch(/^\/entrar loads the label generator module /)
    expect(problem).toContain("print-labels.tsx")
  })
})
