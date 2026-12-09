import { SquareLock02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { Link } from "react-router"

import { buttonVariants } from "@/components/ui/button"
import { paths } from "@/config/paths"

/**
 * In place of a page (or its list) the person has no permission for (typed address, a
 * permission removed while they were away). Says why and leads back.
 *
 * @example if (!allowed) return <NoAccess />
 */
export function NoAccess() {
  return (
    <div className="flex flex-col items-start gap-4 py-6">
      <HugeiconsIcon
        icon={SquareLock02Icon}
        className="size-6 text-muted-foreground"
        aria-hidden
      />
      <p className="text-xl font-medium">Você não tem acesso a esta página.</p>
      <p className="max-w-prose text-base text-muted-foreground">
        Peça a quem administra a empresa para incluir a permissão no seu papel.
      </p>
      <Link
        to={paths.account.root.getHref()}
        className={buttonVariants({ variant: "outline", size: "lg" })}
      >
        Voltar para Conta
      </Link>
    </div>
  )
}
