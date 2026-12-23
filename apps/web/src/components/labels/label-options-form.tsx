import { useId, useMemo } from "react"

import { ResponsiveSelect } from "@/components/responsive-select/responsive-select"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"

import {
  isLabelLayoutId,
  labelsPerPage,
  offeredLayouts,
  pageCount,
} from "./label-layouts"
import { LabelPreview } from "./label-preview"
import { previewPage } from "./preview-page"
import { rollLabels, unitsOnLabels } from "./roll-pairs"
import { labelCount, type SheetRequest } from "./sheet-plan"
import type { EncoderState, LabelOptions } from "./use-label-options"

const LAYOUT_OPTIONS = offeredLayouts().map((layout) => ({
  value: layout.id,
  label: layout.name,
}))

const COUNT = new Intl.NumberFormat("pt-BR")

function plural(count: number, one: string, many: string): string {
  return `${COUNT.format(count)} ${count === 1 ? one : many}`
}

/** Sheet, positions already used, copies; then the first sheet's preview. */
export function LabelOptionsForm(props: {
  options: LabelOptions
  encoder: EncoderState
}) {
  const { options } = props
  return (
    <div className="flex flex-col gap-4 pb-4">
      <LayoutField options={options} />
      {labelsPerPage(options.layout) > 1 && (
        <NumberField
          label="Etiquetas já usadas nesta folha"
          description="A impressão começa depois delas, da esquerda para a direita, de cima para baixo."
          value={options.skipText}
          onChange={options.setSkipText}
          error={options.skipError}
        />
      )}
      <NumberField
        label="Cópias de cada etiqueta"
        value={options.copiesText}
        onChange={options.setCopiesText}
        error={options.copiesError}
      />
      {options.labelsError && <FieldError>{options.labelsError}</FieldError>}
      <FirstSheet options={options} encoder={props.encoder} />
    </div>
  )
}

function LayoutField({ options }: { options: LabelOptions }) {
  const id = useId()
  return (
    <Field>
      <FieldLabel htmlFor={id}>Folha de etiquetas</FieldLabel>
      <ResponsiveSelect
        id={id}
        placeholder="Escolha a folha"
        options={LAYOUT_OPTIONS}
        value={options.layout.id}
        onValueChange={(value) => {
          if (value && isLabelLayoutId(value)) options.setLayoutId(value)
        }}
      />
      <LayoutNote options={options} />
    </Field>
  )
}

const WHERE_TO_CHANGE = "Alterar em Conta › Configurações."

/** What the chosen layout prints, and for a roll with halves, in which format. */
function LayoutNote({ options }: { options: LabelOptions }) {
  const { layout, rollSetting } = options
  if (!layout.roll) {
    return (
      <FieldDescription>
        Imprima em tamanho real (100%), sem “Ajustar à página”.
      </FieldDescription>
    )
  }
  const one = "Uma etiqueta por unidade, direto no rolo da etiquetadora."
  if (!layout.halves) return <FieldDescription>{one}</FieldDescription>
  switch (rollSetting.status) {
    case "loading":
      return (
        <FieldDescription>Carregando o formato das etiquetas…</FieldDescription>
      )
    case "failed":
      return <SettingFailed retry={rollSetting.retry} />
    default:
      return (
        <FieldDescription>
          {options.twoPerLabel ? "2 por etiqueta · cortar ao meio." : one}
          {rollSetting.canChange ? ` ${WHERE_TO_CHANGE}` : ""}
        </FieldDescription>
      )
  }
}

function SettingFailed({ retry }: { retry: () => void }) {
  return (
    <>
      <FieldError>
        Não deu para saber o formato das etiquetas da empresa. Confira a
        internet e tente de novo.
      </FieldError>
      <Button size="lg" variant="outline" onClick={retry}>
        Tentar de novo
      </Button>
    </>
  )
}

function NumberField(props: {
  label: string
  description?: string
  value: string
  onChange: (value: string) => void
  error: string | null
}) {
  const id = useId()
  return (
    <Field data-invalid={props.error !== null || undefined}>
      <FieldLabel htmlFor={id}>{props.label}</FieldLabel>
      <Input
        id={id}
        inputMode="numeric"
        autoComplete="off"
        value={props.value}
        aria-invalid={props.error !== null}
        onChange={(event) => props.onChange(event.target.value)}
      />
      {props.description && (
        <FieldDescription>{props.description}</FieldDescription>
      )}
      {props.error && <FieldError>{props.error}</FieldError>}
    </Field>
  )
}

function FirstSheet({
  options,
  encoder,
}: {
  options: LabelOptions
  encoder: EncoderState
}) {
  const { request } = options
  const encode = encoder.status === "ready" ? encoder.encode : null
  const page = useMemo(
    () => (request && encode ? previewPage(request, encode) : undefined),
    [request, encode]
  )
  if (encoder.status === "failed") {
    return (
      <FieldError>
        Não deu para preparar as etiquetas. Recarregue a página e tente de novo.
      </FieldError>
    )
  }
  if (!request) return null
  const roll = request.layout.roll !== undefined
  const summary = previewSummary(request, options.twoPerLabel)
  const first = roll ? "da primeira etiqueta" : "da primeira folha"
  return (
    <section className="flex flex-col gap-2" aria-label="Prévia">
      <p className="text-sm text-muted-foreground">
        {summary}. Prévia {first}:
      </p>
      {page ? (
        <LabelPreview
          page={page}
          layout={request.layout}
          skip={request.skip}
          description={`Prévia ${first}: ${summary}`}
        />
      ) : (
        <Skeleton className="aspect-[210/297] w-full" />
      )}
    </section>
  )
}

/** "6 etiquetas em 1 folha", "3 etiquetas no rolo", or with halves "3 etiquetas no rolo (5 unidades, 2 por etiqueta)". */
function previewSummary(request: SheetRequest, twoPerLabel: boolean): string {
  const units = labelCount(request)
  if (!request.layout.roll) {
    const sheets = pageCount(request.layout, units, request.skip)
    return `${plural(units, "etiqueta", "etiquetas")} em ${plural(sheets, "folha", "folhas")}`
  }
  if (!twoPerLabel) return `${plural(units, "etiqueta", "etiquetas")} no rolo`
  const labels = rollLabels(request)
  const counted = unitsOnLabels(labels, labels.length)
  return `${plural(labels.length, "etiqueta", "etiquetas")} no rolo (${plural(counted, "unidade", "unidades")}, 2 por etiqueta)`
}
