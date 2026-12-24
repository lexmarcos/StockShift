import { HttpResponse, type HttpHandler } from "msw"
import { z } from "zod"

import {
  activeLabels,
  barcodeTaken,
  checkListQuery,
  checkReferences,
  createProductBody,
  labelsMissing,
  labelTaken,
  matchesQuery,
  parseNewProduct,
  parseProductPatch,
  parseVariant,
  parseVariantPatch,
  patchProduct,
  patchVariant,
  storeVariant,
  updateProductBody,
  updateVariantBody,
  variantBody,
} from "@/testing/fake-catalog-products"
import {
  MAX_PHOTO_BYTES,
  MAX_PHOTO_SIDE,
  MAX_PHOTOS,
  notFound,
  parseGtin,
  parseProductName,
  RULE_DETAILS,
  type Rejection,
} from "@/testing/fake-catalog-rules"
import {
  CatalogStore,
  fold,
  photoView,
  variantView,
  type StoredPhoto,
  type StoredProduct,
  type StoredVariant,
} from "@/testing/fake-catalog-store"
import type {
  CatalogRoute,
  ProductFixture,
  RouteCall,
} from "@/testing/fake-catalog-types"
import { problem } from "@/testing/fake-http"

type On = (
  method: "get" | "post" | "patch" | "delete",
  path: string,
  route: CatalogRoute,
  answer: (call: RouteCall) => Response | Promise<Response>
) => HttpHandler

export { MAX_PHOTO_BYTES, MAX_PHOTOS }

/** Smallest valid PNG (1×1), what photo fixtures and `GET /photos` serve. */
export const TINY_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44,
  0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1f, 0x15, 0xc4, 0x89, 0, 0, 0,
  13, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0, 1, 0, 0, 5, 0, 1, 0x0d, 0x0a,
  0x2d, 0xb4, 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
])

/** Content sniffing, like the API: the declared type isn't trusted. */
export function sniffImage(bytes: Uint8Array): string | null {
  const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b)
  if (starts(0x89, 0x50, 0x4e, 0x47)) return "image/png"
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg"
  const riff = String.fromCharCode(...bytes.slice(0, 4))
  const webp = String.fromCharCode(...bytes.slice(8, 12))
  if (riff === "RIFF" && webp === "WEBP") return "image/webp"
  return null
}

/** PNG size from its IHDR; other formats get a plausible square. */
function imageSize(bytes: Uint8Array, type: string) {
  if (type !== "image/png" || bytes.length < 24)
    return { width: 1200, height: 1200 }
  const view = new DataView(bytes.buffer, bytes.byteOffset)
  return { width: view.getUint32(16), height: view.getUint32(20) }
}

const fitsSide = (px: number) => px >= 1 && px <= MAX_PHOTO_SIDE

/** `ORDER BY p.name_key, p.id` as one comparable string. */
const listKey = (product: StoredProduct) =>
  `${fold(product.name)}\u0000${product.id}`

/** `upload_photo`'s checks on the bytes, in its order (413 before 422s). */
function checkPhoto(bytes: Uint8Array): Rejection | string {
  if (bytes.length > MAX_PHOTO_BYTES)
    return {
      status: 413,
      detail: `file too large: expected at most ${MAX_PHOTO_BYTES} bytes (5 MB), got ${bytes.length}`,
    }
  if (bytes.length === 0)
    return {
      status: 422,
      detail: `file: expected 1 to ${MAX_PHOTO_BYTES} bytes (5 MB), got 0`,
    }
  const type = sniffImage(bytes)
  if (!type)
    return { status: 422, detail: "file: expected a JPEG, PNG or WebP image" }
  const { width, height } = imageSize(bytes, type)
  if (!fitsSide(width) || !fitsSide(height))
    return {
      status: 422,
      detail: `file: image is ${width}x${height} px, expected 1 to ${MAX_PHOTO_SIDE} px per side`,
    }
  return type
}

function reject(rejection: Rejection): Response {
  return problem(rejection.status, rejection.detail)
}

const reorderBody = z.strictObject({ photo_ids: z.array(z.string()) })

