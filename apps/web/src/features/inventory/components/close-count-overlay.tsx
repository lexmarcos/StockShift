import { useId, useRef, useState } from "react"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"
import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
} from "@/components/ui/field"
import { outcomeUnknown } from "@/lib/api-error-message"
import { useShowToast } from "@/lib/toasts"
import type { Count, CountMissingView } from "@/types/api"
import { unitCount } from "@/utils/variant-words"

import { useCloseCount } from "../api/close-count"
import {
  alreadySettled,
  inventoryErrorMessage,
} from "../utils/describe-inventory-error"
import { ChoiceButtons, type ButtonChoice } from "./choice-buttons"

function missingChoices(
  count: Count
): ReadonlyArray<ButtonChoice<CountMissingView>> {
  const units = unitCount(count.missing.length)
  return [
    {
      value: "write_off",
      label: "Dar baixa",
      description: `As ${units} que faltam saem do estoque de ${count.store.name} com baixa por perda.`,
    },
    {
      value: "keep",
      label: "Manter",
      description: `As ${units} continuam no estoque de ${count.store.name}. Dá para contar de novo depois.`,
    },
  ]
}

function failureMessage(error: unknown): string {
  if (outcomeUnknown(error))
    return "Não deu para confirmar se a contagem foi encerrada. Toque em “Encerrar contagem” de novo: se ela já foi encerrada, nada se repete."
  return inventoryErrorMessage(error)
}

function BringHereField(props: {
  count: Count
  others: number
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  const id = useId()
  return (
    <Field
      orientation="horizontal"
      className="min-h-8 py-1 pointer-coarse:min-h-11"
    >
      <Checkbox
        id={id}
        checked={props.checked}
        onCheckedChange={(checked) => props.onChange(checked)}
      />
      <FieldContent>
        <FieldLabel htmlFor={id}>Trazer para esta loja</FieldLabel>
        <FieldDescription>
          {props.others === 1
            ? `1 unidade lida aqui está no estoque de outra loja e passa para ${props.count.store.name}.`
            : `${unitCount(props.others)} lidas aqui estão no estoque de outras lojas e passam para ${props.count.store.name}.`}{" "}
          As de lojas que você não acessa ficam onde estão.
        </FieldDescription>
      </FieldContent>
    </Field>
  )
}

/**
 * "Encerrar contagem": records what was found for good. Missing units are
 * written off as lost ("Dar baixa") or kept ("Manter"); units read here
 * that are in stock in another of her stores can be brought here.
 * Irreversible, so focus starts on "Cancelar". A retry answered "already
 * closed" means the first try worked.
 *
 * @example <CloseCountOverlay {...overlay} count={count} />
 */
export function CloseCountOverlay({
  count,
  ...overlay
}: OverlayTaskProps & { count: Count }) {
  const notify = useShowToast()
  const cancelRef = useRef<HTMLButtonElement>(null)
  const [missing, setMissing] = useState<CountMissingView | null>(null)
  const [bringHere, setBringHere] = useState(false)
  const [tried, setTried] = useState(false)
  const others = count.unexpected.filter((u) => u.why === "other_store").length
  const missingCount = count.missing.length
  const done = () => {
    notify({ tone: "success", title: "Contagem encerrada" })
    overlay.onOpenChange(false)
  }
  const close = useCloseCount({ mutationConfig: { onSuccess: done } })
  const confirm = () => {
    setTried(true)
    if (missingCount > 0 && missing === null) return
    close.mutate(
      {
        countId: count.id,
        missing: missing ?? "keep",
        bring_here: others > 0 && bringHere,
      },
      {
        onError: (error) => {
          if (alreadySettled(error)) done()
        },
      }
    )
  }
  return (
    <ResponsiveOverlay
      {...overlay}
      initialFocus={cancelRef}
      title="Encerrar contagem?"
      description={
        missingCount > 0
          ? `Faltam ${unitCount(missingCount)} em ${count.store.name}. Depois de encerrada, a contagem não recebe mais leituras.`
          : `Nada falta em ${count.store.name}. Depois de encerrada, a contagem não recebe mais leituras.`
      }
      footer={
        <>
          <PendingButton
            variant={missing === "write_off" ? "destructive" : "default"}
            pending={close.isPending}
            label="Encerrar contagem"
            pendingLabel="Encerrando"
            onClick={confirm}
          />
          <Button
            ref={cancelRef}
            variant="outline"
            size="lg"
            onClick={() => overlay.onOpenChange(false)}
          >
            Cancelar
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-6 pb-4">
        {close.isError && !alreadySettled(close.error) && (
          <ErrorAlert message={failureMessage(close.error)} />
        )}
        {missingCount > 0 && (
          <ChoiceButtons
            legend="O que fazer com as que faltam?"
            choices={missingChoices(count)}
            value={missing}
            onChange={setMissing}
            error={
              tried && missing === null
                ? "Escolha se as que faltam têm baixa ou continuam no estoque."
                : null
            }
          />
        )}
        {others > 0 && (
          <BringHereField
            count={count}
            others={others}
            checked={bringHere}
            onChange={setBringHere}
          />
        )}
      </div>
    </ResponsiveOverlay>
  )
}
