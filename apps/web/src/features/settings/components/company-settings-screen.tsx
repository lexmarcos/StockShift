import { useId, useState } from "react"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { QueryPage } from "@/components/feedback/query-page"
import { RollFormatPreview } from "@/components/labels/roll-format-preview"
import type { UnitsPerRollLabel } from "@/components/labels/roll-label-setting"
import { Page } from "@/components/layouts/page"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Spinner } from "@/components/ui/spinner"
import { useUnsavedChanges } from "@/components/unsaved-changes/use-unsaved-changes"
import { paths } from "@/config/paths"
import { useCompanySettings } from "@/lib/company-settings"
import { useShowToast } from "@/lib/toasts"
import type { CompanySettings } from "@/types/api"

import { useUpdateCompanySettings } from "../api/update-company-settings"
import { settingsErrorMessage } from "../utils/describe-settings-error"
import { CompanyLogoSection } from "./company-logo-section"

const BACK = { to: paths.account.root.getHref(), label: "Conta" }

type FormatChoice = {
  units: UnitsPerRollLabel
  title: string
  description: string
}

const FORMATS: readonly FormatChoice[] = [
  {
    units: 1,
    title: "1 etiqueta por unidade (padrão)",
    description: "Código, produto e validade em cada etiqueta do rolo.",
  },
  {
    units: 2,
    title: "2 por etiqueta (cortar ao meio)",
    description:
      "Metade do rolo: cada etiqueta leva duas unidades, com código e validade. Corte na linha tracejada antes de colar.",
  },
]

function savedUnits(settings: CompanySettings): UnitsPerRollLabel {
  return settings.units_per_roll_label === 2 ? 2 : 1
}

/** One choice as a card: the whole card is the target (thumb-sized). */
function FormatCard({ choice }: { choice: FormatChoice }) {
  const id = useId()
  // Named by its title alone; the explanation is its description (the
  // whole card's text would make a long name for a screen reader).
  return (
    <FieldLabel htmlFor={id}>
      <Field orientation="horizontal">
        <FieldContent className="min-w-0 gap-2">
          <FieldTitle id={`${id}-title`}>{choice.title}</FieldTitle>
          <FieldDescription id={`${id}-description`}>
            {choice.description}
          </FieldDescription>
          <div className="max-w-64">
            <RollFormatPreview units={choice.units} />
          </div>
        </FieldContent>
        <RadioGroupItem
          id={id}
          value={String(choice.units)}
          aria-labelledby={`${id}-title`}
          aria-describedby={`${id}-description`}
        />
      </Field>
    </FieldLabel>
  )
}

function SaveButton(props: {
  pending: boolean
  disabled: boolean
  onClick: () => void
}) {
  return (
    <Button
      size="lg"
      disabled={props.disabled || props.pending}
      aria-busy={props.pending}
      onClick={props.onClick}
    >
      {props.pending && <Spinner data-icon="inline-start" />}
      {props.pending ? "Salvando" : "Salvar configurações"}
    </Button>
  )
}

function SettingsForm({ settings }: { settings: CompanySettings }) {
  const saved = savedUnits(settings)
  const [units, setUnits] = useState<UnitsPerRollLabel>(saved)
  const notify = useShowToast()
  const save = useUpdateCompanySettings({
    mutationConfig: {
      onSuccess: () =>
        notify({ tone: "success", title: "Configurações salvas" }),
    },
  })
  const { confirmation } = useUnsavedChanges(units !== saved)
  const headingId = useId()
  return (
    <Page
      title="Configurações"
      description="Valem para todos da empresa."
      back={BACK}
      primaryAction={
        <SaveButton
          pending={save.isPending}
          disabled={units === saved}
          onClick={() => save.mutate({ units_per_roll_label: units })}
        />
      }
    >
      <CompanyLogoSection logo={settings.logo ?? null} />
      <section aria-labelledby={headingId} className="flex flex-col gap-3">
        <h2 id={headingId} className="text-lg font-medium">
          Etiquetas na etiquetadora
        </h2>
        <p className="text-base text-muted-foreground">
          Rolo de 12 × 40 mm da Niimbot. Vale para quem imprimir etiquetas de
          entrada ou de uma unidade.
        </p>
        <RadioGroup
          aria-labelledby={headingId}
          value={String(units)}
          onValueChange={(value) => setUnits(value === "2" ? 2 : 1)}
        >
          {FORMATS.map((choice) => (
            <FormatCard key={choice.units} choice={choice} />
          ))}
        </RadioGroup>
        {save.isError && (
          <ErrorAlert message={settingsErrorMessage(save.error)} />
        )}
      </section>
      {confirmation}
    </Page>
  )
}

/**
 * Conta › Configurações (settings.manage): the company's logo, printed
 * on its receipts, and how many units go on one label of the label printer's
 * roll. Every screen that prints follows them, for everyone in the company.
 *
 * @example <CompanySettingsScreen />
 */
export function CompanySettingsScreen() {
  return (
    <QueryPage
      query={useCompanySettings()}
      title="Configurações"
      back={BACK}
      describe={settingsErrorMessage}
    >
      {(settings) => <SettingsForm settings={settings} />}
    </QueryPage>
  )
}
