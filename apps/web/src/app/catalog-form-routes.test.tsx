import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import type { UserEvent } from "@testing-library/user-event"
import { beforeAll, describe, expect, it } from "vitest"

import {
  catalogSession,
  GTIN,
  openCatalog,
  preloadCatalogRoutes,
  pickOption,
  shownBrl,
} from "@/testing/catalog-fixtures"
import { TINY_PNG } from "@/testing/fake-catalog-product-routes"
import { findToast } from "@/testing/find-toast"
import type { Device } from "@/testing/render-app"

const DEVICES: Device[] = ["phone", "desktop"]

beforeAll(preloadCatalogRoutes)

function withTaxonomy() {
  const session = catalogSession()
  session.catalog
    .withBrand("Natura")
    .withBrand("Avon")
    .withCategory("Perfumes")
    .withCategory("Feminino", "Perfumes")
  return session
}

async function fill(user: UserEvent, field: HTMLElement, text: string) {
  await user.clear(field)
  await user.type(field, text)
}

async function save(user: UserEvent) {
  await user.click(screen.getByRole("button", { name: "Salvar produto" }))
}

function pngFile(name = "kaiak.png"): File {
  return new File([TINY_PNG], name, { type: "image/png" })
}

describe.each(DEVICES)("new simple product on %s", (device) => {
  it("saves name, brand, category, price and barcode, then opens it", async () => {
    const session = withTaxonomy()
    const app = openCatalog("/produtos/novo", device, session)

    await fill(app.user, await screen.findByLabelText("Nome"), "Kaiak Aventura")
    await pickOption(app.user, device, "Marca", "Natura")
    await pickOption(app.user, device, "Categoria", "Perfumes › Feminino")
    const price = screen.getByLabelText("Preço de venda")
    expect(price).toHaveAttribute("inputmode", "decimal")
    await fill(app.user, price, "139,9")
    await app.user.tab()
    expect(price).toHaveValue("139,90")
    const code = screen.getByLabelText("Código")
    expect(code).toHaveAttribute("inputmode", "numeric")
    await fill(app.user, code, GTIN.kaiak)
    await save(app.user)

    expect(await findToast("Produto cadastrado")).toBeVisible()
    expect(
      await screen.findByRole("heading", { name: "Kaiak Aventura" })
    ).toBeVisible()
    expect(session.catalog.requestsTo("createProduct")[0]?.body).toEqual({
      name: "Kaiak Aventura",
      description: null,
      brand_id: session.catalog.brandNamed("Natura").id,
      category_id: session.catalog.categoryNamed("Feminino").id,
      tags: [],
      variants: [
        {
          label: null,
          sale_price_cents: 13990,
          weight_grams: null,
          barcodes: [GTIN.kaiak],
        },
      ],
    })
    // A simple product never speaks of variations.
    expect(screen.queryByText(/varia/i)).toBeNull()
    expect(screen.getByText(shownBrl(13990))).toBeVisible()
  })
})

describe("validation in place", () => {
  it("checks the barcode's check digit and the price as she leaves each field", async () => {
    const app = openCatalog("/produtos/novo")

    const code = await screen.findByLabelText("Código")
    await fill(app.user, code, "7891000315508")
    await app.user.tab()
    expect(code).toHaveAccessibleDescription(
      "Este código de barras não confere. Confira os números na embalagem."
    )
    await fill(app.user, code, "78910")
    await app.user.tab()
    expect(code).toHaveAccessibleDescription(
      "O código de barras tem 8, 12, 13 ou 14 números. Confira se faltou algum."
    )
    const price = screen.getByLabelText("Preço de venda")
    await fill(app.user, price, "39,999")
    await app.user.tab()
    expect(price).toHaveAccessibleDescription(
      "Use no máximo 2 casas depois da vírgula, como 39,90."
    )
  })

  it("asks for a name and a price before sending anything", async () => {
    const session = catalogSession()
    const app = openCatalog("/produtos/novo", "phone", session)

    await screen.findByLabelText("Nome")
    await save(app.user)

    expect(await screen.findByText("Informe o nome do produto.")).toBeVisible()
    expect(screen.getByLabelText("Preço de venda")).toHaveAccessibleDescription(
      "Informe o preço de venda."
    )
    expect(session.catalog.requestsTo("createProduct")).toHaveLength(0)
  })
})

