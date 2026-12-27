import { zodResolver } from "@hookform/resolvers/zod"
import { useId, type ReactNode } from "react"
import { useForm, type UseFormReturn } from "react-hook-form"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { FormField } from "@/components/form/form-field"
import { MoneyInput } from "@/components/form/money-input"
import { Page } from "@/components/layouts/page"
import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useUnsavedChanges } from "@/components/unsaved-changes/use-unsaved-changes"
import type { WayBack } from "@/hooks/use-way-back"
import type { Customer, Store } from "@/types/api"
import { companyToday } from "@/utils/expiry"

import { oldDebtInputSchema, type OldDebtInput } from "../api/record-old-debt"
import { useOldDebtDraft } from "../hooks/use-old-debt-draft"
import { useOldDebtRecorded } from "../hooks/use-old-debt-recorded"
import { EARLIEST_OLD_DEBT_DAY, latestDueOn } from "../utils/old-debt-days"
import { typedFacts } from "../utils/old-debt-draft"

function TypedFields(props: {
  form: UseFormReturn<OldDebtInput>
  today: string
}) {
  const { control } = props.form
  return (
    <>
      <FormField control={control} name="amount" label="Quanto falta pagar">
        {(field) => <MoneyInput {...field} />}
      </FormField>
      <FormField
        control={control}
        name="asOf"
        label="Data do saldo"
        description="O dia em que esse valor estava certo. Pagamentos recebidos a partir dele abatem da dívida."
      >
        {(field) => (
          <Input
            type="date"
            min={EARLIEST_OLD_DEBT_DAY}
            max={props.today}
            {...field}
          />
        )}
      </FormField>
      <FormField
        control={control}
        name="dueOn"
        label="Prazo (opcional)"
        description="Sem prazo, nunca aparece como atrasada."
      >
        {(field) => (
          <Input
            type="date"
            min={EARLIEST_OLD_DEBT_DAY}
            max={latestDueOn(props.today)}
            {...field}
          />
        )}
      </FormField>
      <FormField control={control} name="note" label="Observação (opcional)">
        {(field) => <Textarea maxLength={500} {...field} />}
      </FormField>
    </>
  )
}

/**
 * An old debt typed by hand on a customer: how much is still to pay, on
 * which day, an optional deadline and note. `choice` is the way to use a
 * card file instead. While the outcome is unknown only the same values may
 * go again.
 *
 * @example <OldDebtTypedPage title="Registrar dívida antiga" back={back} customer={customer} store={store} choice={null} />
 */
export function OldDebtTypedPage(props: {
  title: string
  back: WayBack
  customer: Customer
  store: Store
  choice: ReactNode
}) {
  const formId = useId()
  const today = companyToday()
  const form = useForm<OldDebtInput>({
    resolver: zodResolver(oldDebtInputSchema(today)),
    mode: "onTouched",
    defaultValues: { amount: "", asOf: today, dueOn: "", note: "" },
  })
  const { allowLeaving, confirmation } = useUnsavedChanges(
    form.formState.isDirty
  )
  const draft = useOldDebtDraft({
    storeId: props.store.id,
    onRecorded: useOldDebtRecorded(allowLeaving),
  })
  const locked = draft.uncertain || draft.pending
  const submit = (values: OldDebtInput) =>
    draft.send(
      { kind: "registered", customer: props.customer },
      typedFacts(values)
    )
  return (
    <Page
      title={props.title}
      description={`${props.customer.name} · loja ${props.store.name}`}
      back={props.back}
      primaryAction={
        <PendingButton
          form={formId}
          pending={draft.pending}
          label={draft.uncertain ? "Tentar de novo" : "Registrar dívida"}
          pendingLabel="Registrando"
        />
      }
    >
      {!locked && props.choice}
      <form
        id={formId}
        noValidate
        onSubmit={(event) => void form.handleSubmit(submit)(event)}
      >
        <fieldset disabled={locked} className="flex flex-col gap-6">
          <TypedFields form={form} today={today} />
        </fieldset>
      </form>
      {draft.failure && <ErrorAlert message={draft.failure} />}
      {confirmation}
    </Page>
  )
}
