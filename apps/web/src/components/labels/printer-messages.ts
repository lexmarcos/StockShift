import type {
  PrinterFailure,
  PrinterIdentity,
  PrinterRefusal,
} from "./label-printer"

// The printer's states and failures in her words (pt-BR), each with what to
// do next. The NIIMBOT app keeps the printer's Bluetooth link while open:
// "close it" comes first whenever the connection fails.

// niimbluelib's PrinterErrorCode values she can act on.
const PRINTER_CODES: Record<number, string> = {
  1: "A tampa da etiquetadora está aberta. Feche a tampa",
  2: "Acabou o rolo de etiquetas (ou ele não foi reconhecido). Coloque o rolo",
  3: "A bateria da etiquetadora está fraca. Carregue a etiquetadora",
  4: "A bateria da etiquetadora deu problema. Carregue a etiquetadora",
  7: "A etiquetadora esquentou demais. Espere alguns minutos",
  8: "O papel não saiu direito. Confira o rolo",
  9: "A etiquetadora está ocupada. Espere ela terminar",
  11: "A etiquetadora está fria demais. Deixe ela num lugar mais quente",
  16: "O rolo não é reconhecido pela etiquetadora. Use um rolo original Niimbot",
  23: "A etiquetadora desconectou. Ligue a etiquetadora",
  28: "O rolo não está no lugar. Confira o rolo",
}

const CONNECT_HELP =
  "Desconecte a etiquetadora no app da Niimbot (botão “Disconnect”; só fechar o app pode não soltar a conexão), confira se ela está ligada e perto do celular"

/**
 * What stopped, and what to do, as one sentence.
 *
 * @example failureMessage({ kind: "printer", code: 2 }) // "Acabou o rolo… e tente de novo."
 */
export function failureMessage(failure: PrinterFailure): string {
  switch (failure.kind) {
    case "cancelled":
      return "Nenhuma etiquetadora foi escolhida."
    case "bluetooth-off":
      return "O Bluetooth do celular está desligado. Ligue o Bluetooth e tente de novo."
    case "denied":
      return "O navegador não deixou usar o Bluetooth. Permita o Bluetooth (dispositivos próximos) para este site nas configurações do Chrome e tente de novo."
    case "tap-again":
      return "A etiquetadora não abriu a tempo. Toque de novo para escolher a etiquetadora."
    case "connect":
      return `Não deu para conectar à etiquetadora. ${CONNECT_HELP} e tente de novo.`
    case "disconnected":
      return `A conexão com a etiquetadora caiu. ${CONNECT_HELP} e continue.`
    case "timeout":
      return "A etiquetadora parou de responder. Confira se ela está ligada e com papel, e continue."
    case "printer":
      return `${PRINTER_CODES[failure.code] ?? `A etiquetadora avisou um erro (código ${failure.code}). Confira a etiquetadora`} e continue.`
    default:
      return "A impressão parou por um erro inesperado. Confira a etiquetadora e continue."
  }
}

function shown(value: string | number | null): string {
  return value === null ? "?" : String(value)
}

/**
 * The printer as it said it is, for her and for support.
 *
 * @example printerSummary(identity) // "D110_M-H926023169 · firmware 4.31"
 */
export function printerSummary(identity: PrinterIdentity): string {
  return `${identity.deviceName ?? identity.model ?? "Etiquetadora"} · firmware ${shown(identity.firmware)}`
}

/** Everything support needs to add a printer, one line. */
export function printerDetails(identity: PrinterIdentity): string {
  return [
    `Modelo ${shown(identity.model)} (${shown(identity.modelId)})`,
    `firmware ${shown(identity.firmware)}`,
    `hardware ${shown(identity.hardware)}`,
    `protocolo ${shown(identity.protocolVersion)}`,
    `${shown(identity.dpi)} dpi`,
    `cabeça ${shown(identity.headDots)} pontos`,
  ].join(" · ")
}

const REFUSALS: Record<PrinterRefusal, string> = {
  "unknown-task":
    "O StockShift ainda não sabe imprimir com segurança nesta etiquetadora.",
  dpi: "Esta etiquetadora tem outra resolução, e as etiquetas sairiam do tamanho errado.",
  direction:
    "Esta etiquetadora puxa o papel em outra direção, e as etiquetas sairiam tortas.",
  head: "A cabeça desta etiquetadora é mais estreita que a etiqueta.",
}

/** @example refusalMessage("unknown-task") */
export function refusalMessage(refusal: PrinterRefusal): string {
  return `${REFUSALS[refusal]} Nada foi impresso. Mande os dados abaixo para o suporte do StockShift. Enquanto isso, envie as imagens para o app da Niimbot e imprima por ele.`
}
