// Guard test: the receipts (their text and PDF pages, the share and window
// services, the clipboard helper) never join the login's JS; they load with
// the sale and customer pages.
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
    chunk("sale.js", [
      "src/features/sales/components/receipt-actions.tsx",
      "src/features/sales/utils/receipt-text.ts",
    ]),
  ]
}

describe("receipts on the login", () => {
  it("passes while receipts stay in the sales chunks", () => {
    const js = initialJsOf(loginWith([]), "/entrar", LOGIN)

    expect(js.receiptModules).toEqual([])
    expect(budgetProblems(js, Number.MAX_SAFE_INTEGER)).toEqual([])
  })

  it.each([
    "src/features/sales/components/receipt-actions.tsx",
    "src/features/sales/components/receipt-sale-section.tsx",
    "src/features/sales/utils/receipt-model.ts",
    "src/features/sales/utils/receipt-pages.ts",
    "src/features/sales/utils/receipt-whatsapp.ts",
    "src/components/delivery/delivery-services.tsx",
    "src/lib/window-opener.ts",
    "src/lib/clipboard.ts",
  ])("fails when %s is bundled into the entry", (module) => {
    const js = initialJsOf(loginWith([module]), "/entrar", LOGIN)

    const [problem] = budgetProblems(js, Number.MAX_SAFE_INTEGER)

    expect(problem).toMatch(/^\/entrar loads the receipt module /)
    expect(problem).toContain(module)
  })

  it("leaves other sales modules to the budget alone", () => {
    const js = initialJsOf(
      loginWith(["src/features/sales/utils/sale-money.ts"]),
      "/entrar",
      LOGIN
    )

    expect(js.receiptModules).toEqual([])
  })
})
