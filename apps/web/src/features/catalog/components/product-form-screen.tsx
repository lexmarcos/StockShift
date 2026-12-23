import { zodResolver } from "@hookform/resolvers/zod"
import { useId, useState } from "react"
import { FormProvider, useForm } from "react-hook-form"
import { useNavigate } from "react-router"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { Page } from "@/components/layouts/page"
import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import { FieldGroup } from "@/components/ui/field"
import { useUnsavedChanges } from "@/components/unsaved-changes/use-unsaved-changes"
import { paths } from "@/config/paths"
import { useShowToast, type NoticeAction } from "@/lib/toasts"
import type { Product } from "@/types/api"

import { usePhotoReading } from "../hooks/use-photo-reading"
import { useSaveProduct, type PhotoList } from "../hooks/use-save-product"
import {
  emptyProductForm,
  productFormSchema,
  productFormValues,
  type ProductFormValues,
} from "../utils/product-form"
import type { PhotoItem } from "../utils/product-save-plan"
import { useBarcodeFieldScanner } from "./barcode-scan"
import { PhotoHintsProvider, PhotoReadingLine } from "./photo-reading-hints"
import { PhotosField } from "./photos-field"
import { ProductBasicsFields } from "./product-basics-fields"
import { VariantFields } from "./variant-fields"

type ProductFormScreenProps = {
  /** The product to edit; absent for "Novo produto". */
  product?: Product
  /** A new product's first barcode (a scanned code no product has yet). */
  barcode?: string
  /**
   * Where she goes after saving, instead of the product's page (another
   * screen started the registration and takes her back). Runs after the
   * unsaved-changes guard let go, so it may navigate.
   */
  onSaved?: (productId: string) => Promise<void> | void
  /** The way back, when another screen started the registration. */
  back?: { to: string; label: string }
  /**
   * A button for the "Produto cadastrado" toast (a new product only), e.g.
   * "Dar entrada", composed in by the route; undefined = none.
   */
  savedAction?: (productId: string) => NoticeAction | undefined
}

/** The photos, and whether she added, removed or moved any. */
function usePhotoList(product?: Product): PhotoList & { changed: boolean } {
  const [items, setItems] = useState<PhotoItem[]>(
    () =>
      product?.photos.map((photo) => ({
        kind: "saved",
        key: photo.id,
        photo,
      })) ?? []
  )
  const saved = product?.photos ?? []
  const changed =
    items.length !== saved.length ||
    items.some((item, index) => item.key !== saved[index]?.id)
  return {
    items,
    changed,
    set: (update) => setItems((current) => update(current)),
  }
}

function formBack(product?: Product): { to: string; label: string } {
  return product
    ? { to: paths.catalog.product.getHref(product.id), label: product.name }
    : { to: paths.catalog.products.getHref(), label: "Produtos" }
}

function Section(props: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-6">
      <h2 className="text-lg font-medium">{props.title}</h2>
      {props.children}
    </section>
  )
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
  onSaved,
  back,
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
    if (onSaved) return onSaved(id)
    void navigate(paths.catalog.product.getHref(id))
  }
  const rootError = form.formState.errors.root?.message
  return (
    <Page
      title={product ? "Editar produto" : "Novo produto"}
      back={back ?? formBack(product)}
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
            <div className="flex flex-col gap-3">
              <PhotosField
                photos={photos}
                onPhotoAdded={product ? undefined : reading.read}
              />
              <PhotoReadingLine status={reading.status} />
            </div>
            <Section title="Dados do produto">
              <FieldGroup>
                <ProductBasicsFields productId={productId} />
              </FieldGroup>
            </Section>
            <Section title="Preço e variações">
              <VariantFields renderScanButton={renderScanButton} />
            </Section>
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
