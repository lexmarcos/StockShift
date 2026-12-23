import { screen, waitFor, within } from "@testing-library/react"
import type { UserEvent } from "@testing-library/user-event"
import { beforeAll, describe, expect, it } from "vitest"

import {
  addVariant,
  entryDraftKey,
  newEntryDraft,
} from "@/features/inventory/utils/entry-draft"
import { findToast } from "@/testing/find-toast"
import {
  ANA_ID,
  BARCODE,
  inventorySession,
  openInventory,
  preloadInventoryRoutes,
  STORE,
  typeInScanner,
} from "@/testing/inventory-fixtures"
import type { Device } from "@/testing/render-app"
import { companyToday, entryExpiryWarning } from "@/utils/expiry"
import { formatMonthYear, lastDayOfMonth } from "@/utils/expiry-month"

beforeAll(preloadInventoryRoutes)

const SCANNER = "Escanear produtos"
const EXPIRY = "Validade (mês/ano)"

function natalSession() {
  return inventorySession({ stores: ["Natal"] })
}

/** The last day of the month `months` away from today (company's day). */
function monthEnd(months: number): string {
  const [year = 0, month = 0] = companyToday().split("-").map(Number)
  const index = year * 12 + (month - 1) + months
  return lastDayOfMonth(Math.floor(index / 12), (index % 12) + 1)
}

async function sabonete(user: UserEvent) {
  await user.click(await screen.findByRole("button", { name: "Escanear" }))
  await typeInScanner(user, SCANNER, BARCODE.sabonete)
  const scanner = screen.getByRole("dialog", { name: SCANNER })
  await within(scanner).findByText("Sabonete: 1 un.")
  await user.click(within(scanner).getByRole("button", { name: "Fechar" }))
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: SCANNER })).toBeNull()
  )
  return screen.getByRole("article", { name: "Sabonete" })
}

async function typeExpiry(user: UserEvent, card: HTMLElement, text: string) {
  const field = within(card).getByLabelText(EXPIRY)
  await user.clear(field)
  await user.type(field, text)
  return field
}

describe.each<Device>(["phone", "desktop"])(
  "Dar entrada: expiry (%s)",
  (device) => {
    it("asks month/year on the number pad and sends the month's last day", async () => {
      const app = openInventory("/estoque/entrada", device, natalSession())
      const card = await sabonete(app.user)

      const field = await typeExpiry(app.user, card, "0228")
      expect(field).toHaveAttribute("inputmode", "numeric")
      expect(field).toHaveValue("02/28")
      await app.user.type(within(card).getByLabelText("Custo por unidade"), "5")
      await app.user.click(
        screen.getByRole("button", { name: /Revisar entrada/ })
      )

      expect(await screen.findByText("Validade 02/28")).toBeVisible()
      await app.user.click(
        screen.getByRole("button", { name: "Registrar entrada" })
      )
      await findToast("Entrada registrada: 1 unidade")
      const [request] = app.session.inventory.requestsTo("createEntry")
      expect(request?.body).toMatchObject({
        items: [{ variant_id: "v-sab", expires_on: "2028-02-29" }],
      })
      expect(
        await screen.findByText("Validade 02/28", { exact: false })
      ).toBeVisible()
    })
  }
)

describe("Dar entrada: expiry words", () => {
  it("tidies 3/2028 and refuses month 13 in words at the review", async () => {
    const app = openInventory("/estoque/entrada", "phone", natalSession())
    const card = await sabonete(app.user)

    const field = await typeExpiry(app.user, card, "3/2028")
    await app.user.tab()
    expect(field).toHaveValue("03/28")
    await typeExpiry(app.user, card, "1328")
    await app.user.click(
      screen.getByRole("button", { name: /Revisar entrada/ })
    )

    expect(field).toHaveAccessibleDescription("Mês de 01 a 12, como 03/28.")
    expect(app.session.inventory.requestsTo("createEntry")).toHaveLength(0)
  })

  it("warns about a month that ends soon or already ended", async () => {
    const app = openInventory("/estoque/entrada", "phone", natalSession())
    const card = await sabonete(app.user)

    const field = await typeExpiry(
      app.user,
      card,
      formatMonthYear(monthEnd(-1))
    )
    expect(field).toHaveAccessibleDescription(/Este lote já venceu/)
    // This month: judged on its last day (no warning only on the 1st of a
    // 31-day month, when it's 30 days away).
    await typeExpiry(app.user, card, formatMonthYear(monthEnd(0)))
    const thisMonth = entryExpiryWarning(monthEnd(0), companyToday())
    if (thisMonth) expect(field).toHaveAccessibleDescription(thisMonth)
    else expect(field).not.toHaveAccessibleDescription()
    await typeExpiry(app.user, card, formatMonthYear(monthEnd(3)))
    expect(field).not.toHaveAccessibleDescription()
  })

  it("shows a draft saved with a full date as month/year and sends its last day", async () => {
    const draft = addVariant(
      { ...newEntryDraft(), storeId: STORE.natal },
      {
        id: "v-sab",
        label: null,
        product: { id: "p-sab", name: "Sabonete", brand: null },
      },
      { id: "l1", cost: "5" }
    )
    const before = {
      ...draft,
      items: draft.items.map((item) => ({
        ...item,
        // JSON leaves undefined out: the item as an older draft saved it.
        expiry: undefined,
        expiresOn: "2028-02-10",
      })),
    }
    localStorage.setItem(entryDraftKey(ANA_ID), JSON.stringify(before))
    const app = openInventory("/estoque/entrada", "phone", natalSession())

    const card = await screen.findByRole("article", { name: "Sabonete" })
    expect(within(card).getByLabelText(EXPIRY)).toHaveValue("02/28")
    await app.user.click(
      screen.getByRole("button", { name: /Revisar entrada/ })
    )
    await app.user.click(
      await screen.findByRole("button", { name: "Registrar entrada" })
    )
    await findToast("Entrada registrada: 1 unidade")
    expect(
      app.session.inventory.requestsTo("createEntry")[0]?.body
    ).toMatchObject({ items: [{ expires_on: "2028-02-29" }] })
  })
})
