import { screen, within } from "@testing-library/react"
import type { UserEvent } from "@testing-library/user-event"
import { beforeAll, describe, expect, it } from "vitest"

import {
  catalogSession,
  openCatalog,
  preloadCatalogRoutes,
} from "@/testing/catalog-fixtures"
import { findToast } from "@/testing/find-toast"
import type { Device } from "@/testing/render-app"

const DEVICES: Device[] = ["phone", "desktop"]
const FIELD = "Peso ou volume (opcional)"

beforeAll(preloadCatalogRoutes)

function unitButton(name: "g" | "ml"): HTMLElement {
  const units = screen.getByRole("group", { name: "Unidade" })
  return within(units).getByRole("button", { name })
}

async function save(user: UserEvent) {
  await user.click(screen.getByRole("button", { name: "Salvar produto" }))
}

describe.each(DEVICES)("net content of a new product on %s", (device) => {
  it("takes 3,5 in ml and shows it on the product page", async () => {
    const session = catalogSession()
    const app = openCatalog("/produtos/novo", device, session)

    await app.user.type(await screen.findByLabelText("Nome"), "Batom Matte")
    await app.user.type(screen.getByLabelText("Preço de venda"), "49,90")
    const amount = screen.getByLabelText(FIELD)
    expect(amount).toHaveAttribute("inputmode", "decimal")
    expect(amount).toHaveAccessibleDescription(
      "Como vem escrito na embalagem, ex.: 100 ml ou 3,5 g."
    )
    expect(unitButton("g")).toHaveAttribute("aria-pressed", "true")
    expect(unitButton("ml")).toHaveAttribute("aria-pressed", "false")
    await app.user.type(amount, "3,5")
    await app.user.click(unitButton("ml"))
    expect(unitButton("ml")).toHaveAttribute("aria-pressed", "true")
    await save(app.user)

    expect(await findToast("Produto cadastrado")).toBeVisible()
    expect(await screen.findByText("3,5 ml")).toBeVisible()
    const sent = session.catalog.requestsTo("createProduct")[0]?.body
    expect(sent).toMatchObject({
      variants: [{ net_content: { amount_tenths: 35, unit: "ml" } }],
    })
  })

  it("moves a unit typed after the number to the g | ml choice", async () => {
    const app = openCatalog("/produtos/novo", device)

    const amount = await screen.findByLabelText(FIELD)
    await app.user.type(amount, "100 ml")
    expect(amount).toHaveValue("100")
    expect(unitButton("ml")).toHaveAttribute("aria-pressed", "true")
    await app.user.clear(amount)
    await app.user.type(amount, "3,5g")
    expect(amount).toHaveValue("3,5")
    expect(unitButton("g")).toHaveAttribute("aria-pressed", "true")
  })
})

describe("net content in place", () => {
  it("puts the API's range refusal on the variation that holds the amount", async () => {
    const session = catalogSession()
    session.catalog.failWith("createProduct", {
      status: 422,
      detail:
        "net_content amount_tenths must be between 1 and 1000000 (0.1 to 100000 g or ml), got 1000",
    })
    const app = openCatalog("/produtos/novo", "phone", session)

    await app.user.type(await screen.findByLabelText("Nome"), "Kit Natura")
    await app.user.click(
      screen.getByRole("checkbox", { name: /Este produto tem variações/ })
    )
    const list = screen.getByRole("list", { name: "Variações" })
    const rows = within(list).getAllByRole("listitem")
    const values = [
      ["Batom", "39,90", "3,5"],
      ["Perfume", "159,90", "100"],
    ]
    for (const [index, [label, price, amount]] of values.entries()) {
      const row = rows[index]
      if (!row || !label || !price || !amount) throw new Error("missing row")
      await app.user.type(within(row).getByLabelText("Nome da variação"), label)
      await app.user.type(within(row).getByLabelText("Preço de venda"), price)
      await app.user.type(within(row).getByLabelText(FIELD), amount)
    }
    await save(app.user)

    const [batom, perfume] = rows.map((row) =>
      within(row).getByLabelText(FIELD)
    )
    await expect
      .poll(() => perfume)
      .toHaveAccessibleDescription(
        "Informe até uma casa decimal, de 0,1 a 100.000."
      )
    expect(batom).toHaveAccessibleDescription(
      "Como vem escrito na embalagem, ex.: 100 ml ou 3,5 g."
    )
  })

  it("refuses two decimal places as she leaves the field", async () => {
    const session = catalogSession()
    const app = openCatalog("/produtos/novo", "phone", session)

    const amount = await screen.findByLabelText(FIELD)
    await app.user.type(amount, "3,25")
    await app.user.tab()
    expect(amount).toHaveAccessibleDescription(
      "Informe até uma casa decimal, de 0,1 a 100.000."
    )
    await save(app.user)
    expect(session.catalog.requestsTo("createProduct")).toHaveLength(0)
  })
})

/** Kaiak in 100 ml, as the API stores it. */
function stored() {
  const session = catalogSession()
  session.catalog.withProduct({
    id: "p-1",
    name: "Kaiak",
    variants: [
      { price: 13990, netContent: { amount_tenths: 1000, unit: "ml" } },
    ],
  })
  return session
}

describe.each(DEVICES)("editing a stored net content on %s", (device) => {
  it("shows it as typed and saves a change of unit alone", async () => {
    const session = stored()
    const app = openCatalog("/produtos/p-1/editar", device, session)

    expect(await screen.findByLabelText(FIELD)).toHaveValue("100")
    expect(unitButton("ml")).toHaveAttribute("aria-pressed", "true")
    await app.user.click(unitButton("g"))
    await save(app.user)

    await findToast("Alterações salvas")
    expect(
      session.catalog.requestsTo("updateVariant").map((r) => r.body)
    ).toEqual([{ net_content: { amount_tenths: 1000, unit: "g" } }])
    expect(await screen.findByText("100 g")).toBeVisible()
  })

  it("clears it when she empties the field", async () => {
    const session = stored()
    const app = openCatalog("/produtos/p-1/editar", device, session)

    await app.user.clear(await screen.findByLabelText(FIELD))
    await save(app.user)

    await findToast("Alterações salvas")
    expect(
      session.catalog.requestsTo("updateVariant").map((r) => r.body)
    ).toEqual([{ net_content: null }])
  })
})