describe.each(DEVICES)("variations on %s", (device) => {
  it("explains variação vs característica and asks a distinct name for each", async () => {
    const session = catalogSession()
    const app = openCatalog("/produtos/novo", device, session)

    await fill(app.user, await screen.findByLabelText("Nome"), "Kaiak")
    const toggle = screen.getByRole("checkbox", {
      name: /Este produto tem variações/,
    })
    expect(toggle).toHaveAccessibleDescription(
      /Amadeirado ou Doce é característica; 50 ml ou 100 ml é variação\./
    )
    await app.user.click(toggle)
    const list = screen.getByRole("list", { name: "Variações" })
    const [first, second] = within(list).getAllByRole("listitem")
    if (!first || !second) throw new Error("expected two variation rows")
    await fill(
      app.user,
      within(first).getByLabelText("Nome da variação"),
      "100 ml"
    )
    await fill(
      app.user,
      within(first).getByLabelText("Preço de venda"),
      "139,90"
    )
    await fill(
      app.user,
      within(second).getByLabelText("Nome da variação"),
      "100 ML"
    )
    await fill(
      app.user,
      within(second).getByLabelText("Preço de venda"),
      "69,90"
    )
    await save(app.user)

    expect(
      await within(second).findByText(
        "Já existe uma variação com este nome. Use outro."
      )
    ).toBeVisible()
    await fill(
      app.user,
      within(second).getByLabelText("Nome da variação"),
      "25 ml"
    )
    await save(app.user)

    expect(await findToast("Produto cadastrado")).toBeVisible()
    const saved = session.catalog.productNamed("Kaiak").variants
    expect(saved.map((v) => [v.label, v.sale_price_cents])).toEqual([
      ["100 ml", 13990],
      ["25 ml", 6990],
    ])
    expect(
      await screen.findByRole("heading", { name: "Variações" })
    ).toBeVisible()
  })

  it("goes back to a simple product only with a single variation left", async () => {
    const app = openCatalog("/produtos/novo", device)

    const toggle = await screen.findByRole("checkbox", {
      name: /Este produto tem variações/,
    })
    await app.user.click(toggle)
    expect(toggle).toHaveAttribute("aria-disabled", "true")
    expect(toggle).toHaveAccessibleDescription(
      /Para voltar a um produto simples, deixe só uma variação\./
    )
    await app.user.click(
      screen.getByRole("button", { name: "Remover Variação 2" })
    )
    await app.user.click(toggle)

    expect(screen.queryByRole("list", { name: "Variações" })).toBeNull()
    expect(screen.getByLabelText("Preço de venda")).toBeVisible()
  })
})

describe("características", () => {
  it("adds new and existing ones as chips and sends their names", async () => {
    const session = catalogSession()
    session.catalog.withProduct({ name: "Ekos", tags: ["Amadeirado"] })
    const app = openCatalog("/produtos/novo", "phone", session)

    await fill(app.user, await screen.findByLabelText("Nome"), "Kaiak")
    const input = screen.getByLabelText("Características (opcional)")
    // The API's limit for tag names (MAX_NAME_CHARS).
    expect(input).toHaveAttribute("maxlength", "60")
    await app.user.type(input, "Cítrico{Enter}")
    await app.user.click(
      await screen.findByRole("button", { name: "Amadeirado" })
    )
    await app.user.type(input, "cítrico{Enter}")
    const chips = screen.getByRole("list", {
      name: "Características escolhidas",
    })
    expect(
      within(chips)
        .getAllByRole("button")
        .map((b) => b.textContent)
    ).toEqual(["Cítrico", "Amadeirado"])
    await app.user.click(
      within(chips).getByRole("button", { name: "Remover Cítrico" })
    )
    await fill(app.user, screen.getByLabelText("Preço de venda"), "10")
    await save(app.user)

    await findToast("Produto cadastrado")
    expect(session.catalog.requestsTo("createProduct")[0]?.body).toMatchObject({
      tags: ["Amadeirado"],
    })
  })
})

describe("duplicate barcode", () => {
  it("names the product that already has the code, at the field", async () => {
    const session = catalogSession()
    session.catalog.withProduct({
      name: "Kaiak Clássico",
      variants: [{ price: 9990, barcodes: [GTIN.kaiak] }],
    })
    const app = openCatalog("/produtos/novo", "phone", session)

    await fill(app.user, await screen.findByLabelText("Nome"), "Kaiak Aventura")
    await fill(app.user, screen.getByLabelText("Preço de venda"), "99,90")
    await fill(app.user, screen.getByLabelText("Código"), GTIN.kaiak)
    await save(app.user)

    const code = screen.getByLabelText("Código")
    await waitFor(() =>
      expect(code).toHaveAccessibleDescription(
        "Este código de barras já está no produto Kaiak Clássico."
      )
    )
    expect(code).toHaveFocus()
  })
})

