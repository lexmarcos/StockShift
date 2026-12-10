import { useParams } from "react-router"

import { CountScreen } from "@/features/inventory/components/count-screen"

// One count: readable in its store; scanning and closing need stock.manage.
export default function CountRoute() {
  const { countId = "" } = useParams()
  return <CountScreen countId={countId} />
}
