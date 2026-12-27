import { cleanup, screen, waitFor, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import { shownBrl } from "@/testing/catalog-fixtures"
import { withWrongCheck } from "@/testing/fake-inventory-rules"
import { findToast } from "@/testing/find-toast"
import { dayFromToday, typeInScanner } from "@/testing/inventory-fixtures"
import type { Device } from "@/testing/render-app"
import {
  choosePayment,
  openSales,
  preloadSalesRoutes,
  saleKeys,
  salesSession,
  spaced,
} from "@/testing/sales-fixtures"

beforeAll(preloadSalesRoutes)

const DEVICES: Device[] = ["phone", "desktop"]
const SCANNER = "Ler etiquetas"

/** Natal: 2 Kaiak 25 ml (R$ 69,90) and 1 Sabonete (R$ 9,90); Janduís: 1 Kaiak. */
function stocked(options: Parameters<typeof salesSession>[0] = {}) {
  const session = salesSession(options)
  session.inventory
    .withStock({ store: "Natal", variantId: "v-kaiak-25", quantity: 2 })
    .withStock({ store: "Natal", variantId: "v-sab", quantity: 1 })
    .withStock({ store: "Janduís", variantId: "v-kaiak-25", quantity: 1 })
  const codesOf = (variantId: string, store: string) =>
    session.inventory.store.units
      .filter((u) => u.variantId === variantId)
      .filter((u) => u.storeId === session.inventory.storeNamed(store).id)
      .map((u) => u.code)
  return {
    session,
    kaiak: codesOf("v-kaiak-25", "Natal"),
    sabonete: codesOf("v-sab", "Natal"),
    janduis: codesOf("v-kaiak-25", "Janduís"),
  }
}

type App = ReturnType<typeof openSales>

async function scan(app: App, ...codes: string[]) {
  await app.user.click(await screen.findByRole("button", { name: SCANNER }))
  for (const code of codes) await typeInScanner(app.user, SCANNER, code)
}

async function closeScanner(app: App) {
  const scanner = screen.getByRole("dialog", { name: SCANNER })
  await app.user.click(within(scanner).getByRole("button", { name: "Fechar" }))
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: SCANNER })).toBeNull()
  )
}

async function itemCount(count: number) {
  const list = await screen.findByRole("list", { name: "Itens da venda" })
  await waitFor(() =>
    expect(within(list).getAllByRole("listitem")).toHaveLength(count)
  )
  return list
}

async function finish(app: App, label = "Finalizar venda") {
  await app.user.click(await screen.findByRole("button", { name: label }))
}

