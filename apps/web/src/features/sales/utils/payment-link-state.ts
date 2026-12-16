import type { LinkPayment, PaymentLink, UrlProblem } from "@/types/api"
import { formatMoment, formatShortMoment } from "@/utils/dates"
import { formatBrl } from "@/utils/money"

import { unsoldWords } from "./describe-payment-link-error"
import { linkStage, stillPayable, type LinkStage } from "./payment-link-words"

// What the link's page says first: where it stands and what that means.
// StockShift never knows by itself that a link was paid, so nothing here
// may sound as if it did.

export type LinkStateWords = { title: string; lines: string[] }

const ADDRESS_WORDS: Record<UrlProblem, string> = {
  refused:
    "O InfinitePay recusou o pedido: há algo errado na configuração da conta do InfinitePay. Peça a quem cuida da conta para conferir e tente gerar de novo.",
  unavailable:
    "O InfinitePay não respondeu. Espere um pouco e tente gerar de novo.",
}

const NO_ADDRESS =
  "O InfinitePay ainda não deu o endereço deste link. Tente gerar de novo."

/** @example paidBy({ method: "pix", … }) // "por Pix" */
function paidBy(payment: LinkPayment | null | undefined): string {
  if (!payment) return ""
  return payment.method === "pix" ? " por Pix" : " no cartão de crédito"
}

function reservedLine(link: PaymentLink): string {
  return link.reserved_until
    ? `Os itens ficam reservados até ${formatShortMoment(link.reserved_until)}.`
    : "Os itens já podem ser vendidos de novo."
}

function expiredWords(link: PaymentLink): LinkStateWords {
  const when = formatShortMoment(link.expires_at)
  return {
    title: "O link venceu",
    lines: [
      link.url === null
        ? `Venceu em ${when} sem ter endereço: o cliente não teve como pagar.`
        : `Venceu em ${when}. Confira no app do InfinitePay se foi pago.`,
      reservedLine(link),
    ],
  }
}

/** Who gave it up; a "Não foi pago" after the deadline reads as that. */
function givenUpWords(
  link: PaymentLink,
  userId: string,
  now: number
): LinkStateWords {
  const { decided_at: at, decided_by: by } = link
  const who = by?.id === userId ? "Você" : (by?.display_name ?? "Alguém")
  const late = at != null && Date.parse(at) >= Date.parse(link.expires_at)
  return {
    title: late ? "Marcado como não pago" : `${who} desistiu deste link`,
    lines: [
      ...(at ? [`Em ${formatMoment(at)}.`] : []),
      "Os itens voltaram a ficar livres para venda.",
      ...(stillPayable(link, now)
        ? [
            `O InfinitePay não cancela links: o cliente ainda consegue pagar até ${formatShortMoment(link.expires_at)}. Peça para ele não pagar.`,
          ]
        : []),
    ],
  }
}

function paidWords(link: PaymentLink): LinkStateWords {
  return {
    title: "Pago, mas sem venda",
    lines: [
      `O cliente pagou ${formatBrl(link.total_cents)}${paidBy(link.payment)}, e a venda ainda não foi feita.`,
      ...(link.unsold ? [unsoldWords(link.unsold)] : []),
    ],
  }
}

function waitingWords(link: PaymentLink): LinkStateWords {
  return {
    title: "Esperando o pagamento",
    lines: [
      `Vale até ${formatShortMoment(link.expires_at)}. Enquanto isso, os itens ficam reservados.`,
      "O StockShift não fica sabendo do pagamento: confira no app do InfinitePay e volte aqui para marcar.",
    ],
  }
}

function noAddressWords(link: PaymentLink): LinkStateWords {
  return {
    title: "Link sem endereço",
    lines: [
      link.url_problem ? ADDRESS_WORDS[link.url_problem] : NO_ADDRESS,
      `Sem endereço, o cliente não tem como pagar. ${reservedLine(link)}`,
    ],
  }
}

function refundedWords(link: PaymentLink): LinkStateWords {
  const when = link.refunded_at
    ? [`Marcado em ${formatMoment(link.refunded_at)}.`]
    : []
  return {
    title: "Dinheiro devolvido",
    lines: [...when, "Não falta mais nada neste link."],
  }
}

/**
 * The state of a link in words. `userId` is who reads it, `now` (ms) says
 * whether a given up link can still be paid.
 *
 * @example linkStateWords(link, { userId: me, now }).title // "O link venceu"
 */
export function linkStateWords(
  link: PaymentLink,
  { userId, now }: { userId: string; now: number }
): LinkStateWords {
  const words: Record<LinkStage, () => LinkStateWords> = {
    waiting: () => waitingWords(link),
    "no-address": () => noAddressWords(link),
    expired: () => expiredWords(link),
    paid: () => paidWords(link),
    "given-up": () => givenUpWords(link, userId, now),
    sold: () => ({
      title: "Virou venda",
      lines: [`O cliente pagou${paidBy(link.payment)}.`],
    }),
    refunded: () => refundedWords(link),
  }
  return words[linkStage(link)]()
}
