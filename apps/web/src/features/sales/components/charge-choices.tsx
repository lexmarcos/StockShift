import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"

export type ChargeChoice = {
  label: string
  /** What it does, under the button. */
  hint: string
  pending?: boolean
  onChoose: () => void
}

/**
 * Ways out of a charge, each a button with what it means: the consequence
 * is read before the tap, and none is suggested.
 *
 * @example <ChargeChoices disabled={pending} choices={[{ label: "Já devolvi o dinheiro", hint: "…", onChoose: refund }]} />
 */
export function ChargeChoices(props: {
  choices: readonly ChargeChoice[]
  disabled: boolean
}) {
  return (
    <ul className="flex flex-col gap-4">
      {props.choices.map((choice) => (
        <li key={choice.label} className="flex flex-col gap-1">
          <Button
            variant="outline"
            size="lg"
            disabled={props.disabled}
            aria-busy={choice.pending}
            onClick={choice.onChoose}
          >
            {choice.pending && <Spinner data-icon="inline-start" />}
            {choice.label}
          </Button>
          <p className="text-sm text-muted-foreground">{choice.hint}</p>
        </li>
      ))}
    </ul>
  )
}

export const REFUND_CHOICE = {
  label: "Já devolvi o dinheiro",
  hint: "Devolva antes no app do InfinitePay. Aqui só fica anotado, e não dá para desfazer.",
}

export const DECLINE_CHOICE = {
  label: "Na verdade não aprovou",
  hint: "O cartão não foi cobrado: a resposta estava errada.",
}
