import { screen, waitFor, within } from "@testing-library/react"
import type { UserEvent } from "@testing-library/user-event"
import { beforeAll, describe, expect, it } from "vitest"

import {
  addVariant,
  newEntryDraft,
  saveEntryDraft,
} from "@/features/inventory/utils/entry-draft"
import { rememberCosts } from "@/features/inventory/utils/last-costs"
import { findToast } from "@/testing/find-toast"
import {
  ANA_ID,
  BARCODE,
  dayFromToday,
  inventorySession,
  openInventory,
  preloadInventoryRoutes,
  typeInScanner,
} from "@/testing/inventory-fixtures"
import type { VariantRef } from "@/types/api"

// A new line's cost: the company's last recorded one (`GET /stock/last-costs`,
// any phone, any store), over the phone's memory, never over what she typed.

beforeAll(preloadInventoryRoutes)

const SCANNER = "Escanear produtos"
const SABONETE: VariantRef = {
  id: "v-sab",
  label: null,
  product: { id: "p-sab", name: "Sabonete", brand: null },
}
const STOCK_WITHOUT_COSTS = ["stock.manage", "stores.manage", "catalog.manage"]

async function scanSabonete(user: UserEvent) {
  await user.click(await screen.findByRole("button", { name: "Escanear" }))
  await typeInScanner(user, SCANNER, BARCODE.sabonete)
  const scanner = screen.getByRole("dialog", { name: SCANNER })
  await within(scanner).findByText(/^Sabonete: \d+ un\.$/)
  await user.click(within(scanner).getByRole("button", { name: "Fechar" }))
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: SCANNER })).toBeNull()
  )
}

function costField(): HTMLElement {
  const card = screen.getByRole("article", { name: "Sabonete" })
  return within(card).getByLabelText("Custo por unidade")
}

/** Sabonete at `cents`, as if this phone had recorded it before. */
function rememberedOnThisPhone(cents: number) {
  rememberCosts(localStorage, ANA_ID, {
    items: [
      {
        variant: SABONETE,
        lot: { id: "lot-old", code: null, expires_on: null },
        quantity: 1,
        unit_cost_cents: cents,
        unit_codes: ["7K3QX9M"],
      },
    ],
  })
}

/**
 * Ana works in Natal only; Sabonete was received in both stores, last in
 * Janduís (R$ 4,50), whose entry is set down first here: the newest by
 * time wins, not the last one written.
 */
function receivedElsewhere(permissions?: string[]) {
  const session = inventorySession({
    owner: false,
    memberOf: ["Natal"],
    ...(permissions ? { permissions } : {}),
  })
  session.inventory
    .onDay(dayFromToday(-1))
    .withStock({
      store: "Janduís",
      variantId: "v-sab",
      quantity: 2,
      costCents: 450,
    })
    .onDay(dayFromToday(-2))
    .withStock({
      store: "Natal",
      variantId: "v-sab",
      quantity: 1,
      costCents: 400,
    })
    .onDay(dayFromToday(0))
  return session
}

/** The company's answer for Sabonete arrived (and, null or not, was used). */
async function answered(app: ReturnType<typeof openInventory>) {
  await waitFor(() =>
    expect(
      app.queryClient.getQueryState(["stock", "last-costs", "v-sab"])?.status
    ).toBe("success")
  )
}

describe("Dar entrada: a new line's cost", () => {
  it("is the newest cost the company recorded, from a store she doesn't work in", async () => {
    const app = openInventory("/estoque/entrada", "phone", receivedElsewhere())

    await scanSabonete(app.user)

    await waitFor(() => expect(costField()).toHaveValue("4,50"))
    const [asked] = app.session.inventory.requestsTo("lastCosts")
    expect(asked?.query.get("variant_ids")).toBe("v-sab")
  })

  it("starts with the phone's cost and takes the company's newer one", async () => {
    rememberedOnThisPhone(390)
    const app = openInventory("/estoque/entrada", "phone", receivedElsewhere())
    const release = app.session.inventory.hold("lastCosts")

    await scanSabonete(app.user)
    expect(costField()).toHaveValue("3,90")
    release()

    await waitFor(() => expect(costField()).toHaveValue("4,50"))
  })

  it.each([
    ["no answer", "network"] as const,
    ["a 500", { status: 500 }] as const,
  ])(
    "keeps the phone's cost when the company's can't be read (%s)",
    async (_, failure) => {
      rememberedOnThisPhone(390)
      const session = receivedElsewhere()
      session.inventory.failWith("lastCosts", failure)
      const app = openInventory("/estoque/entrada", "phone", session)

      await scanSabonete(app.user)

      await waitFor(() =>
        expect(
          app.queryClient.getQueryState(["stock", "last-costs", "v-sab"])
            ?.status
        ).toBe("error")
      )
      expect(costField()).toHaveValue("3,90")
    }
  )

  it("never replaces a cost she typed while the company's was on its way", async () => {
    const app = openInventory("/estoque/entrada", "phone", receivedElsewhere())
    const release = app.session.inventory.hold("lastCosts")
    await scanSabonete(app.user)

    await app.user.type(costField(), "5")
    release()
    await answered(app)

    expect(costField()).toHaveValue("5")
  })

  it("leaves a saved draft's cost alone when the same product is scanned again", async () => {
    const line = { id: "saved-line", cost: "3,00" }
    saveEntryDraft(
      localStorage,
      ANA_ID,
      addVariant(newEntryDraft(), SABONETE, line)
    )
    const app = openInventory("/estoque/entrada", "phone", receivedElsewhere())

    await scanSabonete(app.user)
    await answered(app)

    expect(costField()).toHaveValue("3,00")
    const card = screen.getByRole("article", { name: "Sabonete" })
    expect(within(card).getByLabelText("Quantidade")).toHaveValue("2")
  })

  it("comes from nowhere without costs.view (the API sends none)", async () => {
    const app = openInventory(
      "/estoque/entrada",
      "phone",
      receivedElsewhere(STOCK_WITHOUT_COSTS)
    )

    await scanSabonete(app.user)
    await answered(app)

    expect(costField()).toHaveValue("")
  })

  it("doesn't change on the review: what she reviewed is what is recorded", async () => {
    rememberedOnThisPhone(390)
    const app = openInventory("/estoque/entrada", "phone", receivedElsewhere())
    const release = app.session.inventory.hold("lastCosts")
    await scanSabonete(app.user)
    await app.user.click(
      screen.getByRole("button", { name: /Revisar entrada/ })
    )
    await screen.findByRole("heading", { name: "Revisar entrada" })

    release()
    await answered(app)
    await app.user.click(
      screen.getByRole("button", { name: "Registrar entrada" })
    )

    await findToast("Entrada registrada: 1 unidade")
    const [recorded] = app.session.inventory.requestsTo("createEntry")
    expect(recorded?.body).toMatchObject({
      items: [{ variant_id: "v-sab", unit_cost_cents: 390 }],
    })
  })
})
