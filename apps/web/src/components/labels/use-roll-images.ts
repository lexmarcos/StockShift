import { useEffect, useState } from "react"

import { bitmapPng } from "./bitmap-png"
import type { LabelPair } from "./label-halves"
import { runRenderer } from "./roll-labels"
import { pairUnitsOf, rollLabels } from "./roll-pairs"
import { rollOf } from "./roll-raster"
import type { TextInk } from "./roll-raster"
import type { QrEncode, SheetRequest } from "./sheet-plan"

// One PNG per physical label at the printer's dots, for the Niimbot app (no Web
// Bluetooth here). Made as soon as the options settle, so "Enviar imagens"
// shares in the same tap (iOS needs the tap's gesture for the share sheet).

export type RollImages =
  | { status: "idle" }
  | { status: "preparing" }
  | { status: "ready"; files: File[] }
  | { status: "failed" }

/**
 * "etiquetas-entrada-12-03-7K3QX9M.png": the run's order, then the code
 * (both codes, left first, on a label of two halves).
 *
 * @example imageName("etiquetas", 2, 12, { left: a, right: b }) // "etiquetas-03-9WEN5C2-B6MXKD3.png"
 */
export function imageName(
  fileName: string,
  index: number,
  total: number,
  pair: LabelPair
): string {
  const digits = String(total).length
  const codes = pairUnitsOf(pair).map((label) => label.code)
  return `${fileName}-${String(index + 1).padStart(Math.max(2, digits), "0")}-${codes.join("-")}.png`
}

async function makeImages(
  request: SheetRequest,
  encode: QrEncode,
  ink: TextInk,
  fileName: string
): Promise<File[]> {
  const { dpi } = rollOf(request.layout)
  const render = runRenderer(request, dpi, encode, ink)
  const labels = rollLabels(request)
  const files: File[] = []
  for (const [index, pair] of labels.entries()) {
    const png = await bitmapPng(render(pair), dpi)
    files.push(
      new File([png], imageName(fileName, index, labels.length, pair), {
        type: "image/png",
      })
    )
  }
  return files
}

/**
 * The images for `request` while `enabled`; remade when the request changes.
 *
 * @example const images = useRollImages(options.request, encode, services.textInk, "etiquetas", !hasBluetooth)
 */
export function useRollImages(
  request: SheetRequest | null,
  encode: QrEncode | null,
  ink: TextInk,
  fileName: string,
  enabled: boolean
): RollImages {
  // The outcome remembers the request it was made for: a newer request
  // reads as "preparing" until its own images arrive.
  const [made, setMade] = useState<{
    for: SheetRequest
    images: RollImages
  } | null>(null)
  const wanted = enabled && request?.layout.roll !== undefined
  useEffect(() => {
    let current = true
    if (wanted && request && encode) {
      makeImages(request, encode, ink, fileName).then(
        (files) => {
          if (current)
            setMade({ for: request, images: { status: "ready", files } })
        },
        (error: unknown) => {
          console.warn("label images failed", error)
          if (current) setMade({ for: request, images: { status: "failed" } })
        }
      )
    }
    return () => {
      current = false
    }
  }, [wanted, request, encode, ink, fileName])
  if (!wanted || !request) return { status: "idle" }
  return made?.for === request ? made.images : { status: "preparing" }
}
