import { Button } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { unitCount } from "@/utils/variant-words"

import type { ChangeTransferDraft } from "../hooks/use-transfer-draft"
import type { TransferDraft } from "../utils/transfer-draft"
import { EarlierRecordNotice } from "./earlier-record-notice"

function takenWords(taken: number): string {
  return taken === 1
    ? "1 unidade desta lista já foi nela e saiu daqui."
    : `${taken} unidades desta lista já foram nela e saíram daqui.`
}

/**
 * An earlier transfer had this draft's key (`utils/transfer-sending.ts`):
 * says which units went in it and what is still to transfer.
 *
 * @example <EarlierTransferNotice draft={draft} change={change} />
 */
export function EarlierTransferNotice(props: {
  draft: TransferDraft
  change: ChangeTransferDraft
}) {
  const { draft, change } = props
  const { earlier } = draft
  if (!earlier) return null
  const amount = earlier.units === null ? "" : ` de ${unitCount(earlier.units)}`
  return (
    <EarlierRecordNotice
      title={`Uma transferência anterior${amount} já tinha sido criada, e o app não tinha avisado.`}
      isProblem
      link={{
        to: paths.stock.transfer.getHref(earlier.transferId),
        label: "Ver transferência criada",
      }}
      actions={
        <Button
          variant="ghost"
          size="lg"
          onClick={() => change((d) => ({ ...d, earlier: undefined }))}
        >
          Entendi
        </Button>
      }
    >
      {earlier.taken > 0 && <p>{takenWords(earlier.taken)}</p>}
      <p>
        {draft.codes.length > 0
          ? "O que está nesta lista ainda não foi transferido. Confira as lojas e toque em “Transferir”."
          : "Não falta transferir nenhuma unidade desta lista."}
      </p>
    </EarlierRecordNotice>
  )
}
