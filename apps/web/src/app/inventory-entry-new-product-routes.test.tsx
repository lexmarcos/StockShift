import { cleanup, screen, waitFor, within } from "@testing-library/react"
import type { UserEvent } from "@testing-library/user-event"
import { beforeAll, describe, expect, it } from "vitest"

import {
  newEntryDraft,
  saveEntryDraft,
  type EntryDraft,
} from "@/features/inventory/utils/entry-draft"
import { recordMiss } from "@/features/inventory/utils/entry-missed-codes"
import { pickOption, preloadCatalogRoutes } from "@/testing/catalog-fixtures"
import { TINY_PNG } from "@/testing/fake-catalog-product-routes"
import { findToast } from "@/testing/find-toast"
import {
  ANA_ID,
  BARCODE,
  inventorySession,
  openInventory,
  preloadInventoryRoutes,
  STORE,
} from "@/testing/inventory-fixtures"
import type { Device } from "@/testing/render-app"

beforeAll(async () => {
  await Promise.all([
    preloadInventoryRoutes(),
    preloadCatalogRoutes(),
    import("@/app/routes/inventory/new-entry-product"),
  ])
})

const PAGE = `/estoque/entrada/produto-novo?codigo=${BARCODE.unknown}`
const SUBMIT = "Cadastrar e incluir na entrada"

function natalSession(permissions?: string[]) {
  return inventorySession({ stores: ["Natal"], permissions })
}

/** Ana's entry on this phone: Natal, the unknown code read twice. */
function readUnknownTwice(): void {
  let draft: EntryDraft = { ...newEntryDraft(), storeId: STORE.natal }
  const read = { lookupFailed: false, newReads: 1 }
  draft = recordMiss(draft, BARCODE.unknown, read)
  draft = recordMiss(draft, BARCODE.unknown, read)
  saveEntryDraft(window.localStorage, ANA_ID, draft)
}

async function fill(
  user: UserEvent,
  fields: { name?: string; price?: string; cost?: string }
) {
  if (fields.name)
    await user.type(await screen.findByLabelText("Nome"), fields.name)
  if (fields.price)
    await user.type(screen.getByLabelText("Preço de venda"), fields.price)
  if (fields.cost)
    await user.type(screen.getByLabelText("Custo por unidade"), fields.cost)
}

function lineValues(name: string) {
  const card = screen.getByRole("article", { name })
  const value = (label: string) =>
    within(card).getByLabelText<HTMLInputElement>(label).value
  return {
    quantity: value("Quantidade"),
    cost: value("Custo por unidade"),
    expiry: value("Validade (mês/ano)"),
    lot: value("Lote (opcional)"),
  }
}

function createdBodies(session: ReturnType<typeof natalSession>) {
  return session.catalog.requestsTo("createProduct").map((r) => r.body)
}

describe.each<Device>(["phone", "desktop"])(
  "Produto novo inside the entry (%s)",
  (device) => {
    it("registers the product and brings its line back with cost, expiry, lot and the reads", async () => {
      readUnknownTwice()
      const app = openInventory(PAGE, device, natalSession())

      expect(
        await screen.findByRole("heading", { name: "Produto novo", level: 1 })
      ).toBeVisible()
      expect(screen.getByRole("link", { name: "Estoque" })).toHaveAttribute(
        "aria-current",
        "page"
      )
      expect(await screen.findByLabelText("Quantidade")).toHaveValue("2")
      expect(screen.getByText(/lido 2 vezes/)).toHaveTextContent(
        `Código ${BARCODE.unknown} · lido 2 vezes`
      )
      await fill(app.user, {
        name: "Batom Matte",
        price: "49,90",
        cost: "24,90",
      })
      await pickOption(app.user, device, "Marca", "Natura")
      await app.user.type(screen.getByLabelText("Validade (mês/ano)"), "0328")
      await app.user.type(screen.getByLabelText("Lote (opcional)"), "L42")
      await app.user.click(screen.getByRole("button", { name: SUBMIT }))

      expect(
        await findToast("Batom Matte cadastrado: 2 un. na entrada")
      ).toBeVisible()
      await screen.findByRole("article", { name: "Batom Matte" })
      expect(app.router.state.location.pathname).toBe("/estoque/entrada")
      expect(lineValues("Batom Matte")).toEqual({
        quantity: "2",
        cost: "24,90",
        expiry: "03/28",
        lot: "L42",
      })
      expect(screen.queryByRole("region", { name: /Sem cadastro/ })).toBeNull()
      const saved = app.session.catalog.productNamed("Batom Matte")
      expect(saved.brandId).toBe(app.session.catalog.brandNamed("Natura").id)
      expect(saved.variants.map((v) => [v.label, v.barcodes])).toEqual([
        [null, [BARCODE.unknown]],
      ])

      // The page was replaced: back leaves the entry, it doesn't reopen it.
      expect(app.router.state.historyAction).toBe("REPLACE")
    })
  }
)

