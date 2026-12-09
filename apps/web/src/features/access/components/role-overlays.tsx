import { useId, useRef } from "react"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"
import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import { Button } from "@/components/ui/button"
import { useShowToast } from "@/lib/toasts"
import type { RoleView } from "@/types/api"

import { useCreateRole, type RoleInput } from "../api/create-role"
import { useDeleteRole } from "../api/delete-role"
import { roleChanges, useUpdateRole } from "../api/update-role"
import { applyAccessError } from "../utils/apply-access-error"
import {
  ACCESS_MESSAGES,
  accessErrorMessage,
} from "../utils/describe-access-error"
import { userCountLabel } from "../utils/role-choices"
import { RoleForm, useRoleForm } from "./role-form"

/** Saves a new role, or only what changed on an existing one. */
function useSaveRole(role: RoleView | undefined, onSaved: () => void) {
  const notify = useShowToast()
  const done = (title: string) => () => {
    notify({ tone: "success", title })
    onSaved()
  }
  const create = useCreateRole({
    mutationConfig: { onSuccess: done("Papel criado") },
  })
  const update = useUpdateRole({
    mutationConfig: { onSuccess: done("Alterações salvas") },
  })
  const save = (values: RoleInput, onError: (error: unknown) => void) => {
    if (!role) return create.mutate(values, { onError })
    const changes = roleChanges(role, values)
    if (changes === null) return onSaved()
    update.mutate({ id: role.id, changes }, { onError })
  }
  return { save, pending: create.isPending || update.isPending }
}

/**
 * "Novo papel" / "Editar papel": name and permissions.
 *
 * @example <RoleFormOverlay open role={role} onOpenChange={setOpen} onClosed={endTask} />
 */
export function RoleFormOverlay({
  role,
  ...overlay
}: OverlayTaskProps & { role?: RoleView }) {
  const formId = useId()
  const form = useRoleForm(role)
  const { save, pending } = useSaveRole(role, () => overlay.onOpenChange(false))
  const submit = (values: RoleInput) =>
    save(values, (error) => applyAccessError(form, error, ["name"]))
  return (
    <ResponsiveOverlay
      {...overlay}
      title={role ? "Editar papel" : "Novo papel"}
      footer={
        <PendingButton
          form={formId}
          pending={pending}
          label={role ? "Salvar alterações" : "Criar papel"}
          pendingLabel={role ? "Salvando alterações" : "Criando papel"}
        />
      }
    >
      <RoleForm id={formId} form={form} onSubmit={submit} />
    </ResponsiveOverlay>
  )
}

/**
 * Deleting a role can't be undone, so it asks. A role someone holds can't be
 * deleted: the overlay says so up front instead of offering the button (the
 * API's 409 is still handled when the count was stale).
 *
 * @example <DeleteRoleOverlay open role={role} … />
 */
export function DeleteRoleOverlay({
  role,
  ...overlay
}: OverlayTaskProps & { role: RoleView }) {
  const notify = useShowToast()
  const cancelRef = useRef<HTMLButtonElement>(null)
  const close = () => overlay.onOpenChange(false)
  const remove = useDeleteRole({
    mutationConfig: {
      onSuccess: () => {
        notify({ tone: "success", title: "Papel apagado" })
        close()
      },
    },
  })
  const inUse = role.user_count > 0
  return (
    <ResponsiveOverlay
      {...overlay}
      initialFocus={cancelRef}
      title={`Apagar o papel ${role.name}?`}
      description={
        inUse
          ? `${userCountLabel(role.user_count)} com este papel.`
          : "Esta ação não pode ser desfeita."
      }
      footer={
        <>
          {!inUse && (
            <PendingButton
              variant="destructive"
              pending={remove.isPending}
              label="Apagar papel"
              pendingLabel="Apagando papel"
              onClick={() => remove.mutate(role.id)}
            />
          )}
          <Button ref={cancelRef} size="lg" variant="outline" onClick={close}>
            {inUse ? "Fechar" : "Cancelar"}
          </Button>
        </>
      }
    >
      {inUse && <ErrorAlert message={ACCESS_MESSAGES.roleInUse} />}
      {remove.isError && (
        <ErrorAlert message={accessErrorMessage(remove.error)} />
      )}
    </ResponsiveOverlay>
  )
}
