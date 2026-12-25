// Guard test: the reports, and the summary "Início" shows of them, never join
// the login's JS; each report loads with its own route.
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
    chunk("month.js", [
      "src/app/routes/reports/month.tsx",
      "src/features/reports/components/month-screen.tsx",
    ]),
  ]
}

describe("reports on the login", () => {
  it("passes while they stay in their own chunks", () => {
    const js = initialJsOf(loginWith([]), "/entrar", LOGIN)

    expect(js.reportModules).toEqual([])
    expect(budgetProblems(js, Number.MAX_SAFE_INTEGER)).toEqual([])
  })

  it.each([
    "src/app/routes/reports/month.tsx",
    "src/features/reports/api/get-month-report.ts",
    "src/features/reports/components/home-summary.tsx",
    "src/features/reports/hooks/use-report-filters.ts",
    "src/features/reports/utils/report-words.ts",
  ])("fails when %s is bundled into the entry", (module) => {
    const js = initialJsOf(loginWith([module]), "/entrar", LOGIN)

    const [problem] = budgetProblems(js, Number.MAX_SAFE_INTEGER)

    expect(problem).toMatch(/^\/entrar loads the report module /)
    expect(problem).toContain(module)
  })
})
