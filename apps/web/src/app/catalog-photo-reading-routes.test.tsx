import { screen, waitFor, within } from "@testing-library/react"
import type { UserEvent } from "@testing-library/user-event"
import { beforeAll, describe, expect, it } from "vitest"

import {
  catalogSession,
  GTIN,
  openCatalog,
  preloadCatalogRoutes,
} from "@/testing/catalog-fixtures"
import { TINY_PNG } from "@/testing/fake-catalog-product-routes"
import type { Device } from "@/testing/render-app"
import type { PhotoReading } from "@/types/api"

const DEVICES: Device[] = ["phone", "desktop"]
const READ = /Lido da foto, confira\./
const DOUBTFUL = /Lido da foto, mas pode estar errado\. Confira\./

beforeAll(preloadCatalogRoutes)

/** Natura, Perfumes › Masculino and the tag Amadeirado (through a product). */
function readerSession() {
  const session = catalogSession()
  session.catalog
    .withBrand("Natura")
    .withCategory("Perfumes")
    .withCategory("Masculino", "Perfumes")
    .withProduct({
      name: "Kaiak",
      tags: ["Amadeirado"],
      variants: [{ price: 100 }],
    })
  return session
}

type Session = ReturnType<typeof readerSession>

/** The prompt's example bottle, as the API answers it. */
function essencialDuo(session: Session): Partial<PhotoReading> {
  const { catalog } = session
  const tag = catalog.store.tags.find((t) => t.name === "Amadeirado")
  return {
    name: "Essencial Duo",
    net_content: { amount_tenths: 1000, unit: "ml" },
    brand_id: catalog.brandNamed("Natura").id,
    category_id: catalog.categoryNamed("Masculino").id,
    tag_ids: tag ? [tag.id] : [],
    description: "Deo parfum masculino, família olfativa amadeirada.",
    barcode: GTIN.kaiak,
    uncertain: [],
  }
}

async function addPhoto(user: UserEvent) {
  await user.upload(
    await screen.findByLabelText("Escolher fotos da galeria"),
    new File([TINY_PNG], "frasco.png", { type: "image/png" })
  )
}

function expectChosen(device: Device, label: string, option: string) {
  const picker = screen.getByRole("combobox", { name: label })
  if (device === "phone") expect(picker).toHaveDisplayValue(option)
  else expect(picker).toHaveTextContent(option)
}

/** Two variations: the size and the code are in the first, neither is named. */
function expectReadIntoFirstVariation() {
  const cards = within(
    screen.getByRole("list", { name: "Variações" })
  ).getAllByRole("listitem")
  const read = cards.map((card) => {
    const field = (label: string) =>
      within(card).getByLabelText<HTMLInputElement>(label).value
    return [
      field("Nome da variação"),
      field("Peso ou volume (opcional)"),
      field("Código"),
    ]
  })
  expect(read).toEqual([
    ["", "100", GTIN.kaiak],
    ["", "", ""],
  ])
}

