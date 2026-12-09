import { useQueryClient } from "@tanstack/react-query"
import { useCallback } from "react"

import { useShowToast } from "@/lib/toasts"

import { invalidateCatalog } from "../api/invalidate-catalog"
import {
  setProductArchived,
  useSetProductArchived,
} from "../api/set-product-archived"
import {
  setVariantArchived,
  useSetVariantArchived,
} from "../api/set-variant-archived"
import type { Product, Variant } from "../types"
import { catalogErrorMessage } from "../utils/describe-catalog-error"

/**
 * Archive/unarchive without asking (it's reversible): the toast says what
 * happened and offers "Desfazer", which runs the opposite call.
 *
 * @example const { toggleProduct, toggleVariant, pending } = useArchiveActions()
 */
export function useArchiveActions() {
  const notify = useShowToast()
  const queryClient = useQueryClient()
  const product = useSetProductArchived()
  const variant = useSetVariantArchived()

  const undo = useCallback(
    async (run: () => Promise<unknown>, title: string) => {
      try {
        await run()
        notify({ tone: "success", title })
      } catch (error) {
        notify({
          tone: "error",
          title: catalogErrorMessage(error, "archive-product"),
        })
      } finally {
        await invalidateCatalog(queryClient)
      }
    },
    [notify, queryClient]
  )

  const toggleProduct = (target: Product) => {
    const archived = !target.archived
    product.mutate(
      { productId: target.id, archived },
      {
        onSuccess: () =>
          notify({
            tone: "success",
            title: archived ? "Produto arquivado" : "Produto reativado",
            action: {
              label: "Desfazer",
              onAction: () =>
                void undo(
                  () =>
                    setProductArchived({
                      productId: target.id,
                      archived: !archived,
                    }),
                  archived ? "Produto reativado" : "Produto arquivado"
                ),
            },
          }),
        onError: (error) =>
          notify({
            tone: "error",
            title: catalogErrorMessage(error, "archive-product"),
          }),
      }
    )
  }

  const toggleVariant = (target: Variant) => {
    const archived = !target.archived
    const name = target.label ? `Variação ${target.label}` : "Variação"
    variant.mutate(
      { variantId: target.id, archived },
      {
        onSuccess: () =>
          notify({
            tone: "success",
            title: archived ? `${name} arquivada` : `${name} reativada`,
            action: {
              label: "Desfazer",
              onAction: () =>
                void undo(
                  () =>
                    setVariantArchived({
                      variantId: target.id,
                      archived: !archived,
                    }),
                  archived ? `${name} reativada` : `${name} arquivada`
                ),
            },
          }),
        onError: (error) =>
          notify({
            tone: "error",
            title: catalogErrorMessage(error, "archive-variant"),
          }),
      }
    )
  }

  return {
    toggleProduct,
    toggleVariant,
    productPending: product.isPending,
    pendingVariantId: variant.isPending ? variant.variables.variantId : null,
  }
}