/** The product, variant, price, barcode and photo routes of FakeCatalogApi. */
export class CatalogProductRoutes {
  private readonly store: CatalogStore

  constructor(store: CatalogStore) {
    this.store = store
  }

  seed(
    fixture: ProductFixture,
    refs: { brandId: string | null; categoryId: string | null }
  ): void {
    const by = { id: "seed", name: "Ana Souza" }
    const product: StoredProduct = {
      id: fixture.id ?? this.store.nextId("product"),
      name: fixture.name,
      description: fixture.description ?? null,
      brandId: refs.brandId,
      categoryId: refs.categoryId,
      tagIds: this.store.tagIdsFor(fixture.tags ?? []),
      photos: [],
      variants: (fixture.variants ?? [{ price: 3990 }]).map((v) => ({
        ...storeVariant(
          this.store,
          {
            label: v.label ?? null,
            sale_price_cents: v.price,
            net_content: v.netContent ?? null,
            barcodes: v.barcodes ?? [],
          },
          by
        ),
        ...(v.id ? { id: v.id } : {}),
        archived: v.archived ?? false,
      })),
      archived: fixture.archived ?? false,
      created_at: this.store.now(),
      updated_at: this.store.now(),
    }
    for (let i = 0; i < (fixture.photos ?? 0); i += 1)
      product.photos.push(this.photo(TINY_PNG, "image/png"))
    this.store.products.push(product)
  }

  handlers(on: On): HttpHandler[] {
    return [
      on("get", "/catalog/products", "products", (c) => this.list(c)),
      on("get", "/catalog/products-named", "productsNamed", (c) =>
        this.named(c)
      ),
      on("get", "/catalog/products/:id", "product", (c) =>
        this.withProduct(c, (p) => this.json(p))
      ),
      on("post", "/catalog/products", "createProduct", (c) => this.create(c)),
      on("patch", "/catalog/products/:id", "updateProduct", (c) =>
        this.withProduct(c, (p) => this.update(p, c))
      ),
      on("post", "/catalog/products/:id/archive", "archiveProduct", (c) =>
        this.withProduct(c, (p) => this.setArchived(p, true))
      ),
      on("post", "/catalog/products/:id/unarchive", "unarchiveProduct", (c) =>
        this.withProduct(c, (p) => this.setArchived(p, false))
      ),
      on("post", "/catalog/products/:id/variants", "createVariant", (c) =>
        this.withProduct(c, (p) => this.addVariant(p, c))
      ),
      on("patch", "/catalog/variants/:id", "updateVariant", (c) =>
        this.withVariant(c, (p, v) => this.updateVariant(p, v, c))
      ),
      on("post", "/catalog/variants/:id/archive", "archiveVariant", (c) =>
        this.withVariant(c, (p, v) => this.archiveVariant(p, v, true))
      ),
      on("post", "/catalog/variants/:id/unarchive", "unarchiveVariant", (c) =>
        this.withVariant(c, (p, v) => this.archiveVariant(p, v, false))
      ),
      on("get", "/catalog/variants/:id/prices", "variantPrices", (c) =>
        this.withVariant(c, (_, v) => HttpResponse.json(v.prices))
      ),
      on("get", "/catalog/barcodes/:code", "barcode", (c) => this.barcode(c)),
      on("post", "/catalog/products/:id/photos", "uploadPhoto", (c) =>
        this.withProduct(c, (p) => this.upload(p, c))
      ),
      on("delete", "/catalog/photos/:id", "deletePhoto", (c) =>
        this.deletePhoto(c)
      ),
      on("patch", "/catalog/products/:id/photos/order", "reorderPhotos", (c) =>
        this.withProduct(c, (p) => this.reorder(p, c))
      ),
      on("get", "/catalog/photos/:id", "photo", (c) => this.photoBytes(c)),
    ]
  }

  private json(product: StoredProduct, status = 200): Response {
    return HttpResponse.json(this.store.productView(product), { status })
  }

