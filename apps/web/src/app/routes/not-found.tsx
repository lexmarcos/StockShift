import { Link } from "react-router"

import { buttonVariants } from "@/components/ui/button"
import { paths } from "@/config/paths"

export default function NotFoundRoute() {
  return (
    <main className="mx-auto flex min-h-svh max-w-sm flex-col items-center justify-center gap-4 px-6 text-center">
      <title>Página não encontrada · StockShift</title>
      <h1 className="text-2xl font-medium">Página não encontrada</h1>
      <p className="text-base text-muted-foreground">
        O endereço pode ter mudado. Volte ao início e siga de lá.
      </p>
      {/* A real link styled as a button: Button render={<Link />} would
          announce it as role="button". */}
      <Link
        to={paths.home.getHref()}
        className={buttonVariants({ size: "lg" })}
      >
        Ir para o início
      </Link>
    </main>
  )
}
