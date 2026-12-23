import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"

import type { LabelPair } from "./label-halves"
import {
  failureMessage,
  printerDetails,
  printerSummary,
  refusalMessage,
} from "./printer-messages"
import { pairUnitsOf } from "./roll-pairs"
import { groupUnitCode } from "./unit-code"
import type { RollPrinting, RollPrintState } from "./use-roll-printing"

// What the Bluetooth printer is doing, in the overlay's body, and the
// buttons for it in its footer. The options stay on screen until a run
// starts; a run's states replace them (one task per overlay).

const COUNT = new Intl.NumberFormat("pt-BR")

/** Halves stuck on uncut would scan as two units at a sale. */
export const CUT_HINT = "Corte cada etiqueta na linha tracejada antes de colar."

/** "5ª": labels are counted from 1 for her. */
function ordinal(index: number): string {
  return `${COUNT.format(index + 1)}ª`
}

function plural(count: number, one: string, many: string): string {
  return `${COUNT.format(count)} ${count === 1 ? one : many}`
}

/** "9WE N5C2 + B6M XKD3": the codes on one label, left first. */
function pairCodes(pair: LabelPair): string {
  return pairUnitsOf(pair)
    .map((label) => groupUnitCode(label.code).join(" "))
    .join(" + ")
}

/** States that show the options form (with their note under it). */
export function showsOptions(state: RollPrintState): boolean {
  return ["ready", "unconnected", "tested", "test-failed"].includes(state.step)
}

/** The note under the options after a test label or a failed connection. */
export function RollOptionsNote({ state }: { state: RollPrintState }) {
  switch (state.step) {
    case "unconnected":
    case "test-failed":
      return <FieldError>{failureMessage(state.failure)}</FieldError>
    case "tested":
      return (
        <p aria-live="polite" className="text-base">
          Etiqueta de teste impressa em {printerSummary(state.identity)}.
          Confira: a régua marca cada milímetro a partir das bordas, a moldura
          fica a 1 mm da borda e a seta aponta para o lado que saiu primeiro.
        </p>
      )
    default:
      return (
        <p className="text-base text-muted-foreground">
          Antes, desconecte a etiquetadora no app da Niimbot (botão
          “Disconnect”): conectada a ele, ela pode não aparecer na lista.
        </p>
      )
  }
}

/** A run under way, finished, stopped or refused. */
export function RollPrintStatus({ printing }: { printing: RollPrinting }) {
  const { state } = printing
  return (
    <div aria-live="polite" className="flex flex-col gap-3 pb-4 text-base">
      <StatusLines printing={printing} state={state} />
    </div>
  )
}

function StatusLines({
  printing,
  state,
}: {
  printing: RollPrinting
  state: RollPrintState
}) {
  switch (state.step) {
    case "connecting":
      return <Waiting text="Conectando à etiquetadora…" />
    case "testing":
      return <Waiting text="Imprimindo a etiqueta de teste…" />
    case "printing":
      return (
        <>
          <p>Conectada: {printerSummary(state.identity)}.</p>
          <Waiting text={printingText(printing, state)} />
        </>
      )
    case "finished":
      return <Finished printing={printing} state={state} />
    case "stopped":
      return <Stopped printing={printing} state={state} />
    case "refused":
      return (
        <>
          <FieldError>{refusalMessage(state.refusal)}</FieldError>
          <p className="text-muted-foreground select-all">
            {state.identity.deviceName ?? "Etiquetadora"} ·{" "}
            {printerDetails(state.identity)}
          </p>
        </>
      )
    default:
      return null
  }
}

function Waiting({ text }: { text: string }) {
  return (
    <p className="flex items-center gap-2">
      <Spinner />
      {text}
    </p>
  )
}

/** "Imprimindo 3 de 6", with halves "Imprimindo 3 de 5 etiquetas (10 unidades)". */
function printingText(
  printing: RollPrinting,
  state: Extract<RollPrintState, { step: "printing" }>
): string {
  const at = `${COUNT.format(Math.min(state.done + 1, state.total))} de ${COUNT.format(state.total)}`
  if (!state.halves) return `Imprimindo ${at}`
  return `Imprimindo ${at} etiquetas (${plural(printing.unitsOn(state.total), "unidade", "unidades")})`
}

