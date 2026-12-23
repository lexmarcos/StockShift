import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import { hasHalves, type LabelPair } from "@/components/labels/label-halves"
import { LABEL_LAYOUTS } from "@/components/labels/label-layouts"
import {
  PrintLabels,
  type PrintableLabel,
  type RollLabelSetting,
} from "@/components/labels/print-labels"
import { rollPairRenderer } from "@/components/labels/roll-labels"
import type { RollServices } from "@/components/labels/roll-services"
import { withCheckCharacter } from "@/components/labels/unit-code"
import {
  COARSE_POINTER_QUERY,
  COMPACT_VIEWPORT_QUERY,
} from "@/hooks/use-device-traits"
import { encodeQr } from "@/lib/qr-code"
import { BoxTextInk } from "@/testing/box-text-ink"
import {
  FakeImageDelivery,
  FakeLabelPrinter,
  noBluetoothServices,
  USERS_D110M,
} from "@/testing/fake-label-printer"
import { FakeMediaQueries } from "@/testing/fake-media-queries"
import { FakePdfDelivery } from "@/testing/fake-pdf-delivery"
import { preloadLabelChunks } from "@/testing/preload-label-chunks"
import { ONE_PER_LABEL, TWO_PER_LABEL } from "@/testing/roll-label-settings"

// "2 por etiqueta" in the print overlay: the company's setting decides,
// the Niimbot roll prints two units per physical label, and the run, its
// progress, its resume and the iPhone images all count physical labels.

beforeAll(preloadLabelChunks)

const NIIMBOT = LABEL_LAYOUTS["niimbot-d110-12x40"]
if (!hasHalves(NIIMBOT)) throw new Error("the Niimbot roll lost its halves")
const LAYOUT = NIIMBOT

const KAIAK = ["2A", "2B", "2C", "2D", "2E"].map((end) =>
  withCheckCharacter(`KAK3${end}`)
)
const SOAP = withCheckCharacter("SABN2A")

/** Five Kaiak of one entry line, then one Sabonete of the next line. */
const LABELS: PrintableLabel[] = [
  ...KAIAK.map((code) => ({
    code,
    productName: "Kaiak Aventura",
    variantLabel: "100 ml",
    lotCode: "KA77",
    expiresOn: "2027-03-31",
    pairGroup: "line-0",
  })),
  { code: SOAP, productName: "Sabonete", pairGroup: "line-1" },
]

/** The physical labels those make: 2 + 2 + 1 Kaiak, then the Sabonete alone. */
function pairs(): LabelPair[] {
  const [a, b, c, d, e, soap] = LABELS
  if (!a || !b || !c || !d || !e || !soap) throw new Error("LABELS is short")
  return [
    { left: a, right: b },
    { left: c, right: d },
    { left: e, right: null },
    { left: soap, right: null },
  ]
}

function grouped(code: string): string {
  return `${code.slice(0, 3)} ${code.slice(3)}`
}

beforeEach(() => {
  localStorage.clear()
  FakeMediaQueries.install({
    [COARSE_POINTER_QUERY]: true,
    [COMPACT_VIEWPORT_QUERY]: true,
  })
})

