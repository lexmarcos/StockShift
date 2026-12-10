import { TransfersScreen } from "@/features/inventory/components/transfers-screen"

// "Transferências": both sides read them (the API scopes the list);
// "Nova transferência" needs stock.manage.
export default function TransfersRoute() {
  return <TransfersScreen />
}
