import { RolesScreen } from "@/features/access/components/roles-screen"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"

export default function RolesRoute() {
  return (
    <RequirePermission permission={PERMISSIONS.rolesManage}>
      <RolesScreen />
    </RequirePermission>
  )
}
