import { useQueryClient } from "@tanstack/react-query"
import { useCallback } from "react"

import { useShowToast } from "@/lib/toasts"
import type { Product, Variant } from "@/types/api"

import { invalidateCatalog } from "../api/invalidate-catalog"
import {
  setProductArchived,
  useSetProductArchived,
} from "../api/set-product-archived"
import {
  setVariantArchived,
  useSetVariantArchived,
} from "../api/set-variant-archived"
import {
  catalogErrorMessage,
  type CatalogAction,
} from "../utils/describe-catalog-error"

/** Archiving can hit "last active variant"; unarchiving, the label rules. */
function variantAction(archived: boolean): CatalogAction {
  return archived ? "archive-variant" : "unarchive-variant"
}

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
    async (
      run: () => Promise<unknown>,
      title: string,
      action: CatalogAction
    ) => {
      try {
        await run()
        notify({ tone: "success", title })
      } catch (error) {
        notify({
          tone: "error",
          title: catalogErrorMessage(error, action),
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
                  archived ? "Produto reativado" : "Produto arquivado",
                  "archive-product"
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
                  archived ? `${name} reativada` : `${name} arquivada`,
                  variantAction(!archived)
                ),
            },
          }),
        onError: (error) =>
          notify({
            tone: "error",
            title: catalogErrorMessage(error, variantAction(archived)),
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
