import { cleanup, screen, waitFor, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import { chargeIntoDraft } from "@/features/sales/utils/charge-draft"
import { newSaleDraft } from "@/features/sales/utils/sale-draft"
import { shownBrl } from "@/testing/catalog-fixtures"
import {
  chargingSession,
  openCharging,
  saveDraft,
  savedDraft,
} from "@/testing/charge-fixtures"
import { findToast } from "@/testing/find-toast"
import {
  openSales,
  preloadSalesRoutes,
  salesSession,
  spaced,
} from "@/testing/sales-fixtures"
import type { CardCharge } from "@/types/api"

// Card money no sale has yet, reminded on "Início", and a sale begun
// before, said when "Nova venda" opens on it.

beforeAll(async () => {
  await preloadSalesRoutes()
  await import("@/app/routes/app/home")
})

const REOPENED = { name: "Venda já começada" }
const LEFT = { name: "Cartões sem venda" }

/** A Kaiak (R$ 69,90) already paid by an approved charge, not finished. */
function unfinished(change: { uncertain?: boolean } = {}) {
  const made = chargingSession()
  const { session, kaiak } = made
  session.sales.withCharge({ store: "Natal", amountCents: 6990 })
  const charge = session.sales.charges.latest()
  const view: CardCharge = {
    id: charge.id,
    order_ref: charge.orderRef,
    store_id: charge.storeId,
    method: charge.method,
    amount_cents: charge.amountCents,
    installments: charge.installments,
    status: charge.status,
    codes: charge.codes,
    created_at: charge.createdAt,
    sale_id: charge.saleId,
  }
  const held = chargeIntoDraft(newSaleDraft(), view)
  if ("problem" in held) throw new Error(held.problem)
  saveDraft(session, [kaiak[0]], { ...change, payments: held.draft.payments })
  return { ...made, charge }
}

describe("“Início”", () => {
  it("reminds her of an approved card whose sale isn't finished, and leads to it", async () => {
    const { session } = unfinished()
    const app = openCharging(session, { url: "/" })

    const reminder = await screen.findByRole("region", {
      name: "Cobrança no InfinitePay",
    })
    expect(reminder.textContent.replace(/\s/g, " ")).toContain(
      `O cartão já foi cobrado (${shownBrl(6990)}), mas a venda ainda não foi finalizada.`
    )
    // One reminder for one charge.
    await waitFor(() =>
      expect(session.sales.requestsTo("cardCharges")).toHaveLength(1)
    )
    expect(screen.queryByRole("region", LEFT)).toBeNull()
    await app.user.click(
      within(reminder).getByRole("link", { name: "Continuar venda" })
    )
    await app.user.click(
      await screen.findByRole("button", { name: "Finalizar venda" })
    )
    await findToast(`Venda finalizada: ${shownBrl(6990)}`)
    cleanup()

    openCharging(session, { url: "/" })
    await screen.findByRole("link", { name: "Nova venda" })
    await waitFor(() =>
      expect(session.sales.requestsTo("cardCharges")).toHaveLength(2)
    )
    expect(screen.queryByRole("region", { name: /InfinitePay/ })).toBeNull()
    expect(screen.queryByRole("region", LEFT)).toBeNull()
  })

  it("says when the sale went out and nobody knows if it was made", async () => {
    openCharging(unfinished({ uncertain: true }).session, { url: "/" })

    expect(
      await screen.findByText(
        /mas falta confirmar se a venda foi registrada\.$/
      )
    ).toBeVisible()
  })

  it("leads to the approved charges no sale here holds, never to someone's open one", async () => {
    const { session } = chargingSession()
    session.sales
      .withCharge({ store: "Natal", amountCents: 990, status: "open" })
      .withCharge({ store: "Janduís", amountCents: 5000 })
    openCharging(session, { url: "/" })
    await waitFor(() =>
      expect(session.sales.requestsTo("cardCharges")).toHaveLength(1)
    )
    expect(screen.queryByRole("region", LEFT)).toBeNull()
    cleanup()

    session.sales
      .withCharge({ store: "Natal", amountCents: 6990 })
      .withCharge({ store: "Natal", amountCents: 1000 })
    openCharging(session, { url: "/" })
    const reminder = await screen.findByRole("region", LEFT)
    expect(reminder.textContent.replace(/\s/g, " ")).toContain(
      `2 cartões aprovados (${shownBrl(7990)}) ainda não estão em nenhuma venda.`
    )
    expect(
      within(reminder).getByRole("link", { name: "Ver cobranças sem venda" })
    ).toHaveAttribute("href", "/vendas/cobrancas")
  })

  it("asks nothing for someone who doesn't sell", async () => {
    const session = salesSession({ permissions: ["sales.cancel"] })
    openSales("/", "phone", session)
    await screen.findByRole("heading", { level: 1 })

    expect(session.sales.requestsTo("cardCharges")).toHaveLength(0)
  })
})

describe("“Nova venda” on a sale begun before", () => {
  it("says so, and starts another after asking", async () => {
    const { session, kaiak, soap } = chargingSession()
    const before = saveDraft(session, [kaiak[0], soap[0]])
    const app = openCharging(session)
    const notice = await screen.findByRole("region", REOPENED)
    expect(notice.textContent.replace(/\s/g, " ")).toContain(
      `Você já tinha começado esta venda: 2 unidades, ${shownBrl(7980)}.`
    )

    await app.user.click(
      within(notice).getByRole("button", { name: "Descartar e começar outra" })
    )
    const ask = await screen.findByRole("dialog", {
      name: "Descartar a venda?",
    })
    expect(savedDraft()?.lines).toHaveLength(2)
    await app.user.click(
      within(ask).getByRole("button", { name: "Descartar venda" })
    )

    await screen.findByText(/^Leia a etiqueta de cada item\./)
    expect(savedDraft()?.idempotencyKey).not.toBe(before.idempotencyKey)
    expect(screen.queryByRole("region", REOPENED)).toBeNull()
  })

  it("never drops a card that was charged without asking about its money", async () => {
    const { session, charge } = unfinished()
    const app = openCharging(session)
    await app.user.click(
      await screen.findByRole("button", { name: "Descartar e começar outra" })
    )

    const ask = await screen.findByRole("dialog", {
      name: "Descartar a venda?",
    })
    expect(ask).toHaveTextContent("O cartão do cliente já foi cobrado")
    expect(
      within(ask).queryByRole("button", { name: "Descartar venda" })
    ).toBeNull()
    await app.user.click(
      within(ask).getByRole("button", { name: "Manter na venda" })
    )
    expect(savedDraft()?.payments).toMatchObject([
      { charge: { id: charge.id, status: "approved" } },
    ])
  })

  it("says nothing on a new sale, once she goes on with it, or while it waits for an answer", async () => {
    const { session, kaiak } = chargingSession()
    const [first = "", second = ""] = kaiak
    openCharging(session)
    await screen.findByText(/^Leia a etiqueta de cada item\./)
    expect(screen.queryByRole("region", REOPENED)).toBeNull()
    cleanup()

    saveDraft(session, [first, second])
    const app = openCharging(session)
    await screen.findByRole("region", REOPENED)
    await app.user.click(
      screen.getByRole("button", { name: `Tirar ${second} da venda` })
    )
    expect(screen.queryByRole("region", REOPENED)).toBeNull()
    cleanup()

    saveDraft(session, [first], { uncertain: true })
    openCharging(session)
    await screen.findByRole("button", { name: "Tentar de novo" })
    expect(screen.queryByRole("region", REOPENED)).toBeNull()
  })
})

it("tells who answers in another browser where the sale is", async () => {
  const { session } = chargingSession()
  session.sales.withCharge({ store: "Natal", amountCents: 6990 })
  const app = openCharging(session, { url: "/vendas/cobrancas" })
  await app.user.click(
    await screen.findByRole("button", {
      name: spaced(`Resolver cobrança de ${shownBrl(6990)}`),
    })
  )

  expect(
    await screen.findByText(/^Se a venda ficou aberta em outro aparelho/)
  ).toBeVisible()
})
