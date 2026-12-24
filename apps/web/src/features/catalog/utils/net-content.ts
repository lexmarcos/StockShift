import type { NetContent, NetContentUnit } from "@/types/api"

// A variation's net content as printed on the package: "100 ml" for
// perfumes and lotions, "3,5 g" for creams and lipsticks. The API keeps it
// exactly, as tenths of the unit (3,5 g = 35) plus the unit, from 0,1 to
// 100.000 (apps/api/crates/catalog/domain/src/variant_net_content.rs).
// The form keeps the amount as typed text and turns it into tenths here.

export const NET_CONTENT_UNITS = [
  "g",
  "ml",
] as const satisfies readonly NetContentUnit[]
export const MAX_NET_CONTENT_TENTHS = 1_000_000
export const NET_CONTENT_INVALID =
  "Informe até uma casa decimal, de 0,1 a 100.000."

/** Thousands with dots ("100.000"), an optional decimal after a comma. */
const GROUPED = /^(\d{1,3}(?:\.\d{3})+)(?:,(\d)0*)?$/
/** Plain digits, an optional decimal after a comma or a dot ("3,5", "3.5"). */
const PLAIN = /^(\d+)(?:[.,](\d)0*)?$/
/** A number followed by its unit, as printed: "100 ml", "3,5g", "50 ML". */
const WITH_UNIT = /^(.*\d)\s*(ml|g)\s*$/i

export type ParsedNetContent =
  | { ok: true; tenths: number | null }
  | { ok: false; message: string }

/**
 * Tenths of the amount she typed: "3,5" → 35, "100" → 1000, "100.000" →
 * 1000000, "" → null (no net content). Up to one decimal place
 * ("7,50" is 7,5); anything else, 0 or past 100.000 is refused.
 *
 * @example parseNetContentTenths("3,5") // { ok: true, tenths: 35 }
 */
export function parseNetContentTenths(raw: string): ParsedNetContent {
  const text = raw.trim()
  if (text === "") return { ok: true, tenths: null }
  const match = GROUPED.exec(text) ?? PLAIN.exec(text)
  if (!match) return { ok: false, message: NET_CONTENT_INVALID }
  const whole = Number((match[1] ?? "").replaceAll(".", ""))
  const tenths = whole * 10 + Number(match[2] ?? "0")
  if (tenths < 1 || tenths > MAX_NET_CONTENT_TENTHS)
    return { ok: false, message: NET_CONTENT_INVALID }
  return { ok: true, tenths }
}

/**
 * Text typed with its unit at the end, split: the amount stays in the
 * field and the unit goes to the g | ml choice. Null when there's no unit.
 *
 * @example typedUnit("100 ml") // { text: "100", unit: "ml" }
 */
export function typedUnit(
  raw: string
): { text: string; unit: NetContentUnit } | null {
  const match = WITH_UNIT.exec(raw)
  if (!match) return null
  const unit = (match[2] ?? "").toLowerCase()
  if (unit !== "g" && unit !== "ml") return null
  return { text: (match[1] ?? "").trim(), unit }
}

function amountText(tenths: number, useGrouping: boolean): string {
  return new Intl.NumberFormat("pt-BR", {
    maximumFractionDigits: 1,
    useGrouping,
  }).format(tenths / 10)
}

/**
 * The amount as the form shows it for editing: "3,5", "100", "100000".
 *
 * @example netContentText(35) // "3,5"
 */
export function netContentText(tenths: number): string {
  return amountText(tenths, false)
}

/**
 * As the package prints it, pt-BR, no trailing ",0": "3,5 g", "100 ml",
 * "100.000 ml". A no-break space keeps the unit with its number.
 *
 * @example formatNetContent({ amount_tenths: 35, unit: "g" }) // "3,5 g"
 */
export function formatNetContent(content: NetContent): string {
  return `${amountText(content.amount_tenths, true)}\u00a0${content.unit}`
}
