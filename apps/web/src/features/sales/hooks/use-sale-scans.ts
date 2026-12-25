import { useRef, useState } from "react"

import {
  labelReadNotice,
  readUnitLabel,
} from "@/components/labels/read-unit-label"
import { ApiError } from "@/lib/api-client"
import { outcomeUnknown } from "@/lib/outcome-unknown"
import type { UnitForSale } from "@/types/api"
import { formatBrl } from "@/utils/money"
import { variantTitle } from "@/utils/variant-words"

import { getUnitForSale } from "../api/get-unit-for-sale"
import { refusalWords, salesErrorMessage } from "../utils/describe-sales-error"
import {
  MAX_SALE_UNITS,
  saleLine,
  type SaleDraftLine,
} from "../utils/sale-draft"

/** What the scanner says about a unit the lookup answered. */
function lookupVerdict(unit: UnitForSale): {
  text: string
  refused: boolean
} {
  const title = variantTitle(unit.variant)
  if (unit.sellable)
    return { text: `${title} · ${formatBrl(unit.price_cents)}`, refused: false }
  const why = refusalWords(unit.refusal ?? "")
  return {
    text: `${unit.code} · ${title}: ${why}.`,
    refused: true,
  }
}

function lookupFailure(code: string, error: unknown): string {
  if (outcomeUnknown(error))
    return `Não deu para conferir ${code} agora. Leia a etiqueta de novo.`
  if (error instanceof ApiError && error.status === 404)
    return `Nenhuma unidade com a etiqueta ${code} nas suas lojas.`
  return salesErrorMessage(error)
}

export type ScanVerdict = { text: string; refused: boolean }

/** A label read that didn't enter the sale, and why (in words). */
export type RefusedRead = { code: string; text: string }

/** At most this many refusals stay listed (the latest). */
const MAX_REFUSED = 10

function withRefusal(
  list: readonly RefusedRead[],
  refusal: RefusedRead
): RefusedRead[] {
  const others = list.filter((read) => read.code !== refusal.code)
  return [...others, refusal].slice(-MAX_REFUSED)
}

/**
 * Selling by label with the camera open: each label read is one lookup
 * (`GET /sales/units/{code}?store_id=`, on the day of a sale typed in later), in the order read. A sellable unit
 * becomes a line (`onSellable`); a refused one is said with the reason and
 * left out (and listed in `refused` until the same label enters the sale);
 * a label already in the sale (or on its way) is said, not sent. `codes`
 * are the sale's lines now.
 *
 * @example const scans = useSaleScans({ storeId, codes, onSellable: (line) => change((d) => addSaleLine(d, line)) })
 */
export function useSaleScans(options: {
  storeId: string | null
  codes: readonly string[]
  /** The sale's day when it isn't today. */
  soldOn: string | undefined
  onSellable: (line: SaleDraftLine) => void
}) {
  const queue = useRef<Promise<void>>(Promise.resolve())
  const pending = useRef(new Set<string>())
  const [verdict, setVerdict] = useState<ScanVerdict | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [refused, setRefused] = useState<RefusedRead[]>([])
  const { storeId, codes, soldOn, onSellable } = options
  const judge = (code: string, said: ScanVerdict) => {
    // Under the camera the refusal also says its outcome; the page's list
    // of refusals has it in its title.
    setVerdict(
      said.refused
        ? { ...said, text: `${said.text} Não entrou na venda.` }
        : said
    )
    setRefused((list) =>
      said.refused
        ? withRefusal(list, { code, text: said.text })
        : list.filter((read) => read.code !== code)
    )
  }
  const send = async (code: string, store: string) => {
    try {
      const unit = await getUnitForSale(code, store, soldOn)
      judge(code, lookupVerdict(unit))
      if (unit.sellable) onSellable(saleLine(unit))
    } catch (error) {
      judge(code, { text: lookupFailure(code, error), refused: true })
    } finally {
      pending.current.delete(code)
    }
  }
  const read = (raw: string) => {
    const label = readUnitLabel(raw)
    setNotice(labelReadNotice(label))
    if (label.kind !== "unit" || storeId === null) return
    const { code } = label
    if (codes.includes(code) || pending.current.has(code))
      return setVerdict({ text: `${code} já está na venda`, refused: false })
    if (codes.length + pending.current.size >= MAX_SALE_UNITS)
      return setNotice("No máximo 200 itens por venda.")
    pending.current.add(code)
    queue.current = queue.current.then(() => send(code, storeId))
  }
  return { read, verdict, notice, refused }
}
