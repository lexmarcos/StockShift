import { screen, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import { saleReceipt } from "@/features/sales/utils/receipt-sale"
import { receiptText } from "@/features/sales/utils/receipt-text"
import { pickOption, shownBrl } from "@/testing/catalog-fixtures"
import { saveDraft } from "@/testing/charge-fixtures"
import {
  preloadInventoryRoutes,
  typeInScanner,
} from "@/testing/inventory-fixtures"
import { linkSession } from "@/testing/payment-link-fixtures"
import { fiadoSale } from "@/testing/receipt-fixtures"
import {
  openSales,
  OWNER_PERMISSIONS,
  preloadSalesRoutes,
  type SalesSession,
} from "@/testing/sales-fixtures"

beforeAll(async () => {
  await Promise.all([preloadSalesRoutes(), preloadInventoryRoutes()])
})

const RESERVED =
  /está reservada num link de pagamento até \d\d\/\d\d às \d\d:\d\d/i

/** 24 h and 10 min from now in Fortaleza, as the API reserves it. */
function heldUntil(session: SalesSession): string {
  const link = session.sales.links.byId("l-1")
  const local = new Date(link.createdAt + 86_400_000 + 600_000 - 3 * 3_600_000)
  const [date = "", time = ""] = local.toISOString().split("T")
  const [, month, day] = date.split("-")
  return `${day}/${month} às ${time.slice(0, 5)}`
}

describe("a unit a payment link holds", () => {
  it("is explained when its label is read for a sale, in local time", async () => {
    const { session, codes } = linkSession()
    const [held = ""] = codes
    const app = openSales("/vendas/nova", "phone", session)
    await app.user.click(
      await screen.findByRole("button", { name: "Ler etiquetas" })
    )

    await typeInScanner(app.user, "Ler etiquetas", held)

    const scanner = screen.getByRole("dialog", { name: "Ler etiquetas" })
    expect(
      await within(scanner).findByText(
        `${held} · Kaiak · 25 ml: está reservada num link de pagamento até ${heldUntil(session)}. Não entrou na venda.`
      )
    ).toBeVisible()
  })

  it("is explained when a sale sends it", async () => {
    const { session, codes } = linkSession()
    const [held = ""] = codes
    saveDraft(session, [held])
    const app = openSales("/vendas/nova", "phone", session)

    await app.user.click(
      await screen.findByRole("button", { name: "Finalizar venda" })
    )

    expect(
      await screen.findByText(
        `A unidade ${held} está reservada num link de pagamento até ${heldUntil(session)}. Tire-a da venda e tente de novo.`
      )
    ).toBeVisible()
  })

  it("is explained on the unit it names in a batch write-off", async () => {
    const { session, codes } = linkSession()
    const [held = ""] = codes
    const app = openSales("/estoque/baixa", "desktop", session)
    await app.user.click(
      await screen.findByRole("button", { name: "Ler etiquetas" })
    )
    const scanner = await screen.findByRole("dialog", { name: "Ler etiquetas" })
    await typeInScanner(app.user, "Ler etiquetas", held)
    await app.user.click(
      within(scanner).getByRole("button", { name: "Fechar" })
    )
    await pickOption(app.user, "desktop", "Motivo", "Perdido")

    await app.user.click(
      await screen.findByRole("button", { name: "Dar baixa em 1 unidade" })
    )

    const list = await screen.findByRole("list", {
      name: "Unidades para dar baixa",
    })
    expect(await within(list).findByText(RESERVED)).toHaveTextContent(
      `Está reservada num link de pagamento até ${heldUntil(session)}`
    )
    expect(
      screen.getByText(
        `A unidade ${held} não pode sair (está reservada num link de pagamento até ${heldUntil(session)}). Tire-a da lista e tente de novo.`
      )
    ).toBeVisible()
  })

  it("is explained in a write-off of that unit alone", async () => {
    const { session, codes } = linkSession()
    const [held = ""] = codes
    const app = openSales(`/estoque/unidades/${held}`, "desktop", session)
    await app.user.click(
      await screen.findByRole("button", { name: "Dar baixa" })
    )
    const dialog = await screen.findByRole("dialog")
    await pickOption(app.user, "desktop", "Motivo", "Perdido", dialog)

    await app.user.click(
      within(dialog).getByRole("button", { name: "Dar baixa" })
    )

    expect(await within(dialog).findByText(RESERVED)).toBeVisible()
  })

  it("is explained in a transfer", async () => {
    const { session, codes } = linkSession()
    const [held = ""] = codes
    const app = openSales("/estoque/transferencias/nova", "phone", session)
    await app.user.click(
      await screen.findByRole("button", { name: "Ler etiquetas" })
    )
    const scanner = await screen.findByRole("dialog", { name: "Ler etiquetas" })
    await typeInScanner(app.user, "Ler etiquetas", held)
    await app.user.click(
      within(scanner).getByRole("button", { name: "Fechar" })
    )

    await app.user.click(
      await screen.findByRole("button", { name: "Transferir 1 unidade" })
    )

    const list = await screen.findByRole("list", {
      name: "Unidades para transferir",
    })
    expect(await within(list).findByText(RESERVED)).toBeVisible()
  })
})

/** The page of the sale link `l-1` made, paid by card. */
function openSale(permissions: string[]) {
  const { session, link } = linkSession(
    { status: "sold", method: "credit_card" },
    { permissions }
  )
  const app = openSales(`/vendas/${link.saleId ?? ""}`, "phone", session)
  return { app, session }
}

describe("the sale a link made", () => {
  const PAID = `Link InfinitePay · Cartão de crédito · ${shownBrl(7980)}`

  it("says how it was paid, with the way back to the link", async () => {
    openSale(OWNER_PERMISSIONS)

    const payments = await screen.findByRole("list", { name: "Pagamento" })
    expect(within(payments).getByText(PAID)).toBeVisible()
    expect(
      within(payments).getByRole("link", { name: "Ver link de pagamento" })
    ).toHaveAttribute("href", "/vendas/links/l-1")
  })

  it("offers no link page to someone who only cancels, and asks nothing", async () => {
    const { session } = openSale(["sales.cancel"])

    const payments = await screen.findByRole("list", { name: "Pagamento" })
    expect(within(payments).getByText(PAID)).toBeVisible()
    expect(within(payments).queryByRole("link")).toBeNull()
    const asked = session.sales.requests.filter(({ route }) =>
      /paymentLink/i.test(route)
    )
    expect(asked).toEqual([])
  })

  it("says the money goes back by hand when cancelled", async () => {
    const { app } = openSale(OWNER_PERMISSIONS)

    await app.user.click(
      await screen.findByRole("button", { name: "Cancelar venda" })
    )

    const dialog = await screen.findByRole("dialog")
    expect(dialog.textContent?.replace(/\s/g, " ")).toContain(
      `${shownBrl(7980)} foram cobrados no InfinitePay: devolva pelo app dele. O StockShift só anota a devolução.`
    )
  })
})

describe("the receipt of a sale paid by link", () => {
  it("just says the method", () => {
    const sale = fiadoSale({
      total_cents: 33_000,
      fiado: null,
      payments: [
        { method: "pix", amount_cents: 33_000, payment_link: { id: "l-1" } },
      ],
    })

    const text = receiptText(saleReceipt(sale, "Ana Cosméticos"))

    expect(text).toMatch(/Pix: R\$ 330,00/)
    for (const hidden of ["InfinitePay", "link", "l-1"])
      expect(text).not.toContain(hidden)
  })
})
