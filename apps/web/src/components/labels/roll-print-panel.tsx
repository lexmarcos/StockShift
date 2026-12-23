import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"

import {
  failureMessage,
  printerDetails,
  printerSummary,
  refusalMessage,
} from "./printer-messages"
import { groupUnitCode } from "./unit-code"
import type { RollPrinting, RollPrintState } from "./use-roll-printing"

// What the Bluetooth printer is doing, in the overlay's body, and the
// buttons for it in its footer. The options stay on screen until a run
// starts; a run's states replace them (one task per overlay).

const COUNT = new Intl.NumberFormat("pt-BR")

/** "5ª": labels are counted from 1 for her. */
function ordinal(index: number): string {
  return `${COUNT.format(index + 1)}ª`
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
          <Waiting
            text={`Imprimindo ${COUNT.format(Math.min(state.done + 1, state.total))} de ${COUNT.format(state.total)}`}
          />
        </>
      )
    case "finished":
      return (
        <>
          <p>
            {state.total === 1
              ? "1 etiqueta impressa."
              : `${COUNT.format(state.total)} etiquetas impressas.`}
          </p>
          <p className="text-muted-foreground">
            Teste uma etiqueta com o leitor antes de colar todas.
          </p>
        </>
      )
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

function Stopped({
  printing,
  state,
}: {
  printing: RollPrinting
  state: Extract<RollPrintState, { step: "stopped" }>
}) {
  const next = printing.labelAt(state.done)
  return (
    <>
      <FieldError>{failureMessage(state.failure)}</FieldError>
      <p>
        {COUNT.format(state.done)} de {COUNT.format(state.total)} impressas. A
        próxima é a {ordinal(state.done)}
        {next
          ? `: ${groupUnitCode(next.code).join(" ")} (${next.productName})`
          : ""}
        .
      </p>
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
