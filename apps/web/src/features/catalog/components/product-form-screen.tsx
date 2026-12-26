import { zodResolver } from "@hookform/resolvers/zod"
import { useId } from "react"
import { FormProvider, useForm } from "react-hook-form"
import { useNavigate } from "react-router"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { Page } from "@/components/layouts/page"
import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import { useUnsavedChanges } from "@/components/unsaved-changes/use-unsaved-changes"
import { paths } from "@/config/paths"
import { useShowToast, type NoticeAction } from "@/lib/toasts"
import type { Product } from "@/types/api"

import { usePhotoList } from "../hooks/use-photo-list"
import { usePhotoReading } from "../hooks/use-photo-reading"
import { useSaveProduct } from "../hooks/use-save-product"
import {
  emptyProductForm,
  productFormSchema,
  productFormValues,
  type ProductFormValues,
} from "../utils/product-form"
import { useBarcodeFieldScanner } from "./barcode-scan"
import { PhotoHintsProvider } from "./photo-reading-hints"
import { ProductFormFields } from "./product-form-fields"

type ProductFormScreenProps = {
  /** The product to edit; absent for "Novo produto". */
  product?: Product
  /** A new product's first barcode (a scanned code no product has yet). */
  barcode?: string
  /**
   * A button for the "Produto cadastrado" toast (a new product only), e.g.
   * "Dar entrada", composed in by the route; undefined = none.
   */
  savedAction?: (productId: string) => NoticeAction | undefined
}

function formBack(product?: Product): { to: string; label: string } {
  return product
    ? { to: paths.catalog.product.getHref(product.id), label: product.name }
    : { to: paths.catalog.products.getHref(), label: "Produtos" }
}

/**
 * "Novo produto" and "Editar produto" as a page, not an overlay: it's long
 * (photos, variations), each photo has its own menu (an action sheet on
 * phones, and a sheet can't open from a sheet), and a page keeps its URL
 * through a reload. "Salvar produto" sticks to the bottom on phones.
 *
 * @example <ProductFormScreen product={product} />
 */
export function ProductFormScreen({
  product,
  barcode,
  savedAction,
}: ProductFormScreenProps) {
  const formId = useId()
  const navigate = useNavigate()
  const notify = useShowToast()
  const form = useForm<ProductFormValues>({
    resolver: zodResolver(productFormSchema),
    mode: "onTouched",
    defaultValues: product
      ? productFormValues(product)
      : emptyProductForm(barcode),
  })
  const photos = usePhotoList(product)
  // Only "Novo produto" reads the photo: an edit has its fields filled.
  const reading = usePhotoReading(form, product === undefined)
  const { renderScanButton, scanner } = useBarcodeFieldScanner()
  const { save, saving, progress, productId } = useSaveProduct({
    form,
    photos,
    productId: product?.id ?? null,
  })
  const { allowLeaving, confirmation } = useUnsavedChanges(
    form.formState.isDirty || photos.changed
  )
  const submit = async () => {
    const id = await save()
    if (!id) return
    allowLeaving()
    const action = product ? undefined : savedAction?.(id)
    notify({
      tone: "success",
      title: product ? "Alterações salvas" : "Produto cadastrado",
      ...(action && { action }),
    })
    void navigate(paths.catalog.product.getHref(id))
  }
  const rootError = form.formState.errors.root?.message
  return (
    <Page
      title={product ? "Editar produto" : "Novo produto"}
      back={formBack(product)}
      primaryAction={
        <PendingButton
          form={formId}
          pending={saving || form.formState.isSubmitting}
          label="Salvar produto"
          pendingLabel={progress ?? "Salvando produto"}
        />
      }
    >
      <FormProvider {...form}>
        <PhotoHintsProvider
          hints={reading.hints}
          brandOnLabel={reading.brandOnLabel}
        >
          <form
            id={formId}
            noValidate
            onSubmit={(event) => void form.handleSubmit(submit)(event)}
            className="flex flex-col gap-10"
          >
            <ProductFormFields
              photos={photos}
              reading={product ? undefined : reading}
              productId={productId}
              renderScanButton={renderScanButton}
            />
            {rootError && <ErrorAlert message={rootError} />}
          </form>
        </PhotoHintsProvider>
      </FormProvider>
      {/* Outside the <form>: React bubbles the scanner's own "Usar código"
          submit through its portal, which would save the product. */}
      {scanner}
      {confirmation}
    </Page>
  )
}
