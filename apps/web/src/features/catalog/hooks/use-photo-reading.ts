import { useEffect, useRef, useState } from "react"
import type { UseFormReturn } from "react-hook-form"

import { ApiError } from "@/lib/api-client"
import type { PhotoReading } from "@/types/api"

import { useTags } from "../api/get-tags"
import { READING_NOT_CONFIGURED, readPhoto } from "../api/read-photo"
import {
  fillFromReading,
  HINT_FIELD_PATHS,
  HINT_FIELDS,
  hasEmptyReadableField,
  type HintField,
  type ReadingFill,
  type ReadingHints,
} from "../utils/photo-reading-fill"
import type { ProductFormValues } from "../utils/product-form"

/** "read": the last reading answered (`filled` says what it wrote). */
export type PhotoReadingStatus =
  | "idle"
  | "reading"
  | "read"
  | "failed"
  | "limited"

export type PhotoReadingState = {
  status: PhotoReadingStatus
  hints: ReadingHints
  brandOnLabel: string | null
  /** The fields the last reading wrote, in the form's order. */
  filled: readonly HintField[]
  /** Reads `photo` when a reading could still fill something; else nothing. */
  read: (photo: Blob) => void
}

type Form = UseFormReturn<ProductFormValues>

/** Writes the fill into the form as a program change (not an edit of hers). */
function writeFill(form: Form, fill: ReadingFill): void {
  const set = { shouldDirty: true } as const
  if (fill.name !== undefined) form.setValue("name", fill.name, set)
  if (fill.brandId !== undefined) form.setValue("brandId", fill.brandId, set)
  if (fill.categoryId !== undefined)
    form.setValue("categoryId", fill.categoryId, set)
  if (fill.tags !== undefined) form.setValue("tags", fill.tags, set)
  if (fill.description !== undefined)
    form.setValue("description", fill.description, set)
  if (fill.label !== undefined) {
    form.setValue("hasVariants", true, set)
    form.setValue("variants.0.label", fill.label, set)
  }
  if (fill.barcode !== undefined)
    form.setValue("variants.0.barcodes", [{ value: fill.barcode }], set)
  revalidateFilled(form, fill)
}

/**
 * A field she left blank shows "Informe o nome do produto."; once the
 * reading fills it, that error must go. Only fields already showing an
 * error are checked again, so filling never raises new ones.
 */
function revalidateFilled(form: Form, fill: ReadingFill): void {
  const stale = HINT_FIELDS.filter((field) => fill.hints[field])
    .map((field) => HINT_FIELD_PATHS[field])
    .filter((path) => form.getFieldState(path).invalid)
  if (stale.length > 0) void form.trigger(stale)
}

/** The hint whose field `path` is; barcodes and tags answer for their rows. */
function hintAt(path: string): HintField | undefined {
  if (path.startsWith("variants.0.barcodes")) return "barcode"
  return HINT_FIELDS.find((field) => HINT_FIELD_PATHS[field] === path)
}

function useHintsClearedOnEdit(form: Form) {
  const [hints, setHints] = useState<ReadingHints>({})
  const [brandOnLabel, setBrandOnLabel] = useState<string | null>(null)
  useEffect(() => {
    // `type` is "change" only for her own input: setValue sends none.
    const subscription = form.watch((_, { name, type }) => {
      if (type !== "change" || name === undefined) return
      const field = hintAt(name)
      if (field) setHints(({ [field]: _gone, ...rest }) => rest)
      if (name === "brandId") setBrandOnLabel(null)
    })
    return () => subscription.unsubscribe()
  }, [form])
  return { hints, setHints, brandOnLabel, setBrandOnLabel }
}

function statusOf(error: unknown): PhotoReadingStatus | "off" {
  if (!(error instanceof ApiError)) return "failed"
  if (error.status === 503 && error.detail === READING_NOT_CONFIGURED)
    return "off"
  return error.status === 429 ? "limited" : "failed"
}

/**
 * Reading the product from its photo on "Novo produto": the photo goes to
 * the API, and the answer fills only the fields still empty when it comes
 * back (never what she typed meanwhile), each with a hint that goes away
 * when she edits the field. One reading at a time. When the API has no
 * model configured (503 with its fixed detail) the feature turns itself off
 * silently for the rest of the page. `fields` keeps the reading to the
 * fields a page shows (see `fillFromReading`).
 *
 * @example const reading = usePhotoReading(form, !product); <PhotosField onPhotoAdded={reading.read} />
 */
export function usePhotoReading(
  form: Form,
  enabled: boolean,
  options: { fields?: readonly HintField[] } = {}
): PhotoReadingState {
  const [status, setStatus] = useState<PhotoReadingStatus>("idle")
  const [filled, setFilled] = useState<readonly HintField[]>([])
  const [only] = useState(() =>
    options.fields ? new Set(options.fields) : undefined
  )
  const busy = useRef(false)
  const off = useRef(false)
  const tags = useTags()
  const hinted = useHintsClearedOnEdit(form)
  const apply = (reading: PhotoReading) => {
    const names = new Map((tags.data ?? []).map((tag) => [tag.id, tag.name]))
    const fill = fillFromReading(form.getValues(), reading, names, only)
    writeFill(form, fill)
    hinted.setHints((current) => ({ ...current, ...fill.hints }))
    if (fill.brandOnLabel) hinted.setBrandOnLabel(fill.brandOnLabel)
    setFilled(HINT_FIELDS.filter((field) => fill.hints[field]))
    setStatus("read")
  }
  const fail = (error: unknown) => {
    const next = statusOf(error)
    if (next === "off") off.current = true
    setStatus(next === "off" ? "idle" : next)
  }
  const read = (photo: Blob) => {
    if (!enabled || off.current || busy.current) return
    if (!hasEmptyReadableField(form.getValues(), only)) return
    busy.current = true
    setStatus("reading")
    void readPhoto(photo)
      .then(apply, fail)
      .finally(() => {
        busy.current = false
      })
  }
  return {
    status,
    hints: hinted.hints,
    brandOnLabel: hinted.brandOnLabel,
    filled,
    read,
  }
}
