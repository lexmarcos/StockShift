import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import { shownBrl } from "@/testing/catalog-fixtures"
import type { OldDebtFixture } from "@/testing/fake-sales-old-debts"
import { findToast } from "@/testing/find-toast"
import { dayFromToday } from "@/testing/inventory-fixtures"
import { cardData, cardFile } from "@/testing/old-debt-fixtures"
import type { Device } from "@/testing/render-app"
import {
  choosePayment,
  openSales,
  preloadSalesRoutes,
  salesSession,
} from "@/testing/sales-fixtures"

beforeAll(preloadSalesRoutes)

const RITA = "/vendas/clientes/c-rita"
const RECORD = `${RITA}/divida-antiga`
const RECORDED = `Dívida antiga registrada: ${shownBrl(15_000)}`
const DEVICES: Device[] = ["phone", "desktop"]
const AS_OF = dayFromToday(-20)

type App = ReturnType<typeof openSales>
type Options = Parameters<typeof salesSession>[0]

/** "10/01/2027" for "2027-01-10". */
function shownDay(iso: string): string {
  return iso.split("-").toReversed().join("/")
}

/** Rita Campos in Natal, owing R$ 150,00 of an old debt when `debt` is given. */
function withRita(debt?: Partial<OldDebtFixture>, options: Options = {}) {
  const session = salesSession(options)
  session.sales.withCustomer({ id: "c-rita", name: "Rita Campos" })
  if (debt)
    session.sales.withOldDebt({
      id: "old-1",
      customerId: "c-rita",
      store: "Natal",
      amountCents: 15_000,
      asOf: AS_OF,
      ...debt,
    })
  return session
}

const LINES: OldDebtFixture["lines"] = [
  {
    kind: "purchase",
    amount_cents: 11_000,
    happened_on: null,
    description: "Kit de banho",
  },
]

async function owingList(): Promise<HTMLElement> {
  return screen.findByRole("list", { name: "A pagar" })
}

async function openVoid(app: App): Promise<HTMLElement> {
  await app.user.click(
    await screen.findByRole("button", {
      name: `Anular dívida antiga de ${shownDay(AS_OF)}`,
    })
  )
  return screen.findByRole("dialog", { name: "Anular dívida antiga" })
}

