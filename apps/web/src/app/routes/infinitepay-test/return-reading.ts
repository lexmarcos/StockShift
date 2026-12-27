import { readTestOrderId, tryWords } from "./scenarios"

// Temporary (see test-start.tsx): turns the address InfinitePay opened into
// what may be shown, kept and copied. Everything in it is untrusted, and
// some of it says who charged: only what this file lets out goes further.

/** What a documented return brings. */
export const EXPECTED_FIELDS = [
  "order_id",
  "nsu",
  "aut",
  "card_brand",
  "user_id",
  "access_id",
  "handle",
  "merchant_document",
] as const

/** Shown whole: the charge's own codes and InfinitePay's complaint. */
const SHOWN_WHOLE = new Set(["order_id", "nsu", "aut", "card_brand", "warning"])

// Names compared without case, "_" or "-": `merchantDocument` is one too.
const WHO_CHARGED = new Set([
  "userid",
  "accessid",
  "handle",
  "merchantdocument",
])
/** In a field nobody documents: likely a person, an account or a secret. */
const SOUNDS_PRIVATE =
  /user|access|handle|merchant|doc|cpf|cnpj|name|nome|mail|phone|fone|tel|account|conta|owner|customer|client|holder|seller|store|token|key|secret|session|card|pan|address/
/** In a field nobody documents: likely the answer this test looks for. */
const SOUNDS_LIKE_RESULT =
  /status|error|erro|reason|motivo|message|mensagem|warning|aviso|result|code|success|approved|declin|denied|method|installment|amount/

/** Says nothing about anybody, whatever the field is. */
const HARMLESS_ANYWHERE = /^(?:true|false|\d{1,4})$/i
const HARMLESS_PHRASE = /^[\p{L}\p{N} .,:;!?()_-]{1,60}$/u
const LONG_NUMBER = /\d{5}/
const PLAIN_NAME = /^[A-Za-z][A-Za-z0-9_.-]{0,39}$/
const PLAIN_CODE = /^[\w-]{1,64}$/

/** "user_id=…" swallowed by another field, when the address came badly encoded. */
const PRIVATE_INSIDE =
  /(user_?id|access_?id|handle|merchant_?document)(["']?\s*[=:]\s*["']?)[^&\s"',}]+/gi
/** An e-mail, a CPF, a CNPJ or a phone in the middle of a text. */
const PERSONAL_INSIDE = /[^\s@]+@[^\s@]+|\+?\d(?:[ ./()-]{0,2}\d){9,}/g

const REAL_CHARGE = /^ss-/i
const HIDDEN = "[escondido]"
const MAX_FIELDS = 40
const MAX_SHOWN_CHARS = 500

type Param = { name: string; value: string }

/** One field, already safe to show, keep and copy. */
export type ReadField = { name: string; says: string }

export type ReturnReading = {
  /** In the order they came. */
  fields: ReadField[]
  /** Documented fields that didn't come. */
  missing: string[]
  /** A `warning` came; what it says is among the fields. */
  warned: boolean
  /** "Recusado no débito · tentativa 2", from the `order_id`. */
  title: string
  /** The test's `order_id`, when there is exactly one and it is a test's. */
  testOrderId: string | null
  /** It named a real charge ("ss-…"), which doesn't belong here. */
  realCharge: boolean
}

function plainName(name: string): string {
  return name.toLowerCase().replaceAll(/[^a-z0-9]/g, "")
}

/** The documented code this undocumented field repeats, if any. */
function repeatedCode(param: Param, params: readonly Param[]) {
  if (param.value === "" || WHO_CHARGED.has(plainName(param.name))) return null
  return params.find(
    ({ name, value }) =>
      name !== param.name && SHOWN_WHOLE.has(name) && value === param.value
  )
}

/** Values that say who charged: hidden wherever else they turn up too. */
function privateValues(params: readonly Param[]): string[] {
  return params
    .filter((param) => {
      if (param.value === "") return false
      if (param.name === "order_id") return REAL_CHARGE.test(param.value)
      if (SHOWN_WHOLE.has(param.name)) return false
      const name = plainName(param.name)
      if (WHO_CHARGED.has(name)) return true
      return SOUNDS_PRIVATE.test(name) && !repeatedCode(param, params)
    })
    .map(({ value }) => value)
}

function withoutValue(text: string, value: string): string {
  const literal = value.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&")
  // A very short one would take pieces of ordinary words with it.
  return value.length < 4
    ? text.replaceAll(
        new RegExp(`(^|[^\\p{L}\\p{N}])${literal}(?=$|[^\\p{L}\\p{N}])`, "giu"),
        `$1${HIDDEN}`
      )
    : text.replaceAll(new RegExp(literal, "giu"), HIDDEN)
}

