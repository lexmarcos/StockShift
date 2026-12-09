import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useShowToast } from "@/lib/toasts"

import {
  SUGGESTED_BRANDS,
  useAddSuggestedBrands,
} from "../api/add-suggested-brands"
import {
  SUGGESTED_CATEGORIES,
  useAddSuggestedCategories,
} from "../api/add-suggested-categories"
import { useBrands } from "../api/get-brands"
import { useCategories } from "../api/get-categories"
import { catalogErrorMessage } from "../utils/describe-catalog-error"
import { joinNames } from "../utils/words"

function SuggestionButton(props: {
  label: string
  hint: string
  pending: boolean
  onClick: () => void
}) {
  return (
    <div className="flex flex-col items-start gap-1">
      <Button
        size="lg"
        variant="secondary"
        disabled={props.pending}
        aria-busy={props.pending}
        onClick={props.onClick}
      >
        {props.pending && <Spinner data-icon="inline-start" />}
        {props.label}
      </Button>
      <p className="text-sm text-muted-foreground">{props.hint}</p>
    </div>
  )
}

/**
 * Before the first product: the brands and categories she'll pick from,
 * one tap each, offered only while the list is still empty.
 *
 * @example {canManage && <SetupSuggestions />}
 */
export function SetupSuggestions() {
  const brands = useBrands()
  const categories = useCategories()
  const notify = useShowToast()
  const fail = (error: unknown) =>
    notify({ tone: "error", title: catalogErrorMessage(error, "save-brand") })
  const addBrands = useAddSuggestedBrands({
    mutationConfig: {
      onSuccess: () => notify({ tone: "success", title: "Marcas adicionadas" }),
    },
  })
  const addCategories = useAddSuggestedCategories({
    mutationConfig: {
      onSuccess: () =>
        notify({ tone: "success", title: "Categorias adicionadas" }),
    },
  })
  const needsBrands = brands.data?.length === 0
  const needsCategories = categories.data?.length === 0
  if (!needsBrands && !needsCategories) return null
  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-sm font-medium text-muted-foreground">
        Antes de cadastrar
      </h2>
      {needsBrands && (
        <SuggestionButton
          label="Adicionar marcas sugeridas"
          hint={joinNames(SUGGESTED_BRANDS)}
          pending={addBrands.isPending}
          onClick={() => addBrands.mutate(undefined, { onError: fail })}
        />
      )}
      {needsCategories && (
        <SuggestionButton
          label="Adicionar categorias sugeridas"
          hint={joinNames(SUGGESTED_CATEGORIES)}
          pending={addCategories.isPending}
          onClick={() => addCategories.mutate(undefined, { onError: fail })}
        />
      )}
    </section>
  )
}
