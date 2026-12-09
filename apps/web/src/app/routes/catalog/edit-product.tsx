import { useParams } from "react-router"

import { ProductFormScreen } from "@/features/catalog/components/product-form-screen"
import { ProductLoader } from "@/features/catalog/components/product-loader"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"

// SCANNER SLOT: pass `renderScanButton` to ProductFormScreen here too.
export default function EditProductRoute() {
  const { productId = "" } = useParams()
  return (
    <RequirePermission permission={PERMISSIONS.catalogManage}>
      <ProductLoader productId={productId} title="Editar produto">
        {(product) => <ProductFormScreen key={product.id} product={product} />}
      </ProductLoader>
    </RequirePermission>
  )
}
