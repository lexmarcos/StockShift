import { useParams } from "react-router"

import { UnitScreen } from "@/features/inventory/components/unit-screen"

// What a scanned label opens. Readable in the unit's store; "Dar baixa"
// needs stock.manage.
export default function UnitRoute() {
  const { code = "" } = useParams()
  return <UnitScreen code={code} />
}
