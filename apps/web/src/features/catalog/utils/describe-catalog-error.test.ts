import { describe, expect, it } from "vitest"

import { ApiError, NetworkError } from "@/lib/api-client"

import {
  barcodeTakenBy,
  CATALOG_MESSAGES,
  catalogErrorMessage,
  describeCatalogError,
  type CatalogAction,
} from "./describe-catalog-error"

const apiError = (status: number, detail = "whatever") =>
  new ApiError(status, detail, null)

describe("describeCatalogError", () => {
  it.each<[CatalogAction, string]>([
    ["delete-brand", CATALOG_MESSAGES.brandInUse],
    ["delete-category", CATALOG_MESSAGES.categoryInUse],
    ["archive-variant", CATALOG_MESSAGES.lastVariant],
    ["upload-photo", CATALOG_MESSAGES.tooManyPhotos],
  ])("reads a 409 on %s by where it happened", (action, message) => {
    expect(describeCatalogError(apiError(409), action)).toEqual({
      at: "form",
      message,
    })
  })

  it.each<CatalogAction>(["save-brand", "save-category"])(
    "puts a duplicate name on %s at the name field",
    (action) => {
      expect(describeCatalogError(apiError(409), action)).toMatchObject({
        at: "field",
        field: "name",
      })
    }
  )

  it("points a duplicate barcode at its field, with the code", () => {
    const error = apiError(
      409,
      'barcode 7891000315507 is already used by product "Kaiak"'
    )
    expect(describeCatalogError(error, "save-product")).toEqual({
      at: "field",
      field: "barcode",
      code: "7891000315507",
      message: CATALOG_MESSAGES.barcodeTaken,
    })
  })

  it("places 422s at the field the detail names", () => {
    expect(
      describeCatalogError(
        apiError(
          422,
          'variants[0].barcodes[1]: "12345670" is not a valid GTIN'
        ),
        "save-product"
      )
    ).toMatchObject({ at: "field", field: "barcode", code: "12345670" })
    expect(
      describeCatalogError(
        apiError(422, "name: must be 1 to 120 characters"),
        "save-product"
      )
    ).toMatchObject({ field: "name", message: CATALOG_MESSAGES.nameInvalid })
    expect(
      describeCatalogError(
        apiError(422, "variants[1].label: required when …"),
        "save-product"
      )
    ).toMatchObject({ field: "label", message: "Dê um nome a cada variação." })
  })

  it("explains the two-level limit on categories", () => {
    expect(
      catalogErrorMessage(
        apiError(422, "parent_id: two levels at most"),
        "save-category"
      )
    ).toBe(CATALOG_MESSAGES.tooDeep)
  })

  it.each([
    [413, CATALOG_MESSAGES.photoTooLarge],
    [415, CATALOG_MESSAGES.photoType],
    [403, CATALOG_MESSAGES.forbidden],
    [404, CATALOG_MESSAGES.notFound],
  ])("maps %i on a photo upload", (status, message) => {
    expect(catalogErrorMessage(apiError(status), "upload-photo")).toBe(message)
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
