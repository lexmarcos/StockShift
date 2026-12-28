import { Button } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { unitCount, variantTitle } from "@/utils/variant-words"

import type { ChangeEntryDraft } from "../hooks/use-entry-draft"
import type { EntryDraft } from "../utils/entry-draft"
import {
  keepRepeated,
  repeatedUnits,
  withoutRecorded,
} from "../utils/entry-sending"
import { EarlierRecordNotice } from "./earlier-record-notice"

/** What the earlier entry means for the lines here, once nothing is left to decide. */
function whatIsLeft(draft: EntryDraft): string {
  if (draft.items.length === 0)
    return "Não falta dar entrada em nenhum item desta tela."
  if (draft.earlier?.units === null)
    return "Os itens desta tela não entraram agora. O app não conseguiu ler a entrada anterior: abra-a e tire daqui o que já estiver nela."
  return "O que está nesta tela ainda não entrou. Confira e registre a entrada."
}

/**
 * An earlier entry had this draft's key (`utils/entry-sending.ts`). Products
 * in both may be the same units, entered already, or more of them: she says
 * which, and nothing is sent before that.
 *
 * @example <EarlierEntryNotice draft={draft} change={change} isProblem={showReview} />
 */
export function EarlierEntryNotice(props: {
  draft: EntryDraft
  change: ChangeEntryDraft
  /** "Registrar entrada" is waiting on it (not a field still to fix). */
  isProblem: boolean
}) {
  const { draft, change } = props
  const { earlier } = draft
  if (!earlier) return null
  const repeated = repeatedUnits(draft)
  const amount = earlier.units === null ? "" : ` de ${unitCount(earlier.units)}`
  return (
    <EarlierRecordNotice
      title={`Uma entrada anterior${amount} já tinha sido registrada, e o app não tinha avisado.`}
      isProblem={props.isProblem}
      link={{
        to: paths.stock.entry.getHref(earlier.entryId),
        label: "Ver entrada e etiquetas",
      }}
      actions={
        repeated.length > 0 ? (
          <>
            <Button size="lg" onClick={() => change(withoutRecorded)}>
              Já entraram, tirar daqui
            </Button>
            <Button
              variant="outline"
              size="lg"
              onClick={() => change(keepRepeated)}
            >
              São outras, manter
            </Button>
          </>
        ) : (
          <Button
            variant="ghost"
            size="lg"
            onClick={() => change((d) => ({ ...d, earlier: undefined }))}
          >
            Entendi
          </Button>
        )
      }
    >
      {repeated.length > 0 ? (
        <>
          <p>Ela já tem unidades de produtos que estão nesta tela:</p>
          <ul aria-label="Já entraram" className="flex flex-col gap-1">
            {repeated.map(({ item, units }) => (
              <li key={item.id}>
                {variantTitle(item.variant)}: {unitCount(units)}
              </li>
            ))}
          </ul>
          <p>São as mesmas unidades, ou chegaram outras?</p>
        </>
      ) : (
        <p>{whatIsLeft(draft)}</p>
      )}
    </EarlierRecordNotice>
  )
}
