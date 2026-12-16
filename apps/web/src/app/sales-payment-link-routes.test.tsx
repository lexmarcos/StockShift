import { act, screen, waitFor, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import { shownBrl } from "@/testing/catalog-fixtures"
import { saveDraft } from "@/testing/charge-fixtures"
import { findToast } from "@/testing/find-toast"
import {
  ADDRESS,
  answerLink,
  linkSession,
  openLink,
} from "@/testing/payment-link-fixtures"
import type { Device } from "@/testing/render-app"
import { preloadSalesRoutes, spaced } from "@/testing/sales-fixtures"

beforeAll(preloadSalesRoutes)

const DEVICES: Device[] = ["phone", "desktop"]
const TOTAL = 7980

type App = ReturnType<typeof openLink>

function state(title: string) {
  return screen.findByRole("heading", { name: title, level: 2 })
}

async function press(app: App, name: string) {
  await app.user.click(await screen.findByRole("button", { name }))
}

/** The page's buttons, the shell's and the answers' alike. */
function has(name: string): boolean {
  return screen.queryByRole("button", { name }) !== null
}

describe.each(DEVICES)("a link waiting for its payment (%s)", (device) => {
  it("says what it is, until when, and that nobody will tell", async () => {
    const { session } = linkSession({
      customerId: "c-maria",
      discountCents: 980,
      note: "Entregar na sexta",
    })
    openLink(session, { device })

    expect(
      await screen.findByRole("heading", {
        name: spaced(`Link de ${shownBrl(7000)}`),
      })
    ).toBeVisible()
    expect(await state("Esperando o pagamento")).toBeVisible()
    expect(
      screen.getByText(/^Vale até \d\d\/\d\d às \d\d:\d\d\. Enquanto isso/)
    ).toBeVisible()
    expect(
      screen.getByText(/^O StockShift não fica sabendo do pagamento/)
    ).toBeVisible()
    expect(screen.getByRole("link", { name: "Maria Souza" })).toHaveAttribute(
      "href",
      "/vendas/clientes/c-maria"
    )
    expect(screen.getByText("Entregar na sexta")).toBeVisible()
    const items = screen.getByRole("list", { name: "Itens do link" })
    expect(within(items).getByText("Kaiak · 25 ml")).toBeVisible()
    expect(within(items).getByText("Sabonete")).toBeVisible()
  })

  it("goes by WhatsApp to the customer, with amount, what it is, address and deadline", async () => {
    const { session } = linkSession({ customerId: "c-maria" })
    const app = openLink(session, { device })
    expect(
      await screen.findByText("Abre a conversa com (84) 99876-5432.")
    ).toBeVisible()

    await press(app, "Enviar no WhatsApp")

    const [sent = ""] = app.opener.opened
    const url = new URL(sent)
    expect(url.origin + url.pathname).toBe("https://wa.me/5584998765432")
    const lines = url.searchParams.get("text")?.split("\n") ?? []
    expect(lines).toEqual([
      expect.stringMatching(
        /^Oi! Aqui está o link para pagar sua compra: (Kaiak 25 ml|Sabonete) e mais 1\.$/
      ),
      `Total: ${shownBrl(TOTAL)}, por Pix ou cartão em até 12x.`,
      ADDRESS,
      expect.stringMatching(/^O link vale até \d\d\/\d\d às \d\d:\d\d\.$/),
    ])
  })

  it("asks how it was paid after InfinitePay's app was checked, and makes the sale", async () => {
    const { session, codes, link } = linkSession({ customerId: "c-maria" })
    const app = openLink(session, { device })
    await press(app, "Já foi pago")
    const dialog = await screen.findByRole("dialog", {
      name: "Como o cliente pagou?",
    })
    expect(dialog).toHaveTextContent(/^.*Confira antes no app do InfinitePay/)
    expect(session.sales.requestsTo("confirmPaymentLink")).toHaveLength(0)

    await app.user.click(within(dialog).getByRole("button", { name: "Cartão" }))

    expect(await state("Virou venda")).toBeVisible()
    expect(await findToast(`Venda feita: ${shownBrl(TOTAL)}`)).toBeVisible()
    expect(session.sales.requestsTo("confirmPaymentLink")[0]?.body).toEqual({
      method: "credit_card",
    })
    expect(session.inventory.unitCodes("Natal", "sold").toSorted()).toEqual(
      codes.toSorted()
    )
    expect(screen.getByRole("link", { name: "Ver venda" })).toHaveAttribute(
      "href",
      `/vendas/${link.saleId ?? "?"}`
    )
    expect(has("Enviar no WhatsApp")).toBe(false)
    expect(has("Já foi pago")).toBe(false)
  })

  it("warns before giving up: the customer can still pay; the items are free again", async () => {
    const { session, codes } = linkSession()
    const app = openLink(session, { device })
    await press(app, "Desistir do link")
    const dialog = await screen.findByRole("dialog", {
      name: "Desistir do link?",
    })
    expect(dialog).toHaveTextContent(
      /O InfinitePay não cancela links: o cliente ainda consegue pagar até \d\d\/\d\d às \d\d:\d\d\. Avise o cliente para não pagar\./
    )
    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: "Voltar" })
      ).toHaveFocus()
    )

    await app.user.click(
      within(dialog).getByRole("button", { name: "Desistir do link" })
    )

    expect(await state("Você desistiu deste link")).toBeVisible()
    expect(
      screen.getByText(/o cliente ainda consegue pagar até .*Peça para ele/)
    ).toBeVisible()
    expect(has("Enviar no WhatsApp")).toBe(false)
    expect(has("Copiar link")).toBe(false)
    expect(session.inventory.store.reservedBy(codes[0] ?? "")).toBeNull()
  })
})

