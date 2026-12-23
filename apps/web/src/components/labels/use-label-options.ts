import { useEffect, useMemo, useState } from "react"

import type { PrintableLabel } from "./label-design"
import type { LabelEngineLoaders } from "./label-engine"
import {
  LABEL_LAYOUTS,
  maxSkip,
  type LabelLayout,
  type LabelLayoutId,
} from "./label-layouts"
import { isExpiryDate } from "./label-text"
import { rememberedLayoutId, rememberLayoutId } from "./layout-memory"
import type { RollLabelSetting } from "./roll-label-setting"
import type { QrEncode, SheetRequest } from "./sheet-plan"
import { isUnitCode } from "./unit-code"

// The overlay's choices (sheet, positions already used, copies) and the
// sheet request they make, or what's wrong with them.

/** More than this many labels per PDF: generate in parts (a phone would stall). */
export const MAX_LABELS_PER_PDF = 2000
export const MAX_COPIES = 10

/**
 * A whole number typed in a field, or null when it isn't one in range.
 *
 * @example parseWholeNumber(" 3 ", 0, 125) // 3
 */
export function parseWholeNumber(
  text: string,
  min: number,
  max: number
): number | null {
  const trimmed = text.trim()
  if (!/^\d{1,6}$/.test(trimmed)) return null
  const value = Number(trimmed)
  return value >= min && value <= max ? value : null
}

export type LabelOptions = {
  layout: LabelLayout
  setLayoutId: (id: LabelLayoutId) => void
  skipText: string
  setSkipText: (text: string) => void
  copiesText: string
  setCopiesText: (text: string) => void
  /**
   * Null while a field is invalid, a label can't print, there are too many,
   * or a roll that prints halves waits for the company's setting.
   */
  request: SheetRequest | null
  /** The company's choice for the roll, as the screen passed it. */
  rollSetting: RollLabelSetting
  /** Whether the chosen layout prints two units per label. */
  twoPerLabel: boolean
  skipError: string | null
  copiesError: string | null
  labelsError: string | null
}

/** @example const options = useLabelOptions(labels, { status: "ready", unitsPerLabel: 2, canChange: false }) */
export function useLabelOptions(
  labels: readonly PrintableLabel[],
  rollSetting: RollLabelSetting
): LabelOptions {
  const [layoutId, setLayoutIdState] = useState(rememberedLayoutId)
  const [skipText, setSkipText] = useState("0")
  const [copiesText, setCopiesText] = useState("1")
  const layout = LABEL_LAYOUTS[layoutId]
  const skip = parseWholeNumber(skipText, 0, maxSkip(layout))
  const copies = parseWholeNumber(copiesText, 1, MAX_COPIES)
  const total = copies === null ? 0 : labels.length * copies
  const labelsError = useMemo(
    () =>
      labelsProblem(labels, total, layout.roll ? "por impressão" : "por PDF"),
    [labels, total, layout.roll]
  )
  // Only a layout that can print halves needs the company's choice.
  const waitsForSetting =
    layout.halves !== undefined && rollSetting.status !== "ready"
  const twoPerLabel =
    layout.halves !== undefined &&
    rollSetting.status === "ready" &&
    rollSetting.unitsPerLabel === 2
  // Stable while nothing changes: the preview re-plans only on a change.
  const request = useMemo<SheetRequest | null>(
    () =>
      skip === null || copies === null || labelsError || waitsForSetting
        ? null
        : { labels, layout, skip, copies, twoPerLabel },
    [labels, layout, skip, copies, labelsError, waitsForSetting, twoPerLabel]
  )
  function setLayoutId(id: LabelLayoutId) {
    rememberLayoutId(id)
    setLayoutIdState(id)
  }
  return {
    layout,
    setLayoutId,
    skipText,
    setSkipText,
    copiesText,
    setCopiesText,
    request,
    rollSetting,
    twoPerLabel,
    skipError:
      skip === null ? `Digite um número de 0 a ${maxSkip(layout)}.` : null,
    copiesError:
      copies === null ? `Digite um número de 1 a ${MAX_COPIES}.` : null,
    labelsError,
  }
}

/**
 * Why these labels can't make a PDF: too many, or one the caller passed
 * with a code or expiry the label can't print (caught here, so neither the
 * preview nor "Gerar PDF" ever throws on it).
 */
function labelsProblem(
  labels: readonly PrintableLabel[],
  total: number,
  /** "por PDF", or "por impressão" on a label printer's roll. */
  per: string
): string | null {
  if (total > MAX_LABELS_PER_PDF) {
    const format = new Intl.NumberFormat("pt-BR")
    return `São ${format.format(total)} etiquetas; o máximo ${per} é ${format.format(MAX_LABELS_PER_PDF)}. Diminua as cópias ou imprima em partes.`
  }
  const badCode = labels.find((label) => !isUnitCode(label.code))
  if (badCode) {
    return `O código “${badCode.code}” não é um código de etiqueta válido. Nenhuma etiqueta foi gerada.`
  }
  const badExpiry = labels.find(
    (label) => label.expiresOn && !isExpiryDate(label.expiresOn)
  )
  if (badExpiry) {
    return `A validade de ${badExpiry.productName} (“${badExpiry.expiresOn}”) não é uma data. Nenhuma etiqueta foi gerada.`
  }
  return null
}

export type EncoderState =
  | { status: "loading" }
  | { status: "ready"; encode: QrEncode }
  | { status: "failed" }

/**
 * Loads the QR encoder for the preview and, in the background, the PDF
 * writer for "Gerar PDF" (so the button rarely waits for it).
 *
 * @example const encoder = useQrEncoder(LABEL_ENGINE)
 */
export function useQrEncoder(engine: LabelEngineLoaders): EncoderState {
  const [state, setState] = useState<EncoderState>({ status: "loading" })
  useEffect(() => {
    let current = true
    void engine.loadQrEncoder().then(
      (encode) => {
        if (current) setState({ status: "ready", encode })
      },
      () => {
        if (current) setState({ status: "failed" })
      }
    )
    // Warm-up only: "Gerar PDF" loads it again and reports its failure.
    void engine.loadPdfWriter().catch(() => undefined)
    return () => {
      current = false
    }
  }, [engine])
  return state
}
