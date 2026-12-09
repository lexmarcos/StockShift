import { useEffect, useMemo, useState } from "react"

import type { PrintableLabel } from "./label-design"
import type { LabelEngineLoaders } from "./label-engine"
import {
  LABEL_LAYOUTS,
  maxSkip,
  type LabelLayout,
  type LabelLayoutId,
} from "./label-layouts"
import { rememberedLayoutId, rememberLayoutId } from "./layout-memory"
import type { QrEncode, SheetRequest } from "./sheet-plan"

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
  /** Null while a field is invalid or there are too many labels. */
  request: SheetRequest | null
  skipError: string | null
  copiesError: string | null
  tooManyError: string | null
}

/** @example const options = useLabelOptions(labels) */
export function useLabelOptions(
  labels: readonly PrintableLabel[]
): LabelOptions {
  const [layoutId, setLayoutIdState] = useState(rememberedLayoutId)
  const [skipText, setSkipText] = useState("0")
  const [copiesText, setCopiesText] = useState("1")
  const layout = LABEL_LAYOUTS[layoutId]
  const skip = parseWholeNumber(skipText, 0, maxSkip(layout))
  const copies = parseWholeNumber(copiesText, 1, MAX_COPIES)
  const total = copies === null ? 0 : labels.length * copies
  const tooMany = total > MAX_LABELS_PER_PDF
  // Stable while nothing changes: the preview re-plans only on a change.
  const request = useMemo<SheetRequest | null>(
    () =>
      skip === null || copies === null || tooMany
        ? null
        : { labels, layout, skip, copies },
    [labels, layout, skip, copies, tooMany]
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
    skipError:
      skip === null ? `Digite um número de 0 a ${maxSkip(layout)}.` : null,
    copiesError:
      copies === null ? `Digite um número de 1 a ${MAX_COPIES}.` : null,
    tooManyError: tooMany ? tooManyMessage(total) : null,
  }
}

function tooManyMessage(total: number): string {
  const format = new Intl.NumberFormat("pt-BR")
  return `São ${format.format(total)} etiquetas; o máximo por PDF é ${format.format(MAX_LABELS_PER_PDF)}. Diminua as cópias ou imprima em partes.`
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
