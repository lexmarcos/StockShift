import type { QueryClient } from "@tanstack/react-query"

import { getCompanySettingsQueryOptions } from "@/lib/company-settings"
import type { CompanySettings } from "@/types/api"

/**
 * After a change: what it left becomes the company's settings for every
 * screen that reads them, then they are read again.
 *
 * @example await keepCompanySettings(queryClient, () => answer)
 */
export async function keepCompanySettings(
  queryClient: QueryClient,
  change: (before: CompanySettings | undefined) => CompanySettings | undefined
): Promise<void> {
  const { queryKey } = getCompanySettingsQueryOptions()
  queryClient.setQueryData(queryKey, change)
  await queryClient.invalidateQueries({ queryKey })
}
