import type {
  ExpiryGroup,
  ExpiryGroupTotal,
  FiadoCustomer,
  RunningLowItem,
  WrittenOffUnits,
} from "@/types/api"
import { formatBrl } from "@/utils/money"
import { unitCount } from "@/utils/variant-words"

// What the reports say in words, shared by "Início", the index and the
// pages, so the same figure never reads two ways.

const COUNT = new Intl.NumberFormat("pt-BR")

/** @example saleCount(1) // "1 venda" */
export function saleCount(count: number): string {
  return `${COUNT.format(count)} ${count === 1 ? "venda" : "vendas"}`
}

/**
 * Profit's name and amount: a month may sell below cost, and then it says
 * so in the name, not only with a sign. Never "lucro líquido": card fees,
 * freight and rent aren't in it.
 *
 * @example profitWords(-500) // { label: "Prejuízo nas vendas", amount: "R$ 5,00" }
 */
export function profitWords(cents: number): { label: string; amount: string } {
  return {
    label: cents < 0 ? "Prejuízo nas vendas" : "Lucro das vendas",
    amount: formatBrl(Math.abs(cents)),
  }
}

/** Fewer units than this and a margin says more about luck than about the brand. */
export const MIN_UNITS_FOR_MARGIN = 5

/**
 * A ranking row's profit, with what part of the price it is once enough
 * units were sold.
 *
 * @example profitLine({ units: 6, net_cents: 10000, profit_cents: 3500 }) // "lucro R$ 35,00 (35% do vendido)"
 */
export function profitLine(sold: {
  units: number
  net_cents: number
  profit_cents: number | null
}): string | null {
  if (sold.profit_cents === null) return null
  if (sold.profit_cents < 0)
    return `prejuízo ${formatBrl(Math.abs(sold.profit_cents))}`
  const profit = `lucro ${formatBrl(sold.profit_cents)}`
  if (sold.units < MIN_UNITS_FOR_MARGIN || sold.net_cents <= 0) return profit
  const margin = Math.round((sold.profit_cents * 100) / sold.net_cents)
  return `${profit} (${margin}% do vendido)`
}

/** "30" of the first page may not be all of them. */
function counted(count: number, more: boolean): string {
  return more ? `mais de ${count}` : COUNT.format(count)
}

/**
 * Late fiado in one line. The API sends the late customers first, so a
 * first page with only late ones may not have them all.
 *
 * @example lateWords({ late_cents: 12000, items, next_cursor: null }) // "R$ 120,00 de 2 pessoas"
 */
export function lateWords(report: {
  late_cents: number
  items: readonly FiadoCustomer[]
  next_cursor?: string | null
}): string | null {
  if (report.late_cents === 0) return null
  const late = report.items.filter((item) => item.late_cents > 0).length
  const more = late === report.items.length && report.next_cursor != null
  const people = late === 1 && !more ? "pessoa" : "pessoas"
  return `${formatBrl(report.late_cents)} de ${counted(late, more)} ${people}`
}

function unitsIn(groups: readonly ExpiryGroupTotal[], group: ExpiryGroup) {
  return groups.find((each) => each.group === group)?.total.units ?? 0
}

/**
 * Expired and about to, in one line; null with neither.
 *
 * @example expiringWords(report.groups) // "2 unidades vencidas, 5 vencem em até 30 dias"
 */
export function expiringWords(
  groups: readonly ExpiryGroupTotal[]
): string | null {
  const expired = unitsIn(groups, "expired")
  const soon = unitsIn(groups, "within_30_days")
  const parts: string[] = []
  if (expired > 0)
    parts.push(
      `${unitCount(expired)} ${expired === 1 ? "vencida" : "vencidas"}`
    )
  if (soon > 0) {
    const units = expired > 0 ? COUNT.format(soon) : unitCount(soon)
    parts.push(`${units} ${soon === 1 ? "vence" : "vencem"} em até 30 dias`)
  }
  return parts.length === 0 ? null : parts.join(", ")
}

/**
 * How many products are running low; null with none.
 *
 * @example runningLowWords({ items, next_cursor: null }) // "4 produtos com pouco na loja"
 */
export function runningLowWords(report: {
  items: readonly RunningLowItem[]
  next_cursor?: string | null
}): string | null {
  const count = report.items.length
  if (count === 0) return null
  const more = report.next_cursor != null
  const products = count === 1 ? "produto" : "produtos"
  return `${counted(count, more)} ${products} com pouco na loja`
}

/**
 * What a store still has of a product, and what is on its way there.
 *
 * @example leftWords({ available_units: 1, incoming_units: 2 }) // "tem 1 e 2 a caminho"
 */
export function leftWords(
  item: Pick<RunningLowItem, "available_units" | "incoming_units">
): string {
  const left =
    item.available_units === 0 ? "não tem mais" : `tem ${item.available_units}`
  return item.incoming_units > 0
    ? `${left} e ${item.incoming_units} a caminho`
    : left
}

/**
 * A variant's facts: sold lately, left now, on the way.
 *
 * @example restockFacts({ sold_units: 4, available_units: 1, incoming_units: 2 }, 60) // "Vendeu 4 em 60 dias, tem 1 e 2 a caminho"
 */
export function restockFacts(
  item: Pick<
    RunningLowItem,
    "sold_units" | "available_units" | "incoming_units"
  >,
  days: number
): string {
  return `Vendeu ${item.sold_units} em ${days} dias, ${leftWords(item)}`
}

/**
 * `restockFacts` in one of several stores, its name first.
 *
 * @example restockFactsAt(item, 60) // "Natal: vendeu 4 em 60 dias, tem 1"
 */
export function restockFactsAt(
  item: Parameters<typeof restockFacts>[0] & Pick<RunningLowItem, "store">,
  days: number
): string {
  return `${item.store.name}: ${restockFacts(item, days).replace(/^V/, "v")}`
}

/**
 * Units (written off, or expiring), with their cost when it came.
 *
 * @example unitsAtCost({ units: 3, cost_cents: 4000 }) // "3 unidades, R$ 40,00 de custo"
 */
export function unitsAtCost(total: WrittenOffUnits): string {
  const units = unitCount(total.units)
  return total.cost_cents === null
    ? units
    : `${units}, ${formatBrl(total.cost_cents)} de custo`
}
