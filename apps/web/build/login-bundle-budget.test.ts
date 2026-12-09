// Guard test for the login bundle budget: each case tries to break it.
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
  parts: Partial<BuiltChunk> & { moduleIds?: string[] } = {}
): BuiltChunk {
  const { moduleIds = [], ...rest } = parts
  return {
    fileName,
    isEntry: false,
    facadeModuleId: null,
    imports: [],
    code: `/* ${fileName} */`,
    modules: Object.fromEntries(
      moduleIds.map((id) => [`${ROOT}/${id}`, { renderedLength: 10 }])
    ),
    ...rest,
  }
}

function app(extra: BuiltChunk[] = []): BuiltChunk[] {
  return [
    chunk("index.js", {
      isEntry: true,
      imports: ["vendor.js"],
      moduleIds: ["src/main.tsx"],
    }),
    chunk("vendor.js"),
    chunk("login.js", {
      facadeModuleId: `${ROOT}/${LOGIN}`,
      imports: ["form.js"],
      moduleIds: [LOGIN],
    }),
    chunk("form.js"),
    chunk("app-shell.js", {
      moduleIds: ["src/components/layouts/app-shell.tsx"],
    }),
    ...extra,
  ]
}

describe("initialJsOf", () => {
  it("counts the entry, the route and their static imports only", () => {
    const js = initialJsOf(app(), "/entrar", LOGIN)

    expect(js.files.toSorted()).toEqual([
      "form.js",
      "index.js",
      "login.js",
      "vendor.js",
    ])
    expect(js.shellModules).toEqual([])
    expect(js.gzipBytes).toBeGreaterThan(0)
  })

  it("finds a shell module imported eagerly by the entry", () => {
    const chunks = app()
    chunks[0] = { ...chunks[0], imports: ["vendor.js", "app-shell.js"] }

    const js = initialJsOf(chunks, "/entrar", LOGIN)

    expect(js.shellModules).toEqual([
      "src/components/layouts/app-shell.tsx (in app-shell.js)",
    ])
  })

  it("finds the sidebar bundled into the route's own chunk", () => {
    const chunks = app()
    chunks[2] = chunk("login.js", {
      facadeModuleId: `${ROOT}/${LOGIN}`,
      moduleIds: [LOGIN, "src/components/ui/sidebar.tsx"],
    })

    expect(initialJsOf(chunks, "/entrar", LOGIN).shellModules).toEqual([
      "src/components/ui/sidebar.tsx (in login.js)",
    ])
  })

  it("ignores a shell module tree-shaken down to nothing", () => {
    const chunks = app()
    chunks[0] = {
      ...chunks[0],
      modules: {
        [`${ROOT}/src/components/ui/tooltip.tsx`]: { renderedLength: 0 },
      },
    }

    expect(initialJsOf(chunks, "/entrar", LOGIN).shellModules).toEqual([])
  })

  it("fails loudly when the route's chunk is gone (renamed route)", () => {
    expect(() =>
      initialJsOf(app(), "/entrar", "src/app/routes/auth/entrar.tsx")
    ).toThrow(/no chunk for src\/app\/routes\/auth\/entrar\.tsx/)
  })
})

describe("budgetProblems", () => {
  it("passes JS within budget and without shell modules", () => {
    const js = initialJsOf(app(), "/entrar", LOGIN)

    expect(budgetProblems(js, js.gzipBytes)).toEqual([])
  })

  it("names the size, the budget and the files when over", () => {
    const js = initialJsOf(app(), "/entrar", LOGIN)

    const [problem] = budgetProblems(js, js.gzipBytes - 1)

    expect(problem).toMatch(
      /^\/entrar initial JS is .* gzip, over the .* budget/
    )
    expect(problem).toContain("login.js")
  })

  it("names each shell module and where to import it instead", () => {
    const js = {
      ...initialJsOf(app(), "/entrar", LOGIN),
      shellModules: ["src/components/layouts/tab-bar.tsx (in index.js)"],
    }

    expect(budgetProblems(js, Number.MAX_SAFE_INTEGER)).toEqual([
      "/entrar loads the signed-in shell module src/components/layouts/tab-bar.tsx (in index.js): import it only behind src/app/lazy-shell.tsx",
    ])
  })
})
