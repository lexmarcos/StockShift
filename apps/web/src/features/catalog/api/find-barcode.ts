import { api, ApiError } from "@/lib/api-client"

import type { BarcodeLookup } from "../types"
import { barcodeLookupSchema } from "./schemas"

/**
 * `GET /catalog/barcodes/{code}`: which product and variant carry `code`,
 * or null when none does. Used to name the product in a duplicate-barcode
 * message (and later by the scanner).
 *
 * @example const owner = await findBarcode("7891000315507")
 */
export async function findBarcode(code: string): Promise<BarcodeLookup | null> {
  try {
    return await api.get(
      `/catalog/barcodes/${encodeURIComponent(code)}`,
      barcodeLookupSchema
    )
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null
    throw error
  }
}
