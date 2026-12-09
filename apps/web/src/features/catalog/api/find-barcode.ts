import { api, ApiError } from "@/lib/api-client"
import type { BarcodeMatch } from "@/types/api"

import { barcodeMatchSchema } from "./schemas"

/**
 * `GET /catalog/barcodes/{code}`: which product and variant carry `code`,
 * or null when none does. Used to name the product in a duplicate-barcode
 * message (and later by the scanner).
 *
 * @example const owner = await findBarcode("7891000315507")
 */
export async function findBarcode(code: string): Promise<BarcodeMatch | null> {
  try {
    return await api.get(
      `/catalog/barcodes/${encodeURIComponent(code)}`,
      barcodeMatchSchema
    )
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null
    throw error
  }
}
