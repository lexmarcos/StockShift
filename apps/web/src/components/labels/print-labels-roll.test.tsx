import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeAll, beforeEach, describe, expect, it } from "vitest"

import {
  PrintLabels,
  type PrintableLabel,
} from "@/components/labels/print-labels"
import type { RollServices } from "@/components/labels/roll-services"
import {
  COARSE_POINTER_QUERY,
  COMPACT_VIEWPORT_QUERY,
} from "@/hooks/use-device-traits"
import {
  FakeImageDelivery,
  FakeLabelPrinter,
  noBluetoothServices,
  USERS_D110M,
} from "@/testing/fake-label-printer"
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

beforeEach(() => {
  localStorage.clear()
  FakeMediaQueries.install({
    [COARSE_POINTER_QUERY]: true,
    [COMPACT_VIEWPORT_QUERY]: true,
  })
})

async function openOnRoll(roll: RollServices, copies = 1) {
  const user = userEvent.setup()
  render(
    <PrintLabels
      labels={LABELS}
      fileName="etiquetas-entrada-12"
      delivery={new FakePdfDelivery()}
      roll={roll}
      rollSetting={ONE_PER_LABEL}
    />
  )
  await user.click(screen.getByRole("button", { name: "Imprimir etiquetas" }))
  const dialog = await screen.findByRole("dialog", {
    name: "Imprimir etiquetas",
  })
  await user.selectOptions(
    within(dialog).getByRole("combobox", { name: "Folha de etiquetas" }),
    "niimbot-d110-12x40"
  )
  if (copies !== 1) {
    const field = within(dialog).getByLabelText("Cópias de cada etiqueta")
    await user.clear(field)
    await user.type(field, String(copies))
  }
  await within(dialog).findByRole("img", { name: /no rolo/ })
  return { user, dialog }
}

function button(dialog: HTMLElement, name: string | RegExp) {
  return within(dialog).getByRole("button", { name })
}

