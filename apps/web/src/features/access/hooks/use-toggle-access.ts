import { useQueryClient } from "@tanstack/react-query"
import { useCallback } from "react"

import { useShowToast } from "@/lib/toasts"
import type { UserView } from "@/types/api"

import { invalidateAccess } from "../api/invalidate-access"
import {
  inverseAccess,
  setUserAccess,
  useSetUserAccess,
  type AccessChange,
} from "../api/set-user-access"
import { accessErrorMessage } from "../utils/describe-access-error"

const DONE: Record<AccessChange, (name: string) => string> = {
  disable: (name) => `Acesso de ${name} desativado`,
  enable: (name) => `Acesso de ${name} reativado`,
}

/**
 * Disable/enable a user without asking (it's reversible): a toast says what
 * happened and offers "Desfazer", which runs the inverse. The undo doesn't
 * need the screen: it calls the API and refetches on its own.
 *
 * @example const { toggle, pendingId } = useToggleAccess(); toggle(user)
 */
export function useToggleAccess() {
  const queryClient = useQueryClient()
  const notify = useShowToast()
  const undo = useCallback(
    async (user: UserView, change: AccessChange) => {
      const inverse = inverseAccess(change)
      try {
        await setUserAccess(user.id, inverse)
        await invalidateAccess(queryClient)
        notify({ tone: "success", title: DONE[inverse](user.display_name) })
      } catch (error) {
        notify({ tone: "error", title: accessErrorMessage(error) })
      }
    },
    [queryClient, notify]
  )
  const mutation = useSetUserAccess()
  const toggle = (user: UserView) => {
    const change: AccessChange = user.status === "active" ? "disable" : "enable"
    mutation.mutate(
      { id: user.id, change },
      {
        onSuccess: () =>
          notify({
            tone: "success",
            title: DONE[change](user.display_name),
            action: {
              label: "Desfazer",
              onAction: () => void undo(user, change),
            },
          }),
        onError: (error) => {
          notify({ tone: "error", title: accessErrorMessage(error) })
          // The row may be gone or changed (404, 409): show what's true now.
          void invalidateAccess(queryClient)
        },
      }
    )
  }
  const pendingId = mutation.isPending ? mutation.variables.id : null
  return { toggle, pendingId }
}
