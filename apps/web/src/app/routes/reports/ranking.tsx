import { RankingScreen } from "@/features/reports/components/ranking-screen"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"

// "Marcas e produtos".
export default function RankingRoute() {
  return (
    <RequirePermission permission={PERMISSIONS.reportsView}>
      <RankingScreen />
    </RequirePermission>
  )
}
