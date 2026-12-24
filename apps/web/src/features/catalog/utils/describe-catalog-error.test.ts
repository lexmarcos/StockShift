import { describe, expect, it } from "vitest"

import { ApiError, NetworkError } from "@/lib/api-client"

import {
  barcodeTakenBy,
  CATALOG_MESSAGES,
  catalogErrorMessage,
  describeCatalogError,
  type CatalogAction,
} from "./describe-catalog-error"

// Details copied from the API (apps/api/crates/catalog: module/src/app/
// error.rs and the domain crate), so a reworded detail there shows up here.
const ID = "0193b7a2-4c1e-7f00-8000-000000000001"

const apiError = (status: number, detail = "whatever") =>
  new ApiError(status, detail, null)

describe("describeCatalogError", () => {
  it.each<[CatalogAction, string, string]>([
    [
      "delete-brand",
      `brand ${ID} is in use; move its products to another brand first`,
      CATALOG_MESSAGES.brandInUse,
    ],
    [
      "delete-category",
      `category ${ID} is in use; it has products or subcategories; move or delete them first`,
      CATALOG_MESSAGES.categoryInUse,
    ],
    [
      "archive-variant",
      "a product must keep at least one active variant; add or unarchive another one first",
      CATALOG_MESSAGES.lastVariant,
    ],
    [
      "unarchive-variant",
      "another active variant of this product already has this label (labels ignore case)",
      CATALOG_MESSAGES.unarchiveLabelTaken,
    ],
    [
      "upload-photo",
      "a product has at most 8 photos; delete one first",
      CATALOG_MESSAGES.tooManyPhotos,
    ],
  ])("reads a 409 on %s by where it happened", (action, detail, message) => {
    expect(describeCatalogError(apiError(409, detail), action)).toEqual({
      at: "form",
      message,
    })
  })

  it.each<[CatalogAction, string, string]>([
    [
      "save-brand",
      "a brand with this name already exists",
      CATALOG_MESSAGES.brandTaken,
    ],
    [
      "save-category",
      "a category at this level with this name already exists",
      CATALOG_MESSAGES.categoryTaken,
    ],
  ])(
    "puts a duplicate name on %s at the name field",
    (action, detail, message) => {
      expect(describeCatalogError(apiError(409, detail), action)).toEqual({
        at: "field",
        field: "name",
        message,
      })
    }
  )

  it("points a duplicate barcode at its field, with the code as saved", () => {
    const error = apiError(
      409,
      `barcode 036000291452 already belongs to product "Kaiak" (${ID})`
    )
    expect(describeCatalogError(error, "save-product")).toEqual({
      at: "field",
      field: "barcode",
      code: "036000291452",
      message: CATALOG_MESSAGES.barcodeTaken,
    })
  })

  it.each([
    [
      "another active variant of this product already has this label (labels ignore case)",
      { at: "field", field: "label", message: CATALOG_MESSAGES.labelTaken },
    ],
    [
      "a product must keep at least one active variant; add or unarchive another one first",
      { at: "form", message: CATALOG_MESSAGES.lastVariant },
    ],
  ])("reads a product save's 409 %j by its detail", (detail, placement) => {
    expect(describeCatalogError(apiError(409, detail), "save-product")).toEqual(
      placement
    )
  })

  it.each([
    [
      'barcode "7891000315508" is invalid: check digit does not match (GTIN)',
      "barcode",
      CATALOG_MESSAGES.barcodeInvalid,
    ],
    [
      'barcode "0036000291452" is invalid: listed more than once in this request',
      "barcode",
      CATALOG_MESSAGES.barcodeRepeated,
    ],
    [
      'variant label "M" is used twice; labels must differ (ignoring case)',
      "label",
      CATALOG_MESSAGES.labelTaken,
    ],
    [
      "a product with 2 or more variants needs a label on every variant",
      "label",
      CATALOG_MESSAGES.labelRequired,
    ],
    [
      "a product with 2 or more active variants needs a label on every one; label the existing variant first",
      "label",
      CATALOG_MESSAGES.labelRequired,
    ],
    [
      'label "xxxx" is invalid: longer than 60 characters',
      "label",
      CATALOG_MESSAGES.labelInvalid,
    ],
    [
      "sale_price_cents must be >= 0, got -1",
      "price",
      CATALOG_MESSAGES.priceInvalid,
    ],
    [
      "net_content amount_tenths must be between 1 and 1000000 (0.1 to 100000 g or ml), got 0",
      "netContent",
      CATALOG_MESSAGES.netContentInvalid,
    ],
    [
      "variants[1].net_content: missing field `unit`",
      "netContent",
      CATALOG_MESSAGES.netContentInvalid,
    ],
    [
      "field `net_content.unit` has the wrong type or value",
      "netContent",
      CATALOG_MESSAGES.netContentInvalid,
    ],
    [
      'description "…" is invalid: longer than 2000 characters',
      "description",
      CATALOG_MESSAGES.descriptionInvalid,
    ],
    [
      "tags: expected at most 20 distinct tags, got 21",
      "tags",
      CATALOG_MESSAGES.tagsInvalid,
    ],
    [
      'tags "  " is invalid: must not be blank',
      "tags",
      CATALOG_MESSAGES.tagsInvalid,
    ],
    [
      'name "" is invalid: must not be blank',
      "name",
      CATALOG_MESSAGES.nameInvalid,
    ],
  ])("places the 422 %j at its field", (detail, field, message) => {
    expect(
      describeCatalogError(apiError(422, detail), "save-product")
    ).toMatchObject({ at: "field", field, message })
  })

  it("reads the field from the start of the detail, not from what she typed", () => {
    const error = apiError(
      422,
      'name "Kit label barcode net_content tags: verão" is invalid: must be a single line without control characters'
    )
    expect(describeCatalogError(error, "save-product")).toEqual({
      at: "field",
      field: "name",
      message: CATALOG_MESSAGES.nameInvalid,
    })
  })

  it("names the typed barcode a 422 is about", () => {
    const error = apiError(
      422,
      'barcode "7891000315508" is invalid: check digit does not match (GTIN)'
    )
    expect(describeCatalogError(error, "save-product")).toMatchObject({
      code: "7891000315508",
    })
  })

  it.each<CatalogAction>(["save-brand", "save-category"])(
    "gives %s the 60-character name limit",
    (action) => {
      const error = apiError(
        422,
        'name "xxx" is invalid: longer than 60 characters'
      )
      expect(catalogErrorMessage(error, action)).toBe(
        CATALOG_MESSAGES.catalogNameInvalid
      )
    }
  )

  it("explains the two-level limit on categories", () => {
    expect(
      catalogErrorMessage(
        apiError(
          422,
          `parent category ${ID} is a subcategory (or no longer exists); categories have two levels`
        ),
        "save-category"
      )
    ).toBe(CATALOG_MESSAGES.tooDeep)
  })

  it("asks to label the active variant before unarchiving another", () => {
    const error = apiError(
      422,
      "a product with 2 or more active variants needs a label on every one; label the existing variant first"
    )
    expect(catalogErrorMessage(error, "unarchive-variant")).toBe(
      CATALOG_MESSAGES.unarchiveNeedsLabels
    )
  })

  it("says too many variations at once", () => {
    expect(
      catalogErrorMessage(
        apiError(422, "variants: expected 1 to 50, got 51"),
        "save-product"
      )
    ).toBe(CATALOG_MESSAGES.tooManyVariants)
  })

  it.each([
    [
      413,
      "file too large: expected at most 5242880 bytes (5 MB), got 5300000",
      CATALOG_MESSAGES.photoTooLarge,
    ],
    [
      413,
      "file too large: expected at most 5242880 bytes (5 MB)",
      CATALOG_MESSAGES.photoTooLarge,
    ],
    [
      422,
      "file: expected a JPEG, PNG or WebP image",
      CATALOG_MESSAGES.photoType,
    ],
    [
      422,
      "file: image is 20001x10 px, expected 1 to 20000 px per side",
      CATALOG_MESSAGES.photoSides,
    ],
    [
      422,
      "file: unreadable image/png header",
      CATALOG_MESSAGES.photoUnreadable,
    ],
    [403, "missing permission", CATALOG_MESSAGES.forbidden],
    [404, `product ${ID} not found`, CATALOG_MESSAGES.notFound],
  ])("maps %i %j on a photo upload", (status, detail, message) => {
    expect(catalogErrorMessage(apiError(status, detail), "upload-photo")).toBe(
      message
    )
  })

  it.each([
    [`brand ${ID} not found`, CATALOG_MESSAGES.brandGone],
    [`category ${ID} not found`, CATALOG_MESSAGES.categoryGone],
    [`product ${ID} not found`, CATALOG_MESSAGES.notFound],
  ])("says what's gone on a product save's 404 %j", (detail, message) => {
    expect(catalogErrorMessage(apiError(404, detail), "save-product")).toBe(
      message
    )
  })

  it("falls back to pt-BR, never the English detail", () => {
    expect(catalogErrorMessage(apiError(409, "brand x"), "save-product")).toBe(
      CATALOG_MESSAGES.conflict
    )
    expect(catalogErrorMessage(apiError(422, "zzz"), "save-product")).toBe(
      CATALOG_MESSAGES.invalid
    )
    expect(
      catalogErrorMessage(new NetworkError("/catalog", null), "save-brand")
    ).toBe("Sem conexão com o servidor. Confira a internet e tente de novo.")
    expect(catalogErrorMessage(apiError(503), "save-brand")).toBe(
      "Servidor ocupado. Tente de novo em instantes."
    )
  })
})

describe("barcodeTakenBy", () => {
  it("names the product that has the code", () => {
    expect(barcodeTakenBy("Kaiak")).toBe(
      "Este código de barras já está no produto Kaiak."
    )
  })
})
