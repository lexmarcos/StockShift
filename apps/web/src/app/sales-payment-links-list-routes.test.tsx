import { screen, waitFor, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import { shownBrl } from "@/testing/catalog-fixtures"
import { chargingSession } from "@/testing/charge-fixtures"
import type { Device } from "@/testing/render-app"
import {
  openSales,
  preloadSalesRoutes,
  salesSession,
} from "@/testing/sales-fixtures"

beforeAll(preloadSalesRoutes)

const URL = "/vendas/links"
const EMPTY = /^Nenhum link pendente/

/**
 * Natal: one waiting, one without an address, one expired, one paid without
 * a sale (the oldest) and one given up; another store has its own. Links
 * themselves are off: what was made before still has to be answered.
 */
function withLinks() {
  const made = chargingSession()
  const [a = "", b = "", c = ""] = made.kaiak
  const [soap = ""] = made.soap
  made.session.sales
    .withCustomer({ id: "c-maria", name: "Maria Souza" })
    .withPaymentLink({
      id: "l-paid",
      store: "Natal",
      codes: [a],
      status: "paid",
      hoursLeft: -30,
    })
    .withPaymentLink({
      id: "l-late",
      store: "Natal",
      codes: [b],
      hoursLeft: -2,
      customerId: "c-maria",
    })
    .withPaymentLink({
      id: "l-mute",
      store: "Natal",
      codes: [soap],
      url: null,
      hoursLeft: 20,
    })
    .withPaymentLink({
      id: "l-wait",
      store: "Natal",
      codes: [c],
      hoursLeft: 23,
    })
    .withPaymentLink({
      id: "l-gone",
      store: "Natal",
      codes: [b],
      status: "cancelled",
      hoursLeft: 5,
    })
    .withPaymentLink({
      id: "l-old",
      store: "Natal",
      codes: [b],
      status: "cancelled",
      hoursLeft: -5,
    })
    .withPaymentLink({
      id: "l-jan",
      store: "Janduís",
      codes: [soap],
      hoursLeft: 1,
    })
  return made
}

function hrefs(list: HTMLElement): (string | null)[] {
  return within(list)
    .getAllByRole("link")
    .map((link) => link.getAttribute("href"))
}

function section(name: string) {
  return screen.findByRole("list", { name })
}

describe.each<Device>(["phone", "desktop"])(
  "Links de pagamento (%s)",
  (device) => {
    it("is reached from Vendas, which says how many and that some need an answer, with links off", async () => {
      const { session } = withLinks()
      const app = openSales("/vendas", device, session)
      const link = await screen.findByRole("link", {
        name: /^4 links de pagamento/,
      })
      expect(link).toHaveTextContent("2 precisam da sua resposta")
      expect(session.sales.requestsTo("paymentLinkAvailability")).toHaveLength(
        0
      )

      await app.user.click(link)

      expect(
        await screen.findByRole("heading", { name: "Links de pagamento" })
      ).toBeVisible()
    })

    it("puts money without a sale first, then what expired, then what waits", async () => {
      const { session } = withLinks()
      openSales(URL, device, session)

      const paid = await section("Pagos, mas sem venda")
      expect(hrefs(paid)).toEqual(["/vendas/links/l-paid"])
      const late = await section("Venceram: confira se foram pagos")
      expect(hrefs(late)).toEqual(["/vendas/links/l-late"])
      expect(late).toHaveTextContent("Maria Souza")
      expect(late).toHaveTextContent(/Venceu em \d\d\/\d\d às \d\d:\d\d/)
      const waiting = await section("Esperando o pagamento")
      expect(hrefs(waiting)).toEqual([
        "/vendas/links/l-wait",
        "/vendas/links/l-mute",
      ])
      expect(waiting).toHaveTextContent(/Vale até \d\d\/\d\d às \d\d:\d\d/)
      expect(waiting).toHaveTextContent("Sem endereço: gere de novo")
      expect(waiting.textContent?.replace(/\s/g, " ")).toContain(shownBrl(6990))
      const titles = screen
        .getAllByRole("heading", { level: 2 })
        .map((heading) => heading.textContent)
      expect(titles.slice(0, 3)).toEqual([
        "Pagos, mas sem venda",
        "Venceram: confira se foram pagos",
        "Esperando o pagamento",
      ])
    })

    it("shows the given up ones apart, and keeps them after a visit to one", async () => {
      const { session } = withLinks()
      const app = openSales(URL, device, session)
      await section("Pagos, mas sem venda")

      await app.user.click(screen.getByRole("button", { name: "Desistências" }))

      const given = await section("Desistências")
      expect(hrefs(given)).toEqual([
        "/vendas/links/l-gone",
        "/vendas/links/l-old",
      ])
      const [payable, over] = within(given).getAllByRole("listitem")
      expect(payable).toHaveTextContent("O cliente ainda consegue pagar até")
      expect(over).toHaveTextContent("Venceu em")
      expect(screen.queryByRole("list", { name: "Pagos, mas sem venda" })).toBe(
        null
      )
      expect(
        session.sales.requestsTo("paymentLinks").at(-1)?.query.get("given_up")
      ).toBe("true")
      expect(app.router.state.location.search).toBe("?mostrar=desistencias")
    })
  }
)

describe("pages and stores", () => {
  it("loads more, each link in its section", async () => {
    const { session } = withLinks()
    session.sales.links.pageSize = 3
    const app = openSales(URL, "phone", session)
    await section("Esperando o pagamento")
    expect(screen.queryByRole("list", { name: "Pagos, mas sem venda" })).toBe(
      null
    )

    await app.user.click(screen.getByRole("button", { name: "Carregar mais" }))

    expect(hrefs(await section("Pagos, mas sem venda"))).toEqual([
      "/vendas/links/l-paid",
    ])
    expect(screen.queryByRole("button", { name: "Carregar mais" })).toBeNull()
  })

  it("says in Vendas when there are more than it counted", async () => {
    const { session } = withLinks()
    session.sales.links.pageSize = 3
    openSales("/vendas", "phone", session)

    expect(
      await screen.findByRole("link", { name: /^Mais de 3 links de pagamento/ })
    ).toBeVisible()
  })
})

describe("Vendas without links", () => {
  it("shows nothing, but Cobranças still leads there", async () => {
    const session = salesSession({ seller: true })
    const app = openSales("/vendas", "phone", session)
    await waitFor(() =>
      expect(session.sales.requestsTo("paymentLinks")).toHaveLength(1)
    )
    const charges = await screen.findByRole("link", {
      name: /^Cobranças sem venda/,
    })
    expect(screen.queryByRole("link", { name: /links? de pagamento/ })).toBe(
      null
    )

    await app.user.click(charges)
    await app.user.click(
      await screen.findByRole("link", { name: "Ver links de pagamento" })
    )

    expect(await screen.findByText(EMPTY)).toBeVisible()
  })

  it("waits calmly when none needs an answer", async () => {
    const { session, kaiak } = chargingSession()
    session.sales.withPaymentLink({ store: "Natal", codes: [kaiak[0] ?? ""] })
    openSales("/vendas", "phone", session)

    const link = await screen.findByRole("link", {
      name: /^1 link de pagamento/,
    })
    expect(link).toHaveTextContent("Esperando o cliente pagar")
  })

  it("asks nothing for someone who only cancels", async () => {
    const { session, kaiak } = chargingSession({
      permissions: ["sales.cancel"],
    })
    session.sales.withPaymentLink({ store: "Natal", codes: [kaiak[0] ?? ""] })
    openSales("/vendas", "phone", session)
    await screen.findByRole("link", { name: /^Fiado atrasado/ })
    await screen.findByText("Nenhuma venda ainda.")

    expect(screen.queryByRole("link", { name: /links? de pagamento/ })).toBe(
      null
    )
    expect(session.sales.requestsTo("paymentLinks")).toHaveLength(0)
  })
})
