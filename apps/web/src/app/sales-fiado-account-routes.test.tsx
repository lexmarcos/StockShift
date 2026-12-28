import { screen, waitFor, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"
import { z } from "zod"

import { shownBrl } from "@/testing/catalog-fixtures"
import { addDays } from "@/testing/fake-inventory-rules"
import { addMonths, lateDays } from "@/testing/fake-sales-fiado-rules"
import { findToast } from "@/testing/find-toast"
import { dayFromToday } from "@/testing/inventory-fixtures"
import type { Device } from "@/testing/render-app"
import {
  choosePayment,
  openSales,
  preloadSalesRoutes,
  salesSession,
  type SalesSession,
} from "@/testing/sales-fixtures"
import { companyToday } from "@/utils/expiry"

beforeAll(preloadSalesRoutes)

const DEVICES: Device[] = ["phone", "desktop"]

/** "10/01/2027" for "2027-01-10". */
function shownDay(iso: string): string {
  return iso.split("-").toReversed().join("/")
}

const LATE_FIRST = dayFromToday(-45)
const OPEN_FIRST = dayFromToday(10)

/**
 * Natal: 3 Kaiak 25 ml (R$ 69,90). Maria Souza bought two of them:
 * - sale-a, 50 days ago, all on fiado in 2 installments from 45 days ago
 *   (R$ 34,95 + R$ 34,95, both late);
 * - sale-b, today, R$ 29,90 by Pix and R$ 40,00 on fiado in 2 installments
 *   from 10 days ahead (R$ 20,00 + R$ 20,00, open).
 * She owes R$ 109,90, R$ 69,90 of it late.
 */
function withFiado(session: SalesSession = salesSession()) {
  session.inventory.withStock({
    store: "Natal",
    variantId: "v-kaiak-25",
    quantity: 3,
  })
  const [a = "", b = "", free = ""] = session.inventory.unitCodes("Natal")
  session.sales
    .withCustomer({ id: "c-maria", name: "Maria Souza", phone: "84998765432" })
    .withSale({
      id: "sale-a",
      store: "Natal",
      codes: [a],
      customerId: "c-maria",
      day: dayFromToday(-50),
      payments: [
        {
          method: "fiado",
          amount_cents: 6990,
          installments: { count: 2, first_due_on: LATE_FIRST },
        },
      ],
    })
    .withSale({
      id: "sale-b",
      store: "Natal",
      codes: [b],
      customerId: "c-maria",
      payments: [
        { method: "pix", amount_cents: 2990 },
        {
          method: "fiado",
          amount_cents: 4000,
          installments: { count: 2, first_due_on: OPEN_FIRST },
        },
      ],
    })
  return { session, free }
}

/** All of a sale on fiado, one installment from 45 days ago. */
function fiadoOf(cents: number) {
  return [
    {
      method: "fiado",
      amount_cents: cents,
      installments: { count: 1, first_due_on: LATE_FIRST },
    },
  ]
}

type App = ReturnType<typeof openSales>

async function openReceive(app: App): Promise<HTMLElement> {
  await app.user.click(
    await screen.findByRole("button", { name: "Receber pagamento" })
  )
  return screen.findByRole("dialog", { name: "Receber pagamento" })
}

async function typeAmount(app: App, overlay: HTMLElement, amount: string) {
  const field = within(overlay).getByLabelText("Valor recebido")
  await app.user.clear(field)
  await app.user.type(field, amount)
}

const keyed = z.object({ idempotency_key: z.string() })

function paymentKeys(session: SalesSession): string[] {
  return session.sales
    .requestsTo("receivePayment")
    .map((request) => keyed.parse(request.body).idempotency_key)
}

describe.each(DEVICES)("Fiado do cliente (%s)", (device) => {
  it("shows what the customer owes, late first, and settles a partial payment oldest first", async () => {
    const { session } = withFiado()
    const app = openSales("/vendas/clientes/c-maria", device, session)

    const fiado = await screen.findByRole("region", { name: "Fiado" })
    expect(within(fiado).getByText(`Deve ${shownBrl(10_990)}`)).toBeVisible()
    expect(within(fiado).getByText(`${shownBrl(6990)} atrasado`)).toBeVisible()
    const owing = within(fiado).getByRole("list", { name: "A pagar" })
    expect(
      within(owing).getByText(
        `Atrasada há ${lateDays(LATE_FIRST, companyToday())} dias`
      )
    ).toBeVisible()
    expect(within(owing).getAllByText("Em aberto")).toHaveLength(2)

    const overlay = await openReceive(app)
    expect(within(overlay).getByLabelText("Valor recebido")).toHaveValue(
      "69,90"
    )
    await typeAmount(app, overlay, "50")
    await choosePayment(app.user, "Dinheiro", overlay)
    await app.user.click(
      within(overlay).getByRole("button", { name: "Receber pagamento" })
    )

    const receipt = await screen.findByRole("dialog", {
      name: "Pagamento recebido",
    })
    const settled = within(receipt).getByRole("list", { name: "Quitou" })
    expect(
      within(settled)
        .getAllByRole("listitem")
        .map((item) => item.textContent?.replace(/\s/g, " "))
    ).toEqual([
      `Parcela 1 de 2 · vencimento ${shownDay(LATE_FIRST)} · R$ 34,95`,
      `Parcela 2 de 2 · vencimento ${shownDay(addMonths(LATE_FIRST, 1))} · R$ 15,05 de R$ 34,95`,
    ])
    expect(session.sales.requestsTo("receivePayment")[0]?.body).toEqual({
      store_id: "store-natal",
      idempotency_key: paymentKeys(session)[0],
      method: "cash",
      amount_cents: 5000,
      note: null,
    })
    await app.user.click(
      within(receipt).getByRole("button", { name: "Concluir" })
    )

    expect(
      await within(fiado).findByText(`Deve ${shownBrl(5990)}`)
    ).toBeVisible()
    const payments = within(fiado).getByRole("list", {
      name: "Pagamentos recebidos",
    })
    expect(within(payments).getByText(shownBrl(5000))).toBeVisible()
    expect(
      within(fiado).getByRole("list", { name: "Pagas e canceladas" })
    ).toBeVisible()
  })

  it("refuses more than owed in words with the balance: before sending, and when the API's balance changed", async () => {
    const { session } = withFiado()
    const app = openSales("/vendas/clientes/c-maria", device, session)
    const overlay = await openReceive(app)

    await choosePayment(app.user, "Pix", overlay)
    await typeAmount(app, overlay, "200")
    await app.user.click(
      within(overlay).getByRole("button", { name: "Receber pagamento" })
    )
    expect(
      await within(overlay).findByText(
        `O valor passa do que o cliente deve: ${shownBrl(10_990)}. Receba no máximo isso.`
      )
    ).toBeVisible()
    expect(session.sales.requestsTo("receivePayment")).toHaveLength(0)

    // Someone received R$ 50,00 in the meantime: the screen still says 109,90.
    session.sales.withCustomerPayment({
      customerId: "c-maria",
      store: "Natal",
      amountCents: 5000,
    })
    await typeAmount(app, overlay, "109,90")
    await app.user.click(
      within(overlay).getByRole("button", { name: "Receber pagamento" })
    )
    expect(
      await within(overlay).findByText(
        `O valor passa do que o cliente deve: ${shownBrl(5990)}. Receba no máximo isso.`
      )
    ).toBeVisible()

    await typeAmount(app, overlay, "59,90")
    // The refusal was about the amount sent: another one clears it.
    expect(
      within(overlay).queryByText(/passa do que o cliente deve/)
    ).toBeNull()
    await app.user.click(
      within(overlay).getByRole("button", { name: "Receber pagamento" })
    )
    expect(
      await screen.findByRole("dialog", { name: "Pagamento recebido" })
    ).toBeVisible()
    const [refused, received] = paymentKeys(session)
    expect(received).not.toBe(refused)
    expect(session.sales.fiado.payments).toHaveLength(2)
  })

  it("keeps the payment's key after a lost answer: 'Tentar de novo' gets the same receipt, never a second payment", async () => {
    const { session } = withFiado()
    session.sales.failWith("receivePayment", "lost-response")
    const app = openSales("/vendas/clientes/c-maria", device, session)
    const overlay = await openReceive(app)
    await choosePayment(app.user, "Pix", overlay)
    await app.user.click(
      within(overlay).getByRole("button", { name: "Receber pagamento" })
    )

    expect(
      await within(overlay).findByText(
        /Não deu para confirmar se o pagamento foi registrado/
      )
    ).toBeVisible()
    expect(within(overlay).getByLabelText("Valor recebido")).toBeDisabled()
    // The payment went through: the account behind now says R$ 40,00, and
    // the same R$ 69,90 must not read as "too big" while it's uncertain.
    expect(
      await screen.findByText(`Deve ${shownBrl(4000)}`)
    ).toBeInTheDocument()
    expect(
      within(overlay).queryByText(/passa do que o cliente deve/)
    ).toBeNull()
    await app.user.click(
      within(overlay).getByRole("button", { name: "Tentar de novo" })
    )

    const receipt = await screen.findByRole("dialog", {
      name: "Pagamento recebido",
    })
    expect(within(receipt).getAllByRole("listitem")).toHaveLength(2)
    const [first, retry] = paymentKeys(session)
    expect(retry).toBe(first)
    expect(session.sales.fiado.payments).toHaveLength(1)
  })

  it("counts and settles only the installments of the stores she reaches", async () => {
    const session = salesSession({ seller: true })
    session.inventory
      .withStock({ store: "Natal", variantId: "v-kaiak-25", quantity: 1 })
      .withStock({ store: "Janduís", variantId: "v-kaiak-25", quantity: 1 })
    session.sales
      .withCustomer({ id: "c-maria", name: "Maria Souza" })
      // Janduís's is older: a payment would settle it first if she reached it.
      .withSale({
        id: "sale-janduis",
        store: "Janduís",
        codes: session.inventory.unitCodes("Janduís"),
        customerId: "c-maria",
        day: dayFromToday(-60),
        payments: fiadoOf(6990),
      })
      .withSale({
        id: "sale-natal",
        store: "Natal",
        codes: session.inventory.unitCodes("Natal"),
        customerId: "c-maria",
        day: dayFromToday(-50),
        payments: fiadoOf(6990),
      })
    const app = openSales("/vendas/clientes/c-maria", device, session)

    const fiado = await screen.findByRole("region", { name: "Fiado" })
    expect(within(fiado).getByText(`Deve ${shownBrl(6990)}`)).toBeVisible()
    expect(
      within(within(fiado).getByRole("list", { name: "A pagar" })).getAllByRole(
        "listitem"
      )
    ).toHaveLength(1)
    const overlay = await openReceive(app)
    await choosePayment(app.user, "Pix", overlay)
    await app.user.click(
      within(overlay).getByRole("button", { name: "Receber pagamento" })
    )

    const receipt = await screen.findByRole("dialog", {
      name: "Pagamento recebido",
    })
    expect(within(receipt).getAllByRole("listitem")).toHaveLength(1)
    expect(
      session.sales.fiado.allocations.map((a) => [a.saleId, a.amount])
    ).toEqual([["sale-natal", 6990]])
  })

  it("judges 'late' on the API's day", async () => {
    const { session } = withFiado()
    // A day after sale-b's second installment was due.
    const later = addDays(addMonths(OPEN_FIRST, 1), 1)
    session.inventory.onDay(later)
    openSales("/vendas/clientes/c-maria", device, session)

    const fiado = await screen.findByRole("region", { name: "Fiado" })
    const owing = within(fiado).getByRole("list", { name: "A pagar" })
    expect(within(owing).queryByText("Em aberto")).toBeNull()
    expect(
      within(owing).getByText(`Atrasada há ${lateDays(OPEN_FIRST, later)} dias`)
    ).toBeVisible()
    expect(within(owing).getByText("Atrasada há 1 dia")).toBeVisible()
    expect(
      within(fiado).getByText(`${shownBrl(10_990)} atrasado`)
    ).toBeVisible()
  })

  it("lists who is late, longest overdue first, page by page, each opening the customer", async () => {
    const session = salesSession()
    withFiado(session)
    session.inventory.withStock({
      store: "Natal",
      variantId: "v-sab",
      quantity: 2,
    })
    const [soapLate = "", soapOpen = ""] = session.inventory.store.units
      .filter((unit) => unit.variantId === "v-sab")
      .map((unit) => unit.code)
    const joaoFirst = dayFromToday(-80)
    session.sales
      .withCustomer({ id: "c-joao", name: "João Lima" })
      .withCustomer({ id: "c-ana", name: "Ana Paula" })
      .withSale({
        store: "Natal",
        codes: [soapLate],
        customerId: "c-joao",
        day: dayFromToday(-90),
        payments: [
          {
            method: "fiado",
            amount_cents: 990,
            installments: { count: 1, first_due_on: joaoFirst },
          },
        ],
      })
      .withSale({
        store: "Natal",
        codes: [soapOpen],
        customerId: "c-ana",
        payments: [
          {
            method: "fiado",
            amount_cents: 990,
            installments: { count: 1, first_due_on: OPEN_FIRST },
          },
        ],
      })
      .withPageSize(1)
    const app = openSales("/vendas", device, session)

    await app.user.click(
      await screen.findByRole("link", { name: /Fiado atrasado/ })
    )
    const list = await screen.findByRole("list", {
      name: "Clientes com fiado atrasado",
    })
    const joao = within(list).getByRole("link", { name: /João Lima/ })
    expect(
      within(joao).getByText(
        `1 parcela atrasada · a mais antiga há ${lateDays(joaoFirst, companyToday())} dias`
      )
    ).toBeVisible()
    expect(within(joao).getByText(shownBrl(990))).toBeVisible()
    await app.user.click(screen.getByRole("button", { name: "Carregar mais" }))
    const maria = await within(list).findByRole("link", { name: /Maria Souza/ })
    expect(
      within(maria).getByText(
        `2 parcelas atrasadas · a mais antiga há ${lateDays(LATE_FIRST, companyToday())} dias`
      )
    ).toBeVisible()
    expect(within(maria).getByText(shownBrl(6990))).toBeVisible()
    expect(within(maria).getByText(`deve ${shownBrl(10_990)}`)).toBeVisible()
    expect(within(maria).getByText("(84) 99876-5432")).toBeVisible()
    expect(within(list).queryByText(/Ana Paula/)).toBeNull()
    expect(screen.queryByRole("button", { name: "Carregar mais" })).toBeNull()

    await app.user.click(maria)
    expect(
      await screen.findByRole("heading", { name: "Maria Souza" })
    ).toBeVisible()
    expect(
      await screen.findByRole("button", { name: "Receber pagamento" })
    ).toBeVisible()
  })

  it("cancels a fiado sale with a payment received: gives back the Pix and what was paid of its installments, and voids them", async () => {
    const session = salesSession()
    session.inventory.withStock({
      store: "Natal",
      variantId: "v-kaiak-25",
      quantity: 1,
    })
    session.sales
      .withCustomer({ id: "c-maria", name: "Maria Souza" })
      .withSale({
        id: "sale-b",
        store: "Natal",
        codes: session.inventory.unitCodes("Natal"),
        customerId: "c-maria",
        payments: [
          { method: "pix", amount_cents: 2990 },
          {
            method: "fiado",
            amount_cents: 4000,
            installments: { count: 2, first_due_on: OPEN_FIRST },
          },
        ],
      })
      .withCustomerPayment({
        customerId: "c-maria",
        store: "Natal",
        amountCents: 2500,
      })
    const app = openSales("/vendas/sale-b", device, session)

    const fiado = await screen.findByRole("region", { name: "Fiado" })
    expect(within(fiado).getByText(shownBrl(2500))).toBeVisible()
    expect(within(fiado).getByText(shownBrl(1500))).toBeVisible()
    expect(within(fiado).getByText("Paga")).toBeVisible()
    expect(
      within(fiado).getByText(`Em aberto · pago ${shownBrl(500)}`)
    ).toBeVisible()

    await app.user.click(screen.getByRole("button", { name: "Cancelar venda" }))
    const overlay = await screen.findByRole("dialog", {
      name: "Cancelar venda",
    })
    expect(
      within(overlay).getByText(
        `1 unidade volta para o estoque de Natal. As parcelas do fiado são canceladas: o cliente não deve mais nada desta venda. Devolva ${shownBrl(5490)}, o que foi recebido (${shownBrl(2500)} dele em parcelas do fiado já pagas).`
      )
    ).toBeVisible()
    await app.user.click(
      within(overlay).getByRole("button", { name: "Cancelar venda" })
    )

    expect(await findToast("Venda cancelada")).toBeVisible()
    expect(session.sales.requestsTo("cancelSale")[0]?.body).toEqual({
      refunds: [{ method: "pix", amount_cents: 5490 }],
      reason: null,
    })
    await screen.findByRole("region", { name: "Venda cancelada" })
    await waitFor(() =>
      expect(
        within(screen.getByRole("region", { name: "Fiado" })).getAllByText(
          "Cancelada"
        )
      ).toHaveLength(2)
    )
    expect(screen.queryByText("Falta pagar")).toBeNull()

    await app.user.click(
      screen.getByRole("link", { name: "Ver fiado de Maria Souza" })
    )
    expect(await screen.findByText("Nada a pagar no fiado.")).toBeVisible()
  })
})
