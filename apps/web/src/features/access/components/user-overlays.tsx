import { useCallback, useId, useRef, useState, type RefObject } from "react"

import { ErrorAlert } from "@/components/feedback/error-alert"
import {
  DoneButton,
  PendingButton,
} from "@/components/overlay-task/overlay-buttons"
import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"
import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import { Button } from "@/components/ui/button"
import { useShowToast } from "@/lib/toasts"
import type { RoleView, UserView } from "@/types/api"

import { useCreateUser, type CreateUserInput } from "../api/create-user"
import { useResetUserPassword } from "../api/reset-user-password"
import {
  userChanges,
  useUpdateUser,
  type UpdateUserInput,
} from "../api/update-user"
import { applyAccessError } from "../utils/apply-access-error"
import { accessErrorMessage } from "../utils/describe-access-error"
import { TemporaryPassword } from "./temporary-password"
import type { ExtraSave, UserEditExtra } from "./user-edit-extra"
import {
  CreateUserForm,
  EditUserForm,
  useCreateUserForm,
  useEditUserForm,
} from "./user-forms"

/** Revealed temporary password: lives only here, gone when the task unmounts. */
type Revealed = { password: string; personName: string }

/**
 * "Novo usuário": the form, then — on the same overlay — the temporary
 * password, shown once. Unmounted on close, which drops the password (state
 * and, with `gcTime: 0`, the mutation's cached `data`).
 *
 * @example <CreateUserOverlay open roles={roles} onOpenChange={setOpen} onClosed={endTask} />
 */
export function CreateUserOverlay({
  roles,
  ...overlay
}: OverlayTaskProps & { roles: readonly RoleView[] }) {
  const formId = useId()
  const form = useCreateUserForm()
  const [revealed, setRevealed] = useState<Revealed | null>(null)
  const create = useCreateUser({
    mutationConfig: {
      onSuccess: ({ user, temporary_password }) =>
        setRevealed({
          password: temporary_password,
          personName: user.display_name,
        }),
    },
  })
  const submit = (values: CreateUserInput) =>
    create.mutate(values, {
      onError: (error) =>
        applyAccessError(form, error, ["email", "display_name"]),
    })
  return (
    <ResponsiveOverlay
      {...overlay}
      title={revealed ? "Usuário criado" : "Novo usuário"}
      footer={
        revealed ? (
          <DoneButton onDone={() => overlay.onOpenChange(false)} />
        ) : (
          <PendingButton
            form={formId}
            pending={create.isPending}
            label="Criar usuário"
            pendingLabel="Criando usuário"
          />
        )
      }
    >
      {revealed ? (
        <TemporaryPassword {...revealed} />
      ) : (
        <CreateUserForm
          id={formId}
          form={form}
          roles={roles}
          onSubmit={submit}
        />
      )}
    </ResponsiveOverlay>
  )
}

/**
 * The extra section's save step (see `UserEditExtra`), run after the
 * user's own changes; `pending` while it runs.
 */
function useExtraSave() {
  const step = useRef<ExtraSave | null>(null)
  const [pending, setPending] = useState(false)
  const register = useCallback((save: ExtraSave | null) => {
    step.current = save
  }, [])
  const run = async (): Promise<"saved" | "unchanged" | "failed"> => {
    if (!step.current) return "unchanged"
    setPending(true)
    const outcome = await step.current()
    setPending(false)
    return outcome
  }
  return { register, run, pending }
}

/**
 * "Editar": name and roles, plus `extra` (another feature's section, such
 * as the user's stores); sends only what changed (nothing changed = just
 * close).
 *
 * @example <EditUserOverlay open user={user} isSelf={false} roles={roles} … />
 */
export function EditUserOverlay({
  user,
  isSelf,
  roles,
  extra,
  ...overlay
}: OverlayTaskProps & {
  user: UserView
  isSelf: boolean
  roles: readonly RoleView[]
  extra?: UserEditExtra
}) {
  const formId = useId()
  const form = useEditUserForm(user)
  const notify = useShowToast()
  const extraSave = useExtraSave()
  const close = () => overlay.onOpenChange(false)
  const finish = async (userChanged: boolean) => {
    const outcome = await extraSave.run()
    if (outcome === "failed") return
    if (userChanged || outcome === "saved")
      notify({ tone: "success", title: "Alterações salvas" })
    close()
  }
  const update = useUpdateUser({
    mutationConfig: { onSuccess: () => void finish(true) },
  })
  const submit = (values: UpdateUserInput) => {
    const changes = userChanges(user, values)
    if (changes === null) {
      void finish(false)
      return
    }
    update.mutate(
      { id: user.id, changes },
      { onError: (error) => applyAccessError(form, error, ["display_name"]) }
    )
  }
  return (
    <ResponsiveOverlay
      {...overlay}
      title="Editar usuário"
      description={user.email}
      footer={
        <PendingButton
          form={formId}
          pending={update.isPending || extraSave.pending}
          label="Salvar alterações"
          pendingLabel="Salvando alterações"
        />
      }
    >
      <EditUserForm
        id={formId}
        form={form}
        roles={roles}
        isSelf={isSelf}
        onSubmit={submit}
      />
      {extra?.render({ user, register: extraSave.register })}
    </ResponsiveOverlay>
  )
}

/**
 * "Gerar nova senha": irreversible (their password and sessions end), so it
 * asks first; then shows the new temporary password once, like creation.
 *
 * @example <ResetPasswordOverlay open user={user} … />
 */
export function ResetPasswordOverlay({
  user,
  ...overlay
}: OverlayTaskProps & { user: UserView }) {
  const [revealed, setRevealed] = useState<Revealed | null>(null)
  const reset = useResetUserPassword({
    mutationConfig: {
      onSuccess: ({ temporary_password }) =>
        setRevealed({
          password: temporary_password,
          personName: user.display_name,
        }),
    },
  })
  const cancelRef = useRef<HTMLButtonElement>(null)
  const close = () => overlay.onOpenChange(false)
  return (
    <ResponsiveOverlay
      {...overlay}
      initialFocus={cancelRef}
      title={
        revealed
          ? "Nova senha gerada"
          : `Gerar nova senha para ${user.display_name}?`
      }
      description={
        revealed
          ? undefined
          : "A senha atual para de funcionar e a pessoa sai de todos os aparelhos. Ela entra de novo com a senha temporária."
      }
      footer={
        revealed ? (
          <DoneButton onDone={close} />
        ) : (
          <ResetActions
            cancelRef={cancelRef}
            pending={reset.isPending}
            onConfirm={() => reset.mutate(user.id)}
            onCancel={close}
          />
        )
      }
    >
      {revealed && <TemporaryPassword {...revealed} />}
      {reset.isError && (
        <ErrorAlert message={accessErrorMessage(reset.error)} />
      )}
    </ResponsiveOverlay>
  )
}

function ResetActions(props: {
  cancelRef: RefObject<HTMLButtonElement | null>
  pending: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <>
      <PendingButton
        variant="destructive"
        pending={props.pending}
        label="Gerar nova senha"
        pendingLabel="Gerando senha"
        onClick={props.onConfirm}
      />
      <Button
        ref={props.cancelRef}
        size="lg"
        variant="outline"
        onClick={props.onCancel}
      >
        Cancelar
      </Button>
    </>
  )
}
