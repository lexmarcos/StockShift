import { screen, waitFor, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import { TINY_PNG } from "@/testing/fake-catalog-product-routes"
import { FakeCompanySettingsApi } from "@/testing/fake-company-settings-api"
import { findToast } from "@/testing/find-toast"
import {
  inventorySession,
  openInventory,
  preloadInventoryRoutes,
} from "@/testing/inventory-fixtures"
import type { Device } from "@/testing/render-app"

// Conta › Configurações › "Logo da empresa": a JPG or PNG up to 2 MB, saved
// as soon as it is picked. What receipts do with it: `sales-receipt-routes`.

beforeAll(async () => {
  await Promise.all([
    preloadInventoryRoutes(),
    import("@/app/routes/account/settings"),
  ])
})

const SETTINGS = "/conta/configuracoes"

function open(
  device: Device,
  prepare: (settings: FakeCompanySettingsApi) => void = () => undefined
) {
  const session = inventorySession({
    permissions: ["settings.manage"],
    stores: ["Natal"],
  })
  const settings = new FakeCompanySettingsApi(session.auth)
  prepare(settings)
  const app = openInventory(SETTINGS, device, session, { settings })
  return { ...app, settings }
}

function picture(name = "logo.png", type = "image/png", size = 0): File {
  const bytes = new Uint8Array(Math.max(TINY_PNG.length, size))
  bytes.set(TINY_PNG)
  return new File([bytes], name, { type })
}

const section = () => screen.findByRole("region", { name: "Logo da empresa" })
const picker = () => screen.findByLabelText("Escolher a imagem da logo")

describe.each<Device>(["phone", "desktop"])("company logo (%s)", (device) => {
  it("is sent as soon as it is picked, and shown", async () => {
    const { user, settings } = open(device)
    const place = await section()
    expect(within(place).queryByRole("img")).toBeNull()
    expect(
      within(place).queryByRole("button", { name: "Remover logo" })
    ).toBeNull()
    expect(
      within(place).getByRole("button", { name: "Enviar logo" })
    ).toBeEnabled()

    await user.upload(await picker(), picture())

    expect(await findToast("Logo salva")).toBeVisible()
    expect(settings.logo?.id).toBe("logo-1")
    expect(
      within(place).getByRole("img", { name: "Logo da empresa" })
    ).toHaveAttribute("src", "/api/company/logo/logo-1")
    expect(
      within(place).getByRole("button", { name: "Trocar logo" })
    ).toBeEnabled()
  })

  it("is replaced by another, under another address", async () => {
    const { user } = open(device, (settings) => settings.withLogo())
    const place = await section()

    await user.upload(await picker(), picture("nova.jpg", "image/jpeg"))

    await findToast("Logo salva")
    expect(within(place).getByRole("img")).toHaveAttribute(
      "src",
      "/api/company/logo/logo-2"
    )
  })

  it("keeps the label format she is choosing while the logo is sent", async () => {
    const { user, settings } = open(device)
    const two = await screen.findByRole("radio", {
      name: "2 por etiqueta (cortar ao meio)",
    })
    await user.click(two)

    await user.upload(await picker(), picture())

    await findToast("Logo salva")
    expect(two).toBeChecked()
    expect(settings.units()).toBe(1)
    expect(
      screen.getByRole("button", { name: "Salvar configurações" })
    ).toBeEnabled()
  })

  it("asks before removing it", async () => {
    const { user, settings } = open(device, (s) => s.withLogo())
    const place = await section()

    await user.click(
      within(place).getByRole("button", { name: "Remover logo" })
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Remover a logo?",
    })
    expect(settings.logo).not.toBeNull()
    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: "Cancelar" })
      ).toHaveFocus()
    )
    await user.click(
      within(dialog).getByRole("button", { name: "Remover logo" })
    )

    expect(await findToast("Logo removida")).toBeVisible()
    expect(settings.logo).toBeNull()
    expect(within(place).queryByRole("img")).toBeNull()
  })
})

describe("a logo that can't be used", () => {
  it.each([
    ["over 2 MB", picture("g.png", "image/png", 3 * 1024 * 1024), /tem 3,0 MB/],
    ["not JPG or PNG", picture("a.webp", "image/webp"), /ser JPG ou PNG/],
  ])("says why before sending one %s", async (_, file, words) => {
    const { user, settings } = open("phone", (s) => s.withLogo())
    // A phone's file picker may offer any file whatever `accept` says.
    const app = user.setup({ applyAccept: false })

    await app.upload(await picker(), file)

    expect(await screen.findByText(words)).toBeVisible()
    expect(settings.logo?.id).toBe("logo-1")
  })

  it("says what the API read in the bytes, and takes the next one", async () => {
    const { user, settings } = open("phone")
    const pdf = new File(["%PDF-1.7"], "logo.png", { type: "image/png" })

    await user.upload(await picker(), pdf)
    expect(await screen.findByText(/ser JPG ou PNG/)).toBeVisible()
    await user.upload(await picker(), picture())

    await findToast("Logo salva")
    expect(screen.queryByText(/ser JPG ou PNG/)).toBeNull()
    expect(settings.logo?.id).toBe("logo-1")
  })

  it("can't be sent twice while the first is on its way", async () => {
    const { user, settings } = open("phone")
    const release = settings.hold("sendLogo")

    await user.upload(await picker(), picture())

    expect(
      await screen.findByRole("button", { name: "Enviando logo" })
    ).toBeDisabled()
    release()
    await findToast("Logo salva")
  })

  it("stays when removing it fails, and the question says so", async () => {
    const { user, settings } = open("desktop", (s) =>
      s.withLogo().failWith("removeLogo", { status: 500 })
    )

    await user.click(
      await screen.findByRole("button", { name: "Remover logo" })
    )
    const dialog = await screen.findByRole("dialog")
    await user.click(
      within(dialog).getByRole("button", { name: "Remover logo" })
    )

    expect(await within(dialog).findByRole("alert")).toBeVisible()
    expect(settings.logo).not.toBeNull()
  })
})
