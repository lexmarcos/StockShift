import { screen, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import { pickOption } from "@/testing/catalog-fixtures"
import { FakeCompanySettingsApi } from "@/testing/fake-company-settings-api"
import { findToast } from "@/testing/find-toast"
import {
  dayFromToday,
  inventorySession,
  openInventory,
  preloadInventoryRoutes,
} from "@/testing/inventory-fixtures"
import { preloadLabelChunks } from "@/testing/preload-label-chunks"
import type { Device } from "@/testing/render-app"

// Conta › Configurações: whoever holds settings.manage chooses how many
// units go on one label of the label printer's roll, and every print
// overlay of the company follows the saved choice.

beforeAll(async () => {
  await Promise.all([
    preloadInventoryRoutes(),
    preloadLabelChunks(),
    import("@/app/routes/account/account"),
    import("@/app/routes/account/settings"),
  ])
})

const ADMIN = [
  "stock.manage",
  "stores.manage",
  "catalog.manage",
  "costs.view",
  "settings.manage",
]
const ONE = "1 etiqueta por unidade (padrão)"
const TWO = "2 por etiqueta (cortar ao meio)"
const NIIMBOT = "Etiquetadora Niimbot D110 · rolo 12 × 40 mm"
const PRINTING = "Imprimir etiquetas"

function adminSession() {
  return inventorySession({ permissions: ADMIN, stores: ["Natal"] })
}

/** A seller who works in Natal, with a Kaiak there; she can't change settings. */
function sellerWithUnit() {
  const session = inventorySession({
    permissions: ["sales.create"],
    owner: false,
    memberOf: ["Natal"],
    stores: ["Natal"],
  })
  session.inventory.withStock({
    store: "Natal",
    variantId: "v-kaiak-25",
    quantity: 1,
    expiresOn: dayFromToday(200),
  })
  const [code = ""] = session.inventory.unitCodes("Natal")
  return { session, code }
}

async function openRoll(
  user: Parameters<typeof pickOption>[0],
  device: Device,
  dialog: HTMLElement
) {
  await pickOption(user, device, "Folha de etiquetas", NIIMBOT, dialog)
  return within(dialog).findByRole("img", { name: /no rolo/ })
}

describe.each<Device>(["phone", "desktop"])(
  "company settings (%s)",
  (device) => {
    it("lets an administrator choose 2 per label from Conta and save it", async () => {
      const session = adminSession()
      const settings = new FakeCompanySettingsApi(session.auth)
      const app = openInventory("/conta", device, session, { settings })

      await app.user.click(
        await screen.findByRole("link", { name: /Configurações/ })
      )

      expect(await screen.findByRole("radio", { name: ONE })).toBeChecked()
      expect(
        screen.getByRole("heading", { name: "Configurações" })
      ).toBeVisible()
      const save = screen.getByRole("button", { name: "Salvar configurações" })
      expect(save).toBeDisabled()
      await app.user.click(screen.getByRole("radio", { name: TWO }))
      expect(save).toBeEnabled()
      await app.user.click(save)

      expect(await findToast("Configurações salvas")).toBeVisible()
      expect(settings.changes).toEqual([{ units_per_roll_label: 2 }])
      expect(settings.units()).toBe(2)
      expect(screen.getByRole("radio", { name: TWO })).toBeChecked()
      expect(
        screen.getByRole("button", { name: "Salvar configurações" })
      ).toBeDisabled()
    })

    it("shows each format's label", async () => {
      const session = adminSession()
      openInventory("/conta/configuracoes", device, session)

      expect(
        await screen.findByRole("img", {
          name: /duas unidades numa etiqueta, com a linha de corte/,
        })
      ).toBeVisible()
      expect(
        screen.getByRole("img", { name: /uma unidade por etiqueta/ })
      ).toBeVisible()
    })

    it("opens on what the company chose before", async () => {
      const session = adminSession()
      const settings = new FakeCompanySettingsApi(
        session.auth
      ).withUnitsPerRollLabel(2)
      openInventory("/conta/configuracoes", device, session, { settings })

      expect(await screen.findByRole("radio", { name: TWO })).toBeChecked()
    })

    it("says in place why a save was refused", async () => {
      const session = adminSession()
      const settings = new FakeCompanySettingsApi(session.auth).failWith(
        "change",
        { status: 403, detail: "missing permission: settings.manage" }
      )
      const app = openInventory("/conta/configuracoes", device, session, {
        settings,
      })

      await app.user.click(await screen.findByRole("radio", { name: TWO }))
      await app.user.click(
        screen.getByRole("button", { name: "Salvar configurações" })
      )

      expect(
        await screen.findByText(
          /Você não pode mais alterar as configurações da empresa/
        )
      ).toBeVisible()
      expect(settings.units()).toBe(1)
    })

    it("is neither listed nor open to someone without settings.manage", async () => {
      const session = inventorySession({ stores: ["Natal"] })
      const app = openInventory("/conta", device, session)

      expect(
        await screen.findByRole("link", { name: /Usuários|Lojas/ })
      ).toBeVisible()
      expect(screen.queryByRole("link", { name: /Configurações/ })).toBeNull()
      await app.router.navigate("/conta/configuracoes")

      expect(
        await screen.findByText("Você não tem acesso a esta página.")
      ).toBeVisible()
    })

    it("makes a seller's unit label print 2 per label, without offering to change it", async () => {
      const { session, code } = sellerWithUnit()
      const settings = new FakeCompanySettingsApi(
        session.auth
      ).withUnitsPerRollLabel(2)
      const app = openInventory(`/estoque/unidades/${code}`, device, session, {
        settings,
      })

      await app.user.click(
        await screen.findByRole("button", { name: "Imprimir etiqueta" })
      )
      const dialog = await screen.findByRole("dialog", { name: PRINTING })
      const preview = await openRoll(app.user, device, dialog)

      expect(preview).toHaveAccessibleName(
        "Prévia da primeira etiqueta: 1 etiqueta no rolo (1 unidade, 2 por etiqueta)"
      )
      expect(
        within(dialog).getByText("2 por etiqueta · cortar ao meio.")
      ).toBeVisible()
      expect(within(dialog).queryByText(/Conta › Configurações/)).toBeNull()
    })

    it("follows a choice saved on this device into the entry's overlay", async () => {
      const session = adminSession()
      session.inventory.withStock({
        store: "Natal",
        variantId: "v-kaiak-25",
        quantity: 3,
        expiresOn: dayFromToday(200),
      })
      const entryId = session.inventory.store.entries[0]?.id ?? ""
      const app = openInventory(`/estoque/entradas/${entryId}`, device, session)
      expect(
        await screen.findByRole("button", { name: PRINTING })
      ).toBeVisible()

      await app.router.navigate("/conta/configuracoes")
      await app.user.click(await screen.findByRole("radio", { name: TWO }))
      await app.user.click(
        screen.getByRole("button", { name: "Salvar configurações" })
      )
      await findToast("Configurações salvas")
      await app.router.navigate(`/estoque/entradas/${entryId}`)
      await app.user.click(
        await screen.findByRole("button", { name: PRINTING })
      )
      const dialog = await screen.findByRole("dialog", { name: PRINTING })
      const preview = await openRoll(app.user, device, dialog)

      expect(preview).toHaveAccessibleName(
        "Prévia da primeira etiqueta: 2 etiquetas no rolo (3 unidades, 2 por etiqueta)"
      )
      expect(
        within(dialog).getByText(
          "2 por etiqueta · cortar ao meio. Alterar em Conta › Configurações."
        )
      ).toBeVisible()
    })
  }
)
