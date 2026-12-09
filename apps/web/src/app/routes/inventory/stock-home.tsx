import { StockHomeScreen } from "@/features/inventory/components/stock-home-screen"

import { useCatalogLookup } from "./use-catalog-lookup"

// "Estoque": for anyone who reaches a store (the API scopes every read);
// "Ler etiqueta" asks the catalog about product barcodes.
export default function StockHomeRoute() {
  return <StockHomeScreen catalog={useCatalogLookup()} />
}
