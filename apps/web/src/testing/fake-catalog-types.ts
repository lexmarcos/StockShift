import type { NamedRef, NetContent } from "@/types/api"

// Shapes shared by FakeCatalogApi and its product routes (a separate file,
// so the two don't import each other).

export type CatalogRoute =
  | "brands"
  | "createBrand"
  | "suggestedBrands"
  | "renameBrand"
  | "deleteBrand"
  | "categories"
  | "createCategory"
  | "suggestedCategories"
  | "renameCategory"
  | "deleteCategory"
  | "tags"
  | "deleteTag"
  | "products"
  | "productsNamed"
  | "product"
  | "createProduct"
  | "updateProduct"
  | "archiveProduct"
  | "unarchiveProduct"
  | "createVariant"
  | "updateVariant"
  | "archiveVariant"
  | "unarchiveVariant"
  | "variantPrices"
  | "barcode"
  | "uploadPhoto"
  | "deletePhoto"
  | "reorderPhotos"
  | "photo"
  | "photoReading"

export type CatalogFailure = { status: number; detail?: string } | "network"

/** What a route handler gets: the parsed body (JSON or form) and path ids. */
export type RouteCall = {
  body: unknown
  form: FormData | null
  params: Record<string, string>
  query: URLSearchParams
  by: NamedRef
}

export type VariantFixture = {
  id?: string
  label?: string | null
  price: number
  netContent?: NetContent | null
  barcodes?: string[]
  archived?: boolean
}

export type ProductFixture = {
  id?: string
  name: string
  brand?: string
  category?: string
  tags?: string[]
  description?: string
  archived?: boolean
  photos?: number
  variants?: VariantFixture[]
}
