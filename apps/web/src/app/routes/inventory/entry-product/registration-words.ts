import type { HintField } from "@/features/catalog/utils/photo-reading-fill"
import { MAX_ENTRY_ITEMS } from "@/features/inventory/utils/entry-draft"
import type { RegisteredOutcome } from "@/features/inventory/utils/entry-missed-codes"
import type { Notice } from "@/lib/toasts"
import { formatBrl, parseBrlToCents } from "@/utils/money"

// What "Produto novo" says, as pure functions (tested word for word).

/**
 * A sale price at or below the cost: a warning, never a refusal (a gift
 * may sell at cost), most often the two fields swapped. Null when fine or
 * when either isn't a price yet.
 *
 * @example belowCostWarning("19,90", "24,90") // "O preço de venda (R$ 19,90) está abaixo do custo (R$ 24,90). Confira…"
 */
export function belowCostWarning(price: string, cost: string): string | null {
  const sale = parseBrlToCents(price)
  const paid = parseBrlToCents(cost)
  if (!sale.ok || !paid.ok || sale.cents > paid.cents) return null
  if (sale.cents === paid.cents)
    return `O preço de venda (${formatBrl(sale.cents)}) é igual ao custo. Confira se os valores estão certos.`
  return `O preço de venda (${formatBrl(sale.cents)}) está abaixo do custo (${formatBrl(paid.cents)}). Confira se os valores não estão trocados.`
}

/** Read from the photo, by field: the word and whether it's feminine. */
const READ_FIELD_WORDS: Partial<Record<HintField, [string, boolean]>> = {
  name: ["nome", false],
  brandId: ["marca", true],
  categoryId: ["categoria", true],
  label: ["tamanho", false],
}

function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/**
 * The line under the photo once the reading answered: what it filled.
 *
 * @example photoReadWords(["name", "brandId", "label"]) // "Nome, marca e tamanho lidos da foto. Confira."
 */
export function photoReadWords(filled: readonly HintField[]): string {
  const words = filled.flatMap((field) => {
    const word = READ_FIELD_WORDS[field]
    return word ? [word] : []
  })
  if (words.length === 0)
    return "A foto não trouxe nome, marca nem tamanho. Preencha à mão."
  const names = words.map(([word]) => word)
  const list =
    names.length === 1
      ? (names[0] ?? "")
      : `${names.slice(0, -1).join(", ")} e ${names.at(-1) ?? ""}`
  const only = words.length === 1 ? words[0] : undefined
  const read = only ? (only[1] ? "lida" : "lido") : "lidos"
  return `${capitalized(list)} ${read} da foto. Confira.`
}

/** How the line came into the entry. */
export type LineSource =
  /** Registered here. */
  | "registered"
  /** The code had a product when the page opened. */
  | "existing"
  /** "Usar este produto" after someone registered the code first. */
  | "chosen"

function leadWords(source: LineSource, title: string): string {
  if (source === "registered") return `${title} cadastrado`
  if (source === "existing") return `Este código já tem cadastro: ${title}`
  return title
}

function addedWords(source: LineSource, title: string, units: number) {
  if (source === "existing")
    return `Este código já tem cadastro: ${title}. Incluído na entrada.`
  return `${leadWords(source, title)}: ${units} un. na entrada`
}

/**
 * The toast after "Produto novo" wrote (or couldn't write) the line.
 *
 * @example entryLineToast("registered", "Batom Matte", 2, "added") // { tone: "success", title: "Batom Matte cadastrado: 2 un. na entrada" }
 */
export function entryLineToast(
  source: LineSource,
  title: string,
  units: number,
  outcome: RegisteredOutcome
): Notice {
  const lead = leadWords(source, title)
  if (outcome === "locked")
    return {
      tone: "info",
      title: `${lead}. A entrada espera “Tentar de novo”: inclua o produto depois.`,
    }
  if (outcome === "full")
    return {
      tone: "warning",
      title: `${lead}. A entrada chegou a ${MAX_ENTRY_ITEMS} itens: registre esta e dê outra entrada para o resto.`,
    }
  if (outcome === "present" && source !== "existing")
    return { tone: "success", title: `${lead}. Já estava na entrada.` }
  return { tone: "success", title: addedWords(source, title, units) }
}
