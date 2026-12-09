import type { UserEditExtra } from "@/features/access/components/user-edit-extra"
import { UsersScreen } from "@/features/access/components/users-screen"
import { UserStoresField } from "@/features/inventory/components/user-stores-field"
import { useUser } from "@/lib/auth"
import {
  hasPermission,
  PERMISSIONS,
  RequirePermission,
} from "@/lib/authorization"

// "Editar usuário" gets the inventory's "Lojas" section for whoever manages
// stores (composed here: features don't import each other).
const STORES_SECTION: UserEditExtra = {
  render: ({ user, register }) => (
    <UserStoresField
      userId={user.id}
      isOwner={user.roles.some((role) => role.system_key === "owner")}
      register={register}
    />
  ),
}

export default function UsersRoute() {
  const canManageStores = hasPermission(useUser(), PERMISSIONS.storesManage)
  return (
    <RequirePermission permission={PERMISSIONS.usersManage}>
      <UsersScreen
        userEditExtra={canManageStores ? STORES_SECTION : undefined}
      />
    </RequirePermission>
  )
}
