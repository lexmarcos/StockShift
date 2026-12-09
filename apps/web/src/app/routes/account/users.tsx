import { UsersScreen } from "@/features/access/components/users-screen"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"

export default function UsersRoute() {
  return (
    <RequirePermission permission={PERMISSIONS.usersManage}>
      <UsersScreen />
    </RequirePermission>
  )
}
