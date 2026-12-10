import { useRef, useState } from "react"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"
import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import { Button } from "@/components/ui/button"
import { outcomeUnknown } from "@/lib/api-error-message"
import { useShowToast } from "@/lib/toasts"
import type { Transfer, TransferMissingView } from "@/types/api"
import { unitCount } from "@/utils/variant-words"

import { useCompleteTransfer } from "../api/complete-transfer"
import {
  alreadySettled,
  inventoryErrorMessage,
} from "../utils/describe-inventory-error"
import { ChoiceButtons, type ButtonChoice } from "./choice-buttons"

function missingChoices(
  origin: string
): ReadonlyArray<ButtonChoice<TransferMissingView>> {
  return [
    {
      value: "return",
      label: "Voltam para a loja de origem",
      description: `Entram de novo no estoque de ${origin}.`,
    },
    {
      value: "lost",
      label: "Foram perdidas",
      description: `Saem do estoque de ${origin} com baixa por perda.`,
    },
  ]
}

function failureMessage(error: unknown): string {
  if (outcomeUnknown(error))
    return "Não deu para confirmar se a transferência foi concluída. Toque em “Concluir transferência” de novo: se ela já foi concluída, nada se repete."
  return inventoryErrorMessage(error)
}

/**
 * "Concluir transferência" at the destination: closes it for good. With
 * units still on their way, she says what happened to them (back to the
 * origin, or lost: a write-off there). Irreversible, so focus starts on
 * "Cancelar". A retry whose answer is "already completed" means the first
 * try worked.
 *
 * @example <CompleteTransferOverlay {...overlay} transfer={transfer} />
 */
export function CompleteTransferOverlay({
  transfer,
  ...overlay
}: OverlayTaskProps & { transfer: Transfer }) {
  const notify = useShowToast()
  const cancelRef = useRef<HTMLButtonElement>(null)
  const [missing, setMissing] = useState<TransferMissingView | null>(null)
  const [tried, setTried] = useState(false)
  const left = transfer.units.filter((u) => u.state === "in_transit").length
  const done = () => {
    notify({ tone: "success", title: "Transferência concluída" })
    overlay.onOpenChange(false)
  }
  const complete = useCompleteTransfer({ mutationConfig: { onSuccess: done } })
  const confirm = () => {
    setTried(true)
    if (left > 0 && missing === null) return
    complete.mutate(
      { transferId: transfer.id, missing: left > 0 ? missing : null },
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
      title="Concluir transferência?"
      description={
        left > 0
          ? `${unitCount(left)} ainda não ${left === 1 ? "chegou" : "chegaram"} em ${transfer.to_store.name}. Depois de concluída, a transferência não recebe mais nada.`
          : "Todas as unidades chegaram. Depois de concluída, a transferência não recebe mais nada."
      }
      footer={
        <>
          <PendingButton
            variant={missing === "lost" ? "destructive" : "default"}
            pending={complete.isPending}
            label="Concluir transferência"
            pendingLabel="Concluindo"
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
      <div className="flex flex-col gap-4 pb-4">
        {complete.isError && !alreadySettled(complete.error) && (
          <ErrorAlert message={failureMessage(complete.error)} />
        )}
        {left > 0 && (
          <ChoiceButtons
            legend={
              left === 1
                ? "O que aconteceu com ela?"
                : "O que aconteceu com elas?"
            }
            choices={missingChoices(transfer.from_store.name)}
            value={missing}
            onChange={setMissing}
            error={
              tried && missing === null
                ? "Escolha o que aconteceu com as unidades que não chegaram."
                : null
            }
          />
        )}
      </div>
    </ResponsiveOverlay>
  )
}
