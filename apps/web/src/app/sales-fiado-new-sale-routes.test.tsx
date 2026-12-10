import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import { pickOption, shownBrl } from "@/testing/catalog-fixtures"
import { addDays } from "@/testing/fake-inventory-rules"
import { addMonths, parseDay } from "@/testing/fake-sales-fiado-rules"
import { findToast } from "@/testing/find-toast"
import { typeInScanner } from "@/testing/inventory-fixtures"
import type { Device } from "@/testing/render-app"
import {
  openSales,
  preloadSalesRoutes,
  saleKeys,
  salesSession,
} from "@/testing/sales-fixtures"
import { companyToday } from "@/utils/expiry"

beforeAll(preloadSalesRoutes)

const DEVICES: Device[] = ["phone", "desktop"]
const SCANNER = "Ler etiquetas"
const NEEDS_CUSTOMER =
  "Fiado precisa de cliente: escolha quem vai pagar depois."

/** Natal: 2 Kaiak 25 ml (R$ 69,90 each); Maria Souza is a customer. */
function stocked() {
  const session = salesSession()
  session.inventory.withStock({
    store: "Natal",
    variantId: "v-kaiak-25",
    quantity: 2,
  })
  session.sales.withCustomer({ id: "c-maria", name: "Maria Souza" })
  return { session, codes: session.inventory.unitCodes("Natal") }
}

type App = ReturnType<typeof openSales>

async function scan(app: App, codes: readonly string[]) {
  await app.user.click(await screen.findByRole("button", { name: SCANNER }))
  for (const code of codes) await typeInScanner(app.user, SCANNER, code)
  const scanner = screen.getByRole("dialog", { name: SCANNER })
  await within(scanner).findByText(
    `${codes.length === 1 ? "1 unidade" : `${codes.length} unidades`} · ${shownBrl(6990 * codes.length)}`
  )
  await app.user.click(within(scanner).getByRole("button", { name: "Fechar" }))
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: SCANNER })).toBeNull()
  )
}

async function pickMaria(app: App, button: HTMLElement) {
  await app.user.click(button)
  const picker = await screen.findByRole("dialog", { name: "Cliente da venda" })
  await app.user.type(
    within(picker).getByRole("searchbox", { name: "Buscar clientes" }),
    "mari"
  )
  await app.user.click(
    await within(picker).findByRole("button", { name: /^Maria Souza/ })
  )
  await waitFor(() =>
    expect(
      screen.queryByRole("dialog", { name: "Cliente da venda" })
    ).toBeNull()
  )
}

function moneySection(): HTMLElement {
  return screen.getByRole("region", { name: "Pagamento" })
}

/** "10/01/2027" for "2027-01-10". */
function shownDay(iso: string): string {
  return iso.split("-").toReversed().join("/")
}

/** A day 31 within the next months, so the following due dates clamp. */
function nextThirtyFirst(): string {
  const today = companyToday()
  for (let months = 1; months < 12; months += 1) {
    const candidate = `${addMonths(today, months).slice(0, 8)}31`
    if (parseDay(candidate)) return candidate
  }
  throw new Error("no 31st within a year")
}

