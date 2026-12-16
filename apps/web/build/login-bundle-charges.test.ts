// Guard test: card charges in InfinitePay's app (charging, the charges
// without a sale, the public return page, the phone check) and payment links
// never join the login's JS; they load with the sales screens and the return
// page's route.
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
    chunk("charge-return.js", [
      "src/app/routes/sales/charge-return.tsx",
      "src/features/sales/components/charge-return-screen.tsx",
    ]),
  ]
}

describe("card charges on the login", () => {
  it("passes while they stay in their own chunks", () => {
    const js = initialJsOf(loginWith([]), "/entrar", LOGIN)

    expect(js.chargeModules).toEqual([])
    expect(budgetProblems(js, Number.MAX_SAFE_INTEGER)).toEqual([])
  })

  it.each([
    "src/app/routes/sales/charge-return.tsx",
    "src/app/routes/sales/charges.tsx",
    "src/features/sales/api/create-card-charge.ts",
    "src/features/sales/components/charge-overlay.tsx",
    "src/features/sales/components/charge-return-screen.tsx",
    "src/features/sales/hooks/use-charge-step.ts",
    "src/features/sales/utils/describe-charge-error.ts",
    "src/app/routes/sales/payment-link.tsx",
    "src/app/routes/sales/payment-links.tsx",
    "src/features/sales/api/create-payment-link.ts",
    "src/features/sales/components/payment-link-screen.tsx",
    "src/features/sales/utils/payment-link-address.ts",
    "src/lib/phone-system.ts",
  ])("fails when %s is bundled into the entry", (module) => {
    const js = initialJsOf(loginWith([module]), "/entrar", LOGIN)

    const [problem] = budgetProblems(js, Number.MAX_SAFE_INTEGER)

    expect(problem).toMatch(/^\/entrar loads the card charge module /)
    expect(problem).toContain(module)
  })

  it("leaves other sales modules to the budget alone", () => {
    const js = initialJsOf(
      loginWith(["src/features/sales/utils/sale-money.ts"]),
      "/entrar",
      LOGIN
    )

    expect(js.chargeModules).toEqual([])
  })
})
