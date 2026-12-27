import { Alert02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useEffect, useId, useState } from "react"

import { RadioButtons } from "@/components/form/radio-buttons"
import { buttonVariants } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useChargeServices } from "@/features/sales/components/charge-services"
import { infinitePayLink } from "@/features/sales/utils/charge-link"

import { momentWords, returnOutcome, SAID_WORDS } from "./result-text"
import {
  newTestOrderId,
  readTestOrderId,
  TEST_AMOUNT_CENTS,
  type Scenario,
} from "./scenarios"
import type { Attempt, TestReturn } from "./test-memory"

const SAID_OPTIONS = [
  { value: "approved", label: SAID_WORDS.approved },
  { value: "declined", label: SAID_WORDS.declined },
  { value: "cancelled", label: SAID_WORDS.cancelled },
  { value: "other", label: SAID_WORDS.other },
] as const

const PAGE_OPTIONS = [
  { value: "shown", label: "Abriu" },
  { value: "none", label: "Não abriu" },
  { value: "blank", label: "Não carregou" },
] as const

type Mark = (orderId: string, answer: Partial<Attempt>) => void

/**
 * One scenario: how to do it, the link that starts it, and its tries right
 * there, where the tester lands on the way back.
 *
 * @example <ScenarioCard scenario={SCENARIOS[1]} attempts={attempts} returns={returns} onOpen={open} onMark={mark} />
 */
export function ScenarioCard(props: {
  scenario: Scenario
  /** Newest first. */
  attempts: readonly Attempt[]
  returns: readonly TestReturn[]
  /** False when that `order_id` already left. */
  onOpen: (orderId: string) => boolean
  onMark: Mark
}) {
  const { scenario, attempts } = props
  const { onPhone } = useChargeServices()
  const id = useId()
  const last = attempts[0] && readTestOrderId(attempts[0].orderId)
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-3 rounded-2xl border p-4"
    >
      <h2 id={id} className="text-lg font-medium">
        {scenario.name}
      </h2>
      <p className="text-base text-muted-foreground">{scenario.how}</p>
      {onPhone && (
        <OpenTest
          scenario={scenario}
          attempt={(last?.attempt ?? 0) + 1}
          onOpen={props.onOpen}
        />
      )}
      {attempts.map((attempt) => (
        <AttemptMarks
          key={attempt.orderId}
          attempt={attempt}
          returns={props.returns}
          onMark={props.onMark}
        />
      ))}
    </section>
  )
}

// As in a sale (use-charge-flow.ts): the address can't change under the tap,
// and the second tap of a double tap must open nothing.
const LEAVING_MS = 600

/** A real link, ready before the tap: iPhones open another app no other way. */
function OpenTest(props: {
  scenario: Scenario
  attempt: number
  /** False when that `order_id` already left. */
  onOpen: (orderId: string) => boolean
}) {
  const { scenario, attempt } = props
  const { origin } = useChargeServices()
  const [orderRef, setOrderRef] = useState(() =>
    newTestOrderId(scenario.code, attempt)
  )
  const [leaving, setLeaving] = useState(false)
  useEffect(() => {
    if (!leaving) return undefined
    const timer = setTimeout(() => {
      setOrderRef(newTestOrderId(scenario.code, attempt))
      setLeaving(false)
    }, LEAVING_MS)
    return () => clearTimeout(timer)
  }, [leaving, scenario.code, attempt])
  const href = infinitePayLink(
    {
      orderRef,
      method: scenario.method,
      amountCents: TEST_AMOUNT_CENTS,
      installments: 1,
    },
    origin,
    paths.account.infinitePayTestReturn.getHref()
  )
  return (
    <a
      href={href}
      className={buttonVariants({ variant: "outline", size: "lg" })}
      onClick={(event) => {
        if (leaving || !props.onOpen(orderRef)) return event.preventDefault()
        setLeaving(true)
      }}
    >
      Abrir InfinitePay: R$ 1,00
      <span className="sr-only">, {scenario.name}</span>
    </a>
  )
}

function AttemptMarks(props: {
  attempt: Attempt
  returns: readonly TestReturn[]
  onMark: Mark
}) {
  const { attempt } = props
  const outcome = returnOutcome(attempt, props.returns)
  const arrivedHere = props.returns.some(
    ({ reading }) => reading.testOrderId === attempt.orderId
  )
  return (
    <div className="flex flex-col gap-3 border-t pt-3">
      <div className="flex flex-col gap-1">
        <h3 className="text-base font-medium">
          Tentativa {readTestOrderId(attempt.orderId)?.attempt}
        </h3>
        <p className="text-sm text-muted-foreground">
          Saiu em {momentWords(attempt.openedAt)}
          {attempt.backAt && `, voltou em ${momentWords(attempt.backAt)}`}
        </p>
        <p className="flex items-center gap-2 text-base font-medium">
          {outcome.came === "no" && (
            <HugeiconsIcon icon={Alert02Icon} className="size-5" aria-hidden />
          )}
          {outcome.words}
        </p>
      </div>
      <RadioButtons
        label="O que apareceu no InfinitePay?"
        options={SAID_OPTIONS}
        value={attempt.said}
        onChange={(said) => props.onMark(attempt.orderId, { said })}
      />
      {!arrivedHere && (
        <RadioButtons
          label="A página de volta abriu sozinha?"
          options={PAGE_OPTIONS}
          value={attempt.page}
          onChange={(page) => props.onMark(attempt.orderId, { page })}
        />
      )}
    </div>
  )
}
