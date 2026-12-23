import { queryOptions, useQuery } from "@tanstack/react-query"
import { z } from "zod"

import { api } from "@/lib/api-client"
import type { CompanySettings } from "@/types/api"

// `GET /company/settings` is read by screens of several features (the
// label overlay of Estoque prints in the chosen format; Conta ›
// Configurações changes it), and features can't import each other, so the
// query lives here, once (like `reachable-stores.ts`). The change is the
// settings feature's mutation, which invalidates this key.

export const companySettingsSchema: z.ZodType<CompanySettings> = z.object({
  units_per_roll_label: z.union([z.literal(1), z.literal(2)]),
})

/** `GET /company/settings`: the company's settings, defaults when never changed. */
export function getCompanySettings(): Promise<CompanySettings> {
  return api.get("/company/settings", companySettingsSchema)
}

export function getCompanySettingsQueryOptions() {
  return queryOptions({
    queryKey: ["company", "settings"],
    queryFn: getCompanySettings,
  })
}

/** @example const settings = useCompanySettings() */
export function useCompanySettings() {
  return useQuery(getCompanySettingsQueryOptions())
}
