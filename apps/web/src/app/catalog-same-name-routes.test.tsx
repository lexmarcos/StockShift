// The product form says when another product already has the name: a
// notice with links, never a refusal (two brands may share a name).
import { screen, waitFor } from "@testing-library/react"
import type { UserEvent } from "@testing-library/user-event"
import { beforeAll, describe, expect, it } from "vitest"

import {
  catalogSession,
  openCatalog,
  preloadCatalogRoutes,
} from "@/testing/catalog-fixtures"
import { TINY_PNG } from "@/testing/fake-catalog-product-routes"

const NOTICE = "Você já tem um produto com este nome:"

beforeAll(preloadCatalogRoutes)

function sessionWithKaiak() {
  const session = catalogSession()
  session.catalog.withBrand("Natura").withProduct({
    id: "kaiak",
    name: "Kaiak Aventura",
    brand: "Natura",
    variants: [{ price: 13990 }],
  })
  return session
}

async function typeName(user: UserEvent, text: string): Promise<HTMLElement> {
  const name = await screen.findByLabelText("Nome")
  await user.clear(name)
  await user.type(name, text)
  return name
}

describe("a name another product already has", () => {
  it("is pointed out under the field, ignoring case and accents, with a link", async () => {
    const app = openCatalog("/produtos/novo", "phone", sessionWithKaiak())

    const name = await typeName(app.user, "káiak aventura ")

    expect(await screen.findByText(NOTICE)).toBeVisible()
    expect(
      screen.getByRole("link", { name: "Kaiak Aventura · Natura" })
    ).toHaveAttribute("href", "/produtos/kaiak")
    expect(name).toHaveAccessibleDescription(
      `${NOTICE} Kaiak Aventura · Natura`
    )
    expect(name).not.toBeInvalid()
  })

  it("goes away as soon as the name changes", async () => {
    const app = openCatalog("/produtos/novo", "phone", sessionWithKaiak())
    const name = await typeName(app.user, "Kaiak Aventura")
    await screen.findByText(NOTICE)

    await app.user.type(name, " K")

    expect(screen.queryByText(NOTICE)).toBeNull()
  })

  it("doesn't stop her from saving", async () => {
    const session = sessionWithKaiak()
    const app = openCatalog("/produtos/novo", "phone", session)
    await typeName(app.user, "Kaiak Aventura")
    await screen.findByText(NOTICE)

    await app.user.type(screen.getByLabelText("Preço de venda"), "10")
    await app.user.click(screen.getByRole("button", { name: "Salvar produto" }))

    await screen.findByRole("heading", { name: "Kaiak Aventura" })
    expect(session.catalog.requestsTo("createProduct")).toHaveLength(1)
  })

  it("names archived products too, and at most three", async () => {
    const session = sessionWithKaiak()
    for (const id of ["a", "b", "c"])
      session.catalog.withProduct({
        id,
        name: "Kaiak Aventura",
        archived: true,
        variants: [{ price: 100 }],
      })
    const app = openCatalog("/produtos/novo", "desktop", session)

    await typeName(app.user, "Kaiak Aventura")

    await screen.findByText(NOTICE)
    const links = screen.getAllByRole("link", { name: /^Kaiak Aventura/ })
    expect(links.map((link) => link.textContent)).toEqual([
      "Kaiak Aventura · Natura",
      "Kaiak Aventura (arquivado)",
      "Kaiak Aventura (arquivado)",
    ])
  })

  it("is pointed out beside the photo's hint when the photo filled it", async () => {
    const session = sessionWithKaiak()
    session.catalog.photoReader.answer({ name: "Kaiak Aventura" })
    const app = openCatalog("/produtos/novo", "phone", session)
    const input = await screen.findByLabelText("Escolher fotos da galeria")

    await app.user.upload(
      input,
      new File([TINY_PNG], "kaiak.png", { type: "image/png" })
    )

    await screen.findByText(NOTICE)
    expect(screen.getByLabelText("Nome")).toHaveAccessibleDescription(
      `Lido da foto, confira. ${NOTICE} Kaiak Aventura · Natura`
    )
  })

  it("says nothing when the check fails", async () => {
    const session = sessionWithKaiak()
    session.catalog.failWith("productsNamed", { status: 422 })
    const app = openCatalog("/produtos/novo", "phone", session)

    await typeName(app.user, "Kaiak Aventura")

    await waitFor(() =>
      expect(session.catalog.requestsTo("productsNamed")).not.toHaveLength(0)
    )
    expect(screen.queryByText(NOTICE)).toBeNull()
    expect(screen.queryByRole("alert")).toBeNull()
  })
})

describe("the product's own name", () => {
  it("isn't checked on an edit until it changes, and never against itself", async () => {
    const session = sessionWithKaiak()
    session.catalog.withProduct({
      id: "other",
      name: "Essencial",
      variants: [{ price: 100 }],
    })
    const app = openCatalog("/produtos/kaiak/editar", "phone", session)
    await screen.findByLabelText("Nome")
    expect(session.catalog.requestsTo("productsNamed")).toHaveLength(0)

    const name = await typeName(app.user, "KAIAK AVENTURA")
    await waitFor(() =>
      expect(session.catalog.requestsTo("productsNamed")).toHaveLength(1)
    )
    expect(screen.queryByText(NOTICE)).toBeNull()

    await app.user.clear(name)
    await app.user.type(name, "Essencial")
    expect(await screen.findByText(NOTICE)).toBeVisible()
  })
})
