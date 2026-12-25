import { Link } from "react-router"

import { buttonVariants } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useUser } from "@/lib/auth"
import { hasPermission, PERMISSIONS } from "@/lib/authorization"

import { EmptyReport } from "./report-parts"

/**
 * No store in use: a report adds up what happens in the stores.
 *
 * @example if (store === null) return <ReportNoStore />
 */
export function ReportNoStore() {
  const canManage = hasPermission(useUser(), PERMISSIONS.storesManage)
  return (
    <EmptyReport
      title="Nenhuma loja ainda"
      action={
        canManage && (
          <Link
            to={paths.account.stores.getHref()}
            className={buttonVariants({ variant: "outline", size: "lg" })}
          >
            Cadastrar loja
          </Link>
        )
      }
    >
      {canManage
        ? "Cadastre a primeira loja. O que ela vender e receber aparece aqui."
        : "Peça a quem administra a conta para incluir você em uma loja."}
    </EmptyReport>
  )
}
