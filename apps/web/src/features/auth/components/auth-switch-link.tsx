import { Link } from "react-router"

import { buttonVariants } from "@/components/ui/button"

type AuthSwitchLinkProps = { question: string; label: string; href: string }

/**
 * "Ainda não tem conta? Criar conta" under the main button. A real link
 * (Button render={<Link />} would announce it as a button) with the button
 * styles, so it keeps the 44px touch target.
 *
 * @example <AuthSwitchLink question="Já tem conta?" label="Entrar" href="/entrar" />
 */
export function AuthSwitchLink({ question, label, href }: AuthSwitchLinkProps) {
  return (
    <p className="flex flex-wrap items-center justify-center gap-x-1 text-base text-muted-foreground">
      {question}
      <Link to={href} className={buttonVariants({ variant: "link" })}>
        {label}
      </Link>
    </p>
  )
}
