import type { InventoryStore } from "@/testing/fake-inventory-store"
import type { SalesCustomerRoutes } from "@/testing/fake-sales-customers"
import {
  deadlineOf,
  HOLD_MARGIN_MS,
  totalOf,
  utcText,
  type StoredLink,
} from "@/testing/fake-sales-link-rules"
import type { CustomerRef, PaymentLink, PaymentLinkSummary } from "@/types/api"

/**
 * Stored payment links as the API's DTOs at `now` (ms): whether one expired
 * and still reserves its units is computed on read (apps/api sales
 * `payment_link_read.rs`).
 *
 * @example new LinkViews(store, customers).view(link, Date.now()).expired
 */
export class LinkViews {
  private readonly store: InventoryStore
  private readonly customers: SalesCustomerRoutes

  constructor(store: InventoryStore, customers: SalesCustomerRoutes) {
    this.store = store
    this.customers = customers
  }

  private customerOf(link: StoredLink): CustomerRef | null {
    const customer = this.customers.find(link.customerId)
    return customer ? { id: customer.id, name: customer.name } : null
  }

  summary(link: StoredLink, now: number): PaymentLinkSummary {
    return {
      id: link.id,
      store: this.store.storeRef(link.storeId) ?? {
        id: link.storeId,
        name: "?",
      },
      status: link.status,
      expired: link.status === "waiting" && now >= deadlineOf(link),
      url: link.url,
      description: link.description,
      created_at: utcText(link.createdAt),
      expires_at: new Date(deadlineOf(link)).toISOString(),
      customer: this.customerOf(link),
      unit_count: link.lines.length,
      total_cents: totalOf(link),
      unsold: link.status === "paid" ? link.unsold : null,
    }
  }

  view(link: StoredLink, now: number): PaymentLink {
    const { unit_count: _count, ...shared } = this.summary(link, now)
    const heldUntil = deadlineOf(link) + HOLD_MARGIN_MS
    const holds = link.status === "waiting" && now < heldUntil
    return {
      ...shared,
      url_problem: null,
      created_by: link.createdBy,
      reserved_until: holds ? utcText(heldUntil) : null,
      note: link.note,
      lines: link.lines.map(({ code, priceCents }) => ({
        code,
        variant: this.store.unitLine(this.store.unitByCode(code)).variant,
        unit_price_cents: priceCents,
      })),
      subtotal_cents: link.subtotal,
      discount_cents: link.discount,
      decided_at: link.decidedAt === null ? null : utcText(link.decidedAt),
      decided_by: link.decidedBy,
      payment: link.method && {
        method: link.method,
        confirmed_by: "seller",
        paid_cents: null,
        installments: null,
        receipt_url: null,
      },
      sale_id: link.saleId,
      refunded_at: link.refundedAt === null ? null : utcText(link.refundedAt),
    }
  }
}