describe("the address", () => {
  it("is copied, alone", async () => {
    const { session } = linkSession()
    const app = openLink(session)

    await press(app, "Copiar link")

    expect(
      await screen.findByRole("button", { name: "Link copiado" })
    ).toBeVisible()
    expect(await navigator.clipboard.readText()).toBe(ADDRESS)
  })

  it.each([
    ["refused", /^O InfinitePay recusou o pedido: .*configuração da conta/],
    ["unavailable", /^O InfinitePay não respondeu\./],
  ] as const)(
    "missing because it was %s: says so, and a retry gets it",
    async (problem, words) => {
      const { session, kaiak, link } = linkSession({ url: null })
      session.sales.links.infinitePay = problem
      const app = openLink(session)
      // Read later, nobody knows why any more.
      expect(
        await screen.findByText(/^O InfinitePay ainda não deu o endereço deste/)
      ).toBeVisible()
      expect(has("Enviar no WhatsApp")).toBe(false)
      expect(has("Copiar link")).toBe(false)

      await press(app, "Tentar gerar de novo")
      expect(await screen.findByText(words)).toBeVisible()
      expect(
        await screen.findByText("O InfinitePay ainda não deu o endereço.")
      ).toBeVisible()
      // The reason outlives the refetch that follows the answer.
      await waitFor(() =>
        expect(session.sales.requestsTo("paymentLink").length).toBeGreaterThan(
          1
        )
      )
      expect(screen.getByText(words)).toBeVisible()

      session.sales.links.infinitePay = "answers"
      await press(app, "Tentar gerar de novo")
      expect(await state("Esperando o pagamento")).toBeVisible()
      expect(await findToast("Link pronto para enviar")).toBeVisible()
      expect(link.url).toBe(ADDRESS)
      expect(kaiak).toHaveLength(3)
    }
  )

  it("missing right after the link was made says why on its page", async () => {
    const { session, kaiak } = linkSession()
    session.sales.links.infinitePay = "unavailable"
    saveDraft(session, [kaiak[1]])
    const app = openLink(session, { url: "/vendas/nova" })
    await app.user.click(
      await screen.findByRole("button", { name: /^Cobrar por link/ })
    )
    await press(app, "Gerar link")

    expect(await state("Link sem endereço")).toBeVisible()
    expect(screen.getByText(/^O InfinitePay não respondeu\./)).toBeVisible()
    await press(app, "Desistir do link")
    const dialog = await screen.findByRole("dialog")
    expect(dialog).not.toHaveTextContent("ainda consegue pagar")
  })

  it("can't be asked for with links off: says so, not that it may have worked", async () => {
    const { session } = linkSession({ url: null })
    session.sales.links.enabled = false
    const app = openLink(session)

    await press(app, "Tentar gerar de novo")

    expect(
      await screen.findByText(/^Cobrar por link não está ligado/)
    ).toBeVisible()
    expect(screen.queryByText(/^Não deu para confirmar/)).toBeNull()
  })

  it("of another site is never shown nor sent", async () => {
    const { session } = linkSession({ url: "https://evil.example/pay" })
    openLink(session)

    expect(await state("Link sem endereço")).toBeVisible()
    expect(has("Enviar no WhatsApp")).toBe(false)
    expect(document.body.innerHTML).not.toContain("evil.example")
  })
})

