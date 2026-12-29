import { screen, within } from "@testing-library/react"

import { chargingSession } from "@/testing/charge-fixtures"
import { FakeImagePrinter } from "@/testing/fake-image-printer"
import { FakePdfDelivery } from "@/testing/fake-pdf-delivery"
import type { PaymentLinkFixture } from "@/testing/fake-sales-link-rules"
import { FakeWindowOpener } from "@/testing/fake-window-opener"
import type { Device } from "@/testing/render-app"
import { openSales, type SalesSession } from "@/testing/sales-fixtures"

/** The address the fake's InfinitePay gives link `l-1`. */
export const ADDRESS = "https://checkout.infinitepay.com.br/acme?lenc=l-1"

/**
 * `chargingSession` (Natal: 3 Kaiak 25 ml, 1 Sabonete), Maria with a phone,
 * links on, and one link `l-1` of a Kaiak and a Sabonete (R$ 79,80).
 *
 * @example const { session, link } = linkSession({ hoursLeft: -1 })
 */
export function linkSession(
  fixture: Partial<PaymentLinkFixture> = {},
  options: Parameters<typeof chargingSession>[0] = {}
) {
  const made = chargingSession(options)
  const { sales } = made.session
  const codes = [made.kaiak[0] ?? "", made.soap[0] ?? ""]
  sales
    .withLinks()
    .withCustomer({ id: "c-maria", name: "Maria Souza", phone: "84998765432" })
    .withPaymentLink({ id: "l-1", store: "Natal", codes, ...fixture })
  return { ...made, codes, link: sales.links.byId("l-1") }
}

/** Opens the link's page with a window opener to read what WhatsApp got. */
export function openLink(
  session: SalesSession,
  {
    device = "phone",
    url = "/vendas/links/l-1",
  }: {
    device?: Device
    url?: string
  } = {}
) {
  const opener = new FakeWindowOpener()
  const pdf = new FakePdfDelivery()
  const printImage = new FakeImagePrinter().print
  const delivery = { pdf, opener, printImage }
  const app = openSales(url, device, session, { delivery })
  return { ...app, opener }
}

/** Presses `label` on the page, then `answer` in the question it opens. */
export async function answerLink(
  app: ReturnType<typeof openLink>,
  label: string,
  answer: string
): Promise<void> {
  await app.user.click(await screen.findByRole("button", { name: label }))
  const dialog = await screen.findByRole("dialog")
  await app.user.click(within(dialog).getByRole("button", { name: answer }))
}

/** The bodies sent to `POST /payment-links`, oldest first. */
export function linkRequests(session: SalesSession): unknown[] {
  return session.sales.requestsTo("createPaymentLink").map((r) => r.body)
}
