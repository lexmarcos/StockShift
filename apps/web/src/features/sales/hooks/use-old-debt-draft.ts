import { useState } from "react"

import { ApiError } from "@/lib/api-client"
import { outcomeUnknown } from "@/lib/outcome-unknown"
import type { Customer, OldDebtView } from "@/types/api"
import { randomUuid } from "@/utils/random-uuid"

import { useCreateCustomer } from "../api/create-customer"
import { useRecordOldDebt } from "../api/record-old-debt"
import type { CardPerson } from "../api/suggest-customers"
import { keyTaken } from "../utils/describe-old-debt-error"
import {
  cardCustomerErrorMessage,
  recordDebtErrorMessage,
} from "../utils/describe-sales-error"
import type { DebtOwner, OldDebtFacts } from "../utils/old-debt-draft"

const UNCERTAIN_DEBT =
  "Não deu para confirmar se a dívida foi registrada. Toque em “Tentar de novo”: se ela já foi registrada, não se repete."

/** `POST /customers` has no key: only a look at the list tells whether it worked. */
const UNCERTAIN_CUSTOMER =
  "Não deu para confirmar se o cadastro foi feito. Procure a pessoa na lista: se ela já aparece, escolha; se não, cadastre de novo."

/** Answers that come before the API looks for the key: they settle nothing. */
const BEFORE_THE_KEY = new Set([401, 403, 429])

/**
 * Whether the debt may exist after this failure. After a lost answer, one
 * the API gives before reading the key leaves it as unknown as it was.
 *
 * @example stillUncertain(new ApiError(429, "too many", null), true) // true
 */
export function stillUncertain(error: unknown, before: boolean): boolean {
  if (outcomeUnknown(error)) return true
  return before && error instanceof ApiError && BEFORE_THE_KEY.has(error.status)
}

type Config = {
  storeId: string
  onRecorded: (debt: OldDebtView) => void
  /** The card's person now exists: a retry must record on them. */
  onRegistered?: (customer: Customer) => void
  /** Registering them had no answer: she has to look before trying again. */
  onUnknownCustomer?: () => void
}

/**
 * Records one old debt, registering its customer first when they are new.
 * One idempotency key per draft (mount), kept over every retry, so a lost
 * answer never makes two; it changes only when the API says another
 * request owns it. While `uncertain`, only the same send may go again.
 *
 * @example const { send, pending, uncertain, failure } = useOldDebtDraft({ storeId, onRecorded })
 */
export function useOldDebtDraft(config: Config) {
  const [key, setKey] = useState(randomUuid)
  const [uncertain, setUncertain] = useState(false)
  const [registered, setRegistered] = useState<Customer | null>(null)
  const create = useCreateCustomer()
  const record = useRecordOldDebt()

  const recordOn = (customer: Customer, facts: OldDebtFacts) =>
    record.mutate(
      {
        customerId: customer.id,
        store_id: config.storeId,
        idempotency_key: key,
        ...facts,
      },
      {
        onSuccess: config.onRecorded,
        onError: (error) => {
          setUncertain(stillUncertain(error, uncertain))
          if (keyTaken(error)) setKey(randomUuid())
        },
      }
    )
  const register = (person: CardPerson, facts: OldDebtFacts) =>
    create.mutate(person, {
      onSuccess: (customer) => {
        setRegistered(customer)
        config.onRegistered?.(customer)
        recordOn(customer, facts)
      },
      onError: (error) => {
        if (outcomeUnknown(error)) config.onUnknownCustomer?.()
      },
    })
  const clear = () => {
    record.reset()
    create.reset()
  }
  const send = (owner: DebtOwner, facts: OldDebtFacts) => {
    clear()
    if (owner.kind === "registered") recordOn(owner.customer, facts)
    else register(owner.person, facts)
  }
  const sentTo = record.variables?.customerId
  return {
    send,
    /** Forgets the last failure: what it was about changed. */
    clear,
    uncertain,
    pending: create.isPending || record.isPending,
    failure: failureWords({
      uncertain,
      customer: create.error,
      debt: record.error,
      registered: registered?.id === sentTo ? registered : null,
    }),
  }
}

function failureWords(state: {
  uncertain: boolean
  customer: Error | null
  debt: Error | null
  registered: Customer | null
}): string | null {
  if (state.customer)
    return outcomeUnknown(state.customer)
      ? UNCERTAIN_CUSTOMER
      : cardCustomerErrorMessage(state.customer)
  if (!state.debt) return null
  const what = state.uncertain
    ? UNCERTAIN_DEBT
    : recordDebtErrorMessage(state.debt)
  return state.registered
    ? `${state.registered.name} já está em Clientes, mas falta a dívida. ${what}`
    : what
}
