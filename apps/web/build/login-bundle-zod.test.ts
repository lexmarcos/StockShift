// Guard test: the full zod build never joins the login's JS; the files it
// loads import "zod/mini" (the two share zod/v4/core, which may be there).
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
    chunk("schemas.js", ["node_modules/zod/v4/classic/schemas.js"]),
  ]
}

describe("zod on the login", () => {
  it("allows zod/mini, the core it shares and the form resolver", () => {
    const js = initialJsOf(
      loginWith([
        "node_modules/zod/v4/mini/schemas.js",
        "node_modules/zod/v4/core/schemas.js",
        "node_modules/@hookform/resolvers/zod/dist/zod.mjs",
      ]),
      "/entrar",
      LOGIN
    )

    expect(js.fullZodModules).toEqual([])
    expect(budgetProblems(js, Number.MAX_SAFE_INTEGER)).toEqual([])
  })

  it.each([
    "node_modules/zod/v4/classic/schemas.js",
    "node_modules/zod/v4/locales/en.js",
    "node_modules/zod/v4/core/to-json-schema.js",
    "node_modules/zod/v4/core/json-schema-processors.js",
  ])("fails when %s is bundled into the entry", (module) => {
    const js = initialJsOf(loginWith([module]), "/entrar", LOGIN)

    const [problem] = budgetProblems(js, Number.MAX_SAFE_INTEGER)

    expect(problem).toMatch(/^\/entrar loads the full zod module /)
    expect(problem).toContain(module)
    expect(problem).toContain('import "zod/mini"')
  })
})
