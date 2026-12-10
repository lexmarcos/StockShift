import { screen, waitFor, within } from "@testing-library/react"
import type { UserEvent } from "@testing-library/user-event"
import { beforeAll, describe, expect, it } from "vitest"

import { currentStoreKey, saveCurrentStoreId } from "@/lib/current-store"
import { pickOption } from "@/testing/catalog-fixtures"
import { findToast } from "@/testing/find-toast"
import {
  ANA_EMAIL,
  ANA_ID,
  inventorySession,
  openInventory,
  preloadInventoryRoutes,
  STORE,
  typeInScanner,
} from "@/testing/inventory-fixtures"
import type { Device } from "@/testing/render-app"

beforeAll(preloadInventoryRoutes)

const DEVICES: Device[] = ["phone", "desktop"]
const CHOOSER = { name: "Em qual loja você está?" }

async function logIn(user: UserEvent): Promise<void> {
  await user.type(await screen.findByLabelText("E-mail"), ANA_EMAIL)
  await user.type(screen.getByLabelText("Senha"), "senha-forte-123")
  await user.click(screen.getByRole("button", { name: "Entrar" }))
}

/** The full-screen picker's button for `store`. */
async function chooseStore(user: UserEvent, store: string): Promise<void> {
  const stores = await screen.findByRole("list", { name: "Suas lojas" })
  await user.click(within(stores).getByRole("button", { name: store }))
}

/** An open count in each store: "c-natal" and "c-jandu". */
function withCountsInBothStores() {
  const session = inventorySession()
  session.inventory
    .withCount({ id: "c-natal", store: "Natal" })
    .withCount({ id: "c-jandu", store: "Janduís" })
  return session
}

/** A `<p>` reading exactly `text` ("Loja: " is a span of its own). */
function paragraph(text: string) {
  return (_: string, element: Element | null) =>
    element?.tagName === "P" && element.textContent === text
}

/** The store a picker shows: the native select's value, or the trigger's text. */
function expectPicked(device: Device, picker: HTMLElement, store: string) {
  if (device === "phone") expect(picker).toHaveDisplayValue(store)
  else expect(picker).toHaveTextContent(store)
}

function countsShown(): string[] {
  const list = screen.getByRole("list", { name: "Em andamento" })
  return within(list)
    .getAllByRole("link")
    .map((link) => link.getAttribute("href") ?? "")
}

