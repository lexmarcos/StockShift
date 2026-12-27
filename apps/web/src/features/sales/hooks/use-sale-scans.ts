import { useRef, useState } from "react"

import {
  labelReadNotice,
  readUnitLabel,
} from "@/components/labels/read-unit-label"
import {
  accepted,
  refused,
  type ReadOutcome,
  type ReadVerdict,
} from "@/components/scanner/read-verdict"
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
function lookupVerdict(unit: UnitForSale): ReadOutcome {
  const title = variantTitle(unit.variant)
  if (unit.sellable)
    return accepted(`${title} · ${formatBrl(unit.price_cents)}`)
  const why = refusalWords(unit.refusal ?? "")
  return refused(`${unit.code} · ${title}: ${why}.`)
}

function lookupFailure(code: string, error: unknown): string {
  if (outcomeUnknown(error))
    return `Não deu para conferir ${code} agora. Leia a etiqueta de novo.`
  if (error instanceof ApiError && error.status === 404)
    return `Nenhuma unidade com a etiqueta ${code} nas suas lojas.`
  return salesErrorMessage(error)
}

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
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const pending = useRef(new Set<string>())
  const [outcome, setOutcome] = useState<ReadOutcome | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [refusals, setRefusals] = useState<RefusedRead[]>([])
  const { storeId, codes, soldOn, onSellable } = options
  const say = (said: ReadOutcome): ReadVerdict => {
    setOutcome(said)
    return said.verdict
  }
  const judge = (code: string, said: ReadOutcome): ReadVerdict => {
    const isRefused = said.verdict === "refused"
    setRefusals((list) =>
      isRefused
        ? withRefusal(list, { code, text: said.text })
        : list.filter((read) => read.code !== code)
    )
    // Under the camera the refusal also says its outcome; the page's list
    // of refusals has it in its title.
    return say(isRefused ? refused(`${said.text} Não entrou na venda.`) : said)
  }
  const send = async (code: string, store: string): Promise<ReadVerdict> => {
    try {
      const unit = await getUnitForSale(code, store, soldOn)
      if (unit.sellable) onSellable(saleLine(unit))
      return judge(code, lookupVerdict(unit))
    } catch (error) {
      return judge(code, refused(lookupFailure(code, error)))
    } finally {
      pending.current.delete(code)
    }
  }
  /** Said under the camera and, for whoever closes it, on the page. */
  const turnAway = (why: string): ReadVerdict => {
    setNotice(why)
    return say(refused(why))
  }
  const read = (raw: string): ReadVerdict | Promise<ReadVerdict> => {
    const label = readUnitLabel(raw)
    if (label.kind !== "unit") return turnAway(labelReadNotice(label))
    if (storeId === null) return turnAway("Escolha a loja antes de ler.")
    setNotice(null)
    const { code } = label
    if (codes.includes(code) || pending.current.has(code))
      return say(accepted(`${code} já está na venda`))
    if (codes.length + pending.current.size >= MAX_SALE_UNITS)
      return turnAway("No máximo 200 itens por venda.")
    pending.current.add(code)
    const answer = queue.current.then(() => send(code, storeId))
    queue.current = answer
    return answer
  }
  return { read, outcome, notice, refused: refusals }
}
