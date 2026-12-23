import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeAll, beforeEach, describe, expect, it } from "vitest"

import {
  LABEL_ENGINE,
  type LabelEngineLoaders,
} from "@/components/labels/label-engine"
import {
  PrintLabels,
  type PrintableLabel,
} from "@/components/labels/print-labels"
import {
  COARSE_POINTER_QUERY,
  COMPACT_VIEWPORT_QUERY,
} from "@/hooks/use-device-traits"
import { FakeMediaQueries } from "@/testing/fake-media-queries"
import { FakePdfDelivery } from "@/testing/fake-pdf-delivery"
import { preloadLabelChunks } from "@/testing/preload-label-chunks"
import { ONE_PER_LABEL } from "@/testing/roll-label-settings"

beforeAll(preloadLabelChunks)

const LABELS: PrintableLabel[] = [
  {
    code: "7K3QX9M",
    productName: "Kaiak Aventura",
    variantLabel: "100 ml",
    expiresOn: "2027-03-31",
  },
  { code: "ABCDEFX", productName: "Loção Ekos Açaí" },
  { code: "HJKMNP9", productName: "Malbec Gold", lotCode: "MB0925" },
]

function asDesktop() {
  FakeMediaQueries.install({
    [COARSE_POINTER_QUERY]: false,
    [COMPACT_VIEWPORT_QUERY]: false,
  })
}

function asPhone() {
  FakeMediaQueries.install({
    [COARSE_POINTER_QUERY]: true,
    [COMPACT_VIEWPORT_QUERY]: true,
  })
}

function renderPrint(
  options: {
    labels?: PrintableLabel[]
    delivery?: FakePdfDelivery
    engine?: LabelEngineLoaders
  } = {}
) {
  const delivery = options.delivery ?? new FakePdfDelivery()
  const user = userEvent.setup()
  render(
    <PrintLabels
      labels={options.labels ?? LABELS}
      fileName="etiquetas-teste"
      delivery={delivery}
      engine={options.engine ?? LABEL_ENGINE}
      rollSetting={ONE_PER_LABEL}
    />
  )
  return { user, delivery }
}

async function openOverlay(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Imprimir etiquetas" }))
  return screen.findByRole("dialog", { name: "Imprimir etiquetas" })
}

beforeEach(() => localStorage.clear())

describe("PrintLabels on a computer", () => {
  it("previews the first sheet, then opens and downloads the PDF", async () => {
    asDesktop()
    const { user, delivery } = renderPrint()
    const dialog = await openOverlay(user)

    expect(
      await within(dialog).findByRole("img", { name: /3 etiquetas em 1 folha/ })
    ).toBeVisible()
    await user.click(within(dialog).getByRole("button", { name: "Gerar PDF" }))

    expect(
      await within(dialog).findByText("PDF pronto: 3 etiquetas em 1 folha.")
    ).toBeVisible()
    expect(
      within(dialog).getByRole("link", { name: "Abrir PDF" })
    ).toHaveAttribute("href", "blob:fake/1")
    expect(
      within(dialog).getByRole("link", { name: "Abrir PDF" })
    ).toHaveAttribute("target", "_blank")
    expect(
      within(dialog).getByRole("link", { name: "Baixar PDF" })
    ).toHaveAttribute("download", "etiquetas-teste.pdf")
    const [file] = delivery.created
    expect(file?.type).toBe("application/pdf")
    expect(await file?.slice(0, 5).text()).toBe("%PDF-")
  })

  it("lets go of the PDF when the overlay closes", async () => {
    asDesktop()
    const { user, delivery } = renderPrint()
    const dialog = await openOverlay(user)
    await user.click(
      await within(dialog).findByRole("button", { name: "Gerar PDF" })
    )
    await within(dialog).findByText(/PDF pronto/)

    await user.keyboard("{Escape}")

    await waitFor(() => expect(delivery.revoked).toEqual(["blob:fake/1"]))
  })

  it("goes back to the options and makes a new PDF", async () => {
    asDesktop()
    const { user, delivery } = renderPrint()
    const dialog = await openOverlay(user)
    await user.click(
      await within(dialog).findByRole("button", { name: "Gerar PDF" })
    )
    await user.click(
      await within(dialog).findByRole("button", { name: "Alterar opções" })
    )
    await user.clear(within(dialog).getByLabelText("Cópias de cada etiqueta"))
    await user.type(
      within(dialog).getByLabelText("Cópias de cada etiqueta"),
      "2"
    )
    await user.click(within(dialog).getByRole("button", { name: "Gerar PDF" }))

    expect(
      await within(dialog).findByText("PDF pronto: 6 etiquetas em 1 folha.")
    ).toBeVisible()
    expect(delivery.revoked).toEqual(["blob:fake/1"])
  })
})

