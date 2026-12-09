/**
 * How the API compares names (tags, variation labels): trimmed and
 * case-insensitive. Accents count ("Pêssego" ≠ "Pessego") — the contract
 * says case-insensitive, nothing more.
 *
 * @example nameKeyOf("  100 ML ") === nameKeyOf("100 ml") // true
 */
export function nameKeyOf(name: string): string {
  return name.trim().toLocaleLowerCase("pt-BR")
}