describe("duplicate barcode in another spelling", () => {
  it("treats the 13-digit EAN form of a saved UPC-A as the same code", async () => {
    const session = catalogSession()
    session.catalog.withProduct({
      name: "Ekos Castanha",
      variants: [{ price: 4990, barcodes: [GTIN.ekos] }],
    })
    const app = openCatalog("/produtos/novo", "phone", session)

    await fill(app.user, await screen.findByLabelText("Nome"), "Ekos Maracujá")
    await fill(app.user, screen.getByLabelText("Preço de venda"), "49,90")
    await fill(app.user, screen.getByLabelText("Código"), `0${GTIN.ekos}`)
    await save(app.user)

    const code = screen.getByLabelText("Código")
    await waitFor(() =>
      expect(code).toHaveAccessibleDescription(
        "Este código de barras já está no produto Ekos Castanha."
      )
    )
  })
})

describe("scanner in the barcode field", () => {
  it("fills the field with the code read and closes, without saving", async () => {
    const app = openCatalog("/produtos/novo", "phone", catalogSession())

    await app.user.click(
      await screen.findByRole("button", { name: "Escanear código de barras" })
    )
    const scanner = await screen.findByRole("dialog", {
      name: "Ler código de barras",
    })
    await app.user.click(
      within(scanner).getByRole("button", { name: "Digitar código" })
    )
    await app.user.type(within(scanner).getByLabelText("Código"), GTIN.kaiak)
    await app.user.click(
      within(scanner).getByRole("button", { name: "Usar código" })
    )

    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Ler código de barras" })
      ).toBeNull()
    )
    expect(screen.getByLabelText("Código")).toHaveValue(GTIN.kaiak)
    expect(app.catalog.requestsTo("createProduct")).toHaveLength(0)
  })

  it("reads product barcodes only, not QR labels", async () => {
    const app = openCatalog("/produtos/novo", "phone", catalogSession())

    await app.user.click(
      await screen.findByRole("button", { name: "Escanear código de barras" })
    )
    const scanner = await screen.findByRole("dialog", {
      name: "Ler código de barras",
    })
    await app.user.click(
      within(scanner).getByRole("button", { name: "Digitar código" })
    )
    await app.user.type(within(scanner).getByLabelText("Código"), "LOTE-42")
    await app.user.click(
      within(scanner).getByRole("button", { name: "Usar código" })
    )

    expect(
      await within(scanner).findByText("Este tipo de código não serve aqui.")
    ).toBeVisible()
    expect(screen.getAllByLabelText("Código")[0]).toHaveValue("")
  })

  it("fills the field of the variation whose button was pressed", async () => {
    const app = openCatalog("/produtos/novo", "phone", catalogSession())
    await app.user.click(
      await screen.findByRole("checkbox", {
        name: /Este produto tem variações/,
      })
    )
    const second = screen.getByRole("region", { name: "Variação 2" })

    await app.user.click(
      within(second).getByRole("button", { name: "Escanear código de barras" })
    )
    const scanner = await screen.findByRole("dialog", {
      name: "Ler código de barras",
    })
    await app.user.click(
      within(scanner).getByRole("button", { name: "Digitar código" })
    )
    await app.user.type(within(scanner).getByLabelText("Código"), GTIN.free)
    await app.user.click(
      within(scanner).getByRole("button", { name: "Usar código" })
    )

    await waitFor(() =>
      expect(within(second).getByLabelText("Código")).toHaveValue(GTIN.free)
    )
    const first = screen.getByRole("region", { name: "Variação 1" })
    expect(within(first).getByLabelText("Código")).toHaveValue("")
  })
})

