import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import type { CardCharge } from "@/types/api"

/** Asked after InfinitePay's app was opened: only what she saw there counts. */
export const CHARGE_QUESTION = "Apareceu “Tudo certo” no InfinitePay?"

/** Why StockShift asks, in one sentence. */
export function WhyAsked() {
  return (
    <p className="text-base">
      O InfinitePay não avisa o StockShift se o cartão passou: responda pelo que
      apareceu na tela dele.
    </p>
  )
}

/**
 * The codes InfinitePay's app brought back, when they did, only to find the
 * charge there. Never worded as an approval ("autorização"): a charge that
 * failed can bring them too.
 *
 * @example <ChargeCodesNote charge={charge} />
 */
export function ChargeCodesNote({ charge }: { charge: CardCharge | null }) {
  const aut = charge?.codes?.aut
  return (
    // Out of the flow while empty: it must exist before it has news to tell.
    <div aria-live="polite" className="empty:absolute">
      {aut && (
        <p className="text-base text-muted-foreground">
          Código da cobrança no InfinitePay:{" "}
          <span className="font-medium">{aut}</span>
        </p>
      )}
    </div>
  )
}

/**
 * The two answers, alike on purpose: neither is suggested, and nothing
 * answers for her. `approveLabel` says what else "Sim" does.
 *
 * @example <ChargeAnswers approveLabel="Sim, aprovou" pending={null} onAnswer={(say) => reply(say)} />
 */
export function ChargeAnswers(props: {
  approveLabel: string
  /** The answer being sent. */
  pending: "approve" | "decline" | null
  onAnswer: (answer: "approve" | "decline") => void
}) {
  const answers = [
    { say: "approve", label: props.approveLabel },
    { say: "decline", label: "Não aprovou" },
  ] as const
  return (
    <>
      {answers.map(({ say, label }) => (
        <Button
          key={say}
          variant="outline"
          size="lg"
          disabled={props.pending !== null}
          aria-busy={props.pending === say}
          onClick={() => props.onAnswer(say)}
        >
          {props.pending === say && <Spinner data-icon="inline-start" />}
          {label}
        </Button>
      ))}
    </>
  )
}
