import { Page } from "@/components/layouts/page"
import { paths } from "@/config/paths"
import { useCurrentStore } from "@/lib/current-store"

import { useCardFile } from "../hooks/use-card-file"
import { CardFilePicker } from "./card-file-picker"
import { OldDebtReviewPage } from "./old-debt-review-page"
import { SaleNoStore } from "./sale-no-store"

const TITLE = "Importar ficha"
const BACK = { to: paths.sales.customers.getHref(), label: "Clientes" }

/**
 * "Importar ficha": one paper card's file becomes an old debt in the
 * current store, on a customer she picks or registers from it. The file is
 * read in the browser; nothing is saved before the review.
 *
 * @example <ImportCardScreen />
 */
export function ImportCardScreen() {
  const { store } = useCurrentStore()
  const { chosen, choose, forget } = useCardFile()
  if (store && chosen?.reading.ok)
    return (
      <OldDebtReviewPage
        key={chosen.draft}
        title={TITLE}
        back={BACK}
        card={chosen.reading.card}
        store={store}
        customer={null}
        onOtherFile={forget}
      />
    )
  const refused =
    chosen && !chosen.reading.ok
      ? { fileName: chosen.name, refusal: chosen.reading.refusal }
      : null
  return (
    <Page title={TITLE} back={BACK}>
      {store ? (
        <CardFilePicker
          refused={refused}
          onChoose={(file) => void choose(file)}
        />
      ) : (
        <SaleNoStore />
      )}
    </Page>
  )
}
