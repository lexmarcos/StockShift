import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"

import { keepCompanySettings } from "./keep-company-settings"

/**
 * `DELETE /company/logo` (settings.manage); without a logo it succeeds too.
 *
 * @example await removeCompanyLogo()
 */
export function removeCompanyLogo(): Promise<void> {
  return api.delete("/company/logo")
}

/** @example useRemoveCompanyLogo({ mutationConfig: { onSuccess: () => notify(…) } }).mutate() */
export function useRemoveCompanyLogo({
  mutationConfig,
}: { mutationConfig?: { onSuccess?: () => void } } = {}) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: removeCompanyLogo,
    onSuccess: async () => {
      await keepCompanySettings(
        queryClient,
        (before) => before && { ...before, logo: null }
      )
      mutationConfig?.onSuccess?.()
    },
  })
}
