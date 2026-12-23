import { useEffect, useMemo, useState } from "react"

import { Skeleton } from "@/components/ui/skeleton"

import { drawLabel, type PrintableLabel } from "./label-design"
import { loadQrEncoder } from "./label-engine"
import { drawPair, hasHalves } from "./label-halves"
import { LABEL_LAYOUTS } from "./label-layouts"
import { LabelPreview } from "./label-preview"
import type { UnitsPerRollLabel } from "./roll-label-setting"
import type { QrEncode } from "./sheet-plan"
import { unitQrPayload } from "./unit-code"

// A made-up label of the label printer's roll in each format, for the
// company's choice in Conta › Configurações: the same drawing the overlay
// previews and the printer gets.

const ROLL = LABEL_LAYOUTS["niimbot-d110-12x40"]

const SAMPLES: readonly [PrintableLabel, PrintableLabel] = [
  {
    code: "9WEN5C2",
    productName: "Kaiak Aventura",
    variantLabel: "100 ml",
    expiresOn: "2027-03-31",
  },
  {
    code: "B6MXKD3",
    productName: "Kaiak Aventura",
    variantLabel: "100 ml",
    expiresOn: "2027-03-31",
  },
]

function sampleOps(units: UnitsPerRollLabel, encode: QrEncode) {
  const symbolOf = (code: string) => encode(unitQrPayload(code))
  const [left, right] = SAMPLES
  if (units === 2 && hasHalves(ROLL)) {
    return drawPair({ left, right }, ROLL, symbolOf)
  }
  return drawLabel(left, ROLL.design, ROLL.label, symbolOf(left.code), {
    x: 0,
    y: 0,
  })
}

/** The QR encoder's chunk, loaded once the preview shows (never at login). */
function useEncoder(): QrEncode | null {
  const [encode, setEncode] = useState<QrEncode | null>(null)
  useEffect(() => {
    let current = true
    loadQrEncoder().then(
      (loaded) => {
        if (current) setEncode(() => loaded)
      },
      (error: unknown) => console.warn("QR encoder failed to load", error)
    )
    return () => {
      current = false
    }
  }, [])
  return encode
}

/**
 * One roll label as printed in `units` per label: one unit with its
 * product, or two halves with the cut guide.
 *
 * @example <RollFormatPreview units={2} />
 */
export function RollFormatPreview({ units }: { units: UnitsPerRollLabel }) {
  const encode = useEncoder()
  const page = useMemo(
    () =>
      encode && {
        widthMm: ROLL.page.widthMm,
        heightMm: ROLL.page.heightMm,
        ops: sampleOps(units, encode),
      },
    [encode, units]
  )
  const description =
    units === 2
      ? "Exemplo: duas unidades numa etiqueta, com a linha de corte no meio"
      : "Exemplo: uma unidade por etiqueta, com o nome do produto"
  if (!page) return <Skeleton className="aspect-[40/12] w-full" />
  return (
    <LabelPreview
      page={page}
      layout={ROLL}
      skip={0}
      description={description}
    />
  )
}
