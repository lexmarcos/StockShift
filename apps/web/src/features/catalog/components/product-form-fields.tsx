import { useId, type ReactNode } from "react"

import { FieldGroup } from "@/components/ui/field"

import type { PhotoReadingState } from "../hooks/use-photo-reading"
import type { PhotoList } from "../hooks/use-save-product"
import type { RenderScanButton } from "./barcode-list"
import { PhotoReadingLine } from "./photo-reading-hints"
import { PhotosField } from "./photos-field"
import { ProductBasicsFields } from "./product-basics-fields"
import { VariantFields } from "./variant-fields"

/** One titled part of the product form's page. */
export function ProductFormSection(props: {
  title: string
  children: ReactNode
}) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex flex-col gap-6">
      <h2 id={id} className="text-lg font-medium">
        {props.title}
      </h2>
      {props.children}
    </section>
  )
}

/**
 * Everything a product has, in the order she fills it: photos (read by the
 * photo reading when `reading` is given), its data, its price and
 * variations. Shared by "Novo produto", "Editar produto" and the entry's
 * "Produto novo", inside a `FormProvider` of `ProductFormValues`.
 *
 * @example <ProductFormFields photos={photos} reading={reading} productId={null} renderScanButton={scan} />
 */
export function ProductFormFields(props: {
  photos: PhotoList
  /** Absent when a photo shouldn't fill the form (an edit). */
  reading?: Pick<PhotoReadingState, "status" | "read">
  /** Said under the photos, e.g. that they weren't kept on the device. */
  photoNote?: string | null
  productId: string | null
  renderScanButton?: RenderScanButton
}) {
  const { reading } = props
  return (
    <>
      <div className="flex flex-col gap-3">
        <PhotosField photos={props.photos} onPhotoAdded={reading?.read} />
        <PhotoReadingLine status={reading?.status ?? "idle"} />
        {props.photoNote && (
          <p className="text-sm text-muted-foreground">{props.photoNote}</p>
        )}
      </div>
      <ProductFormSection title="Dados do produto">
        <FieldGroup>
          <ProductBasicsFields productId={props.productId} />
        </FieldGroup>
      </ProductFormSection>
      <ProductFormSection title="Preço e variações">
        <VariantFields renderScanButton={props.renderScanButton} />
      </ProductFormSection>
    </>
  )
}
