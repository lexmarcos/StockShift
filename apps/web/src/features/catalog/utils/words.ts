/**
 * "Nenhum produto", "1 produto", "12 produtos".
 *
 * @example productCountLabel(2) // "2 produtos"
 */
export function productCountLabel(count: number): string {
  if (count === 0) return "Nenhum produto"
  return count === 1 ? "1 produto" : `${count} produtos`
}

/**
 * "A, B, C e D".
 *
 * @example joinNames(["Avon", "Natura", "Eudora"]) // "Avon, Natura e Eudora"
 */
export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join("")
  return `${names.slice(0, -1).join(", ")} e ${names.at(-1)}`
}
