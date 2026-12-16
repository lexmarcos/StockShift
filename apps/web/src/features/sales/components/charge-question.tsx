import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import type { CardCharge } from "@/types/api"

/** Asked after InfinitePay's app was opened: only what she saw there counts. */
export const CHARGE_QUESTION = "Apareceu “Tudo certo” no InfinitePay?"

/**
 * The codes InfinitePay's app brought back, when they did. Worded so they
 * never read as an approval: a charge that failed can bring them too.
 *
 * @example <ChargeCodesNote charge={charge} />
 */
export function ChargeCodesNote({ charge }: { charge: CardCharge | null }) {
  const aut = charge?.codes?.aut
  return (
    // Out of the flow while empty: it must exist before it has news to tell.
    <div aria-live="polite" className="empty:absolute">
      {aut && (
        <p className="text-base">
          O InfinitePay devolveu a autorização{" "}
          <span className="font-medium">{aut}</span>. Isso sozinho não quer
          dizer que aprovou: responda pelo que apareceu na tela dele.
        </p>
      )}
    </div>
  )
}

/**
 * The two answers, alike on purpose: neither is suggested, and nothing
 * answers for her.
 *
 * @example <ChargeAnswers pending={null} onAnswer={(say) => reply(say)} />
 */
export function ChargeAnswers(props: {
  /** The answer being sent. */
  pending: "approve" | "decline" | null
  onAnswer: (answer: "approve" | "decline") => void
}) {
  const answers = [
    { say: "approve", label: "Sim, aprovou" },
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
