import { CategoriesScreen } from "@/features/catalog/components/categories-screen"

// Readable by everyone signed in; the screen offers writes only with
// catalog.manage.
export default function CategoriesRoute() {
  return <CategoriesScreen />
}
