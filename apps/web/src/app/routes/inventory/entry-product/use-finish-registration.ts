import {
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query"
import { useCallback, useEffect, useRef } from "react"
import { useNavigate } from "react-router"

import { paths } from "@/config/paths"
import { getProductQueryOptions } from "@/features/catalog/api/get-product"
import type { CatalogLookup } from "@/features/inventory/catalog-lookup"
import {
  addRegisteredToSavedEntry,
  type RegisteredLineValues,
} from "@/features/inventory/utils/entry-missed-codes"
import { RESUME_SCANNING_STATE } from "@/features/inventory/utils/entry-scan-state"
import { useUser } from "@/lib/auth"
import { deviceStorage } from "@/lib/device-storage"
import { useShowToast } from "@/lib/toasts"
import type { VariantRef } from "@/types/api"
import { variantTitle } from "@/utils/variant-words"

import { registeredVariant } from "../../catalog/return-to-entry"
import { variantRef } from "../catalog-lookup"
import { entryLineToast, type LineSource } from "./registration-words"
import { clearRegistration } from "./saved-registration"

/** Writes a registration's line and leaves; see `useFinishRegistration`. */
export type FinishRegistration = (
  variant: VariantRef,
  source: LineSource,
  values?: RegisteredLineValues
) => void

export type RegistrationEnd = {
  finish: FinishRegistration
  /** Whether it finished (then nothing is kept on the device any more). */
  isDone: () => boolean
}

/**
 * Ends "Produto novo": the line goes into the entry saved on the device
 * (with `values`, or the code's reads; idempotent), the half-typed form is
 * forgotten, and she goes back to the entry in place of this page (back
 * mustn't reopen it), its scanner open again when she came from under the
 * camera (`resume`). It acts once (`isDone`).
 *
 * @example const { finish } = useFinishRegistration({ code, resume }); finish(batom, "registered", line)
 */
export function useFinishRegistration(options: {
  code: string | null
  resume: boolean
}): RegistrationEnd {
  const user = useUser()
  const navigate = useNavigate()
  const notify = useShowToast()
  const done = useRef(false)
  const isDone = useCallback(() => done.current, [])
  const finish: FinishRegistration = (variant, source, values) => {
    // Once: the check on open calls it from an effect that may run again.
    if (done.current) return
    done.current = true
    const storage = deviceStorage()
    const outcome = addRegisteredToSavedEntry(
      storage,
      user.user_id,
      variant,
      options.code,
      values
    )
    clearRegistration(storage, user.user_id)
    void navigate(paths.stock.newEntry.getHref(), {
      replace: true,
      state: options.resume ? RESUME_SCANNING_STATE : null,
    })
    const units = values?.quantity ?? 1
    notify(entryLineToast(source, variantTitle(variant), units, outcome))
  }
  return { finish, isDone }
}

/** What a registration created: the product and its line's variation. */
export type CreatedProduct = {
  productId: string
  variantId: string | undefined
}

/**
 * The variant a product just created brings into the entry (`variantId`;
 * without it the one with `code`, or its only one), or null when it can't
 * be read.
 *
 * @example await createdVariant(queryClient, { productId: "p-1", variantId: "v-2" }, "4006381333931")
 */
export async function createdVariant(
  queryClient: QueryClient,
  created: CreatedProduct,
  code: string | null
): Promise<VariantRef | null> {
  const product = await queryClient
    .fetchQuery(getProductQueryOptions(created.productId))
    .catch(() => null)
  if (!product) return null
  const variant =
    product.variants.find(({ id }) => id === created.variantId) ??
    registeredVariant(product, code)
  return variant ? variantRef(variant, product) : null
}

type Found = { variant: VariantRef; source: LineSource }

async function variantOnOpen(
  queryClient: QueryClient,
  lookup: CatalogLookup,
  code: string | null,
  created: CreatedProduct | null
): Promise<Found | null> {
  if (created) {
    const variant = await createdVariant(queryClient, created, code)
    if (variant) return { variant, source: "registered" }
  }
  if (code === null) return null
  const variant = await lookup.findBarcode(code)
  return variant ? { variant, source: "existing" } : null
}

/**
 * Before the form: does the code already have a product (someone else
 * registered it, or the POST went through before a reload), or did this
 * registration create one already (`created`, kept on the device)? Then
 * the line goes in at once and she goes back. Asked once per visit; a
 * failure shows the form (a duplicate then comes back as a 409).
 *
 * @example const checking = useCheckOnOpen({ lookup, code, created, line, finish })
 */
export function useCheckOnOpen(options: {
  lookup: CatalogLookup
  code: string | null
  created: CreatedProduct | null
  line: RegisteredLineValues | undefined
  finish: FinishRegistration
}): boolean {
  const queryClient = useQueryClient()
  const { lookup, code, created } = options
  const asks = code !== null || created !== null
  const found = useQuery({
    queryKey: ["entry-registration", "on-open", code, created],
    queryFn: () => variantOnOpen(queryClient, lookup, code, created),
    enabled: asks,
    retry: false,
    gcTime: 0,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  })
  const hit = found.data ?? null
  const { finish, line } = options
  useEffect(() => {
    if (hit) finish(hit.variant, hit.source, line)
  }, [hit, finish, line])
  return asks && (found.isPending || hit !== null)
}
