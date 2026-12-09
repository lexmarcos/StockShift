// Guard test: the camera scanner (and its zxing decoder) never joins the
// login's JS; it loads when a scanner first opens.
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
    chunk("scanner-overlay.js", ["src/components/scanner/scanner-overlay.tsx"]),
  ]
}

describe("camera scanner on the login", () => {
  it("passes while the scanner stays in its own lazy chunk", () => {
    const js = initialJsOf(loginWith([]), "/entrar", LOGIN)

    expect(js.scannerModules).toEqual([])
    expect(budgetProblems(js, Number.MAX_SAFE_INTEGER)).toEqual([])
  })

  it.each([
    "src/components/scanner/scanner-overlay.tsx",
    "src/lib/barcode-decoder.ts",
    "src/lib/zxing-detector.ts",
    "node_modules/barcode-detector/dist/es/ponyfill.js",
    "node_modules/zxing-wasm/dist/es/reader/index.js",
  ])("fails when %s is bundled into the entry", (module) => {
    const js = initialJsOf(loginWith([module]), "/entrar", LOGIN)

    const [problem] = budgetProblems(js, Number.MAX_SAFE_INTEGER)

    expect(problem).toMatch(/^\/entrar loads the camera scanner module /)
    expect(problem).toContain("barcode-scanner.tsx")
  })
})