/** Line breaks and invisible characters written out, so a value can't fake a line. */
function visible(text: string): string {
  return text.replaceAll(
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
    (char) => `\\u${(char.codePointAt(0) ?? 0).toString(16).padStart(4, "0")}`
  )
}

/** A text still percent-encoded would carry a hidden value past the search for it. */
function decoded(text: string, rounds = 3): string {
  const once = text.replaceAll(/(?:%[0-9a-f]{2})+/gi, (bytes) => {
    try {
      return decodeURIComponent(bytes)
    } catch {
      return bytes
    }
  })
  return once === text || rounds === 1 ? once : decoded(once, rounds - 1)
}

function shownWhole(value: string, hidden: readonly string[]): string {
  const clean = PLAIN_CODE.test(value)
    ? hidden.reduce(withoutValue, value)
    : hidden
        .reduce(withoutValue, decoded(value))
        .replaceAll(PRIVATE_INSIDE, `$1$2${HIDDEN}`)
        .replaceAll(PERSONAL_INSIDE, HIDDEN)
  const text = visible(clean)
  const extra = text.length - MAX_SHOWN_CHARS
  return extra > 0
    ? `${text.slice(0, MAX_SHOWN_CHARS)}… (mais ${extra} caracteres)`
    : text
}

function isHarmless({ name, value }: Param, hidden: readonly string[]) {
  const sound = plainName(name)
  if (SOUNDS_PRIVATE.test(sound) || LONG_NUMBER.test(value)) return false
  if (shownWhole(value, hidden) !== value) return false
  return (
    HARMLESS_ANYWHERE.test(value) ||
    (SOUNDS_LIKE_RESULT.test(sound) && HARMLESS_PHRASE.test(value))
  )
}

function says(
  param: Param,
  params: readonly Param[],
  hidden: readonly string[]
): string {
  const { name, value } = param
  if (value === "") return "veio vazio"
  if (name === "order_id" && REAL_CHARGE.test(value))
    return "veio, de uma cobrança de verdade"
  if (SHOWN_WHOLE.has(name)) return shownWhole(value, hidden)
  if (WHO_CHARGED.has(plainName(name))) return "veio"
  const same = repeatedCode(param, params)
  if (same) return `igual a ${same.name}`
  if (isHarmless(param, hidden)) return value
  return `veio, valor escondido (${value.length} caracteres)`
}

/** The name as it came; one that isn't a plain word could itself be a value. */
function shownName(name: string, hidden: readonly string[]): string {
  const plain =
    PLAIN_NAME.test(name) &&
    !LONG_NUMBER.test(name) &&
    shownWhole(name, hidden) === name
  return plain ? name : `(nome estranho, ${name.length} caracteres)`
}

/** Every name comes out different, so a list can tell them apart. */
function readFields(params: readonly Param[], hidden: readonly string[]) {
  const seen = new Map<string, number>()
  const fields = params.slice(0, MAX_FIELDS).map((param) => {
    const name = shownName(param.name, hidden)
    const times = (seen.get(name) ?? 0) + 1
    seen.set(name, times)
    return {
      name: times > 1 ? `${name} (${times}ª vez)` : name,
      says: says(param, params, hidden),
    }
  })
  const left = params.length - fields.length
  return left > 0
    ? [...fields, { name: "(e mais)", says: `${left} campos` }]
    : fields
}

/**
 * What came in the address, ready to show: names in order, the charge's
 * codes and the warning whole, who charged only as "veio". A part after
 * "#" is read the same way, in case InfinitePay puts it there.
 *
 * @example readTestReturn("?order_id=teste-debnao-1-k7pq&handle=loja").fields // [{ name: "order_id", says: "teste-debnao-1-k7pq" }, { name: "handle", says: "veio" }]
 */
export function readTestReturn(search: string, hash = ""): ReturnReading {
  const params = [
    ...new URLSearchParams(search),
    ...new URLSearchParams(hash.replace(/^#/, "")),
  ].map(([name, value]) => ({ name, value }))
  const hidden = privateValues(params)
  const valuesOf = (field: string) =>
    params.filter(({ name }) => name === field).map(({ value }) => value)
  const orderIds = new Set(valuesOf("order_id"))
  const [orderId = ""] = orderIds
  const test = orderIds.size === 1 ? readTestOrderId(orderId) : null
  return {
    fields: readFields(params, hidden),
    missing: EXPECTED_FIELDS.filter((field) => valuesOf(field).length === 0),
    warned: valuesOf("warning").length > 0,
    title: tryWords(test),
    testOrderId: test && orderId,
    realCharge: [...orderIds].some((id) => REAL_CHARGE.test(id)),
  }
}
