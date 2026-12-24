import { screen, waitFor, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import { actionNames, chooseAction } from "@/testing/access-fixtures"
import {
  catalogSession,
  GTIN,
  openCatalog,
  preloadCatalogRoutes,
  shownBrl,
} from "@/testing/catalog-fixtures"
import { findToast } from "@/testing/find-toast"
import type { Device } from "@/testing/render-app"

const DEVICES: Device[] = ["phone", "desktop"]

beforeAll(preloadCatalogRoutes)

function kaiakSession(permissions?: string[]) {
  const session = catalogSession(permissions)
  session.catalog
    .withBrand("Natura")
    .withCategory("Perfumes")
    .withCategory("Masculino", "Perfumes")
    .withProduct({
      id: "p-kaiak",
      name: "Kaiak Aventura",
      brand: "Natura",
      category: "Masculino",
      tags: ["Amadeirado", "Cítrico"],
      description: "Desodorante colônia.",
      photos: 2,
      variants: [
        {
          id: "v-25",
          label: "25 ml",
          price: 6990,
          netContent: { amount_tenths: 1000, unit: "ml" },
          barcodes: [GTIN.kaiak],
        },
        { id: "v-100", label: "100 ml", price: 13990 },
      ],
    })
    .withProduct({
      id: "p-sab",
      name: "Sabonete de aveia",
      variants: [{ id: "v-sab", price: 990, barcodes: [GTIN.ekos] }],
    })
  return session
}

describe("product page", () => {
  it("shows photos, facts and each variation as a label with its price", async () => {
    openCatalog("/produtos/p-kaiak", "phone", kaiakSession())

    expect(
      await screen.findByRole("heading", { name: "Kaiak Aventura" })
    ).toBeVisible()
    const photos = screen.getByRole("list", { name: "Fotos" })
    const [cover] = within(photos).getAllByRole("img")
    expect(cover).toHaveAttribute("alt", "Kaiak Aventura")
    expect(cover).toHaveAttribute("width", "1")
    expect(cover).toHaveAttribute("height", "1")
    expect(screen.getByText("Perfumes › Masculino")).toBeVisible()
    expect(screen.getByText("Amadeirado, Cítrico")).toBeVisible()
    const small = screen.getByRole("article", { name: "25 ml" })
    expect(within(small).getByText(shownBrl(6990))).toBeVisible()
    expect(within(small).getByText("100 ml")).toBeVisible()
    expect(within(small).getByText(GTIN.kaiak)).toBeVisible()
    expect(
      within(screen.getByRole("article", { name: "100 ml" })).getByText(
        "Sem código de barras"
      )
    ).toBeVisible()
  })

  it("shows a simple product's price with no variation vocabulary", async () => {
    openCatalog("/produtos/p-sab", "phone", kaiakSession())

    const price = await screen.findByRole("article", { name: "Preço de venda" })
    expect(within(price).getByText(shownBrl(990))).toBeVisible()
    expect(screen.queryByText(/varia/i)).toBeNull()
  })

  it("says when a product doesn't exist", async () => {
    openCatalog("/produtos/nao-existe", "phone", kaiakSession())

    expect(
      await screen.findByRole("heading", { name: "Produto não encontrado" })
    ).toBeVisible()
  })

  it("offers no edit or archive to someone who can only read", async () => {
    const app = openCatalog("/produtos/p-kaiak", "desktop", kaiakSession([]))

    await screen.findByRole("heading", { name: "Kaiak Aventura" })
    expect(screen.queryByRole("link", { name: "Editar produto" })).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Arquivar produto" })
    ).toBeNull()
    expect(await actionNames(app.user, "desktop", "Ações de 25 ml")).toEqual([
      "Histórico de preço",
    ])
  })
})

