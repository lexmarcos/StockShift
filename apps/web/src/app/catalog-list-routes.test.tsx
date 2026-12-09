import { screen, waitFor, within } from "@testing-library/react"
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
import { findToast } from "@/testing/find-toast"
import type { Device } from "@/testing/render-app"

const DEVICES: Device[] = ["phone", "desktop"]

beforeAll(preloadCatalogRoutes)

function seeded() {
  const session = catalogSession()
  session.catalog
    .withBrand("Natura")
    .withBrand("Avon")
    .withCategory("Perfumes")
    .withCategory("Feminino", "Perfumes")
    .withCategory("Sabonetes")
    .withProduct({
      id: "p-kaiak",
      name: "Kaiak Aventura",
      brand: "Natura",
      category: "Perfumes",
      tags: ["Amadeirado"],
      photos: 1,
      variants: [
        { label: "25 ml", price: 6990, barcodes: [GTIN.kaiak] },
        { label: "100 ml", price: 13990 },
      ],
    })
    .withProduct({
      name: "Essencial Feminino",
      brand: "Natura",
      category: "Feminino",
      tags: ["Doce"],
    })
    .withProduct({
      name: "Sabonete de aveia",
      brand: "Avon",
      category: "Sabonetes",
      variants: [{ price: 990 }],
    })
    .withProduct({ name: "Batom antigo", brand: "Avon", archived: true })
  return session
}

async function listedNames(): Promise<string[]> {
  const list = await screen.findByRole("list", { name: "Produtos" })
  return within(list)
    .getAllByRole("link")
    .map((link) => link.querySelector("span span")?.textContent ?? "")
}

describe("product list", () => {
  it("shows each product with cover, brand, category and price in reais", async () => {
    openCatalog("/produtos", "phone", seeded())

    const kaiak = (await screen.findByText("Kaiak Aventura")).closest("a")
    if (!kaiak) throw new Error("Kaiak isn't a link")
    expect(kaiak).toHaveAttribute("href", "/produtos/p-kaiak")
    expect(within(kaiak).getByText("Natura · Perfumes")).toBeVisible()
    expect(
      within(kaiak).getByText(`${shownBrl(6990)} a ${shownBrl(13990)}`)
    ).toBeVisible()
    expect(within(kaiak).getByText("2 variações")).toBeVisible()
    const cover = kaiak.querySelector("img")
    expect(cover).toHaveAttribute(
      "src",
      expect.stringMatching(/^\/api\/catalog\/photos\//)
    )
    expect(cover).toHaveAttribute("width", "56")
    expect(cover).toHaveAttribute("height", "56")
    expect(cover).toHaveAttribute("loading", "lazy")
    expect(await listedNames()).toEqual([
      "Essencial Feminino",
      "Kaiak Aventura",
      "Sabonete de aveia",
    ])
  })

  it("leaves archived products out until asked for, then says Arquivado", async () => {
    openCatalog("/produtos?arquivados=1", "phone", seeded())

    const row = (await screen.findByText("Batom antigo")).closest("a")
    expect(row).toHaveTextContent("Arquivado")
    expect(screen.queryByText("Kaiak Aventura")).toBeNull()
  })

  it("searches by name, variation and barcode as she types", async () => {
    const session = seeded()
    const app = openCatalog("/produtos", "phone", session)
    const box = await screen.findByRole("searchbox", {
      name: "Buscar produtos",
    })

    await app.user.type(box, "100 ml")
    await waitFor(async () =>
      expect(await listedNames()).toEqual(["Kaiak Aventura"])
    )
    await waitFor(() =>
      expect(app.router.state.location.search).toBe("?busca=100+ml")
    )

    await app.user.clear(box)
    await app.user.type(box, GTIN.kaiak)
    await waitFor(async () =>
      expect(await listedNames()).toEqual(["Kaiak Aventura"])
    )
    await app.user.click(screen.getByRole("button", { name: "Limpar busca" }))
    await waitFor(async () => expect(await listedNames()).toHaveLength(3))
  })

  it("ignores accents and finds a barcode in its other spelling", async () => {
    const session = seeded()
    session.catalog.withProduct({
      name: "Água de Banho Ekos",
      variants: [{ price: 4990, barcodes: [GTIN.ekos] }],
    })
    const app = openCatalog("/produtos", "phone", session)
    const box = await screen.findByRole("searchbox", {
      name: "Buscar produtos",
    })

    await app.user.type(box, "agua")
    await waitFor(async () =>
      expect(await listedNames()).toEqual(["Água de Banho Ekos"])
    )
    await app.user.clear(box)
    await app.user.type(box, `0${GTIN.ekos}`)
    await waitFor(async () =>
      expect(await listedNames()).toEqual(["Água de Banho Ekos"])
    )
  })

  it("says nothing matched and offers to clear", async () => {
    const app = openCatalog("/produtos?busca=xyz", "phone", seeded())

    expect(await screen.findByText("Nenhum produto encontrado")).toBeVisible()
    await app.user.click(
      screen.getByRole("button", { name: "Limpar busca e filtros" })
    )
    expect(await listedNames()).toHaveLength(3)
  })

  it("loads 30 at a time with Carregar mais", async () => {
    const session = catalogSession()
    for (let i = 1; i <= 32; i += 1)
      session.catalog.withProduct({
        name: `Produto ${String(i).padStart(2, "0")}`,
      })
    const app = openCatalog("/produtos", "phone", session)

    expect(await listedNames()).toHaveLength(30)
    await app.user.click(screen.getByRole("button", { name: "Carregar mais" }))
    await waitFor(async () => expect(await listedNames()).toHaveLength(32))
    expect(screen.queryByRole("button", { name: "Carregar mais" })).toBeNull()
  })
})

describe.each(DEVICES)("filters on %s", (device) => {
  it("filters by brand and shows the filter as a removable chip", async () => {
    const session = seeded()
    const app = openCatalog("/produtos", device, session)

    await app.user.click(await screen.findByRole("button", { name: "Filtros" }))
    const dialog = await screen.findByRole("dialog", { name: "Filtros" })
    await pickOption(app.user, device, "Marca", "Avon", dialog)
    await app.user.click(
      within(dialog).getByRole("button", { name: "Ver produtos" })
    )

    await waitFor(async () =>
      expect(await listedNames()).toEqual(["Sabonete de aveia"])
    )
    expect(screen.getByRole("button", { name: "Filtros (1)" })).toBeVisible()
    await app.user.click(
      screen.getByRole("button", { name: "Remover filtro Avon" })
    )
    await waitFor(async () => expect(await listedNames()).toHaveLength(3))
  })

  it("includes subcategories when filtering by a category", async () => {
    const session = seeded()
    const app = openCatalog("/produtos", device, session)

    await app.user.click(await screen.findByRole("button", { name: "Filtros" }))
    const dialog = await screen.findByRole("dialog", { name: "Filtros" })
    await pickOption(app.user, device, "Categoria", "Perfumes", dialog)
    await app.user.click(
      within(dialog).getByRole("button", { name: "Ver produtos" })
    )

    await waitFor(async () =>
      expect(await listedNames()).toEqual([
        "Essencial Feminino",
        "Kaiak Aventura",
      ])
    )
  })

  it("filters by característica", async () => {
    const app = openCatalog("/produtos", device, seeded())

    await app.user.click(await screen.findByRole("button", { name: "Filtros" }))
    const dialog = await screen.findByRole("dialog", { name: "Filtros" })
    await pickOption(app.user, device, "Característica", "Doce", dialog)
    await app.user.click(
      within(dialog).getByRole("button", { name: "Ver produtos" })
    )

    await waitFor(async () =>
      expect(await listedNames()).toEqual(["Essencial Feminino"])
    )
    expect(app.router.state.location.search).toBe("?caracteristica=Doce")
  })
})

describe("empty catalog", () => {
  it("invites the first product and the suggested brands and categories", async () => {
    const app = openCatalog("/produtos")

    expect(await screen.findByText("Nenhum produto ainda")).toBeVisible()
    expect(
      screen.getByRole("link", { name: "Cadastrar produto" })
    ).toHaveAttribute("href", "/produtos/novo")
    await app.user.click(
      await screen.findByRole("button", { name: "Adicionar marcas sugeridas" })
    )
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Adicionar marcas sugeridas" })
      ).toBeNull()
    )
    expect(app.catalog.store.brands.map((b) => b.name)).toContain("O Boticário")
    expect(
      screen.getByRole("button", { name: "Adicionar categorias sugeridas" })
    ).toBeVisible()
  })

  it("offers nothing to write to someone who can only read", async () => {
    openCatalog("/produtos", "phone", catalogSession([]))

    expect(await screen.findByText("Nenhum produto ainda")).toBeVisible()
    expect(screen.queryByRole("link", { name: "Cadastrar produto" })).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Adicionar marcas sugeridas" })
    ).toBeNull()
  })
})

