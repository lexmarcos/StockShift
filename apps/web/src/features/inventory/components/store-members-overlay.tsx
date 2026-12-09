import { useState } from "react"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { ListFailure, ListSkeleton } from "@/components/feedback/list-states"
import { ChoiceList } from "@/components/form/choice-list"
import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"
import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import { useShowToast } from "@/lib/toasts"
import type { Store, StoreMember } from "@/types/api"

import { useStoreMembers } from "../api/get-store-members"
import { useSetStoreMembers } from "../api/set-store-members"
import { inventoryErrorMessage } from "../utils/describe-inventory-error"

/**
 * The company's people who can be put in a store, from `app/routes` (the
 * access feature lists users). Null when she can't list users (no
 * `users.manage`): then she can only take people out.
 */
export type StorePeople = readonly StoreMember[] | null

function choices(people: StorePeople, members: readonly StoreMember[]) {
  const byId = new Map<string, StoreMember>()
  for (const person of [...members, ...(people ?? [])])
    byId.set(person.id, person)
  return [...byId.values()]
    .toSorted((a, b) => a.display_name.localeCompare(b.display_name, "pt-BR"))
    .map((person) => ({
      value: person.id,
      label: person.display_name,
      description: person.email,
    }))
}

/**
 * "Equipe": who works in a store (checkboxes; saving replaces the set).
 * Owners aren't listed: they reach every store anyway.
 *
 * @example <StoreMembersOverlay {...overlay} store={store} people={people} />
 */
export function StoreMembersOverlay({
  store,
  people,
  ...overlay
}: OverlayTaskProps & { store: Store; people: StorePeople }) {
  const notify = useShowToast()
  const members = useStoreMembers(store.id)
  const [picked, setPicked] = useState<string[] | null>(null)
  const selected = picked ?? members.data?.map((member) => member.id) ?? []
  const save = useSetStoreMembers({
    mutationConfig: {
      onSuccess: () => {
        notify({ tone: "success", title: `Equipe de ${store.name} salva` })
        overlay.onOpenChange(false)
      },
    },
  })
  return (
    <ResponsiveOverlay
      {...overlay}
      title={`Equipe de ${store.name}`}
      description="Os donos veem todas as lojas; as outras pessoas, só as lojas em que estão."
      footer={
        members.isSuccess && (
          <PendingButton
            pending={save.isPending}
            label="Salvar equipe"
            pendingLabel="Salvando equipe"
            onClick={() =>
              save.mutate({ storeId: store.id, userIds: selected })
            }
          />
        )
      }
    >
      <div className="flex flex-col gap-4 pb-4">
        {members.isPending && <ListSkeleton label="Carregando equipe" />}
        {members.isError && (
          <ListFailure
            error={members.error}
            onRetry={() => void members.refetch()}
            describe={inventoryErrorMessage}
          />
        )}
        {save.isError && (
          <ErrorAlert message={inventoryErrorMessage(save.error)} />
        )}
        {members.isSuccess && (
          <ChoiceList
            legend="Pessoas"
            hint={
              people === null
                ? "Para incluir alguém, peça a quem gerencia os usuários."
                : undefined
            }
            choices={choices(people, members.data)}
            value={selected}
            onChange={setPicked}
          />
        )}
      </div>
    </ResponsiveOverlay>
  )
}
