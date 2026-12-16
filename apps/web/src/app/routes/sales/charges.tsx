import { ChargesScreen } from "@/features/sales/components/charges-screen"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"

// Card charges no sale used: everything on them needs sales.create, reads
// included (the API scopes them to her stores).
export default function ChargesRoute() {
  return (
    <RequirePermission permission={PERMISSIONS.salesCreate}>
      <ChargesScreen />
    </RequirePermission>
  )
}
