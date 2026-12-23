import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeAll, beforeEach, describe, expect, it } from "vitest"

import { LABEL_LAYOUTS } from "@/components/labels/label-layouts"
import { LabelPreview } from "@/components/labels/label-preview"
import {
  PrintLabels,
  type PrintableLabel,
} from "@/components/labels/print-labels"
import { planSheets } from "@/components/labels/sheet-plan"
import {
  COARSE_POINTER_QUERY,
  COMPACT_VIEWPORT_QUERY,
} from "@/hooks/use-device-traits"
import { textWidthMm } from "@/lib/page-drawing"
import { encodeQr } from "@/lib/qr-code"
import { FakeMediaQueries } from "@/testing/fake-media-queries"
import { FakePdfDelivery } from "@/testing/fake-pdf-delivery"
import { preloadLabelChunks } from "@/testing/preload-label-chunks"
import { ONE_PER_LABEL } from "@/testing/roll-label-settings"

beforeAll(preloadLabelChunks)

const LABELS: PrintableLabel[] = [
  { code: "7K3QX9M", productName: "Kaiak", expiresOn: "2027-03-31" },
  { code: "ABCDEFX", productName: "Loção Ekos Açaí" },
  { code: "HJKMNP9", productName: "Malbec" },
]

describe("LabelPreview", () => {
  const layout = LABEL_LAYOUTS["pimaco-a4249"]
  const [page] = planSheets(
    { labels: LABELS, layout, skip: 4, copies: 1 },
    encodeQr
  )

  function renderPreview() {
    const { container } = render(
      <LabelPreview page={page} layout={layout} skip={4} description="Prévia" />
    )
    return container
  }

  it("draws one QR and the grouped code per label", () => {
    const svg = renderPreview()
    const codes = [...svg.querySelectorAll("text")]
      .map((text) => text.textContent)
      .filter((text) => /^[A-Z0-9]{3,4}$/.test(text ?? ""))

    expect(svg.querySelectorAll("path")).toHaveLength(3)
    expect(codes).toEqual(["7K3", "QX9M", "ABC", "DEFX", "HJK", "MNP9"])
  })

  it("outlines every position and shades the ones already used", () => {
    const svg = renderPreview()
    const outlines = [...svg.querySelectorAll("rect")].slice(1)

    expect(outlines).toHaveLength(126)
    expect(
      outlines.filter((rect) => rect.getAttribute("fill") !== "none")
    ).toHaveLength(4)
  })

  it("stretches each line to the PDF font's width (phones lack Helvetica)", () => {
    const svg = renderPreview()
    const kaiak = [...svg.querySelectorAll("text")].find(
      (text) => text.textContent === "Kaiak"
    )

    expect(Number(kaiak?.getAttribute("textLength"))).toBeCloseTo(
      textWidthMm("Kaiak", "text", layout.design.detailSizePt),
      2
    )
    expect(screen.getByRole("img", { name: "Prévia" })).toBeVisible()
  })
})

describe("PrintLabels with labels it can't print", () => {
  beforeEach(() => {
    localStorage.clear()
    FakeMediaQueries.install({
      [COARSE_POINTER_QUERY]: false,
      [COMPACT_VIEWPORT_QUERY]: false,
    })
  })

  it.each([
    [
      { code: "SS1:7K3QX9M", productName: "Kaiak" },
      "O código “SS1:7K3QX9M” não é um código de etiqueta válido.",
    ],
    [
      { code: "7K3QX9A", productName: "Kaiak" },
      "O código “7K3QX9A” não é um código de etiqueta válido.",
    ],
    [
      { code: "7K3QX9M", productName: "Kaiak", expiresOn: "31/03/2027" },
      "A validade de Kaiak (“31/03/2027”) não é uma data.",
    ],
  ])("explains instead of crashing (%o)", async (label, message) => {
    const user = userEvent.setup()
    render(
      <PrintLabels
        labels={[label]}
        delivery={new FakePdfDelivery()}
        rollSetting={ONE_PER_LABEL}
      />
    )
    await user.click(screen.getByRole("button", { name: "Imprimir etiquetas" }))
    const dialog = await screen.findByRole("dialog", {
      name: "Imprimir etiquetas",
    })

    expect(
      await within(dialog).findByText(message, { exact: false })
    ).toBeVisible()
    expect(
      within(dialog).getByRole("button", { name: "Gerar PDF" })
    ).toBeDisabled()
    expect(within(dialog).queryByRole("img")).toBeNull()
  })
})
