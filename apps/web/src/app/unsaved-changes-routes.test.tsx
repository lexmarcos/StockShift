// Leaving a page form with unsaved changes asks first; saving, an untouched
// form and a session that ended don't.
import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import type { UserEvent } from "@testing-library/user-event"
import { beforeAll, describe, expect, it } from "vitest"

import { getMeQueryOptions } from "@/lib/auth"
import {
  catalogSession,
  openCatalog,
  preloadCatalogRoutes,
} from "@/testing/catalog-fixtures"
import { TINY_PNG } from "@/testing/fake-catalog-product-routes"
import type { Device } from "@/testing/render-app"
import {
  openSales,
  preloadSalesRoutes,
  salesSession,
} from "@/testing/sales-fixtures"

const DEVICES: Device[] = ["phone", "desktop"]
const QUESTION = "Sair sem salvar?"

beforeAll(async () => {
  await Promise.all([preloadCatalogRoutes(), preloadSalesRoutes()])
})

type App = ReturnType<typeof openCatalog>

function sessionWithKaiak() {
  const session = catalogSession()
  session.catalog.withProduct({
    id: "kaiak",
    name: "Kaiak",
    photos: 2,
    variants: [{ price: 13990 }],
  })
  return session
}

const path = (app: Pick<App, "router">) => app.router.state.location.pathname

function confirmation() {
  return screen.findByRole("dialog", { name: QUESTION })
}

function expectNotAsked() {
  expect(screen.queryByRole("dialog", { name: QUESTION })).toBeNull()
}

async function answer(user: UserEvent, choice: string) {
  const dialog = await confirmation()
  await user.click(within(dialog).getByRole("button", { name: choice }))
}

/** On the page itself: "Produtos" is also a tab. */
async function press(user: UserEvent, role: "link" | "button", name: string) {
  const page = within(screen.getByRole("main"))
  await user.click(page.getByRole(role, { name }))
}

/** Asked of the browser when the tab is reloaded or closed. */
function browserWouldAsk(): boolean {
  const event = new Event("beforeunload", { cancelable: true })
  fireEvent(window, event)
  return event.defaultPrevented
}

describe.each(DEVICES)("a product being registered (%s)", (device) => {
  it("asks before a link leaves, keeps what she typed, and leaves when told", async () => {
    const app = openCatalog("/produtos/novo", device)
    const name = await screen.findByLabelText("Nome")
    await app.user.type(name, "Essencial")

    await press(app.user, "link", "Produtos")

    const dialog = await confirmation()
    expect(dialog).toHaveAccessibleDescription(
      "O que você preencheu ou mudou aqui será perdido."
    )
    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: "Continuar editando" })
      ).toHaveFocus()
    )
    await answer(app.user, "Continuar editando")
    await waitFor(expectNotAsked)
    expect(path(app)).toBe("/produtos/novo")
    expect(name).toHaveValue("Essencial")

    await press(app.user, "link", "Produtos")
    await answer(app.user, "Sair sem salvar")
    await waitFor(() => expect(path(app)).toBe("/produtos"))
  })

  it("leaves at once while nothing was touched", async () => {
    const app = openCatalog("/produtos/novo?codigo=7891000315507", device)
    await screen.findByLabelText("Nome")
    expect(browserWouldAsk()).toBe(false)

    await press(app.user, "link", "Produtos")

    await waitFor(() => expect(path(app)).toBe("/produtos"))
    expectNotAsked()
  })

  it("opens the saved product without asking", async () => {
    const app = openCatalog("/produtos/novo", device)
    await app.user.type(await screen.findByLabelText("Nome"), "Essencial")
    await app.user.type(screen.getByLabelText("Preço de venda"), "10")

    await press(app.user, "button", "Salvar produto")

    await screen.findByRole("heading", { name: "Essencial" })
    expectNotAsked()
    expect(browserWouldAsk()).toBe(false)
  })
})

describe("what counts as a change", () => {
  it("is asked about on the back gesture and a reload too", async () => {
    const app = openCatalog("/produtos/kaiak", "phone", sessionWithKaiak())
    await app.user.click(await screen.findByRole("link", { name: /Editar/ }))
    await app.user.type(await screen.findByLabelText("Nome"), " O2")
    expect(browserWouldAsk()).toBe(true)

    await app.router.navigate(-1)
    await answer(app.user, "Continuar editando")
    expect(path(app)).toBe("/produtos/kaiak/editar")

    await waitFor(expectNotAsked)
    await app.router.navigate(-1)
    await answer(app.user, "Sair sem salvar")
    await waitFor(() => expect(path(app)).toBe("/produtos/kaiak"))
  })

  it("includes a photo added to an untouched form", async () => {
    const app = openCatalog(
      "/produtos/kaiak/editar",
      "phone",
      sessionWithKaiak()
    )
    const picker = await screen.findByLabelText("Escolher fotos da galeria")
    expect(browserWouldAsk()).toBe(false)

    await app.user.upload(
      picker,
      new File([TINY_PNG], "kaiak.png", { type: "image/png" })
    )

    await waitFor(() => expect(browserWouldAsk()).toBe(true))
  })

  it("includes going back to a product without variations", async () => {
    const session = catalogSession()
    session.catalog.withProduct({
      id: "refil",
      name: "Refil",
      variants: [{ label: "50 ml", price: 100 }],
    })
    const app = openCatalog("/produtos/refil/editar", "phone", session)
    await app.user.click(
      await screen.findByRole("checkbox", {
        name: /Este produto tem variações/,
      })
    )

    expect(browserWouldAsk()).toBe(true)
  })

  it("ends when she puts the old text back", async () => {
    const app = openCatalog(
      "/produtos/kaiak/editar",
      "phone",
      sessionWithKaiak()
    )
    const name = await screen.findByLabelText("Nome")
    await app.user.type(name, "2")
    expect(browserWouldAsk()).toBe(true)

    await app.user.type(name, "{Backspace}")

    expect(browserWouldAsk()).toBe(false)
  })
})

describe("a session that ends mid-form", () => {
  it("goes to the login without asking", async () => {
    const session = sessionWithKaiak()
    const app = openCatalog("/produtos/kaiak/editar", "phone", session)
    await app.user.type(await screen.findByLabelText("Nome"), " O2")

    session.auth.endSession()
    await app.queryClient.invalidateQueries({
      queryKey: getMeQueryOptions().queryKey,
    })

    expect(await screen.findByRole("heading", { name: "Entrar" })).toBeVisible()
    expectNotAsked()
  })
})

describe("a customer", () => {
  it("is asked about while being registered, not once saved", async () => {
    const app = openSales("/vendas/clientes/novo", "phone", salesSession())
    await app.user.type(await screen.findByLabelText("Nome"), "Maria")

    await press(app.user, "link", "Clientes")
    await answer(app.user, "Continuar editando")
    await waitFor(expectNotAsked)
    await press(app.user, "button", "Cadastrar cliente")

    await screen.findByRole("heading", { name: "Maria" })
    expectNotAsked()
  })

  it("isn't asked about when saving changes nothing (a space typed)", async () => {
    const session = salesSession()
    session.sales.withCustomer({ id: "c-maria", name: "Maria" })
    const app = openSales("/vendas/clientes/c-maria/editar", "phone", session)
    await app.user.type(await screen.findByLabelText("Nome"), " ")

    await press(app.user, "button", "Salvar cliente")

    await waitFor(() => expect(path(app)).toBe("/vendas/clientes/c-maria"))
    expectNotAsked()
  })
})
