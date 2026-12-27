// What is wrong with a card file, in the words of the paper card: the
// contract's field names are English, for programs.

type Issue = {
  readonly path: readonly PropertyKey[]
  readonly keys?: readonly string[]
}

const MAX_SHOWN = 6

const FIELDS = new Map<PropertyKey, string>([
  ["source_file", "nome do arquivo de origem"],
  ["status", "situação"],
  ["customer", "cliente"],
  ["name", "nome"],
  ["phone", "telefone"],
  ["store", "loja"],
  ["opening_cents", "valor antes da primeira linha"],
  ["opening_note", "explicação do valor antes da primeira linha"],
  ["lines", "linhas"],
  ["kind", "compra ou pagamento"],
  ["amount_cents", "valor"],
  ["date", "data"],
  ["written", "texto escrito"],
  ["description", "descrição"],
  ["confidence", "certeza da leitura (a baixa pede uma pergunta)"],
  ["written_balances", "subtotais escritos"],
  ["after_line", "linha a que se refere"],
  ["balance_cents", "saldo"],
  ["balance_date", "data do saldo"],
  ["due_on", "prazo"],
  ["questions", "perguntas"],
  ["text", "texto"],
  ["line", "linha a que se refere"],
  ["blocks", "se impede a importação"],
])

/** One entry of a list: "linha 3". */
const ENTRIES = new Map<PropertyKey, string>([
  ["lines", "linha"],
  ["written_balances", "subtotal"],
  ["questions", "pergunta"],
])

function placeWords(path: readonly PropertyKey[]): string {
  const [list, at] = path
  const entry = list === undefined ? undefined : ENTRIES.get(list)
  const last = path.at(-1)
  const field = last === undefined ? undefined : FIELDS.get(last)
  if (entry && typeof at === "number")
    return path.length === 2 || !field
      ? `${entry} ${at + 1}`
      : `${entry} ${at + 1}: ${field}`
  return field ?? "ficha"
}

function issueWords(issue: Issue): string[] {
  const place = placeWords(issue.path)
  if (issue.keys)
    return issue.keys.map((key) => `campo que não existe no formato: ${key}`)
  return [place]
}

/**
 * A card file's format problems as short lines, the first ones only.
 *
 * @example formatCardIssues([{ path: ["lines", 2, "amount_cents"] }]) // ["Linha 3: valor"]
 */
export function formatCardIssues(issues: readonly Issue[]): string[] {
  const all = [...new Set(issues.flatMap(issueWords))].map(
    (words) => words.charAt(0).toUpperCase() + words.slice(1)
  )
  const rest = all.length - MAX_SHOWN
  if (rest <= 0) return all
  return [...all.slice(0, MAX_SHOWN), `E mais ${rest}.`]
}
