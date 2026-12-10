import { useCallback, useEffect, useState } from "react"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { ListFailure, ListSkeleton } from "@/components/feedback/list-states"
import { ChoiceList } from "@/components/form/choice-list"
import { activeStores } from "@/lib/reachable-stores"

import { getStoreMembers } from "../api/get-store-members"
import { useStores } from "../api/get-stores"
import { useUserStores } from "../api/get-user-stores"
import { setStoreMembers } from "../api/set-store-members"
import { useInventoryMutation } from "../api/use-inventory-mutation"
import { inventoryErrorMessage } from "../utils/describe-inventory-error"

/** What the user edit overlay runs on "Salvar alterações" (its `ExtraSave`). */
export type StoresSave = () => Promise<"saved" | "unchanged" | "failed">

/**
 * Puts `userId` in or out of each changed store. The API sets a store's
 * whole team at once, so each change reads the team first and writes it
 * back with the person added or removed.
 */
type StoreChange = { storeId: string; member: boolean }

async function applyStoreChanges(
  userId: string,
  changes: readonly StoreChange[]
): Promise<void> {
  for (const { storeId, member } of changes) {
    const team = (await getStoreMembers(storeId)).map((m) => m.id)
    const others = team.filter((id) => id !== userId)
    await setStoreMembers({
      storeId,
      userIds: member ? [...others, userId] : others,
    })
  }
}

/**
 * "Lojas" on the user edit screen: the stores this person works in, as
 * checkboxes, saved with the rest of the form (`register`). An owner
 * reaches every store, so there's nothing to pick.
 *
 * @example <UserStoresField userId={user.id} isOwner={false} register={register} />
 */
export function UserStoresField(props: {
  userId: string
  isOwner: boolean
  register: (save: StoresSave | null) => void
}) {
  const stores = useStores()
  const current = useUserStores(props.userId)
  const [picked, setPicked] = useState<string[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { userId, register, isOwner } = props
  // Refetches stores (and the counts) after it ran, failed or not.
  const { mutateAsync: apply } = useInventoryMutation(
    (changes: StoreChange[]) => applyStoreChanges(userId, changes)
  )
  const save = useCallback<StoresSave>(async () => {
    const was = current.data?.map((store) => store.id) ?? []
    const now = picked ?? was
    const changes = [
      ...now
        .filter((id) => !was.includes(id))
        .map((storeId) => ({ storeId, member: true })),
      ...was
        .filter((id) => !now.includes(id))
        .map((storeId) => ({ storeId, member: false })),
    ]
    if (changes.length === 0) return "unchanged"
    try {
      await apply(changes)
      return "saved"
    } catch (failure) {
      setError(inventoryErrorMessage(failure))
      return "failed"
    }
  }, [apply, current, picked])
  const selected = picked ?? current.data?.map((store) => store.id) ?? []
  useEffect(() => {
    if (isOwner) return undefined
    register(save)
    return () => register(null)
  }, [register, save, isOwner])
  if (props.isOwner)
    return (
      <section className="flex flex-col gap-1 pb-4">
        <h3 className="text-sm font-medium">Lojas</h3>
        <p className="text-base text-muted-foreground">
          Dono: vê e mexe no estoque de todas as lojas.
        </p>
      </section>
    )
  if (stores.isPending || current.isPending)
    return <ListSkeleton label="Carregando lojas" />
  if (stores.isError || current.isError)
    return (
      <ListFailure
        error={stores.error ?? current.error}
        onRetry={() => {
          void stores.refetch()
          void current.refetch()
        }}
        describe={inventoryErrorMessage}
      />
    )
  return (
    <div className="flex flex-col gap-3 pb-4">
      {error && <ErrorAlert message={error} />}
      <ChoiceList
        legend="Lojas"
        hint="Onde a pessoa vê e mexe no estoque."
        choices={activeStores(stores.data).map((store) => ({
          value: store.id,
          label: store.name,
        }))}
        value={selected}
        onChange={setPicked}
      />
    </div>
  )
}
