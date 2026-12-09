import {
  Archive02Icon,
  PencilEdit01Icon,
  PlusSignIcon,
  RepeatIcon,
  UserMultipleIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import {
  ActionMenu,
  type MenuAction,
} from "@/components/action-menu/action-menu"
import { ListFailure, ListSkeleton } from "@/components/feedback/list-states"
import { Page } from "@/components/layouts/page"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { paths } from "@/config/paths"
import { useOverlayTask } from "@/hooks/use-overlay-task"
import type { Store } from "@/types/api"

import { useStores } from "../api/get-stores"
import { useToggleStoreArchived } from "../hooks/use-toggle-store-archived"
import { inventoryErrorMessage } from "../utils/describe-inventory-error"
import { unitCount } from "../utils/variant-words"
import { StoreMembersOverlay, type StorePeople } from "./store-members-overlay"
import { StoreNameOverlay } from "./store-name-overlay"

type StoreTask =
  | { kind: "name"; store: Store | null }
  | { kind: "members"; store: Store }

function storeActions(
  store: Store,
  start: (task: StoreTask) => void,
  toggle: (store: Store) => void
): MenuAction[] {
  return [
    {
      id: "members",
      label: "Equipe",
      icon: UserMultipleIcon,
      onSelect: () => start({ kind: "members", store }),
    },
    {
      id: "rename",
      label: "Renomear",
      icon: PencilEdit01Icon,
      onSelect: () => start({ kind: "name", store }),
    },
    {
      id: "archive",
      label: store.archived ? "Reativar" : "Arquivar",
      icon: store.archived ? RepeatIcon : Archive02Icon,
      onSelect: () => toggle(store),
    },
  ]
}

function StoreRow(props: {
  store: Store
  pending: boolean
  actions: MenuAction[]
}) {
  const { store } = props
  return (
    <li className="flex min-h-16 items-center gap-3 border-b px-4 py-3 last:border-b-0">
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2 text-base font-medium">
          {store.name}
          {props.pending && <Spinner className="size-4" />}
        </span>
        <span className="text-sm text-muted-foreground tabular-nums">
          {store.archived
            ? "Arquivada"
            : store.unit_count > 0
              ? `${unitCount(store.unit_count)} em estoque`
              : "Sem estoque"}
        </span>
      </span>
      <ActionMenu label={`Ações de ${store.name}`} actions={props.actions} />
    </li>
  )
}

/**
 * Conta › Lojas (`stores.manage`): the company's stores with their stock,
 * and create, rename, team and archive (refused while it has stock).
 * `people` comes from `app/routes` (the users the access feature lists).
 *
 * @example <StoresScreen people={people} />
 */
export function StoresScreen({ people }: { people: StorePeople }) {
  const stores = useStores()
  const { toggle, pendingId } = useToggleStoreArchived()
  const { task, key, start, overlay } = useOverlayTask<StoreTask>()
  return (
    <Page
      title="Lojas"
      back={{ to: paths.account.root.getHref(), label: "Conta" }}
      primaryAction={
        <Button size="lg" onClick={() => start({ kind: "name", store: null })}>
          <HugeiconsIcon
            icon={PlusSignIcon}
            data-icon="inline-start"
            aria-hidden
          />
          Nova loja
        </Button>
      }
    >
      {stores.isPending && <ListSkeleton label="Carregando lojas" />}
      {stores.isError && (
        <ListFailure
          error={stores.error}
          onRetry={() => void stores.refetch()}
          describe={inventoryErrorMessage}
        />
      )}
      {stores.data?.length === 0 && (
        <p className="rounded-2xl border border-dashed px-4 py-6 text-base text-muted-foreground">
          Nenhuma loja ainda. Cadastre cada endereço onde há estoque (Natal,
          Janduís…).
        </p>
      )}
      {stores.data && stores.data.length > 0 && (
        <ul
          aria-label="Lojas"
          className="flex flex-col overflow-hidden rounded-2xl border"
        >
          {stores.data.map((store) => (
            <StoreRow
              key={store.id}
              store={store}
              pending={pendingId === store.id}
              actions={storeActions(store, start, toggle)}
            />
          ))}
        </ul>
      )}
      {task?.kind === "name" && (
        <StoreNameOverlay key={key} {...overlay} store={task.store} />
      )}
      {task?.kind === "members" && (
        <StoreMembersOverlay
          key={key}
          {...overlay}
          store={task.store}
          people={people}
        />
      )}
    </Page>
  )
}