describe("a link past its deadline", () => {
  it("is never offered to send, and asks for the answer", async () => {
    const { session } = linkSession({ hoursLeft: -1 })
    const app = openLink(session)

    expect(await state("O link venceu")).toBeVisible()
    expect(
      screen.getByText(/^Venceu em .* Confira no app do InfinitePay se foi/)
    ).toBeVisible()
    expect(
      screen.getByText("Os itens já podem ser vendidos de novo.")
    ).toBeVisible()
    expect(has("Enviar no WhatsApp")).toBe(false)
    expect(has("Copiar link")).toBe(false)
    await answerLink(app, "Não foi pago", "Não foi pago")

    expect(await state("Marcado como não pago")).toBeVisible()
    expect(await findToast("Link marcado como não pago")).toBeVisible()
    expect(screen.queryByText(/ainda consegue pagar/)).toBeNull()
  })

  it("may have been paid in time: the sale is made", async () => {
    const { session } = linkSession({ hoursLeft: -1 })
    const app = openLink(session)

    await answerLink(app, "Já foi pago", "Pix")

    expect(await state("Virou venda")).toBeVisible()
    expect(screen.getByText("O cliente pagou por Pix.")).toBeVisible()
  })

  it("turns so on a page left open, before the API answers again", async () => {
    const { session, link } = linkSession()
    const app = openLink(session)
    expect(await state("Esperando o pagamento")).toBeVisible()
    // Its 24 h end in a moment; from then on the API stays silent.
    link.createdAt = Date.now() + 400 - 24 * 3_600_000
    await act(() => app.queryClient.invalidateQueries({ queryKey: ["sales"] }))
    session.sales.hold("paymentLink")

    expect(await state("O link venceu")).toBeVisible()
    expect(has("Enviar no WhatsApp")).toBe(false)
  })
})

describe("a link given up", () => {
  it("can still turn out paid: she chooses the sale afterwards", async () => {
    const { session } = linkSession({ status: "cancelled" })
    const app = openLink(session)
    expect(await state("Outra vendedora desistiu deste link")).toBeVisible()

    await answerLink(app, "O cliente pagou mesmo assim", "Pix")

    expect(await state("Pago, mas sem venda")).toBeVisible()
    expect(
      await findToast("Pagamento marcado, mas a venda não foi feita")
    ).toBeVisible()
    expect(screen.getByText(/^Vocês tinham desistido deste link/)).toBeVisible()
    await press(app, "Fazer a venda")
    expect(await state("Virou venda")).toBeVisible()
  })
})

describe("a link paid without a sale", () => {
  it("says which unit stopped it, and says so again when it still can't", async () => {
    const { session, codes } = linkSession({ hoursLeft: -1 })
    const [gone = ""] = codes
    session.inventory.store.unitByCode(gone).status = "sold"
    const app = openLink(session)
    await answerLink(app, "Já foi pago", "Pix")
    expect(
      await screen.findByText(`A unidade ${gone} já foi vendida.`)
    ).toBeVisible()
    session.inventory.store.unitByCode(gone).status = "written_off"

    await press(app, "Fazer a venda")

    expect(
      await screen.findByText(
        `Ainda não deu para fazer a venda. A unidade ${gone} já foi baixada.`
      )
    ).toBeVisible()
    expect(screen.getByText(`A unidade ${gone} já foi baixada.`)).toBeVisible()
    expect(await state("Pago, mas sem venda")).toBeVisible()
  })

  it("says the archived customer", async () => {
    const { session } = linkSession({ customerId: "c-maria" })
    session.sales.customer("Maria Souza").archived = true
    const app = openLink(session)

    await answerLink(app, "Já foi pago", "Pix")

    expect(
      await screen.findByText(/^O cliente está arquivado\. Reative/)
    ).toBeVisible()
  })

  it("is given back only after asking: it can't be undone", async () => {
    const { session, link } = linkSession({ status: "paid" })
    const app = openLink(session)
    await press(app, "Já devolvi o dinheiro")
    const dialog = await screen.findByRole("dialog", {
      name: spaced(`Já devolveu ${shownBrl(TOTAL)} ao cliente?`),
    })
    expect(dialog).toHaveTextContent("Devolva antes no app do InfinitePay.")
    expect(dialog).toHaveTextContent("não dá para desfazer")
    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: "Voltar" })
      ).toHaveFocus()
    )
    expect(link.status).toBe("paid")

    await app.user.click(
      within(dialog).getByRole("button", { name: "Já devolvi o dinheiro" })
    )

    expect(await state("Dinheiro devolvido")).toBeVisible()
    expect(await findToast("Anotado: o dinheiro foi devolvido")).toBeVisible()
    for (const name of ["Fazer a venda", "Já devolvi o dinheiro"])
      expect(has(name)).toBe(false)
  })
})