describe("photos", () => {
  it("uploads picked photos after creating the product, cover first", async () => {
    const session = catalogSession()
    const app = openCatalog("/produtos/novo", "phone", session)

    await fill(app.user, await screen.findByLabelText("Nome"), "Kaiak")
    await fill(app.user, screen.getByLabelText("Preço de venda"), "10")
    await app.user.upload(screen.getByLabelText("Escolher fotos da galeria"), [
      pngFile("a.png"),
      pngFile("b.png"),
    ])
    const tiles = await screen.findByRole("list", { name: "Fotos" })
    expect(
      within(tiles)
        .getAllByRole("img")
        .map((img) => img.getAttribute("alt"))
    ).toEqual(["Capa", "Foto 2"])
    expect(
      screen.getByText("2 de 8. A primeira é a capa. JPEG, PNG ou WebP.")
    ).toBeVisible()
    await save(app.user)

    await findToast("Produto cadastrado")
    const order = session.catalog.requests
      .map((r) => r.route)
      .filter(
        (r) =>
          r !== "brands" &&
          r !== "categories" &&
          r !== "tags" &&
          r !== "products" &&
          r !== "product" &&
          // The repeated-name check runs 300 ms after typing stops: on a
          // loaded machine that timer lands anywhere in this flow (seen
          // after the uploads during a full check, 2026-12-23).
          r !== "productsNamed"
      )
    // The pick is read once, right away (the fake answers 503: not
    // configured); the photos upload only after the product exists.
    expect(order).toEqual([
      "photoReading",
      "createProduct",
      "uploadPhoto",
      "uploadPhoto",
    ])
    expect(session.catalog.productNamed("Kaiak").photos).toHaveLength(2)
  })

  it("offers the camera on phones, with capture, and refuses other file types", async () => {
    const app = openCatalog("/produtos/novo", "phone")

    await app.user.click(
      await screen.findByRole("button", { name: "Tirar foto" })
    )
    const camera = screen.getByLabelText("Tirar foto com a câmera")
    expect(camera).toHaveAttribute("capture", "environment")
    expect(camera).toHaveAttribute("accept", "image/*")
    // The OS picker may ignore `accept` (a files app, "all files" on a
    // desktop): the app checks the type itself.
    fireEvent.change(camera, {
      target: {
        files: [new File(["%PDF"], "nota.pdf", { type: "application/pdf" })],
      },
    })

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "A foto nota.pdf não está em um formato aceito. Use JPEG, PNG ou WebP."
    )
  })

  it("keeps the saved product when a photo fails, and finishes on the next save", async () => {
    const session = catalogSession()
    const app = openCatalog("/produtos/novo", "phone", session)

    await fill(app.user, await screen.findByLabelText("Nome"), "Kaiak")
    await fill(app.user, screen.getByLabelText("Preço de venda"), "10")
    // Says PNG, isn't: the API sniffs the bytes and answers 415.
    await app.user.upload(
      screen.getByLabelText("Escolher fotos da galeria"),
      new File(["not an image"], "falsa.png", { type: "image/png" })
    )
    await save(app.user)

    const alert = await screen.findByText(
      /Produto salvo, mas uma foto não foi enviada/
    )
    expect(alert).toHaveTextContent(
      "Formato de foto não aceito. Use JPEG, PNG ou WebP."
    )
    await app.user.click(screen.getByRole("button", { name: "Ações da capa" }))
    await app.user.click(
      await screen.findByRole("button", { name: "Remover foto" })
    )
    await save(app.user)

    await findToast("Produto cadastrado")
    expect(session.catalog.requestsTo("createProduct")).toHaveLength(1)
    expect(await screen.findByRole("heading", { name: "Kaiak" })).toBeVisible()
  })
})