  private withProduct(
    call: RouteCall,
    answer: (product: StoredProduct) => Response | Promise<Response>
  ): Response | Promise<Response> {
    const product = this.store.products.find((p) => p.id === call.params.id)
    if (!product) return reject(notFound("product", call.params.id ?? ""))
    return answer(product)
  }

  private withVariant(
    call: RouteCall,
    answer: (product: StoredProduct, variant: StoredVariant) => Response
  ): Response {
    for (const product of this.store.products) {
      const variant = product.variants.find((v) => v.id === call.params.id)
      if (variant) return answer(product, variant)
    }
    return reject(notFound("variant", call.params.id ?? ""))
  }

  /** Sorted by folded name, then id; the cursor is an offset here. */
  private list({ query }: RouteCall): Response {
    const invalid = checkListQuery(query)
    if (invalid) return reject(invalid)
    const limit = Number(query.get("limit") ?? 30)
    const start = Number(query.get("cursor") ?? 0)
    const matching = this.store.products
      .filter((product) => matchesQuery(this.store, product, query))
      .toSorted((a, b) => (listKey(a) < listKey(b) ? -1 : 1))
    const page = matching.slice(start, start + limit)
    const next = start + limit < matching.length ? String(start + limit) : null
    return HttpResponse.json({
      items: page.map((product) => this.store.summary(product)),
      next_cursor: next,
    })
  }

  /** The whole name, folded; active first, archived ones included. */
  private named({ query }: RouteCall): Response {
    const name = parseProductName(query.get("name") ?? "")
    if (!name.ok) return reject(name.rejection)
    const found = this.store.products
      .filter((product) => fold(product.name) === fold(name.value))
      .toSorted((a, b) => Number(a.archived) - Number(b.archived))
    return HttpResponse.json(found.map((p) => this.store.summary(p)))
  }

  private create({ body, by }: RouteCall): Response {
    const input = createProductBody.parse(body)
    const parsed = parseNewProduct(input)
    if (!parsed.ok) return reject(parsed.rejection)
    const { variants, fields } = parsed.value
    const invalid =
      checkReferences(this.store, input) ??
      barcodeTaken(
        this.store,
        variants.flatMap((v) => v.barcodes)
      )
    if (invalid) return reject(invalid)
    const product: StoredProduct = {
      id: this.store.nextId("product"),
      name: "",
      description: null,
      brandId: null,
      categoryId: null,
      tagIds: [],
      photos: [],
      variants: variants.map((v) => storeVariant(this.store, v, by)),
      archived: false,
      created_at: this.store.now(),
      updated_at: "",
    }
    patchProduct(this.store, product, fields, input)
    this.store.products.push(product)
    return this.json(product, 201)
  }

  private update(product: StoredProduct, { body }: RouteCall): Response {
    const input = updateProductBody.parse(body)
    const parsed = parseProductPatch(input)
    if (!parsed.ok) return reject(parsed.rejection)
    const missing = checkReferences(this.store, input)
    if (missing) return reject(missing)
    patchProduct(this.store, product, parsed.value, input)
    return this.json(product)
  }

  private setArchived(product: StoredProduct, archived: boolean): Response {
    product.archived = archived
    product.updated_at = this.store.now()
    return this.json(product)
  }

  /**
   * The body carries only the new variant: adding a second one to a product
   * whose only variant has no label is a 422 ("label the existing variant
   * first"), like a missing label on the new one.
   */
  private addVariant(
    product: StoredProduct,
    { body, by }: RouteCall
  ): Response {
    const parsed = parseVariant(variantBody.parse(body))
    if (!parsed.ok) return reject(parsed.rejection)
    const input = parsed.value
    const labels = activeLabels(product, { label: input.label, active: true })
    const invalid =
      labelTaken(product, input.label) ??
      barcodeTaken(this.store, input.barcodes) ??
      labelsMissing(labels)
    if (invalid) return reject(invalid)
    const variant = storeVariant(this.store, input, by)
    product.variants.push(variant)
    return HttpResponse.json(variantView(variant), { status: 201 })
  }

