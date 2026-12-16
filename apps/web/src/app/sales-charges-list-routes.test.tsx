import { act, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeAll, describe, expect, it } from "vitest"

import { shownBrl } from "@/testing/catalog-fixtures"
import {
  chargingSession,
  ON_PHONE,
  openCharging,
  QUESTION,
  saveDraft,
  savedDraft,
  setPageVisibility,
} from "@/testing/charge-fixtures"
import { findToast } from "@/testing/find-toast"
import type { Device } from "@/testing/render-app"
import {
  openSales,
  preloadSalesRoutes,
  salesSession,
  spaced,
} from "@/testing/sales-fixtures"

beforeAll(preloadSalesRoutes)
afterEach(() => setPageVisibility("visible"))

const LIST = "Cobranças sem venda"
const URL = "/vendas/cobrancas"

function withCharges() {
  const made = chargingSession()
  made.session.sales
    .withCharge({ store: "Natal", amountCents: 6990, installments: 3 })
    .withCharge({
      store: "Natal",
      amountCents: 990,
      method: "debit_card",
      status: "open",
      aut: "QDSLRR",
    })
    .withCharge({ store: "Janduís", amountCents: 5000 })
    .withCharge({ store: "Natal", amountCents: 100, status: "declined" })
    .withCharge({ store: "Natal", amountCents: 200, saleId: "sale-1" })
  const [approved, open] = made.session.sales.charges.charges
  if (!approved || !open) throw new Error("no charges were seeded")
  return { ...made, approved, open }
}

async function rows() {
  const list = await screen.findByRole("list", { name: LIST })
  return within(list).getAllByRole("listitem")
}

describe.each<Device>(["phone", "desktop"])(
  "Cobranças sem venda (%s)",
  (device) => {
    const open = (session = withCharges().session, url = URL) =>
      openCharging(session, {
        url,
        device,
        charging: { ...ON_PHONE, onPhone: device === "phone" },
      })

    it("is reached from Vendas, which says how many the current store has", async () => {
      const app = open(withCharges().session, "/vendas")

      const link = await screen.findByRole("link", {
        name: /^Cobranças sem venda/,
      })
      await waitFor(() =>
        expect(link).toHaveTextContent("2 cobranças para resolver")
      )
      await app.user.click(link)

      const [newest, oldest, ...others] = await rows()
      expect(others).toEqual([])
      expect(newest).toHaveTextContent(/Cartão de débito/)
      expect(newest).toHaveTextContent(/Sem resposta · autorização QDSLRR/)
      expect(oldest).toHaveTextContent(/Cartão de crédito em 3x/)
      expect(oldest).toHaveTextContent(/Aprovada, sem venda/)
    })

    it("answers one nobody did, then asks what to do with the money", async () => {
      const { session, open: waiting } = withCharges()
      const app = open(session)
      await app.user.click(
        await screen.findByRole("button", {
          name: spaced(`Responder cobrança de ${shownBrl(990)}`),
        })
      )
      const question = await screen.findByRole("dialog", { name: QUESTION })
      expect(question).toHaveTextContent("QDSLRR")
      expect(waiting.status).toBe("open")

      await app.user.click(
        within(question).getByRole("button", { name: "Sim, aprovou" })
      )

      const choices = await screen.findByRole("dialog", {
        name: "O que fazer com esta cobrança?",
      })
      expect(waiting.status).toBe("approved")
      await app.user.click(
        within(choices).getByRole("button", { name: "Já devolvi o dinheiro" })
      )
      await findToast("Anotado: o dinheiro foi devolvido")
      expect(waiting.status).toBe("refunded")
      await waitFor(async () => expect(await rows()).toHaveLength(1))
    })

    it("uses an approved one in the sale open here, as a fixed payment", async () => {
      const { session, kaiak, approved } = withCharges()
      saveDraft(session, [kaiak[0]], {
        payments: [{ method: "pix", amount: "" }],
      })
      const app = open(session)
      await app.user.click(
        await screen.findByRole("button", {
          name: spaced(`Resolver cobrança de ${shownBrl(6990)}`),
        })
      )
      await app.user.click(
        await screen.findByRole("button", { name: "Usar numa venda" })
      )

      expect(await screen.findByText("InfinitePay: aprovado")).toBeVisible()
      await app.user.click(
        screen.getByRole("button", { name: "Finalizar venda" })
      )
      await findToast(`Venda finalizada: ${shownBrl(6990)}`)
      expect(session.sales.requestsTo("createSale")[0]?.body).toMatchObject({
        payments: [
          { method: "credit_card", amount_cents: 6990, charge_id: approved.id },
        ],
      })
    })
  }
)

describe("the sale open on this phone", () => {
  it("keeps its own charge: the list says so and links there", async () => {
    const { session, approved } = withCharges()
    const app = openCharging(session, { url: URL })
    await app.user.click(
      await screen.findByRole("button", {
        name: spaced(`Resolver cobrança de ${shownBrl(6990)}`),
      })
    )
    await app.user.click(
      await screen.findByRole("button", { name: "Usar numa venda" })
    )
    // Nothing read yet: nothing is wrong with the charge.
    expect(await screen.findByText("InfinitePay: aprovado")).toBeVisible()
    expect(screen.queryByText(/a mais/)).toBeNull()

    await act(() => app.router.navigate("/vendas"))
    await app.user.click(
      await screen.findByRole("link", { name: /^Cobranças sem venda/ })
    )

    const [, own] = await rows()
    expect(own).toHaveTextContent(
      "Esta cobrança é da venda aberta neste aparelho."
    )
    expect(
      within(own ?? document.body).getByRole("link", {
        name: "Ir para a venda",
      })
    ).toHaveAttribute("href", "/vendas/nova")
    expect(within(own ?? document.body).queryByRole("button")).toBeNull()
    expect(savedDraft()?.payments).toMatchObject([
      { charge: { id: approved.id } },
    ])
  })

  it("takes no second charge while one waits for an answer", async () => {
    const { session, kaiak } = withCharges()
    saveDraft(session, [kaiak[0]], {
      payments: [
        {
          method: "credit_card",
          amount: "69,90",
          charge: {
            key: "k",
            amountCents: 6990,
            installments: 1,
            id: "charge-mine",
            orderRef: "ss-2222222222222222222",
            opened: true,
            status: "open",
            saleId: null,
          },
        },
      ],
    })
    const before = savedDraft()
    const app = openCharging(session, { url: URL })
    await app.user.click(
      await screen.findByRole("button", {
        name: spaced(`Resolver cobrança de ${shownBrl(6990)}`),
      })
    )

    await app.user.click(
      await screen.findByRole("button", { name: "Usar numa venda" })
    )

    expect(
      await screen.findByText(
        "A venda aberta neste aparelho tem outra cobrança sem resposta. Responda a essa cobrança antes."
      )
    ).toBeVisible()
    expect(savedDraft()).toEqual(before)
  })
})

describe("who can see them", () => {
  it("asks nothing and links nothing for someone who only cancels", async () => {
    const session = salesSession({ permissions: ["sales.cancel"] })
    openSales("/vendas", "phone", session)
    await screen.findByRole("link", { name: /^Fiado atrasado/ })

    expect(screen.queryByRole("link", { name: /^Cobranças/ })).toBeNull()
    expect(session.sales.requestsTo("cardCharges")).toHaveLength(0)
  })

  it("says when there's nothing left to resolve", async () => {
    openSales(URL, "phone", salesSession({ seller: true }))

    expect(await screen.findByText(/^Nenhuma cobrança pendente/)).toBeVisible()
  })
})
