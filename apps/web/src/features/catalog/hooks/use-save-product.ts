import { useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import type { UseFormReturn } from "react-hook-form"

import type { Product } from "@/types/api"

import { createProduct } from "../api/create-product"
import { createVariant } from "../api/create-variant"
import { deletePhoto } from "../api/delete-photo"
import { getProduct } from "../api/get-product"
import { invalidateCatalog } from "../api/invalidate-catalog"
import { reorderPhotos } from "../api/reorder-photos"
import { setVariantArchived } from "../api/set-variant-archived"
import { updateProduct } from "../api/update-product"
import { updateVariant } from "../api/update-variant"
import { uploadPhoto } from "../api/upload-photo"
import { catalogErrorMessage } from "../utils/describe-catalog-error"
import { nameKeyOf } from "../utils/name-key"
import { placeSaveError } from "../utils/place-save-error"
import {
  createProductRequest,
  type ProductFormValues,
} from "../utils/product-form"
import {
  planProductSave,
  type PhotoItem,
  type SaveStep,
} from "../utils/product-save-plan"

export type PhotoList = {
  items: readonly PhotoItem[]
  set: (update: (items: readonly PhotoItem[]) => PhotoItem[]) => void
}

/** Gives the form's variant rows the ids the API just assigned (matched by label). */
function adoptVariantIds(
  form: UseFormReturn<ProductFormValues>,
  created: Product
): void {
  form.getValues("variants").forEach((variant, index) => {
    const match =
      created.variants.length === 1
        ? created.variants[0]
        : created.variants.find(
            (v) => nameKeyOf(v.label ?? "") === nameKeyOf(variant.label)
          )
    if (match) form.setValue(`variants.${index}.id`, match.id)
  })
}

class PhotoUploadError extends Error {
  readonly photoKey: string
  constructor(photoKey: string, cause: unknown) {
    super(`photo ${photoKey} didn't upload`, { cause })
    this.name = "PhotoUploadError"
    this.photoKey = photoKey
  }
}

type Runner = {
  productId: string
  form: UseFormReturn<ProductFormValues>
  photos: PhotoList
  /**
   * The photo list as this save goes: uploads swap in here at once, since
   * React state only catches up on the next render.
   */
  items: PhotoItem[]
}

async function runUpload(run: Runner, photoKey: string): Promise<void> {
  const item = run.items.find((candidate) => candidate.key === photoKey)
  if (item?.kind !== "new") return
  try {
    const photo = await uploadPhoto(run.productId, item.file)
    URL.revokeObjectURL(item.previewUrl)
    const saved: PhotoItem = { kind: "saved", key: photoKey, photo }
    const swap = (items: readonly PhotoItem[]) =>
      items.map((i) => (i.key === photoKey ? saved : i))
    run.items = swap(run.items)
    run.photos.set(swap)
  } catch (error) {
    throw new PhotoUploadError(photoKey, error)
  }
}

async function runStep(run: Runner, step: SaveStep): Promise<void> {
  switch (step.kind) {
    case "update-product":
      await updateProduct(run.productId, step.body)
      return
    case "update-variant":
      await updateVariant(step.variantId, step.body)
      // A new row may have reused a removed variant (see `variantToReuse`):
      // it has that id now, so a retry edits instead of creating.
      run.form.setValue(`variants.${step.variantIndex}.id`, step.variantId)
      return
    case "create-variant": {
      const variant = await createVariant(run.productId, step.body)
      run.form.setValue(`variants.${step.variantIndex}.id`, variant.id)
      return
    }
    case "archive-variant":
      await setVariantArchived({ variantId: step.variantId, archived: true })
      return
    case "delete-photo":
      await deletePhoto(step.photoId)
      return
    case "upload-photo":
      await runUpload(run, step.photoKey)
      return
    case "reorder-photos": {
      const ids = run.items.flatMap((i) =>
        i.kind === "saved" ? [i.photo.id] : []
      )
      await reorderPhotos(run.productId, ids)
    }
  }
}

/** "Enviando foto", or "Enviando foto 2 de 3" when there are several. */
function uploadProgress(index: number, count: number): string {
  return count === 1
    ? "Enviando foto"
    : `Enviando foto ${index + 1} de ${count}`
}

function stepScope(step: SaveStep | null, productId: string | null) {
  const variantIndex =
    step && "variantIndex" in step ? step.variantIndex : undefined
  return { productId, variantIndex }
}

/**
 * Runs a product save: creates the product (once), then every step
 * `planProductSave` lists against a fresh copy from the server. Ids the API
 * assigns go back into the form, so pressing "Salvar" again after a failure
 * finishes the job instead of creating twice. Progress reads "Enviando
 * foto 2 de 3" while photos go up. `takeError` lets the caller handle a
 * failure itself (true = taken, nothing is placed on the form); `saveLabel`
 * is the page's own button, named when a photo has to be sent again.
 *
 * @example const { save, saving, progress } = useSaveProduct({ form, photos, productId })
 */
export function useSaveProduct(options: {
  form: UseFormReturn<ProductFormValues>
  photos: PhotoList
  productId: string | null
  takeError?: (error: unknown) => boolean
  saveLabel?: string
}) {
  const queryClient = useQueryClient()
  const [productId, setProductId] = useState(options.productId)
  const [saving, setSaving] = useState(false)
  const [progress, setProgress] = useState<string | null>(null)

  async function prepare(): Promise<{ id: string; baseline: Product }> {
    if (productId)
      return { id: productId, baseline: await getProduct(productId) }
    const created = await createProduct(
      createProductRequest(options.form.getValues())
    )
    setProductId(created.id)
    adoptVariantIds(options.form, created)
    return { id: created.id, baseline: created }
  }

  async function runAll(
    id: string,
    baseline: Product,
    failed: { step: SaveStep | null }
  ) {
    const run: Runner = {
      productId: id,
      form: options.form,
      photos: options.photos,
      items: [...options.photos.items],
    }
    const steps = planProductSave(baseline, options.form.getValues(), run.items)
    const uploads = steps.filter((s) => s.kind === "upload-photo")
    for (const step of steps) {
      failed.step = step
      if (step.kind === "upload-photo")
        setProgress(uploadProgress(uploads.indexOf(step), uploads.length))
      await runStep(run, step)
    }
    failed.step = null
  }

  async function fail(
    error: unknown,
    step: SaveStep | null,
    id: string | null
  ) {
    if (options.takeError?.(error)) return
    if (error instanceof PhotoUploadError) {
      const message = catalogErrorMessage(error.cause, "upload-photo")
      options.photos.set((items) =>
        items.map((i) =>
          i.key === error.photoKey && i.kind === "new"
            ? { ...i, error: message }
            : i
        )
      )
      options.form.setError("root", {
        message: `${id ? "Produto salvo, mas uma foto não foi enviada" : "Uma foto não foi enviada"}: ${message} Toque em ${options.saveLabel ?? "Salvar produto"} para tentar de novo, ou remova a foto.`,
      })
      return
    }
    await placeSaveError(options.form, error, stepScope(step, id))
  }

  /** Resolves to the saved product's id, or null when something failed. */
  async function save(): Promise<string | null> {
    setSaving(true)
    const failed: { step: SaveStep | null } = { step: null }
    let id = productId
    try {
      const prepared = await prepare()
      id = prepared.id
      await runAll(prepared.id, prepared.baseline, failed)
      return prepared.id
    } catch (error) {
      await fail(error, failed.step, id)
      return null
    } finally {
      await invalidateCatalog(queryClient)
      setSaving(false)
      setProgress(null)
    }
  }

  return { save, saving, progress, productId }
}
