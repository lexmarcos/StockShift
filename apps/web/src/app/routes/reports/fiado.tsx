import { FiadoReportScreen } from "@/features/reports/components/fiado-report-screen"
import { CustomerChatButton } from "@/features/sales/components/customer-chat-button"
import { PERMISSIONS, RequirePermission } from "@/lib/authorization"

// "Fiado"; the conversation with a customer opens like the receipts' does.
export default function FiadoReportRoute() {
  return (
    <RequirePermission permission={PERMISSIONS.reportsView}>
      <FiadoReportScreen
        renderContact={(customer) => <CustomerChatButton {...customer} />}
      />
    </RequirePermission>
  )
}
