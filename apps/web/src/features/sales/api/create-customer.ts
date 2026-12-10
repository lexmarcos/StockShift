import { z } from "zod"

import { api } from "@/lib/api-client"
import type { CreateCustomerRequest, Customer } from "@/types/api"

import { phoneDigits } from "../utils/phone"
import { customerSchema } from "./schemas"
import {
  useSalesMutation,
  type SalesMutationConfig,
} from "./use-sales-mutation"

/** The API's limit (`MAX_CUSTOMER_NAME_CHARS`). */
export const MAX_CUSTOMER_NAME_LENGTH = 120

/** The customer form (new and edit): the API's rules, in pt-BR. */
export const customerInputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Escreva o nome do cliente.")
    .max(
      MAX_CUSTOMER_NAME_LENGTH,
      `O nome passa de ${MAX_CUSTOMER_NAME_LENGTH} caracteres. Encurte o nome.`
    ),
  phone: z
    .string()
    .refine(
      (phone) => phoneDigits(phone) !== undefined,
      "Telefone com DDD, como (84) 99876-5432."
    ),
})

export type CustomerInput = z.infer<typeof customerInputSchema>

/**
 * `POST /customers`: name and an optional phone (the API keeps its digits).
 * A phone another customer has (archived ones too) is a 409 naming it.
 */
export function createCustomer(
  request: CreateCustomerRequest
): Promise<Customer> {
  return api.postFor("/customers", request, customerSchema)
}

/** @example useCreateCustomer().mutate({ name: "Maria", phone: "84998765432" }) */
export function useCreateCustomer({
  mutationConfig,
}: {
  mutationConfig?: SalesMutationConfig<Customer, CreateCustomerRequest>
} = {}) {
  return useSalesMutation(createCustomer, mutationConfig)
}