function Finished({
  printing,
  state,
}: {
  printing: RollPrinting
  state: Extract<RollPrintState, { step: "finished" }>
}) {
  const { total, halves } = state
  const labels =
    total === 1
      ? "1 etiqueta impressa"
      : `${COUNT.format(total)} etiquetas impressas`
  const units = plural(printing.unitsOn(total), "unidade", "unidades")
  return (
    <>
      <p>{halves ? `${labels} (${units}).` : `${labels}.`}</p>
      {halves && <p className="font-medium">{CUT_HINT}</p>}
      <p className="text-muted-foreground">
        Teste uma etiqueta com o leitor antes de colar todas.
      </p>
    </>
  )
}

/**
 * "4 de 12 impressas. A próxima é a 5ª: ABC DEFX (Kaiak)." or, with halves,
 * "3 de 5 etiquetas (6 de 10 unidades) impressas. A próxima é a 4ª: 9WE N5C2 + B6M XKD3."
 */
function stoppedText(
  printing: RollPrinting,
  state: Extract<RollPrintState, { step: "stopped" }>
): string {
  const next = printing.labelAt(state.done)
  const which = `A próxima é a ${ordinal(state.done)}`
  if (!state.halves) {
    const named = next
      ? `: ${groupUnitCode(next.left.code).join(" ")} (${next.left.productName})`
      : ""
    return `${COUNT.format(state.done)} de ${COUNT.format(state.total)} impressas. ${which}${named}.`
  }
  const units = `${COUNT.format(printing.unitsOn(state.done))} de ${plural(printing.unitsOn(state.total), "unidade", "unidades")}`
  const named = next ? `: ${pairCodes(next)}` : ""
  return `${COUNT.format(state.done)} de ${plural(state.total, "etiqueta", "etiquetas")} (${units}) impressas. ${which}${named}.`
}

function Stopped({
  printing,
  state,
}: {
  printing: RollPrinting
  state: Extract<RollPrintState, { step: "stopped" }>
}) {
  return (
    <>
      <FieldError>{failureMessage(state.failure)}</FieldError>
      <p>{stoppedText(printing, state)}</p>
      <p className="text-muted-foreground">
        Se a {ordinal(state.done)} saiu inteira, pule para a seguinte.
      </p>
    </>
  )
}

/**
 * The footer's buttons for the Bluetooth printer.
 *
 * @example <RollPrintActions printing={printing} ready={options.request !== null && encoder.status === "ready"} />
 */
export function RollPrintActions(props: {
  printing: RollPrinting
  ready: boolean
}) {
  const { printing } = props
  const { state } = printing
  if (showsOptions(state)) {
    return (
      <>
        <Button size="lg" disabled={!props.ready} onClick={printing.printAll}>
          Imprimir na etiquetadora
        </Button>
        <Button
          size="lg"
          variant="ghost"
          disabled={!props.ready}
          onClick={printing.printTest}
        >
          Imprimir etiqueta de teste
        </Button>
      </>
    )
  }
  if (printing.busy) {
    return (
      <Button size="lg" disabled aria-busy>
        <Spinner data-icon="inline-start" />
        {state.step === "connecting" ? "Conectando" : "Imprimindo"}
      </Button>
    )
  }
  return <AfterRun printing={printing} />
}

function AfterRun({ printing }: { printing: RollPrinting }) {
  const { state } = printing
  const back = (
    <Button size="lg" variant="ghost" onClick={printing.reset}>
      Alterar opções
    </Button>
  )
  if (state.step !== "stopped") return back
  return (
    <>
      <Button size="lg" onClick={() => printing.resume(state.done)}>
        Continuar da {ordinal(state.done)} etiqueta
      </Button>
      <Button
        size="lg"
        variant="outline"
        onClick={() => printing.resume(state.done + 1)}
      >
        A {ordinal(state.done)} saiu: pular
      </Button>
      {back}
    </>
  )
}