describe.each(DEVICES)("the store picker after login (%s)", (device) => {
  it("asks at login when no store is remembered, then opens the page asked for", async () => {
    const session = withCountsInBothStores()
    session.auth.endSession()
    const app = openInventory("/estoque/contagens", device, session, {
      currentStore: null,
    })

    await logIn(app.user)
    expect(await screen.findByRole("heading", CHOOSER)).toBeVisible()
    expect(screen.queryByRole("navigation", { name: "Seções" })).toBeNull()
    await chooseStore(app.user, "Janduís")

    expect(
      await screen.findByRole("heading", { name: "Contagens" })
    ).toBeVisible()
    expect(app.router.state.location.pathname).toBe("/estoque/contagens")
    await waitFor(() =>
      expect(countsShown()).toEqual(["/estoque/contagens/c-jandu"])
    )
    expect(localStorage.getItem(currentStoreKey(ANA_ID))).toBe(
      JSON.stringify(STORE.janduis)
    )
  })

  it("logs in to the store remembered on this device without asking", async () => {
    const session = withCountsInBothStores()
    session.auth.endSession()
    const app = openInventory("/estoque/contagens", device, session, {
      currentStore: "Janduís",
    })

    await logIn(app.user)

    expect(
      await screen.findByRole("heading", { name: "Contagens" })
    ).toBeVisible()
    expect(screen.queryByRole("heading", CHOOSER)).toBeNull()
    await waitFor(() =>
      expect(countsShown()).toEqual(["/estoque/contagens/c-jandu"])
    )
    expect(localStorage.getItem(currentStoreKey(ANA_ID))).toBe(
      JSON.stringify(STORE.janduis)
    )
  })

  it("keeps the store of a live session: reopening the app doesn't ask", async () => {
    openInventory("/estoque/contagens", device, withCountsInBothStores(), {
      currentStore: "Janduís",
    })

    expect(
      await screen.findByRole("heading", { name: "Contagens" })
    ).toBeVisible()
    expect(screen.queryByRole("heading", CHOOSER)).toBeNull()
    await waitFor(() =>
      expect(countsShown()).toEqual(["/estoque/contagens/c-jandu"])
    )
  })

  it("chooses an only store without asking, and offers no switch", async () => {
    const session = inventorySession({ stores: ["Janduís"] })
    openInventory("/estoque", device, session, { currentStore: null })

    expect(
      await screen.findByRole("heading", { name: "Estoque" })
    ).toBeVisible()
    expect(screen.queryByRole("heading", CHOOSER)).toBeNull()
    expect(screen.getByText(paragraph("Loja: Janduís"))).toBeVisible()
    expect(screen.queryByRole("combobox", { name: "Loja atual" })).toBeNull()
    await waitFor(() =>
      expect(localStorage.getItem(currentStoreKey(ANA_ID))).toBe(
        JSON.stringify(STORE.janduis)
      )
    )
  })

  it("has nothing to ask without a store: the app works as before", async () => {
    const session = inventorySession({ stores: [] })
    const app = openInventory("/estoque", device, session)

    expect(
      await screen.findByRole("heading", { name: "Estoque" })
    ).toBeVisible()
    expect(screen.queryByRole("heading", CHOOSER)).toBeNull()
    expect(screen.queryByRole("combobox", { name: "Loja atual" })).toBeNull()
    await app.user.click(screen.getByRole("link", { name: "Produtos" }))
    expect(await screen.findByText("Kaiak")).toBeVisible()
    expect(session.inventory.requestsTo("productStock")).toHaveLength(0)
  })

  it("asks again when the remembered store is no longer hers", async () => {
    const session = inventorySession()
    session.inventory.withStore("Caicó", { id: "store-caico" })
    session.inventory.storeNamed("Natal").archived = true
    const app = openInventory("/estoque", device, session)

    expect(await screen.findByRole("heading", CHOOSER)).toBeVisible()
    const stores = screen.getByRole("list", { name: "Suas lojas" })
    expect(
      within(stores)
        .getAllByRole("button")
        .map((b) => b.textContent)
    ).toEqual(["Caicó", "Janduís"])
    expect(localStorage.getItem(currentStoreKey(ANA_ID))).toBeNull()
    await chooseStore(app.user, "Caicó")

    expect(
      await screen.findByRole("heading", { name: "Estoque" })
    ).toBeVisible()
  })
})

describe.each(DEVICES)("switching the store (%s)", (device) => {
  it("keeps the page and shows the new store's data", async () => {
    const session = withCountsInBothStores()
    const app = openInventory("/estoque/contagens", device, session)
    await waitFor(() =>
      expect(countsShown()).toEqual(["/estoque/contagens/c-natal"])
    )
    const switcher = screen.getByRole("combobox", { name: "Loja atual" })
    const home =
      device === "phone"
        ? switcher.closest("header")
        : switcher.closest('[data-sidebar="header"]')
    expect(home).not.toBeNull()

    await pickOption(app.user, device, "Loja atual", "Janduís")

    expect(await findToast("Agora na loja Janduís")).toBeVisible()
    await waitFor(() =>
      expect(countsShown()).toEqual(["/estoque/contagens/c-jandu"])
    )
    expect(app.router.state.location.pathname).toBe("/estoque/contagens")
    expect(localStorage.getItem(currentStoreKey(ANA_ID))).toBe(
      JSON.stringify(STORE.janduis)
    )
  })
})

