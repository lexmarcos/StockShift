import { ProductsScreen } from "@/features/catalog/components/products-screen"

// Readable by everyone signed in; "Cadastrar produto" needs catalog.manage.
export default function ProductsRoute() {
  return <ProductsScreen />
}
