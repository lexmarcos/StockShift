import {
  Delete02Icon,
  PencilEdit01Icon,
  PlusSignIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useState } from "react"

import {
  ActionMenu,
  type MenuAction,
} from "@/components/action-menu/action-menu"
import { ListFailure, ListSkeleton } from "@/components/feedback/list-states"
import { Page } from "@/components/layouts/page"
import { DeleteOverlay } from "@/components/overlay-task/delete-overlay"
import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"
import { Button } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useOverlayTask } from "@/hooks/use-overlay-task"
import { useShowToast } from "@/lib/toasts"
import type { Brand } from "@/types/api"

import {
  SUGGESTED_BRANDS,
  useAddSuggestedBrands,
} from "../api/add-suggested-brands"
import { useCreateBrand } from "../api/create-brand"
import { useDeleteBrand } from "../api/delete-brand"
import { useBrands } from "../api/get-brands"
import { useRenameBrand } from "../api/rename-brand"
import { useCanManageCatalog } from "../hooks/use-can-manage-catalog"
import { catalogErrorMessage } from "../utils/describe-catalog-error"
import { joinNames, productCountLabel } from "../utils/words"
import { NameFormOverlay } from "./name-form-overlay"
import { SuggestionsEmpty } from "./suggestions-empty"

type BrandTask =
  | { kind: "create" }
  | { kind: "rename"; brand: Brand }
  | { kind: "delete"; brand: Brand }

function brandActions(
  brand: Brand,
  start: (task: BrandTask) => void
): MenuAction[] {
  return [
    {
      id: "rename",
      label: "Renomear",
      icon: PencilEdit01Icon,
      onSelect: () => start({ kind: "rename", brand }),
    },
    {
      id: "delete",
      label: "Apagar",
      icon: Delete02Icon,
      destructive: true,
      onSelect: () => start({ kind: "delete", brand }),
    },
  ]
}

function BrandRow(props: { brand: Brand; start?: (task: BrandTask) => void }) {
  const { brand, start } = props
  return (
    <li className="flex min-h-14 items-center gap-3 border-b px-4 py-2 last:border-b-0">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="truncate text-base font-medium">{brand.name}</p>
        <p className="text-sm text-muted-foreground">
          {productCountLabel(brand.product_count)}
        </p>
      </div>
      {start && (
        <ActionMenu
          label={`Ações da marca ${brand.name}`}
          actions={brandActions(brand, start)}
        />
      )}
    </li>
  )
}

function BrandList({ start }: { start?: (task: BrandTask) => void }) {
  const brands = useBrands()
  const notify = useShowToast()
  const suggest = useAddSuggestedBrands({
    mutationConfig: {
      onSuccess: () => notify({ tone: "success", title: "Marcas adicionadas" }),
    },
  })
  if (brands.isPending) return <ListSkeleton label="Carregando marcas" />
  if (brands.isError)
    return (
      <ListFailure error={brands.error} onRetry={() => void brands.refetch()} />
    )
  if (brands.data.length === 0)
    return (
      <SuggestionsEmpty
        title="Nenhuma marca ainda"
        suggestion={joinNames(SUGGESTED_BRANDS)}
        actionLabel="Adicionar marcas sugeridas"
        pending={suggest.isPending}
        onAdd={
          start &&
          (() =>
            suggest.mutate(undefined, {
              onError: (error) =>
                notify({
                  tone: "error",
                  title: catalogErrorMessage(error, "save-brand"),
                }),
            }))
        }
      />
    )
  return (
    <ul className="flex flex-col overflow-hidden rounded-2xl border">
      {brands.data.map((brand) => (
        <BrandRow key={brand.id} brand={brand} start={start} />
      ))}
    </ul>
  )
}

function CreateBrandOverlay(props: OverlayTaskProps) {
  const notify = useShowToast()
  const create = useCreateBrand({
    mutationConfig: {
      onSuccess: (brand) => {
        notify({ tone: "success", title: `Marca ${brand.name} criada` })
        props.onOpenChange(false)
      },
    },
  })
  return (
    <NameFormOverlay
      {...props}
      title="Nova marca"
      submitLabel="Criar marca"
      pendingLabel="Criando marca"
      pending={create.isPending}
      action="save-brand"
      onSubmit={(input, onError) => create.mutate(input, { onError })}
    />
  )
}

function RenameBrandOverlay({
  brand,
  ...overlay
}: OverlayTaskProps & { brand: Brand }) {
  const notify = useShowToast()
  const rename = useRenameBrand({
    mutationConfig: {
      onSuccess: () => {
        notify({ tone: "success", title: "Marca renomeada" })
        overlay.onOpenChange(false)
      },
    },
  })
  return (
    <NameFormOverlay
      {...overlay}
      title="Renomear marca"
      description={brand.name}
      submitLabel="Salvar nome"
      pendingLabel="Salvando nome"
      defaultName={brand.name}
      pending={rename.isPending}
      action="save-brand"
      onSubmit={(input, onError) =>
        rename.mutate({ id: brand.id, input }, { onError })
      }
    />
  )
}

function DeleteBrandOverlay({
  brand,
  ...overlay
}: OverlayTaskProps & { brand: Brand }) {
  const notify = useShowToast()
  const [error, setError] = useState<string | null>(null)
  const remove = useDeleteBrand({
    mutationConfig: {
      onSuccess: () => {
        notify({ tone: "success", title: `Marca ${brand.name} apagada` })
        overlay.onOpenChange(false)
      },
    },
  })
  return (
    <DeleteOverlay
      {...overlay}
      title={`Apagar a marca ${brand.name}?`}
      description="Não dá para desfazer. Só marcas sem produtos podem ser apagadas."
      confirmLabel="Apagar marca"
      pendingLabel="Apagando marca"
      pending={remove.isPending}
      error={error}
      onConfirm={() =>
        remove.mutate(brand.id, {
          onError: (failure) =>
            setError(catalogErrorMessage(failure, "delete-brand")),
        })
      }
    />
  )
}

/**
 * The company's brands: list with product counts; with `catalog.manage`,
 * create, rename, delete (only unused) and the suggested set.
 *
 * @example <BrandsScreen />
 */
export function BrandsScreen() {
  const canManage = useCanManageCatalog()
  const { task, key, start, overlay } = useOverlayTask<BrandTask>()
  return (
    <Page
      title="Marcas"
      back={{ to: paths.catalog.products.getHref(), label: "Produtos" }}
      primaryAction={
        canManage && (
          <Button size="lg" onClick={() => start({ kind: "create" })}>
            <HugeiconsIcon
              icon={PlusSignIcon}
              data-icon="inline-start"
              aria-hidden
            />
            Nova marca
          </Button>
        )
      }
    >
      <BrandList start={canManage ? start : undefined} />
      {task?.kind === "create" && <CreateBrandOverlay key={key} {...overlay} />}
      {task?.kind === "rename" && (
        <RenameBrandOverlay key={key} {...overlay} brand={task.brand} />
      )}
      {task?.kind === "delete" && (
        <DeleteBrandOverlay key={key} {...overlay} brand={task.brand} />
      )}
    </Page>
  )
}
