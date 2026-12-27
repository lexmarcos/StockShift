import { act, screen, waitFor, within } from "@testing-library/react"
import { expect } from "vitest"
import { z } from "zod"

import type { ChargeServices } from "@/features/sales/components/charge-services"
import {
  newSaleDraft,
  savedSaleDraft,
  saveSaleDraft,
  type SaleDraft,
  type SaleDraftLine,
} from "@/features/sales/utils/sale-draft"
import { ANA_ID } from "@/testing/inventory-fixtures"
import type { Device } from "@/testing/render-app"
import {
  openSales,
  salesSession,
  type SalesSession,
} from "@/testing/sales-fixtures"

/** A phone with InfinitePay's app, polling fast enough for a test to watch it stop. */
export const ON_PHONE: ChargeServices = {
  onPhone: true,
  origin: "https://loja.test",
  poll: { everyMs: 20, forMs: 400 },
}

/**
 * Natal with 3 Kaiak 25 ml (R$ 69,90) and 1 Sabonete (R$ 9,90), and the
 * codes of each.
 *
 * @example const { session, kaiak } = chargingSession()
 */
export function chargingSession(
  options: Parameters<typeof salesSession>[0] = {}
) {
  const session = salesSession(options)
  session.inventory
    .withStock({ store: "Natal", variantId: "v-kaiak-25", quantity: 3 })
    .withStock({ store: "Natal", variantId: "v-sab", quantity: 1 })
  const codesOf = (variantId: string) =>
    session.inventory.store.units
      .filter((unit) => unit.variantId === variantId)
      .map((unit) => unit.code)
  return { session, kaiak: codesOf("v-kaiak-25"), soap: codesOf("v-sab") }
}

function draftLine(session: SalesSession, code: string): SaleDraftLine {
  const { store } = session.inventory
  const unit = store.unitByCode(code)
  const { variant, lot } = store.unitLine(unit)
  return {
    code,
    variant,
    lot,
    priceCents: store.effectivePrice("store-natal", unit.variantId),
    photoUrl: null,
  }
}

/**
 * Leaves a sale in Natal half made on this device, as if its labels had
 * been read: the units `codes`, paid by `payments` (credit card by default).
 *
 * @example saveDraft(session, [kaiak[0]], { payments: [{ method: "debit_card", amount: "" }] })
 */
export function saveDraft(
  session: SalesSession,
  codes: readonly (string | undefined)[],
  change: Partial<SaleDraft> = {}
): SaleDraft {
  const draft: SaleDraft = {
    ...newSaleDraft(),
    storeId: "store-natal",
    lines: codes.flatMap((code) => (code ? [draftLine(session, code)] : [])),
    payments: [{ method: "credit_card", amount: "" }],
    ...change,
  }
  saveSaleDraft(window.localStorage, ANA_ID, draft)
  return draft
}

/** The draft as this device has it now. */
export function savedDraft(): SaleDraft | null {
  return savedSaleDraft(window.localStorage, ANA_ID)
}

/** Opens "Nova venda" on a phone with InfinitePay's app. */
export function openCharging(
  session: SalesSession,
  {
    url = "/vendas/nova",
    device = "phone",
    charging = ON_PHONE,
  }: { url?: string; device?: Device; charging?: ChargeServices } = {}
) {
  return openSales(url, device, session, { charging })
}

export type ChargingApp = ReturnType<typeof openCharging>

/** The page goes to the background, or comes back on screen. */
export function setPageVisibility(state: DocumentVisibilityState): void {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => state,
  })
  act(() => {
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }))
  })
}

/** The main button of "Nova venda" while a card waits to be charged. */
export const CHARGE = /^Cobrar R\$/

/** "Cobrar R$ X" up to the ready link (credit: `installments`, said in the sale). */
export async function prepareCharge(
  app: ChargingApp,
  { installments = 1 }: { installments?: number } = {}
): Promise<HTMLElement> {
  const charge = await screen.findByRole("button", { name: CHARGE })
  if (installments > 1)
    await app.user.selectOptions(
      screen.getByRole("combobox", { name: "Em quantas vezes?" }),
      String(installments)
    )
  await app.user.click(charge)
  return screen.findByRole("link", { name: "Abrir InfinitePay" })
}

/**
 * Taps a link to InfinitePay's app. jsdom opens no app; whether the browser
 * would have followed it is what comes back.
 *
 * @example expect(await tapLink(app, link)).toBe(true)
 */
export async function tapLink(
  app: ChargingApp,
  link: HTMLElement
): Promise<boolean> {
  let followed = false
  const stayHere = (event: MouseEvent) => {
    followed = !event.defaultPrevented
    event.preventDefault()
  }
  document.addEventListener("click", stayHere, { once: true })
  await app.user.click(link)
  return followed
}

/**
 * Taps the link, goes to InfinitePay's app and comes back to the question.
 * Whatever its app sent back arrived through another browser.
 */
export async function chargeAndComeBack(
  app: ChargingApp,
  options: { installments?: number; aut?: string } = {}
): Promise<HTMLElement> {
  await tapLink(app, await prepareCharge(app, options))
  setPageVisibility("hidden")
  const { charges } = app.session.sales
  if (options.aut) charges.bringBack(charges.latest().orderRef, options.aut)
  setPageVisibility("visible")
  return findQuestion()
}

export const QUESTION = "Apareceu “Tudo certo” no InfinitePay?"

export function findQuestion(): Promise<HTMLElement> {
  return screen.findByRole("dialog", { name: QUESTION })
}

/** "Sim" as it reads when it finishes the sale, and when something is missing. */
export const YES_AND_FINISH = "Sim, aprovou: finalizar venda"
export const YES_AND_BACK = "Sim, aprovou: voltar à venda"

/** Answers the question and waits for the overlay to say so (or close). */
export async function answer(
  app: ChargingApp,
  reply: typeof YES_AND_FINISH | typeof YES_AND_BACK | "Não aprovou"
): Promise<void> {
  await app.user.click(
    within(await findQuestion()).getByRole("button", { name: reply })
  )
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: QUESTION })).toBeNull()
  )
}

const keyed = z.object({ idempotency_key: z.string() })

/** The idempotency keys sent to `POST /card-charges`, oldest first. */
export function chargeKeys(session: SalesSession): string[] {
  return session.sales
    .requestsTo("createCardCharge")
    .map((request) => keyed.parse(request.body).idempotency_key)
}
