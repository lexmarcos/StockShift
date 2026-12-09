import { api } from "@/lib/api-client"
import type { CreateProductRequest, Product } from "@/types/api"

import { productSchema } from "./schemas"

/**
 * `POST /catalog/products` with its variants (at least one). Photos go
 * afterwards: they need the product's id.
 *
 * @example const product = await createProduct({ name: "Kaiak", variants: [{ sale_price_cents: 3990 }] })
 */
export function createProduct(body: CreateProductRequest): Promise<Product> {
  return api.postFor("/catalog/products", body, productSchema)
}
