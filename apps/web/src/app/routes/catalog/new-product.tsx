import { ProductFormScreen } from "@/features/catalog/components/product-form-screen"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"

// SCANNER SLOT: pass `renderScanButton` here once the scanner component
// exists; the form puts it next to every barcode field.
export default function NewProductRoute() {
  return (
    <RequirePermission permission={PERMISSIONS.catalogManage}>
      <ProductFormScreen />
    </RequirePermission>
  )
}
