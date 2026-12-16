import { cleanup, screen, waitFor, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import { shownBrl } from "@/testing/catalog-fixtures"
import {
  chargingSession,
  openCharging,
  saveDraft,
  savedDraft,
} from "@/testing/charge-fixtures"
import { findToast } from "@/testing/find-toast"
import { dayFromToday } from "@/testing/inventory-fixtures"
import { linkRequests } from "@/testing/payment-link-fixtures"
import type { Device } from "@/testing/render-app"
import {
  openSales,
  preloadSalesRoutes,
  saleKeys,
  spaced,
  spacedPattern,
} from "@/testing/sales-fixtures"

beforeAll(preloadSalesRoutes)

const DEVICES: Device[] = ["phone", "desktop"]
const UNCERTAIN = /^Não deu para confirmar se o link foi gerado\./

/** Links on, and a sale of one Kaiak (R$ 69,90) half made on this device. */
function halfMade(change: Parameters<typeof saveDraft>[2] = {}) {
  const made = chargingSession()
  made.session.sales.withLinks()
  const draft = saveDraft(made.session, [made.kaiak[0]], {
    payments: [{ method: "pix", amount: "" }],
    ...change,
  })
  return { ...made, draft, code: made.kaiak[0] ?? "" }
}

type App = ReturnType<typeof openSales>

function offerButton(cents = 6990) {
  return screen.findByRole("button", {
    name: spaced(`Cobrar por link · ${shownBrl(cents)}`),
  })
}

async function askForLink(app: App, cents = 6990) {
  await app.user.click(await offerButton(cents))
  return screen.findByRole("dialog", {
    name: spaced(`Cobrar ${shownBrl(cents)} por link?`),
  })
}

async function press(app: App, name: string, inside?: HTMLElement) {
  const scope = inside ? within(inside) : screen
  await app.user.click(await scope.findByRole("button", { name }))
}

function linkPage(cents = 6990) {
  return screen.findByRole("heading", {
    name: spaced(`Link de ${shownBrl(cents)}`),
  })
}

describe.each(DEVICES)("Cobrar por link (%s)", (device) => {
  it("says what happens, sends no price and opens the link, leaving an empty sale", async () => {
    const { session, draft, code } = halfMade({
      discount: { kind: "cents", text: "9,90" },
      // What she typed doesn't matter: the link takes the rows' place.
      payments: [
        { method: "cash", amount: "1,00" },
        { method: "pix", amount: "" },
      ],
    })
    const app = openSales("/vendas/nova", device, session)

    const dialog = await askForLink(app, 6000)
    expect(dialog).toHaveTextContent("Pix ou cartão em até 12x")
    expect(dialog).toHaveTextContent("reservados para este link por 24 horas")
    expect(dialog).toHaveTextContent("O InfinitePay não cancela links")
    expect(linkRequests(session)).toHaveLength(0)
    await press(app, "Gerar link", dialog)

    expect(await linkPage(6000)).toBeVisible()
    expect(await findToast(`Link gerado: ${shownBrl(6000)}`)).toBeVisible()
    const { id } = session.sales.links.latest()
    expect(app.router.state.location.pathname).toBe(`/vendas/links/${id}`)
    expect(app.router.state.historyAction).toBe("REPLACE")
    expect(linkRequests(session)).toEqual([
      {
        store_id: "store-natal",
        idempotency_key: draft.idempotencyKey,
        unit_codes: [code],
        customer_id: null,
        discount: { cents: 990 },
        note: null,
      },
    ])
    expect(savedDraft()?.lines).toEqual([])
    expect(savedDraft()?.uncertain).toBe(false)
    expect(savedDraft()?.idempotencyKey).not.toBe(draft.idempotencyKey)
    expect(saleKeys(session.sales)).toEqual([])
  })
})

describe("when it isn't offered", () => {
  it("stays hidden with links off, and selling works", async () => {
    const { session } = halfMade()
    session.sales.links.enabled = false
    const app = openSales("/vendas/nova", "phone", session)
    await waitFor(() =>
      expect(
        app.queryClient.getQueryData(["payment-links", "availability"])
      ).toEqual({ available: false, automatic: false })
    )
    await screen.findByRole("button", { name: "Dividir pagamento" })
    expect(screen.queryByRole("button", { name: /^Cobrar por link/ })).toBe(
      null
    )

    await press(app, "Finalizar venda")

    expect(await findToast(`Venda finalizada: ${shownBrl(6990)}`)).toBeVisible()
  })

  it("stays hidden when nobody can say, and while nobody answered, without holding the sale", async () => {
    const { session } = halfMade()
    const answer = session.sales.hold("paymentLinkAvailability")
    const app = openSales("/vendas/nova", "phone", session)
    expect(
      await screen.findByRole("button", { name: "Finalizar venda" })
    ).toBeEnabled()
    expect(screen.queryByRole("button", { name: /^Cobrar por link/ })).toBe(
      null
    )

    await press(app, "Finalizar venda")

    expect(await findToast(`Venda finalizada: ${shownBrl(6990)}`)).toBeVisible()
    answer()
    cleanup()
    const again = halfMade().session
    again.sales.failWith("paymentLinkAvailability", "network")
    openSales("/vendas/nova", "phone", again)
    await waitFor(() =>
      expect(again.sales.requestsTo("paymentLinkAvailability")).toHaveLength(1)
    )
    await screen.findByRole("button", { name: "Finalizar venda" })
    expect(screen.queryByRole("button", { name: /^Cobrar por link/ })).toBe(
      null
    )
  })

  it("stays hidden while nothing was read", async () => {
    const { session } = halfMade({ lines: [] })
    const app = openSales("/vendas/nova", "phone", session)
    await waitFor(() =>
      expect(
        app.queryClient.getQueryData(["payment-links", "availability"])
      ).toEqual({ available: true, automatic: false })
    )
    await screen.findByText(/^Nada a receber ainda/)
    expect(screen.queryByRole("button", { name: /^Cobrar por link/ })).toBe(
      null
    )
  })

  it.each<[string, Parameters<typeof halfMade>[0], number, string | null]>([
    [
      "a discount over the items",
      { discount: { kind: "cents", text: "99,00" } },
      6990,
      null,
    ],
    [
      "a total under R$ 1,00",
      { discount: { kind: "cents", text: "69,00" } },
      90,
      `O InfinitePay só cobra a partir de ${shownBrl(100)}.`,
    ],
  ])("is off with the reason: %s", async (_, change, cents, why) => {
    const { session } = halfMade(change)
    openSales("/vendas/nova", "phone", session)

    const button = await offerButton(cents)

    expect(button).toBeDisabled()
    if (why)
      expect(button).toHaveAccessibleDescription(
        spacedPattern(`Para cobrar por link: ${why}`)
      )
    else expect(button).toHaveAccessibleDescription(/^Para cobrar por link: /)
  })

  it.each(["open", "approved"] as const)(
    "is off while a charge in InfinitePay's app is %s",
    async (status) => {
      const { session } = halfMade({
        payments: [
          {
            method: "credit_card",
            amount: "69,90",
            charge: {
              key: "k",
              amountCents: 6990,
              installments: 1,
              id: null,
              orderRef: null,
              opened: false,
              status,
              saleId: null,
            },
          },
        ],
      })
      // A computer: the question doesn't open over the page.
      const app = openCharging(session)
      if (status === "open") {
        const question = await screen.findByRole("dialog")
        await press(app, "Fechar", question)
      }

      const button = await offerButton()

      expect(button).toBeDisabled()
      expect(button).toHaveAccessibleDescription(
        /já tem uma cobrança no app do InfinitePay/
      )
    }
  )
})

describe.each(DEVICES)("a link request with no answer (%s)", (device) => {
  it("locks the sale to the same request, after a reload and with links gone", async () => {
    const { session, code } = halfMade()
    session.sales.failWith("createPaymentLink", "lost-response")
    const app = openSales("/vendas/nova", device, session)
    const dialog = await askForLink(app)
    await press(app, "Gerar link", dialog)
    expect(await within(dialog).findByText(UNCERTAIN)).toBeVisible()
    expect(session.sales.links.links).toHaveLength(1)
    cleanup()
    // Hidden or not, the request that may have reserved the units goes on.
    session.sales.failWith("paymentLinkAvailability", "network")

    const again = openSales("/vendas/nova", device, session)
    expect(await screen.findByText(UNCERTAIN)).toBeVisible()
    expect(screen.queryByRole("button", { name: "Finalizar venda" })).toBe(null)
    expect(screen.queryByRole("button", { name: "Descartar venda" })).toBe(null)
    expect(screen.queryByRole("button", { name: "Ler etiquetas" })).toBe(null)
    expect(
      screen.queryByRole("button", { name: `Tirar ${code} da venda` })
    ).toBe(null)
    expect(screen.queryByRole("button", { name: /^Cobrar por link/ })).toBe(
      null
    )
    await press(again, "Tentar de novo")

    expect(await linkPage()).toBeVisible()
    const [first, second, ...others] = linkRequests(session)
    expect(others).toEqual([])
    expect(second).toEqual(first)
    expect(session.sales.links.links).toHaveLength(1)
    expect(saleKeys(session.sales)).toEqual([])
    expect(savedDraft()?.lines).toEqual([])
  })

  it("tries again in place, and a 5xx counts as no answer", async () => {
    const { session, draft } = halfMade()
    session.sales.failWith("createPaymentLink", { status: 500 })
    const app = openSales("/vendas/nova", device, session)
    const dialog = await askForLink(app)
    await press(app, "Gerar link", dialog)
    await within(dialog).findByText(UNCERTAIN)
    expect(savedDraft()).toMatchObject({
      uncertain: true,
      sent: "link",
      idempotencyKey: draft.idempotencyKey,
    })
    session.sales.recover("createPaymentLink")

    await press(app, "Tentar de novo", dialog)

    expect(await linkPage()).toBeVisible()
    const [first, second] = linkRequests(session)
    expect(second).toEqual(first)
  })
})

describe("a sale with no answer", () => {
  it("can't turn into a link: it may have been made", async () => {
    const { session } = halfMade()
    session.sales.failWith("createSale", "lost-response")
    const app = openSales("/vendas/nova", "phone", session)
    await offerButton()

    await press(app, "Finalizar venda")

    expect(
      await screen.findByText(/^Não deu para confirmar se a venda foi/)
    ).toBeVisible()
    expect(screen.queryByRole("button", { name: /^Cobrar por link/ })).toBe(
      null
    )
    await press(app, "Tentar de novo")
    expect(await findToast(`Venda finalizada: ${shownBrl(6990)}`)).toBeVisible()
    expect(linkRequests(session)).toEqual([])
  })
})

describe("while the request is on its way", () => {
  it("is already locked on the device: a reload halfway repeats it", async () => {
    const { session, draft } = halfMade()
    const release = session.sales.hold("createPaymentLink")
    const app = openSales("/vendas/nova", "phone", session)
    const dialog = await askForLink(app)
    await press(app, "Gerar link", dialog)
    await waitFor(() => expect(linkRequests(session)).toHaveLength(1))

    expect(savedDraft()).toMatchObject({ uncertain: true, sent: "link" })
    expect(within(dialog).queryByText(UNCERTAIN)).toBeNull()
    cleanup()
    release()

    const again = openSales("/vendas/nova", "phone", session)
    await press(again, "Tentar de novo")

    expect(await linkPage()).toBeVisible()
    expect(session.sales.links.links).toHaveLength(1)
    expect(session.sales.links.latest().key).toBe(draft.idempotencyKey)
  })
})

describe("a definite refusal", () => {
  it("frees the sale with a new key and says which unit, reserved until when", async () => {
    const { session, draft, code } = halfMade()
    const app = openSales("/vendas/nova", "phone", session)
    const dialog = await askForLink(app)
    // Someone else made a link with it meanwhile.
    session.sales.withPaymentLink({ store: "Natal", codes: [code] })
    await press(app, "Gerar link", dialog)

    expect(
      await within(dialog).findByText(
        new RegExp(
          `^A unidade ${code} está reservada num link de pagamento até \\d\\d/\\d\\d às \\d\\d:\\d\\d\\. Tire-a da venda e tente de novo\\.$`
        )
      )
    ).toBeVisible()
    expect(savedDraft()?.uncertain).toBe(false)
    expect(savedDraft()?.idempotencyKey).not.toBe(draft.idempotencyKey)
    await press(app, "Voltar", dialog)
    await press(app, `Tirar ${code} da venda`)
    expect(
      await screen.findByRole("button", { name: "Finalizar venda" })
    ).toBeEnabled()
  })

  it("says a lot that dies before the link does", async () => {
    const { session } = chargingSession()
    session.inventory.withStock({
      store: "Natal",
      variantId: "v-kaiak-100",
      quantity: 1,
      expiresOn: dayFromToday(0),
    })
    const code =
      session.inventory.store.units.find((u) => u.variantId === "v-kaiak-100")
        ?.code ?? ""
    session.sales.withLinks()
    saveDraft(session, [code])
    const app = openSales("/vendas/nova", "phone", session)
    const dialog = await askForLink(app, 13_990)

    await press(app, "Gerar link", dialog)

    expect(
      await within(dialog).findByText(/antes do prazo do link de pagamento\./)
    ).toBeVisible()
  })

  it("says links are off (503), frees the sale and stops offering", async () => {
    const { session, draft } = halfMade()
    const app = openSales("/vendas/nova", "phone", session)
    const dialog = await askForLink(app)
    session.sales.links.enabled = false
    await press(app, "Gerar link", dialog)

    expect(
      await within(dialog).findByText(/^Cobrar por link não está ligado/)
    ).toBeVisible()
    await waitFor(() =>
      expect(
        within(dialog).queryByRole("button", { name: "Gerar link" })
      ).toBeNull()
    )
    expect(savedDraft()?.uncertain).toBe(false)
    expect(savedDraft()?.idempotencyKey).not.toBe(draft.idempotencyKey)
    await press(app, "Voltar", dialog)
    expect(screen.queryByRole("button", { name: /^Cobrar por link/ })).toBe(
      null
    )
    await press(app, "Finalizar venda")
    expect(await findToast(`Venda finalizada: ${shownBrl(6990)}`)).toBeVisible()
  })
})

describe("a price that changed since the labels were read", () => {
  it("is said: the link charges the store's price now", async () => {
    const { session } = halfMade()
    const app = openSales("/vendas/nova", "phone", session)
    const dialog = await askForLink(app)
    session.inventory.withStorePrice("Natal", "v-kaiak-25", 7490)

    await press(app, "Gerar link", dialog)

    expect(await linkPage(7490)).toBeVisible()
    expect(
      await findToast(
        `O link ficou em ${shownBrl(7490)}: algum preço mudou desde a leitura.`
      )
    ).toBeVisible()
  })
})
