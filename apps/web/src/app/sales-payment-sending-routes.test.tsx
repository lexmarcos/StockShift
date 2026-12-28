import { cleanup, screen, waitFor, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import {
  savedWaitingPayment,
  waitingPaymentKey,
} from "@/features/sales/utils/waiting-payment"
import { shownBrl } from "@/testing/catalog-fixtures"
import { findToast } from "@/testing/find-toast"
import { ANA_ID, dayFromToday } from "@/testing/inventory-fixtures"
import {
  choosePayment,
  openSales,
  preloadSalesRoutes,
  salesSession,
  type SalesSession,
} from "@/testing/sales-fixtures"
import { companyToday } from "@/utils/expiry"

// A customer's payment on its way when nobody is looking. Its key used to
// live in the open overlay: left mid-send, the payment was recorded, nobody
// was told, and typing it again took the money off their debt twice.

beforeAll(preloadSalesRoutes)

const MARIA = "/vendas/clientes/c-maria"
const NOTICE = { name: "Pagamento sem confirmação" }
const UNCERTAIN = /Não deu para confirmar se o pagamento foi registrado/

type App = ReturnType<typeof openSales>

/** Maria owes R$ 69,90, in one late installment. */
function owing(): SalesSession {
  const session = salesSession()
  session.inventory.withStock({
    store: "Natal",
    variantId: "v-kaiak-25",
    quantity: 1,
  })
  session.sales
    .withCustomer({ id: "c-maria", name: "Maria Souza" })
    .withCustomer({ id: "c-joao", name: "João Lima" })
    .withSale({
      store: "Natal",
      codes: session.inventory.unitCodes("Natal"),
      customerId: "c-maria",
      day: dayFromToday(-50),
      payments: [
        {
          method: "fiado",
          amount_cents: 6990,
          installments: { count: 1, first_due_on: dayFromToday(-20) },
        },
      ],
    })
  return session
}

async function press(app: App, name: string) {
  await app.user.click(await screen.findByRole("button", { name }))
}

const receiveOverlay = () =>
  screen.findByRole("dialog", { name: "Receber pagamento" })

/** "Receber pagamento" of `amount` in Pix, sent. */
async function send(app: App, amount: string): Promise<HTMLElement> {
  await press(app, "Receber pagamento")
  const overlay = await receiveOverlay()
  const field = within(overlay).getByLabelText("Valor recebido")
  await app.user.clear(field)
  await app.user.type(field, amount)
  await choosePayment(app.user, "Pix", overlay)
  await app.user.click(
    within(overlay).getByRole("button", { name: "Receber pagamento" })
  )
  return overlay
}

async function close(app: App, overlay: HTMLElement) {
  const [button] = within(overlay).getAllByRole("button", { name: "Fechar" })
  if (button) await app.user.click(button)
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
}

const saved = () => savedWaitingPayment(window.localStorage, ANA_ID, "c-maria")

function sentBodies(session: SalesSession) {
  return session.sales.requestsTo("receivePayment").map(({ body }) => body)
}

function received(session: SalesSession): number[] {
  return session.sales.fiado.payments.map((payment) => payment.amount)
}

describe("a customer's payment on its way", () => {
  it("is on the device before it goes out: after a reload the same one goes again, once, with its receipt", async () => {
    const session = owing()
    const answer = session.sales.hold("receivePayment")
    session.sales.failWith("receivePayment", "lost-response")
    await send(openSales(MARIA, "phone", session), "20")
    await waitFor(() => expect(sentBodies(session)).toHaveLength(1))
    expect(saved()).toMatchObject({
      amount_cents: 2000,
      received_on: companyToday(),
    })
    expect(screen.queryByText(UNCERTAIN)).toBeNull()
    cleanup()
    answer()
    await waitFor(() => expect(received(session)).toEqual([2000]))

    const again = openSales(MARIA, "phone", session)
    const notice = await screen.findByRole("region", NOTICE)
    expect(notice).toHaveTextContent(
      /Um pagamento ficou sem confirmação: R\$\s20,00 em Pix, de/
    )
    // Another payment can't start before this one is settled.
    await press(again, "Receber pagamento")
    const overlay = await receiveOverlay()
    expect(within(overlay).getByText(UNCERTAIN)).toBeVisible()
    expect(within(overlay).getByLabelText("Valor recebido")).toHaveValue(
      "20,00"
    )
    expect(within(overlay).getByRole("radio", { name: "Pix" })).toBeChecked()
    await press(again, "Tentar de novo")

    const receipt = await screen.findByRole("dialog", {
      name: "Pagamento recebido",
    })
    expect(
      within(receipt).getByRole("region", { name: "Recibo" })
    ).toBeVisible()
    const [first, retry] = sentBodies(session)
    expect(retry).toEqual({ ...Object(first), received_on: companyToday() })
    expect(received(session)).toEqual([2000])
    expect(saved()).toBeNull()
    await press(again, "Concluir")
    expect(await screen.findByText(`Deve ${shownBrl(4990)}`)).toBeVisible()
    expect(screen.queryByRole("region", NOTICE)).toBeNull()
  })

  it("takes a second payment of the same amount once the first is settled", async () => {
    const session = owing()
    const app = openSales(MARIA, "phone", session)
    for (const _ of [1, 2]) {
      await send(app, "20")
      await screen.findByRole("dialog", { name: "Pagamento recebido" })
      await press(app, "Concluir")
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    }
    expect(received(session)).toEqual([2000, 2000])
  })

  it("is said in a toast when she closed it, and 'Ver recibo' opens the receipt", async () => {
    const session = owing()
    const answer = session.sales.hold("receivePayment")
    const app = openSales(MARIA, "phone", session)
    await close(app, await send(app, "69,90"))
    expect(await screen.findByRole("region", NOTICE)).toHaveTextContent(
      /Registrando o pagamento/
    )
    answer()

    expect(
      await findToast(`Pagamento de Maria Souza registrado: ${shownBrl(6990)}`)
    ).toBeVisible()
    expect(await screen.findByText("Nada a pagar no fiado.")).toBeVisible()
    expect(screen.queryByRole("region", NOTICE)).toBeNull()
    await press(app, "Ver recibo")
    expect(
      await screen.findByRole("dialog", { name: "Recibo do pagamento" })
    ).toBeVisible()
    expect(app.router.state.location.state).toBeNull()
  })

  it("closes the overlay she opened again when the first one's answer comes", async () => {
    const session = owing()
    const answer = session.sales.hold("receivePayment")
    const app = openSales(MARIA, "phone", session)
    await close(app, await send(app, "20"))
    await press(app, "Receber pagamento")
    const overlay = await receiveOverlay()
    expect(
      within(overlay).getByRole("button", { name: "Recebendo" })
    ).toBeDisabled()
    expect(within(overlay).getByLabelText("Valor recebido")).toBeDisabled()
    answer()

    expect(
      await findToast(`Pagamento de Maria Souza registrado: ${shownBrl(2000)}`)
    ).toBeVisible()
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Receber pagamento" })
      ).toBeNull()
    )
    expect(received(session)).toEqual([2000])
  })

  it("can be checked even when it settled everything they owed", async () => {
    const session = owing()
    session.sales.failWith("receivePayment", "lost-response")
    const app = openSales(MARIA, "phone", session)
    const overlay = await send(app, "69,90")
    await within(overlay).findByText(UNCERTAIN)
    await close(app, overlay)

    expect(await screen.findByText("Nada a pagar no fiado.")).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Receber pagamento" })
    ).toBeNull()
    await press(app, "Conferir pagamento")
    await press(app, "Tentar de novo")
    await screen.findByRole("dialog", { name: "Pagamento recebido" })
    expect(received(session)).toEqual([6990])
  })

  it("is let go by a refusal, said on the payment, which can then be changed", async () => {
    const session = owing()
    session.sales.failWith("receivePayment", "network")
    const app = openSales(MARIA, "phone", session)
    const overlay = await send(app, "69,90")
    await within(overlay).findByText(UNCERTAIN)
    // Meanwhile someone else received part of it: this one never arrived.
    session.sales.recover("receivePayment")
    session.sales.withCustomerPayment({
      customerId: "c-maria",
      store: "Natal",
      amountCents: 5000,
    })
    await press(app, "Tentar de novo")

    expect(
      await within(overlay).findByText(/Receba no máximo isso\./)
    ).toBeVisible()
    expect(saved()).toBeNull()
    const field = within(overlay).getByLabelText("Valor recebido")
    expect(field).toBeEnabled()
    expect(field).toHaveFocus()
    await app.user.clear(field)
    await app.user.type(field, "19,90")
    await press(app, "Receber pagamento")
    await screen.findByRole("dialog", { name: "Pagamento recebido" })
    expect(received(session)).toEqual([5000, 1990])
  })

  it("finds its receipt when the API's day wasn't the phone's (midnight)", async () => {
    const session = owing()
    session.inventory.onDay(dayFromToday(1))
    session.sales.failWith("receivePayment", "lost-response")
    const app = openSales(MARIA, "phone", session)
    const overlay = await send(app, "20")
    await within(overlay).findByText(UNCERTAIN)
    await press(app, "Tentar de novo")
    await screen.findByRole("dialog", { name: "Pagamento recebido" })
    expect(received(session)).toEqual([2000])
    expect(saved()).toBeNull()
  })

  it("waits for its own customer only", async () => {
    const session = owing()
    session.sales.failWith("receivePayment", "network")
    const app = openSales(MARIA, "phone", session)
    await within(await send(app, "20")).findByText(UNCERTAIN)
    cleanup()
    openSales("/vendas/clientes/c-joao", "phone", session)
    await screen.findByRole("heading", { name: "João Lima" })
    expect(screen.queryByRole("region", NOTICE)).toBeNull()
    expect(waitingPaymentKey(ANA_ID, "c-joao")).not.toBe(
      waitingPaymentKey(ANA_ID, "c-maria")
    )
  })
})

describe("how the customer paid", () => {
  it("is asked: nothing comes chosen, and receiving goes to the choice", async () => {
    const session = owing()
    const app = openSales(MARIA, "phone", session)
    await press(app, "Receber pagamento")
    const overlay = await receiveOverlay()
    const group = within(overlay).getByRole("radiogroup", {
      name: "Forma de pagamento",
    })
    expect(
      within(group)
        .getAllByRole("radio")
        .map((radio) => radio.textContent)
    ).toEqual(["Dinheiro", "Pix", "Cartão de débito", "Cartão de crédito"])
    expect(within(group).queryByRole("radio", { checked: true })).toBeNull()

    await app.user.click(
      within(overlay).getByRole("button", { name: "Receber pagamento" })
    )
    expect(
      within(group).getByText("Escolha como o cliente pagou.")
    ).toBeVisible()
    expect(group).toHaveFocus()
    expect(sentBodies(session)).toEqual([])
    expect(saved()).toBeNull()
  })
})
