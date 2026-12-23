import { useParams } from "react-router"

import { ProductDetailScreen } from "@/features/catalog/components/product-detail-screen"
import { ProductLoader } from "@/features/catalog/components/product-loader"
import { AddToEntryButton } from "@/features/inventory/components/add-to-entry-button"
import { StorePrices } from "@/features/inventory/components/store-prices"

import { variantRef } from "../inventory/catalog-lookup"

// Readable by everyone signed in; edit and archive need catalog.manage.
// Each active variation's label also shows its price in each store and,
// for who receives stock, "Dar entrada" (the inventory feature, composed
// here; an archived product takes no entry).
export default function ProductRoute() {
  const { productId = "" } = useParams()
  return (
    <ProductLoader productId={productId} title="Produto">
      {(product) => {
        const variantIds = product.variants
          .filter((variant) => !variant.archived)
          .map((variant) => variant.id)
        return (
          <ProductDetailScreen
            product={product}
            renderVariantExtra={(variant, subject) => (
              <>
                <StorePrices
                  variantId={variant.id}
                  variantIds={variantIds}
                  defaultPriceCents={variant.sale_price_cents}
                  subject={subject}
                />
                {!product.archived && (
                  <AddToEntryButton
                    variant={variantRef(variant, product)}
                    subject={subject}
                  />
                )}
              </>
            )}
          />
        )
      }}
    </ProductLoader>
  )
}
