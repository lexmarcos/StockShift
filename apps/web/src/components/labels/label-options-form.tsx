import { useId, useMemo } from "react"

import { ResponsiveSelect } from "@/components/responsive-select/responsive-select"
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
import { firstSheetOnly, labelCount, planSheets } from "./sheet-plan"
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
      <FieldDescription>
        {options.layout.roll
          ? "Uma etiqueta por unidade, direto no rolo da etiquetadora."
          : "Imprima em tamanho real (100%), sem “Ajustar à página”."}
      </FieldDescription>
    </Field>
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
    () =>
      request && encode
        ? planSheets(firstSheetOnly(request), encode)[0]
        : undefined,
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
  const total = labelCount(request)
  const sheets = pageCount(request.layout, total, request.skip)
  const roll = request.layout.roll !== undefined
  const summary = roll
    ? `${plural(total, "etiqueta", "etiquetas")} no rolo`
    : `${plural(total, "etiqueta", "etiquetas")} em ${plural(sheets, "folha", "folhas")}`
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
