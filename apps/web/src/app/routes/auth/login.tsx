import { useLocation, useSearchParams } from "react-router"

import { paths } from "@/config/paths"
import { AuthLayout } from "@/features/auth/components/auth-layout"
import { LoginForm } from "@/features/auth/components/login-form"
import { readLoginPrefill } from "@/features/auth/utils/login-prefill"

export default function LoginRoute() {
  const [searchParams] = useSearchParams()
  const location = useLocation()
  const redirectTo = searchParams.get("redirectTo")
  return (
    <AuthLayout title="Entrar" description="Acesse o estoque da sua empresa.">
      <LoginForm
        defaultEmail={readLoginPrefill(location.state)}
        signupHref={paths.auth.signup.getHref(redirectTo)}
      />
    </AuthLayout>
  )
}