describe.each(DEVICES)("Dívida antiga (%s)", (device) => {
  it("is typed on the customer's page and shows there", async () => {
    const app = openSales(RITA, device, withRita())
    await app.user.click(
      await screen.findByRole("link", { name: "Registrar dívida antiga" })
    )
    const send = await screen.findByRole("button", { name: "Registrar dívida" })
    await app.user.click(send)
    expect(await screen.findByText("Informe quanto falta pagar.")).toBeVisible()

    await app.user.type(screen.getByLabelText("Quanto falta pagar"), "150")
    fireEvent.change(screen.getByLabelText("Data do saldo"), {
      target: { value: AS_OF },
    })
    await app.user.type(
      screen.getByLabelText("Observação (opcional)"),
      "Caderno azul"
    )
    await app.user.click(send)

    expect(await findToast(RECORDED)).toBeVisible()
    const owing = await owingList()
    expect(within(owing).getByText("Dívida antiga")).toBeVisible()
    expect(
      within(owing).getByText(`saldo em ${shownDay(AS_OF)} · Natal`)
    ).toBeVisible()
    expect(within(owing).getByText("Sem prazo")).toBeVisible()
    expect(within(owing).getByText("Caderno azul")).toBeVisible()
    expect(screen.getByText(`Deve ${shownBrl(15_000)}`)).toBeVisible()
    expect(
      app.session.sales.requestsTo("recordOldDebt")[0]?.body
    ).toMatchObject({
      opening_cents: 15_000,
      amount_cents: 15_000,
      as_of: AS_OF,
      due_on: null,
      note: "Caderno azul",
      lines: [],
    })
    expect(
      screen.queryByRole("link", { name: "Registrar dívida antiga" })
    ).toBeNull()
  })

  it("shows its deadline, days late and the card's lines on request", async () => {
    const dueOn = dayFromToday(-3)
    const app = openSales(
      RITA,
      device,
      withRita({ dueOn, openingCents: 4000, lines: LINES })
    )
    const owing = await owingList()
    expect(within(owing).getByText(`Prazo ${shownDay(dueOn)}`)).toBeVisible()
    expect(within(owing).getByText("Atrasada há 3 dias")).toBeVisible()
    expect(screen.getByText(`${shownBrl(15_000)} atrasado`)).toBeVisible()
    expect(within(owing).queryByText("Kit de banho")).toBeNull()

    const open = within(owing).getByRole("button", { name: "Ver a ficha" })
    expect(open).toHaveAttribute("aria-expanded", "false")
    await app.user.click(open)
    expect(within(owing).getByText("Kit de banho")).toBeVisible()
    await app.user.click(
      within(owing).getByRole("button", { name: "Fechar a ficha" })
    )
    expect(within(owing).queryByText("Kit de banho")).toBeNull()
  })

  it("is settled first by a payment, whose receipt says so", async () => {
    const app = openSales(RITA, device, withRita({}))
    await app.user.click(
      await screen.findByRole("button", { name: "Receber pagamento" })
    )
    const overlay = await screen.findByRole("dialog", {
      name: "Receber pagamento",
    })
    expect(overlay).toHaveTextContent("O pagamento abate a dívida antiga.")
    const amount = within(overlay).getByLabelText("Valor recebido")
    await app.user.clear(amount)
    await app.user.type(amount, "50")
    await choosePayment(app.user, "Pix", overlay)
    await app.user.click(
      within(overlay).getByRole("button", { name: "Receber pagamento" })
    )
    const receipt = await screen.findByRole("dialog", {
      name: "Pagamento recebido",
    })
    const words = `Dívida antiga, saldo de ${shownDay(AS_OF)} · ${shownBrl(5000)} de ${shownBrl(15_000)}`
    expect(within(receipt).getByText(words)).toBeVisible()
    await app.user.click(
      within(receipt).getByRole("button", { name: "Concluir" })
    )

    const owing = await owingList()
    expect(
      await within(owing).findByText(`Em aberto · pago ${shownBrl(5000)}`)
    ).toBeVisible()
    expect(within(owing).getByText(shownBrl(10_000))).toBeVisible()
    expect(within(owing).queryByRole("button", { name: /^Anular/ })).toBeNull()
    expect(
      within(
        await screen.findByRole("list", { name: "Pagamentos recebidos" })
      ).getByText(words)
    ).toBeVisible()
  })

  it("is voided with a reason, and may be recorded again", async () => {
    const app = openSales(RITA, device, withRita({}))
    const overlay = await openVoid(app)
    await waitFor(() =>
      expect(
        within(overlay).getByRole("button", { name: "Manter dívida" })
      ).toHaveFocus()
    )
    await app.user.type(
      within(overlay).getByLabelText("Motivo (opcional)"),
      "Valor errado"
    )
    await app.user.click(
      within(overlay).getByRole("button", { name: "Anular dívida" })
    )
    expect(await findToast("Dívida antiga anulada")).toBeVisible()
    const settled = await screen.findByRole("list", {
      name: "Pagas e canceladas",
    })
    expect(within(settled).getByText(/^Anulada em /)).toBeVisible()
    expect(within(settled).getByText("Motivo: Valor errado")).toBeVisible()
    expect(
      await screen.findByRole("link", { name: "Registrar dívida antiga" })
    ).toBeVisible()
  })
})

describe("voiding when something goes wrong", () => {
  it("counts a retry after a lost answer as done", async () => {
    const session = withRita({})
    session.sales.failWith("voidOldDebt", "lost-response")
    const app = openSales(RITA, "phone", session)
    const overlay = await openVoid(app)
    const send = within(overlay).getByRole("button", { name: "Anular dívida" })
    await app.user.click(send)
    expect(
      await within(overlay).findByText(
        /Não deu para confirmar se a dívida foi anulada/
      )
    ).toBeVisible()
    session.sales.recover("voidOldDebt")
    await app.user.click(
      within(overlay).getByRole("button", { name: "Anular dívida" })
    )
    expect(await findToast("Dívida antiga anulada")).toBeVisible()
  })

  it("says a payment came in meanwhile", async () => {
    const session = withRita({})
    const app = openSales(RITA, "phone", session)
    const overlay = await openVoid(app)
    session.sales.withCustomerPayment({
      customerId: "c-rita",
      store: "Natal",
      amountCents: 5000,
    })
    await app.user.click(
      within(overlay).getByRole("button", { name: "Anular dívida" })
    )
    expect(
      await within(overlay).findByText(/^Um pagamento já abateu/)
    ).toBeVisible()
  })
})

