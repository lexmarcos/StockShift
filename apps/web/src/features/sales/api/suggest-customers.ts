import { queryOptions, useQuery } from "@tanstack/react-query"

import type { Customer } from "@/types/api"
import { foldText } from "@/utils/fold-text"

import { getCustomers } from "./get-customers"

/** Who a paper card says it belongs to. */
export type CardPerson = { name: string; phone: string | null }

/** Enough to recognize someone; the search box reaches the rest. */
const MAX_SUGGESTIONS = 6

/** Shorter first names ("Zé", "Lu") are inside too many others. */
const MIN_FIRST_NAME = 3

/**
 * Same phone first, then the same name, then the rest as the API sent
 * them, each once.
 *
 * @example rankSuggestions({ name: "Rita", phone: null }, [ritaAlves, rita]) // [rita, ritaAlves]
 */
export function rankSuggestions(
  person: CardPerson,
  found: readonly Customer[]
): Customer[] {
  const rank = (customer: Customer) => {
    if (person.phone !== null && customer.phone === person.phone) return 0
    return foldText(customer.name) === foldText(person.name) ? 1 : 2
  }
  const once = new Map(found.map((customer) => [customer.id, customer]))
  return [...once.values()]
    .toSorted((a, b) => rank(a) - rank(b))
    .slice(0, MAX_SUGGESTIONS)
}

async function searchBy(search: string): Promise<Customer[]> {
  return (await getCustomers({ search, archived: false }, null)).items
}

/**
 * Customers a card may belong to: `GET /customers?search=` by its phone and
 * by its whole name; with neither found, by the first name alone (the card
 * may say "Rita do Salão" where the app says "Rita Alves").
 */
export async function suggestCustomers(
  person: CardPerson
): Promise<Customer[]> {
  const searches = [person.phone, person.name].filter((each) => each !== null)
  const found = (await Promise.all(searches.map(searchBy))).flat()
  const [first = ""] = person.name.split(/\s+/)
  const byFirstName =
    found.length === 0 && first.length >= MIN_FIRST_NAME
      ? await searchBy(first)
      : []
  return rankSuggestions(person, [...found, ...byFirstName])
}

// Under `["customers"]`: registering someone refreshes it.
export function getSuggestedCustomersQueryOptions(person: CardPerson) {
  return queryOptions({
    queryKey: ["customers", "suggested", person],
    queryFn: () => suggestCustomers(person),
  })
}

/** @example const suggested = useSuggestedCustomers({ name: "Rita", phone: null }) */
export function useSuggestedCustomers(person: CardPerson) {
  return useQuery(getSuggestedCustomersQueryOptions(person))
}
