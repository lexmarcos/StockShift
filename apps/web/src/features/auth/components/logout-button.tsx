import { Logout01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { Button } from "@/components/ui/button"
import { apiErrorMessage } from "@/lib/api-error-message"
import { useLogout } from "@/lib/auth"

/**
 * "Sair": ends the session; the route guard then shows the login screen.
 * Logging out is reversible (log in again), so it doesn't ask to confirm.
 *
 * @example <LogoutButton />
 */
export function LogoutButton() {
  const logout = useLogout()
  return (
    <div className="flex w-full flex-col gap-4 md:items-start">
      {logout.isError && <ErrorAlert message={apiErrorMessage(logout.error)} />}
      <Button
        variant="outline"
        size="lg"
        className="w-full md:w-auto"
        disabled={logout.isPending}
        onClick={() => logout.mutate()}
      >
        <HugeiconsIcon
          icon={Logout01Icon}
          data-icon="inline-start"
          aria-hidden
        />
        {logout.isPending ? "Saindo" : "Sair"}
      </Button>
    </div>
  )
}
