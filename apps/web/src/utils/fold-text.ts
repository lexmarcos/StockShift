/**
 * Text as a comparison reads it: lowercase, without accents, like the API's
 * own searches ("JANDUÍS" ~ "janduis").
 *
 * @example foldText("Perfumes Édens") // "perfumes edens"
 */
export function foldText(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR")
}
