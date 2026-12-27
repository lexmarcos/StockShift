import { HttpResponse, type HttpHandler } from "msw"
import { z } from "zod"

import { problem } from "@/testing/fake-http"
import { foldText, textProblem } from "@/testing/fake-inventory-rules"
import { phoneFragment, phoneOf } from "@/testing/fake-sales-rules"
import type { Customer } from "@/types/api"

// Customers of FakeSalesApi, in the API's check order with its exact
// details (apps/api sales `app/customers.rs`, `domain/customer.rs`,
// migration 0020): company-wide, one per phone (archived ones too),
// archived never deleted; reads with either sales permission, writes with
// sales.create.

export type SalesCall = {
  body: unknown
  params: Record<string, string>
  query: URLSearchParams
  me: { user_id: string; display_name: string; permissions: string[] }
  today: string
}

export type SalesOn = (
  method: "get" | "post" | "patch",
  path: string,
  route: SalesRoute,
  answer: (call: SalesCall) => Response
) => HttpHandler

export type SalesRoute =
  | "unitForSale"
  | "createSale"
  | "sales"
  | "sale"
  | "cancelSale"
  | "customers"
  | "createCustomer"
  | "customer"
  | "updateCustomer"
  | "archiveCustomer"
  | "unarchiveCustomer"
  | "customerAccount"
  | "receivePayment"
  | "lateReceivables"
  | "recordOldDebt"
  | "voidOldDebt"
  | "createCardCharge"
  | "cardCharges"
  | "cardCharge"
  | "approveCardCharge"
  | "declineCardCharge"
  | "refundCardCharge"
  | "cardChargeReturn"
  | "paymentLinkAvailability"
  | "createPaymentLink"
  | "paymentLinks"
  | "paymentLink"
  | "paymentLinkUrl"
  | "confirmPaymentLink"
  | "giveUpPaymentLink"
  | "sellPaymentLink"
  | "refundPaymentLink"
  | "monthReport"
  | "salesByBrand"
  | "salesByProduct"
  | "fiadoReport"
  | "runningLow"

export type StoredCustomer = Customer

const createBody = z.strictObject({
  name: z.string(),
  phone: z.string().nullable().optional(),
})
const updateBody = z.strictObject({
  name: z.string().nullable().optional(),
  phone: z.string().nullable().optional(),
})

const PAGE_SIZE = 30

/** `sales.create` for writes (the API's `Authorized<SalesCreate>`). */
export function needsCreate(call: SalesCall): Response | null {
  return call.me.permissions.includes("sales.create")
    ? null
    : problem(403, "missing permission sales.create")
}

/** Reads take either sales permission (`AnyOf<SalesCreate, SalesCancel>`). */
export function needsReader(call: SalesCall): Response | null {
  const reads = ["sales.create", "sales.cancel"].some((code) =>
    call.me.permissions.includes(code)
  )
  return reads
    ? null
    : problem(403, "missing permission: needs sales.create or sales.cancel")
}

export class SalesCustomerRoutes {
  readonly customers: StoredCustomer[] = []
  private counter = 0

  handlers(on: SalesOn): HttpHandler[] {
    return [
      on("get", "/customers", "customers", (c) => this.list(c)),
      on("post", "/customers", "createCustomer", (c) => this.create(c)),
      on("get", "/customers/:id", "customer", (c) => this.show(c)),
      on("patch", "/customers/:id", "updateCustomer", (c) => this.update(c)),
      on("post", "/customers/:id/archive", "archiveCustomer", (c) =>
        this.setArchived(c, true)
      ),
      on("post", "/customers/:id/unarchive", "unarchiveCustomer", (c) =>
        this.setArchived(c, false)
      ),
    ]
  }

