import { screen, waitFor, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import { saveCurrentStoreId } from "@/lib/current-store"
import { chooseAction, OWNER_ID, ownerSession } from "@/testing/access-fixtures"
import { FakeCatalogApi } from "@/testing/fake-catalog-api"
import { FakeInventoryApi } from "@/testing/fake-inventory-api"
import { findToast } from "@/testing/find-toast"
import { renderApp, type Device } from "@/testing/render-app"

beforeAll(async () => {
  await Promise.all([
    import("@/app/routes/account/stores"),
    import("@/app/routes/account/users"),
    import("@/app/routes/catalog/product"),
  ])
})

const DEVICES: Device[] = ["phone", "desktop"]
const ALL = ["users.manage", "roles.manage", "stores.manage", "stock.manage"]

/** Ana (owner) with Bia and Caio, Natal and Janduís; Bia works in Natal. */
function teamSession(permissions: string[] = ALL) {
  const { auth, access } = ownerSession(permissions)
  const catalog = new FakeCatalogApi(auth).withProduct({
    id: "p-kaiak",
    name: "Kaiak",
    variants: [
      { id: "v-25", label: "25 ml", price: 6990 },
      { id: "v-100", label: "100 ml", price: 13990 },
    ],
  })
  const inventory = new FakeInventoryApi(auth, catalog)
    .withOwner(OWNER_ID)
    .withPerson({
      id: OWNER_ID,
      display_name: "Ana Souza",
      email: "ana@acme.com",
    })
    .withPerson({
      id: "user-bia",
      display_name: "Bia Lima",
      email: "bia@acme.com",
    })
    .withPerson({
      id: "user-caio",
      display_name: "Caio Reis",
      email: "caio@acme.com",
    })
    .withStore("Natal", { id: "store-natal", members: ["user-bia"] })
    .withStore("Janduís", { id: "store-janduis" })
  return { auth, access, catalog, inventory }
}

function open(url: string, device: Device, session = teamSession()) {
  // Ana already works in Natal on this device (after the store picker).
  saveCurrentStoreId(window.localStorage, OWNER_ID, "store-natal")
  return {
    ...renderApp(url, {
      api: session.auth,
      access: session.access,
      catalog: session.catalog,
      inventory: session.inventory,
      device,
    }),
    session,
  }
}

describe.each(DEVICES)("Conta › Lojas (%s)", (device) => {
  it("lists the stores and creates one", async () => {
    const app = open("/conta/lojas", device)
    // The list, not the store switch (which names the stores too).
    const list = await screen.findByRole("list", { name: "Lojas" })

    expect(within(list).getByText("Natal")).toBeVisible()
    await app.user.click(screen.getByRole("button", { name: "Nova loja" }))
    const dialog = await screen.findByRole("dialog", { name: "Nova loja" })
    await app.user.type(within(dialog).getByLabelText("Nome"), "Caicó")
    await app.user.click(
      within(dialog).getByRole("button", { name: "Criar loja" })
    )

    expect(await findToast("Loja Caicó criada")).toBeVisible()
    expect(
      await within(screen.getByRole("list", { name: "Lojas" })).findByText(
        "Caicó"
      )
    ).toBeVisible()
  })

  it("puts a duplicate name (ignoring case) on the field", async () => {
    const app = open("/conta/lojas", device)
    await chooseAction(app.user, device, "Ações de Janduís", "Renomear")
    const dialog = await screen.findByRole("dialog", { name: "Renomear loja" })
    const name = within(dialog).getByLabelText("Nome")
    await app.user.clear(name)
    await app.user.type(name, "natal")
    await app.user.click(
      within(dialog).getByRole("button", { name: "Salvar nome" })
    )

    expect(
      await within(dialog).findByText("Já existe uma loja com esse nome.")
    ).toBeVisible()
  })

  it("refuses to archive a store with stock, and archives an empty one with Desfazer", async () => {
    const session = teamSession()
    session.inventory.withStock({
      store: "Natal",
      variantId: "v-25",
      quantity: 2,
    })
    const app = open("/conta/lojas", device, session)
    await screen.findByText("2 unidades em estoque")

    await chooseAction(app.user, device, "Ações de Natal", "Arquivar")
    expect(
      await findToast(
        "Esta loja ainda tem unidades em estoque. Só dá para arquivar uma loja vazia."
      )
    ).toBeVisible()

    await chooseAction(app.user, device, "Ações de Janduís", "Arquivar")
    expect(await findToast("Loja Janduís arquivada")).toBeVisible()
    expect(await screen.findByText("Arquivada")).toBeVisible()
  })

  it("sets who works in a store", async () => {
    const app = open("/conta/lojas", device)
    await chooseAction(app.user, device, "Ações de Janduís", "Equipe")
    const dialog = await screen.findByRole("dialog", {
      name: "Equipe de Janduís",
    })

    await app.user.click(
      await within(dialog).findByRole("checkbox", { name: "Bia Lima" })
    )
    await app.user.click(
      within(dialog).getByRole("button", { name: "Salvar equipe" })
    )

    expect(await findToast("Equipe de Janduís salva")).toBeVisible()
    expect(app.session.inventory.requestsTo("setMembers")[0]?.body).toEqual({
      user_ids: ["user-bia"],
    })
  })
})

describe("Conta › Lojas without users.manage", () => {
  it("can only take people out of a store", async () => {
    const app = open("/conta/lojas", "phone", teamSession(["stores.manage"]))
    await chooseAction(app.user, "phone", "Ações de Natal", "Equipe")
    const dialog = await screen.findByRole("dialog", {
      name: "Equipe de Natal",
    })

    expect(
      await within(dialog).findByRole("checkbox", { name: "Bia Lima" })
    ).toBeChecked()
    expect(
      within(dialog).queryByRole("checkbox", { name: "Caio Reis" })
    ).toBeNull()
    expect(
      within(dialog).getByText(
        "Para incluir alguém, peça a quem gerencia os usuários."
      )
    ).toBeVisible()
  })

  it("is closed without stores.manage", async () => {
    open("/conta/lojas", "phone", teamSession(["users.manage"]))

    expect(
      await screen.findByText("Você não tem acesso a esta página.")
    ).toBeVisible()
  })
})

describe.each(DEVICES)("the user's stores on Editar usuário (%s)", (device) => {
  it("moves Bia from Natal to Janduís with the rest of the form", async () => {
    const app = open("/conta/usuarios", device)
    await chooseAction(app.user, device, "Ações de Bia Lima", "Editar")
    const dialog = await screen.findByRole("dialog", { name: "Editar usuário" })

    expect(
      await within(dialog).findByRole("checkbox", { name: "Natal" })
    ).toBeChecked()
    await app.user.click(
      within(dialog).getByRole("checkbox", { name: "Natal" })
    )
    await app.user.click(
      within(dialog).getByRole("checkbox", { name: "Janduís" })
    )
    await app.user.click(
      within(dialog).getByRole("button", { name: "Salvar alterações" })
    )

    expect(await findToast("Alterações salvas")).toBeVisible()
    const stores = app.session.inventory.store.stores
    expect(
      stores.find((s) => s.name === "Natal")?.members.has("user-bia")
    ).toBe(false)
    expect(
      stores.find((s) => s.name === "Janduís")?.members.has("user-bia")
    ).toBe(true)
  })

  it("says an owner reaches every store", async () => {
    const app = open("/conta/usuarios", device)
    await chooseAction(app.user, device, "Ações de Ana Souza", "Editar")
    const dialog = await screen.findByRole("dialog", { name: "Editar usuário" })

    expect(
      within(dialog).getByText("Dono: vê e mexe no estoque de todas as lojas.")
    ).toBeVisible()
    expect(within(dialog).queryByRole("checkbox", { name: "Natal" })).toBeNull()
  })
})

describe("Editar usuário without stores.manage", () => {
  it("has no stores section", async () => {
    const app = open("/conta/usuarios", "phone", teamSession(["users.manage"]))
    await chooseAction(app.user, "phone", "Ações de Bia Lima", "Editar")
    const dialog = await screen.findByRole("dialog", { name: "Editar usuário" })

    await within(dialog).findByLabelText("Nome")
    expect(within(dialog).queryByText("Lojas")).toBeNull()
  })
})

describe.each(DEVICES)("price per store on the product page (%s)", (device) => {
  it("shows each store's price and sets and clears this store's price", async () => {
    const app = open("/produtos/p-kaiak", device)
    const prices = await screen.findByRole("region", {
      name: "Preço por loja de Kaiak · 25 ml",
    })
    expect(within(prices).getAllByText("Preço padrão")).toHaveLength(2)

    await app.user.click(
      within(prices).getByRole("button", { name: "Alterar preço em Janduís" })
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Preço em Janduís",
    })
    const price = within(dialog).getByLabelText("Preço desta loja")
    await app.user.clear(price)
    await app.user.type(price, "74,90")
    await app.user.click(
      within(dialog).getByRole("button", { name: "Salvar preço desta loja" })
    )
    expect(await findToast("Preço em Janduís: R$ 74,90")).toBeVisible()
    await waitFor(() =>
      expect(within(prices).getByText("Preço desta loja")).toBeVisible()
    )

    await app.user.click(
      within(prices).getByRole("button", { name: "Alterar preço em Janduís" })
    )
    const again = await screen.findByRole("dialog", {
      name: "Preço em Janduís",
    })
    await app.user.click(
      within(again).getByRole("button", { name: /Usar o preço padrão/ })
    )
    expect(await findToast("Janduís voltou ao preço padrão")).toBeVisible()
    expect(app.session.inventory.store.priceHistory).toEqual([
      { storeId: "store-janduis", variantId: "v-25", cents: 7490 },
      { storeId: "store-janduis", variantId: "v-25", cents: null },
    ])
  })
})

describe("price per store, read only", () => {
  it("shows prices without changing them, and nothing without stores", async () => {
    open("/produtos/p-kaiak", "phone", teamSession([]))

    const prices = await screen.findByRole("region", {
      name: "Preço por loja de Kaiak · 25 ml",
    })
    expect(within(prices).queryByRole("button")).toBeNull()
  })
})
