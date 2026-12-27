import {
  BarcodeScanIcon,
  CreditCardIcon,
  Settings02Icon,
  SquareLock02Icon,
  Store01Icon,
  UserGroupIcon,
  UserShield01Icon,
} from "@hugeicons/core-free-icons"

import { Page } from "@/components/layouts/page"
import {
  NavigationList,
  type NavigationItem,
} from "@/components/navigation-list/navigation-list"
import { paths } from "@/config/paths"
import { LogoutButton } from "@/features/auth/components/logout-button"
import { useUser } from "@/lib/auth"
import { hasPermission, PERMISSIONS } from "@/lib/authorization"
import type { MeResponse } from "@/types/api"

import { ownsCompany } from "../infinitepay-test/owner"

/** The administration pages this person may open (UX only: the API decides). */
function adminItems(user: Pick<MeResponse, "permissions">) {
  const items: NavigationItem[] = []
  if (hasPermission(user, PERMISSIONS.usersManage)) {
    items.push({
      label: "Usuários",
      description: "Quem entra na empresa e com quais papéis",
      icon: UserGroupIcon,
      to: paths.account.users.getHref(),
    })
  }
  if (hasPermission(user, PERMISSIONS.storesManage)) {
    items.push({
      label: "Lojas",
      description: "Onde há estoque, quem trabalha em cada uma",
      icon: Store01Icon,
      to: paths.account.stores.getHref(),
    })
  }
  if (hasPermission(user, PERMISSIONS.rolesManage)) {
    items.push({
      label: "Papéis",
      description: "O que cada papel permite fazer",
      icon: UserShield01Icon,
      to: paths.account.roles.getHref(),
    })
  }
  if (hasPermission(user, PERMISSIONS.settingsManage)) {
    items.push({
      label: "Configurações",
      description: "Escolhas da empresa, como o formato das etiquetas",
      icon: Settings02Icon,
      to: paths.account.settings.getHref(),
    })
  }
  return items
}

// Temporary: a raw scanner to check printed labels and barcodes on a phone
// (see paths.account.scannerTest).
const TOOLS: readonly NavigationItem[] = [
  {
    label: "Testar leitor",
    description: "Ler códigos de barras e etiquetas com a câmera",
    icon: BarcodeScanIcon,
    to: paths.account.scannerTest.getHref(),
  },
]

// Temporary, the owner's only (see infinitepay-test/test-start.tsx).
const INFINITEPAY_TEST: NavigationItem = {
  label: "Testar retorno do InfinitePay",
  description: "Teste temporário: o que ele manda de volta",
  icon: CreditCardIcon,
  to: paths.account.infinitePayTest.getHref(),
}

const SECURITY: readonly NavigationItem[] = [
  {
    label: "Alterar senha",
    icon: SquareLock02Icon,
    // Back here after the change or "Cancelar".
    to: paths.account.password.getHref(paths.account.root.getHref()),
  },
]

export default function AccountRoute() {
  const user = useUser()
  const admin = adminItems(user)
  const tools = ownsCompany(user) ? [...TOOLS, INFINITEPAY_TEST] : TOOLS
  return (
    <Page title="Conta">
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-3 text-base">
        <dt className="text-muted-foreground">Nome</dt>
        <dd className="min-w-0 truncate">{user.display_name}</dd>
        <dt className="text-muted-foreground">E-mail</dt>
        <dd className="min-w-0 truncate">{user.email}</dd>
        <dt className="text-muted-foreground">Empresa</dt>
        <dd className="min-w-0 truncate">{user.company_name}</dd>
      </dl>
      {admin.length > 0 && (
        <NavigationList label="Administração" items={admin} />
      )}
      <NavigationList label="Ferramentas" items={tools} />
      <NavigationList label="Segurança" items={SECURITY} />
      <LogoutButton />
    </Page>
  )
}