describe("Produto novo: checks before anything is created", () => {
  it("creates nothing without a cost, and says so on the field", async () => {
    readUnknownTwice()
    const session = natalSession()
    const app = openInventory(PAGE, "phone", session)
    await fill(app.user, { name: "Batom Matte", price: "49,90" })
    await app.user.click(screen.getByRole("button", { name: SUBMIT }))

    const cost = screen.getByLabelText("Custo por unidade")
    await waitFor(() => expect(cost).toHaveFocus())
    expect(cost).toHaveAccessibleDescription(/Informe o custo/)
    expect(createdBodies(session)).toEqual([])
  })

  it("warns, without stopping her, when the sale price is below the cost", async () => {
    readUnknownTwice()
    const app = openInventory(PAGE, "phone", natalSession())
    await fill(app.user, { name: "Batom Matte", price: "19,90", cost: "24,90" })

    expect(
      await screen.findByText(
        "O preço de venda (R$ 19,90) está abaixo do custo (R$ 24,90). Confira se os valores não estão trocados.",
        { normalizer: (text) => text.replace(/\s+/g, " ") }
      )
    ).toBeVisible()
    await app.user.click(screen.getByRole("button", { name: SUBMIT }))
    await findToast("Batom Matte cadastrado: 2 un. na entrada")
  })

  it("asks with the search's text as the name and one unit", async () => {
    const app = openInventory(
      "/estoque/entrada/produto-novo?nome=batom",
      "phone",
      natalSession()
    )
    expect(await screen.findByLabelText("Nome")).toHaveValue("batom")
    expect(screen.getByLabelText("Quantidade")).toHaveValue("1")
    expect(screen.getByText("Sem código de barras.")).toBeVisible()
    expect(screen.getByLabelText("Código")).toHaveValue("")
    expect(app.router.state.location.pathname).toBe(
      "/estoque/entrada/produto-novo"
    )
  })
})

describe.each<Device>(["phone", "desktop"])(
  "Produto novo: the photo (%s)",
  (device) => {
    it("fills the whole form, each field saying it came from the photo", async () => {
      readUnknownTwice()
      const session = natalSession()
      const { catalog } = session
      catalog.withProduct({
        name: "Kaiak Tag",
        tags: ["Amadeirado"],
        variants: [{ price: 100 }],
      })
      const tag = catalog.store.tags.find((t) => t.name === "Amadeirado")
      catalog.photoReader.answer({
        name: "Essencial Duo",
        net_content: { amount_tenths: 1000, unit: "ml" },
        brand_id: catalog.brandNamed("Natura").id,
        tag_ids: tag ? [tag.id] : [],
        description: "Deo parfum masculino.",
        uncertain: ["net_content"],
      })
      const app = openInventory(PAGE, device, session)
      await app.user.upload(
        await screen.findByLabelText("Escolher fotos da galeria"),
        new File([TINY_PNG], "frasco.png", { type: "image/png" })
      )

      expect(
        await screen.findByLabelText("Peso ou volume (opcional)")
      ).toHaveAccessibleDescription(/Lido da foto, mas pode estar errado/)
      expect(screen.getByLabelText("Nome")).toHaveValue("Essencial Duo")
      expect(screen.getByLabelText("Nome")).toHaveAccessibleDescription(
        /Lido da foto, confira/
      )
      expect(screen.getByLabelText("Descrição (opcional)")).toHaveValue(
        "Deo parfum masculino."
      )
      await fill(app.user, { price: "149,90", cost: "89,90" })
      await app.user.click(screen.getByRole("button", { name: SUBMIT }))

      await findToast("Essencial Duo cadastrado: 2 un. na entrada")
      expect(createdBodies(session)).toEqual([
        expect.objectContaining({
          name: "Essencial Duo",
          description: "Deo parfum masculino.",
          tags: ["Amadeirado"],
          variants: [
            expect.objectContaining({
              label: null,
              net_content: { amount_tenths: 1000, unit: "ml" },
              barcodes: [BARCODE.unknown],
            }),
          ],
        }),
      ])
      expect(session.catalog.requestsTo("uploadPhoto")).toHaveLength(1)
    })
  }
)

