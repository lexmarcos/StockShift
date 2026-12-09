import { screen, waitFor, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import { actionNames, chooseAction } from "@/testing/access-fixtures"
import {
  catalogSession,
  openCatalog,
  preloadCatalogRoutes,
  rowNamed,
} from "@/testing/catalog-fixtures"
import { findToast } from "@/testing/find-toast"
import type { Device } from "@/testing/render-app"

const DEVICES: Device[] = ["phone", "desktop"]

beforeAll(preloadCatalogRoutes)

describe("brands", () => {
  it("offers the suggested brands when there are none, naming them", async () => {
    const app = openCatalog("/produtos/marcas")

    expect(await screen.findByText("Nenhuma marca ainda")).toBeVisible()
    expect(screen.getByText(/Avon, Natura, O Boticário e Eudora/)).toBeVisible()
    await app.user.click(
      screen.getByRole("button", { name: "Adicionar marcas sugeridas" })
    )

    expect(await findToast("Marcas adicionadas")).toBeVisible()
    for (const name of ["Avon", "Eudora", "Natura", "O Boticário"])
      expect(
        within(await rowNamed(name)).getByText("Nenhum produto")
      ).toBeVisible()
  })

  it("shows each brand with how many products use it", async () => {
    const session = catalogSession()
    session.catalog
      .withBrand("Natura")
      .withProduct({ name: "Kaiak", brand: "Natura" })
      .withProduct({ name: "Ekos", brand: "Natura" })
    openCatalog("/produtos/marcas", "phone", session)

    expect(
      within(await rowNamed("Natura")).getByText("2 produtos")
    ).toBeVisible()
  })

  it("shows the list without write actions to someone who can only read", async () => {
    const session = catalogSession([])
    session.catalog.withBrand("Natura")
    openCatalog("/produtos/marcas", "phone", session)

    await rowNamed("Natura")
    expect(screen.queryByRole("button", { name: "Nova marca" })).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Ações da marca Natura" })
    ).toBeNull()
  })

  it("hides the suggestion button from someone who can only read", async () => {
    openCatalog("/produtos/marcas", "phone", catalogSession([]))

    expect(await screen.findByText("Nenhuma marca ainda")).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Adicionar marcas sugeridas" })
    ).toBeNull()
  })
})

describe.each(DEVICES)("brand writes on %s", (device) => {
  it("creates a brand and refuses a duplicate name at the field", async () => {
    const session = catalogSession()
    session.catalog.withBrand("Natura")
    const app = openCatalog("/produtos/marcas", device, session)

    await app.user.click(
      await screen.findByRole("button", { name: "Nova marca" })
    )
    const dialog = await screen.findByRole("dialog", { name: "Nova marca" })
    await app.user.type(within(dialog).getByLabelText("Nome"), "natura")
    await app.user.click(
      within(dialog).getByRole("button", { name: "Criar marca" })
    )

    const name = within(dialog).getByLabelText("Nome")
    await waitFor(() =>
      expect(name).toHaveAccessibleDescription(
        "Já existe uma marca com este nome. Escolha outro."
      )
    )
    expect(name).toHaveFocus()
    await app.user.clear(name)
    await app.user.type(name, "Avon")
    await app.user.click(
      within(dialog).getByRole("button", { name: "Criar marca" })
    )

    expect(await findToast("Marca Avon criada")).toBeVisible()
    await rowNamed("Avon")
  })

  it("renames a brand", async () => {
    const session = catalogSession()
    session.catalog.withBrand("Boticario")
    const app = openCatalog("/produtos/marcas", device, session)

    await chooseAction(app.user, device, "Ações da marca Boticario", "Renomear")
    const dialog = await screen.findByRole("dialog", { name: "Renomear marca" })
    const name = within(dialog).getByLabelText("Nome")
    await app.user.clear(name)
    await app.user.type(name, "O Boticário")
    await app.user.click(
      within(dialog).getByRole("button", { name: "Salvar nome" })
    )

    expect(await findToast("Marca renomeada")).toBeVisible()
    await rowNamed("O Boticário")
  })

  it("asks before deleting, focused on Cancelar, and explains a brand in use", async () => {
    const session = catalogSession()
    session.catalog
      .withBrand("Natura")
      .withProduct({ name: "Kaiak", brand: "Natura" })
    const app = openCatalog("/produtos/marcas", device, session)

    await chooseAction(app.user, device, "Ações da marca Natura", "Apagar")
    const dialog = await screen.findByRole("dialog", {
      name: "Apagar a marca Natura?",
    })
    expect(
      within(dialog).getByRole("button", { name: "Cancelar" })
    ).toHaveFocus()
    await app.user.click(
      within(dialog).getByRole("button", { name: "Apagar marca" })
    )

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Esta marca está em produtos. Troque a marca deles antes de apagar."
    )
  })

  it("deletes an unused brand", async () => {
    const session = catalogSession()
    session.catalog.withBrand("Avon").withBrand("Natura")
    const app = openCatalog("/produtos/marcas", device, session)

    await chooseAction(app.user, device, "Ações da marca Avon", "Apagar")
    const dialog = await screen.findByRole("dialog", {
      name: "Apagar a marca Avon?",
    })
    await app.user.click(
      within(dialog).getByRole("button", { name: "Apagar marca" })
    )

    expect(await findToast("Marca Avon apagada")).toBeVisible()
    await waitFor(() =>
      expect(screen.queryByText("Avon", { selector: "p" })).toBeNull()
    )
  })
})

