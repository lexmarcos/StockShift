// The catalog API's input rules (apps/api/crates/catalog/domain) with its
// exact English details, for FakeCatalogApi. Written apart from the app's
// own checks on purpose (GTIN included): the fake is the oracle the screens
// are tested against, so it must not share their bugs. Each parse returns
// the clean value or a `Rejection` (status + detail) the HTTP side answers.

import type { NetContent } from "@/types/api"

export type Rejection = { status: number; detail: string }

export type Parsed<T> =
  | { ok: true; value: T }
  | { ok: false; rejection: Rejection }

const MAX_PRODUCT_NAME = 120
/** Brands, categories, tags and variant labels. */
const MAX_NAME = 60
const MAX_DESCRIPTION = 2000
const MAX_SEARCH = 120
export const MAX_TAGS = 20
export const MAX_NEW_VARIANTS = 50
/** 100.000 g or ml, in tenths. */
export const MAX_NET_CONTENT_TENTHS = 1_000_000
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024
export const MAX_PHOTO_SIDE = 20_000
export const MAX_PHOTOS = 8

const ok = <T>(value: T): Parsed<T> => ({ ok: true, value })

export const unprocessable = (detail: string): Rejection => ({
  status: 422,
  detail,
})

const fail = <T>(detail: string): Parsed<T> => ({
  ok: false,
  rejection: unprocessable(detail),
})

/** Rust's `{:?}` of a string, close enough for the details tests read. */
export function quoted(value: string): string {
  return JSON.stringify(value)
}

/** Rust's `char::is_control` (Unicode Cc): C0, DEL and C1. */
function isControl(char: string): boolean {
  const code = char.codePointAt(0) ?? 0
  return code <= 0x1f || (code >= 0x7f && code <= 0x9f)
}

/** Control characters other than the line breaks and tabs a description may hold. */
function hasControl(value: string, multiline: boolean): boolean {
  const allowed = (char: string) => multiline && "\n\r\t".includes(char)
  return Array.from(value).some((char) => isControl(char) && !allowed(char))
}

/** Trimmed, non-blank, at most `max` characters, single line unless `multiline`. */
function cleanText(
  field: string,
  raw: string,
  max: number,
  multiline = false
): Parsed<string> {
  const invalid = (reason: string) =>
    fail<string>(`${field} ${quoted(raw)} is invalid: ${reason}`)
  const value = raw.trim()
  if (value === "") return invalid("must not be blank")
  if (Array.from(value).length > max)
    return invalid(`longer than ${max} characters`)
  if (multiline && hasControl(value, true))
    return invalid("must not contain control characters")
  if (!multiline && hasControl(value, false))
    return invalid("must be a single line without control characters")
  return ok(value)
}

export const parseProductName = (raw: string) =>
  cleanText("name", raw, MAX_PRODUCT_NAME)

/** Brand, category or tag name. */
export const parseCatalogName = (field: string, raw: string) =>
  cleanText(field, raw, MAX_NAME)

/** Blank means none. */
export function parseOptional(
  field: "label" | "description",
  raw: string | null | undefined
): Parsed<string | null> {
  if (raw == null || raw.trim() === "") return ok(null)
  const max = field === "label" ? MAX_NAME : MAX_DESCRIPTION
  return cleanText(field, raw, max, field === "description")
}

export function parseSearch(raw: string | null): Parsed<string | null> {
  if (raw === null || raw.trim() === "") return ok(null)
  return cleanText("search", raw, MAX_SEARCH)
}

/** `VariantNetContent::new`: the unit's shape is the body's (zod) check. */
export function parseNetContent(value: NetContent): Parsed<NetContent> {
  const tenths = value.amount_tenths
  if (
    Number.isInteger(tenths) &&
    tenths >= 1 &&
    tenths <= MAX_NET_CONTENT_TENTHS
  )
    return ok({ amount_tenths: tenths, unit: value.unit })
  return fail(
    `net_content amount_tenths must be between 1 and ${MAX_NET_CONTENT_TENTHS} (0.1 to 100000 g or ml), got ${tenths}`
  )
}

export function parsePrice(value: number): Parsed<number> {
  return value >= 0
    ? ok(value)
    : fail(`sale_price_cents must be >= 0, got ${value}`)
}

