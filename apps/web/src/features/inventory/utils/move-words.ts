import type {
  TransferStatus,
  TransferUnitCounts,
  TransferUnitState,
  UnexpectedWhy,
} from "@/types/api"

// Transfers and counts in her words.

const TRANSFER_STATUS: Record<TransferStatus, string> = {
  in_transit: "A caminho",
  completed: "Concluída",
}

/** @example transferStatusWords("in_transit") // "A caminho" */
export function transferStatusWords(status: TransferStatus): string {
  return TRANSFER_STATUS[status]
}

/** Where a unit of a transfer stands, as a section title. */
export const TRANSFER_STATES: ReadonlyArray<{
  state: TransferUnitState
  title: string
}> = [
  { state: "in_transit", title: "A caminho" },
  { state: "received", title: "Recebidas" },
  { state: "returned", title: "Devolvidas à origem" },
  { state: "lost", title: "Perdidas" },
]

/**
 * How far a transfer got, for its row in the list.
 *
 * @example transferProgress({ in_transit: 3, received: 2, returned: 0, lost: 0 }) // "2 de 5 recebidas"
 */
export function transferProgress(units: TransferUnitCounts): string {
  const total = units.in_transit + units.received + units.returned + units.lost
  const parts = [`${units.received} de ${total} recebidas`]
  if (units.returned > 0)
    parts.push(
      `${units.returned} ${units.returned === 1 ? "devolvida" : "devolvidas"}`
    )
  if (units.lost > 0)
    parts.push(`${units.lost} ${units.lost === 1 ? "perdida" : "perdidas"}`)
  return parts.join(" · ")
}

const UNEXPECTED_WHY: Record<UnexpectedWhy, string> = {
  other_store: "Está no estoque de outra loja",
  in_transit: "Está em uma transferência",
  sold: "Já foi vendida",
  written_off: "Já teve baixa",
}

/**
 * Why a unit read in a count isn't one the store should have.
 *
 * @example unexpectedWords("sold") // "Já foi vendida"
 */
export function unexpectedWords(why: UnexpectedWhy): string {
  return UNEXPECTED_WHY[why]
}

/**
 * "1 lida", "12 lidas": the count's tally.
 *
 * @example readCount(12) // "12 lidas"
 */
export function readCount(count: number): string {
  return `${count} ${count === 1 ? "lida" : "lidas"}`
}