/** Turns the product into Rosa (the code read) and Nude (`nudeCode`). */
async function addNude(user: UserEvent, nudeCode?: string) {
  await user.click(
    screen.getByRole("checkbox", { name: /Este produto tem variações/ })
  )
  const [rosa, nude] = within(
    screen.getByRole("list", { name: "Variações" })
  ).getAllByRole("listitem")
  if (!rosa || !nude) throw new Error("expected two variations")
  await user.type(within(rosa).getByLabelText("Nome da variação"), "Rosa")
  await user.type(within(rosa).getByLabelText("Preço de venda"), "49,90")
  await user.type(within(nude).getByLabelText("Nome da variação"), "Nude")
  await user.type(within(nude).getByLabelText("Preço de venda"), "39,90")
  if (nudeCode) await user.type(within(nude).getByLabelText("Código"), nudeCode)
  return { rosa, nude }
}

describe("Produto novo: the whole product form", () => {
  it("saves description, characteristics and net content with the line", async () => {
    readUnknownTwice()
    const session = natalSession()
    const app = openInventory(PAGE, "phone", session)
    await fill(app.user, { name: "Batom Matte", price: "49,90", cost: "24,90" })
    expect(screen.getByLabelText("Código")).toHaveValue(BARCODE.unknown)
    expect(screen.queryByRole("link", { name: /cadastro completo/ })).toBeNull()
    await app.user.type(
      screen.getByLabelText("Descrição (opcional)"),
      "Longa duração."
    )
    await app.user.type(
      screen.getByLabelText("Peso ou volume (opcional)"),
      "3,5"
    )
    await app.user.click(screen.getByRole("button", { name: SUBMIT }))

    await findToast("Batom Matte cadastrado: 2 un. na entrada")
    expect(createdBodies(session)).toEqual([
      expect.objectContaining({
        description: "Longa duração.",
        variants: [
          expect.objectContaining({
            label: null,
            net_content: { amount_tenths: 35, unit: "g" },
          }),
        ],
      }),
    ])
  })

  it("with variations, puts the one of the code read in the entry", async () => {
    readUnknownTwice()
    const session = natalSession()
    const app = openInventory(PAGE, "phone", session)
    await fill(app.user, { name: "Batom Matte" })
    await addNude(app.user)
    expect(
      screen.getByText(/^Vale para Rosa, a variação do código lido\./)
    ).toBeVisible()
    await fill(app.user, { cost: "45,00" })
    // Against Rosa's price (49,90), not Nude's (39,90).
    expect(screen.queryByText(/está abaixo do custo/)).toBeNull()
    await app.user.click(screen.getByRole("button", { name: SUBMIT }))

    await findToast("Batom Matte · Rosa cadastrado: 2 un. na entrada")
    await screen.findByRole("article", { name: "Batom Matte · Rosa" })
    expect(screen.getAllByRole("article")).toHaveLength(1)
    expect(
      session.catalog.productNamed("Batom Matte").variants.map((v) => v.label)
    ).toEqual(["Rosa", "Nude"])
  })

  it("without a code, puts the first variation in the entry", async () => {
    const app = openInventory(
      "/estoque/entrada/produto-novo?nome=Batom",
      "phone",
      natalSession()
    )
    await screen.findByLabelText("Nome")
    await addNude(app.user)
    expect(
      screen.getByText(/^Vale para Rosa, a primeira variação\./)
    ).toBeVisible()
    await fill(app.user, { cost: "24,90" })
    await app.user.click(screen.getByRole("button", { name: SUBMIT }))
    await findToast("Batom · Rosa cadastrado: 1 un. na entrada")
  })

  it("says it on the field when another variation's code is taken", async () => {
    readUnknownTwice()
    const app = openInventory(PAGE, "phone", natalSession())
    await fill(app.user, { name: "Batom Matte" })
    const { nude } = await addNude(app.user, BARCODE.kaiak25)
    await fill(app.user, { cost: "24,90" })
    await app.user.click(screen.getByRole("button", { name: SUBMIT }))

    await waitFor(() =>
      expect(within(nude).getByLabelText("Código")).toBeInvalid()
    )
    expect(screen.queryByText(/Alguém acabou de cadastrar/)).toBeNull()
  })
})