/** GS1: digits only, 8/12/13/14 long, valid check digit. Trims like `Gtin::parse`. */
export function parseGtin(raw: string): Parsed<string> {
  const invalid = (reason: string) =>
    fail<string>(`barcode ${quoted(raw)} is invalid: ${reason}`)
  const code = raw.trim()
  if (!/^\d*$/.test(code)) return invalid("expected digits only")
  if (![8, 12, 13, 14].includes(code.length))
    return invalid("expected 8, 12, 13 or 14 digits")
  let sum = 0
  for (let i = 1; i < code.length; i += 1) {
    const digit = Number(code[code.length - 1 - i])
    sum += i % 2 === 1 ? digit * 3 : digit
  }
  if ((10 - (sum % 10)) % 10 !== Number(code.at(-1)))
    return invalid("check digit does not match (GTIN)")
  return ok(code)
}

/** A barcode's identity: a UPC-A and its 13-digit EAN spelling are one. */
export function gtin14Key(code: string): string {
  return code.padStart(14, "0")
}

/** One request can't list a barcode twice, in any spelling. */
export function repeatedBarcode(codes: readonly string[]): Rejection | null {
  const seen = new Set<string>()
  for (const code of codes) {
    if (seen.has(gtin14Key(code)))
      return unprocessable(
        `barcode ${quoted(code)} is invalid: listed more than once in this request`
      )
    seen.add(gtin14Key(code))
  }
  return null
}

export function parseBarcodes(raw: readonly string[]): Parsed<string[]> {
  const codes: string[] = []
  for (const code of raw) {
    const parsed = parseGtin(code)
    if (!parsed.ok) return parsed
    codes.push(parsed.value)
  }
  const repeated = repeatedBarcode(codes)
  return repeated ? { ok: false, rejection: repeated } : ok(codes)
}

/** Trimmed, deduplicated ignoring case, at most 20. */
export function parseTags(raw: readonly string[]): Parsed<string[]> {
  const names: string[] = []
  for (const value of raw) {
    const parsed = parseCatalogName("tags", value)
    if (!parsed.ok) return parsed
    const key = parsed.value.toLowerCase()
    if (!names.some((name) => name.toLowerCase() === key))
      names.push(parsed.value)
  }
  if (names.length > MAX_TAGS)
    return fail(
      `tags: expected at most ${MAX_TAGS} distinct tags, got ${names.length}`
    )
  return ok(names)
}

/** One unlabelled active variant is fine; with 2+, all labelled and distinct. */
export function checkActiveLabels(
  labels: ReadonlyArray<string | null>
): Rejection | null {
  if (labels.length < 2) return null
  const seen = new Set<string>()
  for (const label of labels) {
    if (label === null)
      return unprocessable(
        "a product with 2 or more variants needs a label on every variant"
      )
    if (seen.has(label.toLowerCase()))
      return unprocessable(
        `variant label ${quoted(label)} is used twice; labels must differ (ignoring case)`
      )
    seen.add(label.toLowerCase())
  }
  return null
}

/** The variants of a product being created: 1 to 50, label rules, no barcode twice. */
export function checkNewVariants(
  labels: ReadonlyArray<string | null>,
  barcodes: readonly string[]
): Rejection | null {
  if (labels.length === 0 || labels.length > MAX_NEW_VARIANTS)
    return unprocessable(
      `variants: expected 1 to ${MAX_NEW_VARIANTS}, got ${labels.length}`
    )
  return checkActiveLabels(labels) ?? repeatedBarcode(barcodes)
}

// The rules the database enforces (migration 0010), with the details
// `app/error.rs` maps them to.
export const RULE_DETAILS = {
  lastActiveVariant:
    "a product must keep at least one active variant; add or unarchive another one first",
  labelRequired:
    "a product with 2 or more active variants needs a label on every one; label the existing variant first",
  labelTaken:
    "another active variant of this product already has this label (labels ignore case)",
  tooManyPhotos: "a product has at most 8 photos; delete one first",
} as const

export function notFound(resource: string, id: string): Rejection {
  return { status: 404, detail: `${resource} ${id} not found` }
}
