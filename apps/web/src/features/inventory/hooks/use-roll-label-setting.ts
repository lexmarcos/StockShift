import type { RollLabelSetting } from "@/components/labels/print-labels"
import { useUser } from "@/lib/auth"
import { hasPermission, PERMISSIONS } from "@/lib/authorization"
import { useCompanySettings } from "@/lib/company-settings"

/**
 * The company's units per roll label for the print overlay, read when the
 * page opens (so it is there by the time she taps "Imprimir"), and whether
 * she may change it (the overlay then says where).
 *
 * @example <PrintLabelsTask … rollSetting={useRollLabelSetting()} />
 */
export function useRollLabelSetting(): RollLabelSetting {
  const settings = useCompanySettings()
  const user = useUser()
  if (settings.data) {
    return {
      status: "ready",
      unitsPerLabel: settings.data.units_per_roll_label === 2 ? 2 : 1,
      canChange: hasPermission(user, PERMISSIONS.settingsManage),
    }
  }
  if (settings.isError) {
    return { status: "failed", retry: () => void settings.refetch() }
  }
  return { status: "loading" }
}
