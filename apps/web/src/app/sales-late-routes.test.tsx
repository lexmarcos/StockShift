import { cleanup, fireEvent, screen, within } from "@testing-library/react"
import type { UserEvent } from "@testing-library/user-event"
import { beforeAll, describe, expect, it } from "vitest"

import { shownBrl } from "@/testing/catalog-fixtures"
import { savedDraft, saveDraft } from "@/testing/charge-fixtures"
import { findToast } from "@/testing/find-toast"
import { dayFromToday, typeInScanner } from "@/testing/inventory-fixtures"
import type { Device } from "@/testing/render-app"
import {
  choosePayment,
  openSales,
  preloadSalesRoutes,
  salesSession,
} from "@/testing/sales-fixtures"

// A sale and a fiado payment typed in days after they happened: "Data: Hoje"
// asks nothing, another day is said plainly, sent, and shown wherever the
// date is.

beforeAll(preloadSalesRoutes)

const DEVICES: Device[] = ["phone", "desktop"]
const TODAY = dayFromToday(0)
const PAST = dayFromToday(-5)

/** "20/12/2026" for "2026-12-20". */
function shown(iso: string): string {
  return iso.split("-").toReversed().join("/")
}

/** Natal with 3 Kaiak at R$ 69,90; one read into a new sale. */
function oneRead() {
  const session = salesSession()
  session.inventory.withStock({
    store: "Natal",
    variantId: "v-kaiak-25",
    quantity: 3,
  })
  const codes = session.inventory.unitCodes("Natal")
  saveDraft(session, [codes[0] ?? ""], {
    payments: [{ method: "pix", amount: "" }],
  })
  return { session, codes }
}

/** A sale of `code` in Natal made on `soldOn`, all on Maria's fiado. */
function onFiado(code: string | undefined, soldOn: string) {
  return {
    store: "Natal",
    codes: [code ?? ""],
    customerId: "c-maria",
    soldOn,
    payments: [
      {
        method: "fiado",
        amount_cents: 6990,
        installments: { count: 1, first_due_on: dayFromToday(10) },
      },
    ],
  }
}

/** Maria owes R$ 69,90 of 20 days ago and R$ 69,90 of today. */
function owing() {
  const { session, codes } = oneRead()
  session.sales
    .withCustomer({ id: "c-maria", name: "Maria Souza", phone: null })
    .withSale(onFiado(codes[1], dayFromToday(-20)))
    .withSale(onFiado(codes[2], TODAY))
  return session
}

async function pickDay(user: UserEvent, label: string, day: string) {
  await user.click(await screen.findByRole("button", { name: "Mudar data" }))
  fireEvent.change(screen.getByLabelText(label), { target: { value: day } })
}

function finish(user: UserEvent, name = "Finalizar venda") {
  return user.click(screen.getByRole("button", { name }))
}

describe.each(DEVICES)("a sale typed in later (%s)", (device) => {
  it("is today without asking, and sends no date", async () => {
    const { session } = oneRead()
    const app = openSales("/vendas/nova", device, session)
    expect(await screen.findByText("Hoje")).toBeVisible()
    expect(screen.queryByLabelText("Data da venda")).toBeNull()
    await finish(app.user)
    await findToast(`Venda finalizada: ${shownBrl(6990)}`)
    expect(session.sales.requestsTo("createSale")[0]?.body).not.toHaveProperty(
      "sold_on"
    )
    expect(screen.queryByText(/Registrada em/)).toBeNull()
  })

  it("says the past day, keeps it across a reload, sends it and shows it", async () => {
    const { session } = oneRead()
    const first = openSales("/vendas/nova", device, session)
    await pickDay(first.user, "Data da venda", PAST)
    const said = `Esta venda vai ser registrada em ${shown(PAST)} (há 5 dias), não hoje.`
    expect(screen.getByText(said)).toBeVisible()
    cleanup()

    const app = openSales("/vendas/nova", device, session)
    expect(await screen.findByText(said)).toBeVisible()
    await finish(app.user)
    await findToast(`Venda finalizada: ${shownBrl(6990)}`)
    expect(session.sales.requestsTo("createSale")[0]?.body).toMatchObject({
      sold_on: PAST,
    })
    expect(
      await screen.findByText(`${shown(PAST)} · Registrada em ${shown(TODAY)}`)
    ).toBeVisible()
  })
})

