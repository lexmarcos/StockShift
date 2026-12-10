import { screen, waitFor, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import { pickOption, shownBrl } from "@/testing/catalog-fixtures"
import { findToast } from "@/testing/find-toast"
import type { Device } from "@/testing/render-app"
import {
  openSales,
  preloadSalesRoutes,
  salesSession,
  spaced,
} from "@/testing/sales-fixtures"

beforeAll(preloadSalesRoutes)

const DEVICES: Device[] = ["phone", "desktop"]

/**
 * Natal: a sale of 2 Kaiak 25 ml (R$ 139,80) paid R$ 100,00 in cash and
 * R$ 39,80 by Pix, to Maria; Janduís: a sale of 1 Kaiak by Pix.
 */
function withSales(options: Parameters<typeof salesSession>[0] = {}) {
  const session = salesSession(options)
  session.inventory
    .withStock({
      store: "Natal",
      variantId: "v-kaiak-25",
      quantity: 2,
      costCents: 3000,
      lotCode: "KA77",
    })
    .withStock({ store: "Janduís", variantId: "v-kaiak-25", quantity: 1 })
  session.sales.withCustomer({
    id: "c-maria",
    name: "Maria Souza",
    phone: "84998765432",
  })
  const natal = session.inventory.unitCodes("Natal")
  const janduis = session.inventory.unitCodes("Janduís")
  session.sales
    .withSale({
      id: "sale-natal",
      store: "Natal",
      codes: natal,
      customerId: "c-maria",
      payments: [
        { method: "cash", amount_cents: 10000 },
        { method: "pix", amount_cents: 3980 },
      ],
    })
    .withSale({ id: "sale-janduis", store: "Janduís", codes: janduis })
  return { session, natal, janduis }
}

describe.each(DEVICES)("Vendas (%s)", (device) => {
  it("lists the current store's sales, then every store's", async () => {
    const { session } = withSales()
    const app = openSales("/vendas", device, session)

    const list = await screen.findByRole("list", { name: "Vendas recentes" })
    expect(within(list).getAllByRole("listitem")).toHaveLength(1)
    expect(within(list).getByText(/Maria Souza/)).toBeVisible()
    expect(within(list).getByText(shownBrl(13980))).toBeVisible()
    expect(within(list).getByText("2 unidades")).toBeVisible()

    await app.user.click(screen.getByRole("button", { name: "Todas as lojas" }))

    await waitFor(() =>
      expect(
        within(
          screen.getByRole("list", { name: "Vendas recentes" })
        ).getAllByRole("listitem")
      ).toHaveLength(2)
    )
    expect(
      session.sales.requestsTo("sales").map((r) => r.query.get("store_id"))
    ).toEqual(["store-natal", null])
  })

  it("shows a sale: lines with lot, money, payments, customer and profit", async () => {
    const { session, natal } = withSales()
    openSales("/vendas/sale-natal", device, session)

    expect(
      await screen.findByRole("heading", {
        name: spaced(`Venda de ${shownBrl(13980)}`),
      })
    ).toBeVisible()
    const lines = screen.getByRole("list", { name: "Itens vendidos" })
    expect(within(lines).getAllByRole("listitem")).toHaveLength(2)
    expect(within(lines).getAllByText(/Lote KA77/)).toHaveLength(2)
    expect(within(lines).getByText(natal[0] ?? "")).toBeVisible()
    const payments = screen.getByRole("list", { name: "Pagamento" })
    expect(
      within(payments).getByText(`Dinheiro · ${shownBrl(10000)}`)
    ).toBeVisible()
    expect(within(payments).getByText(`Pix · ${shownBrl(3980)}`)).toBeVisible()
    expect(screen.getByRole("link", { name: "Maria Souza" })).toHaveAttribute(
      "href",
      "/vendas/clientes/c-maria"
    )
    expect(screen.getByText("Lucro")).toBeVisible()
    expect(screen.getByText(shownBrl(7980))).toBeVisible()
    expect(screen.getByRole("heading", { name: "Recibo" })).toBeVisible()
  })

  it("shows a seller no cost, no profit and no way to cancel", async () => {
    const { session } = withSales({ seller: true })
    openSales("/vendas/sale-natal", device, session)

    await screen.findByRole("heading", {
      name: spaced(`Venda de ${shownBrl(13980)}`),
    })
    expect(screen.queryByText("Lucro")).toBeNull()
    expect(screen.queryByText("Custo")).toBeNull()
    expect(screen.queryByRole("button", { name: "Cancelar venda" })).toBeNull()
    expect(screen.getByRole("link", { name: "Nova venda" })).toBeVisible()
  })

  it("answers Não encontrado for a sale of a store she doesn't reach", async () => {
    const { session } = withSales({ seller: true })
    openSales("/vendas/sale-janduis", device, session)

    expect(
      await screen.findByRole("heading", { name: "Não encontrado" })
    ).toBeVisible()
  })

  it("cancels the whole sale: refunds must add up to what was received, units go back", async () => {
    const { session, natal } = withSales()
    const app = openSales("/vendas/sale-natal", device, session)
    expect(await screen.findByText("Lucro")).toBeVisible()
    await app.user.click(
      await screen.findByRole("button", { name: "Cancelar venda" })
    )
    const overlay = await screen.findByRole("dialog", {
      name: "Cancelar venda",
    })
    expect(
      within(overlay).getByText(
        `2 unidades voltam para o estoque de Natal. Devolva ${shownBrl(13980)}, o que foi recebido.`
      )
    ).toBeVisible()
    expect(
      within(overlay).getByRole("button", { name: "Manter venda" })
    ).toHaveFocus()

    // Refunds start as the payments were; she gives it all back by Pix.
    const first = within(overlay).getByRole("group", { name: "Devolução 1" })
    await pickOption(app.user, device, "Forma", "Pix", first)
    const cash = within(first).getByLabelText("Valor")
    await app.user.clear(cash)
    await app.user.type(cash, "90")
    await app.user.click(
      within(overlay).getByRole("button", { name: "Cancelar venda" })
    )
    expect(
      await within(overlay).findByText(`Falta devolver ${shownBrl(1000)}.`)
    ).toBeVisible()
    expect(session.sales.requestsTo("cancelSale")).toHaveLength(0)
    await app.user.click(
      within(overlay).getByRole("button", { name: "Completar com Pix" })
    )
    await app.user.type(
      within(overlay).getByLabelText("Motivo (opcional)"),
      "Cliente desistiu"
    )
    await app.user.click(
      within(overlay).getByRole("button", { name: "Cancelar venda" })
    )

    expect(await findToast("Venda cancelada")).toBeVisible()
    const cancelled = await screen.findByRole("region", {
      name: "Venda cancelada",
    })
    expect(within(cancelled).getByText(/Cliente desistiu/)).toBeVisible()
    expect(within(cancelled).getByText(`Pix · ${shownBrl(9000)}`)).toBeVisible()
    expect(within(cancelled).getByText(`Pix · ${shownBrl(4980)}`)).toBeVisible()
    expect(screen.getAllByText("Voltou ao estoque")).toHaveLength(2)
    // A cancelled sale shows no cost or profit, even to the owner.
    expect(screen.queryByText("Lucro")).toBeNull()
    expect(screen.queryByText("Custo")).toBeNull()
    expect(session.sales.requestsTo("cancelSale")[0]?.body).toEqual({
      refunds: [
        { method: "pix", amount_cents: 9000 },
        { method: "pix", amount_cents: 4980 },
      ],
      reason: "Cliente desistiu",
    })
    expect(session.inventory.unitCodes("Natal").toSorted()).toEqual(
      natal.toSorted()
    )
  })

  it("counts a retry answered 'already cancelled' as done after a lost answer", async () => {
    const { session } = withSales()
    session.sales.failWith("cancelSale", "lost-response")
    const app = openSales("/vendas/sale-natal", device, session)
    await app.user.click(
      await screen.findByRole("button", { name: "Cancelar venda" })
    )
    const overlay = await screen.findByRole("dialog", {
      name: "Cancelar venda",
    })
    await app.user.click(
      within(overlay).getByRole("button", { name: "Cancelar venda" })
    )
    expect(
      await within(overlay).findByText(
        /Não deu para confirmar se a venda foi cancelada/
      )
    ).toBeVisible()

    await app.user.click(
      within(overlay).getByRole("button", { name: "Cancelar venda" })
    )

    expect(await findToast("Venda cancelada")).toBeVisible()
    expect(
      await screen.findByRole("region", { name: "Venda cancelada" })
    ).toBeVisible()
    expect(session.sales.requestsTo("cancelSale")).toHaveLength(2)
  })
})
