import { ApiError } from "@/lib/api-client"
import { apiErrorMessage } from "@/lib/api-error-message"

import { NET_CONTENT_INVALID } from "./net-content"

// pt-BR for failed catalog calls. Where the call was made and its status
// come first — a 409 on deleting a brand can only mean "in use" — and the
// API's English detail only picks the field and the case within a status.
// Patterns are anchored at the start of the detail, because the API quotes
// what she typed (`name "Kit label" is invalid: …`): an unanchored /label/
// would match a product's name. A reworded detail degrades to the
// per-status message, never to English. Keep in sync with apps/api:
// crates/catalog/module/src/app/error.rs (CatalogError) and the domain
// errors in crates/catalog/domain (text.rs, gtin.rs, variants.rs, tags.rs,
// photo.rs, variant_net_content.rs).

/** The call that failed; decides what a 409 means. */
export type CatalogAction =
  | "save-brand"
  | "delete-brand"
  | "save-category"
  | "delete-category"
  | "save-product"
  | "archive-product"
  | "archive-variant"
  | "unarchive-variant"
  | "upload-photo"
  | "edit-photos"

/** Form fields a catalog error can point at (the caller maps them to paths). */
export type CatalogField =
  | "name"
  | "description"
  | "tags"
  | "label"
  | "price"
  | "netContent"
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
  brandGone: "A marca escolhida foi apagada. Escolha outra.",
  categoryTaken: "Já existe uma categoria com este nome aqui. Escolha outro.",
  categoryInUse:
    "Esta categoria tem produtos ou subcategorias. Mude a categoria dos produtos e apague as subcategorias antes.",
  categoryGone: "A categoria escolhida foi apagada. Escolha outra.",
  tooDeep: "Uma subcategoria não pode ter subcategorias.",
  lastVariant:
    "Esta é a última variação ativa do produto. Para tirá-lo da lista, arquive o produto.",
  unarchiveLabelTaken:
    "Já existe uma variação ativa com este nome. Mude o nome de uma delas antes de reativar.",
  unarchiveNeedsLabels:
    "Com duas ou mais variações ativas, todas precisam de nome. Dê um nome à variação ativa (Editar produto) e reative esta depois.",
  photoTooLarge: "A foto passa de 5 MB. Escolha uma foto menor.",
  photoType: "Formato de foto não aceito. Use JPEG, PNG ou WebP.",
  photoSides: "A foto passa de 20.000 pixels de lado. Escolha outra foto.",
  photoUnreadable: "Não deu para ler esta foto. Escolha outra.",
  tooManyPhotos: "Cada produto pode ter até 8 fotos. Remova uma antes.",
  labelTaken: "Já existe uma variação com este nome. Use outro.",
  labelRequired: "Dê um nome a cada variação.",
  labelInvalid: "Use até 60 caracteres no nome da variação, numa linha só.",
  tooManyVariants:
    "Cadastre até 50 variações de uma vez. Salve e adicione as outras depois.",
  barcodeTaken: "Este código de barras já está em outro produto.",
  barcodeInOwnProduct:
    "Este código de barras já está em outra variação deste produto.",
  barcodeRepeated: "Este código está repetido neste produto.",
  barcodeInvalid:
    "Este código de barras não confere. Confira os números na embalagem.",
  nameInvalid: "Use de 1 a 120 caracteres no nome, numa linha só.",
  catalogNameInvalid: "Use de 1 a 60 caracteres no nome, numa linha só.",
  descriptionInvalid: "Use até 2.000 caracteres na descrição.",
  tagsInvalid: "Use até 20 características, cada uma com até 60 caracteres.",
  priceInvalid: "Preço inválido. Use só números, como 39,90.",
  netContentInvalid: NET_CONTENT_INVALID,
} as const

/** "Este código de barras já está no produto Kaiak." */
export function barcodeTakenBy(productName: string): string {
  return `Este código de barras já está no produto ${productName}.`
}

const form = (message: string): CatalogErrorPlacement => ({
  at: "form",
  message,
})

/** 409 by call site. */
const CONFLICTS: Partial<Record<CatalogAction, CatalogErrorPlacement>> = {
  "save-brand": {
    at: "field",
    field: "name",
    message: CATALOG_MESSAGES.brandTaken,
  },
  "delete-brand": form(CATALOG_MESSAGES.brandInUse),
  "save-category": {
    at: "field",
    field: "name",
    message: CATALOG_MESSAGES.categoryTaken,
  },
  "delete-category": form(CATALOG_MESSAGES.categoryInUse),
  "archive-variant": form(CATALOG_MESSAGES.lastVariant),
  // Unarchiving only conflicts on a label another active variant has.
  "unarchive-variant": form(CATALOG_MESSAGES.unarchiveLabelTaken),
  "upload-photo": form(CATALOG_MESSAGES.tooManyPhotos),
}

/**
 * The barcode a detail is about: `barcode 7891000315507 already belongs…`
 * (409, the spelling saved) or `barcode "7891000315508" is invalid: …` (422,
 * as typed).
 */
function codeIn(detail: string): string | undefined {
  return /^barcode "?(\d{1,14})"?\s/.exec(detail)?.[1]
}

/**
 * The barcode a save's 409 says another product already has (the spelling
 * saved there), or null for any other failure: "Produto novo" offers that
 * product instead of a field error.
 *
 * @example takenBarcode(new ApiError(409, 'barcode 7891000315507 already belongs to product "Kaiak" (…)', null)) // "7891000315507"
 */
export function takenBarcode(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null
  if (!/^barcode \d+ already belongs to/.test(error.detail)) return null
  return codeIn(error.detail) ?? null
}

type DetailRule = readonly [RegExp, CatalogErrorPlacement]