describe("printing on the Niimbot over Bluetooth", () => {
  it("prints each label, copies included, saying which one is printing", async () => {
    const printer = new FakeLabelPrinter()
    const release = printer.holdWhenPrinted(2)
    const { user, dialog } = await openOnRoll(printer.services(), 2)

    expect(within(dialog).queryByLabelText(/já usadas/)).toBeNull()
    await user.click(button(dialog, "Imprimir na etiquetadora"))

    expect(await within(dialog).findByText("Imprimindo 3 de 6")).toBeVisible()
    expect(
      within(dialog).getByText("Conectada: D110_M-H926023169 · firmware 4.31.")
    ).toBeVisible()
    release()
    expect(
      await within(dialog).findByText("6 etiquetas impressas.")
    ).toBeVisible()
    expect(printer.printed).toHaveLength(6)
    expect(printer.printed.map((b) => [b.width, b.height])).toEqual(
      Array.from({ length: 6 }, () => [320, 96])
    )
    const codes = printer.ink.painted
      .filter((text) => text.font === "code")
      .map((text) => text.text)
    expect(codes).toEqual([
      "7K3 QX9M",
      "7K3 QX9M",
      "ABC DEFX",
      "ABC DEFX",
      "HJK MNP9",
      "HJK MNP9",
    ])
  })

  it("stops on paper out, says what came out, and resumes from the next label", async () => {
    const printer = new FakeLabelPrinter()
    printer.failWhenPrinted(1, { kind: "printer", code: 2 })
    const { user, dialog } = await openOnRoll(printer.services())

    await user.click(button(dialog, "Imprimir na etiquetadora"))

    expect(await within(dialog).findByText(/Acabou o rolo/)).toBeVisible()
    expect(
      within(dialog).getByText(
        "1 de 3 impressas. A próxima é a 2ª: ABC DEFX (Loção Ekos Açaí)."
      )
    ).toBeVisible()
    await user.click(button(dialog, "Continuar da 2ª etiqueta"))

    expect(
      await within(dialog).findByText("3 etiquetas impressas.")
    ).toBeVisible()
    expect(printer.printed).toHaveLength(3)
    expect(printer.connects).toBe(1)
  })

  it("skips the label that did come out before the failure, when she says so", async () => {
    const printer = new FakeLabelPrinter()
    printer.failWhenPrinted(1, { kind: "timeout" })
    const { user, dialog } = await openOnRoll(printer.services())

    await user.click(button(dialog, "Imprimir na etiquetadora"))
    await user.click(
      await within(dialog).findByRole("button", { name: "A 2ª saiu: pular" })
    )

    expect(
      await within(dialog).findByText("3 etiquetas impressas.")
    ).toBeVisible()
    expect(printer.printed).toHaveLength(2)
  })

  it("connects again to resume after the link dropped", async () => {
    const printer = new FakeLabelPrinter()
    printer.failWhenPrinted(2, { kind: "disconnected" })
    const { user, dialog } = await openOnRoll(printer.services())

    await user.click(button(dialog, "Imprimir na etiquetadora"))
    expect(
      await within(dialog).findByText(/A conexão com a etiquetadora caiu/)
    ).toBeVisible()
    await user.click(button(dialog, "Continuar da 3ª etiqueta"))

    expect(
      await within(dialog).findByText("3 etiquetas impressas.")
    ).toBeVisible()
    expect(printer.connects).toBe(2)
    expect(printer.printed).toHaveLength(3)
  })

  it("refuses a printer whose print task it would have to guess, showing its model and firmware", async () => {
    const printer = new FakeLabelPrinter()
    printer.identity = { ...USERS_D110M, protocolVersion: 5, task: null }
    const images = new FakeImageDelivery({ canShare: true })
    const { user, dialog } = await openOnRoll(printer.services(images))

    await user.click(button(dialog, "Imprimir na etiquetadora"))

    expect(
      await within(dialog).findByText(/ainda não sabe imprimir com segurança/)
    ).toBeVisible()
    expect(
      within(dialog).getByText(
        /Modelo D110_M \(2320\) · firmware 4\.31 · hardware 4\.01 · protocolo 5/
      )
    ).toBeVisible()
    expect(printer.printed).toHaveLength(0)
    await user.click(
      await within(dialog).findByRole("button", {
        name: "Enviar imagens para o app da Niimbot",
      })
    )
    expect(images.shared[0]).toHaveLength(3)
  })

  it("says nothing when she closes the printer chooser", async () => {
    const printer = new FakeLabelPrinter()
    printer.connectFailure = { kind: "cancelled" }
    const { user, dialog } = await openOnRoll(printer.services())

    await user.click(button(dialog, "Imprimir na etiquetadora"))

    await waitFor(() =>
      expect(button(dialog, "Imprimir na etiquetadora")).toBeEnabled()
    )
    expect(within(dialog).queryByRole("alert")).toBeNull()
  })

  it.each([
    [
      { kind: "connect" } as const,
      /Desconecte a etiquetadora no app da Niimbot/,
    ],
    [{ kind: "bluetooth-off" } as const, /Ligue o Bluetooth/],
    [{ kind: "denied" } as const, /Permita o Bluetooth/],
  ])("explains a failed connection (%o)", async (failure, message) => {
    const printer = new FakeLabelPrinter()
    printer.connectFailure = failure
    const { user, dialog } = await openOnRoll(printer.services())

    await user.click(button(dialog, "Imprimir na etiquetadora"))

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(message)
    expect(button(dialog, "Imprimir na etiquetadora")).toBeEnabled()
  })

  it("prints a test label with the printer's model, dpi and firmware", async () => {
    const printer = new FakeLabelPrinter()
    const { user, dialog } = await openOnRoll(printer.services())

    await user.click(button(dialog, "Imprimir etiqueta de teste"))

    expect(
      await within(dialog).findByText(/Etiqueta de teste impressa/)
    ).toBeVisible()
    expect(printer.printed).toHaveLength(1)
    expect(printer.ink.painted.map((text) => text.text)).toEqual([
      "D110_M · 203 dpi",
      "Cabeça: 96 pontos",
      "Firmware 4.31",
      "Protocolo 4 · D110M_V4",
      "saída",
    ])
  })
})