describe.each(DEVICES)("Nova venda (%s)", (device) => {
  it("sells the labels read at the store's price, says repeats and refusals, then opens the sale", async () => {
    const { session, kaiak, sabonete, janduis } = stocked()
    const [first = "", second = ""] = kaiak
    const [soap = ""] = sabonete
    const app = openSales("/vendas/nova", device, session)

    await scan(app, `SS1:${first}`)
    const scanner = screen.getByRole("dialog", { name: SCANNER })
    expect(
      await within(scanner).findByText(`Kaiak · 25 ml · ${shownBrl(6990)}`)
    ).toBeVisible()
    await typeInScanner(app.user, SCANNER, first)
    expect(within(scanner).getByText(`${first} já está na venda`)).toBeVisible()
    await typeInScanner(app.user, SCANNER, janduis[0] ?? "")
    expect(
      await within(scanner).findByText(
        `${janduis[0] ?? ""} · Kaiak · 25 ml: está em outra loja. Não entrou na venda.`
      )
    ).toBeVisible()
    await typeInScanner(app.user, SCANNER, soap)
    expect(
      await within(scanner).findByText(`2 unidades · ${shownBrl(7980)}`)
    ).toBeVisible()
    await typeInScanner(app.user, SCANNER, withWrongCheck(second))
    expect(
      within(scanner).getByText(
        `Código de etiqueta inválido: ${withWrongCheck(second)}. Leia de novo.`
      )
    ).toBeVisible()
    await closeScanner(app)

    await itemCount(2)
    expect(
      within(
        screen.getByRole("list", { name: "Não entraram na venda" })
      ).getByText(`${janduis[0] ?? ""} · Kaiak · 25 ml: está em outra loja.`)
    ).toBeVisible()
    await choosePayment(app.user, "Pix")
    await finish(app)

    expect(await findToast(`Venda finalizada: ${shownBrl(7980)}`)).toBeVisible()
    expect(
      await screen.findByRole("heading", {
        name: spaced(`Venda de ${shownBrl(7980)}`),
      })
    ).toBeVisible()
    expect(
      within(screen.getByRole("list", { name: "Pagamento" })).getByText(
        `Pix · ${shownBrl(7980)}`
      )
    ).toBeVisible()
    expect(session.sales.requestsTo("createSale")[0]?.body).toEqual({
      store_id: "store-natal",
      idempotency_key: saleKeys(session.sales)[0],
      unit_codes: [first, soap],
      customer_id: null,
      discount: null,
      payments: [{ method: "pix", amount_cents: 7980 }],
    })
    expect(session.inventory.unitCodes("Natal", "sold").toSorted()).toEqual(
      [first, soap].toSorted()
    )
  })

  it("refuses an expired unit with the day it expired, in words", async () => {
    const session = salesSession()
    session.inventory.withStock({
      store: "Natal",
      variantId: "v-kaiak-25",
      quantity: 1,
      expiresOn: dayFromToday(-2),
    })
    const [code = ""] = session.inventory.unitCodes("Natal")
    const app = openSales("/vendas/nova", device, session)

    await scan(app, code)

    const scanner = screen.getByRole("dialog", { name: SCANNER })
    expect(
      await within(scanner).findByText(
        /: venceu em \d\d\/\d\d\/\d{4}\. Não entrou na venda\.$/
      )
    ).toBeVisible()
    await closeScanner(app)
    expect(screen.queryByRole("list", { name: "Itens da venda" })).toBeNull()
  })

  it("takes a discount in percent and a payment split in two", async () => {
    const { session, kaiak } = stocked()
    const app = openSales("/vendas/nova", device, session)
    await scan(app, kaiak[0] ?? "", kaiak[1] ?? "")
    await closeScanner(app)
    await itemCount(2)

    await app.user.click(screen.getByRole("button", { name: "%" }))
    await app.user.type(
      screen.getByRole("textbox", { name: "Desconto em porcentagem" }),
      "10"
    )
    // 10 % of R$ 139,80 = R$ 13,98: total R$ 125,82, beside the button too.
    expect(await screen.findAllByText(shownBrl(12582))).toHaveLength(2)
    await app.user.click(
      screen.getByRole("button", { name: "Dividir pagamento" })
    )
    const first = screen.getByRole("group", { name: "Pagamento 1" })
    await choosePayment(app.user, "Cartão de débito", first)
    await app.user.type(within(first).getByLabelText("Valor"), "50")
    expect(await screen.findByText(`Falta ${shownBrl(7582)}`)).toBeVisible()
    await choosePayment(
      app.user,
      "Dinheiro",
      screen.getByRole("group", { name: "Pagamento 2" })
    )
    await finish(app)
    expect(
      await screen.findByText("Informe o valor de cada forma de pagamento.")
    ).toBeVisible()
    expect(session.sales.requestsTo("createSale")).toHaveLength(0)

    await app.user.click(
      screen.getByRole("button", { name: "Completar com Dinheiro" })
    )
    expect(await screen.findByText("Valores fecham o total")).toBeVisible()
    await finish(app)

    expect(
      await findToast(`Venda finalizada: ${shownBrl(12582)}`)
    ).toBeVisible()
    expect(session.sales.requestsTo("createSale")[0]?.body).toMatchObject({
      discount: { percent: 10 },
      payments: [
        { method: "debit_card", amount_cents: 5000 },
        { method: "cash", amount_cents: 7582 },
      ],
    })
  })
})