  add(input: {
    id?: string
    name: string
    phone?: string | null
    archived?: boolean
  }): StoredCustomer {
    this.counter += 1
    const customer: StoredCustomer = {
      id: input.id ?? `customer-${this.counter}`,
      name: input.name,
      phone: input.phone ?? null,
      archived: input.archived ?? false,
      created_at: "2026-12-01T12:00:00Z",
    }
    this.customers.push(customer)
    return customer
  }

  find(id: string | null | undefined): StoredCustomer | null {
    return this.customers.find((c) => c.id === id) ?? null
  }

  private phoneHolder(phone: string | null, exceptId?: string) {
    if (phone === null) return null
    return this.customers.find((c) => c.phone === phone && c.id !== exceptId)
  }

  private list(call: SalesCall): Response {
    const denied = needsReader(call)
    if (denied) return denied
    const raw = call.query.get("search")
    const search = raw === null || raw.trim() === "" ? null : raw.trim()
    if (search !== null && Array.from(search).length > 120)
      return problem(
        422,
        `search ${JSON.stringify(raw)} is invalid: longer than 120 characters`
      )
    const archived = call.query.get("archived") === "true"
    const digits = search === null ? null : phoneFragment(search)
    const items = this.customers
      .filter((c) => c.archived === archived)
      .filter(
        (c) =>
          search === null ||
          foldText(c.name).includes(foldText(search)) ||
          (digits !== null && (c.phone ?? "").includes(digits))
      )
      .toSorted(
        (a, b) =>
          foldText(a.name).localeCompare(foldText(b.name)) ||
          a.id.localeCompare(b.id)
      )
    const offset = Number(call.query.get("cursor") ?? "0")
    const page = items.slice(offset, offset + PAGE_SIZE)
    const next =
      offset + PAGE_SIZE < items.length ? String(offset + PAGE_SIZE) : null
    return HttpResponse.json({ items: page, next_cursor: next })
  }

  private create(call: SalesCall): Response {
    const denied = needsCreate(call)
    if (denied) return denied
    const input = createBody.parse(call.body)
    const nameProblem = textProblem("name", input.name, 120)
    if (nameProblem) return problem(422, nameProblem)
    const phone = phoneOf(input.phone)
    if ("problem" in phone) return problem(422, phone.problem)
    if (this.phoneHolder(phone.digits)) return phoneTaken(phone.digits ?? "")
    const customer = this.add({ name: input.name.trim(), phone: phone.digits })
    return HttpResponse.json(customer, { status: 201 })
  }

  private visible(call: SalesCall): StoredCustomer | Response {
    const id = call.params.id ?? ""
    return this.find(id) ?? problem(404, `customer ${id} not found`)
  }

  private show(call: SalesCall): Response {
    const denied = needsReader(call)
    if (denied) return denied
    const customer = this.visible(call)
    if (customer instanceof Response) return customer
    return HttpResponse.json(customer)
  }

  private update(call: SalesCall): Response {
    const denied = needsCreate(call)
    if (denied) return denied
    const input = updateBody.parse(call.body)
    const nameProblem =
      input.name == null ? null : textProblem("name", input.name, 120)
    if (nameProblem) return problem(422, nameProblem)
    const phone = input.phone == null ? null : phoneOf(input.phone)
    if (phone && "problem" in phone) return problem(422, phone.problem)
    const customer = this.visible(call)
    if (customer instanceof Response) return customer
    if (phone && this.phoneHolder(phone.digits, customer.id))
      return phoneTaken(phone.digits ?? "")
    if (input.name != null) customer.name = input.name.trim()
    if (phone) customer.phone = phone.digits
    return HttpResponse.json(customer)
  }

  private setArchived(call: SalesCall, archived: boolean): Response {
    const denied = needsCreate(call)
    if (denied) return denied
    const customer = this.visible(call)
    if (customer instanceof Response) return customer
    customer.archived = archived
    return HttpResponse.json(customer)
  }
}

function phoneTaken(digits: string): Response {
  return problem(
    409,
    `phone ${digits} already belongs to another customer; search by it to find them`
  )
}