  private updateVariant(
    product: StoredProduct,
    variant: StoredVariant,
    { body, by }: RouteCall
  ): Response {
    const parsed = parseVariantPatch(updateVariantBody.parse(body))
    if (!parsed.ok) return reject(parsed.rejection)
    const patch = parsed.value
    const label = patch.label === undefined ? variant.label : patch.label
    const active = !variant.archived
    const invalid =
      (active ? labelTaken(product, label, variant.id) : null) ??
      barcodeTaken(this.store, patch.barcodes ?? [], variant.id) ??
      labelsMissing(
        activeLabels(product, { variantId: variant.id, label, active })
      )
    if (invalid) return reject(invalid)
    patchVariant(this.store, variant, patch, by)
    return HttpResponse.json(variantView(variant))
  }

  private archiveVariant(
    product: StoredProduct,
    variant: StoredVariant,
    archived: boolean
  ): Response {
    const change = { variantId: variant.id, label: variant.label }
    const labels = activeLabels(product, { ...change, active: !archived })
    const invalid = archived
      ? labels.length === 0
        ? { status: 409, detail: RULE_DETAILS.lastActiveVariant }
        : null
      : (labelTaken(product, variant.label, variant.id) ??
        labelsMissing(labels))
    if (invalid) return reject(invalid)
    variant.archived = archived
    return HttpResponse.json(variantView(variant))
  }

  /** Malformed code → 422; a valid one nobody has → 404. */
  private barcode({ params }: RouteCall): Response {
    const code = parseGtin(params.code ?? "")
    if (!code.ok) return reject(code.rejection)
    const owner = this.store.barcodeOwner(code.value)
    if (!owner) return reject(notFound("barcode", code.value))
    return HttpResponse.json({
      product: this.store.summary(owner.product),
      variant: variantView(owner.variant),
    })
  }

  private photo(bytes: Uint8Array, type: string): StoredPhoto {
    const id = this.store.nextId("photo")
    const size = imageSize(bytes, type)
    return {
      id,
      url: `/catalog/photos/${id}`,
      content_type: type,
      ...size,
      bytes,
    }
  }

  private async upload(product: StoredProduct, { form }: RouteCall) {
    const file = form?.get("file")
    if (!file || typeof file === "string")
      return problem(422, "multipart field `file` is missing")
    const bytes = new Uint8Array(await file.arrayBuffer())
    const type = checkPhoto(bytes)
    if (typeof type !== "string") return reject(type)
    if (product.photos.length >= MAX_PHOTOS)
      return problem(409, RULE_DETAILS.tooManyPhotos)
    const photo = this.photo(bytes, type)
    product.photos.push(photo)
    return HttpResponse.json(photoView(photo), { status: 201 })
  }

  private deletePhoto({ params }: RouteCall): Response {
    for (const product of this.store.products) {
      const index = product.photos.findIndex((p) => p.id === params.id)
      if (index === -1) continue
      product.photos.splice(index, 1)
      return new HttpResponse(null, { status: 204 })
    }
    return reject(notFound("photo", params.id ?? ""))
  }

  private reorder(product: StoredProduct, { body }: RouteCall): Response {
    const { photo_ids } = reorderBody.parse(body)
    const current = product.photos.map((photo) => photo.id).toSorted()
    if (JSON.stringify(photo_ids.toSorted()) !== JSON.stringify(current))
      return problem(
        422,
        "photo_ids must list each photo of the product exactly once: a photo is missing, unknown or listed twice"
      )
    product.photos = product.photos.toSorted(
      (a, b) => photo_ids.indexOf(a.id) - photo_ids.indexOf(b.id)
    )
    return HttpResponse.json(product.photos.map((photo) => photoView(photo)))
  }

  private photoBytes({ params }: RouteCall): Response {
    const photo = this.store.products
      .flatMap((product) => product.photos)
      .find((candidate) => candidate.id === params.id)
    if (!photo) return reject(notFound("photo", params.id ?? ""))
    return new HttpResponse(photo.bytes, {
      headers: {
        "Content-Type": photo.content_type,
        "Cache-Control": "private, max-age=86400",
      },
    })
  }
}