/** Kaiak 25 ml: 3 in Natal, 1 in Janduís; Sabonete: 2 in Natal. */
function stocked() {
  const session = inventorySession()
  session.inventory
    .withStock({ store: "Natal", variantId: "v-kaiak-25", quantity: 3 })
    .withStock({ store: "Janduís", variantId: "v-kaiak-25", quantity: 1 })
    .withStock({ store: "Natal", variantId: "v-sab", quantity: 2 })
  return session
}

const IN_JANDUIS = { currentStore: "Janduís" }

describe.each(DEVICES)(
  "each store-scoped screen starts on the current store (%s)",
  (device) => {
    it("Estoque shows the current store, and every store on request", async () => {
      const session = stocked()
      const app = openInventory("/estoque", device, session, IN_JANDUIS)

      const list = await screen.findByRole("list", { name: "Estoque" })
      await waitFor(() =>
        expect(within(list).getAllByRole("link")).toHaveLength(1)
      )
      expect(within(list).getByText("1 un.")).toBeVisible()
      const here = screen.getByRole("button", { name: "Janduís" })
      expect(here).toHaveAttribute("aria-pressed", "true")
      expect(
        session.inventory.requestsTo("overview").at(-1)?.query.get("store_id")
      ).toBe(STORE.janduis)

      await app.user.click(
        screen.getByRole("button", { name: "Todas as lojas" })
      )

      await waitFor(() =>
        expect(
          within(screen.getByRole("list", { name: "Estoque" })).getAllByRole(
            "link"
          )
        ).toHaveLength(2)
      )
      expect(app.router.state.location.search).toBe("?lojas=todas")
      expect(localStorage.getItem(currentStoreKey(ANA_ID))).toBe(
        JSON.stringify(STORE.janduis)
      )
    })

    it("an entry goes to the current store", async () => {
      openInventory("/estoque/entrada", device, stocked(), IN_JANDUIS)

      expectPicked(
        device,
        await screen.findByRole("combobox", { name: "Loja que recebeu" }),
        "Janduís"
      )
    })

    it("a write-off takes from the current store", async () => {
      openInventory("/estoque/baixa", device, stocked(), IN_JANDUIS)

      expectPicked(
        device,
        await screen.findByRole("combobox", { name: "Loja de onde saem" }),
        "Janduís"
      )
    })

    it("a transfer leaves from the current store", async () => {
      openInventory(
        "/estoque/transferencias/nova",
        device,
        stocked(),
        IN_JANDUIS
      )

      expectPicked(
        device,
        await screen.findByRole("combobox", { name: "Sai de" }),
        "Janduís"
      )
      expect(
        await screen.findByText(paragraph("Vai para: Natal"))
      ).toBeVisible()
    })

    it("transfers list the current store's", async () => {
      const session = stocked()
      openInventory("/estoque/transferencias", device, session, IN_JANDUIS)

      await screen.findByRole("heading", { name: "A caminho" })
      await waitFor(() =>
        expect(session.inventory.requestsTo("transfers")).toHaveLength(2)
      )
      for (const request of session.inventory.requestsTo("transfers"))
        expect(request.query.get("store_id")).toBe(STORE.janduis)
    })

    it("Contar estoque counts the current store straight away", async () => {
      const session = stocked()
      const app = openInventory(
        "/estoque/contagens",
        device,
        session,
        IN_JANDUIS
      )

      await app.user.click(
        await screen.findByRole("button", { name: "Contar estoque" })
      )

      expect(
        await screen.findByRole("heading", { name: "Contagem em Janduís" })
      ).toBeVisible()
      expect(
        screen.queryByRole("dialog", { name: "Contar estoque" })
      ).toBeNull()
      const [sent] = session.inventory.requestsTo("createCount")
      expect(sent?.body).toMatchObject({ store_id: STORE.janduis })
      expect(session.inventory.requestsTo("createCount")).toHaveLength(1)
    })

    it("a variant's stock shows the current store first", async () => {
      openInventory(
        "/estoque/variantes/v-kaiak-25",
        device,
        stocked(),
        IN_JANDUIS
      )

      const labels = await screen.findAllByRole("article")
      expect(labels.map((label) => label.getAttribute("aria-label"))).toEqual([
        "Janduís",
        "Natal",
      ])
    })

    it("the product list's stock line is the current store's", async () => {
      const session = stocked()
      openInventory("/produtos", device, session, IN_JANDUIS)

      const kaiak = (await screen.findByText("Kaiak")).closest("a")
      if (!kaiak) throw new Error("Kaiak isn't a link")
      expect(await within(kaiak).findByText("1 un. · 1 lote")).toBeVisible()
      const [request] = session.inventory.requestsTo("productStock")
      expect(request?.query.get("store_id")).toBe(STORE.janduis)
    })
  }
)

