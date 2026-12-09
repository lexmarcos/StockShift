import {
  Delete02Icon,
  PencilEdit01Icon,
  PlusSignIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import {
  ActionMenu,
  type MenuAction,
} from "@/components/action-menu/action-menu"
import { ListFailure, ListSkeleton } from "@/components/feedback/list-states"
import { Page } from "@/components/layouts/page"
import { Button } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useOverlayTask } from "@/hooks/use-overlay-task"
import { useShowToast } from "@/lib/toasts"
import type { CategoryNode } from "@/types/api"

import {
  SUGGESTED_CATEGORIES,
  useAddSuggestedCategories,
} from "../api/add-suggested-categories"
import { useCategories } from "../api/get-categories"
import { useCanManageCatalog } from "../hooks/use-can-manage-catalog"
import { catalogErrorMessage } from "../utils/describe-catalog-error"
import { joinNames, productCountLabel } from "../utils/words"
import {
  CreateCategoryOverlay,
  DeleteCategoryOverlay,
  RenameCategoryOverlay,
} from "./category-overlays"
import { SuggestionsEmpty } from "./suggestions-empty"

type CategoryTask =
  | { kind: "create"; parent?: CategoryNode }
  | { kind: "rename"; category: CategoryNode }
  | { kind: "delete"; category: CategoryNode }

type Start = (task: CategoryTask) => void

/** Subcategories can't have subcategories: only top-level rows offer one. */
function categoryActions(category: CategoryNode, start: Start): MenuAction[] {
  const actions: MenuAction[] = [
    {
      id: "rename",
      label: "Renomear",
      icon: PencilEdit01Icon,
      onSelect: () => start({ kind: "rename", category }),
    },
  ]
  if (category.parent_id == null) {
    actions.push({
      id: "subcategory",
      label: "Nova subcategoria",
      icon: PlusSignIcon,
      onSelect: () => start({ kind: "create", parent: category }),
    })
  }
  actions.push({
    id: "delete",
    label: "Apagar",
    icon: Delete02Icon,
    destructive: true,
    onSelect: () => start({ kind: "delete", category }),
  })
  return actions
}

function CategoryRow({
  category,
  start,
}: {
  category: CategoryNode
  start?: Start
}) {
  const sub = category.parent_id != null
  return (
    <li className="border-b last:border-b-0">
      <div
        className={
          sub
            ? "flex min-h-14 items-center gap-3 py-2 pr-4 pl-10"
            : "flex min-h-14 items-center gap-3 px-4 py-2"
        }
      >
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p
            className={
              sub ? "truncate text-base" : "truncate text-base font-medium"
            }
          >
            {category.name}
          </p>
          <p className="text-sm text-muted-foreground">
            {productCountLabel(category.product_count)}
          </p>
        </div>
        {start && (
          <ActionMenu
            label={`Ações da categoria ${category.name}`}
            actions={categoryActions(category, start)}
          />
        )}
      </div>
      {category.children.length > 0 && (
        <ul
          aria-label={`Subcategorias de ${category.name}`}
          className="border-t"
        >
          {category.children.map((child) => (
            <CategoryRow key={child.id} category={child} start={start} />
          ))}
        </ul>
      )}
    </li>
  )
}

function CategoryTree({ start }: { start?: Start }) {
  const categories = useCategories()
  const notify = useShowToast()
  const suggest = useAddSuggestedCategories({
    mutationConfig: {
      onSuccess: () =>
        notify({ tone: "success", title: "Categorias adicionadas" }),
    },
  })
  if (categories.isPending)
    return <ListSkeleton label="Carregando categorias" />
  if (categories.isError)
    return (
      <ListFailure
        error={categories.error}
        onRetry={() => void categories.refetch()}
      />
    )
  if (categories.data.length === 0)
    return (
      <SuggestionsEmpty
        title="Nenhuma categoria ainda"
        suggestion={joinNames(SUGGESTED_CATEGORIES)}
        actionLabel="Adicionar categorias sugeridas"
        pending={suggest.isPending}
        onAdd={
          start &&
          (() =>
            suggest.mutate(undefined, {
              onError: (error) =>
                notify({
                  tone: "error",
                  title: catalogErrorMessage(error, "save-category"),
                }),
            }))
        }
      />
    )
  return (
    <ul className="flex flex-col overflow-hidden rounded-2xl border">
      {categories.data.map((category) => (
        <CategoryRow key={category.id} category={category} start={start} />
      ))}
    </ul>
  )
}

/**
 * The company's categories, two levels deep (Perfumes › Feminino). With
 * `catalog.manage`: create, add a subcategory, rename, delete (only empty
 * ones) and the suggested set.
 *
 * @example <CategoriesScreen />
 */
export function CategoriesScreen() {
  const canManage = useCanManageCatalog()
  const { task, key, start, overlay } = useOverlayTask<CategoryTask>()
  return (
    <Page
      title="Categorias"
      description="Até dois níveis: Perfumes › Feminino."
      back={{ to: paths.catalog.products.getHref(), label: "Produtos" }}
      primaryAction={
        canManage && (
          <Button size="lg" onClick={() => start({ kind: "create" })}>
            <HugeiconsIcon
              icon={PlusSignIcon}
              data-icon="inline-start"
              aria-hidden
            />
            Nova categoria
          </Button>
        )
      }
    >
      <CategoryTree start={canManage ? start : undefined} />
      {task?.kind === "create" && (
        <CreateCategoryOverlay key={key} {...overlay} parent={task.parent} />
      )}
      {task?.kind === "rename" && (
        <RenameCategoryOverlay
          key={key}
          {...overlay}
          category={task.category}
        />
      )}
      {task?.kind === "delete" && (
        <DeleteCategoryOverlay
          key={key}
          {...overlay}
          category={task.category}
        />
      )}
    </Page>
  )
}
