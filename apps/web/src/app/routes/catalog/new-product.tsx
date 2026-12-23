import { useSearchParams } from "react-router"

import { paths, RETURN_PARAM, RETURN_TO_ENTRY } from "@/config/paths"
import { ProductFormScreen } from "@/features/catalog/components/product-form-screen"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"
import { isValidGtin } from "@/utils/gtin"

import { useEntryToastAction, useReturnToEntry } from "./return-to-entry"

const ENTRY_BACK = { to: paths.stock.newEntry.getHref(), label: "Dar entrada" }

/** "Cadastrar produto" from "Dar entrada": saving goes back there with it. */
function NewProductForEntry({ code }: { code: string | null }) {
  return (
    <ProductFormScreen
      barcode={code ?? undefined}
      onSaved={useReturnToEntry(code)}
      back={ENTRY_BACK}
    />
  )
}

/** From the Produtos tab: the saved toast offers "Dar entrada". */
function NewProductFromCatalog({ code }: { code: string | null }) {
  return (
    <ProductFormScreen
      barcode={code ?? undefined}
      savedAction={useEntryToastAction()}
    />
  )
}

// `?codigo=` comes from scanning a code no product has yet ("Cadastrar
// produto" on the list or the entry): it prefills the barcode when it's a
// valid GTIN. `?voltar=entrada`: started from "Dar entrada" (the full form,
// "Abrir cadastro completo" on "Produto novo").
export default function NewProductRoute() {
  const [params] = useSearchParams()
  const raw = params.get("codigo") ?? ""
  const code = isValidGtin(raw) ? raw : null
  const forEntry = params.get(RETURN_PARAM) === RETURN_TO_ENTRY
  return (
    <RequirePermission permission={PERMISSIONS.catalogManage}>
      {forEntry ? (
        <NewProductForEntry code={code} />
      ) : (
        <NewProductFromCatalog code={code} />
      )}
    </RequirePermission>
  )
}