describe("decided meanwhile somewhere else", () => {
  it("shows the link as it is now, and why her answer didn't count", async () => {
    const { session, link } = linkSession()
    const app = openLink(session)
    await press(app, "Desistir do link")
    const dialog = await screen.findByRole("dialog")
    link.status = "refunded"
    link.refundedAt = Date.now()

    await app.user.click(
      within(dialog).getByRole("button", { name: "Desistir do link" })
    )

    expect(
      await screen.findByText(
        "O dinheiro deste link já foi devolvido. Veja abaixo como ele está agora."
      )
    ).toBeVisible()
    expect(await state("Dinheiro devolvido")).toBeVisible()
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it("shows an address someone else got", async () => {
    const { session, link } = linkSession({ url: null })
    const app = openLink(session)
    await state("Link sem endereço")
    link.url = ADDRESS

    await press(app, "Tentar gerar de novo")

    expect(
      await screen.findByText(/^Este link já tem endereço\. Veja abaixo/)
    ).toBeVisible()
    expect(await state("Esperando o pagamento")).toBeVisible()
  })
})

describe("an answer whose reply got lost", () => {
  it("closes the question when the link turns out decided", async () => {
    const { session } = linkSession()
    const app = openLink(session)
    session.sales.failWith("confirmPaymentLink", "lost-response")

    await answerLink(app, "Já foi pago", "Pix")

    expect(await state("Virou venda")).toBeVisible()
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(screen.queryByText(/^Não deu para confirmar/)).toBeNull()
    expect(session.sales.sales.sales).toHaveLength(1)
  })

  it("can be given again", async () => {
    const { session } = linkSession()
    session.sales.failWith("giveUpPaymentLink", "network")
    const app = openLink(session)
    await answerLink(app, "Desistir do link", "Desistir do link")
    const dialog = screen.getByRole("dialog")
    expect(
      await within(dialog).findByText(
        "Não deu para confirmar se ficou registrado. Tente de novo: não se repete."
      )
    ).toBeVisible()
    session.sales.recover("giveUpPaymentLink")

    await app.user.click(
      within(dialog).getByRole("button", { name: "Desistir do link" })
    )

    expect(await state("Você desistiu deste link")).toBeVisible()
  })
})

describe("who can open it", () => {
  it("is not found for a link that isn't hers to see", async () => {
    const { session } = linkSession()
    openLink(session, { url: "/vendas/links/l-404" })

    expect(
      await screen.findByRole("heading", { name: "Não encontrado" })
    ).toBeVisible()
    expect(
      screen.getByRole("link", { name: "Voltar para Links de pagamento" })
    ).toHaveAttribute("href", "/vendas/links")
  })

  it.each(["/vendas/links", "/vendas/links/l-1"])(
    "asks nothing at %s without sales.create",
    async (url) => {
      const { session } = linkSession({}, { permissions: ["sales.cancel"] })
      openLink(session, { url })

      expect(
        await screen.findByRole("heading", { name: "Sem acesso" })
      ).toBeVisible()
      expect(session.sales.requestsTo("paymentLinks")).toHaveLength(0)
      expect(session.sales.requestsTo("paymentLink")).toHaveLength(0)
    }
  )
})
