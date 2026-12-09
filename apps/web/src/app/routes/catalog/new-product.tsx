import { useSearchParams } from "react-router"

import { ProductFormScreen } from "@/features/catalog/components/product-form-screen"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"
import { isValidGtin } from "@/utils/gtin"

// `?codigo=` comes from scanning a code no product has yet ("Cadastrar
// produto" on the list): it prefills the barcode when it's a valid GTIN.
export default function NewProductRoute() {
  const [params] = useSearchParams()
  const code = params.get("codigo") ?? ""
  return (
    <RequirePermission permission={PERMISSIONS.catalogManage}>
      <ProductFormScreen barcode={isValidGtin(code) ? code : undefined} />
    </RequirePermission>
  )
}
