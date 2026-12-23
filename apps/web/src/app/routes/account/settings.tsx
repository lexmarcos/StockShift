import { CompanySettingsScreen } from "@/features/settings/components/company-settings-screen"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"

export default function CompanySettingsRoute() {
  return (
    <RequirePermission permission={PERMISSIONS.settingsManage}>
      <CompanySettingsScreen />
    </RequirePermission>
  )
}
