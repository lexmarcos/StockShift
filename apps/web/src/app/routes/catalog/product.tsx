import { useParams } from "react-router"

import { ProductDetailScreen } from "@/features/catalog/components/product-detail-screen"
import { ProductLoader } from "@/features/catalog/components/product-loader"

// Readable by everyone signed in; edit and archive need catalog.manage.
export default function ProductRoute() {
  const { productId = "" } = useParams()
  return (
    <ProductLoader productId={productId} title="Produto">
      {(product) => <ProductDetailScreen product={product} />}
    </ProductLoader>
  )
}
