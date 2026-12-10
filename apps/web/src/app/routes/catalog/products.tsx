import { ProductsScreen } from "@/features/catalog/components/products-screen"
import { ProductStockLine } from "@/features/inventory/components/product-stock-line"

// Readable by everyone signed in; "Cadastrar produto" needs catalog.manage.
// Each row's stock line comes from the inventory feature, composed here: one
// request per loaded page, nothing for someone who reaches no store.
export default function ProductsRoute() {
  return (
    <ProductsScreen
      renderStock={(productId, pageIds) => (
        <ProductStockLine productId={productId} pageIds={pageIds} />
      )}
    />
  )
}
