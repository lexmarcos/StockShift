import { useParams } from "react-router"

import { VariantStockScreen } from "@/features/inventory/components/variant-stock-screen"

// One variant's price, stock and lots in each store she reaches.
export default function VariantStockRoute() {
  const { variantId = "" } = useParams()
  return <VariantStockScreen variantId={variantId} />
}