describe("Produto novo: a code that has a product", () => {
  it("adds the line at once when someone registered the code meanwhile", async () => {
    readUnknownTwice()
    const session = natalSession()
    session.catalog.withProduct({
      name: "Kaiak Aventura",
      variants: [{ label: "50 ml", price: 8990, barcodes: [BARCODE.unknown] }],
    })
    const app = openInventory(PAGE, "phone", session)

    expect(
      await findToast(
        "Este código já tem cadastro: Kaiak Aventura · 50 ml. Incluído na entrada."
      )
    ).toBeVisible()
    await screen.findByRole("article", { name: "Kaiak Aventura · 50 ml" })
    expect(app.router.state.location.pathname).toBe("/estoque/entrada")
    expect(lineValues("Kaiak Aventura · 50 ml").quantity).toBe("2")
    expect(createdBodies(session)).toEqual([])
  })

  it("offers “Usar este produto” when another phone registered it first (409)", async () => {
    readUnknownTwice()
    const session = natalSession()
    const app = openInventory(PAGE, "phone", session)
    await fill(app.user, { name: "Batom Matte", price: "49,90", cost: "24,90" })
    session.catalog.withProduct({
      name: "Kaiak Aventura",
      variants: [{ label: "50 ml", price: 8990, barcodes: [BARCODE.unknown] }],
    })
    await app.user.click(screen.getByRole("button", { name: SUBMIT }))

    expect(
      await screen.findByText(
        "Alguém acabou de cadastrar este código: Kaiak Aventura · 50 ml"
      )
    ).toBeVisible()
    expect(screen.queryByText(/já está em outro produto/)).toBeNull()
    await app.user.click(
      screen.getByRole("button", { name: "Usar este produto" })
    )

    await findToast("Kaiak Aventura · 50 ml: 2 un. na entrada")
    await screen.findByRole("article", { name: "Kaiak Aventura · 50 ml" })
    expect(lineValues("Kaiak Aventura · 50 ml")).toEqual({
      quantity: "2",
      cost: "24,90",
      expiry: "",
      lot: "",
    })
    expect(() => session.catalog.productNamed("Batom Matte")).toThrow()
  })
})

describe("Produto novo: a reload", () => {
  it("keeps what she typed (not the photo, and says so)", async () => {
    readUnknownTwice()
    const app = openInventory(PAGE, "phone", natalSession())
    await fill(app.user, { name: "Batom Matte", price: "49,90", cost: "24,90" })
    await app.user.type(screen.getByLabelText("Descrição (opcional)"), "Longa")
    await app.user.upload(
      screen.getByLabelText("Escolher fotos da galeria"),
      new File([TINY_PNG], "batom.png", { type: "image/png" })
    )
    await screen.findByRole("img", { name: "Capa" })

    cleanup()
    openInventory(PAGE, "phone", app.session)
    expect(await screen.findByLabelText("Nome")).toHaveValue("Batom Matte")
    expect(screen.getByLabelText("Preço de venda")).toHaveValue("49,90")
    expect(screen.getByLabelText("Custo por unidade")).toHaveValue("24,90")
    expect(screen.getByLabelText("Descrição (opcional)")).toHaveValue("Longa")
    expect(
      screen.getByText(
        "A foto não fica guardada no aparelho. Fotografe de novo, se quiser."
      )
    ).toBeVisible()
  })

  it("after the product was created never adds the line twice", async () => {
    readUnknownTwice()
    const session = natalSession()
    const app = openInventory(PAGE, "phone", session)
    await fill(app.user, { name: "Batom Matte", price: "49,90", cost: "24,90" })
    await app.user.upload(
      screen.getByLabelText("Escolher fotos da galeria"),
      new File([TINY_PNG], "batom.png", { type: "image/png" })
    )
    await screen.findByRole("img", { name: "Capa" })
    session.catalog.hold("uploadPhoto")
    await app.user.click(screen.getByRole("button", { name: SUBMIT }))
    await screen.findByRole("button", { name: "Enviando foto" })

    // Reloaded while the photo went up: the product exists, the line not yet.
    cleanup()
    openInventory(PAGE, "phone", session)
    await findToast("Batom Matte cadastrado: 2 un. na entrada")
    await screen.findByRole("article", { name: "Batom Matte" })
    expect(lineValues("Batom Matte").cost).toBe("24,90")

    cleanup()
    openInventory("/estoque/entrada", "phone", session)
    await screen.findByRole("article", { name: "Batom Matte" })
    expect(screen.getAllByRole("article")).toHaveLength(1)
    expect(createdBodies(session)).toHaveLength(1)
  })
})

describe("Produto novo without catalog.manage", () => {
  it("isn't offered, and the page says she has no access", async () => {
    readUnknownTwice()
    openInventory(
      "/estoque/entrada",
      "phone",
      natalSession(["stock.manage", "costs.view"])
    )
    const missed = await screen.findByRole("region", {
      name: "Sem cadastro (1)",
    })
    expect(
      within(missed).getByText(/Peça a quem cadastra produtos/)
    ).toBeVisible()
    expect(
      within(missed).queryByRole("link", { name: "Cadastrar produto" })
    ).toBeNull()

    cleanup()
    openInventory(PAGE, "phone", natalSession(["stock.manage"]))
    expect(
      await screen.findByText("Você não tem acesso a esta página.")
    ).toBeVisible()
  })
})
