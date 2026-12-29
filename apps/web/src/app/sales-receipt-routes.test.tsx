import { screen, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import { shownBrl } from "@/testing/catalog-fixtures"
import { FakeCompanySettingsApi } from "@/testing/fake-company-settings-api"
import { FakeImagePrinter } from "@/testing/fake-image-printer"
import { FakePdfDelivery } from "@/testing/fake-pdf-delivery"
import { addMonths } from "@/testing/fake-sales-fiado-rules"
import { FakeWindowOpener } from "@/testing/fake-window-opener"
import { dayFromToday } from "@/testing/inventory-fixtures"
import { pdfString } from "@/testing/pdf-bytes"
import type { Device } from "@/testing/render-app"
import {
  choosePayment,
  openSales,
  preloadReceiptChunks,
  preloadSalesRoutes,
  salesSession,
} from "@/testing/sales-fixtures"
import { companyToday } from "@/utils/expiry"

beforeAll(async () => {
  await Promise.all([preloadSalesRoutes(), preloadReceiptChunks()])
})

const DEVICES: Device[] = ["phone", "desktop"]

/** "10/01/2027" for "2027-01-10". */
function shownDay(iso: string): string {
  return iso.split("-").toReversed().join("/")
}

const FIRST_DUE = dayFromToday(10)

/**
 * Natal, seen by the owner (costs too): Kaiak 25 ml at R$ 69,90, cost
 * R$ 30,00. Maria Souza (phone (84) 99876-5432) bought 2 today: R$ 39,80 by
 * Pix and R$ 100,00 on fiado in 2 installments from 10 days ahead; a
 * customer-less sale of 1 by Pix.
 */
function withReceiptSales(options: Parameters<typeof salesSession>[0] = {}) {
  const session = salesSession(options)
  session.inventory.withStock({
    store: "Natal",
    variantId: "v-kaiak-25",
    quantity: 3,
    costCents: 3000,
    lotCode: "KA77",
  })
  const [a = "", b = "", c = ""] = session.inventory.unitCodes("Natal")
  session.sales
    .withCustomer({ id: "c-maria", name: "Maria Souza", phone: "84998765432" })
    .withSale({
      id: "sale-maria",
      store: "Natal",
      codes: [a, b],
      customerId: "c-maria",
      payments: [
        { method: "pix", amount_cents: 3980 },
        {
          method: "fiado",
          amount_cents: 10_000,
          installments: { count: 2, first_due_on: FIRST_DUE },
        },
      ],
    })
    .withSale({ id: "sale-balcao", store: "Natal", codes: [c] })
  return { session, codes: [a, b, c] }
}

function services(canShare: boolean) {
  const images = new FakeImagePrinter()
  return {
    images,
    pdf: new FakePdfDelivery({ canShare }),
    opener: new FakeWindowOpener(),
    printImage: images.print,
  }
}

/** The message of the only WhatsApp link opened. */
function sentMessage(opener: FakeWindowOpener): string {
  expect(opener.opened).toHaveLength(1)
  return new URL(opener.opened[0] ?? "").searchParams.get("text") ?? ""
}

async function openReceipt(): Promise<HTMLElement> {
  return screen.findByRole("region", { name: "Recibo" })
}

describe.each(DEVICES)("Recibo da venda (%s)", (device) => {
  it("sends the fiado sale to the customer's WhatsApp, without costs", async () => {
    const delivery = services(false)
    const app = openSales(
      "/vendas/sale-maria",
      device,
      withReceiptSales().session,
      {
        delivery,
      }
    )
    const receipt = await openReceipt()
    // The sale names its customer; the phone comes with the customer's read.
    expect(
      await within(receipt).findByText("Abre a conversa com (84) 99876-5432.")
    ).toBeVisible()

    await app.user.click(
      within(receipt).getByRole("button", { name: "Enviar pelo WhatsApp" })
    )

    expect(delivery.opener.opened[0]).toMatch(
      /^https:\/\/wa\.me\/5584998765432\?text=/
    )
    const message = sentMessage(delivery.opener)
    expect(message).toContain("Recibo de venda nº EMARIA")
    expect(message).toContain("Cliente: Maria Souza")
    expect(message).toContain("2x Kaiak · 25 ml: R$ 139,80")
    expect(message).toContain("*Total: R$ 139,80*")
    expect(message).toContain(
      `Parcela 1 de 2: R$ 50,00 (vencimento ${shownDay(FIRST_DUE)} · Em aberto)`
    )
    expect(message).toContain(
      `Parcela 2 de 2: R$ 50,00 (vencimento ${shownDay(addMonths(FIRST_DUE, 1))} · Em aberto)`
    )
    expect(message).toContain("*Falta pagar: R$ 100,00*")
    expect(message).not.toMatch(/Custo|Lucro|60,00|KA77/)
  })

  it("lets her pick the contact for a sale without a customer", async () => {
    const delivery = services(false)
    const app = openSales(
      "/vendas/sale-balcao",
      device,
      withReceiptSales().session,
      {
        delivery,
      }
    )
    const receipt = await openReceipt()
    expect(
      within(receipt).getByText("Você escolhe o contato no WhatsApp.")
    ).toBeVisible()

    await app.user.click(
      within(receipt).getByRole("button", { name: "Enviar pelo WhatsApp" })
    )

    expect(delivery.opener.opened[0]).toMatch(/^https:\/\/wa\.me\/\?text=/)
    expect(sentMessage(delivery.opener)).not.toContain("Cliente")
  })

  it("waits for the customer's phone, and goes without it when it can't be read", async () => {
    const { session } = withReceiptSales()
    const release = session.sales.hold("customer")
    const delivery = services(false)
    const app = openSales("/vendas/sale-maria", device, session, { delivery })
    const receipt = await openReceipt()
    const send = within(receipt).getByRole("button", {
      name: "Enviar pelo WhatsApp",
    })
    expect(send).toBeDisabled()

    session.sales.failWith("customer", { status: 500 })
    release()

    expect(
      await within(receipt).findByText("Você escolhe o contato no WhatsApp.")
    ).toBeVisible()
    await app.user.click(send)
    expect(delivery.opener.opened[0]).toMatch(/^https:\/\/wa\.me\/\?text=/)
  })

  it("copies the whole text", async () => {
    const app = openSales(
      "/vendas/sale-maria",
      device,
      withReceiptSales().session,
      {
        delivery: services(false),
      }
    )
    const receipt = await openReceipt()

    await app.user.click(
      within(receipt).getByRole("button", { name: "Copiar texto" })
    )

    expect(
      await within(receipt).findByRole("button", { name: "Texto copiado" })
    ).toBeVisible()
    const copied = await navigator.clipboard.readText()
    expect(copied.startsWith("*Acme Distribuidora*\nLoja Natal\n")).toBe(true)
    expect(copied).toContain("*Falta pagar: R$ 100,00*")
  })
})

describe("Recibo da venda em PDF", () => {
  it("shares the PDF on a phone (the sheet prints on iPhone)", async () => {
    const delivery = services(true)
    const app = openSales(
      "/vendas/sale-maria",
      "phone",
      withReceiptSales().session,
      {
        delivery,
      }
    )
    const receipt = await openReceipt()

    await app.user.click(
      within(receipt).getByRole("button", { name: "Recibo em PDF" })
    )
    await app.user.click(
      await within(receipt).findByRole("button", {
        name: "Compartilhar ou imprimir",
      })
    )

    const [file] = delivery.pdf.shared
    expect(file?.name).toBe("recibo-venda-EMARIA.pdf")
    expect(file?.type).toBe("application/pdf")
    expect(
      within(receipt).getByRole("link", { name: "Baixar PDF" })
    ).toHaveAttribute("download", "recibo-venda-EMARIA.pdf")
  })

  it("opens or downloads the PDF on a computer", async () => {
    const delivery = services(true)
    const app = openSales(
      "/vendas/sale-maria",
      "desktop",
      withReceiptSales().session,
      {
        delivery,
      }
    )
    const receipt = await openReceipt()

    await app.user.click(
      within(receipt).getByRole("button", { name: "Recibo em PDF" })
    )

    const open = await within(receipt).findByRole("link", { name: "Abrir PDF" })
    expect(open).toHaveAttribute("href", "blob:fake/1")
    expect(open).toHaveAttribute("target", "_blank")
    expect(
      within(receipt).getByRole("link", { name: "Baixar PDF" })
    ).toHaveAttribute("download", "recibo-venda-EMARIA.pdf")
    expect(delivery.pdf.created).toHaveLength(1)
  })
})

/** Maria's sale with "Recibo em PDF" pressed, in a company with a logo. */
async function printWithLogo(
  delivery: ReturnType<typeof services>,
  prepare: (settings: FakeCompanySettingsApi) => void = () => undefined
) {
  const { session } = withReceiptSales()
  const settings = new FakeCompanySettingsApi(session.auth).withLogo()
  prepare(settings)
  const app = openSales("/vendas/sale-maria", "desktop", session, {
    delivery,
    settings,
  })
  const receipt = await openReceipt()
  await app.user.click(
    within(receipt).getByRole("button", { name: "Recibo em PDF" })
  )
  await within(receipt).findByRole("link", { name: "Abrir PDF" })
  const pdf = pdfString(
    (await delivery.pdf.created[0]?.arrayBuffer()) ?? new ArrayBuffer(0)
  )
  return { receipt, pdf }
}

const WITHOUT_LOGO = /A logo da empresa não carregou, e o recibo saiu sem ela/

describe("Recibo em PDF com a logo da empresa", () => {
  it("prints the logo of the company", async () => {
    const delivery = services(false)
    const { receipt, pdf } = await printWithLogo(delivery)

    expect(delivery.images.printed).toEqual(["/api/company/logo/logo-1"])
    expect(pdf).toMatch(/\/Subtype \/Image/)
    expect(within(receipt).queryByText(WITHOUT_LOGO)).toBeNull()
  })

  it("has none, and says nothing, in a company without one", async () => {
    const delivery = services(false)
    const { receipt, pdf } = await printWithLogo(delivery, (settings) => {
      settings.logo = null
    })

    expect(pdf).not.toMatch(/\/Subtype \/Image/)
    expect(within(receipt).queryByText(WITHOUT_LOGO)).toBeNull()
  })

  it.each<
    [
      string,
      (
        delivery: ReturnType<typeof services>,
        settings: FakeCompanySettingsApi
      ) => unknown,
    ]
  >([
    ["the image can't be opened", (delivery) => (delivery.images.fails = true)],
    [
      "the settings can't be read",
      (_, settings) => settings.failWith("read", "network"),
    ],
  ])("still makes the receipt when %s, and says so", async (_, breakIt) => {
    const delivery = services(false)
    const { receipt, pdf } = await printWithLogo(delivery, (settings) => {
      breakIt(delivery, settings)
    })

    expect(pdf).not.toMatch(/\/Subtype \/Image/)
    expect(within(receipt).getByText(WITHOUT_LOGO)).toBeVisible()
  })
})

describe.each(DEVICES)("Recibo de pagamento do fiado (%s)", (device) => {
  it("right after receiving: WhatsApp with what it settled and the balance left", async () => {
    const delivery = services(false)
    const app = openSales(
      "/vendas/clientes/c-maria",
      device,
      withReceiptSales().session,
      {
        delivery,
      }
    )
    await app.user.click(
      await screen.findByRole("button", { name: "Receber pagamento" })
    )
    const overlay = await screen.findByRole("dialog", {
      name: "Receber pagamento",
    })
    const field = within(overlay).getByLabelText("Valor recebido")
    await app.user.clear(field)
    await app.user.type(field, "70")
    await choosePayment(app.user, "Dinheiro", overlay)
    await app.user.click(
      within(overlay).getByRole("button", { name: "Receber pagamento" })
    )
    const done = await screen.findByRole("dialog", {
      name: "Pagamento recebido",
    })
    const receipt = within(done).getByRole("region", { name: "Recibo" })

    await app.user.click(
      within(receipt).getByRole("button", { name: "Enviar pelo WhatsApp" })
    )

    const message = sentMessage(delivery.opener)
    expect(delivery.opener.opened[0]).toMatch(
      /^https:\/\/wa\.me\/5584998765432\?/
    )
    expect(message).toContain("*Valor recebido: R$ 70,00*")
    expect(message).toContain("Forma de pagamento: Dinheiro")
    expect(message).toContain(
      `Parcela 1 de 2 da venda nº EMARIA: R$ 50,00 (vencimento ${shownDay(FIRST_DUE)})`
    )
    expect(message).toContain(
      `Parcela 2 de 2 da venda nº EMARIA: R$ 20,00 (vencimento ${shownDay(addMonths(FIRST_DUE, 1))} · parte da parcela de R$ 50,00)`
    )
    expect(message).toContain(
      `*Saldo do fiado (Janduís e Natal) em ${shownDay(companyToday())}: R$ 30,00*`
    )
  })

  it("for an older payment: its own receipt from the account, PDF too", async () => {
    const delivery = services(true)
    const { app, overlay } = await openOlderPaymentReceipt(device, delivery)
    await app.user.click(
      within(overlay).getByRole("button", { name: "Enviar pelo WhatsApp" })
    )
    await app.user.click(
      within(overlay).getByRole("button", { name: "Recibo em PDF" })
    )

    const message = sentMessage(delivery.opener)
    expect(message).toContain(
      "*Valor recebido: R$ 50,00*\nForma de pagamento: Pix"
    )
    expect(message).toContain(
      `*Saldo do fiado (Janduís e Natal) em ${shownDay(companyToday())}: R$ 50,00*`
    )
    const pdf =
      device === "phone"
        ? await within(overlay).findByRole("button", {
            name: "Compartilhar ou imprimir",
          })
        : await within(overlay).findByRole("link", { name: "Abrir PDF" })
    expect(pdf).toBeVisible()
    expect(delivery.pdf.created[0]?.type).toBe("application/pdf")
  })

  it("a seller's receipt says the balance covers her store only", async () => {
    const delivery = services(false)
    const { app, overlay } = await openOlderPaymentReceipt(device, delivery, {
      seller: true,
    })

    await app.user.click(
      within(overlay).getByRole("button", { name: "Enviar pelo WhatsApp" })
    )

    expect(sentMessage(delivery.opener)).toContain(
      `*Saldo do fiado (Natal) em ${shownDay(companyToday())}: R$ 50,00*`
    )
  })
})

/**
 * Someone received R$ 50,00 by Pix from Maria in Natal; Ana opens its
 * "Recibo" from Maria's account.
 */
async function openOlderPaymentReceipt(
  device: Device,
  delivery: ReturnType<typeof services>,
  options: Parameters<typeof salesSession>[0] = {}
) {
  const { session } = withReceiptSales(options)
  session.sales.withCustomerPayment({
    customerId: "c-maria",
    store: "Natal",
    amountCents: 5000,
    method: "pix",
  })
  const app = openSales("/vendas/clientes/c-maria", device, session, {
    delivery,
  })
  const payments = await screen.findByRole("list", {
    name: "Pagamentos recebidos",
  })
  await app.user.click(
    within(payments).getByRole("button", {
      name: (name) =>
        name
          .replace(/\s/g, " ")
          .startsWith(`Recibo do pagamento de ${shownBrl(5000)} em `),
    })
  )
  const overlay = await screen.findByRole("dialog", {
    name: "Recibo do pagamento",
  })
  return { app, overlay }
}
