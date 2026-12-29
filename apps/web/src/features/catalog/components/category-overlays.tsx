import { useState } from "react"

import { DeleteOverlay } from "@/components/overlay-task/delete-overlay"
import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"
import { useShowToast } from "@/lib/toasts"
import type { CategoryNode } from "@/types/api"

import { useCreateCategory } from "../api/create-category"
import { useDeleteCategory } from "../api/delete-category"
import { useRenameCategory } from "../api/rename-category"
import { catalogErrorMessage } from "../utils/describe-catalog-error"
import { NameFormOverlay } from "./name-form-overlay"

/**
 * "Nova categoria", or "Nova subcategoria" under `parent`.
 *
 * @example <CreateCategoryOverlay {...overlay} parent={perfumes} />
 */
export function CreateCategoryOverlay({
  parent,
  ...overlay
}: OverlayTaskProps & { parent?: CategoryNode }) {
  const notify = useShowToast()
  const create = useCreateCategory({
    mutationConfig: {
      onSuccess: (category) => {
        notify({ tone: "success", title: `Categoria ${category.name} criada` })
        overlay.onOpenChange(false)
      },
    },
  })
  return (
    <NameFormOverlay
      {...overlay}
      title={parent ? "Nova subcategoria" : "Nova categoria"}
      description={parent ? `Dentro de ${parent.name}` : undefined}
      submitLabel={parent ? "Criar subcategoria" : "Criar categoria"}
      pendingLabel="Criando"
      pending={create.isPending}
      action="save-category"
      onSubmit={(input, onError) =>
        create.mutate({ input, parentId: parent?.id }, { onError })
      }
    />
  )
}

/** @example <RenameCategoryOverlay {...overlay} category={perfumes} /> */
export function RenameCategoryOverlay({
  category,
  ...overlay
}: OverlayTaskProps & { category: CategoryNode }) {
  const notify = useShowToast()
  const rename = useRenameCategory({
    mutationConfig: {
      onSuccess: () => {
        notify({ tone: "success", title: "Categoria renomeada" })
        overlay.onOpenChange(false)
      },
    },
  })
  return (
    <NameFormOverlay
      {...overlay}
      title="Renomear categoria"
      description={category.name}
      submitLabel="Salvar nome"
      pendingLabel="Salvando nome"
      defaultName={category.name}
      pending={rename.isPending}
      action="save-category"
      onSubmit={(input, onError) =>
        rename.mutate({ id: category.id, input }, { onError })
      }
    />
  )
}

/** @example <DeleteCategoryOverlay {...overlay} category={perfumes} /> */
export function DeleteCategoryOverlay({
  category,
  ...overlay
}: OverlayTaskProps & { category: CategoryNode }) {
  const notify = useShowToast()
  const [error, setError] = useState<string | null>(null)
  const remove = useDeleteCategory({
    mutationConfig: {
      onSuccess: () => {
        notify({ tone: "success", title: `Categoria ${category.name} apagada` })
        overlay.onOpenChange(false)
      },
    },
  })
  return (
    <DeleteOverlay
      {...overlay}
      title={`Apagar a categoria ${category.name}?`}
      description="Não dá para desfazer. Só categorias sem produtos e sem subcategorias podem ser apagadas."
      confirmLabel="Apagar categoria"
      pendingLabel="Apagando categoria"
      pending={remove.isPending}
      error={error}
      onConfirm={() =>
        remove.mutate(category.id, {
          onError: (failure) =>
            setError(catalogErrorMessage(failure, "delete-category")),
        })
      }
    />
  )
}
