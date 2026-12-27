import type {
  CustomerAccount,
  InstallmentView,
  ReceivedPayment,
  Sale,
  SaleLine,
} from "@/types/api"

// API DTOs for the receipt's unit tests (route tests go through the fakes).

export const SALE_ID = "01939f6e-2c4b-7d1a-9e3f-5b8c7a3f9a2c"

/** A unit sold: `variant` and `product` name it, `price` in cents; costs as an owner sees them. */
export function soldUnit(
  code: string,
  product: string,
  variant: string | null,
  price: number
): SaleLine {
  return {
    code,
    variant: {
      id: `v-${product}-${variant ?? ""}`,
      label: variant,
      product: { id: `p-${product}`, name: product, brand: null },
    },
    lot: { id: `lot-${code}`, code: "KA77", expires_on: "2027-03-31" },
    unit_price_cents: price,
    unit_cost_cents: 7777,
    returned: false,
  }
}

function installment(number: number, dueOn: string): InstallmentView {
  return {
    number,
    due_on: dueOn,
    amount_cents: 10_000,
    paid_cents: 0,
    state: "open",
    days_late: 0,
  }
}

/**
 * Maria Souza's sale in Natal, 10/12/2026 14:32 (Fortaleza): 2 Kaiak
 * 100 ml (R$ 139,90) and a Tododia (R$ 54,90), R$ 4,70 off, R$ 330,00:
 * R$ 30,00 by Pix and R$ 300,00 on fiado in 3 installments of R$ 100,00
 * from 10/01/2027. Seen by an owner: cost and profit are there.
 *
 * @example const receipt = saleReceipt(fiadoSale(), "Ana Cosméticos")
 */
export function fiadoSale(overrides: Partial<Sale> = {}): Sale {
  return {
    id: SALE_ID,
    store: { id: "store-natal", name: "Natal" },
    status: "completed",
    sold_at: "2026-12-10T17:32:00Z",
    sold_on: "2026-12-10",
    seller: { id: "u-ana", display_name: "Ana" },
    customer: { id: "c-maria", name: "Maria Souza" },
    note: "Entregar na sexta",
    lines: [
      soldUnit("7K3QX9M", "Kaiak", "100 ml", 13_990),
      soldUnit("2B7MK4P", "Hidratante Tododia Ameixa", "400 ml", 5490),
      soldUnit("9QX2KWA", "Kaiak", "100 ml", 13_990),
    ],
    subtotal_cents: 33_470,
    discount_cents: 470,
    total_cents: 33_000,
    payments: [
      { method: "pix", amount_cents: 3000 },
      { method: "fiado", amount_cents: 30_000 },
    ],
    cost_cents: 23_331,
    profit_cents: 9669,
    cancellation: null,
    fiado: {
      amount_cents: 30_000,
      paid_cents: 0,
      open_cents: 30_000,
      installments: [
        installment(1, "2027-01-10"),
        installment(2, "2027-02-10"),
        installment(3, "2027-03-10"),
      ],
    },
    ...overrides,
  }
}

/**
 * R$ 150,00 in cash from Maria, received in Natal on 15/01/2027 10:05:
 * all of installment 1 and R$ 50,00 of installment 2 of `fiadoSale`.
 */
export const MARIA_PAYMENT: ReceivedPayment = {
  id: "01940a11-0000-7000-8000-00000000b7e1",
  customer_id: "c-maria",
  store: { id: "store-natal", name: "Natal" },
  method: "cash",
  amount_cents: 15_000,
  note: "Pagou no balcão",
  received_at: "2027-01-15T13:05:00Z",
  received_on: "2027-01-15",
  received_by: { id: "u-ana", display_name: "Ana" },
  allocations: [
    { sale_id: SALE_ID, number: 1, due_on: "2027-01-10", amount_cents: 10_000 },
    { sale_id: SALE_ID, number: 2, due_on: "2027-02-10", amount_cents: 5000 },
  ],
  old_debt_allocations: [],
}

/**
 * Maria's account: `fiadoSale`'s installments; `afterPayment` = read after
 * `MARIA_PAYMENT` (it lists the payment and owes R$ 150,00), else before
 * it (owes R$ 300,00).
 */
export function mariaAccount(afterPayment: boolean): CustomerAccount {
  const paid = afterPayment ? [10_000, 5000, 0] : [0, 0, 0]
  return {
    customer: {
      id: "c-maria",
      name: "Maria Souza",
      phone: "84998765432",
      archived: false,
      created_at: "2026-11-01T12:00:00Z",
    },
    balance_cents: afterPayment ? 15_000 : 30_000,
    late_cents: 0,
    old_debts: [],
    installments: (fiadoSale().fiado?.installments ?? []).map((each, at) => ({
      sale_id: SALE_ID,
      store: { id: "store-natal", name: "Natal" },
      sold_at: "2026-12-10T17:32:00Z",
      sold_on: "2026-12-10",
      installment_count: 3,
      installment: {
        ...each,
        paid_cents: paid[at] ?? 0,
        state: paid[at] === each.amount_cents ? "paid" : "open",
      },
    })),
    payments: afterPayment ? [MARIA_PAYMENT] : [],
  }
}
