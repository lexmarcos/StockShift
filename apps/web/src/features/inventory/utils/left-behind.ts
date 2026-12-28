import { ApiError } from "@/lib/api-client"
import { earlierRecordId, mayBeRecorded } from "@/lib/sent-request"
import type { Notice } from "@/lib/toasts"

import { inventoryErrorMessage } from "./describe-inventory-error"

/** An entry or a transfer, as a notice names it and its screen. */
const LEFT = {
  entry: { it: "entrada", screen: "Dar entrada" },
  transfer: { it: "transferência", screen: "Nova transferência" },
} as const

/**
 * Said when she left the screen before its send failed; null when something
 * else already spoke. `retry`: an earlier send already had no answer.
 *
 * @example leftBehindNotice("entry", error, false) // { tone: "warning", title: "Não deu para confirmar a entrada. …" }
 */
export function leftBehindNotice(
  what: keyof typeof LEFT,
  error: unknown,
  retry: boolean
): Notice | null {
  // "Sua sessão terminou" is said for every screen.
  if (error instanceof ApiError && error.status === 401) return null
  const { it, screen } = LEFT[what]
  const title =
    earlierRecordId(error, what) !== null
      ? `A ${it} não foi registrada: o envio encontrou uma ${it} anterior. Abra “${screen}” para ver.`
      : mayBeRecorded(error, retry)
        ? `Não deu para confirmar a ${it}. Abra “${screen}” e toque em “Tentar de novo”.`
        : `A ${it} não foi registrada. ${inventoryErrorMessage(error)} Ela está em “${screen}”.`
  return { tone: "warning", title }
}

/**
 * The same for a write-off, which has no draft to go back to: its units say
 * what became of them.
 *
 * @example leftWriteOffNotice(error, false) // { tone: "warning", title: "Não deu para confirmar a baixa. …" }
 */
export function leftWriteOffNotice(
  error: unknown,
  retry: boolean
): Notice | null {
  if (error instanceof ApiError && error.status === 401) return null
  const title = mayBeRecorded(error, retry)
    ? "Não deu para confirmar a baixa. Abra a unidade para ver se ela ainda está em estoque."
    : `A baixa não foi registrada. ${inventoryErrorMessage(error)}`
  return { tone: "warning", title }
}