const field = (name: CatalogField, message: string): CatalogErrorPlacement => ({
  at: "field",
  field: name,
  message,
})

/** 409s of a product save (create, edit, add variant), by detail. */
const PRODUCT_CONFLICTS: readonly DetailRule[] = [
  [
    /^barcode \d+ already belongs to/,
    field("barcode", CATALOG_MESSAGES.barcodeTaken),
  ],
  [
    /^another active variant .* label/,
    field("label", CATALOG_MESSAGES.labelTaken),
  ],
  [
    /^a product must keep at least one active variant/,
    form(CATALOG_MESSAGES.lastVariant),
  ],
]

/** 422s, by detail. The first match wins. */
const VALIDATIONS: readonly DetailRule[] = [
  [
    /^barcode ".*" is invalid: listed more than once/,
    field("barcode", CATALOG_MESSAGES.barcodeRepeated),
  ],
  [/^barcode "/, field("barcode", CATALOG_MESSAGES.barcodeInvalid)],
  [
    /^variant label ".*" is used twice/,
    field("label", CATALOG_MESSAGES.labelTaken),
  ],
  [
    /^a product with 2 or more (active )?variants needs a label/,
    field("label", CATALOG_MESSAGES.labelRequired),
  ],
  [/^label "/, field("label", CATALOG_MESSAGES.labelInvalid)],
  [/^sale_price_cents /, field("price", CATALOG_MESSAGES.priceInvalid)],
  // The range ("net_content amount_tenths must be between…") and a body the
  // API couldn't read ("variants[0].net_content: missing field…", "field
  // `net_content.unit` has the wrong type…"), which the form never sends.
  [
    /^(?:field `)?(?:variants\[\d+\]\.)?net_content\b/,
    field("netContent", CATALOG_MESSAGES.netContentInvalid),
  ],
  [/^description "/, field("description", CATALOG_MESSAGES.descriptionInvalid)],
  [/^tags[ :]/, field("tags", CATALOG_MESSAGES.tagsInvalid)],
  [/^name "/, field("name", CATALOG_MESSAGES.nameInvalid)],
  [/^variants: expected 1 to/, form(CATALOG_MESSAGES.tooManyVariants)],
  [/^parent category .* is a subcategory/, form(CATALOG_MESSAGES.tooDeep)],
  [/^file: expected a JPEG, PNG or WebP/, form(CATALOG_MESSAGES.photoType)],
  [/^file: image is \d+x\d+ px/, form(CATALOG_MESSAGES.photoSides)],
  [/^file: /, form(CATALOG_MESSAGES.photoUnreadable)],
]

/** 422s whose wording depends on the call (same detail, other screen). */
const VALIDATIONS_BY_ACTION: Partial<
  Record<CatalogAction, readonly DetailRule[]>
> = {
  "save-brand": [
    [/^name "/, field("name", CATALOG_MESSAGES.catalogNameInvalid)],
  ],
  "save-category": [
    [/^name "/, field("name", CATALOG_MESSAGES.catalogNameInvalid)],
  ],
  "unarchive-variant": [
    [/needs a label/, form(CATALOG_MESSAGES.unarchiveNeedsLabels)],
  ],
}

/** 404s of a product save that name what's gone: `brand {id} not found`. */
const PRODUCT_NOT_FOUND: readonly DetailRule[] = [
  [/^brand \S+ not found/, form(CATALOG_MESSAGES.brandGone)],
  [/^category \S+ not found/, form(CATALOG_MESSAGES.categoryGone)],
]

function byDetail(
  rules: readonly DetailRule[],
  detail: string
): CatalogErrorPlacement | null {
  const match = rules.find(([pattern]) => pattern.test(detail))
  if (!match) return null
  const placement = match[1]
  if (placement.at === "form") return placement
  const code = codeIn(detail)
  return code ? { ...placement, code } : placement
}

function describeValidation(
  detail: string,
  action: CatalogAction
): CatalogErrorPlacement {
  return (
    byDetail(VALIDATIONS_BY_ACTION[action] ?? [], detail) ??
    byDetail(VALIDATIONS, detail) ??
    form(CATALOG_MESSAGES.invalid)
  )
}

function describeConflict(
  detail: string,
  action: CatalogAction
): CatalogErrorPlacement {
  return (
    CONFLICTS[action] ??
    byDetail(PRODUCT_CONFLICTS, detail) ??
    form(CATALOG_MESSAGES.conflict)
  )
}

function describeNotFound(
  detail: string,
  action: CatalogAction
): CatalogErrorPlacement {
  const gone =
    action === "save-product" ? byDetail(PRODUCT_NOT_FOUND, detail) : null
  return gone ?? form(CATALOG_MESSAGES.notFound)
}

const BY_STATUS: Readonly<Record<number, string>> = {
  403: CATALOG_MESSAGES.forbidden,
  // Only photo uploads have a size limit worth a 413.
  413: CATALOG_MESSAGES.photoTooLarge,
}

/**
 * A failed catalog call → pt-BR message and where it goes. Never shows the
 * API's English detail; 429/503/offline come from `apiErrorMessage`.
 *
 * @example describeCatalogError(new ApiError(409, "brand 0193… is in use; move its products to another brand first", null), "delete-brand")
 * // { at: "form", message: "Esta marca está em produtos. Troque a marca deles antes de apagar." }
 */
export function describeCatalogError(
  error: unknown,
  action: CatalogAction
): CatalogErrorPlacement {
  if (!(error instanceof ApiError)) return form(apiErrorMessage(error))
  if (error.status === 409) return describeConflict(error.detail, action)
  if (error.status === 422) return describeValidation(error.detail, action)
  if (error.status === 404) return describeNotFound(error.detail, action)
  return form(BY_STATUS[error.status] ?? apiErrorMessage(error))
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
