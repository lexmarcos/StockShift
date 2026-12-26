import { useQueryClient } from "@tanstack/react-query"
import { useEffect, useState } from "react"

import { useEntryProduct } from "@/features/catalog/hooks/use-entry-product"
import { entryVariation } from "@/features/catalog/utils/entry-product-form"
import type { CatalogLookup } from "@/features/inventory/catalog-lookup"
import { loadEntryDraft } from "@/features/inventory/utils/entry-draft"
import {
  missedReads,
  type RegisteredLineValues,
} from "@/features/inventory/utils/entry-missed-codes"
import { itemProblems } from "@/features/inventory/utils/entry-request"
import { useFocusFirstProblem } from "@/hooks/use-focus-first-problem"
import { useUser } from "@/lib/auth"
import { deviceStorage } from "@/lib/device-storage"
import type { VariantRef } from "@/types/api"

import { useCatalogLookup } from "../use-catalog-lookup"
import {
  loadRegistration,
  saveRegistration,
  type RegistrationOrigin,
  type SavedRegistration,
} from "./saved-registration"
import {
  createdVariant,
  useCheckOnOpen,
  useFinishRegistration,
  type CreatedProduct,
  type FinishRegistration,
} from "./use-finish-registration"

type EntryProduct = ReturnType<typeof useEntryProduct>

/** A 409: the code went to `variant` meanwhile (null when it can't be read). */
export type TakenCode = { variant: VariantRef | null }

/** The page's button, also named by the messages that ask to press it again. */
export const SUBMIT_LABEL = "Cadastrar e incluir na entrada"

const NOT_FOUND_AFTER_SAVE = `O produto foi cadastrado, mas não consegui buscá-lo para a entrada. Toque em ${SUBMIT_LABEL} de novo.`

/** Keeps the half-typed registration on the device after every change. */
function useKeepRegistration(options: {
  origin: RegistrationOrigin
  product: EntryProduct
  line: RegisteredLineValues
  hadPhoto: boolean
  enabled: boolean
  isDone: () => boolean
}) {
  const user = useUser()
  const { origin, product, line, hadPhoto, enabled, isDone } = options
  const { form, productId } = product
  useEffect(() => {
    if (!enabled) return undefined
    const keep = () => {
      if (isDone()) return
      const values = form.getValues()
      const kept: SavedRegistration = {
        origin,
        values,
        line,
        hadPhoto,
        productId,
      }
      saveRegistration(deviceStorage(), user.user_id, kept)
    }
    keep()
    const typing = form.watch(keep)
    return () => typing.unsubscribe()
  }, [form, origin, line, hadPhoto, productId, enabled, isDone, user])
}

function lineIsReady(line: RegisteredLineValues): boolean {
  return Object.keys(itemProblems(line)).length === 0
}

/**
 * "Cadastrar e incluir na entrada": the line's fields and the product's
 * are checked first (an empty cost must not create a product), then the
 * product is saved and its line written; a barcode someone took meanwhile
 * becomes "Usar este produto".
 */
function useSubmitRegistration(options: {
  product: EntryProduct
  line: RegisteredLineValues
  lookup: CatalogLookup
  code: string | null
  finish: FinishRegistration
}) {
  const queryClient = useQueryClient()
  const [attempt, setAttempt] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [taken, setTaken] = useState<TakenCode | null>(null)
  const { product, line, lookup, code, finish } = options
  const saveAndFinish = async () => {
    const outcome = await product.save()
    if (outcome.kind === "failed") return
    if (outcome.kind === "taken") {
      const owner = await lookup.findBarcode(outcome.code).catch(() => null)
      return setTaken({ variant: owner })
    }
    const variant = await createdVariant(queryClient, outcome, code)
    if (variant) return finish(variant, "registered", line)
    product.form.setError("root", { message: NOT_FOUND_AFTER_SAVE })
  }
  const submit = async () => {
    const formOk = await product.form.trigger()
    setAttempt((n) => n + 1)
    if (!formOk || !lineIsReady(line)) return
    setSubmitting(true)
    setTaken(null)
    try {
      await saveAndFinish()
    } finally {
      setSubmitting(false)
    }
  }
  const container = useFocusFirstProblem<HTMLFormElement>(attempt)
  return { submit, submitting, taken, checked: attempt > 0, container }
}

function firstLine(reads: number): RegisteredLineValues {
  return { quantity: Math.max(reads, 1), cost: "", expiry: "", lotCode: "" }
}

/** What a reload interrupted: the product was created, its line not written. */
function createdBefore(saved: SavedRegistration): CreatedProduct | null {
  if (saved.productId === null) return null
  const { variants } = saved.values
  const { index } = entryVariation(variants, saved.origin.code)
  return { productId: saved.productId, variantId: variants[index]?.id }
}

/**
 * Everything "Produto novo" does, composed from the catalog (the
 * product form, the photo reading, the save) and the inventory (the
 * line's fields, the entry saved on the device): what she left typed for
 * this code comes back, the line starts with the code's reads, and the
 * page finishes by itself when the code already has a product.
 *
 * @example const registration = useEntryRegistration({ code, name: "" }, false)
 */
export function useEntryRegistration(
  start: RegistrationOrigin,
  resume: boolean
) {
  const user = useUser()
  const lookup = useCatalogLookup()
  const [origin] = useState(start)
  const [saved] = useState(() =>
    loadRegistration(deviceStorage(), user.user_id, origin)
  )
  const [reads] = useState(() =>
    origin.code === null
      ? 0
      : missedReads(loadEntryDraft(deviceStorage(), user.user_id), origin.code)
  )
  const product = useEntryProduct({
    origin,
    kept: saved?.values ?? null,
    saveLabel: SUBMIT_LABEL,
  })
  const [line, setLine] = useState(() => saved?.line ?? firstLine(reads))
  const [created] = useState(() => saved && createdBefore(saved))
  const { finish, isDone } = useFinishRegistration({
    code: origin.code,
    resume,
  })
  const checking = useCheckOnOpen({
    lookup,
    code: origin.code,
    created,
    line: saved?.line,
    finish,
  })
  const photos = product.photos.items.length
  const photoLost = saved?.hadPhoto === true && photos === 0
  useKeepRegistration({
    origin,
    product,
    line,
    hadPhoto: photoLost || photos > 0,
    enabled: !checking,
    isDone,
  })
  const submission = useSubmitRegistration({
    product,
    line,
    lookup,
    code: origin.code,
    finish,
  })
  return {
    code: origin.code,
    reads,
    product,
    line,
    setLine,
    checking,
    photoLost,
    submission,
    finish,
  }
}