describe("editing", () => {
  it("turns a simple product into one with variations: label first, then the new one", async () => {
    const session = catalogSession()
    session.catalog.withProduct({
      id: "p-1",
      name: "Kaiak",
      variants: [{ id: "v-1", price: 6990 }],
    })
    const app = openCatalog("/produtos/p-1/editar", "phone", session)

    await app.user.click(
      await screen.findByRole("checkbox", {
        name: /Este produto tem variações/,
      })
    )
    const [first, second] = within(
      screen.getByRole("list", { name: "Variações" })
    ).getAllByRole("listitem")
    if (!first || !second) throw new Error("expected two variation rows")
    expect(within(first).getByLabelText("Preço de venda")).toHaveValue("69,90")
    await fill(
      app.user,
      within(first).getByLabelText("Nome da variação"),
      "25 ml"
    )
    await fill(
      app.user,
      within(second).getByLabelText("Nome da variação"),
      "100 ml"
    )
    await fill(
      app.user,
      within(second).getByLabelText("Preço de venda"),
      "139,90"
    )
    await save(app.user)

    await findToast("Alterações salvas")
    const writes = session.catalog.requests.filter((r) =>
      ["updateVariant", "createVariant"].includes(r.route)
    )
    expect(writes.map((r) => [r.route, r.body])).toEqual([
      ["updateVariant", { label: "25 ml" }],
      [
        "createVariant",
        {
          label: "100 ml",
          sale_price_cents: 13990,
          weight_grams: null,
          barcodes: [],
        },
      ],
    ])
  })

  it("goes back to simple: archives the others before clearing the label", async () => {
    const session = catalogSession()
    session.catalog.withProduct({
      id: "p-1",
      name: "Kaiak",
      variants: [
        { id: "v-25", label: "25 ml", price: 6990 },
        { id: "v-100", label: "100 ml", price: 13990 },
      ],
    })
    const app = openCatalog("/produtos/p-1/editar", "phone", session)

    await app.user.click(
      await screen.findByRole("button", { name: "Remover 100 ml" })
    )
    await app.user.click(
      screen.getByRole("checkbox", { name: /Este produto tem variações/ })
    )
    await save(app.user)

    await findToast("Alterações salvas")
    const writes = session.catalog.requests.filter((r) =>
      ["updateVariant", "archiveVariant"].includes(r.route)
    )
    expect(writes.map((r) => [r.route, r.params.id, r.body])).toEqual([
      ["archiveVariant", "v-100", undefined],
      ["updateVariant", "v-25", { label: null }],
    ])
  })

  it("replacing a simple product's only row reuses its variant (the API refuses an unlabelled one beside another)", async () => {
    const session = catalogSession()
    session.catalog.withProduct({
      id: "p-1",
      name: "Kaiak",
      variants: [{ id: "v-1", price: 6990 }],
    })
    const app = openCatalog("/produtos/p-1/editar", "phone", session)

    await app.user.click(
      await screen.findByRole("checkbox", {
        name: /Este produto tem variações/,
      })
    )
    await app.user.click(
      screen.getByRole("button", { name: "Remover Variação 1" })
    )
    const [row] = within(
      screen.getByRole("list", { name: "Variações" })
    ).getAllByRole("listitem")
    if (!row) throw new Error("expected one variation row")
    await fill(
      app.user,
      within(row).getByLabelText("Nome da variação"),
      "50 ml"
    )
    await fill(app.user, within(row).getByLabelText("Preço de venda"), "89,90")
    await app.user.click(
      screen.getByRole("button", { name: "Adicionar variação" })
    )
    const added = screen.getByRole("region", { name: "Variação 2" })
    await fill(
      app.user,
      within(added).getByLabelText("Nome da variação"),
      "100 ml"
    )
    await fill(
      app.user,
      within(added).getByLabelText("Preço de venda"),
      "139,90"
    )
    await save(app.user)

    await findToast("Alterações salvas")
    const writes = session.catalog.requests.filter((r) =>
      ["updateVariant", "createVariant", "archiveVariant"].includes(r.route)
    )
    expect(writes.map((r) => [r.route, r.params.id])).toEqual([
      ["updateVariant", "v-1"],
      ["createVariant", "p-1"],
    ])
    const labels = session.catalog
      .productNamed("Kaiak")
      .variants.map((v) => v.label)
    expect(labels).toHaveLength(2)
    expect(labels).toEqual(expect.arrayContaining(["50 ml", "100 ml"]))
  })

  it("sends only what changed", async () => {
    const session = catalogSession()
    session.catalog.withProduct({
      id: "p-1",
      name: "Kaiak",
      variants: [{ price: 6990 }],
    })
    const app = openCatalog("/produtos/p-1/editar", "phone", session)

    await fill(app.user, await screen.findByLabelText("Nome"), "Kaiak Aventura")
    await save(app.user)

    await findToast("Alterações salvas")
    expect(
      session.catalog.requestsTo("updateProduct").map((r) => r.body)
    ).toEqual([{ name: "Kaiak Aventura" }])
    expect(session.catalog.requestsTo("updateVariant")).toHaveLength(0)
  })

  it.each(["/produtos/p-1/editar", "/produtos/novo"])(
    "%s isn't open to someone who can only read",
    async (url) => {
      const session = catalogSession([])
      session.catalog.withProduct({ id: "p-1", name: "Kaiak" })
      openCatalog(url, "phone", session)

      expect(
        await screen.findByText("Você não tem acesso a esta página.")
      ).toBeVisible()
      expect(
        screen.queryByRole("button", { name: "Salvar produto" })
      ).toBeNull()
    }
  )
})