describe.each(DEVICES)("price history on %s", (device) => {
  it("lists every price, newest first, with who changed it", async () => {
    const session = kaiakSession()
    const app = openCatalog("/produtos/p-sab/editar", device, session)

    const price = await screen.findByLabelText("Preço de venda")
    await app.user.clear(price)
    await app.user.type(price, "12,50")
    await app.user.click(screen.getByRole("button", { name: "Salvar produto" }))
    await findToast("Alterações salvas")
    await app.user.click(
      await screen.findByRole("button", { name: "Histórico de preço" })
    )

    const dialog = await screen.findByRole("dialog", {
      name: "Histórico de preço",
    })
    const rows = within(dialog).getAllByRole("listitem")
    expect(rows.map((row) => row.textContent?.replace(/\s/g, " "))).toEqual([
      expect.stringContaining(shownBrl(1250)),
      expect.stringContaining(shownBrl(990)),
    ])
    expect(rows[0]).toHaveTextContent("atual")
    expect(rows[0]).toHaveTextContent("por Ana Souza")
  })
})

describe.each(DEVICES)("archiving on %s", (device) => {
  it("archives a variation without asking and undoes it from the toast", async () => {
    const session = kaiakSession()
    const app = openCatalog("/produtos/p-kaiak", device, session)

    await chooseAction(app.user, device, "Ações de 100 ml", "Arquivar variação")
    expect(await findToast("Variação 100 ml arquivada")).toBeVisible()
    const archived = await screen.findByRole("list", {
      name: "Variações arquivadas",
    })
    expect(within(archived).getByText("Arquivada")).toBeVisible()

    await app.user.click(screen.getByRole("button", { name: "Desfazer" }))
    expect(await findToast("Variação 100 ml reativada")).toBeVisible()
    await waitFor(() =>
      expect(
        screen.queryByRole("list", { name: "Variações arquivadas" })
      ).toBeNull()
    )
  })

  it("doesn't offer archiving the last active variation", async () => {
    const session = kaiakSession()
    session.catalog.productNamed("Kaiak Aventura").variants[1].archived = true
    const app = openCatalog("/produtos/p-kaiak", device, session)

    expect(await actionNames(app.user, device, "Ações de 25 ml")).toEqual([
      "Histórico de preço",
    ])
  })

  it("explains the last-variation rule when the page was out of date", async () => {
    const session = kaiakSession()
    const app = openCatalog("/produtos/p-kaiak", device, session)
    await screen.findByRole("article", { name: "100 ml" })
    // Someone else archived 25 ml meanwhile.
    session.catalog.productNamed("Kaiak Aventura").variants[0].archived = true

    await chooseAction(app.user, device, "Ações de 100 ml", "Arquivar variação")

    expect(
      await findToast(
        "Esta é a última variação ativa do produto. Para tirá-lo da lista, arquive o produto."
      )
    ).toBeVisible()
  })

  it("explains why a variation can't come back while its label is in use", async () => {
    const session = kaiakSession()
    const app = openCatalog("/produtos/p-kaiak", device, session)
    await chooseAction(app.user, device, "Ações de 100 ml", "Arquivar variação")
    await findToast("Variação 100 ml arquivada")
    // Meanwhile 25 ml was renamed to 100 ml.
    session.catalog.productNamed("Kaiak Aventura").variants[0].label = "100 ML"

    await chooseAction(app.user, device, "Ações de 100 ml", "Reativar variação")

    expect(
      await findToast(
        "Já existe uma variação ativa com este nome. Mude o nome de uma delas antes de reativar."
      )
    ).toBeVisible()
  })

  it("archives the product and offers Desfazer", async () => {
    const session = kaiakSession()
    const app = openCatalog("/produtos/p-kaiak", device, session)

    await app.user.click(
      await screen.findByRole("button", { name: "Arquivar produto" })
    )

    expect(await findToast("Produto arquivado")).toBeVisible()
    expect(
      await screen.findByRole("button", { name: "Reativar produto" })
    ).toBeVisible()
    expect(session.catalog.productNamed("Kaiak Aventura").archived).toBe(true)
    await app.user.click(screen.getByRole("button", { name: "Desfazer" }))
    expect(await findToast("Produto reativado")).toBeVisible()
    expect(session.catalog.productNamed("Kaiak Aventura").archived).toBe(false)
  })
})
