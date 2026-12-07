import { useState } from "react"
import { Link, useNavigate, useSearchParams } from "react-router"

import { buttonVariants } from "@/components/ui/button"
import { AuthLayout } from "@/features/auth/components/auth-layout"
import { ChangePasswordForm } from "@/features/auth/components/change-password-form"
import { LogoutButton } from "@/features/auth/components/logout-button"
import { useUser } from "@/lib/auth"
import { useShowToast } from "@/lib/toasts"
import { toSafeRedirect } from "@/utils/safe-redirect"

const FORCED = {
  title: "Crie uma senha sua",
  description:
    "Você entrou com uma senha temporária. Crie uma senha sua para continuar.",
}
const VOLUNTARY = {
  title: "Alterar senha",
  description:
    "Depois da troca, sua conta sai dos outros aparelhos em que estiver aberta.",
}

// Reached two ways: by choice (from the account area) or forced by
// `ProtectedRoute` while `must_change_password` is set. Either way it goes
// back to `?redirectTo=` (in-app paths only) or home once the change is done.
export default function ChangePasswordRoute() {
  const user = useUser()
  // Read once: after the change the flag clears, and the copy shouldn't
  // flip in the moment before leaving.
  const [forced] = useState(user.must_change_password)
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const notify = useShowToast()
  const back = toSafeRedirect(searchParams.get("redirectTo"))
  const onChanged = () => {
    notify({ tone: "success", title: "Senha alterada" })
    void navigate(back, { replace: true })
  }
  const copy = forced ? FORCED : VOLUNTARY
  return (
    <AuthLayout title={copy.title} description={copy.description}>
      <ChangePasswordForm
        onChanged={onChanged}
        secondaryAction={forced ? <LogoutButton /> : <CancelLink to={back} />}
      />
    </AuthLayout>
  )
}

function CancelLink({ to }: { to: string }) {
  return (
    <Link
      to={to}
      className={buttonVariants({
        variant: "outline",
        size: "lg",
        className: "w-full",
      })}
    >
      Cancelar
    </Link>
  )
}
