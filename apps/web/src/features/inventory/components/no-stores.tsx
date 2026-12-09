import { Link } from "react-router"

import { buttonVariants } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useUser } from "@/lib/auth"
import { hasPermission, PERMISSIONS } from "@/lib/authorization"

/**
 * No store in use yet: who can create one is sent to Conta › Lojas; anyone
 * else is told who can help.
 *
 * @example if (active.length === 0) return <NoStores />
 */
export function NoStores() {
  const user = useUser()
  const canManage = hasPermission(user, PERMISSIONS.storesManage)
  return (
    <div className="flex flex-col items-start gap-3 rounded-2xl border border-dashed px-4 py-6">
      <p className="text-lg font-medium">Nenhuma loja ainda</p>
      <p className="text-base text-muted-foreground">
        {canManage
          ? "Cadastre as lojas (Natal, Janduís…) para dar entrada no estoque de cada uma."
          : "Peça a quem administra a conta para incluir você em uma loja."}
      </p>
      {canManage && (
        <Link
          to={paths.account.stores.getHref()}
          className={buttonVariants({ variant: "outline", size: "lg" })}
        >
          Cadastrar loja
        </Link>
      )}
    </div>
  )
}
