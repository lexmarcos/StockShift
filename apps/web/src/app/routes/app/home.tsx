import { Page } from "@/components/layouts/page"
import { useUser } from "@/lib/auth"

// Placeholder "Início" until the stock screens exist: says whose company
// this is; the account and its administration live under "Conta".
export default function HomeRoute() {
  const user = useUser()
  return (
    <Page
      title={user.company_name}
      tabTitle="Início"
      description={`Você entrou como ${user.display_name} (${user.email}).`}
    >
      <p className="rounded-2xl border border-dashed px-4 py-6 text-base text-muted-foreground">
        Produtos, lotes e depósitos vão aparecer aqui.
      </p>
    </Page>
  )
}
