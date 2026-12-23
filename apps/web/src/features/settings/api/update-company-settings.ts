import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import {
  companySettingsSchema,
  getCompanySettingsQueryOptions,
} from "@/lib/company-settings"
import type { CompanySettings, UpdateCompanySettingsRequest } from "@/types/api"

/**
 * `PATCH /company/settings` (settings.manage): absent fields stay.
 *
 * @example await updateCompanySettings({ units_per_roll_label: 2 })
 */
export function updateCompanySettings(
  changes: UpdateCompanySettingsRequest
): Promise<CompanySettings> {
  return api.patch("/company/settings", changes, companySettingsSchema)
}

/**
 * Stores the answer as the company's settings (every screen that prints
 * reads that key) before the caller's `onSuccess`.
 *
 * @example useUpdateCompanySettings({ mutationConfig: { onSuccess: () => notify(…) } }).mutate({ units_per_roll_label: 2 })
 */
export function useUpdateCompanySettings({
  mutationConfig,
}: {
  mutationConfig?: { onSuccess?: (settings: CompanySettings) => void }
} = {}) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: updateCompanySettings,
    onSuccess: async (settings) => {
      const { queryKey } = getCompanySettingsQueryOptions()
      queryClient.setQueryData(queryKey, settings)
      await queryClient.invalidateQueries({ queryKey })
      mutationConfig?.onSuccess?.(settings)
    },
  })
}