describe.each(DEVICES)("Nova venda com fiado (%s)", (device) => {
  it("takes part by Pix and the rest on fiado in installments, and the sale shows them", async () => {
    const { session, codes } = stocked()
    const app = openSales("/vendas/nova", device, session)
    await scan(app, codes)
    await pickMaria(
      app,
      screen.getByRole("button", { name: "Escolher cliente" })
    )

    await app.user.click(
      within(moneySection()).getByRole("button", { name: "Dividir pagamento" })
    )
    const pix = within(moneySection()).getByRole("group", {
      name: "Pagamento 1",
    })
    await pickOption(app.user, device, "Forma", "Pix", pix)
    await app.user.type(within(pix).getByLabelText("Valor"), "39,80")
    const fiado = within(moneySection()).getByRole("group", {
      name: "Pagamento 2",
    })
    await pickOption(app.user, device, "Forma", "Fiado", fiado)
    await app.user.click(
      within(moneySection()).getByRole("button", {
        name: "Completar com Fiado",
      })
    )
    await pickOption(app.user, device, "Parcelas", "3 parcelas", fiado)

    const first = addMonths(companyToday(), 1)
    expect(
      within(fiado).getByLabelText("Primeira parcela vence em")
    ).toHaveValue(first)
    expect(
      await within(fiado).findByText(
        `3 parcelas de ${shownBrl(3333)}, a última de ${shownBrl(3334)}`
      )
    ).toBeVisible()
    const plan = within(fiado).getByRole("list", { name: "Parcelas do fiado" })
    expect(
      within(plan)
        .getAllByRole("listitem")
        .map((item) => item.textContent?.replace(/\s/g, " "))
    ).toEqual([
      `1ª · ${shownDay(first)}R$ 33,33`,
      `2ª · ${shownDay(addMonths(first, 1))}R$ 33,33`,
      `3ª · ${shownDay(addMonths(first, 2))}R$ 33,34`,
    ])
    // Fiado is one row: the Pix row can't pick it too.
    expect(
      within(within(pix).getByRole("combobox", { name: "Forma" })).queryByRole(
        "option",
        { name: "Fiado" }
      )
    ).toBeNull()

    await app.user.click(
      await screen.findByRole("button", { name: "Finalizar venda" })
    )

    expect(
      await findToast(`Venda finalizada: ${shownBrl(13980)}`)
    ).toBeVisible()
    expect(session.sales.requestsTo("createSale")[0]?.body).toEqual({
      store_id: "store-natal",
      idempotency_key: saleKeys(session.sales)[0],
      unit_codes: codes,
      customer_id: "c-maria",
      discount: null,
      payments: [
        { method: "pix", amount_cents: 3980 },
        {
          method: "fiado",
          amount_cents: 10_000,
          installments: { count: 3, first_due_on: first },
        },
      ],
    })
    const section = await screen.findByRole("region", { name: "Fiado" })
    const installments = within(section).getByRole("list", {
      name: "Parcelas",
    })
    expect(within(installments).getAllByText("Em aberto")).toHaveLength(3)
    expect(
      within(installments).getByText(`Vencimento ${shownDay(first)}`)
    ).toBeVisible()
    expect(within(section).getAllByText(shownBrl(10_000))).toHaveLength(2)
    expect(
      within(section).getByRole("link", { name: "Ver fiado de Maria Souza" })
    ).toHaveAttribute("href", "/vendas/clientes/c-maria")
  })

  it("asks for a customer at the fiado row, and its 'Escolher cliente' opens the picker", async () => {
    const { session, codes } = stocked()
    const app = openSales("/vendas/nova", device, session)
    await scan(app, codes.slice(0, 1))
    await pickOption(app.user, device, "Pagamento", "Fiado", moneySection())

    expect(within(moneySection()).getByText(NEEDS_CUSTOMER)).toBeVisible()
    expect(
      within(moneySection()).getByText(
        `1 parcela de ${shownBrl(6990)} em ${shownDay(addMonths(companyToday(), 1))}`
      )
    ).toBeVisible()
    await app.user.click(
      screen.getByRole("button", { name: "Finalizar venda" })
    )
    expect(await screen.findAllByText(NEEDS_CUSTOMER)).toHaveLength(2)
    expect(session.sales.requestsTo("createSale")).toHaveLength(0)

    await pickMaria(
      app,
      within(moneySection()).getByRole("button", { name: "Escolher cliente" })
    )
    expect(screen.queryByText(NEEDS_CUSTOMER)).toBeNull()
    await app.user.click(
      screen.getByRole("button", { name: "Finalizar venda" })
    )

    expect(await findToast(`Venda finalizada: ${shownBrl(6990)}`)).toBeVisible()
    expect(session.sales.requestsTo("createSale")[0]?.body).toMatchObject({
      customer_id: "c-maria",
      payments: [
        {
          method: "fiado",
          amount_cents: 6990,
          installments: { count: 1 },
        },
      ],
    })
  })

  it("plans a 31st with the next due dates on shorter months' last day, the leftover cents last, and refuses a day out of range", async () => {
    const { session, codes } = stocked()
    session.sales.withCustomer({ id: "c-joao", name: "João Lima" })
    const app = openSales("/vendas/nova", device, session)
    await scan(app, codes.slice(0, 1))
    await pickMaria(
      app,
      screen.getByRole("button", { name: "Escolher cliente" })
    )
    await pickOption(app.user, device, "Pagamento", "Fiado", moneySection())
    await pickOption(app.user, device, "Parcelas", "4 parcelas", moneySection())
    const date = within(moneySection()).getByLabelText(
      "Primeira parcela vence em"
    )

    const first = nextThirtyFirst()
    fireEvent.change(date, { target: { value: first } })
    expect(
      await within(moneySection()).findByText(
        `4 parcelas de ${shownBrl(1747)}, a última de ${shownBrl(1749)}`
      )
    ).toBeVisible()
    const plan = within(moneySection()).getByRole("list", {
      name: "Parcelas do fiado",
    })
    const dues = [0, 1, 2, 3].map((n) => addMonths(first, n))
    expect(dues.some((due) => !due.endsWith("-31"))).toBe(true)
    expect(
      within(plan)
        .getAllByRole("listitem")
        .map((item) => item.textContent?.replace(/\s/g, " "))
    ).toEqual([
      `1ª · ${shownDay(dues[0] ?? "")}R$ 17,47`,
      `2ª · ${shownDay(dues[1] ?? "")}R$ 17,47`,
      `3ª · ${shownDay(dues[2] ?? "")}R$ 17,47`,
      `4ª · ${shownDay(dues[3] ?? "")}R$ 17,49`,
    ])

    const today = companyToday()
    fireEvent.change(date, { target: { value: addDays(today, -1) } })
    expect(
      await within(moneySection()).findByText(
        `A primeira parcela vence entre ${shownDay(today)} e ${shownDay(addMonths(today, 12))}.`
      )
    ).toBeVisible()
    await app.user.click(
      screen.getByRole("button", { name: "Finalizar venda" })
    )
    expect(session.sales.requestsTo("createSale")).toHaveLength(0)

    // The API judges the date on its own clock: a day later there, today's
    // date is too early, and its refusal is said in words.
    fireEvent.change(date, { target: { value: today } })
    session.inventory.onDay(addDays(today, 1))
    await app.user.click(
      screen.getByRole("button", { name: "Finalizar venda" })
    )
    expect(
      await screen.findByText(
        `A primeira parcela vence entre ${shownDay(addDays(today, 1))} e ${shownDay(addMonths(addDays(today, 1), 12))}. Escolha outra data.`
      )
    ).toBeVisible()
    expect(session.sales.requestsTo("createSale")).toHaveLength(1)
  })
})
