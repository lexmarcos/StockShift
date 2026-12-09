import { useParams } from "react-router"

import { ProductDetailScreen } from "@/features/catalog/components/product-detail-screen"
import { ProductLoader } from "@/features/catalog/components/product-loader"
import { StorePrices } from "@/features/inventory/components/store-prices"

// Readable by everyone signed in; edit and archive need catalog.manage.
// Each active variation's label also shows its price in each store (the
// inventory feature, composed here).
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
              <StorePrices
                variantId={variant.id}
                variantIds={variantIds}
                defaultPriceCents={variant.sale_price_cents}
                subject={subject}
              />
            )}
          />
        )
      }}
    </ProductLoader>
  )
}
