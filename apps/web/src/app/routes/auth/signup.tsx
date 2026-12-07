import { useSearchParams } from "react-router"

import { paths } from "@/config/paths"
import { AuthLayout } from "@/features/auth/components/auth-layout"
import { SignupForm } from "@/features/auth/components/signup-form"

export default function SignupRoute() {
  const [searchParams] = useSearchParams()
  return (
    <AuthLayout
      title="Criar conta"
      description="Cadastre sua empresa. Você fica como proprietário da conta."
    >
      <SignupForm
        loginHref={paths.auth.login.getHref(searchParams.get("redirectTo"))}
      />
    </AuthLayout>
  )
}
