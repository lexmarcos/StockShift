import { ApiError } from "@/lib/api-client"

import { settingsErrorMessage } from "./describe-settings-error"

// What the API takes as a logo (`crates/identity/domain/src/logo.rs`),
// checked before sending so a file it would refuse never uses mobile data.

export const MAX_LOGO_BYTES = 2 * 1024 * 1024
export const LOGO_TYPES: readonly string[] = ["image/jpeg", "image/png"]

const WRONG_TYPE = "A logo precisa ser JPG ou PNG. Escolha outra imagem."
const TOO_LARGE = "A imagem passa de 2 MB. Escolha uma menor."

const MEGABYTES = new Intl.NumberFormat("pt-BR", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
})

/** Rounded up: a file just over 2 MB must not read "2,0 MB". */
function megabytes(bytes: number): string {
  return MEGABYTES.format(Math.ceil((bytes / 1024 / 1024) * 10) / 10)
}

/**
 * Why a picked file can't be the logo, or `null`. A file whose type the
 * phone doesn't tell goes on: the API reads it from the bytes.
 *
 * @example logoFileProblem(file) // "A imagem tem 3,4 MB e o limite é 2 MB. Escolha uma menor."
 */
export function logoFileProblem(
  file: Pick<File, "type" | "size">
): string | null {
  if (file.type !== "" && !LOGO_TYPES.includes(file.type)) return WRONG_TYPE
  if (file.size > MAX_LOGO_BYTES)
    return `A imagem tem ${megabytes(file.size)} MB e o limite é 2 MB. Escolha uma menor.`
  if (file.size === 0) return "O arquivo está vazio. Escolha outra imagem."
  return null
}

/**
 * A logo the API refused, or didn't answer about, in pt-BR.
 *
 * @example logoErrorMessage(new ApiError(415, "expected a JPEG or PNG image", null))
 */
export function logoErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return settingsErrorMessage(error)
  if (error.status === 413) return TOO_LARGE
  if (error.status === 415) return WRONG_TYPE
  if (error.status === 422)
    return "Não deu para ler essa imagem. Ela pode estar com defeito ou ser grande demais (até 8.000 pixels de cada lado)."
  return settingsErrorMessage(error)
}
