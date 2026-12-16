import { CreditCardIcon } from "@hugeicons/core-free-icons"

import { NavigationList } from "@/components/navigation-list/navigation-list"
import { paths } from "@/config/paths"

import { useUnusedCardCharges } from "../api/get-unused-card-charges"

/** "3 cobranças para resolver", from the list's first page; what it is when none or unknown. */
function description(count: number, more: boolean): string {
  if (count === 0) return "Cartão cobrado no InfinitePay que não virou venda"
  if (more) return `Mais de ${count} cobranças para resolver`
  return count === 1
    ? "1 cobrança para resolver"
    : `${count} cobranças para resolver`
}

/**
 * The way to "Cobranças sem venda" on the Vendas page, saying how many the
 * current store has (one small request, the list's own first page). Only
 * for someone who sells: the API refuses the list to anyone else.
 *
 * @example {canSell && <ChargesLink storeId={store.id} />}
 */
export function ChargesLink({ storeId }: { storeId: string }) {
  const charges = useUnusedCardCharges(storeId)
  const pages = charges.data?.pages ?? []
  const count = pages.reduce((sum, page) => sum + page.items.length, 0)
  return (
    <NavigationList
      label="Cartão"
      items={[
        {
          label: "Cobranças sem venda",
          description: description(count, charges.hasNextPage),
          icon: CreditCardIcon,
          to: paths.sales.charges.getHref(),
        },
      ]}
    />
  )
}
