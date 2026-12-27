import { Alert02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useState } from "react"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { Page } from "@/components/layouts/page"
import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import { Button } from "@/components/ui/button"
import { useUnsavedChanges } from "@/components/unsaved-changes/use-unsaved-changes"
import { useFocusFirstProblem } from "@/hooks/use-focus-first-problem"
import type { WayBack } from "@/hooks/use-way-back"
import { useUser } from "@/lib/auth"
import { hasPermission, PERMISSIONS } from "@/lib/authorization"
import type { Customer, Store } from "@/types/api"
import { formatDay } from "@/utils/expiry"
import { formatBrl } from "@/utils/money"

import { useOldDebtDraft } from "../hooks/use-old-debt-draft"
import { useOldDebtRecorded } from "../hooks/use-old-debt-recorded"
import {
  cardLines,
  questionWords,
  type OldDebtCard,
} from "../utils/old-debt-card"
import { cardFacts, sameName, type DebtOwner } from "../utils/old-debt-draft"
import { formatPhone } from "../utils/phone"
import { CardOwnerField } from "./card-owner-field"
import { OldDebtLines } from "./old-debt-lines"

type Props = {
  title: string
  back: WayBack
  card: OldDebtCard
  store: Store
  /** The page's customer; null asks whose card it is. */
  customer: Customer | null
  onOtherFile: () => void
}

/** Something that doesn't match, to look at before going on; it stops nothing. */
function Mismatch({ children }: { children: string }) {
  return (
    <p className="flex items-start gap-3 rounded-2xl border px-4 py-3 text-base font-medium">
      <HugeiconsIcon
        icon={Alert02Icon}
        className="mt-0.5 size-5 shrink-0"
        aria-hidden
      />
      {children}
    </p>
  )
}

function Mismatches({ card, store, customer }: Props) {
  const otherStore = card.store !== null && !sameName(card.store, store.name)
  const otherName =
    customer !== null && !sameName(card.customer.name, customer.name)
  return (
    <>
      {otherStore && (
        <Mismatch>
          {`A ficha é da loja ${card.store}, mas você está em ${store.name}: a dívida vai ficar em ${store.name}. Se não for isso, troque de loja antes de registrar.`}
        </Mismatch>
      )}
      {otherName && (
        <Mismatch>
          {`A ficha está no nome de ${card.customer.name}, e a dívida vai para ${customer.name}. Confira se é a mesma pessoa.`}
        </Mismatch>
      )}
    </>
  )
}

function CardFacts({ card, store }: { card: OldDebtCard; store: Store }) {
  const { phone } = card.customer
  const facts = [
    ["Nome na ficha", card.customer.name],
    ["Telefone", phone ? formatPhone(phone) : "Não está na ficha"],
    ["Loja", store.name],
    ["Saldo", formatBrl(card.balance_cents)],
    ["Data do saldo", formatDay(card.balance_date)],
    ["Prazo", card.due_on ? formatDay(card.due_on) : "Sem prazo"],
  ] as const
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-base tabular-nums">
      {facts.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd
            className={
              label === "Saldo" ? "font-medium" : "min-w-0 break-words"
            }
          >
            {value}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/** What the card holds: its lines, then the doubts that don't stop it. */
function CardContents({ card }: { card: OldDebtCard }) {
  return (
    <>
      <section aria-labelledby="card-lines" className="flex flex-col gap-3">
        <h2 id="card-lines" className="text-lg font-medium">
          Ficha
        </h2>
        <OldDebtLines
          openingCents={card.opening_cents}
          openingNote={card.opening_note}
          lines={cardLines(card)}
        />
      </section>
      {card.questions.length > 0 && (
        <section
          aria-labelledby="card-questions"
          className="flex flex-col gap-2"
        >
          <h2 id="card-questions" className="text-lg font-medium">
            Dúvidas que ficaram
          </h2>
          <p className="text-base text-muted-foreground">
            Não mudam o valor nem a pessoa.
          </p>
          <ul
            aria-labelledby="card-questions"
            className="flex list-disc flex-col gap-1 pl-5 text-base"
          >
            {card.questions.map((question, at) => (
              // Never reordered, and two may say the same.
              <li key={at}>{questionWords(question)}</li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}

/** Whose debt it is, and sending it (their registration first, if new). */
function useReview({ card, store, customer }: Props) {
  const [owner, setOwner] = useState<DebtOwner | null>(
    customer && { kind: "registered", customer }
  )
  const [attempt, setAttempt] = useState(0)
  const { allowLeaving, confirmation } = useUnsavedChanges(true)
  const draft = useOldDebtDraft({
    storeId: store.id,
    onRecorded: useOldDebtRecorded(allowLeaving),
    onRegistered: (created) =>
      setOwner({ kind: "registered", customer: created }),
    onUnknownCustomer: () => setOwner(null),
  })
  const choose = (chosen: DebtOwner) => {
    setOwner(chosen)
    draft.clear()
  }
  const submit = () => {
    if (owner) return draft.send(owner, cardFacts(card))
    setAttempt((count) => count + 1)
  }
  return {
    owner,
    choose,
    submit,
    draft,
    attempt,
    confirmation,
    problem:
      attempt > 0 && !owner && !draft.failure
        ? "Escolha de quem é a dívida."
        : null,
    locked: draft.uncertain || draft.pending,
  }
}

/**
 * A card file before anything is saved: what it says, in which store, whose
 * it is, its lines with the balance after each, and "Registrar dívida".
 * One draft per mount (key it by file): a retry never registers the person
 * or the debt twice.
 *
 * @example <OldDebtReviewPage key={file.draft} title="Importar ficha" back={back} card={card} store={store} customer={null} onOtherFile={forget} />
 */
export function OldDebtReviewPage(props: Props) {
  const review = useReview(props)
  const { draft, locked } = review
  const content = useFocusFirstProblem(review.attempt)
  const canRegister = hasPermission(useUser(), PERMISSIONS.salesCreate)
  return (
    <Page
      title={props.title}
      back={props.back}
      primaryAction={
        <PendingButton
          pending={draft.pending}
          label={draft.uncertain ? "Tentar de novo" : "Registrar dívida"}
          pendingLabel="Registrando"
          onClick={review.submit}
        />
      }
    >
      <div ref={content} className="flex flex-col gap-8">
        <Mismatches {...props} />
        <CardFacts card={props.card} store={props.store} />
        {props.customer === null && (
          <CardOwnerField
            person={props.card.customer}
            owner={review.owner}
            canRegister={canRegister}
            problem={review.problem}
            disabled={locked}
            onChange={review.choose}
          />
        )}
        <CardContents card={props.card} />
        <Button
          variant="outline"
          size="lg"
          className="self-start"
          disabled={locked}
          onClick={props.onOtherFile}
        >
          Escolher outro arquivo
        </Button>
        {draft.failure && <ErrorAlert message={draft.failure} />}
      </div>
      {review.confirmation}
    </Page>
  )
}
