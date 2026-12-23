import { useLocation, useSearchParams } from "react-router"

import { entryScanOnOpen } from "@/features/inventory/utils/entry-scan-state"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"
import { isValidGtin } from "@/utils/gtin"

import { EntryProductPage } from "./entry-product/entry-product-page"

// "Produto novo" (`/estoque/entrada/produto-novo`): a product registered
// from "Dar entrada" with its line, needing both catalog.manage (it creates
// the product) and stock.manage (it fills the entry). `?codigo=` is the
// barcode read (only a valid GTIN counts), `?nome=` the text a search
// didn't find. Router state "resume" (from under the camera) reopens the
// entry's scanner after saving; it stays through a reload of this page.
export default function NewEntryProductRoute() {
  const [params] = useSearchParams()
  const raw = params.get("codigo") ?? ""
  const code = isValidGtin(raw) ? raw : null
  const name = code === null ? (params.get("nome") ?? "").trim() : ""
  const resume = entryScanOnOpen(useLocation().state) === "resume"
  return (
    <RequirePermission permission={PERMISSIONS.catalogManage}>
      <RequirePermission permission={PERMISSIONS.stockManage}>
        <EntryProductPage
          key={`${code ?? ""}|${name}`}
          origin={{ code, name }}
          resume={resume}
        />
      </RequirePermission>
    </RequirePermission>
  )
}