describe("the day of a sale", () => {
  it("goes back to today, and refuses a day the API would", async () => {
    const { session } = oneRead()
    const app = openSales("/vendas/nova", "phone", session)
    await pickDay(app.user, "Data da venda", dayFromToday(-61))
    const range = `Escolha uma data entre ${shown(dayFromToday(-60))} e ${shown(TODAY)}.`
    expect(screen.getByText(range)).toBeVisible()
    await finish(app.user)
    expect(screen.getByText(`Data da venda: ${range}`)).toBeVisible()
    expect(session.sales.requestsTo("createSale")).toHaveLength(0)

    await app.user.click(screen.getByRole("button", { name: "Usar hoje" }))
    expect(screen.getByText("Hoje")).toBeVisible()
    await finish(app.user)
    await findToast(`Venda finalizada: ${shownBrl(6990)}`)
  })

  it("judges a label's expiry by the day of the sale", async () => {
    const { session } = oneRead()
    session.inventory.withStock({
      store: "Natal",
      variantId: "v-kaiak-25",
      quantity: 1,
      expiresOn: dayFromToday(-2),
    })
    const expired = session.inventory.unitCodes("Natal").at(-1) ?? ""
    const app = openSales("/vendas/nova", "phone", session)
    await pickDay(app.user, "Data da venda", PAST)
    await app.user.click(screen.getByRole("button", { name: "Ler etiquetas" }))
    await typeInScanner(app.user, "Ler etiquetas", expired)
    await app.user.click(await screen.findByRole("button", { name: "Fechar" }))
    expect(
      await screen.findByRole("heading", { name: "Itens (2)" })
    ).toBeVisible()
    await finish(app.user)
    expect(
      await findToast(`Venda finalizada: ${shownBrl(2 * 6990)}`)
    ).toBeVisible()
  })

  it("is pinned by a send with no answer, so tomorrow's retry is still today's sale", async () => {
    const { session } = oneRead()
    session.sales.failWith("createSale", "network")
    const app = openSales("/vendas/nova", "phone", session)
    await screen.findByText("Hoje")
    await finish(app.user)
    await screen.findByText(/Não deu para confirmar se a venda foi registrada/)
    expect(savedDraft()?.soldOn).toBe(TODAY)
    session.sales.recover("createSale")
    await finish(app.user, "Tentar de novo")
    await findToast(`Venda finalizada: ${shownBrl(6990)}`)
    expect(session.sales.requestsTo("createSale").at(-1)?.body).toMatchObject({
      sold_on: TODAY,
    })
  })

  it("puts the sale among those of its day in the list", async () => {
    const { session, codes } = oneRead()
    const sale = { store: "Natal", codes: [codes[1] ?? ""] }
    session.sales
      .withSale({ ...sale, day: dayFromToday(-3) })
      .withSale({ ...sale, codes: [codes[2] ?? ""], soldOn: PAST })
    openSales("/vendas", "phone", session)
    const list = await screen.findByRole("list", { name: "Vendas recentes" })
    const rows = within(list).getAllByRole("listitem")
    expect(rows[0]).toHaveTextContent(shown(dayFromToday(-3)))
    expect(rows[1]).toHaveTextContent(shown(PAST))
  })
})

describe("a fiado payment typed in later", () => {
  it("settles what was owed then, and says both days in the account", async () => {
    const session = owing()
    const app = openSales("/vendas/clientes/c-maria", "phone", session)
    await app.user.click(
      await screen.findByRole("button", { name: "Receber pagamento" })
    )
    const overlay = await screen.findByRole("dialog", {
      name: "Receber pagamento",
    })
    const inside = within(overlay)
    expect(inside.getByText("Hoje")).toBeVisible()
    await pickDay(app.user, "Data do pagamento", PAST)
    expect(
      inside.getByText(
        `Este pagamento vai ser registrado em ${shown(PAST)} (há 5 dias), não hoje.`
      )
    ).toBeVisible()
    const amount = inside.getByLabelText("Valor recebido")
    await app.user.clear(amount)
    await app.user.type(amount, "70")
    await choosePayment(app.user, "Pix", overlay)
    const send = inside.getByRole("button", { name: "Receber pagamento" })
    await app.user.click(send)
    expect(
      inside.getByText(
        (text) =>
          text.replace(/\s/g, " ") ===
          `Das vendas e dívidas antigas até ${shown(PAST)}, falta pagar R$ 69,90. Confira a data ou receba no máximo isso.`
      )
    ).toBeVisible()
    expect(session.sales.requestsTo("receivePayment")).toHaveLength(0)

    await app.user.clear(amount)
    await app.user.type(amount, "50")
    await app.user.click(send)
    const receipt = await screen.findByRole("dialog", {
      name: "Pagamento recebido",
    })
    expect(receipt).toHaveTextContent(`de Maria Souza, em ${shown(PAST)}.`)
    expect(session.sales.requestsTo("receivePayment")[0]?.body).toMatchObject({
      received_on: PAST,
      amount_cents: 5000,
    })
    await app.user.click(
      within(receipt).getByRole("button", { name: "Concluir" })
    )
    const payments = await screen.findByRole("list", {
      name: "Pagamentos recebidos",
    })
    expect(payments).toHaveTextContent(
      `${shown(PAST)} · Natal · Ana Souza · Registrado em ${shown(TODAY)}`
    )
    expect(
      screen.getByRole("link", {
        name: `Venda de ${shown(dayFromToday(-20))} em Natal`,
      })
    ).toBeVisible()
  })
})
