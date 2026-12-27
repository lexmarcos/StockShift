import { Link } from "react-router"

import { Button, buttonVariants } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { formatBrl } from "@/utils/money"

import type { EarlierSale } from "../utils/sale-draft"

function countWords(count: number): string {
  return count === 1
    ? "1 item desta lista já foi vendido nela e saiu daqui."
    : `${count} itens desta lista já foram vendidos nela e saíram daqui.`
}

/**
 * The sale being finished turned out to have been sent before, as another
 * one, and nobody heard: says that one is recorded, lets her see it, and
 * what is left to sell now.
 *
 * @example <EarlierSaleNotice earlier={draft.earlier} itemsLeft={draft.lines.length} isNews={false} onDismiss={forget} />
 */
export function EarlierSaleNotice(props: {
  earlier: EarlierSale
  itemsLeft: number
  /** She just heard of it: it takes the focus. */
  isNews: boolean
  onDismiss: () => void
}) {
  const { saleId, totalCents, itemsTaken } = props.earlier
  const amount = totalCents === null ? "" : ` de ${formatBrl(totalCents)}`
  return (
    <section
      aria-label="Venda anterior"
      data-problem={props.isNews || undefined}
      tabIndex={-1}
      className="flex flex-col gap-3 rounded-2xl border px-4 py-3 outline-none"
    >
      <div role="alert" className="flex flex-col gap-2 text-base">
        <p className="font-medium">
          Uma venda anterior{amount} já tinha sido registrada, e o app não tinha
          avisado.
        </p>
        {itemsTaken > 0 && <p>{countWords(itemsTaken)}</p>}
        <p>
          {props.itemsLeft > 0
            ? "O que está nesta tela ainda não foi vendido. Confira os itens e o pagamento e toque em “Finalizar venda”."
            : "Não falta vender nenhum item desta tela."}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Link
          to={paths.sales.sale.getHref(saleId)}
          className={buttonVariants({ variant: "outline", size: "lg" })}
        >
          Ver venda registrada
        </Link>
        <Button variant="ghost" size="lg" onClick={props.onDismiss}>
          Entendi
        </Button>
      </div>
    </section>
  )
}
