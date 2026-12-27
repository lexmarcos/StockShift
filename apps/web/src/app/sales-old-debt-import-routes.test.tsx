import { screen, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"
import { z } from "zod"

import { shownBrl } from "@/testing/catalog-fixtures"
import { findToast } from "@/testing/find-toast"
import { cardData, cardFile } from "@/testing/old-debt-fixtures"
import type { Device } from "@/testing/render-app"
import {
  openSales,
  preloadSalesRoutes,
  salesSession,
} from "@/testing/sales-fixtures"

beforeAll(preloadSalesRoutes)

const IMPORT = "/vendas/clientes/importar-ficha"
const RECORDED = `Dívida antiga registrada: ${shownBrl(15_000)}`
const DEVICES: Device[] = ["phone", "desktop"]

type App = ReturnType<typeof openSales>

async function chooseFile(app: App, content: unknown) {
  const input = await screen.findByLabelText("Arquivo da ficha")
  await app.user.upload(input, cardFile(content))
}

async function register(app: App, name = "Registrar dívida") {
  await app.user.click(screen.getByRole("button", { name }))
}

const NEW_RITA = "Cadastrar Rita Campos"

async function chooseOwner(app: App, name: string) {
  await app.user.click(await screen.findByRole("radio", { name }))
}

const keyed = z.object({ idempotency_key: z.string() })

function debtKeys(app: App): string[] {
  return app.session.sales
    .requestsTo("recordOldDebt")
    .map((request) => keyed.parse(request.body).idempotency_key)
}

function text(element: HTMLElement): string {
  return (element.textContent ?? "").replace(/\s/g, " ")
}

describe.each(DEVICES)("Importar ficha (%s)", (device) => {
  it("reviews a card, registers its person and the debt, and opens their page", async () => {
    const app = openSales("/vendas/clientes", device)
    await app.user.click(
      await screen.findByRole("link", { name: "Importar ficha" })
    )
    await chooseFile(app, cardData())

    const lines = await screen.findByRole("list", { name: "Linhas da ficha" })
    expect(within(lines).getAllByRole("listitem").map(text)).toEqual([
      "Já devia antes da primeira linhaFicha anteriorR$ 40,00",
      "Kit de banhoCompra · 10/02/2026+ R$ 120,00saldo R$ 160,00",
      "PagamentoSem data− R$ 10,00saldo R$ 150,00",
    ])
    expect(
      screen.getByRole("list", { name: "Dúvidas que ficaram" })
    ).toHaveTextContent("Linha 2: O dia do pagamento está apagado.")
    expect(screen.getByText("01/03/2026")).toBeVisible()
    expect(screen.getByText("Sem prazo")).toBeVisible()
    expect(screen.queryByText(/A ficha é da loja/)).toBeNull()

    await register(app)
    expect(await screen.findByText("Escolha de quem é a dívida.")).toBeVisible()
    expect(app.session.sales.requestsTo("createCustomer")).toHaveLength(0)

    await chooseOwner(app, NEW_RITA)
    await register(app)
    expect(await findToast(RECORDED)).toBeVisible()
    expect(
      await screen.findByRole("heading", { name: "Rita Campos" })
    ).toBeVisible()
    expect(app.session.sales.customer("Rita Campos").phone).toBe("84991112222")
    expect(
      app.session.sales.requestsTo("recordOldDebt")[0]?.body
    ).toMatchObject({
      store_id: "store-natal",
      opening_cents: 4000,
      amount_cents: 15_000,
      as_of: "2026-03-01",
      due_on: null,
    })
  })

  it("suggests who has the card's phone, and records on whoever is chosen", async () => {
    const session = salesSession()
    session.sales
      .withCustomer({ id: "c-rita", name: "Ritinha", phone: "84991112222" })
      .withCustomer({ id: "c-bia", name: "Bia Nunes" })
    const app = openSales(IMPORT, device, session)
    await chooseFile(app, cardData())

    const phoned = await screen.findByRole("radio", { name: "Ritinha" })
    expect(phoned).not.toBeChecked()
    expect(phoned).toHaveAccessibleDescription(
      "(84) 99111-2222 · mesmo telefone da ficha"
    )
    await app.user.type(
      screen.getByRole("searchbox", { name: "Buscar clientes" }),
      "Bia"
    )
    await chooseOwner(app, "Bia Nunes")
    await register(app)

    expect(
      await screen.findByRole("heading", { name: "Bia Nunes" })
    ).toBeVisible()
    expect(session.sales.requestsTo("createCustomer")).toHaveLength(0)
    expect(session.sales.requestsTo("recordOldDebt")[0]?.params.id).toBe(
      "c-bia"
    )
  })
})

describe("a card for another store", () => {
  it("warns, and still lets it be recorded here", async () => {
    const app = openSales(IMPORT)
    await chooseFile(app, cardData({ store: "Janduís" }))
    expect(
      await screen.findByText(
        "A ficha é da loja Janduís, mas você está em Natal: a dívida vai ficar em Natal. Se não for isso, troque de loja antes de registrar."
      )
    ).toBeVisible()
    await chooseOwner(app, NEW_RITA)
    await register(app)
    expect(await findToast(RECORDED)).toBeVisible()
  })

  it("compares names without case and accents", async () => {
    const app = openSales(IMPORT, "phone", salesSession(), {
      currentStore: "Janduís",
    })
    await chooseFile(app, cardData({ store: "JANDUIS" }))
    await screen.findByRole("list", { name: "Linhas da ficha" })
    expect(screen.queryByText(/A ficha é da loja/)).toBeNull()
  })
})

describe("a file that can't be a debt", () => {
  it.each([
    ["not JSON", "oi", /^Este arquivo não é uma ficha\./],
    [
      "another version",
      { version: 2 },
      /da versão 2, e o app só lê a versão 1/,
    ],
    [
      "a wrong sum",
      cardData({ balance_cents: 1 }),
      /^A soma desta ficha não fecha/,
    ],
    [
      "a zero balance",
      cardData({
        opening_cents: 0,
        lines: [],
        written_balances: [],
        questions: [],
        balance_cents: 0,
      }),
      /^Esta ficha está quitada/,
    ],
  ])("refuses %s and takes another file", async (_, content, reason) => {
    const app = openSales(IMPORT)
    await chooseFile(app, content)
    expect(await screen.findByRole("alert")).toHaveTextContent(reason)
    expect(screen.getByText("Arquivo: rita.json")).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Registrar dívida" })
    ).toBeNull()

    await chooseFile(app, cardData())
    expect(
      await screen.findByRole("list", { name: "Linhas da ficha" })
    ).toBeVisible()
  })

  it("lists the questions that hold a card back", async () => {
    const app = openSales(IMPORT)
    const questions = [{ text: "É 120 ou 170?", line: 1, blocks: true }]
    await chooseFile(app, cardData({ status: "needs_review", questions }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Esta ficha ainda não foi confirmada."
    )
    expect(
      screen.getByRole("list", { name: "O que conferir na ficha" })
    ).toHaveTextContent("Linha 1: É 120 ou 170?")
  })
})

describe("when saving fails halfway", () => {
  it("doesn't register the person again, and keeps the key", async () => {
    const app = openSales(IMPORT)
    const { sales } = app.session
    sales.failWith("recordOldDebt", "network")
    await chooseFile(app, cardData())
    await chooseOwner(app, NEW_RITA)
    await register(app)

    expect(
      await screen.findByText(
        /^Rita Campos já está em Clientes, mas falta a dívida\./
      )
    ).toBeVisible()
    sales.recover("recordOldDebt")
    await register(app, "Tentar de novo")

    expect(
      await screen.findByRole("heading", { name: "Rita Campos" })
    ).toBeVisible()
    expect(sales.requestsTo("createCustomer")).toHaveLength(1)
    expect(new Set(debtKeys(app)).size).toBe(1)
    expect(debtKeys(app)).toHaveLength(2)
    expect(sales.fiado.oldDebts.debts).toHaveLength(1)
  })

  it("doesn't record twice when only the answer was lost", async () => {
    const app = openSales(IMPORT)
    const { sales } = app.session
    sales.failWith("recordOldDebt", "lost-response")
    await chooseFile(app, cardData())
    await chooseOwner(app, NEW_RITA)
    await register(app)
    await screen.findByText(/Não deu para confirmar se a dívida foi registrada/)
    expect(
      screen.getByRole("button", { name: "Escolher outro arquivo" })
    ).toBeDisabled()

    sales.recover("recordOldDebt")
    await register(app, "Tentar de novo")
    expect(await findToast(RECORDED)).toBeVisible()
    expect(sales.fiado.oldDebts.debts).toHaveLength(1)
    expect(sales.customers.customers).toHaveLength(1)
  })

  it("asks to look for the person when registering them had no answer", async () => {
    const app = openSales(IMPORT)
    const { sales } = app.session
    sales.failWith("createCustomer", "lost-response")
    await chooseFile(app, cardData())
    await chooseOwner(app, NEW_RITA)
    await register(app)
    expect(
      await screen.findByText(
        /^Não deu para confirmar se o cadastro foi feito\./
      )
    ).toBeVisible()
    expect(sales.requestsTo("recordOldDebt")).toHaveLength(0)

    // Registered after all: the refreshed list has them.
    await chooseOwner(app, "Rita Campos")
    await register(app)
    expect(await findToast(RECORDED)).toBeVisible()
    expect(sales.customers.customers).toHaveLength(1)
  })

  it("says where to look when the phone belongs to an archived customer", async () => {
    const session = salesSession()
    session.sales.withCustomer({
      name: "Rita Antiga",
      phone: "84991112222",
      archived: true,
    })
    const app = openSales(IMPORT, "phone", session)
    await chooseFile(app, cardData())
    await chooseOwner(app, NEW_RITA)
    await register(app)
    expect(
      await screen.findByText(
        /^O telefone \(84\) 99111-2222 já é de outro cadastro\./
      )
    ).toBeVisible()
  })

  it("says when the person already has an old debt here", async () => {
    const session = salesSession()
    session.sales
      .withCustomer({ id: "c-rita", name: "Rita Campos" })
      .withOldDebt({
        customerId: "c-rita",
        store: "Natal",
        amountCents: 100,
        asOf: "2026-01-01",
      })
    const app = openSales(IMPORT, "phone", session)
    await chooseFile(app, cardData())
    await chooseOwner(app, "Rita Campos")
    await register(app)
    expect(
      await screen.findByText(
        /^Esta pessoa já tem uma dívida antiga registrada nesta loja\./
      )
    ).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Registrar dívida" })
    ).toBeEnabled()
  })
})

