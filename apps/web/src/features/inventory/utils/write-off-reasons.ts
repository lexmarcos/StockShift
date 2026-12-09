import type { UnitStatusView, WriteOffReason } from "@/types/api"

export type WriteOffChoice = { reason: WriteOffReason | null; note: string }

/** The reasons in the order she picks them, in her words. */
export const WRITE_OFF_REASONS: ReadonlyArray<{
  value: WriteOffReason
  label: string
}> = [
  { value: "damaged", label: "Avariado" },
  { value: "expired", label: "Vencido" },
  { value: "gift", label: "Brinde" },
  { value: "own_use", label: "Uso próprio" },
  { value: "lost", label: "Perdido" },
  { value: "other", label: "Outro" },
]

/**
 * A write-off reason in her words.
 *
 * @example writeOffReasonWords("own_use") // "Uso próprio"
 */
export function writeOffReasonWords(reason: WriteOffReason): string {
  return WRITE_OFF_REASONS.find((r) => r.value === reason)?.label ?? reason
}

const STATUS_WORDS: Record<UnitStatusView, string> = {
  in_stock: "Em estoque",
  in_transit: "Em transferência",
  sold: "Vendida",
  written_off: "Baixada",
}

/**
 * A unit's status in words.
 *
 * @example unitStatusWords("written_off") // "Baixada"
 */
export function unitStatusWords(status: UnitStatusView): string {
  return STATUS_WORDS[status]
}

/** The API's `MAX_NOTE_CHARS` for a write-off's (or an entry's) note. */
export const MAX_NOTE_LENGTH = 500

/**
 * The fields' problems, for the confirm button.
 *
 * @example writeOffProblems({ reason: null, note: "" }) // { reason: "Escolha o motivo da baixa." }
 */
export function writeOffProblems(value: WriteOffChoice): {
  reason?: string
  note?: string
} {
  if (value.reason === null) return { reason: "Escolha o motivo da baixa." }
  if (value.reason === "other" && value.note.trim() === "")
    return { note: "Escreva o motivo da baixa." }
  if (Array.from(value.note.trim()).length > MAX_NOTE_LENGTH)
    return { note: `Observação com no máximo ${MAX_NOTE_LENGTH} caracteres.` }
  return {}
}
