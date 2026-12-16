import { Link01Icon } from "@hugeicons/core-free-icons"

import { NavigationList } from "@/components/navigation-list/navigation-list"
import { paths } from "@/config/paths"

import { usePaymentLinks } from "../api/get-payment-links"
import { needsAnswer } from "../utils/payment-link-words"

function countLabel(count: number, more: boolean): string {
  if (more) return `Mais de ${count} links de pagamento`
  return count === 1 ? "1 link de pagamento" : `${count} links de pagamento`
}

function answersWords(count: number): string {
  if (count === 0) return "Esperando o cliente pagar"
  return count === 1
    ? "1 precisa da sua resposta"
    : `${count} precisam da sua resposta`
}

/**
 * The way to the payment links on the Vendas page, from the list's first
 * page: only when the current store has some, louder when one was paid
 * without a sale or expired with no answer. It doesn't ask whether links
 * are on: one made before they were turned off may be paid today.
 *
 * @example {canSell && <PaymentLinksLink storeId={store.id} />}
 */
export function PaymentLinksLink({ storeId }: { storeId: string }) {
  const links = usePaymentLinks({ storeId, givenUp: false })
  const items = links.data?.pages.flatMap((page) => page.items) ?? []
  if (items.length === 0) return null
  const answers = items.filter(needsAnswer).length
  return (
    <NavigationList
      label="Links"
      items={[
        {
          label: countLabel(items.length, links.hasNextPage),
          description: answersWords(answers),
          attention: answers > 0,
          icon: Link01Icon,
          to: paths.sales.paymentLinks.getHref(),
        },
      ]}
    />
  )
}
