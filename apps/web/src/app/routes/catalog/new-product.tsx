import { useSearchParams } from "react-router"

import { ProductFormScreen } from "@/features/catalog/components/product-form-screen"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"
import { isValidGtin } from "@/utils/gtin"

import { useEntryToastAction } from "./return-to-entry"

// From the Produtos tab. `?codigo=` comes from scanning a code no product
// has yet ("Cadastrar produto" on the list): it prefills the barcode when
// it's a valid GTIN. The saved toast offers "Dar entrada". (An entry
// registers products on its own page, `inventory/new-entry-product.tsx`.)
export default function NewProductRoute() {
  const [params] = useSearchParams()
  const savedAction = useEntryToastAction()
  const raw = params.get("codigo") ?? ""
  return (
    <RequirePermission permission={PERMISSIONS.catalogManage}>
      <ProductFormScreen
        barcode={isValidGtin(raw) ? raw : undefined}
        savedAction={savedAction}
      />
    </RequirePermission>
  )
}