async function openOnRoll(
  roll: RollServices,
  rollSetting: RollLabelSetting = TWO_PER_LABEL
) {
  const user = userEvent.setup()
  render(
    <PrintLabels
      labels={LABELS}
      fileName="etiquetas-entrada-12"
      delivery={new FakePdfDelivery()}
      roll={roll}
      rollSetting={rollSetting}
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
  return { user, dialog }
}

function button(dialog: HTMLElement, name: string | RegExp) {
  return within(dialog).getByRole("button", { name })
}

/** What the printer would get for `pair`, drawn apart from the overlay. */
function expectedBits(pair: LabelPair): Uint8Array {
  return rollPairRenderer(LAYOUT, 203, encodeQr, new BoxTextInk().paint)(pair)
    .bits
}

describe("the overlay with 2 per label", () => {
  it("says the format, previews the first pair with the cut guide and asks to cut", async () => {
    const { dialog } = await openOnRoll(new FakeLabelPrinter().services())

    const preview = await within(dialog).findByRole("img", {
      name: "Prévia da primeira etiqueta: 4 etiquetas no rolo (6 unidades, 2 por etiqueta)",
    })
    const texts = [...preview.querySelectorAll("text")].map(
      (text) => text.textContent
    )
    const [a = "", b = ""] = KAIAK
    expect(texts).toEqual([
      ...grouped(a).split(" "),
      "03/27",
      ...grouped(b).split(" "),
      "03/27",
    ])
    // QR of each half plus the guide's 12 dashes.
    expect(preview.querySelectorAll("path")).toHaveLength(3)
    expect(
      within(dialog).getByText("2 por etiqueta · cortar ao meio.")
    ).toBeVisible()
    expect(within(dialog).queryByText(/Conta › Configurações/)).toBeNull()
    expect(
      within(dialog).getByText(
        "Corte cada etiqueta na linha tracejada antes de colar."
      )
    ).toBeVisible()
  })

  it("tells whoever may change it where", async () => {
    const { dialog } = await openOnRoll(new FakeLabelPrinter().services(), {
      ...TWO_PER_LABEL,
      canChange: true,
    })

    expect(
      within(dialog).getByText(
        "2 por etiqueta · cortar ao meio. Alterar em Conta › Configurações."
      )
    ).toBeVisible()
  })

  it("prints one job per physical label, counting labels and units", async () => {
    const printer = new FakeLabelPrinter()
    const release = printer.holdWhenPrinted(2)
    const { user, dialog } = await openOnRoll(printer.services())

    await user.click(button(dialog, "Imprimir na etiquetadora"))

    expect(
      await within(dialog).findByText(
        "Imprimindo 3 de 4 etiquetas (6 unidades)"
      )
    ).toBeVisible()
    release()
    expect(
      await within(dialog).findByText("4 etiquetas impressas (6 unidades).")
    ).toBeVisible()
    expect(
      within(dialog).getByText(
        "Corte cada etiqueta na linha tracejada antes de colar."
      )
    ).toBeVisible()
    expect(printer.printed.map((bitmap) => bitmap.bits)).toEqual(
      pairs().map(expectedBits)
    )
  })

  it("stops naming both codes of the next label and resumes with exactly that pair", async () => {
    const printer = new FakeLabelPrinter()
    printer.failWhenPrinted(1, { kind: "printer", code: 2 })
    const { user, dialog } = await openOnRoll(printer.services())

    await user.click(button(dialog, "Imprimir na etiquetadora"))

    const [, , c = "", d = ""] = KAIAK
    expect(
      await within(dialog).findByText(
        `1 de 4 etiquetas (2 de 6 unidades) impressas. A próxima é a 2ª: ${grouped(c)} + ${grouped(d)}.`
      )
    ).toBeVisible()
    await user.click(button(dialog, "Continuar da 2ª etiqueta"))

    expect(
      await within(dialog).findByText("4 etiquetas impressas (6 unidades).")
    ).toBeVisible()
    expect(printer.printed.map((bitmap) => bitmap.bits)).toEqual(
      pairs().map(expectedBits)
    )
  })

  it("names the lone unit of an odd line and skips the label that came out", async () => {
    const printer = new FakeLabelPrinter()
    printer.failWhenPrinted(2, { kind: "timeout" })
    const { user, dialog } = await openOnRoll(printer.services())

    await user.click(button(dialog, "Imprimir na etiquetadora"))
    const [, , , , e = ""] = KAIAK
    expect(
      await within(dialog).findByText(
        `2 de 4 etiquetas (4 de 6 unidades) impressas. A próxima é a 3ª: ${grouped(e)}.`
      )
    ).toBeVisible()
    await user.click(button(dialog, "A 3ª saiu: pular"))

    expect(
      await within(dialog).findByText("4 etiquetas impressas (6 unidades).")
    ).toBeVisible()
    const [first, second, , soap] = pairs()
    if (!first || !second || !soap) throw new Error("pairs() is short")
    expect(printer.printed.map((bitmap) => bitmap.bits)).toEqual(
      [first, second, soap].map(expectedBits)
    )
  })

  it("refuses the same printers as with one unit per label", async () => {
    const printer = new FakeLabelPrinter()
    printer.identity = { ...USERS_D110M, dpi: 300 }
    const { user, dialog } = await openOnRoll(printer.services())

    await user.click(button(dialog, "Imprimir na etiquetadora"))

    expect(await within(dialog).findByText(/tem outra resolução/)).toBeVisible()
    expect(printer.printed).toHaveLength(0)
  })

  it("shares one PNG per physical label, named by both codes", async () => {
    const images = new FakeImageDelivery({ canShare: true })
    const { user, dialog } = await openOnRoll(noBluetoothServices(images))

    await user.click(
      await within(dialog).findByRole("button", {
        name: "Enviar imagens para o app da Niimbot",
      })
    )

    const [a, b, c, d, e] = KAIAK
    expect(images.shared[0]?.map((file) => file.name)).toEqual([
      `etiquetas-entrada-12-01-${a}-${b}.png`,
      `etiquetas-entrada-12-02-${c}-${d}.png`,
      `etiquetas-entrada-12-03-${e}.png`,
      `etiquetas-entrada-12-04-${SOAP}.png`,
    ])
  })

  it("leaves sheets as they are", async () => {
    const { user, dialog } = await openOnRoll(new FakeLabelPrinter().services())

    await user.selectOptions(
      within(dialog).getByRole("combobox", { name: "Folha de etiquetas" }),
      "pimaco-a4249"
    )

    expect(
      await within(dialog).findByRole("img", { name: /6 etiquetas em 1 folha/ })
    ).toBeVisible()
    expect(within(dialog).queryByText(/cortar ao meio/)).toBeNull()
  })
})

describe("the overlay before the company's setting is known", () => {
  it("waits for it on the Niimbot roll, never printing the other format", async () => {
    const { dialog } = await openOnRoll(new FakeLabelPrinter().services(), {
      status: "loading",
    })

    expect(
      within(dialog).getByText("Carregando o formato das etiquetas…")
    ).toBeVisible()
    expect(button(dialog, "Imprimir na etiquetadora")).toBeDisabled()
    expect(within(dialog).queryByRole("img")).toBeNull()
  })

  it("offers to try again when it couldn't be read", async () => {
    const retry = vi.fn()
    const { user, dialog } = await openOnRoll(
      new FakeLabelPrinter().services(),
      { status: "failed", retry }
    )

    expect(
      within(dialog).getByText(/Não deu para saber o formato das etiquetas/)
    ).toBeVisible()
    expect(button(dialog, "Imprimir na etiquetadora")).toBeDisabled()
    await user.click(button(dialog, "Tentar de novo"))

    expect(retry).toHaveBeenCalledOnce()
  })

  it("prints one unit per label when the company keeps the default", async () => {
    const printer = new FakeLabelPrinter()
    const { user, dialog } = await openOnRoll(printer.services(), ONE_PER_LABEL)

    expect(
      within(dialog).getByText(
        "Uma etiqueta por unidade, direto no rolo da etiquetadora."
      )
    ).toBeVisible()
    await user.click(button(dialog, "Imprimir na etiquetadora"))

    expect(
      await within(dialog).findByText("6 etiquetas impressas.")
    ).toBeVisible()
    expect(within(dialog).queryByText(/Corte cada etiqueta/)).toBeNull()
  })
})