describe.each(DEVICES)("Nova venda: the draft (%s)", (device) => {
  it("keeps the sale and its key across a reload after a lost answer, then retries with the same key", async () => {
    const { session, kaiak } = stocked()
    const [first = ""] = kaiak
    session.sales.failWith("createSale", "network")
    const app = openSales("/vendas/nova", device, session)
    await scan(app, first)
    await closeScanner(app)
    await itemCount(1)
    await choosePayment(app.user, "Pix")
    await finish(app)
    await screen.findByText(/Não deu para confirmar se a venda foi registrada/)
    cleanup()
    session.sales.recover("createSale")

    const again = openSales("/vendas/nova", device, session)
    await itemCount(1)
    expect(
      screen.queryByRole("button", { name: `Tirar ${first} da venda` })
    ).toBeNull()
    expect(screen.queryByRole("button", { name: SCANNER })).toBeNull()
    await finish(again, "Tentar de novo")

    expect(await findToast(`Venda finalizada: ${shownBrl(6990)}`)).toBeVisible()
    const [lost, retry] = saleKeys(session.sales)
    expect(retry).toBe(lost)
    expect(session.sales.sales.sales).toHaveLength(1)
  })

  it("replays a lost answer with the same key: one sale", async () => {
    const { session, kaiak } = stocked()
    session.sales.failWith("createSale", "lost-response")
    const app = openSales("/vendas/nova", device, session)
    await scan(app, kaiak[0] ?? "")
    await closeScanner(app)
    await itemCount(1)
    await choosePayment(app.user, "Pix")
    await finish(app)

    await finish(app, "Tentar de novo")

    expect(await findToast(`Venda finalizada: ${shownBrl(6990)}`)).toBeVisible()
    const [first, second] = saleKeys(session.sales)
    expect(second).toBe(first)
    expect(session.sales.sales.sales).toHaveLength(1)
  })

  it("gets a new key after a definite refusal and says which unit", async () => {
    const { session, kaiak } = stocked()
    const [first = ""] = kaiak
    const app = openSales("/vendas/nova", device, session)
    await scan(app, first)
    await closeScanner(app)
    await itemCount(1)
    await choosePayment(app.user, "Pix")
    // Someone sold it in the meantime.
    session.inventory.store.unitByCode(first).status = "sold"
    await finish(app)

    expect(
      await screen.findByText(
        `A unidade ${first} já foi vendida. Tire-a da venda e tente de novo.`
      )
    ).toBeVisible()
    await app.user.click(
      screen.getByRole("button", { name: `Tirar ${first} da venda` })
    )
    await scan(app, kaiak[1] ?? "")
    await closeScanner(app)
    await finish(app)

    expect(await findToast(`Venda finalizada: ${shownBrl(6990)}`)).toBeVisible()
    const [refused, sold] = saleKeys(session.sales)
    expect(sold).not.toBe(refused)
  })

  it("reads the prices again when the store's price changed since the scan", async () => {
    const { session, kaiak } = stocked()
    const app = openSales("/vendas/nova", device, session)
    await scan(app, kaiak[0] ?? "")
    await closeScanner(app)
    await itemCount(1)
    await choosePayment(app.user, "Pix")
    session.inventory.withStorePrice("Natal", "v-kaiak-25", 7490)
    await finish(app)

    expect(
      await screen.findByText(
        `O total da venda agora é ${shownBrl(7490)}: algum preço mudou desde a leitura. Confira os itens e o pagamento.`
      )
    ).toBeVisible()
    await waitFor(() =>
      expect(
        within(screen.getByRole("list", { name: "Itens da venda" })).getByText(
          shownBrl(7490)
        )
      ).toBeVisible()
    )
    await finish(app)

    expect(await findToast(`Venda finalizada: ${shownBrl(7490)}`)).toBeVisible()
  })

  it("says what's missing before sending an empty sale", async () => {
    const app = openSales("/vendas/nova", device, stocked().session)
    expect(
      await screen.findByText(
        "Nada a receber ainda: leia as etiquetas dos itens."
      )
    ).toBeVisible()

    await finish(app)

    expect(
      await screen.findByText("Leia a etiqueta de cada item vendido.")
    ).toBeVisible()
    expect(app.session.sales.requestsTo("createSale")).toHaveLength(0)
  })
})