describe("Registrar dívida antiga", () => {
  it("fills it from a card file, warning of another name", async () => {
    const app = openSales(RECORD, "phone", withRita())
    await app.user.click(
      await screen.findByRole("button", { name: "Usar arquivo da ficha" })
    )
    await app.user.upload(
      await screen.findByLabelText("Arquivo da ficha"),
      cardFile(cardData({ customer: { name: "Rute Alves", phone: null } }))
    )
    expect(
      await screen.findByText(
        "A ficha está no nome de Rute Alves, e a dívida vai para Rita Campos. Confira se é a mesma pessoa."
      )
    ).toBeVisible()
    expect(screen.queryByRole("radio")).toBeNull()
    await app.user.click(
      screen.getByRole("button", { name: "Registrar dívida" })
    )
    expect(await findToast(RECORDED)).toBeVisible()
    expect(app.session.sales.requestsTo("createCustomer")).toHaveLength(0)
  })

  it("keeps the draft and its key after a lost answer, though the debt now exists", async () => {
    const session = withRita()
    session.sales.failWith("recordOldDebt", "lost-response")
    const app = openSales(RECORD, "phone", session)
    await app.user.type(
      await screen.findByLabelText("Quanto falta pagar"),
      "150"
    )
    await app.user.click(
      screen.getByRole("button", { name: "Registrar dívida" })
    )
    await screen.findByText(
      /^Não deu para confirmar se a dívida foi registrada/
    )
    expect(screen.getByLabelText("Quanto falta pagar")).toBeDisabled()
    session.sales.recover("recordOldDebt")
    await app.user.click(screen.getByRole("button", { name: "Tentar de novo" }))
    expect(await findToast(RECORDED)).toBeVisible()
    expect(session.sales.fiado.oldDebts.debts).toHaveLength(1)
  })

  it("says there is one already", async () => {
    openSales(RECORD, "phone", withRita({}))
    expect(
      await screen.findByText(/^Já existe uma dívida antiga em Natal/)
    ).toBeVisible()
    expect(screen.queryByLabelText("Quanto falta pagar")).toBeNull()
  })

  it("is for sales.cancel only", async () => {
    openSales(RECORD, "phone", withRita(undefined, { seller: true }))
    expect(
      await screen.findByText("Você não tem acesso a esta página.")
    ).toBeVisible()
  })

  it("shows a seller the debt, without voiding or recording", async () => {
    openSales(RITA, "phone", withRita({}, { seller: true }))
    const owing = await owingList()
    expect(within(owing).getByText("Dívida antiga")).toBeVisible()
    expect(screen.queryByRole("button", { name: /^Anular/ })).toBeNull()
    expect(
      screen.queryByRole("link", { name: "Registrar dívida antiga" })
    ).toBeNull()
  })

  it("isn't offered for an archived customer", async () => {
    const session = salesSession()
    session.sales.withCustomer({ id: "c-rita", name: "Rita", archived: true })
    openSales(RITA, "phone", session)
    await screen.findByRole("heading", { name: "Rita" })
    expect(
      screen.queryByRole("link", { name: "Registrar dívida antiga" })
    ).toBeNull()
  })
})

describe("Atrasados", () => {
  it("lists someone who owes only an old debt past its deadline", async () => {
    openSales(
      "/vendas/atrasados",
      "phone",
      withRita({ dueOn: dayFromToday(-3) })
    )
    expect(
      await screen.findByText("Dívida antiga atrasada há 3 dias")
    ).toBeVisible()
  })

  it("leaves out an old debt without a deadline", async () => {
    openSales("/vendas/atrasados", "phone", withRita({}))
    expect(
      await screen.findByText("Ninguém com fiado atrasado nas suas lojas.")
    ).toBeVisible()
  })
})