describe.each(DEVICES)("categories on %s", (device) => {
  it("adds the suggested tree, subcategories nested under their category", async () => {
    const app = openCatalog("/produtos/categorias", device)

    await app.user.click(
      await screen.findByRole("button", {
        name: "Adicionar categorias sugeridas",
      })
    )

    const perfumes = await screen.findByRole("list", {
      name: "Subcategorias de Perfumes",
    })
    expect(within(perfumes).getByText("Feminino")).toBeVisible()
    expect(within(perfumes).getByText("Masculino")).toBeVisible()
    await rowNamed("Sabonetes")
  })

  it("offers a subcategory only on a top-level category", async () => {
    const session = catalogSession()
    session.catalog
      .withCategory("Perfumes")
      .withCategory("Feminino", "Perfumes")
    const app = openCatalog("/produtos/categorias", device, session)

    expect(
      await actionNames(app.user, device, "Ações da categoria Perfumes")
    ).toEqual(["Renomear", "Nova subcategoria", "Apagar"])
  })

  it("creates a subcategory under its category", async () => {
    const session = catalogSession()
    session.catalog.withCategory("Perfumes")
    const app = openCatalog("/produtos/categorias", device, session)

    await chooseAction(
      app.user,
      device,
      "Ações da categoria Perfumes",
      "Nova subcategoria"
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Nova subcategoria",
    })
    expect(within(dialog).getByText("Dentro de Perfumes")).toBeVisible()
    await app.user.type(within(dialog).getByLabelText("Nome"), "Unissex")
    await app.user.click(
      within(dialog).getByRole("button", { name: "Criar subcategoria" })
    )

    expect(await findToast("Categoria Unissex criada")).toBeVisible()
    const subs = await screen.findByRole("list", {
      name: "Subcategorias de Perfumes",
    })
    expect(within(subs).getByText("Unissex")).toBeVisible()
    expect(session.catalog.requestsTo("createCategory")[0]?.body).toEqual({
      name: "Unissex",
      parent_id: session.catalog.categoryNamed("Perfumes").id,
    })
  })

  it("explains why a category with subcategories can't be deleted", async () => {
    const session = catalogSession()
    session.catalog
      .withCategory("Perfumes")
      .withCategory("Feminino", "Perfumes")
    const app = openCatalog("/produtos/categorias", device, session)

    await chooseAction(
      app.user,
      device,
      "Ações da categoria Perfumes",
      "Apagar"
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Apagar a categoria Perfumes?",
    })
    await app.user.click(
      within(dialog).getByRole("button", { name: "Apagar categoria" })
    )

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      /Esta categoria tem produtos ou subcategorias\./
    )
  })
})
