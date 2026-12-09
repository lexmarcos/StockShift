import { ApiError } from "@/lib/api-client"
import { apiErrorMessage } from "@/lib/api-error-message"

// pt-BR for failed catalog calls. The API's English details aren't final
// (it's built against the same contract in parallel), so the message comes
// from WHERE the call was made and its status first — a 409 on deleting a
// brand can only mean "in use" — and fragments of the detail only pick a
// field on 422s. A reworded detail degrades to the per-status message,
// never to English. Keep FIELD_FRAGMENTS in sync with apps/api at merge.

/** The call that failed; decides what a 409 means. */
export type CatalogAction =
  | "save-brand"
  | "delete-brand"
  | "save-category"
  | "delete-category"
  | "save-product"
  | "archive-product"
  | "archive-variant"
  | "upload-photo"
  | "edit-photos"

/** Form fields a catalog error can point at (the caller maps them to paths). */
export type CatalogField =
  | "name"
  | "description"
  | "label"
  | "price"
  | "weight"
  | "barcode"

export type CatalogErrorPlacement =
  | { at: "form"; message: string }
  | { at: "field"; field: CatalogField; message: string; code?: string }

export const CATALOG_MESSAGES = {
  forbidden:
    "Você não tem permissão para alterar produtos. Peça a quem administra a empresa.",
  notFound:
    "Isto não existe mais: outra pessoa pode ter apagado. Atualize a página.",
  conflict: "Os dados mudaram enquanto você editava. Atualize e tente de novo.",
  invalid: "Alguns dados não foram aceitos. Confira os campos e tente de novo.",
  brandTaken: "Já existe uma marca com este nome. Escolha outro.",
  brandInUse:
    "Esta marca está em produtos. Troque a marca deles antes de apagar.",
  categoryTaken: "Já existe uma categoria com este nome aqui. Escolha outro.",
  categoryInUse:
    "Esta categoria tem produtos ou subcategorias. Mude a categoria dos produtos e apague as subcategorias antes.",
  tooDeep: "Uma subcategoria não pode ter subcategorias.",
  lastVariant:
    "Esta é a última variação ativa do produto. Para tirá-lo da lista, arquive o produto.",
  photoTooLarge: "A foto passa de 5 MB. Escolha uma foto menor.",
  photoType: "Formato de foto não aceito. Use JPEG, PNG ou WebP.",
  tooManyPhotos: "Cada produto pode ter até 8 fotos. Remova uma antes.",
  labelTaken: "Já existe uma variação com este nome. Use outro.",
  barcodeTaken: "Este código de barras já está em outro produto.",
  barcodeInvalid:
    "Este código de barras não confere. Confira os números na embalagem.",
  nameInvalid: "Use de 1 a 120 caracteres no nome.",
  descriptionInvalid: "Use até 2.000 caracteres na descrição.",
  priceInvalid: "Preço inválido. Use só números, como 39,90.",
  weightInvalid: "Informe o peso em gramas, maior que zero.",
} as const

/** "Este código de barras já está no produto Kaiak." */
export function barcodeTakenBy(productName: string): string {
  return `Este código de barras já está no produto ${productName}.`
}

/** 409 by call site. */
const CONFLICTS: Partial<Record<CatalogAction, CatalogErrorPlacement>> = {
  "save-brand": {
    at: "field",
    field: "name",
    message: CATALOG_MESSAGES.brandTaken,
  },
  "delete-brand": { at: "form", message: CATALOG_MESSAGES.brandInUse },
  "save-category": {
    at: "field",
    field: "name",
    message: CATALOG_MESSAGES.categoryTaken,
  },
  "delete-category": { at: "form", message: CATALOG_MESSAGES.categoryInUse },
  "archive-variant": { at: "form", message: CATALOG_MESSAGES.lastVariant },
  "upload-photo": { at: "form", message: CATALOG_MESSAGES.tooManyPhotos },
}

// A 422 detail names the field it rejected first ("variants[0].label: …",
// "name: …"). Order matters: "label"/"barcode" before "name".
const FIELD_FRAGMENTS: ReadonlyArray<readonly [RegExp, CatalogField, string]> =
  [
    [/label/, "label", CATALOG_MESSAGES.labelTaken],
    [/barcode/, "barcode", CATALOG_MESSAGES.barcodeInvalid],
    [/price/, "price", CATALOG_MESSAGES.priceInvalid],
    [/weight/, "weight", CATALOG_MESSAGES.weightInvalid],
    [/^description/, "description", CATALOG_MESSAGES.descriptionInvalid],
    [/^name/, "name", CATALOG_MESSAGES.nameInvalid],
  ]

/** The first 8–14 digit run in a detail: the barcode it's about. */
function codeIn(detail: string): string | undefined {
  return /\b(\d{8,14})\b/.exec(detail)?.[1]
}

function describeValidation(
  detail: string,
  action: CatalogAction
): CatalogErrorPlacement {
  if (action === "save-category" && detail.includes("parent")) {
    return { at: "form", message: CATALOG_MESSAGES.tooDeep }
  }
  const match = FIELD_FRAGMENTS.find(([pattern]) => pattern.test(detail))
  if (!match) return { at: "form", message: CATALOG_MESSAGES.invalid }
  const [, field, message] = match
  if (field === "label" && !/already|unique|duplicate/.test(detail)) {
    return { at: "field", field, message: "Dê um nome a cada variação." }
  }
  return { at: "field", field, message, code: codeIn(detail) }
}

function describeConflict(
  detail: string,
  action: CatalogAction
): CatalogErrorPlacement {
  const bySite = CONFLICTS[action]
  if (bySite) return bySite
  if (/barcode/.test(detail)) {
    const placement: CatalogErrorPlacement = {
      at: "field",
      field: "barcode",
      message: CATALOG_MESSAGES.barcodeTaken,
    }
    const code = codeIn(detail)
    return code ? { ...placement, code } : placement
  }
  if (/label/.test(detail)) {
    return { at: "field", field: "label", message: CATALOG_MESSAGES.labelTaken }
  }
  return { at: "form", message: CATALOG_MESSAGES.conflict }
}

const BY_STATUS: Readonly<Record<number, string>> = {
  403: CATALOG_MESSAGES.forbidden,
  404: CATALOG_MESSAGES.notFound,
  413: CATALOG_MESSAGES.photoTooLarge,
  415: CATALOG_MESSAGES.photoType,
}

/**
 * A failed catalog call → pt-BR message and where it goes. Never shows the
 * API's English detail; 429/503/offline come from `apiErrorMessage`.
 *
 * @example describeCatalogError(new ApiError(409, "brand is used by 2 product(s)", null), "delete-brand")
 * // { at: "form", message: "Esta marca está em produtos. Troque a marca deles antes de apagar." }
 */
export function describeCatalogError(
  error: unknown,
  action: CatalogAction
): CatalogErrorPlacement {
  if (!(error instanceof ApiError)) {
    return { at: "form", message: apiErrorMessage(error) }
  }
  if (error.status === 409) return describeConflict(error.detail, action)
  if (error.status === 422) return describeValidation(error.detail, action)
  const message = BY_STATUS[error.status] ?? apiErrorMessage(error)
  return { at: "form", message }
}

/**
 * Just the sentence, for a toast or an alert.
 *
 * @example notify({ tone: "error", title: catalogErrorMessage(error, "archive-product") })
 */
export function catalogErrorMessage(
  error: unknown,
  action: CatalogAction
): string {
  return describeCatalogError(error, action).message
}
