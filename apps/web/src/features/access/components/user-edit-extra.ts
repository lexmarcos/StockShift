import type { ReactNode } from "react"

import type { UserView } from "@/types/api"

/**
 * A save step another feature adds to "Editar usuário", run after the
 * user's own changes when she presses "Salvar alterações":
 * `"saved"` (something changed), `"unchanged"` or `"failed"` (the section
 * shows why; the overlay stays open).
 */
export type ExtraSave = () => Promise<"saved" | "unchanged" | "failed">

/**
 * A section under the user form, composed in `app/routes` (features don't
 * import each other): the inventory's "Lojas" of the user, for one.
 * `register` hands the overlay its save step (null to drop it).
 *
 * @example <UsersScreen userEditExtra={{ render: ({ user, register }) => <UserStoresField … /> }} />
 */
export type UserEditExtra = {
  render: (props: {
    user: UserView
    register: (save: ExtraSave | null) => void
  }) => ReactNode
}