/** Opens the list's scanner and "types" `code` in it (jsdom has no camera). */
async function scan(user: UserEvent, code: string) {
  await user.click(
    await screen.findByRole("button", { name: "Escanear código de barras" })
  )
  const scanner = await screen.findByRole("dialog", {
    name: "Buscar pelo código de barras",
  })
  await user.click(
    within(scanner).getByRole("button", { name: "Digitar código" })
  )
  await user.type(within(scanner).getByLabelText("Código"), code)
  await user.click(within(scanner).getByRole("button", { name: "Usar código" }))
}

describe("scanning a barcode on the list", () => {
  it("opens the product that has the code, in any spelling", async () => {
    const session = seeded()
    session.catalog.withProduct({
      id: "p-ekos",
      name: "Água de Banho Ekos",
      variants: [{ price: 4990, barcodes: [GTIN.ekos] }],
    })
    const app = openCatalog("/produtos", "phone", session)

    await scan(app.user, `0${GTIN.ekos}`)

    expect(
      await screen.findByRole("heading", { name: "Água de Banho Ekos" })
    ).toBeVisible()
    expect(app.router.state.location.pathname).toBe("/produtos/p-ekos")
    expect(session.catalog.requestsTo("barcode").map((r) => r.params)).toEqual([
      { code: GTIN.ekos },
    ])
  })

  it("offers to register an unknown code, with the code filled in", async () => {
    const app = openCatalog("/produtos", "phone", seeded())

    await scan(app.user, GTIN.free)

    expect(
      await findToast(`Nenhum produto com o código ${GTIN.free}`)
    ).toBeVisible()
    // The toast's action (the page's own "Cadastrar produto" is a link).
    await app.user.click(
      screen.getByRole("button", { name: "Cadastrar produto" })
    )
    expect(
      await screen.findByRole("heading", { name: "Novo produto" })
    ).toBeVisible()
    expect(screen.getByLabelText("Código")).toHaveValue(GTIN.free)
  })

  it("only says the code is unknown to someone who can only read", async () => {
    const app = openCatalog("/produtos", "phone", catalogSession([]))

    await scan(app.user, GTIN.free)

    expect(
      await findToast(`Nenhum produto com o código ${GTIN.free}`)
    ).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Cadastrar produto" })
    ).toBeNull()
  })
})