describe("the Niimbot connection", () => {
  it("tells her to close the Niimbot app first, before she taps", async () => {
    const { dialog } = await openOnRoll(new FakeLabelPrinter().services())

    expect(
      within(dialog).getByText(/desconecte a etiquetadora no app da Niimbot/)
    ).toBeVisible()
  })

  it("prints the test label on a printer it won't print labels on for its dpi", async () => {
    const printer = new FakeLabelPrinter()
    printer.identity = { ...USERS_D110M, dpi: 300 }
    const { user, dialog } = await openOnRoll(printer.services())

    await user.click(button(dialog, "Imprimir etiqueta de teste"))
    expect(
      await within(dialog).findByText(/Etiqueta de teste impressa/)
    ).toBeVisible()
    await user.click(button(dialog, "Imprimir na etiquetadora"))

    expect(await within(dialog).findByText(/tem outra resolução/)).toBeVisible()
    expect(printer.printed).toHaveLength(1)
  })

  it("lets go of a printer chosen after the overlay closed", async () => {
    const printer = new FakeLabelPrinter()
    const release = printer.holdConnect()
    const { user, dialog } = await openOnRoll(printer.services())

    await user.click(button(dialog, "Imprimir na etiquetadora"))
    await user.click(button(dialog, "Fechar"))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    release()

    await waitFor(() => expect(printer.disconnects).toBe(1))
    expect(printer.isConnected()).toBe(false)
    expect(printer.printed).toHaveLength(0)
  })
})

describe("the Niimbot layout without Web Bluetooth (iPhone)", () => {
  it("shares one PNG per label for the Niimbot app", async () => {
    const images = new FakeImageDelivery({ canShare: true })
    const { user, dialog } = await openOnRoll(noBluetoothServices(images))

    expect(within(dialog).getByText(/nenhum navegador fala/)).toBeVisible()
    expect(
      within(dialog).queryByRole("button", { name: "Imprimir na etiquetadora" })
    ).toBeNull()
    await user.click(
      await within(dialog).findByRole("button", {
        name: "Enviar imagens para o app da Niimbot",
      })
    )

    const [files = []] = images.shared
    expect(files.map((file) => [file.name, file.type])).toEqual([
      ["etiquetas-entrada-12-01-7K3QX9M.png", "image/png"],
      ["etiquetas-entrada-12-02-ABCDEFX.png", "image/png"],
      ["etiquetas-entrada-12-03-HJKMNP9.png", "image/png"],
    ])
    const header = new Uint8Array(
      (await files[0]?.slice(0, 24).arrayBuffer()) ?? new ArrayBuffer(0)
    )
    expect(
      Array.from(header.slice(1, 4), (c) => String.fromCharCode(c)).join("")
    ).toBe("PNG")
    // IHDR: 320 × 96.
    expect(new DataView(header.buffer).getUint32(16)).toBe(320)
    expect(new DataView(header.buffer).getUint32(20)).toBe(96)
  })

  it("downloads the images where files can't be shared", async () => {
    const images = new FakeImageDelivery({ canShare: false })
    const { user, dialog } = await openOnRoll(noBluetoothServices(images))

    await user.click(
      await within(dialog).findByRole("button", { name: "Baixar imagens" })
    )

    expect(images.downloaded[0]).toHaveLength(3)
    expect(
      within(dialog).queryByRole("button", {
        name: "Enviar imagens para o app da Niimbot",
      })
    ).toBeNull()
  })

  it("remembers the roll for next time", async () => {
    const images = new FakeImageDelivery()
    const { user, dialog } = await openOnRoll(noBluetoothServices(images))
    await user.click(button(dialog, "Fechar"))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())

    await user.click(screen.getByRole("button", { name: "Imprimir etiquetas" }))
    const again = await screen.findByRole("dialog", {
      name: "Imprimir etiquetas",
    })

    expect(
      within(again).getByRole("combobox", { name: "Folha de etiquetas" })
    ).toHaveValue("niimbot-d110-12x40")
  })
})