describe("who may import", () => {
  it("is hidden and closed without sales.cancel", async () => {
    const session = salesSession({ seller: true })
    openSales("/vendas/clientes", "phone", session)
    await screen.findByRole("link", { name: "Novo cliente" })
    expect(screen.queryByRole("link", { name: "Importar ficha" })).toBeNull()
  })

  it("shows the no-access screen on the route", async () => {
    openSales(IMPORT, "phone", salesSession({ seller: true }))
    expect(
      await screen.findByText("Você não tem acesso a esta página.")
    ).toBeVisible()
  })

  it("offers only registered people without sales.create", async () => {
    const session = salesSession({ permissions: ["sales.cancel"] })
    session.sales.withCustomer({ id: "c-rita", name: "Rita Campos" })
    const app = openSales(IMPORT, "phone", session)
    await chooseFile(app, cardData())
    await screen.findByRole("radio", { name: "Rita Campos" })
    expect(screen.queryByRole("radio", { name: NEW_RITA })).toBeNull()
  })

  it("asks for a store first", async () => {
    const session = salesSession()
    session.inventory.store.stores.splice(0)
    openSales(IMPORT, "phone", session, { currentStore: null })
    expect(await screen.findByText("Nenhuma loja ainda")).toBeVisible()
    expect(screen.queryByLabelText("Arquivo da ficha")).toBeNull()
  })
})
