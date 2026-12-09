import { BrandsScreen } from "@/features/catalog/components/brands-screen"

// Readable by everyone signed in; the screen offers writes only with
// catalog.manage.
export default function BrandsRoute() {
  return <BrandsScreen />
}
