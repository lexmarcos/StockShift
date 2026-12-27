import { z } from "zod"

import { api } from "@/lib/api-client"
import type { OldDebtRequest, OldDebtView } from "@/types/api"
import { parseBrlToCents } from "@/utils/money"

import { dayRangeWords } from "../utils/business-day"
import {
  EARLIEST_OLD_DEBT_DAY,
  isOldDebtDay,
  latestDueOn,
} from "../utils/old-debt-days"
import { oldDebtSchema } from "./schemas"
import {
  useSalesMutation,
  type SalesMutationConfig,
} from "./use-sales-mutation"

export type RecordOldDebtInput = OldDebtRequest & { customerId: string }

function amountMessage(text: string): string | null {
  const parsed = parseBrlToCents(text)
  if (parsed.ok)
    return parsed.cents > 0 ? null : "Informe um valor maior que zero."
  if (parsed.reason === "empty") return "Informe quanto falta pagar."
  if (parsed.reason === "too-large") return "O limite é R$ 999.999,99."
  return "Valor inválido. Use só números, como 150,00."
}

/**
 * An old debt typed by hand, checked against `today` (the company's day):
 * the API's rules, in pt-BR. The deadline and the note may stay blank.
 *
 * @example oldDebtInputSchema("2026-12-27").safeParse({ amount: "150,00", asOf: "2026-12-21", dueOn: "", note: "" }).success // true
 */
export function oldDebtInputSchema(today: string) {
  const latestDue = latestDueOn(today)
  return z.object({
    amount: z.string().check((field) => {
      const message = amountMessage(field.value)
      if (message)
        field.issues.push({ code: "custom", message, input: field.value })
    }),
    asOf: z
      .string()
      .refine(
        (day) => isOldDebtDay(day, today),
        dayRangeWords(EARLIEST_OLD_DEBT_DAY, today)
      ),
    dueOn: z
      .string()
      .refine(
        (day) => day === "" || isOldDebtDay(day, latestDue),
        dayRangeWords(EARLIEST_OLD_DEBT_DAY, latestDue)
      ),
    note: z
      .string()
      .max(500, "A observação passa de 500 caracteres. Encurte o texto."),
  })
}

export type OldDebtInput = z.infer<ReturnType<typeof oldDebtInputSchema>>

/**
 * `POST /customers/{id}/old-debts` (`sales.cancel`): what the customer
 * already owed on a paper card. The same idempotency key again answers 200
 * with the same old debt; another one in the same store is a 409.
 */
export function recordOldDebt({
  customerId,
  ...request
}: RecordOldDebtInput): Promise<OldDebtView> {
  return api.postFor(
    `/customers/${encodeURIComponent(customerId)}/old-debts`,
    request,
    oldDebtSchema
  )
}

/** @example useRecordOldDebt().mutate({ customerId, store_id, idempotency_key, opening_cents: 15000, amount_cents: 15000, as_of: "2026-12-21", lines: [] }) */
export function useRecordOldDebt({
  mutationConfig,
}: {
  mutationConfig?: SalesMutationConfig<OldDebtView, RecordOldDebtInput>
} = {}) {
  return useSalesMutation(recordOldDebt, mutationConfig)
}
