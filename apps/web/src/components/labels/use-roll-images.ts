import { useEffect, useState } from "react"

import { bitmapPng } from "./bitmap-png"
import type { PrintableLabel } from "./label-design"
import { rollLabelRenderer } from "./roll-labels"
import { rollOf } from "./roll-raster"
import type { TextInk } from "./roll-raster"
import { withCopies, type QrEncode, type SheetRequest } from "./sheet-plan"

// One PNG per label at the printer's dots, for the Niimbot app (no Web
// Bluetooth here). Made as soon as the options settle, so "Enviar imagens"
// shares in the same tap (iOS needs the tap's gesture for the share sheet).

export type RollImages =
  | { status: "idle" }
  | { status: "preparing" }
  | { status: "ready"; files: File[] }
  | { status: "failed" }

/**
 * "etiquetas-entrada-12-03-7K3QX9M.png": the run's order, then the code.
 *
 * @example imageName("etiquetas", 2, 12, label) // "etiquetas-03-7K3QX9M.png"
 */
export function imageName(
  fileName: string,
  index: number,
  total: number,
  label: PrintableLabel
): string {
  const digits = String(total).length
  return `${fileName}-${String(index + 1).padStart(Math.max(2, digits), "0")}-${label.code}.png`
}

async function makeImages(
  request: SheetRequest,
  encode: QrEncode,
  ink: TextInk,
  fileName: string
): Promise<File[]> {
  const { dpi } = rollOf(request.layout)
  const render = rollLabelRenderer(request.layout, dpi, encode, ink)
  const labels = withCopies(request.labels, request.copies)
  const files: File[] = []
  for (const [index, label] of labels.entries()) {
    const png = await bitmapPng(render(label), dpi)
    files.push(
      new File([png], imageName(fileName, index, labels.length, label), {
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