describe.each(DEVICES)("reading the photo on %s", (device) => {
  it("fills every empty field, each with a quiet hint, as one product without variations", async () => {
    const session = readerSession()
    session.catalog.photoReader.answer(essencialDuo(session))
    const app = openCatalog("/produtos/novo", device, session)

    await addPhoto(app.user)

    const name = await screen.findByDisplayValue("Essencial Duo")
    expect(name).toHaveAccessibleDescription(READ)
    expectChosen(device, "Marca", "Natura")
    expectChosen(device, "Categoria", "Perfumes › Masculino")
    expect(
      screen.getByRole("combobox", { name: "Marca" })
    ).toHaveAccessibleDescription(READ)
    const chosenTags = screen.getByRole("list", {
      name: "Características escolhidas",
    })
    expect(
      within(chosenTags).getByRole("button", { name: "Remover Amadeirado" })
    ).toBeVisible()
    expect(screen.getByLabelText("Descrição (opcional)")).toHaveValue(
      "Deo parfum masculino, família olfativa amadeirada."
    )
    expect(
      screen.getByRole("checkbox", { name: /Este produto tem variações/ })
    ).not.toBeChecked()
    expect(screen.queryByRole("list", { name: "Variações" })).toBeNull()
    const netContent = screen.getByLabelText("Peso ou volume (opcional)")
    expect(netContent).toHaveValue("100")
    expect(netContent).toHaveAccessibleDescription(READ)
    expect(screen.getByRole("button", { name: "ml" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    expect(screen.getByLabelText("Código")).toHaveValue(GTIN.kaiak)
    expect(screen.getByLabelText("Preço de venda")).toHaveValue("")
    expect(session.catalog.photoReader.photosRead).toHaveLength(1)
  })

  it("saves what was read as a simple product with its net content", async () => {
    const session = readerSession()
    session.catalog.photoReader.answer(essencialDuo(session))
    const app = openCatalog("/produtos/novo", device, session)

    await addPhoto(app.user)
    await screen.findByDisplayValue("Essencial Duo")
    await app.user.type(screen.getByLabelText("Preço de venda"), "149,90")
    await app.user.click(screen.getByRole("button", { name: "Salvar produto" }))

    await screen.findByRole("heading", { name: "Essencial Duo" })
    const saved = session.catalog.productNamed("Essencial Duo")
    expect(
      saved.variants.map((v) => [v.label, v.net_content, v.barcodes])
    ).toEqual([[null, { amount_tenths: 1000, unit: "ml" }, [GTIN.kaiak]]])
  })

  it("keeps what was read in the first variation once she says it has variations", async () => {
    const session = readerSession()
    session.catalog.photoReader.answer(essencialDuo(session))
    const app = openCatalog("/produtos/novo", device, session)
    await addPhoto(app.user)
    await screen.findByDisplayValue("Essencial Duo")

    await app.user.click(
      screen.getByRole("checkbox", { name: /Este produto tem variações/ })
    )

    expectReadIntoFirstVariation()
  })

  it("fills the first variation when she said so before the photo", async () => {
    const session = readerSession()
    session.catalog.photoReader.answer(essencialDuo(session))
    const app = openCatalog("/produtos/novo", device, session)
    await app.user.click(
      await screen.findByRole("checkbox", {
        name: /Este produto tem variações/,
      })
    )

    await addPhoto(app.user)
    await screen.findByDisplayValue("Essencial Duo")

    expectReadIntoFirstVariation()
  })

  it("never overwrites what she typed, before or during the reading", async () => {
    const session = readerSession()
    session.catalog.photoReader.answer(essencialDuo(session))
    const app = openCatalog("/produtos/novo", device, session)
    await app.user.type(await screen.findByLabelText("Nome"), "Meu nome")
    const release = session.catalog.hold("photoReading")

    await addPhoto(app.user)
    const line = await screen.findByText("Lendo a foto…")
    expect(line.closest("output")).toHaveAttribute("aria-live", "polite")
    await app.user.type(
      screen.getByLabelText("Descrição (opcional)"),
      "Minha descrição"
    )
    release()

    await waitFor(() => expect(screen.queryByText("Lendo a foto…")).toBeNull())
    expect(screen.getByLabelText("Nome")).toHaveValue("Meu nome")
    expect(screen.getByLabelText("Nome")).not.toHaveAccessibleDescription(READ)
    expect(screen.getByLabelText("Descrição (opcional)")).toHaveValue(
      "Minha descrição"
    )
    expectChosen(device, "Marca", "Natura")
  })

  it("marks doubtful fields more strongly, and a hint goes away once she edits", async () => {
    const session = readerSession()
    session.catalog.photoReader.answer({
      ...essencialDuo(session),
      uncertain: ["net_content"],
    })
    const app = openCatalog("/produtos/novo", device, session)

    await addPhoto(app.user)

    const netContent = await screen.findByDisplayValue("100")
    expect(netContent).toHaveAccessibleDescription(DOUBTFUL)
    const name = screen.getByLabelText("Nome")
    expect(name).toHaveAccessibleDescription(READ)
    await app.user.type(name, " Masculino")
    expect(name).not.toHaveAccessibleDescription(READ)
    expect(netContent).toHaveAccessibleDescription(DOUBTFUL)
    await app.user.click(screen.getByRole("button", { name: "g" }))
    expect(netContent).not.toHaveAccessibleDescription(DOUBTFUL)
  })

  it("clears the error of a field she had left blank once it's filled", async () => {
    const session = readerSession()
    session.catalog.photoReader.answer(essencialDuo(session))
    const app = openCatalog("/produtos/novo", device, session)
    await app.user.click(await screen.findByLabelText("Nome"))
    await app.user.tab()
    expect(await screen.findByText("Informe o nome do produto.")).toBeVisible()

    await addPhoto(app.user)

    expect(await screen.findByDisplayValue("Essencial Duo")).toBeVisible()
    await waitFor(() =>
      expect(screen.queryByText("Informe o nome do produto.")).toBeNull()
    )
  })

  it("names a brand on the package that she hasn't registered", async () => {
    const session = readerSession()
    session.catalog.photoReader.answer({
      name: "Siàge",
      brand_on_label: "Eudora",
    })
    const app = openCatalog("/produtos/novo", device, session)

    await addPhoto(app.user)

    expect(
      await screen.findByText("Na foto: Eudora (marca não cadastrada)")
    ).toBeVisible()
    expect(
      screen.getByRole("combobox", { name: "Marca" })
    ).toHaveAccessibleDescription("Na foto: Eudora (marca não cadastrada)")
  })

  it("says nothing when reading isn't configured: the feature is just absent", async () => {
    const session = readerSession()
    const app = openCatalog("/produtos/novo", device, session)

    await addPhoto(app.user)
    await screen.findByRole("list", { name: "Fotos" })
    await waitFor(() =>
      expect(session.catalog.requestsTo("photoReading")).toHaveLength(1)
    )

    await waitFor(() => expect(screen.queryByText("Lendo a foto…")).toBeNull())
    expect(screen.queryByText(/Não consegui ler a foto/)).toBeNull()
    expect(screen.queryByRole("alert")).toBeNull()
    expect(document.querySelectorAll("[data-slot=toast-title]")).toHaveLength(0)
    await addPhoto(app.user)
    await waitFor(() => expect(screen.getAllByRole("img")).toHaveLength(2))
    expect(session.catalog.requestsTo("photoReading")).toHaveLength(1)
  })

  it("says in one quiet line that the photo couldn't be read", async () => {
    const session = readerSession()
    session.catalog.failWith("photoReading", { status: 502 })
    const app = openCatalog("/produtos/novo", device, session)

    await addPhoto(app.user)

    expect(
      await screen.findByText("Não consegui ler a foto. Preencha à mão.")
    ).toBeVisible()
    expect(screen.queryByRole("alert")).toBeNull()
    expect(document.querySelectorAll("[data-slot=toast-title]")).toHaveLength(0)
  })

  it("asks her to wait after too many readings this hour", async () => {
    const session = readerSession()
    session.catalog.failWith("photoReading", {
      status: 429,
      detail: "too many attempts, retry in 3600 s",
    })
    const app = openCatalog("/produtos/novo", device, session)

    await addPhoto(app.user)

    expect(
      await screen.findByText(/Muitas fotos lidas nesta hora/)
    ).toBeVisible()
  })
})

describe("editing a product", () => {
  it("never reads the photo: its fields are already filled", async () => {
    const session = readerSession()
    session.catalog.photoReader.answer(essencialDuo(session))
    session.catalog.withProduct({
      id: "p-9",
      name: "Lily",
      variants: [{ price: 100 }],
    })
    const app = openCatalog("/produtos/p-9/editar", "phone", session)

    await addPhoto(app.user)
    await screen.findByRole("list", { name: "Fotos" })

    expect(session.catalog.requestsTo("photoReading")).toHaveLength(0)
  })
})
