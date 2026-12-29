import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { companySettingsSchema } from "@/lib/company-settings"
import type { CompanySettings } from "@/types/api"

import { keepCompanySettings } from "./keep-company-settings"

/**
 * `POST /company/logo` (settings.manage): replaces the logo there was.
 *
 * @example const settings = await sendCompanyLogo(file)
 */
export function sendCompanyLogo(file: File): Promise<CompanySettings> {
  const form = new FormData()
  form.append("file", file)
  return api.upload("/company/logo", form, companySettingsSchema)
}

/** @example useSendCompanyLogo({ mutationConfig: { onSuccess: () => notify(…) } }).mutate(file) */
export function useSendCompanyLogo({
  mutationConfig,
}: { mutationConfig?: { onSuccess?: () => void } } = {}) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: sendCompanyLogo,
    onSuccess: async (settings) => {
      await keepCompanySettings(queryClient, () => settings)
      mutationConfig?.onSuccess?.()
    },
  })
}
