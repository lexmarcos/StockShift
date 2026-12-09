import { useId, useState } from "react"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { MoneyInput } from "@/components/form/money-input"
import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"
import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { useShowToast } from "@/lib/toasts"
import type { StoreRef } from "@/types/api"
import {
  formatAmount,
  formatBrl,
  moneyErrorMessage,
  parseBrlToCents,
} from "@/utils/money"

import { useSetStorePrice } from "../api/set-store-price"
import { inventoryErrorMessage } from "../utils/describe-inventory-error"

/**
 * "Preço desta loja": the variant's price in one store, or "Usar o preço
 * padrão" (the catalog's) when it has its own. Both are recorded in the
 * price history.
 *
 * @example <StorePriceOverlay {...overlay} store={store} variantId={id} subject="Kaiak · 25 ml" … />
 */
export function StorePriceOverlay({
  store,
  variantId,
  subject,
  priceCents,
  defaultPriceCents,
  overridden,
  ...overlay
}: OverlayTaskProps & {
  store: StoreRef
  variantId: string
  subject: string
  priceCents: number
  defaultPriceCents: number
  overridden: boolean
}) {
  const id = useId()
  const notify = useShowToast()
  const [text, setText] = useState(formatAmount(priceCents))
  const [problem, setProblem] = useState<string | null>(null)
  const save = useSetStorePrice({
    mutationConfig: {
      onSuccess: (_, { cents }) => {
        notify({
          tone: "success",
          title:
            cents === null
              ? `${store.name} voltou ao preço padrão`
              : `Preço em ${store.name}: ${formatBrl(cents)}`,
        })
        overlay.onOpenChange(false)
      },
    },
  })
  const submit = () => {
    const parsed = parseBrlToCents(text)
    if (!parsed.ok) return setProblem(moneyErrorMessage(parsed.reason))
    setProblem(null)
    save.mutate({ storeId: store.id, variantId, cents: parsed.cents })
  }
  return (
    <ResponsiveOverlay
      {...overlay}
      title={`Preço em ${store.name}`}
      description={subject}
      footer={
        <>
          <PendingButton
            pending={save.isPending && save.variables.cents !== null}
            label="Salvar preço desta loja"
            pendingLabel="Salvando preço"
            onClick={submit}
          />
          {overridden && (
            <Button
              variant="outline"
              size="lg"
              disabled={save.isPending}
              onClick={() =>
                save.mutate({ storeId: store.id, variantId, cents: null })
              }
            >
              Usar o preço padrão ({formatBrl(defaultPriceCents)})
            </Button>
          )}
        </>
      }
    >
      <form
        noValidate
        className="flex flex-col gap-4 pb-4"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <Field data-invalid={problem !== null}>
          <FieldLabel htmlFor={id}>Preço desta loja</FieldLabel>
          <MoneyInput
            id={id}
            aria-invalid={problem !== null}
            aria-describedby={`${id}-hint`}
            value={text}
            onChange={setText}
          />
          {problem ? (
            <FieldError id={`${id}-hint`}>{problem}</FieldError>
          ) : (
            <FieldDescription id={`${id}-hint`}>
              Preço padrão: {formatBrl(defaultPriceCents)}
            </FieldDescription>
          )}
        </Field>
        {save.isError && (
          <ErrorAlert message={inventoryErrorMessage(save.error)} />
        )}
      </form>
    </ResponsiveOverlay>
  )
}