function writeOffStore(): HTMLElement {
  return screen.getByRole("combobox", { name: "Loja de onde saem" })
}

describe("a switch on a document's page", () => {
  it("moves an empty write-off to the new store, and keeps one with labels", async () => {
    const session = stocked()
    const [unit = ""] = session.inventory.unitCodes("Janduís")
    const app = openInventory("/estoque/baixa", "phone", session)
    expect(
      await screen.findByRole("combobox", { name: "Loja de onde saem" })
    ).toHaveDisplayValue("Natal")

    await pickOption(app.user, "phone", "Loja atual", "Janduís")
    await waitFor(() => expect(writeOffStore()).toHaveDisplayValue("Janduís"))
    await app.user.click(screen.getByRole("button", { name: "Ler etiquetas" }))
    await typeInScanner(app.user, "Ler etiquetas", unit)
    await app.user.click(
      within(screen.getByRole("dialog", { name: "Ler etiquetas" })).getByRole(
        "button",
        { name: "Fechar" }
      )
    )
    await pickOption(app.user, "phone", "Loja atual", "Natal")

    expect(await findToast("Agora na loja Natal")).toBeVisible()
    expect(writeOffStore()).toHaveDisplayValue("Janduís")
    expect(screen.getByText(unit)).toBeVisible()
  })

  it("moves an empty entry to the new store", async () => {
    const app = openInventory("/estoque/entrada", "desktop", stocked())
    await screen.findByRole("combobox", { name: "Loja que recebeu" })

    await pickOption(app.user, "desktop", "Loja atual", "Janduís")

    await waitFor(() =>
      expect(
        screen.getByRole("combobox", { name: "Loja que recebeu" })
      ).toHaveTextContent("Janduís")
    )
  })
})

describe("the current store belongs to one person on the device", () => {
  it("doesn't pass Ana's store to Bia on the same phone", async () => {
    const session = inventorySession()
    const BIA_ID = "0c9e6a1d-2b3f-4c5d-8e7f-a1b2c3d4e5f6"
    session.auth
      .withAccount({
        email: "bia@acme.com",
        password: "senha-forte-456",
        user_id: BIA_ID,
        display_name: "Bia Lima",
        permissions: [],
      })
      .loggedInAs("bia@acme.com")
    session.inventory.withPerson({
      id: BIA_ID,
      display_name: "Bia Lima",
      email: "bia@acme.com",
    })
    session.inventory.storeNamed("Natal").members.add(BIA_ID)
    session.inventory.storeNamed("Janduís").members.add(BIA_ID)
    saveCurrentStoreId(localStorage, ANA_ID, STORE.janduis)
    const app = openInventory("/", "phone", session, { currentStore: null })

    expect(await screen.findByRole("heading", CHOOSER)).toBeVisible()
    await chooseStore(app.user, "Natal")

    await screen.findByRole("combobox", { name: "Loja atual" })
    expect(localStorage.getItem(currentStoreKey(BIA_ID))).toBe(
      JSON.stringify(STORE.natal)
    )
    expect(localStorage.getItem(currentStoreKey(ANA_ID))).toBe(
      JSON.stringify(STORE.janduis)
    )
  })
})
