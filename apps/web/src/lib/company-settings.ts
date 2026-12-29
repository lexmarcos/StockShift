import { queryOptions, useQuery } from "@tanstack/react-query"
import { z } from "zod"

import { api } from "@/lib/api-client"
import type { CompanyLogo, CompanySettings } from "@/types/api"

// `GET /company/settings` is read by screens of several features (the
// label overlay of Estoque prints in the chosen format; the receipts of
// Vendas print the logo; Conta › Configurações changes both), and features can't import each other, so the
// query lives here, once (like `reachable-stores.ts`). The changes are the
// settings feature's mutations, which invalidate this key.

const companyLogoSchema: z.ZodType<CompanyLogo> = z.object({
  id: z.string(),
  url: z.string(),
  content_type: z.string(),
  width: z.number(),
  height: z.number(),
})

export const companySettingsSchema: z.ZodType<CompanySettings> = z.object({
  units_per_roll_label: z.union([z.literal(1), z.literal(2)]),
  logo: companyLogoSchema.nullable(),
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
