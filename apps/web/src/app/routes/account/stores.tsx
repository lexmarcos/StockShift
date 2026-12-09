import { useUsers } from "@/features/access/api/get-users"
import { StoresScreen } from "@/features/inventory/components/stores-screen"
import { useUser } from "@/lib/auth"
import {
  hasPermission,
  PERMISSIONS,
  RequirePermission,
} from "@/lib/authorization"

// The team picker needs the company's users, which the access feature lists
// (GET /users needs users.manage). Without it she can still take people out
// of a store, not put new ones in.
function StoresWithPeople() {
  const users = useUsers()
  const people =
    users.data
      ?.filter((user) => user.status === "active")
      .map(({ id, display_name, email }) => ({ id, display_name, email })) ?? []
  return <StoresScreen people={people} />
}

export default function StoresRoute() {
  const canListUsers = hasPermission(useUser(), PERMISSIONS.usersManage)
  return (
    <RequirePermission permission={PERMISSIONS.storesManage}>
      {canListUsers ? <StoresWithPeople /> : <StoresScreen people={null} />}
    </RequirePermission>
  )
}