describe("PrintLabels on a phone", () => {
  it("shares the PDF (iPhone prints from the share sheet)", async () => {
    asPhone()
    const { user, delivery } = renderPrint({
      delivery: new FakePdfDelivery({ canShare: true }),
    })
    const dialog = await openOverlay(user)
    await user.click(
      await within(dialog).findByRole("button", { name: "Gerar PDF" })
    )
    await user.click(
      await within(dialog).findByRole("button", {
        name: "Compartilhar ou imprimir",
      })
    )

    expect(delivery.shared.map((file) => file.name)).toEqual([
      "etiquetas-teste.pdf",
    ])
    expect(
      within(dialog).getByRole("link", { name: "Baixar PDF" })
    ).toBeVisible()
    expect(within(dialog).queryByRole("link", { name: "Abrir PDF" })).toBeNull()
  })

  it("points to the download when sharing fails", async () => {
    asPhone()
    const delivery = new FakePdfDelivery({ canShare: true })
    delivery.shareFails = true
    const { user } = renderPrint({ delivery })
    const dialog = await openOverlay(user)
    await user.click(
      await within(dialog).findByRole("button", { name: "Gerar PDF" })
    )
    await user.click(
      await within(dialog).findByRole("button", {
        name: "Compartilhar ou imprimir",
      })
    )

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Use “Baixar PDF”"
    )
  })

  it("opens the PDF where files can't be shared", async () => {
    asPhone()
    const { user } = renderPrint({
      delivery: new FakePdfDelivery({ canShare: false }),
    })
    const dialog = await openOverlay(user)
    await user.click(
      await within(dialog).findByRole("button", { name: "Gerar PDF" })
    )

    expect(
      await within(dialog).findByRole("link", { name: "Abrir PDF" })
    ).toBeVisible()
  })

  it("remembers the sheet chosen last time", async () => {
    asPhone()
    const { user } = renderPrint()
    let dialog = await openOverlay(user)
    await user.selectOptions(
      within(dialog).getByRole("combobox", { name: "Folha de etiquetas" }),
      "pimaco-a4251"
    )
    expect(
      await within(dialog).findByRole("img", { name: /3 etiquetas em 1 folha/ })
    ).toBeVisible()
    await user.click(within(dialog).getByRole("button", { name: "Fechar" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())

    dialog = await openOverlay(user)

    expect(
      within(dialog).getByRole("combobox", { name: "Folha de etiquetas" })
    ).toHaveValue("pimaco-a4251")
  })
})

describe("PrintLabels options", () => {
  it("explains a start position past the sheet and blocks the PDF", async () => {
    asPhone()
    const { user } = renderPrint()
    const dialog = await openOverlay(user)
    const skip = within(dialog).getByLabelText(
      "Etiquetas já usadas nesta folha"
    )
    await user.clear(skip)
    await user.type(skip, "126")

    expect(
      within(dialog).getByText("Digite um número de 0 a 125.")
    ).toBeVisible()
    expect(
      within(dialog).getByRole("button", { name: "Gerar PDF" })
    ).toBeDisabled()
  })

  it("counts the sheets a skipped start position pushes onto the next one", async () => {
    asPhone()
    const { user } = renderPrint()
    const dialog = await openOverlay(user)
    const skip = within(dialog).getByLabelText(
      "Etiquetas já usadas nesta folha"
    )
    await user.clear(skip)
    await user.type(skip, "124")

    expect(
      await within(dialog).findByRole("img", {
        name: /3 etiquetas em 2 folhas/,
      })
    ).toBeVisible()
  })

  it("refuses more labels than one PDF holds", async () => {
    asPhone()
    const many = Array.from({ length: 1001 }, () => LABELS[0])
    const { user } = renderPrint({ labels: many })
    const dialog = await openOverlay(user)
    const copies = within(dialog).getByLabelText("Cópias de cada etiqueta")
    await user.clear(copies)
    await user.type(copies, "2")

    expect(
      within(dialog).getByText(/São 2.002 etiquetas; o máximo por PDF é 2.000/)
    ).toBeVisible()
    expect(
      within(dialog).getByRole("button", { name: "Gerar PDF" })
    ).toBeDisabled()
  })

  it("says so when the generator can't load (old tab after an update)", async () => {
    asDesktop()
    const failing: LabelEngineLoaders = {
      loadQrEncoder: () => Promise.reject(new Error("chunk failed")),
      loadPdfWriter: () => Promise.reject(new Error("chunk failed")),
    }
    const { user } = renderPrint({ engine: failing })
    const dialog = await openOverlay(user)

    expect(
      await within(dialog).findByText(/Não deu para preparar as etiquetas/)
    ).toBeVisible()
    expect(
      within(dialog).getByRole("button", { name: "Gerar PDF" })
    ).toBeDisabled()
  })

  it("can't open without labels", () => {
    asDesktop()
    renderPrint({ labels: [] })

    expect(
      screen.getByRole("button", { name: "Imprimir etiquetas" })
    ).toBeDisabled()
  })
})
